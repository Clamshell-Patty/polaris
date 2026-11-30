import sys
from pathlib import Path
import unittest
from unittest.mock import patch
from test_native_documents import NativeDocumentTests
from recall import Recall
sys.path.insert(0,str(Path(__file__).parents[1]/'assembly'))
from assemble import assemble

class RecallTests(NativeDocumentTests):
    def add(self,slug,scope,body,extra=(),inject='on_demand'):
        self.docs.apply(slug,{'op':'append_section','reason':'test','heading':'Fixture',
            'tags':['ppis.scope:'+scope,*extra],'inject':inject},body,
            base_revision_id=None,author='owner',mutation_id=slug)
    def test_learning_kinds_and_off_switch(self):
        self.add('marked','owner','alpha\n\nEvidence: fixture-q1', ['ppis.kind:habit','ppis.confidence:medium','ppis.dream_run:fixture-run'])
        self.add('plain','owner','alpha ordinary')
        context={'destination':'local','interlocutor':'owner'}
        before=self.snapshot()
        with patch('recall.learning_enabled',return_value=True):
            rows=Recall(self.store,'owner').select({**context,'memory_kind':'habit'},'alpha',explicit=True)['matches']
            self.assertEqual(len(rows),1);self.assertEqual(rows[0]['kind'],'habit');self.assertEqual(rows[0]['confidence'],'medium')
            self.assertEqual(rows[0]['dream_run'],'fixture-run');self.assertTrue(rows[0]['text'].endswith('Evidence: fixture-q1'))
            with self.assertRaises(ValueError):Recall(self.store,'owner').select({**context,'memory_kind':'invalid'},explicit=True)
        with patch('recall.learning_enabled',return_value=False):
            rows=Recall(self.store,'owner').select({**context,'memory_kind':'invalid'},'alpha',explicit=True)['matches']
            self.assertEqual(len(rows),2);self.assertTrue(all('kind' not in r for r in rows))
            self.assertFalse(Recall(self.store,'owner').select(context,'habit',explicit=True)['matches'])
        self.assertEqual(before,self.snapshot())

    def test_scope_role_cloud_and_budgets(self):
        self.add('global','owner','alpha owner')
        self.add('project-a','project:a','alpha project')
        self.add('project-b','project:b','alpha forbidden')
        self.add('role','owner','alpha browser',['ppis.role:developer'])
        self.add('conversation','conversation:c','alpha conversation')
        self.add('critical','owner','required',['ppis.critical'])
        self.add('third','owner','alpha third',inject='never')
        recall=Recall(self.store,'owner');before=self.snapshot()
        context={'destination':'local','project':'a','conversation':'c','role':'standard'}
        result=recall.select(context,'alpha')
        refs={r['ref'].split('#')[0] for r in result['selected']+result['matches']}
        self.assertEqual(refs,{'global','project-a','conversation','critical'})
        with self.assertRaises(ValueError):recall.select({'destination':'cloud'},'alpha')
        output=assemble(result,budget=0)
        self.assertIn('required',output['blocks']['critical'])
        self.assertEqual(len(output['omitted']),0) # Weak one-term matches are not automatically admitted.
        with self.assertRaises(ValueError):assemble(result,critical_budget=1)
        context['role']='developer'
        self.assertIn('role',{r['ref'].split('#')[0] for r in recall.select(context,'alpha')['matches']})
        self.assertIn('third',{r['ref'].split('#')[0] for r in recall.select(context,'alpha',explicit=True)['matches']})
        self.assertEqual(self.snapshot(),before)

class LegacyMappingTests(NativeDocumentTests):
    def test_verified_mapping_only_and_conversation_isolation(self):
        from recall import scope_of, applicable
        source='sessions/session-synthetic/memory.md'
        content={'source':{'source_identity':source}}
        mapping={source:'session-synthetic'}
        self.assertIsNone(scope_of('legacy',content,{}))
        scope=scope_of('legacy',content,{},mapping)
        self.assertEqual(scope,'conversation:session-synthetic')
        self.assertTrue(applicable(scope,[],{'conversation':'session-synthetic'}))
        self.assertFalse(applicable(scope,[],{'conversation':'other'}))
        self.assertIsNone(scope_of('legacy',{'source':{'source_identity':'sessions/onebot-private-test/memory.md'}},{},mapping))

if __name__=='__main__':unittest.main()
