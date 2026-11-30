import unittest
from assemble import assemble,always_overflow

def record(ref,text,**extra):
    return dict(ref=ref,text=text,revision='fixture',critical=False,scope='owner',tier='on_demand',score=2,**extra)
class AllowanceTests(unittest.TestCase):
    def test_full_ordinary_and_critical_unchanged(self):
        a=record('always','');a['tier']='always'
        a['text']='x'*(8000-len('[always; participant: legacy_unattributed]\n')-2)
        c=record('critical','synthetic');c['critical']=True
        selection={'selected':[c,a],'matches':[],'coverage':'fixture'}
        old=assemble(selection)
        selection['kind_matches']=[record('k'+str(i),'z'*900,kind='habit') for i in range(5)]
        new=assemble(selection)
        self.assertEqual([r for r in new['records'] if not r.get('kind_preview')],old['records'])
        self.assertEqual(sum(bool(r.get('kind_preview')) for r in new['records']),4)
        self.assertIn('k4',new['omitted'])
        self.assertEqual(assemble(selection,learned_budget=0)['records'],old['records'])
        for v in [-1,3001,True,1.5]:
            with self.assertRaises(ValueError):assemble(selection,learned_budget=v)
        # A kind previously omitted from ordinary matches must still get its allowance.
        selection['matches']=selection['kind_matches'][:2]
        self.assertEqual(sum(bool(r.get('kind_preview')) for r in assemble(selection)['records']),4)
    def test_report_exact_omissions_and_no_text(self):
        import json
        rows=[record('a','PRIVATE_BODY'*600),record('b','PRIVATE_BODY'*300),record('c','small')]
        for r in rows:r['tier']='always'
        selection={'selected':rows,'matches':[],'coverage':'fixture'}
        report=always_overflow(selection)
        self.assertEqual([r['ref'] for r in report['entries'] if r['omitted']],assemble(selection)['omitted'])
        self.assertEqual(report['omitted_count'],1)
        self.assertNotIn('PRIVATE_BODY',json.dumps(report))
