"""Synthetic access, unchanged-storage and real HTTP dispatch checks; no live services."""
import http.client
import json
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from asuna.documents import DocumentStore
from asuna.records import memories
import test_native_documents as fixtures
from notebook import Notebook, PREFIX
import server


class NotebookTests(fixtures.NativeDocumentTests):
    def setUp(self):
        super().setUp()
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.private = self.root / '.private/ppis'
        self.private.mkdir(parents=True)
        self.context = {'destination': 'local', 'interlocutor': 'owner', 'project': 'p', 'conversation': 'c'}
        self.settings(True, {'stored-owner': 'owner', 'stored-project': 'project:p', 'stored-chat': 'conversation:c'})
        self.row('one')

    def settings(self, enabled, mapping=None):
        (self.private/'notebook-settings.json').write_text(json.dumps({'enabled': enabled}), encoding='utf-8')
        if mapping is not None:
            (self.private/'notebook-scopes.json').write_text(json.dumps(mapping), encoding='utf-8')

    def row(self, key, **extra):
        data = {'_id': key, 'kind': 'imported_entry', 'status': 'active', 'scope_key': 'stored-owner',
                'policy_epoch': 1, 'character_id': 'synthetic', 'body_markdown': 'alpha beta ' + 'x'*160,
                'source_identity': 'original/file.json#' + key, 'origin': 'synthetic-import',
                'source_window': {'title': 'Original name', 'provider': 'fixture', 'model': 'fixture'}}
        memories.save(self.store, {**data, **extra}, stream='synthetic')

    def book(self):
        return Notebook(self.store, self.private)

    def test_import_date_belongs_to_the_row(self):
        row = {'_id': 'synthetic', 'formed_at': '2026-11-01T08:00:00Z'}
        self.assertIn('2026-11-01', Notebook.record(row)['notebook']['label'])
        row['source_window'] = {'imported_on': '2026-11-18', 'createdAt': '2026-11-03'}
        self.assertIn('2026-11-18', Notebook.record(row, preview=True)['notebook']['label'])

    def test_search_full_read_labels_and_no_writes(self):
        before = self.snapshot()
        matches = self.book().search(self.context, 'alpha beta')
        self.assertEqual(len(matches), 1)
        self.assertEqual(len(matches[0]['preview']), 120)
        self.assertNotIn('text', matches[0])
        result = self.book().fetch(self.context, matches[0]['ref'])
        self.assertEqual(result['text'], 'alpha beta ' + 'x'*160)
        self.assertEqual(result['notebook']['name'], 'Original name')
        self.assertEqual(result['notebook']['source'], 'original/file.json#one')
        self.assertEqual(result['notebook']['speaker'], 'not recorded')
        self.assertIn('not confirmed current', result['notebook']['label'])
        self.row('speaker', speaker='Synthetic author')
        self.assertEqual(self.book().fetch(self.context, PREFIX+'speaker')['notebook']['speaker'], 'Synthetic author')
        # Only the explicit synthetic fixture insertion may change the snapshot.
        after = self.snapshot()
        self.book().search(self.context, 'alpha beta')
        self.book().fetch(self.context, PREFIX+'one')
        self.assertEqual(self.snapshot(), after)
        self.assertEqual(len(before['memory_units']), 1)

    def test_access_denied_and_selector_cannot_impersonate_owner(self):
        cases = [{'interlocutor': 'chatgpt'}, {'interlocutor': 'unknown'}, {'destination': 'cloud'},
                 {'source_platform': 'qq'}, {'qq_chat': 'qq:private:123'}, {'qq_owner': True},
                 {'conversation': 'onebot-group-123'}, {'conversation': 'qq:private:123'},
                 {'recall_interlocutor': 'chatgpt'}, {'interlocutor': 'chatgpt', 'recall_interlocutor': 'owner'}]
        for overrides in cases:
            context = {**self.context, **overrides}
            with self.subTest(overrides=overrides):
                self.assertEqual(self.book().search(context, 'alpha beta'), [])
                self.assertIsNone(self.book().fetch(context, PREFIX+'one'))
        context = dict(self.context);context.pop('interlocutor')
        self.assertEqual(self.book().search(context, 'alpha beta'), [])

    def test_scope_kind_status_and_full_read_share_gate(self):
        self.row('project', scope_key='stored-project')
        self.row('chat', scope_key='stored-chat')
        self.row('unmapped', scope_key='other')
        self.row('old-kind', kind='monologue')
        self.row('inactive', status='tombstone')
        for context, expected in [(self.context, {'one', 'project', 'chat'}),
                                  ({**self.context, 'project': 'other', 'conversation': 'other'}, {'one'})]:
            matches = self.book().search(context, 'alpha beta')
            self.assertEqual({r['ref'][len(PREFIX):] for r in matches}, expected)
            for key in ['one', 'project', 'chat', 'unmapped', 'old-kind', 'inactive', 'missing']:
                self.assertEqual(self.book().fetch(context, PREFIX+key) is not None, key in expected)

    def test_empty_bad_mapping_and_switch_off_are_closed(self):
        self.settings(False)
        self.assertEqual(self.book().search(self.context, 'alpha beta'), [])
        self.assertIsNone(self.book().fetch(self.context, PREFIX+'one'))
        for value in [{}, {'stored-owner': 'owner-wide'}, {'stored-owner': None}, []]:
            self.settings(True, value)
            self.assertEqual(self.book().search(self.context, 'alpha beta'), [])
        (self.private/'notebook-scopes.json').write_text('{', encoding='utf-8')
        self.assertEqual(self.book().search(self.context, 'alpha beta'), [])
        (self.private/'notebook-settings.json').write_text('{', encoding='utf-8')
        self.assertFalse(self.book().enabled)
        (self.private/'notebook-settings.json').unlink()
        self.assertFalse(self.book().enabled)

    def test_floor_cap_and_order(self):
        for i in range(10):self.row('extra-'+str(i))
        self.assertEqual(self.book().search(self.context, 'alpha'), [])
        self.assertEqual(self.book().search(self.context, ''), [])
        rows = self.book().search(self.context, 'alpha beta')
        self.assertEqual(len(rows), 6)
        self.assertEqual([r['ref'] for r in rows], sorted(r['ref'] for r in rows))

    def test_existing_vector_compatibility_and_no_indexing(self):
        self.store.config['embedding'] = {'fixture': True}
        self.row('vector', body_markdown='other wording', embedding=[1.0] + [0.0]*767,
                 embedding_status='READY', embedding_revision='current-route')
        client = SimpleNamespace(revision='current-route', dim=768, embed=Mock(return_value=[[1.0] + [0.0]*767]))
        semantic = SimpleNamespace(retrieval=client, close=Mock())
        before = self.snapshot()
        with patch('notebook.SemanticRecall', return_value=semantic), patch('notebook.memories.nearest',
                return_value=[('vector', 0.7), ('unmapped', 0.99)]) as nearest:
            matches = self.book().search(self.context, 'paraphrased question')
            self.assertEqual([r['ref'] for r in matches], [PREFIX+'vector'])
            client.embed.assert_called_once_with(['paraphrased question'], 'query')
            self.assertEqual(nearest.call_args.kwargs['kind'], 'imported_entry')
        self.assertEqual(self.snapshot(), before)
        with patch('notebook.SemanticRecall', side_effect=RuntimeError('fixture startup unavailable')):
            self.assertEqual(len(self.book().search(self.context, 'alpha beta')), 1)
        client.revision = 'different-route';client.embed.reset_mock()
        with patch('notebook.SemanticRecall', return_value=semantic):
            self.assertEqual(self.book().search(self.context, 'paraphrased question'), [])
            client.embed.assert_not_called()
        client.revision = 'current-route';client.embed.side_effect = RuntimeError('fixture unavailable')
        with patch('notebook.SemanticRecall', return_value=semantic):
            self.assertEqual(len(self.book().search(self.context, 'alpha beta')), 1)
        self.assertEqual(self.snapshot(), before)

    def test_real_http_search_fetch_switch_and_automatic_recall(self):
        docs = DocumentStore(self.store, 'polaris')
        docs.apply('normal', {'op':'append_section','reason':'fixture','heading':'Normal',
                   'tags':['ppis.scope:owner'], 'inject':'on_demand'}, 'alpha beta normal',
                   base_revision_id=None, author='owner', mutation_id='normal')
        with patch.object(server, 'ROOT', self.root):
            httpd = server.MemoryServer(('127.0.0.1', 0), self.store, 'synthetic-token')
            worker = threading.Thread(target=httpd.serve_forever, daemon=True);worker.start()
            def post(route, body):
                conn = http.client.HTTPConnection('127.0.0.1', httpd.server_port, timeout=5)
                try:
                    conn.request('POST', route, json.dumps(body), {'Host':'127.0.0.1:3092',
                                 'Authorization':'Bearer synthetic-token', 'Content-Type':'application/json'})
                    reply = conn.getresponse();payload=json.loads(reply.read())
                    self.assertEqual(reply.status, 200)
                    return payload
                finally:conn.close()
            try:
                before = self.snapshot()
                args = {'context':self.context, 'query':'alpha beta', 'explicit':True}
                self.settings(False)
                baseline = post('/recall', args)
                missing = post('/fetch', {'context':self.context, 'ref':PREFIX+'one'})
                self.settings(True)
                enabled = post('/recall', args)
                self.assertEqual(len(enabled.pop('notebook_matches')), 1)
                self.assertEqual(enabled, baseline)
                self.assertNotIn('notebook_matches', post('/recall', {**args, 'explicit':False}))
                self.assertTrue(post('/fetch', {'context':self.context, 'ref':PREFIX+'one'})['found'])
                self.assertFalse(post('/fetch', {'context':{**self.context, 'source_platform':'qq'}, 'ref':PREFIX+'one'})['found'])
                self.settings(False)
                self.assertEqual(post('/recall', args), baseline)
                self.assertEqual(post('/fetch', {'context':self.context, 'ref':PREFIX+'one'}), missing)
                self.assertEqual(self.snapshot(), before)
            finally:httpd.shutdown();worker.join();httpd.server_close()


if __name__ == '__main__':unittest.main()
