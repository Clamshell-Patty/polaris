import unittest
from datetime import datetime,timezone
from emotion_state import select_states
from test_recall import RecallTests
from recall import Recall

class EmotionStateTests(RecallTests):
    def test_latest_expiry_history_and_no_resurrection(self):
        now=datetime(2026,11,4,12,tzinfo=timezone.utc)
        def state(ref,start,end):
            return ({'ref':ref,'scope':'conversation:c','text':'synthetic curious','score':1,'critical':True},['ppis.observed_at:2026-11-04T'+start+'Z','ppis.expires_at:2026-11-04T'+end+'Z'])
        old=state('old','10:00:00','14:00:00');new=state('new','11:00:00','13:00:00')
        current,history=select_states([old,new],now,True)
        self.assertEqual([r['ref'] for r in current],['new']);self.assertFalse(current[0]['critical'])
        self.assertEqual([r['ref'] for r in history],['old'])
        current,history=select_states([old,new],now.replace(hour=13),True)
        self.assertEqual(current,[]);self.assertEqual(len(history),2)
        self.assertEqual(select_states([old,new],now.replace(hour=13)),([],[]))
    def test_recall_wires_state_and_scope_without_mutation(self):
        self.add('state','conversation:c','synthetic curious',['ppis.state:model_simulated','ppis.observed_at:2000-01-01T00:00:00Z','ppis.expires_at:2000-01-01T01:00:00Z'],inject='never')
        before=self.snapshot();recall=Recall(self.store,'owner');context={'destination':'local','conversation':'c'}
        self.assertEqual(recall.select(context,'curious')['matches'],[])
        result=recall.select(context,'curious',True)
        self.assertEqual(result['matches'][0]['emotion_state']['status'],'historical')
        self.assertEqual(recall.select({**context,'conversation':'other'},'curious',True)['matches'],[])
        self.assertEqual(before,self.snapshot())

if __name__=='__main__':unittest.main()
