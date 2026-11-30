import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from test_native_documents import NativeDocumentTests
from dream_runs import DreamRuns, fingerprint

class DreamRunTests(NativeDocumentTests):
    def setUp(self):
        super().setUp()
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.on = True
        self.runs = DreamRuns(self.store, 'owner', self.tmp.name, enabled=lambda: self.on)
        self.docs.apply('dream-fixture', {'op':'append_section','heading':'Existing','reason':'dream-fixture',
            'tags':['ppis.scope:owner','ppis.kind:habit'],'visibility':'owner_private','inject':'on_demand'},
            'Original',base_revision_id=None,author='test',mutation_id='seed')

    def write(self, run, slug, heading, body, sid=None):
        intent = {'op':'replace_section' if sid else 'append_section','reason':'Synthetic dream',
                  'heading':heading,'tags':['ppis.scope:owner','ppis.kind:habit']}
        if sid: intent['sid'] = sid
        return self.runs.commit(run,slug,intent,body,self.reader.read(slug)[0])

    def content(self):
        return {slug:self.reader.read(slug)[1] for slug in self.reader.list()}

    def test_public_intake_and_write_refusal(self):
        tags=['ppis.scope:public','ppis.kind:fact']
        for n, extra in enumerate([[], ['ppis.scope:owner']]):
            slug='ppis-synthetic-public-'+str(n)
            self.docs.apply(slug,{'op':'append_section','heading':'Joke','reason':'fixture','tags':tags+extra},
                            'Made-up memory',base_revision_id=None,author='test',mutation_id=slug)
            rev, doc=self.reader.read(slug)
            excluded=[]
            self.assertEqual(list(self.runs._life_sources(slug,doc,lambda ref,reason:excluded.append(reason))),[])
            self.assertEqual(excluded,['Dreams exclude public memory'])
            run=self.runs.snapshot()['run_id']
            with self.assertRaisesRegex(ValueError,'Dreams exclude public memory'):
                self.write(run,slug,'Joke','Another joke',doc['sections'][0]['sid'])
            with self.assertRaisesRegex(ValueError,'Dreams exclude public memory'):
                self.write(run,slug,'Another section','Made-up text')
            self.assertEqual(self.reader.read(slug)[0],rev)


    def test_snapshot_undo_put_back(self):
        before=self.content()
        run=self.runs.snapshot()['run_id']
        lines=[json.loads(line) for line in (Path(self.tmp.name)/run/'snapshot.jsonl').read_text(encoding='utf-8').splitlines()]
        self.assertEqual(lines[0]['content'],before['dream-fixture'])
        self.write(run,'dream-fixture','Existing','Corrected',before['dream-fixture']['sections'][0]['sid'])
        self.write(run,'dream-fixture','New one','First addition')
        self.write(run,'new-doc','New two','Second addition')
        after=self.content()
        self.assertEqual(self.runs.undo(run)['state'],'undone')
        undone=self.content()
        self.assertEqual(undone['dream-fixture']['sections'][0],before['dream-fixture']['sections'][0])
        self.assertTrue(all('ppis.archived' in s['tags'] for s in [undone['dream-fixture']['sections'][1],undone['new-doc']['sections'][0]]))
        self.assertEqual(self.runs.put_back(run)['state'],'restored')
        self.assertEqual(fingerprint(self.content()),fingerprint(after))
        with self.assertRaises(ValueError): self.runs.put_back(run)
        with self.assertRaises(ValueError): self.runs.undo(run)

    def test_off_latest_retention_restart_and_conflict(self):
        run=self.runs.snapshot()['run_id']
        self.write(run,'dream-fixture','Extra','new')
        self.on=False
        for action in [lambda:self.runs.snapshot(),lambda:self.runs.undo(run),lambda:self.runs.put_back(run),lambda:self.write(run,'dream-fixture','X','x')]:
            with self.assertRaises(ValueError): action()
        self.on=True
        self.runs=DreamRuns(self.store,'owner',self.tmp.name,enabled=lambda:self.on)
        self.runs.undo(run)
        newer=self.runs.snapshot()['run_id']
        with self.assertRaises(ValueError): self.runs.put_back(run)
        for _ in range(11): self.runs.snapshot()
        self.assertEqual(len(list(Path(self.tmp.name).glob('*/snapshot.jsonl'))),10)
        latest=self.runs.snapshot()['run_id']
        self.write(latest,'dream-fixture','Fresh','one')
        rev,content=self.reader.read('dream-fixture')
        self.docs.apply('dream-fixture',{'op':'replace_section','sid':content['sections'][0]['sid'],'reason':'External edit'},'Later owner correction',base_revision_id=rev,author='owner',mutation_id='external')
        before=self.snapshot()
        with self.assertRaises(ValueError): self.runs.undo(latest)
        self.assertEqual(self.snapshot(),before)

    def test_interrupted_commit_refuses_automatic_recovery(self):
        run=self.runs.snapshot()['run_id']
        with patch.object(self.runs.changes,'commit_approved',side_effect=RuntimeError('Synthetic failure')):
            with self.assertRaises(RuntimeError): self.write(run,'dream-fixture','Extra','new')
        self.assertEqual(self.runs._latest()['state'],'writing')
        with self.assertRaises(ValueError): self.runs.snapshot()
        with self.assertRaises(ValueError): self.runs.undo(run)

    def test_before_receipt_precedes_commit(self):
        run=self.runs.snapshot()['run_id']
        original=self.runs.changes.commit_approved
        def check(token):
            saved=self.runs._latest()
            self.assertEqual(saved['state'],'writing')
            self.assertEqual(saved['documents']['dream-fixture']['before'],self.reader.read('dream-fixture')[1])
            return original(token)
        with patch.object(self.runs.changes,'commit_approved',side_effect=check):
            self.write(run,'dream-fixture','Extra','new')

    def test_service_routes_auth_off_and_round_trip(self):
        from http.client import HTTPConnection
        from threading import Thread
        from server import MemoryServer
        server=MemoryServer(('127.0.0.1',0),self.store,'synthetic-token')
        server.dreams=self.runs
        worker=Thread(target=server.serve_forever,daemon=True);worker.start()
        def call(route,payload,authorized=True):
            conn=HTTPConnection('127.0.0.1',server.server_port,timeout=3)
            try:
                conn.request('POST',route,json.dumps(payload),{'Host':'127.0.0.1:3092','Authorization':'Bearer '+('synthetic-token' if authorized else 'wrong')})
                res=conn.getresponse();return res.status,json.loads(res.read())
            finally:conn.close()
        try:
            self.assertEqual(call('/dream/snapshot',{},False)[0],401)
            self.on=False
            self.assertEqual(call('/dream/snapshot',{})[0],400)
            self.on=True
            status,started=call('/dream/snapshot',{});self.assertEqual(status,200)
            run=started['run_id'];rev=self.reader.read('dream-fixture')[0]
            status,result=call('/dream/commit',{'run_id':run,'slug':'dream-fixture','expected_revision':rev,'body':'Synthetic new entry','intent':{'op':'append_section','heading':'HTTP fixture','reason':'test','tags':['ppis.scope:owner','ppis.kind:habit']}})
            self.assertEqual(status,200);self.assertTrue(result['saved'])
            after=self.content()
            self.assertEqual(call('/dream/undo',{'run_id':run})[0],200)
            self.assertEqual(call('/dream/put-back',{'run_id':run})[0],200)
            self.assertEqual(self.content(),after)
            self.assertEqual(call('/dream/put-back',{'run_id':run})[0],400)
        finally:server.shutdown();worker.join();server.server_close()

    def test_unrelated_change_after_undo_refused(self):
        run=self.runs.snapshot()['run_id']
        self.write(run,'dream-fixture','Extra','new')
        self.runs.undo(run)
        self.docs.seed('unrelated','working','## Elsewhere\nLater owner entry')
        before=self.snapshot()
        with self.assertRaises(ValueError):self.runs.put_back(run)
        self.assertEqual(self.snapshot(),before)

    def test_no_undo_no_changes_and_repeat_correction(self):
        with self.assertRaises(ValueError):self.runs.put_back('missing')
        before=self.content();run=self.runs.snapshot()['run_id']
        sid=before['dream-fixture']['sections'][0]['sid']
        self.write(run,'dream-fixture','Existing','Once',sid)
        self.write(run,'dream-fixture','Existing','Twice',sid)
        after=self.content();self.runs.undo(run)
        self.assertEqual(self.content(),before)
        self.runs.put_back(run);self.assertEqual(self.content(),after)
