import unittest,json
from pathlib import Path
from datetime import datetime
from unittest.mock import patch
import chat_router as r
import chat_router_control as c
from chat_router_hours import automatic_open,fresh_group_event,take_automatic_slot,validate_limits
from test_chat_router_controls import Controls
from test_chat_router import event

HOURS={'start':'10:00','end':'23:00','timezone':'UTC'}
class HoursRates(unittest.IsolatedAsyncioTestCase):
    asyncSetUp=Controls.asyncSetUp

    async def test_group_hours_on_real_queue_and_dispatch(self):
        fixture = json.loads((Path(__file__).parent/'fixtures/group-hours.json').read_text())
        groups = ['20001', '20002', '20003']
        self.data.update(groups=groups, dsh_groups=groups, automatic_hours=fixture['automatic_hours'],
                         group_hours=fixture['group_hours'])
        self.path.write_text(json.dumps(self.data))
        mid = 0
        for stamp, expected in fixture['cases']:
            with patch('chat_router_hours.datetime') as clock:
                clock.now.return_value = datetime.fromisoformat(stamp)
                for group, allowed in zip(groups, expected):
                    for mentioned in (True, False):
                        mid += 1
                        message = event(group=group, mid=mid)
                        if not mentioned:
                            message['message'] = message['message'][1:]
                        before = len(self.relayed)
                        self.q.clock = lambda: mid * 3601
                        await self.q.receive(message)
                        await self.q.process_one()
                        self.assertEqual(len(self.relayed)-before, int(allowed), (stamp, group, mentioned))

    async def test_private_group_hours_commands_and_atomic_save(self):
        c.change(self.path, 'tier-3', '20002')
        for mid, arg in enumerate(('always', '19:00-01:00', 'default'), 100):
            command = '/router hours 20001 ' + arg
            await self.q.receive(event(kind='private', sender='10002', text=command, mid=mid))
            p = r.load_policy(self.path)
            choices = c.public_policy(p)['group_hours']
            self.assertEqual(choices['20002'], 'default')
            value = choices['20001']
            self.assertEqual(value if isinstance(value, str) else value['start']+'-'+value['end'], arg)
            self.assertEqual(p['automatic_hours'], self.data['automatic_hours'])
            self.assertIsNone(c.parse_control(event(text=command, sender='10002'), p))
            self.assertIsNone(c.parse_control(event(kind='private', text=command, sender='10004'), p))
        self.assertIn('/router hours GROUP_ID always | default | HH:MM-HH:MM', c.help_text())
        before = self.path.read_bytes()
        for groups, revision in [({'20001':'always', '20002':'08:00-08:00'}, p['revision']),
                                 ({'20001':'always'}, p['revision']-1), ({'20004':'always'}, p['revision'])]:
            with self.assertRaises(ValueError):
                c.change(self.path, 'hours-panel', {'shared':'10:00-23:00', 'groups':groups}, expected_revision=revision)
            self.assertEqual(self.path.read_bytes(), before)

    def test_window(self):
        for offset in ('+00:00','+01:00'):
            date='2026-11-08' if offset=='+00:00' else '2026-07-08'
            for time,expected in [('09:59',False),('10:00',True),('22:59',True),('23:00',False)]:
                self.assertEqual(automatic_open({'automatic_hours':dict(HOURS,timezone='Europe/London')},datetime.fromisoformat(date+'T'+time+offset)),expected)
        self.assertFalse(automatic_open({}))

    def test_rolling_both_caps_and_independent_groups(self):
        history={};p={'group_response_limits':{'20001':{'per_minute':2,'per_hour':3}}}
        for group,now,expected in [('20001',0,True),('20001',1,True),('20001',59,False),('20002',59,True),('20001',60,True),('20001',120,False),('20001',3600,True)]:
            self.assertEqual(take_automatic_slot(history,p,group,now),expected)
        p['group_response_limits']['20001']['per_minute']=0
        self.assertFalse(take_automatic_slot(history,p,'20001',7200))
        for rate in ({'per_minute':True,'per_hour':2},{'per_minute':-1,'per_hour':2},{'per_minute':1,'per_hour':3601}):
            with self.assertRaises(ValueError):validate_limits({'20001':rate})

    def test_offline_backlog(self):
        e=event();e['time']=99
        self.assertFalse(fresh_group_event(e,100.5))
        e['time']=100;self.assertTrue(fresh_group_event(e,100.5))
        del e['time'];self.assertFalse(fresh_group_event(e,100.5))
        e['message_type']='private';self.assertTrue(fresh_group_event(e,100.5))

    async def test_settings_and_owner_controls(self):
        p=c.change(self.path,'hours','10:00-23:00')
        self.assertEqual(p['automatic_hours'],HOURS)
        p=c.change(self.path,'rate','20001 2 20')
        self.assertEqual(c.public_policy(p)['group_response_limits']['20001'],{'per_minute':2,'per_hour':20})
        self.assertEqual(p['private_peer'],'10002');self.assertEqual(p['onebot_token'],'fixture')
        before=self.path.read_bytes()
        for arg in ('20001 -1 20','20001 1 3601','99999 1 1','20001 1'):
            with self.assertRaises(ValueError):c.change(self.path,'rate',arg)
            self.assertEqual(self.path.read_bytes(),before)
        command='/router rate 20001 3 30'
        self.assertEqual(c.parse_control(event(kind='private',sender='10002',text=command),p)[0],'rate')
        self.assertIsNone(c.parse_control(event(kind='private',sender='10003',text=command),p))
        self.assertIsNone(c.parse_control(event(sender='10002',text=command),p))

    async def test_automatic_limits_and_immediate_mentions(self):
        c.change(self.path,'hours','10:00-23:00');c.change(self.path,'rate','20001 2 3')
        self.q.clock=lambda:100
        self.router.activity_clock=lambda:100
        self.router.owner_active_until['20001']=400
        def ambient(mid):
            e=event(mid=mid);e['message']=e['message'][1:];return e
        with patch.object(r,'automatic_open',return_value=True):
            for mid in (1,2):
                await self.q.receive(ambient(mid));self.assertEqual(len(self.q.pending),1)
                await self.q.process_one()
            self.assertEqual(len(self.relayed),2)
            self.assertTrue(all(body['automatic'] for body,_ in self.relayed))
            await self.q.receive(ambient(3));self.assertFalse(self.q.pending)
            self.q.clock=lambda:160
            await self.q.receive(ambient(4));await self.q.process_one()
            self.q.clock=lambda:220
            await self.q.receive(ambient(5));self.assertFalse(self.q.pending)
        with patch.object(r,'automatic_open',return_value=False):
            await self.q.receive(ambient(6));self.assertFalse(self.q.pending)
            await self.q.receive(event(mid=7));self.assertFalse(self.q.pending)
            self.assertEqual(len(self.relayed),3)
        with patch.object(r,'automatic_open',return_value=True):
            await self.q.receive(event(mid=8));await self.q.process_one()
            self.assertFalse(self.relayed[-1][0]['automatic'])
            self.assertEqual(len(self.relayed),4)
        self.assertFalse(self.sent)

    async def test_busy_skip_and_tier2_no_automatic(self):
        c.change(self.path,'hours','10:00-23:00')
        with patch.object(r,'automatic_open',return_value=True):
            await self.q.receive(event(mid=1))
            e=event(mid=2);e['message']=e['message'][1:]
            await self.q.receive(e);self.assertEqual(len(self.q.pending),1)
            c.change(self.path,'tier-2','20001')
            e['message_id']=3;await self.q.receive(e);self.assertFalse(self.q.pending)

    async def test_mentions_drop_at_shared_cap_without_queue(self):
        checks=[]
        async def budget(group,reserve):checks.append((group,reserve));return False
        self.q.reply_budget=budget
        self.router.activity_clock=lambda:100
        self.router.owner_active_until['20001']=400
        with patch.object(r,'automatic_open',return_value=True):
            await self.q.receive(event(mid=81))
            ambient=event(mid=82);ambient['message']=ambient['message'][1:]
            await self.q.receive(ambient)
        self.assertEqual(checks,[('20001',False),('20001',False)])
        self.assertFalse(self.q.pending);self.assertFalse(self.sent);self.assertFalse(self.ratings)
        self.assertFalse(self.relayed);self.assertFalse(self.models)

if __name__=='__main__':unittest.main()
