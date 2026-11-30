"""Scoped current-document recall. Uses Asuna's lexical terms and native tiers.

No cooling, promotion or migration. Optional local embeddings populate derived native index rows.
"""
import json
import re
import unicodedata
from pathlib import Path
from datetime import datetime, timezone
from cloud_policy import cloud_policy
from emotion_state import select_states
from asuna.retrieval import terms
from asuna import memory_tiers
from native_documents import NativeDocuments


FACE_KINDS={'mood','diary'}
KINDS={'fact','person','habit','decision_pattern','style_note','correction'}
LEARNING_SETTINGS=Path(__file__).resolve().parents[2]/'.private/ppis/learning-settings.json'

def mentions_heading(query, heading):
    """Match an intact stored identifier, including ones the lexical tokenizer skips."""
    name = heading.strip().removeprefix('@')
    if not name:
        return False
    # A dot or hyphen between identifier characters belongs to the handle.
    boundary = r'[\w@]|[.-](?=\w)'
    pattern = r'(?<![\w@])(?<!\w[.-])@?' + re.escape(name) + r'(?!' + boundary + ')'
    for match in re.finditer(pattern, query, re.IGNORECASE):
        neighbours = query[max(0, match.start()-1):match.start()] + query[match.end():match.end()+1]
        if not any(unicodedata.category(c)[0] in ('M', 'S') or c == '\u200d' for c in neighbours):
            return True
    return False


def learning_enabled():
    try:return json.loads(LEARNING_SETTINGS.read_text(encoding='utf-8-sig')).get('enabled') is True
    except (OSError,ValueError,AttributeError):return False


def mood_budget():
    try:
        s=json.loads(LEARNING_SETTINGS.read_text(encoding='utf-8-sig'));n=s.get('moodDiaryBudget',0)
        return n if s.get('enabled') is True and type(n) is int and 0<=n<=900 else 0
    except (OSError,ValueError,AttributeError):return 0


def preview_budget():
    try:
        s=json.loads(LEARNING_SETTINGS.read_text(encoding='utf-8-sig'));n=s.get('previewBudget',0)
        return n if s.get('enabled') is True and type(n) is int and 0<=n<=500 else 0
    except (OSError,ValueError,AttributeError):return 0


def correction_budget():
    try:
        s=json.loads(LEARNING_SETTINGS.read_text(encoding='utf-8-sig'));n=s.get('correctionBudget',0)
        return n if s.get('enabled') is True and type(n) is int and 0<=n<=2000 else 0
    except (OSError,ValueError,AttributeError):return 0


def people_budget():
    try:
        s=json.loads(LEARNING_SETTINGS.read_text(encoding='utf-8-sig'))
        n=s.get('peopleFactsBudget',0)
        return n if s.get('enabled') is True and type(n) is int and 0<=n<=1400 else 0
    except (OSError,ValueError,AttributeError):return 0


def face_time(tags):
    values=[t[len('ppis.face_at:'):] for t in tags if t.startswith('ppis.face_at:')]
    try:
        value=datetime.fromisoformat(values[0].replace('Z','+00:00')) if len(values)==1 else None
        return value if value and value.tzinfo else None
    except (ValueError,TypeError):return None


def kind_recall_enabled():
    try:return json.loads(LEARNING_SETTINGS.read_text(encoding='utf-8-sig')).get('recallByKind') is True
    except (OSError,ValueError,AttributeError):return False


def public_memory_enabled():
    try:return json.loads(LEARNING_SETTINGS.read_text(encoding='utf-8-sig')).get('publicMemory') is True
    except (OSError,ValueError,AttributeError):return False


def scope_of(slug, content, section, legacy_conversations=None):
    tags=section.get('tags',[])
    scopes=[tag[11:] for tag in tags if tag.startswith('ppis.scope:')]
    if len(scopes)>1:return None
    if scopes:return scopes[0]
    source=(content.get('source') or {}).get('source_identity','')
    if source in ('USER.md','MEMORY.md') or source.startswith('memory.json#/'):return 'owner'
    if source.startswith('projects/') and source.endswith('/memory.md'):
        return 'project:'+source.split('/')[1]
    if source in (legacy_conversations or {}):
        return 'conversation:'+legacy_conversations[source]
    # Unverified legacy identifiers remain excluded from automatic recall.
    return None


def applicable(scope, tags, context):
    if scope == 'public':return True
    chats=[t[len('ppis.qq_chat:'):] for t in tags if t.startswith('ppis.qq_chat:')]
    if chats and context.get('qq_chat') not in chats:return False
    speaker=context.get('recall_interlocutor',context.get('interlocutor','owner'))
    aliases={speaker}
    if context.get('qq_owner') is True and context.get('qq_sender') and speaker in ('owner',context['qq_sender']):
        aliases.update(('owner',context['qq_sender']))
    attributed=[t[len("ppis.interlocutor:"): ] for t in tags if t.startswith('ppis.interlocutor:')]
    if len(attributed)>1:return False
    if attributed and attributed[0]!='owner' and attributed[0] not in aliases:return False
    if context.get('recall_interlocutor') and (not attributed or attributed[0] not in aliases):return False
    if scope in {'interlocutor:'+identity for identity in aliases}:pass
    elif scope=='owner':pass
    elif scope=='project:'+str(context.get('project')):pass
    elif scope=='conversation:'+str(context.get('conversation')):pass
    else:return False
    for key in ('role','persona','mission','tool'):
        choices=[tag[len('ppis.'+key+':'):] for tag in tags if tag.startswith('ppis.'+key+':')]
        if choices and context.get(key) not in choices:return False
    return True


class Recall:
    def __init__(self,store,owner):
        self.reader=NativeDocuments(store,owner);self.store=store;self.owner=owner
        self.semantic=None
        if store.config.get("embedding"):
            from semantic import SemanticRecall
            self.semantic=SemanticRecall(store,owner)

    def select(self,context,query='',explicit=False,review=False,retained=(),refs=()):
        public = context.get('place') == 'public'
        if context.get('destination')!='local' and not (context.get('destination')=='cloud' and public):
            raise ValueError('Verified local destination required for private memory')
        public_enabled = public_memory_enabled() if public else False
        learning=learning_enabled();face_enabled=mood_budget()>0;face_records=[];now=datetime.now(timezone.utc)
        people = (learning and context.get('people_facts_private') is True and not explicit and not review
                  and context.get('interlocutor')=='owner' and context.get('source_platform')!='qq'
                  and not context.get('qq_chat') and not context.get('qq_owner')
                  and not str(context.get('conversation','')).startswith(('onebot-','qq:')))
        person_headings={}
        kind_filter=context.get('memory_kind') if learning else None
        if kind_filter is not None and (not explicit or not isinstance(kind_filter,str) or kind_filter not in KINDS|(FACE_KINDS if face_enabled else set())):raise ValueError('Invalid explicit kind filter')
        placements={(r['doc'],r['sid']):r['place'] for r in memory_tiers.items(self.store,self.owner).rows()}
        selected=[];related=[];unmapped=0;states=[];candidates=[];eligible=[]
        for slug in self.reader.list():
            revision,content=self.reader.read(slug)
            if not content:continue
            sections=content.get('sections',[])
            corrected={s.get('corrects') for s in sections if s.get('corrects')}
            for section in sections:
                sid=section['sid'];tags=section.get('tags',[])
                if sid in corrected or 'ppis.archived' in tags:continue
                scope=scope_of(slug,content,section,self.store.config.get('legacy_conversations'))
                if public:
                    # Public access is an allow-list; inferred legacy scope never qualifies.
                    if not public_enabled or [t for t in tags if t.startswith('ppis.scope:')] != ['ppis.scope:public']:continue
                elif scope is None:
                    unmapped+=1
                    # Explicit owner search is an Inspector capability, never automatic injection.
                    if not (explicit and context.get('owner_search') is True):continue
                elif not applicable(scope,tags,context):continue
                kinds=[t[len('ppis.kind:'):] for t in tags if t.startswith('ppis.kind:')]
                kind=kinds[0] if len(kinds)==1 and kinds[0] in KINDS|FACE_KINDS else None
                if scope == 'public':
                    if review:
                        continue
                    kind = None
                qq_context = (context.get('source_platform')=='qq' or context.get('qq_chat') or context.get('qq_owner')
                              or str(context.get('conversation','')).startswith(('onebot-','qq:')))
                private_person = kind=='person' and scope=='owner' and section.get('visibility','owner_private')=='owner_private' and not any(
                    t.startswith(('ppis.source:','ppis.qq_chat:','ppis.qq_sender:')) for t in tags)
                if private_person and qq_context:
                    continue
                if kind=='correction' and (context.get('correction_private') is False or context.get('interlocutor','owner')!='owner' or context.get('source_platform')=='qq' or context.get('qq_owner') or context.get('qq_chat') or str(context.get('conversation','')).startswith('onebot-') or context.get('recall_interlocutor') not in (None,'owner')):continue
                is_face=kind in FACE_KINDS
                if is_face:
                    if not face_enabled or context.get('face_private') is not True or scope!='owner' or context.get('interlocutor')!='owner' or context.get('source_platform')=='qq' or context.get('qq_owner') or str(context.get('conversation','')).startswith('onebot-') or context.get('recall_interlocutor') not in (None,'owner'):continue
                    personas=[t[len('ppis.persona:'):] for t in tags if t.startswith('ppis.persona:')]
                    if len(personas)!=1 or not context.get('persona') or personas[0]!=context['persona'] or any(t.startswith(('ppis.qq_','ppis.source:qq')) for t in tags):continue
                if kind_filter is not None and kind!=kind_filter:continue
                text=section.get('body','')
                tier=memory_tiers.TO_INJECT.get(placements.get((slug,sid)),section.get('inject','on_demand'))
                critical='ppis.critical' in tags or slug=='pinned-owner-hard-rules'
                if scope == 'public':tier='on_demand';critical=False
                score_tags=[t for t in tags if not t.startswith(('ppis.linked_qq:','ppis.kind:','ppis.confidence:','ppis.dream_run:'))]
                score=len(terms(query)&terms(text+' '+section.get('heading','')+' '+' '.join(score_tags)))
                record={'ref':slug+'#'+sid,'revision':revision,'text':text,'scope':scope or 'unmapped',
                    'tier':tier,'critical':critical,'score':score,
                    'privacy':{'visibility':section.get('visibility','owner_private'),'cloud_eligibility':cloud_policy(tags),'export_enabled':False},
                    'applicability':{key:[t[len('ppis.'+key+':'):] for t in tags if t.startswith('ppis.'+key+':')] for key in ('role','persona','mission','tool')},
                    'interlocutor':next((t.split(':',1)[1] for t in tags if t.startswith('ppis.interlocutor:')),'legacy_unattributed'),
                    'source_platform':next((t.split(':',1)[1] for t in tags if t.startswith('ppis.source:')),None),
                    'qq_sender':next((t.split(':',1)[1] for t in tags if t.startswith('ppis.qq_sender:')),None),
                    'qq_chat':next((t.split(':',1)[1] for t in tags if t.startswith('ppis.qq_chat:')),None),
                    'source_session':next((t.split(':',1)[1] for t in tags if t.startswith('ppis.source_session:')),None)}
                if (private_person and not review and learning and context.get('correction_private') is True
                    and context.get('interlocutor')=='owner' and context.get('recall_interlocutor') in (None,'owner')
                    and record['interlocutor'] in ('owner','legacy_unattributed')):
                    links=[t.split(':',1)[1] for t in tags if t.startswith('ppis.linked_qq:')]
                    if len(links)==1 and re.fullmatch(r'[1-9][0-9]{0,19}',links[0]):
                        record['linked_qq']=links[0]
                        if not explicit:
                            record['text']='Owner-linked QQ account: '+links[0]+'\n'+text
                if learning and kind:
                    if review and kind in ('person','fact'):
                        record['heading'] = section.get('heading','')
                    record['kind']=kind
                    if kind=='correction':record['correction_created_at']=next((t.split(':',1)[1] for t in tags if t.startswith('ppis.correction_at:')),'')
                    record['confidence']=next((t.split(':',1)[1] for t in tags if t.startswith('ppis.confidence:') and t.split(':',1)[1] in ('low','medium','high')),None)
                    record['dream_run']=next((t.split(':',1)[1] for t in tags if t.startswith('ppis.dream_run:')),None)
                if (people or (explicit and not review and learning)) and kind in ('person','fact') and scope=='owner' and not critical and tier=='on_demand' and not record['source_platform'] and not record['qq_sender'] and not record['qq_chat'] and record['interlocutor'] in ('owner','legacy_unattributed') and record['privacy']['visibility']=='owner_private':
                    person_headings[record['ref']]=section.get('heading','')
                if is_face:
                    if review:continue
                    stamp=face_time(tags)
                    if stamp is None or stamp>now:continue
                    days=(now-stamp).total_seconds()/86400
                    if kind=='mood' and days>=7:continue
                    record.update(kind=kind,face_at=stamp.isoformat(),face_age_days=int(days),face_stale=days>1)
                    if explicit:
                        eligible.append(record);related.append(record)
                    elif context.get('face_start') is True or ('face_start' in context and record['ref'] in retained):face_records.append(record)
                    continue
                if review:
                    if context.get('interlocutor','owner')!='owner' and record['interlocutor']!=context['interlocutor']:continue
                    if slug.startswith('ppis-') and not critical and not any(t.startswith('ppis.state:') for t in tags):related.append(record)
                    continue
                if scope != 'public' and any(t.startswith('ppis.state:') for t in tags):
                    if record['ref'] in refs:record['score']=max(1,score)
                    states.append((record,tags));continue
                if explicit or critical or tier!='never':eligible.append(record)
                if critical or tier=='always':selected.append(record)
                elif explicit or tier!='never':
                    candidates.append(record)
                    if score:related.append(record)
        coverage='current-document lexical; semantic unavailable'
        if self.semantic and not review:
            hits,coverage=self.semantic.search(candidates,query)
            lexical=sorted(related,key=lambda r:(-r['score'],r['ref']))
            ranks={r['ref']:1/(60+i) for i,r in enumerate(lexical,1)}
            by_ref={r['ref']:r for r in lexical}
            for i,(record,similarity) in enumerate(hits,1):
                record['semantic_score']=similarity
                ranks[record['ref']]=ranks.get(record['ref'],0)+1/(60+i)
                by_ref[record['ref']]=record
            related=sorted(by_ref.values(),key=lambda r:(-ranks[r['ref']],r['ref']))
        current,history=select_states(states,datetime.now(timezone.utc),explicit)
        selected.extend(current);related.extend(history);eligible.extend(current)
        if not self.semantic or review:related.sort(key=lambda r:(-r['score'],r['ref']))
        kind_result={}
        if learning and kind_recall_enabled() and not explicit and not review:
            kind_result['kind_matches']=[r for r in related if r.get('kind') in ('decision_pattern','habit','style_note')
                and r['tier']!='never' and not r.get('emotion_state')
                and (r.get('score',0)>=2 or r.get('semantic_score',0)>=0.45)][:4]
        if people or (explicit and not review and learning):
            named = [r for r in candidates if r.get('kind') == 'person' and r['ref'] in person_headings
                     and mentions_heading(query, person_headings[r['ref']])]
            named_refs = {r['ref'] for r in named}
            if explicit:
                related = named + [r for r in related if r['ref'] not in named_refs]
        if people:
            relevant = [r for r in related if r['ref'] in person_headings and r['ref'] not in named_refs
                        and (r.get('score', 0) >= 2 or r.get('semantic_score', 0) >= 0.45)]
            kind_result['people_matches'] = [{**r, 'heading': person_headings[r['ref']]} for r in named + relevant]
            kind_result['eligible_people_revisions'] = {r['ref']: r['revision'] for r in eligible
                                                       if r['ref'] in retained and r['ref'] in person_headings}
        if face_enabled and not explicit and not review and 'face_start' in context:
            ordered=sorted(face_records,key=lambda r:(r['face_at'],r['ref']),reverse=True)
            kind_result['mood_matches']=[r for r in ordered if r['kind']=='mood'][:1]+[r for r in ordered if r['kind']=='diary'][:2]
        return {**kind_result,'selected':selected,'matches':related if (review or public) else related[:(24 if explicit else 6)],
                'coverage':coverage,
                'unmapped_sections':unmapped,
                'retained':{r['ref']:r for r in eligible if r['ref'] in retained},
                'requested':[r for r in eligible+history if r['ref'] in refs]}
