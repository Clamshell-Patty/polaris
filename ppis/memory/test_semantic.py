import sys
from pathlib import Path
from unittest.mock import patch
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parent))
from test_recall import RecallTests
from recall import Recall
from semantic import SemanticRecall

class SemanticTests(RecallTests):
    def test_native_vectors_and_fallback(self):
        self.store.config['embedding']={'base_url':'http://127.0.0.1:18081/v1','model':'fixture','dimensions':768}
        self.add('eligible','project:semantic-test','Automobiles need routine servicing')
        self.add('forbidden','project:other','Automobiles need routine servicing')
        self.add('third','project:semantic-test','Automobiles need routine servicing',inject='never')
        self.add('state','project:semantic-test','Automobiles need routine servicing',['ppis.state:model_simulated'])
        recall=Recall(self.store,'owner')
        context={'destination':'local','project':'semantic-test'}
        with patch.object(recall.semantic.retrieval,'embed',return_value=[[1.0]+[0.0]*767]):
            result=recall.select(context,'car maintenance')
            self.assertEqual([r['ref'].split('#')[0] for r in result['matches']],['eligible'])
            self.assertIn('native Mongo vector',result['coverage'])
            old_key=recall.semantic.key(result['matches'][0])
            self.assertNotEqual(old_key,recall.semantic.key({**result['matches'][0],'revision':'changed'}))
            before=self.store.collection('memory_units').count({})
            recall.select(context,'car maintenance')
            self.assertEqual(before,self.store.collection('memory_units').count({}))
            revision,content=self.reader.read('eligible')
            from asuna.records import memories
            self.docs.apply('eligible',{'op':'append_section','reason':'revision fixture','heading':'Additional',
                'tags':['ppis.scope:project:semantic-test'],'inject':'never'},'Revised fixture',
                base_revision_id=revision,author='owner',mutation_id='semantic-revision')
            with patch('semantic.memories.nearest',wraps=memories.nearest) as nearest:
                recall.select(context,'car maintenance')
                pairs=nearest.call_args.args[3]
                self.assertNotIn((old_key,1),pairs)
            self.assertIsNotNone(memories.get(self.store,old_key))  # old derived data preserved, never selected
        with patch.object(recall.semantic.retrieval,'embed',side_effect=RuntimeError('offline')):
            result=recall.select(context,'routine')
            self.assertEqual(len(result['matches']),1)
            self.assertIn('fallback',result['coverage'])
        recall.semantic.close()

if __name__=='__main__':unittest.main()
