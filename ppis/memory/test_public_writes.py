import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from test_native_documents import NativeDocumentTests
from public_writes import PublicWrites
from recall import Recall

class PublicWriteTests(NativeDocumentTests):
    def setUp(self):
        super().setUp()
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.clock=10000;self.on=True
        self.writer=PublicWrites(self.store,'owner',Path(self.temp.name)/'rate.sqlite3',lambda:self.on,lambda:self.clock)
        self.group='qq:group:123';self.private='qq:private:456'

    def save(self,chat=None,text='shared synthetic joke'):
        return self.writer.write({'action':'remember','chat':chat or self.group,'text':text})

    def test_write_read_revise_forget_and_history(self):
        first=self.save();slug,sid=first['ref'].split('#')
        revision,doc=self.reader.read(slug);section=doc['sections'][0]
        self.assertEqual(revision,first['revision']);self.assertEqual(section['sid'],sid)
        self.assertEqual(section['tags'],['ppis.scope:public','ppis.source:qq-group','ppis.qq_chat:'+self.group])
        with patch('recall.public_memory_enabled',return_value=True):
            for chat in (self.group,self.private):
                rows=Recall(self.store,'owner').select({'destination':'local','place':'public','source_platform':'qq','qq_chat':chat},'synthetic',explicit=True)['matches']
                self.assertIn(first['ref'],[r['ref'] for r in rows])
        changed=self.writer.write({'action':'revise','chat':self.private,'ref':first['ref'],'revision':revision,'text':'changed synthetic joke'})
        forgotten=self.writer.write({'action':'forget','chat':self.group,'ref':first['ref'],'revision':changed['revision']})
        self.assertTrue(forgotten['saved'])
        self.assertIn('ppis.archived',self.reader.read(slug)[1]['sections'][0]['tags'])
        old=self.reader.read_revision(slug,revision)
        self.assertEqual(old['content']['sections'][0]['body'],'shared synthetic joke')
        with patch('recall.public_memory_enabled',return_value=True):
            self.assertFalse(Recall(self.store,'owner').select({'destination':'local','place':'public'},'synthetic',explicit=True)['matches'])
        second=self.save(self.private,'private synthetic joke')
        with patch('recall.public_memory_enabled',return_value=True):
            rows=Recall(self.store,'owner').select({'destination':'local','place':'public','qq_chat':self.group},'synthetic',explicit=True)['matches']
            self.assertIn(second['ref'],[r['ref'] for r in rows])

    def test_refuses_private_and_invalid_writes(self):
        self.docs.apply('ppis-00000000-0000-0000-0000-000000000001',{'op':'append_section','heading':'Owner','reason':'test','tags':['ppis.scope:owner']},'owner secret',base_revision_id=None,author='owner',mutation_id='owner')
        revision,doc=self.reader.read('ppis-00000000-0000-0000-0000-000000000001')
        ref='ppis-00000000-0000-0000-0000-000000000001#'+doc['sections'][0]['sid']
        for action in ('revise','forget'):
            with self.assertRaises(ValueError):self.writer.write({'action':action,'chat':self.group,'ref':ref,'revision':revision,**({'text':'safe'} if action=='revise' else {})})
        for req in ({'action':'remember','chat':self.group,'text':'x'*301},
                    {'action':'remember','chat':self.group,'text':'202-555-0147'},
                    {'action':'remember','chat':self.group,'text':'safe','scope':'owner'},
                    {'action':'remember','chat':'wrong','text':'safe'}):
            with self.assertRaises(ValueError):self.writer.write(req)
        self.on=False
        with self.assertRaises(ValueError):self.save()

    def test_switch_off_before_commit_refuses_write(self):
        states=iter((True,False))
        self.writer.enabled=lambda:next(states)
        with self.assertRaisesRegex(ValueError,'off'):self.save()
        with patch('recall.public_memory_enabled',return_value=True):
            self.assertFalse(Recall(self.store,'owner').select({'destination':'local','place':'public'},'synthetic',explicit=True)['matches'])

    def test_rate_is_per_chat_and_persists_restart(self):
        for _ in range(20):self.save(text='safe')
        with self.assertRaisesRegex(ValueError,'limit'):self.save(text='safe')
        self.assertTrue(self.save(self.private,'safe')['saved'])
        self.writer=PublicWrites(self.store,'owner',Path(self.temp.name)/'rate.sqlite3',lambda:True,lambda:self.clock)
        with self.assertRaisesRegex(ValueError,'limit'):self.save(text='safe')
        self.clock+=3601
        self.assertTrue(self.save(text='safe')['saved'])

    def test_http_public_write_boundary(self):
        import importlib.util, json
        from http.client import HTTPConnection
        from threading import Thread
        spec=importlib.util.spec_from_file_location('m3_memory_server',Path(__file__).with_name('server.py'))
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        server=module.MemoryServer(('127.0.0.1',0),self.store,'synthetic-token');server.public_writes=self.writer
        worker=Thread(target=server.serve_forever,daemon=True);worker.start()
        def call(args):
            conn=HTTPConnection('127.0.0.1',server.server_port,timeout=3)
            try:
                conn.request('POST','/public/write',json.dumps(args),{'Host':'127.0.0.1:3092','Authorization':'Bearer synthetic-token'})
                response=conn.getresponse();return response.status,json.loads(response.read())
            finally:conn.close()
        try:
            status,created=call({'action':'remember','chat':self.group,'text':'synthetic public joke'})
            self.assertEqual(status,200);self.assertTrue(created['saved'])
            status,value=call({'action':'remember','chat':self.group,'text':'safe','scope':'owner'})
            self.assertEqual(status,400);self.assertIn('Invalid',value['error'])
            self.on=False;status,value=call({'action':'remember','chat':self.group,'text':'safe'})
            self.assertEqual(status,400);self.assertIn('off',value['error'])
        finally:server.shutdown();worker.join();server.server_close()

if __name__=='__main__':unittest.main()
