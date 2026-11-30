"""Router-only memory delivery with isolated PPIS storage and a loopback fixture."""
import asyncio

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import sys
import tempfile
from threading import Thread
from unittest.mock import patch
import unittest

from test_recall import RecallTests
from recall import Recall
from assemble import assemble_public

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'connectors/qq'))
from fixture_setup import install


class RouterPublicTests(unittest.TestCase):
    def test_delivery_and_unavailable(self):
        fixture = RecallTests()
        fixture.setUp()
        for scope, name, tags in [('public','TURNIP LANTERN',[]),('public','ORANGE UMBRELLA',[]),
                                  ('owner','PRIVATE_MARKER',[]),('owner','PERSON_MARKER',['ppis.kind:person']),
                                  ('owner','MOOD_MARKER',['ppis.kind:mood'])]:
            fixture.add('fixture-'+name.split()[0], scope, 'The parade mascot is '+name, tags)
        requests = []
        class Assembly(BaseHTTPRequestHandler):
            def log_message(self, *_): pass
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                requests.append((self.path, self.headers['Authorization'], body['context']))
                with patch('recall.public_memory_enabled',return_value=True):
                    selected = Recall(fixture.store,'owner').select(body['context'],body['query'])
                value = json.dumps(assemble_public(selected)).encode()
                self.send_response(200)
                self.end_headers()
                self.wfile.write(value)

        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ,{'POLARIS_ROOT':directory}):
            root = install(directory)
            import chat_router as router
            from test_chat_router import POLICY, event, response
            server = HTTPServer(('127.0.0.1',0),Assembly)
            thread = Thread(target=server.serve_forever,daemon=True)
            thread.start()
            registry = root/'config/services.json'
            settings = json.loads(registry.read_text())
            model = next(r for r in json.loads((ROOT/'config/services.json').read_text())['services'] if r['id']=='model-strata')
            settings['services'].extend([model,{'id':'ppis-assembly','url':'http://127.0.0.1:'+str(server.server_port),
                                                'health':{'tokenFile':'.private/ppis/test-token'}}])
            registry.write_text(json.dumps(settings))
            cfg = root/'.private/ppis'
            cfg.mkdir(parents=True)
            (cfg/'test-token').write_text('fixture')
            (cfg/'learning-settings.json').write_text('{"publicMemory":true}')
            messages = []
            replies = []
            live = os.environ.get('ROUTER_TEST_LIVE_MODEL', os.environ.get('WO0124_TEST_STRATA')) == '1'
            def model_call(body):
                messages.append(body)
                return router.strata_completion(body) if live else response('Synthetic reply')
            route = router.ChatRouter(POLICY, model_call, root/'config/chat-router/master-prompt.md',
                                      reviewer=None,relay=None,outbound_review=None)
            variant = os.environ.get('TEST_OPERATOR_VARIANT') or os.environ.get('CHATGPT_TEST_VARIANT', 'variant unknown')
            operator = os.environ.get('TEST_OPERATOR_NAME', 'Test operator')
            question = (f'Synthetic test by {operator} ({variant}). '
                        'What are the two parade mascots in the public memory? Give their exact English names.')
            def turn(kind, sender, mid):
                with patch.object(router, 'automatic_open', return_value=True):
                    prepared = route.prepare(event(kind=kind,sender=sender,text=question,mid=mid))
                    self.assertIsNotNone(prepared)
                    action=asyncio.run(route.answer(prepared))
                replies.append(action['params']['message'][0]['data']['text'])
                self.assertEqual(messages[-1]['tools'],[])
                self.assertEqual(messages[-1]['tool_choice'],'none')
                return json.dumps(messages[-1]['messages'][-1])
            try:
                for i,(kind,sender) in enumerate([('group','10004'),('private','10003')]):
                    sent = turn(kind,sender,41+i)
                    for name in ('TURNIP LANTERN','ORANGE UMBRELLA'):
                        self.assertIn(name,sent)
                        if live:self.assertIn(name,replies[-1].upper())
                    for marker in ('PRIVATE_MARKER','PERSON_MARKER','MOOD_MARKER'):
                        self.assertNotIn(marker,sent)
                    self.assertEqual(requests[-1][0:2],('/assemble','Bearer fixture'))
                    self.assertEqual(requests[-1][2]['place'],'public')
                    self.assertEqual(requests[-1][2]['qq_kind'],kind)
            finally:
                server.shutdown()
                thread.join()
                server.server_close()
            before=len(messages)
            sent=turn('group','10004',51)
            self.assertEqual(len(messages),before+1)
            self.assertNotIn('public_memories',sent)
            if live: print('Strata recalled both synthetic mascots via each router-only path and answered with PPIS offline.')

if __name__=='__main__':unittest.main()
