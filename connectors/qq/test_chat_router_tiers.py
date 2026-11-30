import unittest,json
from pathlib import Path
import chat_router as r
import chat_router_control as c
from chat_router_memory import ChatMemory,render
from test_chat_router_controls import Controls
from test_chat_router import event

class Tiers(unittest.IsolatedAsyncioTestCase):
    asyncSetUp=Controls.asyncSetUp
    async def test_automatic_review_rejection_sends_reason(self):
        c.change(self.path, 'tier-3', '20001')
        self.router.refresh_policy()
        for number, reason in enumerate(('privacy', 'unavailable', 'unsupported'), 90):
            async def answer(_, reason=reason):
                action = r.send_action(('group', '20001'), 'auto reviewer rejection:' + reason)
                action['_review_rejection'] = True
                return action
            self.router.answer = answer
            msg = event(mid=number)
            msg['message'] = msg['message'][1:]
            await self.q.receive(msg)
            self.assertTrue(self.q.pending)
            await self.q.process_one()
            self.assertNotIn('_review_rejection', self.sent[-1])
            self.assertIn(self.sent[-1]['params']['message'][-1]['data']['text'], r.GROUP_REPLIES.banks['reject_' + reason])
        self.assertEqual(len(self.sent), 3)

    async def test_automatic_non_review_response_stays_silent(self):
        c.change(self.path, 'tier-3', '20001')
        self.router.refresh_policy()
        async def answer(_):
            return r.send_action(('group', '20001'), 'ordinary text')
        self.router.answer = answer
        msg = event(mid=99)
        msg['message'] = msg['message'][1:]
        await self.q.receive(msg)
        self.assertTrue(self.q.pending)
        await self.q.process_one()
        self.assertFalse(self.sent)
    async def test_tier_windows(self):
        now = 100
        self.router.activity_clock = lambda: now
        def ambient(mid):
            msg = event(mid=mid)
            msg['message'] = msg['message'][1:]
            return msg
        c.change(self.path, 'tier-2', '20001')
        await self.q.receive(event(mid=1))
        await self.q.receive(ambient(2))
        self.assertFalse(self.q.pending)
        await self.q.receive(event(mid=3, sender='10002'))
        await self.q.process_one()
        await self.q.receive(ambient(4))
        await self.q.process_one()
        self.assertEqual([body['automatic'] for body, _ in self.relayed], [False, True])
        now += 300
        await self.q.receive(event(mid=5))
        self.assertFalse(self.q.pending)
        c.change(self.path, 'tier-3', '20001')
        await self.q.receive(ambient(6))
        await self.q.process_one()
        self.assertTrue(self.relayed[-1][0]['automatic'])
        self.assertEqual(len(self.relayed),3)

    async def test_tier_changes_preserve_binding(self):
        for tier in (0,1,2,3):
            p=c.change(self.path,'tier-'+str(tier),'20001')
            self.assertEqual('20001' in p['groups'],tier>0)
            self.assertEqual('20001' in p['listen_groups'],tier==1)
            self.assertEqual('20001' in p['dsh_groups'],tier==3)
            self.assertEqual(p['private_peer'],'10002')
            self.assertEqual(p['onebot_token'],'fixture')
        p=c.change(self.path,'tier-1','20001')
        p=c.change(self.path,'dsh-add','20001');self.assertFalse(p['listen_groups'])
        p=c.change(self.path,'remove-group','20001');self.assertFalse(p['groups']);self.assertFalse(p['dsh_groups'])

    async def test_silent_tier_has_no_models_sends_or_downloads(self):
        c.change(self.path,'tier-1','20001');self.router.refresh_policy()
        mem=ChatMemory(Path(self.temp.name)/'memory',lambda _:self.fail('Tier1 tokenization'))
        self.router.memory=mem
        for i in range(40):
            e=event(mid=i+100,text='ambient')
            if i%2:e['message']=e['message'][1:]
            await self.q.receive(e)
        self.assertFalse(self.sent);self.assertFalse(self.models);self.assertFalse(self.ratings);self.assertFalse(self.relayed);self.assertFalse(self.q.pending)
        rows=mem.active[('group','20001')]['records'];self.assertEqual(len(rows),32)
        self.assertFalse(mem.root.exists());self.assertTrue(all(m['role']=='user' for m in render(rows)))
        self.assertIsNone(self.router.prepare(event(kind='private',sender='10002')))

    async def test_tier0_drops_before_retention(self):
        c.change(self.path,'tier-0','20001');self.router.refresh_policy()
        self.assertIsNone(self.router.prepare(event()))

    async def test_controls_private_owner_only(self):
        p=r.load_policy(self.path)
        for tier in range(4):
            command='/router tier-'+str(tier)+' 20001'
            self.assertEqual(c.parse_control(event(kind='private',sender='10002',text=command),p)[0],'tier-'+str(tier))
            self.assertIsNone(c.parse_control(event(kind='private',sender='10003',text=command),p))
            self.assertIsNone(c.parse_control(event(sender='10002',text=command),p))

if __name__=='__main__':unittest.main()
