from datetime import datetime, timezone, timedelta
from unittest.mock import patch
from test_recall import RecallTests
from recall import Recall, mood_budget
from assemble import assemble
import json
import tempfile
from pathlib import Path

class MoodDiaryTests(RecallTests):
    def face(self,slug,kind,body='Synthetic face note',days=0,persona='face-a',extra=()):
        stamp=(datetime.now(timezone.utc)-timedelta(days=days)).isoformat()
        self.add(slug,'owner',body,['ppis.kind:'+kind,'ppis.persona:'+persona,'ppis.interlocutor:owner','ppis.face_at:'+stamp,*extra])

    def test_selection_age_face_qq_off_and_measurement(self):
        self.face('mood','mood',days=2);self.face('old','mood',days=8)
        self.face('diary-new','diary',days=0);self.face('diary-old','diary',days=1);self.face('diary-third','diary',days=2)
        self.face('other','mood',persona='face-b');self.face('qq','mood',extra=['ppis.source:qq'])
        ctx={'destination':'local','interlocutor':'owner','persona':'face-a','face_start':True,'face_private':True}
        before=self.snapshot();recall=Recall(self.store,'owner')
        with patch('recall.mood_budget',return_value=900):
            selected=recall.select(ctx);rows=selected['mood_matches']
            self.assertEqual([r['ref'].split('#')[0] for r in rows],['mood','diary-new','diary-old'])
            self.assertTrue(rows[0]['face_stale']);self.assertEqual(rows[0]['face_age_days'],2)
            self.assertEqual(selected['selected']+selected['matches'],[])
            self.assertEqual(recall.select({**ctx,'persona':'face-b'})['mood_matches'][0]['ref'].split('#')[0],'other')
            for other in [{'interlocutor':'chatgpt'},{'interlocutor':'unknown'},{'source_platform':'qq'},{'qq_owner':True},{'conversation':'onebot-private-1'},{'persona':None},{'face_private':False}]:
                self.assertEqual(recall.select({**ctx,**other})['mood_matches'],[])
            measure={k:v for k,v in ctx.items() if k!='face_start'}
            self.assertNotIn('mood_matches',recall.select(measure))
            self.assertEqual(recall.select(measure)['selected']+recall.select(measure)['matches'],[])
            self.assertEqual(recall.select({**ctx,'face_start':False})['mood_matches'],[])
            retained=recall.select({**ctx,'face_start':False},retained=[rows[0]['ref']])
            self.assertEqual(len(retained['mood_matches']),1)
            self.assertEqual(retained['retained'],{}) # Cannot escape the lane cap through generic retention.
        with patch('recall.mood_budget',return_value=0):
            off=recall.select(ctx,explicit=True);self.assertEqual(off['selected']+off['matches'],[])
        self.assertEqual(self.snapshot(),before)

    def test_independent_budget_order_whole_entries_report(self):
        self.face('z-mood','mood','m'*120,days=2)
        self.face('y-new','diary','n'*600);self.face('a-old','diary','o'*30,days=1)
        self.add('critical','owner','required',['ppis.critical'])
        base={'ref':'always#s','revision':'r','scope':'owner','tier':'always','critical':False,'interlocutor':'owner','text':''}
        base['text']='x'*(8000-len('[always#s; participant: owner]\n')-2)
        with patch('recall.mood_budget',return_value=900):
            result=Recall(self.store,'owner').select({'destination':'local','interlocutor':'owner','persona':'face-a','face_start':True,'face_private':True})
        result['selected'].append(base)
        before=assemble(result);after=assemble(result,mood_budget=900)
        self.assertEqual([r for r in after['records'] if not r.get('mood_lane')],before['records'])
        mood=[r for r in after['records'] if r.get('mood_lane')]
        self.assertEqual(mood[0]['kind'],'mood');self.assertIn('last known, 2 days ago',mood[0]['lane_text'])
        self.assertLessEqual(sum(len(r['lane_text'])+2 for r in mood),900)
        self.assertEqual(after['lanes']['mood_diary']['used'],sum(len(r['lane_text'])+2 for r in mood))
        self.assertEqual(after['lanes']['mood_diary']['omitted_count'],len(after['omitted']))
        self.assertNotIn('m'*120,json.dumps(after['lanes']))
        result['selected'].append({**base,'ref':'overflow#s','text':'overflow'})
        overflow=assemble(result,mood_budget=900)
        self.assertEqual([r for r in overflow['records'] if r.get('mood_lane')],mood)
        self.assertEqual(overflow['lanes']['always_shown']['omitted_count'],1)
        self.assertEqual(assemble(result,mood_budget=0),assemble(result))
        for value in [-1,901,True,'900',None]:
            with self.assertRaises(ValueError):assemble(result,mood_budget=value)

    def test_settings_fail_closed(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'settings.json'
            with patch('recall.LEARNING_SETTINGS',p):
                self.assertEqual(mood_budget(),0)
                for value in ['{','null','{"enabled":true,"moodDiaryBudget":901}','{"enabled":true,"moodDiaryBudget":true}','{"enabled":false,"moodDiaryBudget":900}']:
                    p.write_text(value);self.assertEqual(mood_budget(),0)
                p.write_text('{"enabled":true,"moodDiaryBudget":900}');self.assertEqual(mood_budget(),900)
