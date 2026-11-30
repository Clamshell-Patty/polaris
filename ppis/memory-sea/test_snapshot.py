import unittest
from build_snapshot import project


class ProjectionTests(unittest.TestCase):
    def test_spaces_stay_separate_and_missing_vectors_remain(self):
        rows=[]
        for space in ['a','b']:
            for i,vector in enumerate([[1,0,0],[1,1,0],[1,0,1]]):
                rows.append({'id':space+str(i),'vector':vector,'embedding_revision':space,'document':None})
        rows.append({'id':'no-vector','vector':None,'document':None})
        result=project({'embedding_revision':'a'},rows)
        self.assertEqual(result['positioned'],6)
        self.assertEqual(result['unpositioned'],1)
        self.assertIsNone(result['vectors'])
        self.assertEqual(result['document_edges'],[])
        self.assertEqual(len(result['embedding_spaces']),2)
        for edge in result['similarity_edges']:
            self.assertEqual(edge['from'][0],edge['to'][0])
        for row in result['records']:
            for neighbor in row['neighbors']:
                self.assertEqual(row['id'][0],neighbor['id'][0])
        self.assertIn('vector',rows[0])  # Building full view cannot corrupt current view.

    def test_small_and_unembedded_datasets(self):
        for rows in [[],[{'id':'empty','vector':None}],
                     [{'id':'one','vector':[1,0,0],'embedding_revision':'a'}]]:
            result=project({'embedding_revision':'a'},rows)
            self.assertEqual(len(result['records']),len(rows))
            self.assertEqual(result['similarity_edges'],[])


if __name__ == '__main__':
    unittest.main()
