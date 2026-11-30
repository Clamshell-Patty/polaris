import unittest
from export_snapshot import full_records


class CorpusTests(unittest.TestCase):
    def test_only_exact_current_index_identity_is_merged(self):
        current=[{'id':'doc#one','memory_id':'index-new','text':'current','vector':None}]
        stored=[{'_id':'index-new','kind':'ppis_document_section','status':'active'},
                {'_id':'index-old','kind':'ppis_document_section','source':'doc#one','body_markdown':'old'},
                {'_id':'import','kind':'imported_entry','body_markdown':'current'},
                {'_id':'erased','kind':'monologue','status':'tombstone','body_markdown':'do not export'}]
        records,counts=full_records(current,stored)
        self.assertEqual(len(records),4)
        self.assertEqual(counts['merged_index_records'],1)
        self.assertEqual(records[0]['text'],'current')
        self.assertEqual(records[-1]['text'],'')
        self.assertNotIn('stored_kind',current[0])
        self.assertEqual(len({r['id'] for r in records}),4)


if __name__ == '__main__':
    unittest.main()
