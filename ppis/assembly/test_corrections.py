import unittest
from assemble import assemble,always_overflow
from test_allowance import record

class CorrectionTests(unittest.TestCase):
    def test_independent_whole_ordered_and_withdrawn(self):
        a=record('always','');a['tier']='always';a['text']='a'*(8000-len('[always; participant: legacy_unattributed]\n')-2)
        c=record('critical','required');c['critical']=True
        def correction(ref,body,created):
            r=record(ref,body,kind='correction',correction_created_at=created);r['tier']='always';return r
        newest=correction('a-new','n'*850,'2026-11-16T12:00:00Z')
        repeated=correction('z-repeat','r'*850+'\nRepeated: 2026-11-15','2026-11-10T12:00:00Z')
        huge=correction('huge','h'*2001,'2026-11-01T12:00:00Z')
        selection={'selected':[c,a,newest,repeated,huge],'matches':[],'coverage':'fixture','retained':{'huge':huge}}
        off=assemble(selection);on=assemble(selection,correction_budget=2000)
        self.assertEqual([r for r in on['records'] if not r.get('correction_lane')],off['records'])
        self.assertEqual([r['ref'] for r in on['records'] if r.get('correction_lane')],['z-repeat','a-new'])
        self.assertEqual(on['lanes']['corrections']['omitted_count'],1)
        self.assertEqual(on['lanes']['always_shown']['used'],8000)
        self.assertLessEqual(on['lanes']['corrections']['used'],2000)
        self.assertNotIn('huge',on['retained'])
        self.assertEqual(assemble(selection,correction_budget=0),off)
        self.assertEqual(always_overflow(selection,correction_budget=2000)['total'],8000)
        for value in [-1,2001,True,'2000',None]:
            with self.assertRaises(ValueError):assemble(selection,correction_budget=value)

    def test_repeat_date_order_and_critical_stays_critical(self):
        rows=[]
        for name,date in [('old','2026-11-13'),('recent','2026-11-15'),('bad','2026-99-99')]:
            r=record(name,'Synthetic\nRepeated: '+date,kind='correction',correction_created_at='2026-11-01');r['tier']='always';rows.append(r)
        c=record('critical','required',kind='correction');c['critical']=True
        selection={'selected':rows+[c],'matches':[],'coverage':'fixture'}
        result=assemble(selection,correction_budget=2000)
        self.assertEqual([r['ref'] for r in result['records'] if r.get('correction_lane')],['recent','old','bad'])
        self.assertEqual(result['records'][0]['ref'],'critical')
