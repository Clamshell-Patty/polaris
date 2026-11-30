from test_recall import RecallTests
from recall import Recall
from assemble import assemble

class PreviewTests(RecallTests):
    def test_admission_and_full_fetch(self):
        self.add('strong','owner','alpha beta '+'x'*300+' FULL_RECORD_VALUE')
        self.add('weak','owner','alpha unrelated')
        self.add('third','owner','third detail',inject='never')
        self.add('private','project:elsewhere','private detail')
        recall=Recall(self.store,'owner');ctx={'destination':'local'}
        found=recall.select(ctx,'alpha beta')
        packed=assemble(found);self.assertEqual(len(packed['records']),1)
        r=packed['records'][0]
        self.assertIn('FULL_RECORD_VALUE',recall.select(ctx,explicit=True,refs=[r['ref']])['requested'][0]['text'])
        third=recall.select(ctx,'third',explicit=True)['matches'][0]
        self.assertEqual(recall.select(ctx,explicit=True,refs=[third['ref']])['requested'][0]['text'],'third detail')
        private=recall.select({**ctx,'project':'elsewhere'},'private',explicit=True)['matches'][0]
        self.assertEqual(recall.select(ctx,explicit=True,refs=[private['ref']])['requested'],[])
        self.assertEqual(recall.select(ctx,explicit=True,refs=['missing#x'])['requested'],[])
        candidates=[{**r,'ref':str(i),'score':0,'semantic_score':.6} for i in range(4)]
        self.assertEqual(len(assemble({'selected':[],'matches':candidates,'coverage':'test'})['records']),2)
