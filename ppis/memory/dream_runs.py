"""Latest-run recovery over native revisions. No model, schedule or direct database writes."""
from copy import deepcopy
from datetime import datetime, timezone
import hashlib
import json
import os
import re
from collections import Counter
from pathlib import Path
from threading import RLock
from uuid import uuid4
from fading import FADED
from changes import DocumentChanges
from native_documents import NativeDocuments
from recall import learning_enabled, KINDS as RECALL_KINDS
# V1 marks corrections; only V2 may let a dream rewrite them.
KINDS=RECALL_KINDS-{'correction'}


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()


class DreamRuns:
    def __init__(self, store, owner, directory, enabled=learning_enabled, usage=None):
        self.usage = usage
        self.reader = NativeDocuments(store, owner)
        self.changes = DocumentChanges(store, owner, author='owner:dream')
        self.directory = Path(directory)
        self.enabled = enabled
        self.lock = RLock()

    def _check(self):
        if not self.enabled():
            raise ValueError('Learning is off')

    def _save(self, run):
        # Flush the receipt before any database mutation. A damaged receipt refuses recovery.
        with (self.directory / run['id'] / 'run.json').open('w', encoding='utf-8') as out:
            json.dump(run, out, ensure_ascii=False)
            out.flush()
            import os
            os.fsync(out.fileno())

    def _latest(self, run_id=None):
        self._check()
        rows = [json.loads(p.read_text(encoding='utf-8')) for p in self.directory.glob('*/run.json')]
        if not rows:
            raise ValueError('No dream run')
        run = max(rows, key=lambda r: (r['created_at'], r['id']))
        if run_id is not None and run['id'] != run_id:
            raise ValueError('Only the latest run may change')
        return run

    def snapshot(self):
        with self.lock:
            self._check()
            if list(self.directory.glob('*/run.json')):
                prior = self._latest()
                if prior['state'] in ('writing', 'undoing', 'putting_back') or (prior.get('managed') and prior['state']=='open'):
                    raise ValueError('Interrupted operation requires manual reconciliation')
            run = {'id': uuid4().hex, 'created_at': datetime.now(timezone.utc).isoformat(),
                   'state': 'open', 'documents': {}}
            folder = self.directory / run['id']
            folder.mkdir(parents=True, exist_ok=False)
            with (folder / 'snapshot.jsonl').open('x', encoding='utf-8') as out:
                for slug in self.reader.list():
                    revision, content = self.reader.read(slug)
                    out.write(json.dumps({'slug': slug, 'revision': revision, 'content': content}, ensure_ascii=False)+'\n')
            self._save(run)
            snapshots = sorted(self.directory.glob('*/snapshot.jsonl'), key=lambda p: p.stat().st_mtime_ns)
            for old in snapshots[:-10]:
                old.unlink()
            return {'run_id': run['id'], 'state': run['state']}

    def commit(self, run_id, slug, intent, body, expected_revision, *, _validated=False, confidence=None):
        """P3 must use this write boundary: before and after are durable before the write."""
        with self.lock:
            run = self._latest(run_id)
            if run.get('managed') and not _validated:
                raise ValueError('Managed dreams require validated dream writes')
            if run['state'] != 'open':
                raise ValueError('Run is not open')
            revision, before = self.reader.read(slug)
            if revision != expected_revision:
                raise ValueError('Stale dream write')
            if slug in run['documents'] and before != run['documents'][slug]['after']:
                raise ValueError('Memory changed outside this run')
            intent = deepcopy(intent)
            if intent.get('op') not in ('append_section', 'replace_section'):
                raise ValueError('Dream writes only append or replace a section')
            if intent['op'] == 'replace_section':
                section = next((s for s in (before or {}).get('sections', []) if s['sid'] == intent.get('sid')), None)
                if not section or not any(t in ['ppis.kind:'+k for k in KINDS] for t in section.get('tags', [])):
                    raise ValueError('Dream corrections require a kind-marked entry')
                tags = section.get('tags', [])
            else:
                if any('ppis.scope:public' in s.get('tags', []) for s in (before or {}).get('sections', [])):
                    raise ValueError('Dreams exclude public memory')
                tags = intent.get('tags', [])
            if 'ppis.scope:public' in tags:
                raise ValueError('Dreams exclude public memory')
            if 'ppis.scope:owner' not in tags or 'ppis.critical' in tags or 'ppis.archived' in tags:
                raise ValueError('Dream requires active noncritical owner memory')
            if not any('ppis.kind:'+k in tags for k in KINDS):
                raise ValueError('Dream requires a memory kind')
            if confidence is not None:
                tags=[t for t in tags if not t.startswith('ppis.confidence:')]+['ppis.confidence:'+confidence]
            intent.update(tags=[t for t in tags if not t.startswith('ppis.dream_run:')]+['ppis.dream_run:'+run_id],
                          visibility='owner_private', inject='on_demand')
            preview = self.changes.preview(slug, intent, body, expected_revision=revision)
            return self._commit_preview(run,slug,before,preview)

    def _commit_preview(self,run,slug,before,preview):
        prior = run['documents'].get(slug, {'before': before})
        run['documents'][slug] = {'before': prior['before'], 'after': preview['after']}
        run['state'] = 'writing'
        try:
            self._save(run)
        except Exception:
            self.changes.discard(preview['token'])
            raise
        saved = self.changes.commit_approved(preview['token'])
        run['state'] = 'open'
        self._save(run)
        return {'saved': True, 'revision': saved['_id'], 'run_id': run['id']}

    def _fingerprint(self):
        return fingerprint({slug: self.reader.read(slug)[1] for slug in self.reader.list()})

    def _restore(self, run_id, undo):
        run = self._latest(run_id)
        if run['state'] not in (('open','completed') if undo else ('undone',)):
            raise ValueError('No eligible latest run to restore')
        if not undo and self._fingerprint() != run['undone_fingerprint']:
            raise ValueError('Memory changed since undo')
        if undo:
            run['after_fingerprint'] = self._fingerprint()
        targets = {}
        for slug, doc in run['documents'].items():
            revision, current = self.reader.read(slug)
            expected = doc['after'] if undo else doc['undone']
            if current != expected:
                raise ValueError('Memory changed after the dream operation')
            if undo:
                target = deepcopy(doc['before'] or doc['after'])
                originals = {s['sid'] for s in (doc['before'] or {}).get('sections', [])}
                target['sections'] = deepcopy((doc['before'] or {}).get('sections', []))
                for section in doc['after']['sections']:
                    if section['sid'] not in originals:
                        archived = deepcopy(section)
                        archived['tags'] = list(dict.fromkeys(archived.get('tags', [])+['ppis.archived']))
                        target['sections'].append(archived)
                doc['undone'] = target
            else:
                target = deepcopy(doc['after'])
            targets[slug] = (revision, target)
        run['state'] = 'undoing' if undo else 'putting_back'
        self._save(run)
        for slug, (revision, target) in targets.items():
            # Reuse native revision/CAS/audit machinery to preserve exact section metadata.
            self.changes.docs._commit(slug, target, base_revision_id=revision,
                reason='Undo dream' if undo else 'Put back dream', author='owner:dream-recovery',
                mutation_id=uuid4().hex)
        actual = {slug: self.reader.read(slug)[1] for slug in targets}
        expected = {slug: target for slug, (_, target) in targets.items()}
        if fingerprint(actual) != fingerprint(expected):
            raise RuntimeError('Restore content fingerprint mismatch')
        whole = self._fingerprint()
        if not undo and whole != run['after_fingerprint']:
            raise RuntimeError('Put-back corpus fingerprint mismatch')
        if undo:
            run['undone_fingerprint'] = whole
        run['state'] = 'undone' if undo else 'restored'
        self._save(run)
        return {'run_id': run_id, 'state': run['state'], 'documents': len(targets), 'fingerprint': whole}

    def undo(self, run_id):
        with self.lock:
            return self._restore(run_id, True)

    def put_back(self, run_id):
        with self.lock:
            return self._restore(run_id, False)

    def learning_items(self):
        """Read configured frozen splits locally. Only train rows ever leave this boundary."""
        self._check()
        base = self.directory.parents[1].resolve()
        config = json.loads((self.directory.parent / 'dream-sources.json').read_text(encoding='utf-8-sig'))
        items = []
        for name, relative in config['splits'].items():
            if name not in ('interview', 'questionnaire'):
                raise ValueError('Unknown learning source')
            source = (base / relative).resolve()
            if not source.is_relative_to(base):
                raise ValueError('Private source required')
            frozen = json.loads(source.read_text(encoding='utf-8-sig'))
            encoded = json.dumps(frozen['data'], ensure_ascii=False, separators=(',', ':')).encode()
            if frozen.get('accepted') is not True or hashlib.sha256(encoded).hexdigest() != frozen.get('hash'):
                raise ValueError('Frozen learning source changed')
            data = frozen['data']
            held = {d['id'] for d in data['exam']}
            for row in data['train']:
                if row['id'] in held or row.get('partition') == 'validation':
                    raise ValueError('Held-back item refused')
                items.append({'id': name+':'+row['id'], 'question': row['question'][:1000],
                    'answer': row['answer'], 'explanation': row.get('explanation', ''),
                    'project': row.get('project'), 'date': row.get('date')})
        for answer_file in sorted((self.directory.parent / 'live-guesses').glob('*.answer.json')):
            answer = json.loads(answer_file.read_text(encoding='utf-8'))
            record = json.loads(answer_file.with_name(answer_file.name.replace('.answer.json','.json')).read_text(encoding='utf-8'))
            if answer.get('scored') is not True:
                continue
            if answer['id'] != record['id'] or answer['committedAt'] != record['committedAt'] or answer['answeredAt'] < record['committedAt']:
                raise ValueError('Invalid scored choice')
            selected = answer['answer']['selected']
            if not selected or any(v not in record['options'] for v in selected) or answer['answer'].get('custom'):
                raise ValueError('Invalid scored selection')
            items.append({'id':'live:'+record['id'], 'question':record['question'][:1000],
                'answer':selected, 'explanation':'', 'project':None, 'date':answer['answeredAt']})
        if not items or len({i['id'] for i in items}) != len(items):
            raise ValueError('Missing or duplicate learning items')
        return items

    def progress(self):
        """Count newly eligible learning choices; return no learning content."""
        with self.lock:
            items = self.learning_items()
            completed = []
            for path in self.directory.glob('*/run.json'):
                run = json.loads(path.read_text(encoding='utf-8'))
                if run.get('managed') and run.get('receipt', {}).get('finished_at'):
                    completed.append(run)
            last = max(completed, key=lambda r: (r['receipt']['finished_at'], r['id'])) if completed else None
            prior = {row['id'] for row in last['items']} if last else set()
            count = sum(row['id'] not in prior for row in items)
            return {'new_learning_choices':count, 'advice_threshold':30,
                    'last_completed_dream':last['id'] if last else None,
                    'advice':'30 new choices reached; consider starting a dream.' if count>=30 else 'Collect more scored learning choices; consider a dream at 30.',
                    'automatic_start':False}

    @staticmethod
    def _life_sources(slug, content, rejected=None):
        """Apply the same intake rules during snapshot selection and later delivery."""
        sections = (content or {}).get('sections', [])
        superseded = {s.get('corrects') for s in sections}
        for section in sections:
            tags = section.get('tags', [])
            sessions = [t.removeprefix('ppis.source_session:') for t in tags if t.startswith('ppis.source_session:')]
            key = 'memory:'+slug+'#'+section['sid']
            if 'ppis.scope:public' in tags:
                reason='Dreams exclude public memory'
            elif not slug.startswith('ppis-') or slug=='ppis-dream':
                reason='Outside ordinary PPIS save documents'
            elif section['sid'] in superseded:
                reason='Superseded section'
            elif section.get('visibility')!='owner_private':
                reason='Visibility is outside private owner intake'
            elif [t for t in tags if t.startswith('ppis.scope:')]!=['ppis.scope:owner']:
                reason='Requires owner scope'
            elif [t for t in tags if t.startswith('ppis.interlocutor:')]!=['ppis.interlocutor:owner']:
                reason='Requires owner attribution'
            elif len(sessions)!=1 or not sessions[0]:
                reason='Missing or ambiguous source session'
            elif sessions[0].startswith('onebot-') or 'ppis.identity_basis:qq-transport' in tags or any(t.startswith('ppis.qq_') for t in tags):
                reason='QQ transport or account metadata'
            elif 'ppis.critical' in tags or 'ppis.archived' in tags:
                reason='Critical or archived section'
            elif any(t.startswith(('ppis.source:', 'ppis.state:', 'ppis.persona:', 'ppis.role:', 'ppis.mission:', 'ppis.tool:')) for t in tags):
                reason='Restricted source, state or applicability'
            elif any(t.startswith('ppis.kind:') for t in tags):
                reason='Already kind-marked; outside ordinary save intake'
            elif not section.get('body','').strip():
                reason='Empty body'
            else:
                row={'id':key,'heading':section.get('heading',''),'text':section['body']}
                if section.get('entry_date'):row['entry_date']=section['entry_date']
                yield row
                continue
            if rejected is not None:rejected(key,reason)

    def _life_batch(self, run_id):
        seen = {}
        history = (json.loads(p.read_text(encoding='utf-8')) for p in self.directory.glob('*/run.json'))
        for prior in sorted(history, key=lambda r:(r['created_at'],r['id'])):
            if prior['state'] in ('completed','restored'):
                # Older receipts marked uncited offers reviewed. Use successful citations on every version.
                offered=prior.get('life_offered',{})
                for key in prior.get('life_used',[]):
                    seen[key]=offered[key]
        rows, rejections = [], []
        def reject(key,reason):
            # Section IDs can contain names even when their bodies are restricted.
            item=hashlib.sha256(key.encode()).hexdigest()
            rejections.append({'item':item,'reason':reason})
        with (self.directory / run_id / 'snapshot.jsonl').open(encoding='utf-8') as snapshot:
            for line in snapshot:
                doc = json.loads(line)
                for row in self._life_sources(doc['slug'], doc['content'],reject):
                    version=fingerprint(row)
                    if seen.get(row['id'])==version:reject(row['id'],'Unchanged since last cited write')
                    else:rows.append((row['id'],version))
        return sorted(rows),rejections

    def feed(self, run_id=None, offset=0, ref=None, *, finishing=None):
        """Read private-save diagnostics without starting a dream or reading source bodies."""
        with self.lock:
            self._check()
            if type(offset) is not int or offset<0:raise ValueError('Expected nonnegative feed offset')
            history=sorted((json.loads(p.read_text(encoding='utf-8')) for p in self.directory.glob('*/run.json')),
                           key=lambda r:(r['created_at'],r['id']))
            runs=[finishing if finishing is not None and r['id']==finishing['id'] else r
                  for r in history if 'life_index' in r]
            run=next((r for r in reversed(runs) if run_id is None or r['id']==run_id),None)
            if run is None:
                if run_id:raise ValueError('No private-save intake for this run')
                return {'run_id':None,'status':'No recorded private-save intake'}
            last=None
            last_delivery=None
            streak=0
            for r in runs:
                if r['life_index']:last=r['created_at']
                if r.get('life_offered'):last_delivery=r['id']
                if r.get('receipt',{}).get('finished_at'):
                    streak=0 if r['life_index'] else streak+1
                if r['id']==run['id']:break
            rejected=run.get('life_rejections')
            evidence='recorded' if rejected is not None else 'unavailable'
            snapshot=self.directory/run['id']/'snapshot.jsonl'
            if rejected is None and snapshot.is_file():
                accepted={k for k,_ in run['life_index']}
                rejected=[]
                def reconstruct(key,reason):
                    if key not in accepted:
                        rejected.append({'item':hashlib.sha256(key.encode()).hexdigest(),'reason':reason})
                with snapshot.open(encoding='utf-8') as source:
                    for line in source:
                        doc=json.loads(line)
                        for row in self._life_sources(doc['slug'],doc['content'],reconstruct):
                            reconstruct(row['id'],'Eligible by current rules; absent from recorded feed')
                evidence='reconstructed from retained snapshot using current intake rules'
            size=len(run['life_index'])
            counts={'run_id':run['id'],'feed_size':size,'items_accepted':size,
                    'items_considered':None if rejected is None else size+len(rejected),
                    'items_rejected':None if rejected is None else len(rejected),
                    'rejection_counts':None if rejected is None else dict(Counter(x['reason'] for x in rejected)),
                    'offered':len(run.get('life_offered',{})),'cited':len(run.get('life_used',[])),
                    'last_nonempty_feed_at':last,'last_run_with_offers':last_delivery,'rejection_evidence':evidence,
                    'consecutive_empty_completed_runs':streak,
                    'alert_threshold':3,'alert':streak>=3}
            if ref is not None:
                if not isinstance(ref,str) or not ref:raise ValueError('Expected a memory ref')
                key=ref if ref.startswith('memory:') else 'memory:'+ref
                digest=hashlib.sha256(key.encode()).hexdigest()
                counts['offered_to_model']=key in run.get('life_offered',{})
                counts['cited_in_write']=key in run.get('life_used',[])
                if rejected is None:
                    counts['item_status']='accepted' if any(k==key for k,_ in run['life_index']) else 'outside recorded feed'
                    return {**counts,'rejections':None,'next_offset':None}
                rejected=[x for x in rejected if x['item']==digest]
                counts['item_status']='rejected' if rejected else 'accepted' if any(k==key for k,_ in run['life_index']) else 'absent from snapshot'
            if rejected is None:return {**counts,'rejections':None,'next_offset':None}
            return {**counts,'rejections':rejected[offset:offset+20],
                    'next_offset':offset+20 if offset+20<len(rejected) else None}

    @staticmethod
    def _repeat_lines(text):
        return [line for line in text.splitlines() if re.fullmatch(r'Repeated: [0-9]{4}-[0-9]{2}-[0-9]{2}', line.strip())]

    def _corrections(self):
        from recall import Recall
        recall=Recall(self.reader.store,self.reader.owner)
        rows=recall.select({'destination':'local','interlocutor':'owner','correction_private':True,
                            'memory_kind':'correction'},explicit=True,review=True)['matches']
        return {r['ref']:r for r in rows if r.get('kind')=='correction' and r['scope']=='owner'
                and r['privacy']['visibility']=='owner_private' and r['interlocutor']=='owner'
                and not (r['source_platform'] or r['qq_sender'] or r['qq_chat'])
                and not str(r.get('source_session') or '').startswith(('onebot-','qq:'))}

    def _prepare_retest(self,run):
        history=(json.loads(p.read_text(encoding='utf-8')) for p in self.directory.glob('*/run.json'))
        prior=max((r for r in history if r.get('managed') and r.get('receipt') and r['state'] in ('completed','restored')),
                  key=lambda r:r['created_at'],default={})
        rows=self._corrections()
        previous=prior.get('retest',{})
        seen=previous.get('lines',{})
        cutoff=datetime.fromisoformat(prior['created_at']).astimezone().date().isoformat() if prior else ''
        if prior and not previous:
            # Legacy runs also snapshotted every section. Distinguish repeats on the same local day.
            old_snapshot=self.directory/prior['id']/'snapshot.jsonl'
            if old_snapshot.exists():
                with old_snapshot.open(encoding='utf-8') as source:
                    for line in source:
                        doc=json.loads(line)
                        for section in (doc['content'] or {}).get('sections',[]):
                            ref=doc['slug']+'#'+section['sid']
                            if ref in rows:seen[ref]=self._repeat_lines(section.get('body',''))
        times=dict(previous.get('times',{}))
        lines={ref:self._repeat_lines(row['text']) for ref,row in rows.items()}
        offered={}
        for ref,markers in lines.items():
            added=Counter(markers)-Counter(seen.get(ref,[]))
            if any(line.strip()[-10:]>=cutoff for line in added):
                times[ref]=times.get(ref,0)+1
                offered[ref]=rows[ref]['revision']
        run['retest']={'lines':lines,'times':times,'offered':offered,'rewritten':[]}
        return [{'ref':ref,'revision':revision,'text':rows[ref]['text'],'repeat_dreams':times[ref],
                 'rewrite_allowed':times[ref]<3} for ref,revision in offered.items()]

    def _rewrite_correction(self,run,ref,revision,body):
        state=run.get('retest',{})
        if not ref or not revision or state.get('offered',{}).get(ref)!=revision or ref in state.get('rewritten',[]):
            raise ValueError('Use an offered correction once with its exact revision')
        if state['times'][ref]>=3:raise ValueError('Repeated across three dreams; owner review required')
        row=self._corrections().get(ref)
        if not row or row['revision']!=revision:raise ValueError('Correction changed since dream start')
        if not isinstance(body,str) or not body.strip() or len(body)>400 or self._repeat_lines(body)!=state['lines'][ref]:
            raise ValueError('Use at most 400 characters and preserve all dated Repeated lines')
        slug,sid=ref.split('#',1)
        current,before=self.reader.read(slug)
        if current!=revision or (slug in run['documents'] and before!=run['documents'][slug]['after']):
            raise ValueError('Stale correction')
        section=next(s for s in before['sections'] if s['sid']==sid)
        intent={'op':'replace_section','sid':sid,'body_sha256':section['body_sha256'],'reason':'Owner-started correction retest'}
        preview=self.changes.preview(slug,intent,body,expected_revision=revision)
        state['rewritten'].append(ref)
        return self._commit_preview(run,slug,before,preview)

    def start(self, session_id, include_life=False):
        with self.lock:
            items = self.learning_items()  # Refuse missing/changed input before snapshot.
            run_id = self.snapshot()['run_id']
            run = self._latest(run_id)
            run.update(managed=True, session_id=session_id, items=items, served=[], searched_refs=None)
            corrections=self._prepare_retest(run)
            if include_life:
                run['life_index'],run['life_rejections'] = self._life_batch(run_id)
                run['life_offered'] = {}
                run['life_used'] = []
            self._save(run)
            first = self.batch(run_id, session_id, 0)
            first['repeated_corrections']=corrections
            if include_life:
                page = self.batch(run_id, session_id, source='memories')
                first['private_save_feed']={k:v for k,v in self.feed(run_id).items() if k not in ('rejections','next_offset')}
                first.update(memories=page['items'], next_memory_offset=page['next_offset'],
                             remaining_memories=max(0,page['total']-20))
            return first

    def _managed(self, run_id, session_id):
        run = self._latest(run_id)
        if not run.get('managed') or run.get('session_id') != session_id or run['state'] != 'open':
            raise ValueError('No active dream in this session')
        return run

    def batch(self, run_id, session_id, offset=0, ids=None, source='choices'):
        with self.lock:
            run = self._managed(run_id, session_id)
            if source=='memories':
                index = run.get('life_index')
                if index is None or type(offset) is not int or not 0<=offset<=len(index) or ids is not None:
                    raise ValueError('Use a valid memory batch offset in a V3 dream')
                rows = []
                for key, version in index[offset:offset+20]:
                    slug = key.removeprefix('memory:').split('#',1)[0]
                    rev, content = self.reader.read(slug)
                    for row in self._life_sources(slug,content):
                        if row['id']==key and fingerprint(row)==version:
                            revision = self.reader.read_revision(slug,rev) or {}
                            rows.append({**row,'document_saved_at':revision.get('created_at')})
                            run['life_offered'][key]=version
                            break
                run['served'] = list(dict.fromkeys(run['served']+[r['id'] for r in rows]))
                self._save(run)
                return {'run_id':run_id,'items':rows,'total':len(index),
                        'next_offset':offset+20 if offset+20<len(index) else None}
            if source!='choices':
                raise ValueError('Unknown dream source')
            allowed = {r['id']:r for r in run['items']}
            if ids is not None:
                if not isinstance(ids,list) or len(ids)>12 or any(i not in allowed for i in ids):
                    raise ValueError('Only learning item IDs may be fetched')
                rows = [allowed[i] for i in ids]
            else:
                if type(offset) is not int or offset<0 or offset>len(allowed):
                    raise ValueError('Invalid batch offset')
                rows = run['items'][offset:offset+12]
            run['served'] = list(dict.fromkeys(run['served']+[r['id'] for r in rows]))
            self._save(run)
            return {'run_id':run_id,'items':rows,'total':len(allowed),
                'next_offset':offset+12 if ids is None and offset+12<len(allowed) else None,
                'existing':self._kind_records() if offset==0 else []}

    def _kind_records(self):
        from recall import Recall
        rows = Recall(self.reader.store, self.reader.owner).select({'destination':'local','interlocutor':'owner'}, explicit=True, review=True)['matches']
        return [r for r in rows if r.get('kind') in KINDS and r['scope']=='owner'
                and r.get('interlocutor') in ('owner','legacy_unattributed') and not r.get('source_platform')
                and not r.get('qq_sender') and not r.get('qq_chat') and not (r.get('source_session') or '').startswith('onebot-')]

    def search(self, run_id, session_id, query):
        with self.lock:
            run = self._managed(run_id,session_id)
            if not isinstance(query,str) or not query.strip() or len(query)>1000:
                raise ValueError('Search before writing')
            from asuna.retrieval import terms
            wanted = set(terms(query))
            from recall import mentions_heading
            exact, related = [], []
            for row in self._kind_records():
                heading = row.get('heading', '')
                if row.get('kind') == 'person' and mentions_heading(query, heading):
                    exact.append(row)
                elif wanted.intersection(terms(heading+' '+row['text'])):
                    related.append(row)
            rows = exact + related
            run['searched_refs'] = [r['ref'] for r in rows]
            self._save(run)
            return {'matches':rows}

    def counts(self, run):
        created = corrected = 0
        for slug, doc in run['documents'].items():
            before = {s['sid']:s for s in (doc['before'] or {}).get('sections',[])}
            for section in self.reader.read(slug)[1]['sections']:
                if 'ppis.dream_run:'+run['id'] not in section.get('tags',[]):
                    continue
                if section['sid'] not in before: created += 1
                elif section != before[section['sid']]: corrected += 1
        return {'created':created,'corrected':corrected}

    def write(self, run_id, session_id, kind, confidence, evidence, body, heading=None, ref=None, revision=None):
        with self.lock:
            run = self._managed(run_id,session_id)
            if kind=='correction':
                return self._rewrite_correction(run,ref,revision,body)
            if run['searched_refs'] is None:
                raise ValueError('Search before every write')
            if kind not in KINDS or confidence not in ('low','medium','high'):
                raise ValueError('Invalid kind or confidence')
            minimum = 2 if kind in ('habit','style_note','decision_pattern') else 1
            if not isinstance(evidence,list) or not all(isinstance(e,str) for e in evidence) or len(set(evidence))!=len(evidence) or len(evidence)<minimum or any(e not in run['served'] for e in evidence):
                raise ValueError('Insufficient or unserved evidence')
            memory_ids = [e for e in evidence if e.startswith('memory:')]
            if memory_ids:
                if kind not in ('person','fact') or len(memory_ids)!=len(evidence):
                    raise ValueError('Life entries require only served private memory sources')
                if len(memory_ids)==1 and confidence!='low':
                    raise ValueError('Single-memory evidence requires low confidence')
                frozen = run['life_offered']
                for key in memory_ids:
                    slug = key.removeprefix('memory:').split('#',1)[0]
                    if not any(row['id']==key and fingerprint(row)==frozen[key] for row in self._life_sources(slug, self.reader.read(slug)[1])):
                        raise ValueError('Dream source changed; use a later dream')
                if kind=='person' and not ref:
                    if not isinstance(heading,str) or not heading.strip():
                        raise ValueError('Use the recorded name or username as the heading')
                    if any(r['kind']=='person' and r.get('heading','').strip().casefold()==heading.strip().casefold()
                           for r in self._kind_records()):
                        raise ValueError('Person already exists; search and correct it')
            if confidence=='high' and (not ref or len(evidence)<4):
                raise ValueError('New entries start low/medium; high needs four sources')
            if not isinstance(body,str) or not body.strip() or len(body)>8000:
                raise ValueError('Invalid dream text')
            tags=['ppis.scope:owner','ppis.interlocutor:owner','ppis.source_session:'+session_id,'ppis.kind:'+kind,'ppis.confidence:'+confidence]
            intent={'op':'replace_section' if ref else 'append_section','reason':'Owner-started dream','tags':tags,'heading':heading}
            if ref:
                if ref not in run['searched_refs']:
                    raise ValueError('Correction must be a searched kind entry')
                slug,sid=ref.split('#',1);intent['sid']=sid
                section=next(s for s in self.reader.read(slug)[1]['sections'] if s['sid']==sid)
                if 'ppis.kind:'+kind not in section.get('tags',[]):
                    raise ValueError('Preserve existing kind')
            else:
                if self.counts(run)['created']>=8:
                    raise ValueError('Eight new entries per dream')
                slug='ppis-dream';revision=self.reader.read(slug)[0]
            result=self.commit(run_id,slug,intent,body.rstrip()+'\n\nEvidence: '+', '.join(evidence),revision,_validated=True,confidence=confidence)
            run=self._latest(run_id);run['searched_refs']=None
            if memory_ids:
                run['life_used'] = list(dict.fromkeys(run['life_used']+memory_ids))
            self._save(run)
            return {**result,**self.counts(run)}

    def finish(self, run_id, session_id, summary):
        with self.lock:
            run=self._managed(run_id,session_id)
            if not isinstance(summary,str) or len(summary)>1000:raise ValueError('Invalid summary')
            try:
                from ppis.assembly.assemble import always_overflow, assemble
                from recall import Recall, mood_budget, preview_budget, correction_budget, people_budget
                recall=Recall(self.reader.store,self.reader.owner);recall.semantic=None
                settings_path=Path(__file__).resolve().parents[2]/'.private/cmps/settings.json'
                settings=json.loads(settings_path.read_text(encoding='utf-8-sig')) if settings_path.exists() else {}
                selection=recall.select({'destination':'local','interlocutor':'owner','role':settings.get('role'),'persona':settings.get('persona'),'face_start':True,'face_private':True})
                overflow=always_overflow(selection,correction_budget=correction_budget())
                lanes={k:{a:b for a,b in v.items() if a not in ('entries','omitted')} for k,v in assemble(selection,mood_budget=mood_budget(),preview_budget=preview_budget(),correction_budget=correction_budget(),people_budget=people_budget())['lanes'].items()}
            except Exception:
                overflow={'status':'unavailable','message':'overflow totals unavailable'}
                lanes={'status':'unavailable'}
            if self.usage:
                own_heads = {}
                for slug,base,section,target in self.usage.moves(self.reader):
                    if 'ppis.scope:public' in section.get('tags', []):
                        continue
                    revision,before=self.reader.read(slug)
                    if revision!=own_heads.get(slug,base):
                        raise ValueError('Memory changed during fading')
                    tracked=run['documents'].get(slug)
                    if tracked and tracked['after']!=before:
                        raise ValueError('Memory changed outside this dream')
                    tags=[t for t in section.get('tags',[]) if not t.startswith(FADED)]
                    if target=='never':
                        tags.append(FADED+self.usage.today().isoformat())
                    intent={'op':'set_tags','sid':section['sid'],'tags':tags,'inject':target,'reason':'Dream usage-based tier change'}
                    preview=self.changes.preview(slug,intent,expected_revision=revision)
                    run.setdefault('tier_moves',[]).append({'ref':slug+'#'+section['sid'],'from':section.get('inject','on_demand'),'to':target})
                    own_heads[slug]=self._commit_preview(run,slug,before,preview)['revision']
            receipt={**self.counts(run),'lanes':lanes,'always_overflow':{k:v for k,v in overflow.items() if k!='entries'},'overflow_context':'owner configured default face/role; conversation-start simulation; no project selector','summary':summary,'summary_evidence':'model_reported','counts_evidence':'native_run_marks','finished_at':datetime.now(timezone.utc).isoformat()}
            if self.usage:
                receipt['tier_moves']=run.get('tier_moves',[])
            if 'retest' in run:
                from recall import correction_budget
                state=run['retest']
                sizes=sorted(((len(r['text']),ref) for ref,r in self._corrections().items() if r['tier']=='always'),reverse=True)
                total=sum(n for n,_ in sizes)
                limit=correction_budget()
                receipt['correction_retest']={'in_force':len(state['lines']),'repeated':len(state['offered']),
                    'rewritten':len(state['rewritten']),'always_chars':total,'allowance':limit,
                    'longest':[ref for _,ref in sizes[:3]] if total>limit else [],
                    'not_held':[ref for ref in state['offered'] if state['times'][ref]>=3]}
                receipt['corrected']+=len(state['rewritten'])
            receipt['items_served']=len(set(run.get('served',[])))
            receipt['lanes_context'] = 'Automatic recall in a later private chat. The people_facts allowance measures delivery there. Dream writes are counted in created and corrected.'
            if 'life_offered' in run:
                receipt['private_chat_saves'] = {'offered': len(run['life_offered']), 'cited': len(run['life_used'])}
                changed = []
                for slug, doc in run['documents'].items():
                    before = {s['sid']:s for s in (doc['before'] or {}).get('sections',[])}
                    for s in doc['after']['sections']:
                        if s['sid'] in before and s != before[s['sid']]:
                            changed.append(slug+'#'+s['sid'])
                receipt['changed'] = changed
            run.update(state='completed',receipt=receipt)
            if 'life_index' in run:
                receipt['private_save_feed']={k:v for k,v in self.feed(run_id,finishing=run).items() if k not in ('rejections','next_offset')}
            self._save(run)
            return {'run_id':run_id,**receipt}
