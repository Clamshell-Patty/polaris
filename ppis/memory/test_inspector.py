"""Actual HTTP approval flow with synthetic native storage; no live owner writes."""
import importlib.util
from pathlib import Path
import threading
import json
import http.client
import unittest
from http.server import HTTPServer
from test_native_documents import NativeDocumentTests
from native_documents import NativeDocuments
from changes import DocumentChanges
spec=importlib.util.spec_from_file_location('inspector_server',Path(__file__).parents[1]/'inspector/server.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)

class InspectorTests(NativeDocumentTests):
    def test_http_approval_and_restart(self):
        server=HTTPServer(('127.0.0.1',0),module.Handler)
        server.key='synthetic-login';server.cookie='synthetic-cookie'
        server.reader=self.reader;server.changes=DocumentChanges(self.store,'owner')
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        def call(path,args={},authenticated=True,origin=module.ORIGIN):
            connection=http.client.HTTPConnection(*server.server_address,timeout=3)
            headers={'Host':'127.0.0.1:3094','Origin':origin,'Content-Type':'application/json'}
            if authenticated:headers['Cookie']='ppis=synthetic-cookie'
            connection.request('POST',path,json.dumps(args),headers)
            response=connection.getresponse();result=(response.status,json.loads(response.read()))
            connection.close();return result
        try:
            before=self.snapshot()
            self.assertEqual(call('/documents',authenticated=False)[0],401)
            self.assertEqual(call('/documents',origin='https://example.invalid')[0],403)
            self.assertEqual(call('/login',{'key':'wrong'},False)[0],401)
            self.assertEqual(call('/login',{'key':server.key},False)[0],200)
            args={'slug':'http-fixture','intent':{'op':'append_section','heading':'Test','reason':'Synthetic test'},'body':'Synthetic text'}
            status,preview=call('/preview',args);self.assertEqual(status,200)
            self.assertEqual(self.snapshot(),before)
            self.assertEqual(call('/discard',{'token':preview['token']})[0],200)
            self.assertEqual(call('/approve',{'token':preview['token']})[0],409)
            self.assertEqual(self.snapshot(),before)
            _,preview=call('/preview',args)
            self.assertEqual(call('/approve',{'token':preview['token']})[0],200)
            self.assertEqual(call('/approve',{'token':preview['token']})[0],409)
            server.changes=DocumentChanges(self.store,'owner')
            server.reader=NativeDocuments(self.store,'owner')
            self.assertEqual(call('/read',{'slug':'http-fixture'})[1]['content'],preview['after'])
            rev, doc = self.reader.read('http-fixture')
            move={'slug':'http-fixture','sid':doc['sections'][0]['sid'],'revision':rev,'scope':'public'}
            self.assertEqual(call('/scope-preview',move,authenticated=False)[0],401)
            status, proposed = call('/scope-preview',move)
            self.assertEqual(status,200)
            self.assertNotIn('http-fixture',call('/documents',{'scope':'public'})[1]['documents'])
            self.assertEqual(call('/approve',{'token':proposed['token']})[0],200)
            self.assertIn('http-fixture',call('/documents',{'scope':'public'})[1]['documents'])
            new_rev,doc=self.reader.read('http-fixture')
            self.assertEqual(doc['sections'][0]['tags'],['ppis.scope:public','ppis.source:dsh'])
            self.assertEqual(call('/scope-preview',move)[0],409)
            from public_writes import PublicWrites
            from tempfile import TemporaryDirectory
            with TemporaryDirectory() as tmp:
                writes=PublicWrites(self.store,'owner',Path(tmp)/'rates.sqlite3',lambda:True)
                updated=writes.write({'action':'revise','ref':'http-fixture#'+move['sid'],'revision':new_rev,
                                     'chat':'qq:group:123','text':'Revised public fixture'})
            _,private=call('/scope-preview',{**move,'revision':updated['revision'],'scope':'owner'})
            self.assertEqual(call('/approve',{'token':private['token']})[0],200)
            self.assertNotIn('http-fixture',call('/documents',{'scope':'public'})[1]['documents'])
            self.assertEqual(call('/approve',{'token':preview['token']})[0],409)
        finally:
            server.shutdown();thread.join();server.server_close()

if __name__=='__main__':unittest.main()
