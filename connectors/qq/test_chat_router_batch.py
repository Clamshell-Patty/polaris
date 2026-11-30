import unittest,asyncio,runpy
from pathlib import Path
from unittest.mock import patch
import chat_router as r
import chat_router_control as c
from test_chat_router_controls import Controls
from test_chat_router import event
from test_chat_router_media import URL,segment

class Batching(unittest.IsolatedAsyncioTestCase):
    async def test_reply_to_bot_image_keeps_original_author_and_message(self):
        from test_chat_router_media import quote
        original = quote()
        original['message'] = [segment('image', url=URL)]
        async def lookup(mid):
            self.assertEqual(mid, '-42')
            return original
        self.router.lookup = lookup
        message = event(sender='10004', mid=701, text='Describe your picture.')
        message['message'].insert(0, segment('reply', id='-42'))
        with patch.object(r, 'automatic_open', return_value=True):
            self.router.prepare(event(sender='10002', mid=700))
            await self.q.receive(message)
            self.now = 6
            await asyncio.wait_for(self.q.process_one(), 3)
        body = self.relayed[-1][0]
        self.assertEqual(body['batch_senders'], ['10004'])
        self.assertEqual(body['images'][0]['sender_id'], '10001')
        self.assertEqual(body['images'][0]['quoted_message_id'], '-42')

    async def asyncSetUp(self):
        await Controls.asyncSetUp(self)
        self.now=0
        self.q.clock=lambda:self.now
        self.router.activity_clock=lambda:self.now
        self.q.batch_seconds=5
        self.downloads=[]
        def images(urls):self.downloads.append(urls);return ['data:image/jpeg;base64,/9j/AA==']*len(urls)
        self.router.image_loader=images

    async def test_member_notice_is_handled_before_batch_or_model(self):
        with patch.object(r, 'automatic_open', return_value=True):
            await self.q.receive(event(sender='10002', mid=301, text='Describe the picture.'))
            self.now = 6
            await self.q.process_one()
            self.assertEqual(len(self.relayed), 1)
            for mid, sender, mentioned in [(302, '10002', True), (303, '10004', False)]:
                msg = event(sender=sender, mid=mid, text='[System notice]\nCalendar sample.')
                if not mentioned:
                    msg['message'] = msg['message'][1:]
                await self.q.receive(msg)
                await self.q.receive(msg)
                self.assertFalse(self.q.batches)
                self.assertFalse(self.q.pending)
                self.assertEqual(self.sent[-1]['params']['message'][0]['data']['id'], str(mid))
                self.assertNotIn('Calendar sample', str(self.sent))
            self.assertEqual(len(self.sent), 2)
            self.assertEqual(len(self.relayed), 1)
            self.assertEqual(self.models, [])
            self.assertEqual(self.downloads, [])
            await self.q.receive(event(sender='10004', mid=304, text='What does a system notice mean?'))
            self.now = 12
            await self.q.process_one()
            self.assertIn('What does a system notice mean?', self.relayed[-1][0]['text'])
            self.assertEqual(self.relayed[-1][0]['member_notice_id'], '303')
            self.assertNotIn('Calendar sample', str(self.relayed))

    async def test_empty_mention_waits_for_nearby_text(self):
        with patch.object(r, 'automatic_open', return_value=True):
            for index, sequence in enumerate(('mention', 'text mention', 'mention text')):
                start = index * 20
                for offset, kind in enumerate(sequence.split()):
                    self.now = start + offset
                    message = event(sender='10002', mid=start + offset + 1, text='blue cup')
                    message['message'] = message['message'][:1] if kind == 'mention' else message['message'][1:]
                    await self.q.receive(message)
                self.now += self.q.batch_seconds
                await self.q.process_one()
                self.assertEqual(self.sent, [], sequence)
                self.assertEqual(len(self.relayed), index, sequence)
                if 'text' in sequence:
                    self.assertIn('blue cup', self.relayed[-1][0]['text'])

    def test_real_script_entry_point_type(self):
        from chat_router_batch import merge
        ns=runpy.run_path(str(Path(r.__file__)),run_name='launch_fixture')
        p=ns['PreparedTurn'](('group','20001'),r.ChatInput('text',True),'10004','1','fixture')
        _,merged=merge([({},p)])
        self.assertIsInstance(merged,ns['PreparedTurn'])

    async def test_initiator_clock_and_one_turn(self):
        await self.q.receive(event(mid=1,text='first',sender='10004'))
        self.now=4
        await self.q.receive(event(mid=2,text='other speaker',sender='10005'))
        self.assertEqual(self.q.batches[('group','20001')]['deadline'],5)
        await self.q.receive(event(mid=3,text='second',sender='10004'))
        self.assertEqual(self.q.batches[('group','20001')]['deadline'],9)
        self.now=8
        await self.q.receive(event(mid=4,text='third',sender='10004'))
        self.assertEqual(self.q.batches[('group','20001')]['deadline'],13)
        for mid, now in enumerate(range(12,29,4),5):
            self.now=now
            await self.q.receive(event(mid=mid,text='extension',sender='10004'))
            self.assertEqual(self.q.batches[('group','20001')]['deadline'],min(30,now+5))
        self.assertFalse(self.ratings);self.assertFalse(self.relayed)
        self.now=29;self.assertFalse(await self.q.process_one())
        self.now=30;await self.q.process_one()
        self.assertEqual(len(self.ratings),0);self.assertEqual(len(self.relayed),1)
        body=self.relayed[0][0]
        self.assertEqual(body['batch_senders'],['10004','10005'])
        self.assertIn('[QQ sender=10005',body['text'])
        for text in ('first','other speaker','second','third'):self.assertIn(text,body['text'])

    async def test_ambient_same_author_image_and_text(self):
        c.change(self.path,'hours','10:00-23:00')
        image=event(mid=1,sender='10004');image['message']=[segment('image',url=URL)]
        other=event(mid=2,sender='10005',text='other text');other['message']=other['message'][1:]
        other['message'].append(segment('image',url=URL+'-other'))
        with patch.object(r,'automatic_open',return_value=True):
            self.router.prepare(event(sender='10002',mid=99))
            await self.q.receive(image);self.now=1;await self.q.receive(other)
            self.now=5;await self.q.process_one()
            self.assertEqual(self.downloads,[[URL,URL+'-other']])
            self.assertEqual(len(self.relayed),1)
            self.assertEqual(self.relayed[-1][0]['batch_senders'],['10004','10005'])
            self.assertEqual([p['sender_id'] for p in self.relayed[-1][0]['images']],['10004','10005'])
            image['message_id']=3;self.now=10;await self.q.receive(image)
            text=event(mid=4,sender='10004',text='look at my picture');text['message']=text['message'][1:]
            self.now=11;await self.q.receive(text)
            self.now=16;await self.q.process_one()
        self.assertEqual(self.downloads,[[URL,URL+'-other'],[URL]])
        body=self.relayed[-1][0];self.assertTrue(body['automatic'])
        self.assertEqual(body['images'][0]['sender_id'],'10004')

    async def test_counts_tag_only_an_unaddressed_model_offer(self):
        with patch.object(r, 'STATUS', self.path.with_name('status.json')):
            reader = r.ChatRouter(dict(self.router.policy, ambient_counts=True), relay=self.router.relay,
                                  prompt_path=self.router.prompt_path)
        self.addCleanup(reader.ambient_db.close)
        queue = r.RouterQueue(reader, self.q.send, batch_seconds=5, clock=lambda: self.now)
        with patch.object(r, 'automatic_open', return_value=True):
            reader.prepare(event(sender='10002', mid=98))
            for mid, addressed in [(71, False), (72, True)]:
                incoming = event(mid=mid, text='fixture')
                if not addressed:
                    incoming['message'] = incoming['message'][1:]
                await queue.receive(incoming)
                self.now += 6
                await queue.process_one()
        self.assertEqual(self.relayed[-2][0]['ambient_run'], reader.ambient_run)
        self.assertNotIn('ambient_run', self.relayed[-1][0])

    async def test_picture_only_enters_automatic_turn(self):
        c.change(self.path,'tier-2','20001')
        c.change(self.path,'hours','10:00-23:00')
        e=event();e['message']=[segment('image',url=URL)]
        with patch.object(r,'automatic_open',return_value=True):
            await self.q.receive(e)
            self.assertFalse(self.q.batches);self.assertFalse(self.q.pending)
            self.assertFalse(self.downloads);self.assertFalse(self.relayed)
            self.router.prepare(event(sender='10002',mid=99))
            e['message_id']=2
            await self.q.receive(e);self.now=5;await self.q.process_one()
        self.assertEqual(self.downloads,[[URL]]);self.assertFalse(self.ratings);self.assertEqual(len(self.relayed),1)
        body=self.relayed[-1][0]
        self.assertTrue(body['automatic'])
        self.assertEqual(body['batch_senders'],['10004'])
        self.assertEqual(body['images'][0]['sender_id'],'10004')

    async def test_slash_and_control_bypass(self):
        await self.q.receive(event(mid=1,text='ordinary'))
        await self.q.receive(event(mid=2,text='/pwsh'))
        self.assertEqual(len(self.sent),1);self.assertFalse(self.ratings)
        await self.q.receive(event(mid=3,sender='10002',text='/sample_reset'))
        self.assertFalse(self.q.batches)

    async def test_private_other_and_duplicate(self):
        e=event(kind='private',sender='10003',text='a',mid=1)
        await self.q.receive(e);await self.q.receive(e)
        self.now=2;await self.q.receive(event(kind='private',sender='10003',text='b',mid=2))
        self.now=7;await self.q.process_one()
        self.assertEqual(len(self.models),1)
        self.assertEqual(len(self.sent),1)

    async def test_timer_closes_window_while_consumer_busy(self):
        self.q.batch_seconds=.02
        self.q.clock=asyncio.get_running_loop().time
        self.q.active=object()
        task=asyncio.create_task(self.q.batch_loop())
        try:
            await self.q.receive(event(mid=90,text='one burst while busy'))
            await asyncio.sleep(.06)
            self.assertFalse(self.q.batches)
            self.assertEqual(len(self.q.pending),1)
        finally:
            task.cancel()
            await asyncio.gather(task,return_exceptions=True)

if __name__=='__main__':unittest.main()
