import unittest
from assemble import assemble
from test_allowance import record

class PreviewTests(unittest.TestCase):
    def test_independent_rendered_charge_and_zero(self):
        a=record('always','');a['tier']='always';a['text']='x'*(8000-len('[always; participant: legacy_unattributed]\n')-2)
        c=record('critical','required');c['critical']=True
        selection={'selected':[c,a],'matches':[record('p1','z'*4000),record('p2','y'*4000)],'kind_matches':[record('kind','k'*600,kind='habit')],'coverage':'fixture'}
        off=assemble(selection);self.assertEqual(off,assemble(selection,preview_budget=0))
        on=assemble(selection,preview_budget=500)
        self.assertEqual([r for r in on['records'] if not r.get('preview_lane')],off['records'])
        previews=[r for r in on['records'] if r.get('preview_lane')]
        self.assertEqual(len(previews),2)
        charged=sum(len(r['lane_text'])+2 for r in previews)
        self.assertEqual(charged,on['lanes']['ordinary_previews']['used']);self.assertLessEqual(charged,500)
        self.assertTrue(all(len(r['lane_text'].split('\n')[1])==121 for r in previews))
        self.assertEqual(on['lanes']['always_shown']['used'],8000)
        tiny=assemble(selection,preview_budget=1);self.assertEqual(tiny['records'],off['records']);self.assertEqual(tiny['lanes']['ordinary_previews']['omitted_count'],2)
        for value in [-1,501,True,'500',None]:
            with self.assertRaises(ValueError):assemble(selection,preview_budget=value)
    def test_duplicate_kind_and_labels(self):
        p=record('p','body',interlocutor='owner',source_platform='synthetic')
        selection={'selected':[],'matches':[p,p],'coverage':'fixture'}
        on=assemble(selection,preview_budget=500)
        self.assertEqual(len(on['records']),1);self.assertIn('; source=synthetic',on['records'][0]['lane_text'])
        selection['kind_matches']=[{**p,'kind':'habit'}]
        on=assemble(selection,preview_budget=500);self.assertEqual(len(on['records']),1);self.assertTrue(on['records'][0]['kind_preview'])

    def test_learned_candidates_do_not_consume_preview_slots(self):
        kinds=[record('k1','learned',kind='habit'),record('k2','learned',kind='habit')]
        previews=[record('p1','ordinary'),record('p2','ordinary')]
        selection={'selected':[],'matches':kinds+previews,'kind_matches':kinds,'coverage':'fixture'}
        on=assemble(selection,preview_budget=500)
        self.assertEqual([r['ref'] for r in on['records'] if r.get('preview_lane')],['p1','p2'])
        self.assertEqual([r['ref'] for r in on['records'] if r.get('kind_preview')],['k1','k2'])
