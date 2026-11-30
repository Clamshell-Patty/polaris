from unittest.mock import patch
from test_recall import RecallTests
from recall import Recall
from assemble import assemble

class KindRecallTests(RecallTests):
    def test_separate_ranked_kinds_budget_and_off(self):
        for i in range(6):self.add('a-ordinary-'+str(i),'owner','alpha beta gamma')
        for i in range(5):self.add('z-kind-'+str(i),'owner','alpha beta '+'x'*700,['ppis.kind:habit'])
        self.add('private','project:other','alpha beta gamma',['ppis.kind:habit'])
        self.add('never','owner','alpha beta gamma',['ppis.kind:habit'],inject='never')
        self.add('archived','owner','alpha beta gamma',['ppis.kind:habit','ppis.archived'])
        self.add('fact','owner','alpha beta gamma',['ppis.kind:fact'])
        self.add('weak','owner','alpha',['ppis.kind:habit'])
        self.add('critical','owner','critical detail',['ppis.critical'])
        self.add('first','owner','first detail',inject='always')
        ctx={'destination':'local'};recall=Recall(self.store,'owner');before=self.snapshot()
        with patch('recall.learning_enabled',return_value=True),patch('recall.kind_recall_enabled',return_value=False):
            off=recall.select(ctx,'alpha beta gamma');baseline=assemble(off)
        with patch('recall.learning_enabled',return_value=True),patch('recall.kind_recall_enabled',return_value=True):
            on=recall.select(ctx,'alpha beta gamma');packed=assemble(on)
            self.assertEqual(on['matches'],off['matches'])
            self.assertEqual(len(on['kind_matches']),4)
            self.assertTrue(all(r['ref'].startswith('z-kind-') for r in on['kind_matches']))
            extras=[r for r in packed['records'] if r.get('kind_preview')]
            self.assertEqual(len(extras),4);self.assertTrue(all(len(r['text'])==600 for r in extras))
            self.assertEqual([r for r in packed['records'] if not r.get('kind_preview')],baseline['records'])
            self.assertEqual([r['ref'].split('#')[0] for r in packed['records'][:2]],['critical','first'])
            self.assertEqual(sum(bool(r.get('kind_preview')) for r in assemble(on,budget=150)['records']),4)
            self.assertEqual([r for r in assemble(on,budget=150)['records'] if not r.get('kind_preview')],assemble(off,budget=150)['records'])
            self.assertNotIn('kind_matches',recall.select(ctx,'alpha beta',explicit=True))
            retained=recall.select(ctx,'unrelated',retained=[r['ref'] for r in extras])
            self.assertTrue(all(not r.get('kind_preview') for r in assemble(retained)['retained'].values()))
        with patch('recall.learning_enabled',return_value=False),patch('recall.kind_recall_enabled',return_value=True):
            self.assertNotIn('kind_matches',recall.select(ctx,'alpha beta gamma'))
        self.assertEqual(before,self.snapshot())

    def test_people_lane_full_stack(self):
        for i in range(4):self.add('habit'+str(i),'owner','alpha beta',['ppis.kind:habit'])
        for i in range(3):
            self.docs.apply('figure'+str(i),{'op':'append_section','reason':'fixture','heading':'Mira' if i==0 else 'Example',
                'tags':['ppis.scope:owner','ppis.kind:person'],'visibility':'owner_private','inject':'on_demand'},
                'alpha beta '+'x'*610,base_revision_id=None,author='owner',mutation_id='figure'+str(i))
        ctx={'destination':'local','interlocutor':'owner','people_facts_private':True}
        recall=Recall(self.store,'owner')
        with patch('recall.learning_enabled',return_value=True),patch('recall.kind_recall_enabled',return_value=True):
            selected=recall.select(ctx,'alpha beta')
            packed=assemble(selected,people_budget=1400)
            self.assertEqual(len(packed['lanes']['learned']['entries']),4)
            lane=packed['lanes']['people_facts']
            self.assertEqual((len(lane['entries']),lane['omitted_count']),(2,1))
            self.assertLessEqual(lane['used'],1400)
            small=assemble(selected,people_budget=120)['lanes']['people_facts']
            self.assertEqual((small['allowance'],small['used'],small['omitted_count']),(120,0,3))
            for invalid in [-1,True,1401]:
                with self.assertRaises(ValueError):assemble(selected,people_budget=invalid)
            self.assertTrue(all(len(r['text'])==600 for r in packed['records'] if r.get('people_lane')))
            self.assertEqual(assemble(selected),assemble(recall.select({**ctx,'people_facts_private':False},'alpha beta')))
            self.assertEqual([r['heading'] for r in recall.select(ctx,'Mira')['people_matches']],['Mira'])
            for extra in [{'interlocutor':'claude'},{'source_platform':'qq'},{'people_facts_private':False}]:
                self.assertNotIn('people_matches',recall.select({**ctx,**extra},'Mira'))
    def test_owner_set_qq_link_private_only(self):
        ctx={'destination':'local','interlocutor':'owner','people_facts_private':True,'correction_private':True}
        qq={**ctx,'source_platform':'qq','qq_owner':True,'interlocutor':'owner'}
        self.add('ppis-figure','owner','Synthetic tiny fixture',['ppis.kind:person'])
        recall=Recall(self.store,'owner')
        with patch('recall.learning_enabled',return_value=True):
            def packed(context):
                return assemble(recall.select(context,'tiny fixture'),people_budget=1400)
            original=packed(qq)
            person=packed(ctx)['records'][0]
            self.assertNotIn('Owner-linked',person['text'])
            ref=person['ref'];sid=ref.split('#')[1]
            revision,doc=self.reader.read('ppis-figure');sec=doc['sections'][0]
            self.docs.apply('ppis-figure',{'op':'set_tags','sid':sid,'tags':sec['tags']+['ppis.linked_qq:10004'],'reason':'owner link'},base_revision_id=revision,author='test',mutation_id='link')
            self.assertEqual(packed(qq),original)
            self.assertFalse(recall.select(qq,explicit=True,refs=[ref])['requested'])
            self.assertIn('Owner-linked QQ account: 10004',packed(ctx)['records'][0]['lane_text'])
            private=recall.select(ctx,explicit=True,refs=[ref])['requested'][0]
            self.assertEqual(private['linked_qq'],'10004')
            self.assertEqual(private['text'],'Synthetic tiny fixture')
            self.assertNotIn('linked_qq',recall.select({**ctx,'interlocutor':'claude'},explicit=True,refs=[ref])['requested'][0])

    def test_literal_handles_and_omission(self):
        ctx = {'destination':'local', 'interlocutor':'owner', 'people_facts_private':True}
        handles = ['star.42', 'star-42', '123_404', '木魚', '🌙']
        for i, handle in enumerate(handles):
            self.docs.apply('handle'+str(i), {'op':'append_section','reason':'fixture','heading':handle,
                'tags':['ppis.scope:owner','ppis.kind:person'],'visibility':'owner_private','inject':'on_demand'},
                'unrelated',base_revision_id=None,author='owner',mutation_id='handle'+str(i))
        recall = Recall(self.store, 'owner')
        with patch('recall.learning_enabled', return_value=True):
            for handle in handles:
                query = 'Remember @'+handle+'?'
                result = recall.select(ctx, query)
                first = assemble(result, people_budget=1400)['records'][0]
                self.assertEqual(first['heading'], handle)
                self.assertEqual(recall.select(ctx, query, explicit=True)['matches'][0]['ref'], first['ref'])
                off_topic = recall.select(ctx, '', retained=[first['ref']])
                packed = assemble(off_topic, people_budget=1400)
                self.assertEqual(packed['omitted_people_revisions'], {first['ref']:first['revision']})
                self.assertFalse(packed['records'] or packed['retained'])
            for partial in ('@123_4040', '@🌙✨'):
                self.assertFalse(recall.select(ctx, partial)['people_matches'])

    def test_semantic_admission_and_duplicate(self):
        self.add('kind','owner','different words',['ppis.kind:decision_pattern'])
        recall=Recall(self.store,'owner')
        class Semantic:
            def search(self,candidates,query):return [(r,.8) for r in candidates],'synthetic semantic'
        recall.semantic=Semantic()
        with patch('recall.learning_enabled',return_value=True),patch('recall.kind_recall_enabled',return_value=True):
            selection=recall.select({'destination':'local'},'no overlap')
        self.assertEqual(len(selection['kind_matches']),1)
        packed=assemble(selection)
        self.assertEqual(len(packed['records']),1)
        self.assertTrue(packed['records'][0]['kind_preview']) # A duplicate is upgraded once, not lost or repeated.

    def test_private_correction_kind_and_metadata(self):
        self.add('correction','owner','Synthetic recurring preference',['ppis.kind:correction','ppis.interlocutor:owner','ppis.correction_at:2026-11-16T12:00:00Z'],inject='always')
        recall=Recall(self.store,'owner');before=self.snapshot()
        owner={'destination':'local','interlocutor':'owner','memory_kind':'correction'}
        with patch('recall.learning_enabled',return_value=True):
            found=recall.select(owner,explicit=True)['selected'];self.assertEqual(len(found),1)
            self.assertEqual(found[0]['kind'],'correction');self.assertEqual(found[0]['correction_created_at'],'2026-11-16T12:00:00Z')
            for extra in [{'correction_private':False},{'interlocutor':'chatgpt'},{'source_platform':'qq'},{'qq_owner':True},{'qq_chat':'qq:group:123'},{'conversation':'onebot-private-123'}]:
                result=recall.select({**owner,**extra},explicit=True);self.assertFalse(result['selected']+result['matches'])
        with patch('recall.learning_enabled',return_value=False):
            row=recall.select(owner,explicit=True)['selected'][0];self.assertNotIn('kind',row)
        self.assertEqual(before,self.snapshot())

    def test_correction_replacement_keeps_kind_and_birth(self):
        tags=['ppis.kind:correction','ppis.interlocutor:owner','ppis.correction_at:2026-11-16T12:00:00Z']
        self.add('correction','owner','Synthetic recurring preference',tags,inject='always')
        revision,content=self.reader.read('correction');section=content['sections'][0]
        self.docs.apply('correction',{'op':'replace_section','sid':section['sid'],'body_sha256':section['body_sha256'],'reason':'Synthetic repeated correction'},section['body']+'\nRepeated: 2026-11-16',base_revision_id=revision,author='owner',mutation_id='repeat')
        after=self.reader.read('correction')[1]['sections'];self.assertEqual(len(after),1)
        self.assertEqual(after[0]['tags'],section['tags']);self.assertEqual(after[0]['inject'],'always')
        self.assertEqual(after[0]['body'],'Synthetic recurring preference\nRepeated: 2026-11-16')
