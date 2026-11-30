"""Endpoint boundary checks independent of the known missing group-replies catalog."""
import ast
import hashlib
import hmac
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch
import urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chat_router_review as review
from chat_router_hours import validate_hours, validate_limits

# Exercise real functions without importing the unrelated missing reply catalog.
source = ast.parse(Path(__file__).with_name('chat_router.py').read_text(encoding='utf-8-sig'))
selected = [node for node in source.body if isinstance(node, (ast.FunctionDef, ast.ClassDef))
            and node.name in {'identifier', 'load_policy', 'NoRedirect'}]
namespace = dict(json=json, re=__import__('re'), urllib=__import__('urllib'),
                 configured_endpoint=review.configured_endpoint,
                 validate_hours=validate_hours, validate_limits=validate_limits, POLICY=Path('unused'))
exec(compile(ast.Module(body=selected, type_ignores=[]), 'chat_router.py', 'exec'), namespace)


class Endpoints(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='polaris-qq-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / 'config').mkdir()
        (self.root / '.private/config').mkdir(parents=True)
        self.registry = {'version': 1, 'services': [
            {'id': 'qq-transport', 'url': {'local': 'qqTransportUrl'}},
            {'id': 'qq-router', 'endpoints': {'gate': {'local': 'qqGateUrl'}}}]}
        (self.root / 'config/services.json').write_text(json.dumps(self.registry), encoding='utf-8')
        self.values = {'qqTransportUrl': 'ws://127.0.0.1:49201/', 'qqGateUrl': 'http://127.0.0.1:49202'}
        self.save()
        self.env = patch.dict(os.environ, {'POLARIS_ROOT': str(self.root)})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.policy = self.root / 'policy.json'
        self.p = dict(schema=1, bot_id='1001', private_peer='1002',
                      onebot_url=self.values['qqTransportUrl'], onebot_token='synthetic-token',
                      groups=[], other_private=[], require_mention=True,
                      dsh_patch=str(self.root / 'synthetic.yml'), dsh_patch_sha256='0'*64)
        self.policy.write_text(json.dumps(self.p), encoding='utf-8')

    def save(self):
        (self.root / '.private/config/local.json').write_text(json.dumps({'values': self.values}), encoding='utf-8')

    def test_transport_equality(self):
        actual = namespace['load_policy'](self.policy)
        self.assertEqual(actual['onebot_url'], self.values['qqTransportUrl'])
        self.p['onebot_url'] = 'ws://127.0.0.1:49203/'
        self.policy.write_text(json.dumps(self.p), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'INVALID_TRANSPORT'):
            namespace['load_policy'](self.policy)

    def test_gate_signing_and_origin(self):
        key = b'\x07'*32
        keyfile = self.root / 'synthetic-key.json'
        keyfile.write_text(json.dumps({'key': key.hex()}), encoding='utf-8')
        captured = []
        def open_request(request, timeout):
            captured.append(request)
            self.assertEqual(timeout, 15)
            self.assertEqual(request.full_url, self.values['qqGateUrl'] + '/dispatch')
            signature = next(value for name, value in request.headers.items() if name.lower() == 'x-qq-router-signature')
            self.assertTrue(hmac.compare_digest(signature, hmac.new(key, request.data, hashlib.sha256).hexdigest()))
            body = json.loads(request.data)
            self.assertEqual(body['synthetic'], True)
            self.assertIsInstance(body['at'], int)
            self.assertEqual(len(body['nonce']), 32)
            return io.BytesIO(b'{"accepted":true}')
        def opener(*handlers):
            self.assertEqual(handlers[0].proxies, {})
            self.assertIsInstance(handlers[1], namespace['NoRedirect'])
            return types.SimpleNamespace(open=open_request)
        fake = types.ModuleType('chat_router')
        fake.NoRedirect = namespace['NoRedirect']
        with patch.object(review, 'KEY', keyfile), patch.dict(sys.modules, {'chat_router': fake}), patch.object(urllib.request, 'build_opener', opener):
            self.assertEqual(review.gate_call({'synthetic': True}), {'accepted': True})
        self.assertEqual(len(captured), 1)

    def test_missing_invalid_and_untrusted(self):
        for value in ['http://192.0.2.1:49202', 'http://localhost:49202',
                      'http://127.0.0.1:49202/path', 'http://synthetic@127.0.0.1:49202',
                      'https://127.0.0.1:49202', 'http://127.0.0.1:49202?x=1', 'bad']:
            with self.subTest(value=value):
                self.values['qqGateUrl'] = value
                self.save()
                with self.assertRaisesRegex(ValueError, '^ENDPOINT_CONFIGURATION_UNAVAILABLE$'):
                    review.configured_endpoint('qq-router', 'gate')
        del self.values['qqGateUrl']
        self.save()
        with self.assertRaises(ValueError):
            review.configured_endpoint('qq-router', 'gate')
        self.assertEqual(review.configured_endpoint('qq-transport', scheme='ws'), self.values['qqTransportUrl'])
        (self.root / 'config/services.json').write_text('{', encoding='utf-8')
        with self.assertRaises(ValueError):
            review.configured_endpoint('qq-transport', scheme='ws')

    def test_locator_and_missing_registry(self):
        adapter = self.root / 'adapter'
        (adapter / '.chat-router').mkdir(parents=True)
        (adapter / '.chat-router/polaris-root.json').write_text(json.dumps({'root': str(self.root)}), encoding='utf-8')
        with patch.dict(os.environ, {'POLARIS_ROOT': ''}), patch.object(review, '__file__', str(adapter / 'scripts/chat_router_review.py')):
            self.assertEqual(review.configured_endpoint('qq-router', 'gate'), self.values['qqGateUrl'])
            (self.root / 'config/services.json').unlink()
            with self.assertRaisesRegex(ValueError, '^ENDPOINT_CONFIGURATION_UNAVAILABLE$'):
                review.configured_endpoint('qq-router', 'gate')


if __name__ == '__main__':
    unittest.main()
