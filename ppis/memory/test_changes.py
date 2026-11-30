import unittest
from test_native_documents import NativeDocumentTests
from changes import DocumentChanges
from asuna.state import Conflict

class ChangeTests(NativeDocumentTests):
    def test_edit_requires_observed_revision(self):
        changes=DocumentChanges(self.store,'owner')
        self.docs.seed('revision-fixture','working','## Note\nOriginal')
        revision,content=self.reader.read('revision-fixture')
        intent={'op':'replace_section','sid':content['sections'][0]['sid'],'reason':'Synthetic correction'}
        first=changes.preview('revision-fixture',intent,'Updated',expected_revision=revision)
        changes.commit_approved(first['token'])
        before=self.snapshot()
        with self.assertRaises(ValueError):
            changes.preview('revision-fixture',intent,'Overwrite newer edit',expected_revision=revision)
        self.assertEqual(self.snapshot(),before)
        self.assertFalse(changes.pending)

    def test_preview_discard_commit_and_stale(self):
        changes = DocumentChanges(self.store, 'owner')
        intent = {'op':'append_section','heading':'Example','reason':'Owner correction','visibility':'owner_private'}
        before=self.snapshot()
        preview=changes.preview('example',intent,'Synthetic content')
        self.assertEqual(before,self.snapshot())
        changes.discard(preview['token'])
        with self.assertRaises(KeyError):changes.commit_approved(preview['token'])
        self.assertEqual(before,self.snapshot())
        first=changes.preview('example',intent,'First')
        stale=changes.preview('example',intent,'Stale')
        changes.commit_approved(first['token'])
        saved=self.snapshot()
        with self.assertRaises(Conflict):changes.commit_approved(stale['token'])
        self.assertEqual(saved,self.snapshot())
        with self.assertRaises(KeyError):changes.commit_approved(first['token'])
        self.assertEqual(self.reader.read('example')[1],first['after'])

if __name__=='__main__':unittest.main()
