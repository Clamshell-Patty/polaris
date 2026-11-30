"""Exercise the real queue alongside the two counts writers, without a QQ connection."""
import asyncio
from datetime import datetime
from pathlib import Path
import json
import os
import sqlite3
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import chat_router as router
import chat_router_watchdog as wd
from chat_router_watchdog_monitor import Monitor, faulty
from qq_watchdog_report import publish, summarize
from test_chat_router import event
import test_chat_router_controls as controls


class Watchdog(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await controls.Controls.asyncSetUp(self)
        self.folder=Path(self.temp.name)
        self.watch=wd.Recorder(self.folder)
        self.watch.ready.wait(2)
        self.router.watch=self.watch
        self.addCleanup(self.watch.close)
        self.n=0
        self.clock=0
        self.q.clock=lambda:self.clock
        self.hours=patch.object(router,'automatic_open',return_value=True)
        self.hours.start();self.addCleanup(self.hours.stop)

    def messages(self):
        self.watch.jobs.join()
        return [v for _,_,_,_,v in wd.read_rows(self.folder,'router','message')]

    async def send(self,text='sample body',*,ambient=False,group='20001',sender='10004',segment=None,consume=True,mid=None):
        self.n+=1
        e=event(sender=sender,group=group,text=text,mid=mid or self.n)
        if ambient:e['message']=e['message'][1:]
        if segment:e['message'].append(segment)
        await self.q.receive(e)
        if consume:await self.q.process_one()
        return e

    async def test_actual_terminal_paths(self):
        await self.send(group='987654321')
        await self.send(sender='10001')
        with patch.object(self.router,'dsh_group',return_value=False):
            await self.send(ambient=True,segment={'type':'image','data':{'url':'https://multimedia.nt.qq.com.cn/download?x=1'}},consume=False)
        await self.send()
        await self.send(mid=self.n)
        with patch.object(self.router,'owner_active',return_value=False):
            await self.send(ambient=True)
        await self.send(consume=False)
        await self.send(ambient=True,consume=False)
        await self.q.process_one()
        with patch.object(router,'take_automatic_slot',return_value=False):await self.send(ambient=True)
        async def refused(*_):return False
        self.q.reply_budget=refused
        await self.send()
        self.q.reply_budget=None
        with patch.object(router,'MAX_OUTSTANDING',0):await self.send()
        await self.send(consume=False);self.clock+=router.MAX_QUEUE_AGE+1
        await self.q.expire_pending()
        for answer in ({'accepted':False,'code':'BUSY'},{'accepted':False,'code':'other'}):
            with patch.object(self.router,'relay',return_value=answer):await self.send()
        with patch.object(self.router,'relay',side_effect=OSError()):await self.send()
        await self.send(segment={'type':'unknown','data':{}})
        await self.send('[System notice]\nCalendar sample.')
        await self.send('/unknowncommand')
        await self.send('/musical_chairs',sender='10002')
        self.q.batch_seconds=7
        await self.send(consume=False);await self.send(consume=False);self.clock+=8
        await self.q.process_one()
        rows=self.messages()
        self.assertEqual(set(wd.OUTCOMES),{r['outcome'] for r in rows})
        self.assertEqual(self.n,len(rows))
        self.assertTrue(all(r['outcome'] in wd.OUTCOMES for r in rows))

    async def test_joined_gate_lifecycle_privacy_and_report(self):
        secret='unrecorded-fixture'
        e=event(sender='10002',mid=785439001,text=secret)
        e['sender']['nickname']='unrecorded-nickname'
        self.q.batch_seconds=7
        await self.q.receive(e);self.clock+=8
        await self.q.process_one()
        meta=self.relayed[-1][0]['watchdog']
        gate=Path(__file__).with_name('qq_watchdog.mjs').as_uri()
        script="""
import {once} from 'node:events';
const {GateWatch}=await import(process.argv[1]);
const w=new GateWatch(process.argv[2]),meta=JSON.parse(process.argv[3]), a=w.start(meta);
const b=w.start({...meta,group:'G2',turn:'a'.repeat(32)});
async function* usage(){yield {type:'usage',usage:{inputTokens:2,outputTokens:1,cacheReadTokens:1}};}
for await(const _ of w.stream(usage(),a,'fixture-model')){}
w.tool(a,'qq_public',25);w.review(a,{elapsedMs:15,verdict:'passed'});
w.bubble(a,'reply',3);w.end(a);w.end(b,'cancelled');
const exit=once(w.worker,'exit'); w.close();await exit;
"""
        subprocess.run(['node','--input-type=module','-e',script,gate,str(self.folder),json.dumps(meta)],check=True,timeout=15)
        self.watch.jobs.join()
        native=next(v for _,_,_,_,v in wd.read_rows(self.folder,'gate','native') if v['turn']==meta['turn'])
        turn=wd.read_rows(self.folder,'router','dispatch')[0][4]|native
        stamps=[turn[k] for k in ('first_msg_at','burst_closed_at','queued_at','dispatched_at','gate_answer_at','first_bubble_at','last_bubble_at','ended_at')]
        self.assertEqual(stamps,sorted(stamps))
        self.assertEqual((2,1,1,None,1,1),(turn['tokens_in'],turn['tokens_cached'],turn['tokens_out'],turn['tokens_reasoning'],turn['others_max'],turn['bubbles']))
        self.assertEqual(turn['tools']['qq_public']['seconds'],.025)
        monitor=Monitor(self.watch,self.folder/'heartbeat','gate','strata',lambda:(1,2),gpu=lambda:[[50,100,20]],metrics=lambda _:dict(queued=1),health=lambda _:{'ok':True,'watchdog':{'running':[]}})
        (self.folder/'heartbeat').touch()
        monitor.tick();self.watch.jobs.join()
        self.assertEqual(len(wd.read_rows(self.folder,'router','outbound')),1, (self.watch.errors,[(k,t,g) for _,k,t,g,_ in wd.read_rows(self.folder,'gate')],monitor.cursor))
        report=publish(self.folder)
        sections=[g for p in report['periods'] for g in p['groups'].values()]
        self.assertTrue(sections)
        self.assertTrue(all(all('Q'+str(i) in g for i in range(1,9)) for g in sections))
        for path in [*self.folder.glob('watchdog-*.sqlite3'),*self.folder.glob('watchdog-report.*')]:
            body=path.read_bytes()
            for value in (secret,'unrecorded-nickname','785439001','987654321'):
                self.assertNotIn(value.encode(),body)
        # IDs used in this fixture are short; also inspect structured business fields.
        self.assertFalse(any('10002'==str(v) or '20001'==str(v) for r in self.messages() for v in r.values()))

    async def test_failed_recording_preserves_router_outputs(self):
        await self.send('/unknowncommand')
        accepted=self.sent[-1]['params']['message'][-1]['data']['text']
        # Fixed copy rotates. Use the same deterministic wording in both trials.
        with patch.object(router.GROUP_REPLIES,'replace',side_effect=lambda _,text:text):
            del self.router.watch
            await self.send('/unknowncommand')
            expected=self.sent[-1]['params']['message'][-1]
            bad=self.folder/'unwritable'
            bad.write_text('file instead of directory')
            broken=wd.Recorder(bad);broken.ready.wait(2)
            try:
                self.router.watch=broken
                await self.send('/unknowncommand')
                self.assertEqual(self.sent[-1]['params']['message'][-1],expected)
                await self.send('ordinary sample')
                self.assertTrue(self.relayed)
                self.assertGreater(broken.errors,0)
            finally:broken.close()

    async def test_recorder_exceptions_do_not_change_dispatch(self):
        for target, method in ((self.watch, 'receive'), (wd, 'dispatch'), (wd, 'gate_answer'),
                               (self.watch, 'save'), (self.watch, 'policy')):
            with self.subTest(method=method):
                self.watch.policy_state = None
                before = self.watch.errors
                relays = len(self.relayed)
                notices = len(self.sent)
                with patch.object(target, method, side_effect=ValueError('fixture recording failure')):
                    await self.send()
                self.assertEqual(len(self.relayed), relays + 1)
                self.assertEqual(len(self.sent), notices)
                self.assertGreater(self.watch.errors, before)
                self.assertIsNone(self.q.active)

    async def test_hours_change_on_first_message_and_catch_up_at_window_close(self):
        start = int(datetime.fromisoformat('2026-11-29T00:00:00+00:00').timestamp()*1000)
        at = start
        self.watch.clock = lambda: at
        self.watch.change('router_start')
        c = controls.control
        c.change(self.path, 'tier-3', '20002')
        c.change(self.path, 'tier-3', '20003')
        c.change(self.path, 'hours', '10:00-23:00')
        await self.send(ambient=True)
        self.assertFalse(self.messages()[-1]['in_hours'])
        at += 1000
        c.change(self.path, 'hours', '20002 always')
        c.change(self.path, 'hours', '20003 19:00-00:14')
        for _ in range(5):
            at += 1000
            for group in ('20001','20002','20003'):
                await self.send(group=group, ambient=True)
        aliases = [self.watch.alias(group) for group in ('20001','20002','20003')]
        rows = self.messages()
        for group, expected in zip(aliases, (False, True, True)):
            own = [m['in_hours'] for m in rows if m['group']==group]
            self.assertGreaterEqual(len(own), 5)
            self.assertTrue(all(v==expected for v in own))
        result = publish(self.folder, start + 1800000)
        for group, runs in zip(aliases, (0,1,0)):
            for interval in ('15','30'):
                self.assertEqual(result['totals'][group]['Q7']['interval_minutes'][interval]['would_run'], runs)
        changed = {g for period in result['periods'] for g, data in period['groups'].items() if 'hours' in data['changes']}
        self.assertEqual(changed, set(aliases[1:]))

    def test_report_numbers_and_observation_boundaries(self):
        width=900000
        turn=dict(turn='t',group='G1',kind='ambient',first_msg_at=0,burst_closed_at=1000,queued_at=1000,
                  dispatched_at=1200,gate_answer_at=1400,started_at=1400,first_bubble_at=4000,ended_at=12400,
                  end='replied',others_max=1,tokens_out=6,steps=1)
        def message(at,mention=False):
            return dict(at=at,mentioned=mention,reply_to_bot=False,turn='t',outcome='dispatched',
                        sender_role='member',tier=3,in_hours=True,owner_window=False,chars=1,command=False,
                        group_busy=mention,sticker_only=False,shadow_checked=True,name_shadow=2 if mention else None)
        messages=[message(2000,True),message(width-2000),message(width-3000),message(width-4000),message(width-5000)]
        sample=dict(turns=['t','other'],gpu=[[80,100,100]],strata={'queued':0})
        r=summarize(messages,[turn],[dict(at=1800,turn='t',kind='reply')],[dict(code='gate_down')],[dict(code='not_needed')],
                    [(2000,sample,5000)],900,(0,width))
        self.assertEqual(r['Q1']['gpu_seconds'],2)
        self.assertAlmostEqual(r['Q1']['energy_Wh'],250/3600)
        self.assertEqual(r['Q2']['wait_seconds']['median'],2)
        self.assertEqual(r['Q3']['alarms']['gate_down'],1)
        self.assertEqual(r['Q4']['overlap_seconds']['median'],11)
        self.assertEqual(r['Q5']['addressed_while_busy'],1)
        self.assertEqual(r['Q6']['2'],{'count':1,'also_mentioned':1})
        self.assertEqual(r['Q7']['interval_minutes']['15'],{'would_run':1,'could_speak':1})
        self.assertEqual(r['Q8'],dict(unprompted_bubbles=1,after_each_bubble=[dict(at_ms=1800,responses=1,observed_ms=120000)],responses_within_2m=1,not_needed=1))

    def test_weekly_totals_periods_marks_and_silent_addressed_messages(self):
        until = wd.now()
        start = until - 7 * wd.DAY
        def record(row_kind, offset, grp, **data):
            self.watch.row(row_kind, grp, data, key=data.get('turn') if row_kind == 'native' else None,
                           at=start + offset)
        def change(at, group, code, **extras):
            record('change', at, group, code=code, **extras)
        def message(at, group='G1', turn='quiet', **overrides):
            data = dict(at=start + at, mentioned=True, reply_to_bot=False, turn=turn, outcome='dispatched',
                        sender_role='member', tier=3, in_hours=True, owner_window=False, chars=1, command=False,
                        group_busy=False, sticker_only=False, name_shadow=3)
            record('message', at, group, **(data | overrides))
        change(-100, None, 'router_start')
        message(-50)
        message(1)  # The old matcher saw a standalone name. Exclude this from Q6.
        change(2, 'G1', 'tier')  # The first setup period predates corrected Q6 coverage.
        change(3, None, 'router_start', shadow_checked=True)
        change(6, None, 'gate_restart')
        message(10, 'G2', turn=None, outcome='listened', shadow_checked=True)
        message(12, mentioned=False, reply_to_bot=True, outcome='merged', shadow_checked=True)
        message(13, mentioned=False, shadow_checked=True)
        message(14, turn='unfinished', shadow_checked=True)
        change(15, 'G1', 'tier')
        change(15, 'G1', 'talkativeness')
        change(20, 'G1', 'not_needed')
        change(25, 'G2', 'group_model')
        change(30, 'G2', 'sample_reset')
        change(35, None, 'policy_revision')
        change(40, None, 'router_stop')
        record('alarm', 40, None, code='gate_down')
        for name, begin, end, reason in [('quiet', 12, 18, 'no_reply'), ('unfinished', 14, None, None),
                                         ('answered', 36, 38, 'replied')]:
            record('native', begin, 'G1', turn=name, group='G1', kind='addressed',
                   started_at=start + begin, ended_at=start + end if end else None, end=reason)
        message(36, turn='answered', shadow_checked=True)
        self.watch.jobs.join()
        r = publish(self.folder, until)
        self.assertEqual(r['start_ms'], start)
        self.assertEqual(r['q6_start_ms'], start + 3)
        self.assertEqual(r['observation_days'], 7)
        self.assertEqual(r['global_alarms']['gate_down'], 1)
        self.assertEqual([m['code'] for m in r['marks']],
                         ['router_start', 'gate_restart', 'not_needed', 'sample_reset', 'router_stop'])
        for group, offsets in [('G1', [0, 2, 15, 35]), ('G2', [0, 25, 35])]:
            periods = [p for p in r['periods'] if group in p['groups']]
            self.assertEqual([p['start_ms'] - start for p in periods], offsets)
        totals = r['totals']['G1']
        self.assertEqual(totals['Q1']['turns'], 3)
        self.assertEqual(totals['Q3']['addressed_messages_ended_no_reply'], 2)
        self.assertEqual(sum(p['groups']['G1']['Q3']['addressed_messages_ended_no_reply']
                             for p in r['periods'] if 'G1' in p['groups']), 2)
        self.assertIsNone(r['periods'][0]['groups']['G1']['Q6'])
        self.assertEqual(totals['Q3']['alarms']['lost_message'], 0)
        self.assertEqual(totals['Q6']['3']['count'], 4)
        self.assertEqual(totals['Q8']['not_needed'], 1)
        self.assertEqual(json.loads((self.folder/'watchdog-report.json').read_text())['totals'], r['totals'])
        md = (self.folder/'watchdog-report.md').read_text(encoding='utf8')
        for label in ('Whole-window totals', 'Change marks', 'addressed_messages_ended_no_reply', 'gate_restart'):
            self.assertIn(label, md)

    def test_samples_alarms_and_storage_limits(self):
        at=[wd.now()]
        original=at[0]
        self.watch.clock=lambda:at[0]
        state=self.folder/'heartbeat'
        state.touch()
        running=[];fail=[False]
        def health(_):
            if fail[0]: raise OSError()
            return {'ok':True,'watchdog':{'running':running}}
        monitor=Monitor(self.watch,state,'gate','strata',lambda:(1,2),gpu=lambda:[[30,100,25]],metrics=lambda _:dict(queued=0),health=health)
        def tick(delta):
            at[0]+=delta
            monitor.tick();self.watch.jobs.join()
        tick(0);tick(5000)
        self.assertEqual(len(wd.read_rows(self.folder,'router','sample')),1)
        tick(55000)
        running.append(dict(turn='t',group='G1',at=original-300000))
        self.watch.row('message','G1',dict(id='m',group='G1',at=original-300000,turn=None,mentioned=True,reply_to_bot=False,outcome=None),key='m',at=original-300000)
        self.watch.row('dispatch','G1',dict(turn='t',group='G1',dispatched_at=original-600000,gate_answer='accepted'),key='t',at=original-600000)
        self.watch.jobs.join()
        tick(5000);tick(5000)
        self.assertEqual(len(wd.read_rows(self.folder,'router','sample')),4)
        fail[0]=True;tick(5000);tick(5000)
        self.watch.errors+=1;tick(5000)
        counts={b['code'] for _,_,_,_,b in wd.read_rows(self.folder,'router','alarm')}
        self.assertEqual(counts,{'stuck_turn','lost_message','no_end','router_silent','gate_down','recording_error'})
        self.assertIn('gate_down',self.watch.status()['alarms'])
        with sqlite3.connect(':memory:') as db:
            db.executescript(wd.SCHEMA.read_text())
            for i in range(400):
                db.execute('INSERT INTO events VALUES(?,?,?,?,?)',(str(i),'sample',at[0]+i,None,'a'*500))
            db.execute('INSERT INTO events VALUES(?,?,?,?,?)',('expired','sample',at[0]-31*wd.DAY,None,'{}'))
            wd.trim(db,at[0],65536)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM events WHERE id='expired'").fetchone()[0],0)
            self.assertGreater(db.execute('SELECT MIN(at) FROM events').fetchone()[0],at[0])
            self.assertEqual(db.execute('SELECT MAX(at) FROM events').fetchone()[0],at[0]+399)

    def test_daily_sender_and_stable_group_alias(self):
        event1=event(sender='987654321003121',group='876543210091253',text='secret-test-name')
        event1['sender']['nickname']='hidden-sample-name'
        row=self.watch.receive(event1,self.router)
        self.assertEqual(self.watch.receive(event1,self.router)['sender_day'],row['sender_day'])
        stamp=self.watch.clock()
        self.watch.clock=lambda:stamp+wd.DAY
        self.assertNotEqual(self.watch.receive(event1,self.router)['sender_day'],row['sender_day'])
        self.watch.jobs.join()
        for data in (self.folder/'watchdog-router.sqlite3').read_bytes(),:
            for x in ('987654321003121','876543210091253','secret-test-name','hidden-sample-name'):
                self.assertNotIn(x.encode(),data)

    def test_alarm_and_shadow_boundaries(self):
        at=1_000_000
        m=dict(mentioned=True,reply_to_bot=False,outcome=None,id='m',turn='t',group='G1',at=at-300000)
        t=dict(gate_answer='accepted',turn='t',group='G1',dispatched_at=at-600000)
        alarms=list(faulty(at,[dict(at=at-300000,group='G1',turn='t')],[m],[t],set(),set(),at-60000,2))
        self.assertEqual({a[0] for a in alarms},{'stuck_turn','lost_message','no_end','router_silent','gate_down'})
        self.assertFalse(list(faulty(at,[],[m],[t],{'t'},{'t'},at,1)))
        for value,expected in [('Comet!',1),('comet',2),('小星。',3),('阿星。',4),('C, hello','C'),('C','C'),('C图',None),('CPU',None),('xComet',None),('小星你好',3),('叫小星来',3),('阿星在吗',4),('Comet你怎么看',1),('问问Comet',1),('Comet2',None),('2阿星',None)]:
            self.assertEqual(wd.shadow(value, ['Comet','comet','小星','阿星'], 'C'),expected)
