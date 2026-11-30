from test_recall import RecallTests
from recall import Recall

class RetainedTests(RecallTests):
    def test_rank_loss_and_invalidation(self):
        self.add('valid','owner','unique keyword')
        recall=Recall(self.store,'owner');ctx={'destination':'local'}
        row=recall.select(ctx,'keyword')['matches'][0]
        result=recall.select(ctx,'unrelated',retained=[row['ref']])
        self.assertEqual(result['matches'],[])
        self.assertEqual(result['retained'][row['ref']]['text'],row['text'])
        self.assertEqual(recall.select(ctx,'',retained=['deleted#1'])['retained'],{})
        self.add('restricted','project:a','special')
        r=recall.select({**ctx,'project':'a'},'special')['matches'][0]
        self.assertEqual(recall.select(ctx,'special',retained=[r['ref']])['retained'],{})
