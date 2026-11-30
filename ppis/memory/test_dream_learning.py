import json
import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from test_native_documents import NativeDocumentTests
from dream_runs import DreamRuns, fingerprint

class DreamLearningTests(NativeDocumentTests):
    def setUp(self):
        super().setUp()
        self.tmp=TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.base=Path(self.tmp.name)/'.private';self.folder=self.base/'learning-pilot/dream-runs'
        self.folder.parent.mkdir(parents=True)
        rows=[{'id':str(i),'question':'Synthetic choice','answer':'Synthetic owner answer','date':'2026-01-01','partition':'learning'} for i in range(14)]
        data={'train':rows,'exam':[{'id':'HELD_SECRET','answer':'DO_NOT_DELIVER'}]}
        frozen={'accepted':True,'data':data,'hash':hashlib.sha256(json.dumps(data,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()}
        (self.base/'split.json').write_text(json.dumps(frozen),encoding='utf-8')
        (self.folder.parent/'dream-sources.json').write_text(json.dumps({'splits':{'interview':'split.json'}}),encoding='utf-8')
        self.enabled=True;self.runs=DreamRuns(self.store,'owner',self.folder,enabled=lambda:self.enabled)
        mock=patch('recall.learning_enabled',return_value=True);mock.start();self.addCleanup(mock.stop)
        people=patch('recall.people_budget',return_value=0);people.start();self.addCleanup(people.stop)

    def start(self):
        batch=self.runs.start('owner-session');self.run=batch['run_id'];self.ids=[r['id'] for r in batch['items']];return batch

    def write(self, **extra):
        self.runs.search(self.run,'owner-session','Synthetic')
        return self.runs.write(self.run,'owner-session','habit','medium',self.ids[:2],'Synthetic pattern drawn from two decisions',heading='Synthetic habit',**extra)

    def ordinary(self, slug, body, tags=None):
        tags = ['ppis.scope:owner','ppis.interlocutor:owner','ppis.source_session:private-fixture'] if tags is None else tags
        self.docs.apply(slug, {'op':'append_section','heading':'Fixture','reason':'Synthetic',
                        'tags':tags,'visibility':'owner_private','inject':'on_demand'},
                        body,base_revision_id=self.reader.read(slug)[0],author='test',mutation_id=slug)

    def test_repeat_retest_three_dreams_and_undo(self):
        from datetime import date
        marker='Repeated: '+date.today().isoformat()
        tags=['ppis.kind:correction','ppis.scope:owner','ppis.interlocutor:owner','ppis.source_session:private-fixture']
        slug='ppis-repeat'
        self.ordinary(slug,'Use the exact identifier.',tags)
        self.docs.apply('ppis-quiet',{'op':'append_section','heading':'Quiet','reason':'Synthetic',
                         'tags':tags,'visibility':'owner_private','inject':'always'},'x'*2001,
                        base_revision_id=None,author='test',mutation_id='quiet')
        self.ordinary('ppis-foreign','Excluded\n'+marker,tags+['ppis.source:qq'])
        def begin():
            batch=self.runs.start('owner-session')
            return batch['run_id'],batch['repeated_corrections']
        def finish(run):
            return self.runs.finish(run,'owner-session','Fixture')['correction_retest']
        def repeat():
            rev,doc=self.reader.read(slug)
            section=doc['sections'][0]
            self.docs.apply(slug,{'op':'replace_section','sid':section['sid'],'reason':'Synthetic repeat'},
                            section['body']+'\n'+marker,base_revision_id=rev,author='test',mutation_id=rev)
        run,rows=begin();self.assertEqual(rows,[])
        with patch('recall.correction_budget',return_value=2000):
            initial=finish(run)
        self.assertEqual((initial['in_force'],initial['always_chars'],initial['allowance']),(2,2001,2000))
        self.assertEqual(len(initial['longest']),1)
        repeat()
        run,rows=begin();self.assertEqual(len(rows),1)
        entry=rows[0];ref=entry['ref'];rev=entry['revision']
        def write(text):
            return self.runs.write(run,'owner-session','correction',None,None,text,ref=ref,revision=rev)
        for bad in ['Dropped marker','x'*401+'\n'+marker]:
            with self.assertRaises(ValueError):write(bad)
        write('Use exact IDs when linking. Example: MixedCase stays MixedCase.\n'+marker)
        with self.assertRaises(ValueError):write(entry['text'])
        receipt=finish(run)
        self.assertEqual((receipt['repeated'],receipt['rewritten']),(1,1))
        self.runs.undo(run)
        self.assertEqual(self.reader.read(slug)[1]['sections'][0]['body'],entry['text'])
        self.runs.put_back(run)
        run,rows=begin();self.assertEqual(rows,[]);finish(run)
        repeat();run,rows=begin();self.assertEqual(rows[0]['repeat_dreams'],2);finish(run)
        repeat();run,rows=begin();self.assertFalse(rows[0]['rewrite_allowed'])
        rev=rows[0]['revision']
        with self.assertRaisesRegex(ValueError,'three dreams'):write(rows[0]['text'])
        self.assertEqual(finish(run)['not_held'],[ref])

    def test_life_entry_created_then_corrected_from_new_private_memory(self):
        for i in range(3):
            self.ordinary('ppis-fixture-'+str(i),'Alex works with the owner on project '+str(i))
        self.ordinary('imported-notebook','EXCLUDED_NOTEBOOK')
        self.ordinary('ppis-other', 'EXCLUDED_QQ',['ppis.scope:owner','ppis.interlocutor:owner','ppis.source_session:onebot-group-12','ppis.source:qq'])
        self.ordinary('ppis-legacy','EXCLUDED_UNATTRIBUTED', ['ppis.scope:owner'])
        batch=self.runs.start('owner-session',include_life=True)
        run=batch['run_id']
        ids=[r['id'] for r in batch['memories']]
        self.assertEqual(len(ids),3)
        self.assertNotIn('EXCLUDED',json.dumps(batch))
        for forbidden in ['memory:imported-notebook#fake','memory:ppis-other#fake']:
            with self.assertRaises(ValueError):self.runs.batch(run,'owner-session',ids=[forbidden])
        self.runs.search(run,'owner-session','🌙')
        with self.assertRaises(ValueError):self.runs.write(run,'owner-session','person','medium',ids[:1],'Fixture',heading='🌙')
        with self.assertRaises(ValueError):self.runs.write(run,'owner-session','habit','low',ids,'Fixture',heading='🌙')
        self.runs.write(run,'owner-session','person','medium',ids,'Works alongside the owner.',heading='🌙')
        person=self.runs.search(run,'owner-session','🌙')['matches'][0]
        for source in ids:self.assertIn(source,person['text'])
        with self.assertRaises(ValueError):self.runs.write(run,'owner-session','person','low',ids,'Duplicate',heading='🌙')
        first_receipt=self.runs.finish(run,'owner-session','Fixture')
        self.assertEqual(first_receipt['private_chat_saves'],{'offered':3,'cited':3})
        self.assertEqual(first_receipt['created'],1)
        self.assertFalse(first_receipt['lanes']['people_facts']['implemented'])
        self.assertIn('later private chat',first_receipt['lanes_context'])
        self.ordinary('ppis-new','Alex has moved to another team.')
        second=self.runs.start('owner-session',include_life=True)
        self.assertEqual(len(second['memories']),1)
        self.assertIn(person['ref'],[r['ref'] for r in second['existing']])
        run=second['run_id']
        match=self.runs.search(run,'owner-session','🌙')['matches'][0]
        self.runs.write(run,'owner-session','person','low',[second['memories'][0]['id']],
                        'Now on another team.',ref=match['ref'],revision=match['revision'])
        receipt=self.runs.finish(run,'owner-session','Fixture')
        self.assertEqual((receipt['created'],receipt['corrected'],receipt['changed']),(0,1,[person['ref']]))
        self.runs.undo(run)
        self.assertIn('Works alongside',self.reader.read('ppis-dream')[1]['sections'][0]['body'])
        retry=self.runs.start('owner-session',include_life=True)
        self.assertEqual(retry['memories'],second['memories'])

    def test_feed_accounting_and_alert(self):
        self.assertIsNone(self.runs.feed()['run_id'])
        self.ordinary('ppis-input','Ordinary fixture')
        self.ordinary('ppis-known','Existing fixture',['ppis.scope:owner','ppis.interlocutor:owner',
                      'ppis.source_session:private-fixture','ppis.kind:person'])
        start=lambda:self.runs.start('owner-session',include_life=True)
        def finish(batch):
            return self.runs.finish(batch['run_id'],'owner-session','fixture')['private_save_feed']
        first=start()
        initial=first['private_save_feed']
        self.assertEqual((initial['items_considered'],initial['items_accepted'],initial['items_rejected']),(2,1,1))
        self.assertEqual(initial['feed_size'],len(first['memories']))
        key='ppis-known#'+self.reader.read('ppis-known')[1]['sections'][0]['sid']
        detail=self.runs.feed(ref=key)
        self.assertEqual(detail['item_status'],'rejected')
        self.assertIn('kind-marked',detail['rejections'][0]['reason'])
        self.assertNotIn('Existing fixture',json.dumps(detail))
        self.runs.search(first['run_id'],'owner-session','Fixture')
        self.runs.write(first['run_id'],'owner-session','fact','low',[first['memories'][0]['id']],'Fixture fact',heading='Fixture')
        stamp=finish(first)['last_nonempty_feed_at']
        old=self.runs._latest(first['run_id']);old.pop('life_rejections');self.runs._save(old)
        legacy=self.runs.feed(ref=key)
        self.assertIn('reconstructed',legacy['rejection_evidence'])
        self.assertEqual(legacy['items_rejected'],1)
        for i in range(1,4):
            empty=finish(start())
            self.assertEqual(empty['consecutive_empty_completed_runs'],i)
            self.assertEqual(empty['alert'],i>=3)
            self.assertEqual(empty['last_nonempty_feed_at'],stamp)
            self.assertEqual(empty['rejection_counts']['Unchanged since last cited write'],1)
        self.ordinary('ppis-new','New private save')
        last=finish(start())
        self.assertEqual((last['alert'],last['consecutive_empty_completed_runs'],last['offered']),(False,0,1))
        self.assertEqual(self.runs.feed(first['run_id'])['last_nonempty_feed_at'],stamp)

    def test_life_batch_limit_and_edited_source(self):
        for i in range(21):self.ordinary('ppis-fixture-%02d'%i,'First content')
        first=self.runs.start('owner-session',include_life=True)
        self.assertEqual((len(first['memories']),first['remaining_memories']),(20,1))
        self.runs.finish(first['run_id'],'owner-session','Reviewed')
        # Reproduce legacy receipts that treated every offered version as processed.
        old=self.runs._latest(first['run_id'])
        old['life_reviewed']=dict(old['life_offered'])
        self.runs._save(old)
        slug='ppis-fixture-00'
        rev,doc=self.reader.read(slug)
        self.docs.apply(slug,{'op':'replace_section','sid':doc['sections'][0]['sid'],'reason':'Fixture edit'},
                        'Second content',base_revision_id=rev,author='test',mutation_id='edit')
        second=self.runs.start('owner-session',include_life=True)
        self.assertEqual(len(second['memories']),20)
        self.assertEqual(second['remaining_memories'],1)
        self.assertCountEqual([r['text'] for r in second['memories']],['First content']*19+['Second content'])

    def test_life_paging_scope_changes_and_cap_carryover(self):
        for i in range(21):self.ordinary('ppis-page-%02d'%i,'Source '+str(i))
        first=self.runs.start('owner-session',include_life=True)
        run=first['run_id']
        last=self.runs.batch(run,'owner-session',first['next_memory_offset'],source='memories')
        self.assertEqual(len(last['items']),1)
        self.assertIsNone(last['next_offset'])
        with self.assertRaises(ValueError):
            self.runs.batch(run,'owner-session',ids=['memory:imported-notebook#excluded'],source='memories')
        for row in first['memories'][:8]:
            self.runs.search(run,'owner-session',row['text'])
            self.runs.write(run,'owner-session','fact','low',[row['id']],row['text'],heading='Fixture')
        self.runs.finish(run,'owner-session','Stopped at the cap')
        following=self.runs.start('owner-session',include_life=True)
        self.assertEqual(len(following['memories']),13)
        row=following['memories'][0]
        slug=row['id'].split(':',1)[1].split('#')[0]
        rev,doc=self.reader.read(slug)
        self.docs.apply(slug,{'op':'replace_section','sid':doc['sections'][0]['sid'],
                        'tags':['ppis.scope:owner','ppis.source:qq'],'reason':'Fixture reclassification'},
                        'WITHDRAWN',base_revision_id=rev,author='test',mutation_id='scope-change')
        run=following['run_id']
        again=self.runs.batch(run,'owner-session',source='memories')
        self.assertNotIn(row['id'],[r['id'] for r in again['items']])
        self.runs.search(run,'owner-session','Fixture')
        with self.assertRaisesRegex(ValueError,'source changed'):
            self.runs.write(run,'owner-session','fact','low',[row['id']],'Do not save',heading='Fixture')

    def test_training_only_batches_and_evidence(self):
        first=self.start();self.assertEqual(len(first['items']),12);self.assertNotIn('DO_NOT_DELIVER',json.dumps(first))
        with self.assertRaises(ValueError):self.runs.batch(self.run,'owner-session',ids=['HELD_SECRET'])
        with self.assertRaises(ValueError):self.runs.batch(self.run,'other-session')
        with self.assertRaises(ValueError):self.runs.write(self.run,'owner-session','habit','low',self.ids[:2],'text',heading='No search')
        self.runs.search(self.run,'owner-session','Synthetic')
        for evidence in [self.ids[:1],['interview:12','interview:13'],['HELD_SECRET',self.ids[0]]]:
            with self.assertRaises(ValueError):self.runs.write(self.run,'owner-session','habit','medium',evidence,'text',heading='Bad evidence')
        second=self.runs.batch(self.run,'owner-session',12);self.assertEqual(len(second['items']),2)
        with self.assertRaises(ValueError):self.runs.commit(self.run,'bypass',{'op':'append_section'},'text',None)
        self.enabled=False
        with self.assertRaises(ValueError):self.runs.batch(self.run,'owner-session')

    def test_optional_overflow_failure_does_not_block_finish(self):
        self.start();self.write();before=self.snapshot()
        with patch('ppis.assembly.assemble.always_overflow',side_effect=RuntimeError('fixture')):
            result=self.runs.finish(self.run,'owner-session','Synthetic')
        self.assertEqual(result['created'],1)
        self.assertEqual(result['always_overflow']['status'],'unavailable')
        self.assertEqual(self.runs._latest(self.run)['state'],'completed')
        self.assertEqual(before,self.snapshot())

    def test_limit_finish_and_undo(self):
        self.start()
        for _ in range(8):self.write()
        before=self.snapshot()
        with self.assertRaises(ValueError):self.write()
        self.assertEqual(before,self.snapshot())
        receipt=self.runs.finish(self.run,'owner-session','Synthetic summary')
        self.assertEqual(receipt['created'],8);self.assertEqual(receipt['corrected'],0)
        self.assertEqual(receipt['always_overflow']['allowance'],8000)
        self.assertNotIn('entries',receipt['always_overflow'])
        self.assertEqual(receipt['lanes']['always_shown']['allowance'],8000)
        self.assertEqual(receipt['lanes']['people_facts']['implemented'],False)
        self.assertTrue(all('entries' not in row and 'omitted' not in row for row in receipt['lanes'].values()))
        after={s:self.reader.read(s)[1] for s in self.reader.list()}
        self.runs.undo(self.run);self.runs.put_back(self.run)
        self.assertEqual(after,{s:self.reader.read(s)[1] for s in self.reader.list()})

    def test_correction_before_state_and_high_confidence(self):
        self.docs.apply('ppis-old',{'op':'append_section','heading':'Synthetic old','reason':'test','tags':['ppis.scope:owner','ppis.kind:habit','ppis.confidence:low'],'visibility':'owner_private','inject':'on_demand'},'Synthetic original',base_revision_id=None,author='test',mutation_id='old')
        original=self.reader.read('ppis-old')[1];self.start()
        match=self.runs.search(self.run,'owner-session','Synthetic')['matches'][0]
        with self.assertRaises(ValueError):self.runs.write(self.run,'owner-session','habit','high',self.ids[:2],'Synthetic corrected',ref=match['ref'],revision=match['revision'])
        self.runs.write(self.run,'owner-session','habit','high',self.ids[:4],'Synthetic corrected',ref=match['ref'],revision=match['revision'])
        receipt=self.runs.finish(self.run,'owner-session','');self.assertEqual(receipt['corrected'],1)
        self.runs.undo(self.run);self.assertEqual(self.reader.read('ppis-old')[1],original)

    def test_missing_changed_or_overlapping_sources(self):
        f=self.base/'split.json';saved=json.loads(f.read_text())
        saved['data']['train'][0]['id']='HELD_SECRET'
        saved['hash']=hashlib.sha256(json.dumps(saved['data'],ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
        f.write_text(json.dumps(saved))
        with self.assertRaises(ValueError):self.runs.start('owner-session')
        self.assertFalse(self.folder.exists())
        f.unlink()
        with self.assertRaises(FileNotFoundError):self.runs.start('owner-session')

    def test_fading_and_return_with_real_dream_recovery(self):
        from datetime import date, timedelta
        from fading import UsageDates
        now = date.today()
        day = [now + timedelta(days=61)]
        usage = UsageDates(self.base/'usage.sqlite3',now,lambda:day[0])
        self.runs.usage = usage
        refs = {}
        for name,extra in [('idle',[]),('shown',[]),('read',[]),('critical',['ppis.critical']),('mood',['ppis.kind:mood']),('diary',['ppis.kind:diary']),('edited',[])]:
            slug='ppis-'+name
            self.ordinary(slug,'Fixture',['ppis.scope:owner']+extra)
            rev,doc=self.reader.read(slug)
            sec=doc['sections'][0]
            refs[name]=slug+'#'+sec['sid']
            if name=='edited':
                self.docs.apply(slug,{'op':'replace_section','sid':sec['sid'],'body_sha256':sec['body_sha256'],'reason':'fixture edit'},'Reviewed',base_revision_id=rev,author='owner',mutation_id='inspector')
        usage.since=day[0]
        self.assertEqual(list(usage.moves(self.reader)),[])
        usage.since=now
        usage.note([refs['shown']]);usage.note([refs['read']],read=True)
        self.start()
        receipt=self.runs.finish(self.run,'owner-session','fading test')
        self.assertEqual(receipt['tier_moves'],[{'ref':refs['idle'],'from':'on_demand','to':'never'}])
        def tier(): return self.reader.read('ppis-idle')[1]['sections'][0]['inject']
        self.assertEqual(tier(),'never');self.runs.undo(self.run);self.assertEqual(tier(),'on_demand')
        self.runs.put_back(self.run);self.assertEqual(tier(),'never')
        usage.note([refs['idle']],read=True)
        self.start();self.assertEqual(self.runs.finish(self.run,'owner-session','one read')['tier_moves'],[])
        day[0]+=timedelta(days=31)
        usage.note([refs['idle']],read=True)
        self.assertFalse(any(row[0]=='ppis-idle' for row in usage.moves(self.reader)))
        usage.note([refs['idle']],read=True)
        self.start();receipt=self.runs.finish(self.run,'owner-session','two reads')
        self.assertEqual(receipt['tier_moves'],[{'ref':refs['idle'],'from':'never','to':'on_demand'}])
        self.runs.undo(self.run);self.assertEqual(tier(),'never')

    def test_http_dream_workflow(self):
        from http.client import HTTPConnection
        from threading import Thread
        from server import MemoryServer
        server=MemoryServer(('127.0.0.1',0),self.store,'synthetic-token');server.dreams=self.runs
        from recall import Recall
        server.recall=Recall(self.store,'owner')
        worker=Thread(target=server.serve_forever,daemon=True);worker.start()
        def call(op,args,status=200):
            conn=HTTPConnection('127.0.0.1',server.server_port,timeout=3)
            try:
                conn.request('POST',op if op.startswith('/') else '/dream/'+op,json.dumps(args),{'Host':'127.0.0.1:3092','Authorization':'Bearer synthetic-token'})
                response=conn.getresponse();value=json.loads(response.read());self.assertEqual(response.status,status,value);return value
            finally:conn.close()
        try:
            self.assertEqual(call('progress',{})['new_learning_choices'],14)
            self.ordinary('ppis-http','Synthetic private source')
            from fading import UsageDates
            from datetime import date
            ref='ppis-http#'+self.reader.read('ppis-http')[1]['sections'][0]['sid']
            context={'destination':'local','interlocutor':'owner'}
            self.assertIsNone(server.usage)
            self.assertTrue(call('/usage/shown',{'refs':[ref]})['ok'])
            server.usage=UsageDates(self.base/'http-usage.sqlite3',date.today())
            call('/usage/shown',{'refs':[ref]})
            self.assertTrue(call('/fetch',{'context':context,'ref':ref,'explicit_read':True})['found'])
            with server.usage.connection() as db:
                self.assertEqual(db.execute('SELECT shown,last_read,prior_read FROM usage WHERE ref=?',(ref,)).fetchone(),
                                 (date.today().isoformat(),date.today().isoformat(),None))
            checked=call('/review/check',{'context':context,'tiers':{ref:'never','ppis-absent#gone':'on_demand'}})
            self.assertEqual(checked,{'moves':[{'ref':ref,'from':'never','to':'on_demand'}],
                                      'exceptions':[{'ref':'ppis-absent#gone','state':'missing'}]})
            remaining=call('/review',{'context':context,'skip_docs':['ppis-http']})
            self.assertFalse(any(x['ref']==ref for x in remaining['candidates']))
            self.assertTrue(any(x['ref']==ref for x in call('/review',{'context':context})['candidates']))

            first=call('start',{'session_id':'owner-session','include_life':True});base={'session_id':'owner-session','run_id':first['run_id']}
            page=call('batch',{**base,'source':'memories','offset':0})
            self.assertEqual(page['items'],first['memories'])
            self.assertIsNotNone(page['items'][0]['document_saved_at'])
            write={**base,'kind':'fact','body':'fixture','confidence':'medium','evidence':[page['items'][0]['id']]}
            self.assertEqual(call('write',write,400)['error'],'Search before every write')
            call('search',{**base,'query':'Synthetic'})
            self.assertEqual(call('write',write,400)['error'],'Single-memory evidence requires low confidence')
            mixed={**write,'evidence':write['evidence']+[first['items'][0]['id']]}
            self.assertEqual(call('write',mixed,400)['error'],'Life entries require only served private memory sources')
            call('write',{**write,'confidence':'low','heading':'Fixture fact'})
            call('search',{**base,'query':'Synthetic'})
            call('write',{**base,'kind':'habit','confidence':'low','evidence':[r['id'] for r in first['items'][:2]],'body':'Synthetic repeated decision pattern','heading':'Synthetic'})
            receipt=call('finish',{**base,'summary':'One synthetic pattern'});self.assertEqual(receipt['created'],2)
            self.assertEqual(receipt['private_chat_saves'],{'offered':1,'cited':1})
            call('undo',base);call('put-back',base)
        finally:server.shutdown();worker.join();server.server_close()

    def test_preview_allowance_in_receipt(self):
        self.start();self.write()
        with patch('recall.preview_budget',return_value=500),patch('recall.correction_budget',return_value=2000),patch('recall.people_budget',return_value=1400):
            receipt=self.runs.finish(self.run,'owner-session','Synthetic')
        self.assertEqual(receipt['lanes']['ordinary_previews']['allowance'],500)
        self.assertEqual(receipt['lanes']['corrections']['allowance'],2000)
        self.assertEqual(receipt['lanes']['people_facts']['allowance'],1400)
        self.assertTrue(receipt['lanes']['people_facts']['implemented'])
        self.assertNotIn('entries',receipt['lanes']['corrections'])
        self.assertTrue(receipt['lanes']['ordinary_previews']['implemented'])
        self.assertNotIn('entries',receipt['lanes']['ordinary_previews'])

    def test_preview_setting_fails_closed(self):
        from recall import preview_budget
        settings=self.base/'settings.json'
        with patch('recall.LEARNING_SETTINGS',settings):
            self.assertEqual(preview_budget(),0)
            for value,expected in [(500,500),(0,0),(501,0),(-1,0),(True,0),('500',0)]:
                settings.write_text(json.dumps({'enabled':True,'previewBudget':value}),encoding='utf-8')
                self.assertEqual(preview_budget(),expected)
            for body in ['broken','[]','null','{"enabled":false,"previewBudget":500}']:
                settings.write_text(body,encoding='utf-8');self.assertEqual(preview_budget(),0)

    def test_progress_counts_without_content_or_mutation(self):
        before=self.snapshot()
        first=self.runs.progress();self.assertEqual(first['new_learning_choices'],14)
        self.assertIsNone(first['last_completed_dream']);self.assertFalse(first['automatic_start'])
        self.assertNotIn('Synthetic',json.dumps(first));self.assertEqual(before,self.snapshot())
        self.start();self.assertEqual(self.runs.progress()['new_learning_choices'],14)
        self.write();self.runs.finish(self.run,'owner-session','Synthetic')
        self.assertEqual(self.runs.progress()['new_learning_choices'],0)
        self.runs.undo(self.run);self.assertEqual(self.runs.progress()['new_learning_choices'],0)
        self.runs.put_back(self.run);self.assertEqual(self.runs.progress()['new_learning_choices'],0)
        self.runs.snapshot();self.assertEqual(self.runs.progress()['last_completed_dream'],self.run)
        self.enabled=False
        with self.assertRaises(ValueError):self.runs.progress()

    def test_progress_scored_choices_and_threshold(self):
        self.start();self.write();self.runs.finish(self.run,'owner-session','Synthetic')
        folder=self.folder.parent/'live-guesses';folder.mkdir()
        def choice(i,scored):
            row={'id':str(i),'committedAt':'2026-01-01T01:00:00Z','question':'PRIVATE_QUESTION','options':['A','B']}
            answer={**row,'answeredAt':'2026-01-01T01:00:01Z','scored':scored,'answer':{'selected':['A']}}
            (folder/f'{i}.json').write_text(json.dumps(row),encoding='utf-8')
            (folder/f'{i}.answer.json').write_text(json.dumps(answer),encoding='utf-8')
        choice('unscored',False)
        for i in range(29):choice(i,True)
        self.assertEqual(self.runs.progress()['new_learning_choices'],29)
        choice(29,True);result=self.runs.progress()
        self.assertEqual(result['new_learning_choices'],30);self.assertIn('reached',result['advice'])
        self.assertNotIn('PRIVATE_QUESTION',json.dumps(result));self.assertFalse(result['automatic_start'])

    def test_correction_kind_reserved_until_v2(self):
        self.start();self.runs.search(self.run,'owner-session','Synthetic')
        with self.assertRaises(ValueError):self.runs.write(self.run,'owner-session','correction','medium',self.ids[:2],'Synthetic',heading='Synthetic')
        self.assertEqual(self.runs.counts(self.runs._latest(self.run)),{'created':0,'corrected':0})
