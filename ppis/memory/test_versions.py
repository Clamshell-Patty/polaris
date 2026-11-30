"""Release-label HTTP checks with synthetic services; no owner-store connection."""
import importlib.util
import json
import threading
import http.client
import unittest
from pathlib import Path
from http.server import HTTPServer
from unittest.mock import patch, Mock

ROOT=Path(__file__).resolve().parents[2]
LABELS=json.loads((ROOT/'VERSION.json').read_text(encoding='utf-8'))

def load(component):
    spec=importlib.util.spec_from_file_location('version_test_'+component,ROOT/'ppis'/component/'server.py')
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

class VersionTests(unittest.TestCase):
    def check_http(self,module,component,port,expected):
        server=HTTPServer(('127.0.0.1',0),module.Handler)
        server.token='synthetic-token';server.store=Mock()
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        connection=http.client.HTTPConnection(*server.server_address,timeout=3)
        def request(token='synthetic-token'):
            headers={'Host':'127.0.0.1:'+str(port),'Authorization':'Bearer '+token}
            connection.request('GET' if component=='inspector' else 'POST','/' if component=='inspector' else '/health',None if component=='inspector' else '{}',headers)
            response=connection.getresponse();return response.status,response.read()
        try:
            if component=='assembly':
                response=Mock();response.read.return_value=b'{"status":"ok"}'
                response.__enter__=Mock(return_value=response);response.__exit__=Mock(return_value=False)
                with patch.object(module.HTTP,'open',return_value=response):status,body=request()
            else:status,body=request()
            self.assertEqual(status,200)
            if component=='inspector':
                self.assertIn(expected.encode(),body);self.assertNotIn(b'{{PPIS_VERSION}}',body)
            else:
                self.assertEqual(json.loads(body)['version'],expected)
                self.assertEqual(request('wrong')[0],401)
            if component=='memory':server.store.ping.assert_called_once()
        finally:
            connection.close();server.shutdown();thread.join();server.server_close()


    def test_health_and_page(self):
        for component,port in [('memory',3092),('assembly',3093),('inspector',3094)]:
            with self.subTest(component=component):
                module=load(component)
                self.assertEqual(module.VERSION,LABELS['ppis'])
                self.check_http(module,component,port,LABELS['ppis'])

    def test_unavailable_manifest_keeps_services_loading(self):
        original=Path.read_text
        for case,body in [('missing file',None),('bad JSON','{broken'),('missing key','{}'),('invalid label','{"ppis":42}')]:
            def read(path,*args,**kwargs):
                if path==ROOT/'VERSION.json':
                    if body is None:raise FileNotFoundError('synthetic manifest')
                    return body
                return original(path,*args,**kwargs)
            with patch.object(Path,'read_text',read):
                for component,port in [('memory',3092),('assembly',3093),('inspector',3094)]:
                    with self.subTest(case=case,component=component):
                        with self.assertLogs(level='WARNING') as logs:
                            module=load(component)
                        self.assertEqual(len(logs.output),1)
                        self.assertEqual(module.VERSION,'unknown')
                        self.check_http(module,component,port,'unknown')

    def test_labels_are_read_from_manifest(self):
        original=Path.read_text
        def read(path,*args,**kwargs):
            return json.dumps({**LABELS,'ppis':'synthetic-next'}) if path==ROOT/'VERSION.json' else original(path,*args,**kwargs)
        with patch.object(Path,'read_text',read):
            for component in ['memory','assembly','inspector']:
                self.assertEqual(load(component).VERSION,'synthetic-next')

if __name__=='__main__':unittest.main()
