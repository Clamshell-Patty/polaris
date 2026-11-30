"""Synthetic tests against installed Asuna's own in-memory test adapter."""
import unittest
from unittest.mock import patch
from asuna.documents import DocumentStore
from asuna.state import Store
from asuna.store import Checked, memory
from asuna.store.catalog import CATALOG
from native_documents import NativeDocuments


class NativeDocumentTests(unittest.TestCase):
    def setUp(self):
        self.store = Store.over(Checked(memory.MemoryAdapter(), CATALOG),
            {'character_id': 'synthetic', 'chat': {'persona': 'owner'}}, 'synthetic')
        self.store.checked.ensure(CATALOG.names())
        self.docs = DocumentStore(self.store, 'owner')
        self.reader = NativeDocuments(self.store, 'owner')

    def snapshot(self):
        return {name: sorted(self.store.collection(name).find({}), key=lambda row: row['_id']) for name in CATALOG.names()}

    def test_document_read_and_corpus_isolation(self):
        self.docs.seed('fixture', 'working', '## Note\nSynthetic text')
        before = self.snapshot()
        revision, content = self.reader.read('fixture')
        self.assertTrue(revision)
        self.assertEqual(content['sections'][0]['body'], 'Synthetic text')
        self.assertIn('fixture', self.reader.list())
        self.assertEqual(NativeDocuments(self.store, 'different').read('fixture'), (None, None))
        self.assertEqual(self.snapshot(), before)

    def test_old_journal_is_read_without_lazy_migration(self):
        # Seed a legacy journal head without invoking journal creation/migration.
        self.docs._commit('work_log', {'kind': 'journal', 'title': 'work_log',
            'sections': [{'sid': 'body', 'heading': 'Synthetic', 'body': 'Legacy text'}]},
            base_revision_id=None, reason='test fixture', author='seed', mutation_id='test-legacy')
        before = self.snapshot()
        with patch.object(DocumentStore, '_journal_import', side_effect=AssertionError('unexpected write path')):
            revision, content = self.reader.read('work_log')
        self.assertTrue(revision)
        self.assertEqual(content['sections'][0]['body'], 'Legacy text')
        self.assertEqual(self.snapshot(), before)

    def test_missing_journal_has_no_side_effects(self):
        before = self.snapshot()
        self.assertEqual(self.reader.read('work_log'), (None, None))
        self.assertEqual(self.snapshot(), before)


if __name__ == '__main__':
    unittest.main()

