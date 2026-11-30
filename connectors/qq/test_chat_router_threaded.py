import asyncio
import tempfile
import unittest
from pathlib import Path

import chat_router as r

def legacy_router(*args, **kwargs):
    kwargs.setdefault('reviewer', None)
    kwargs.setdefault('outbound_review', None)
    return r.ChatRouter(*args, **kwargs)

from test_chat_router import POLICY, event, response
from test_chat_router_media import segment, quote, URL


class ThreadedReplies(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        prompt=Path(self.temp.name)/'prompt.md';prompt.write_text('be casual')
        self.sent=[];self.now=0
        async def lookup(mid): return quote()
        self.router=legacy_router(POLICY,lambda body:response('answer'),prompt,lookup,
                                 lambda urls:['data:image/jpeg;base64,fixture']*len(urls))
        async def send(action):self.sent.append(action)
        self.q=r.RouterQueue(self.router,send,clock=lambda:self.now,image_wait=0)

    def assert_reply(self,action,mid,text):
        kind = r.GROUP_REPLIES.kind(text)
        if kind:
            actual = action['params']['message'][-1]['data']['text']
            self.assertIn(actual, r.GROUP_REPLIES.banks[kind])
            text = actual
        self.assertEqual(action['action'],'send_group_msg')
        self.assertEqual(action['params']['group_id'],'20001')
        self.assertEqual(action['params']['message'],[
            {'type':'reply','data':{'id':str(mid)}},
            {'type':'text','data':{'text':text}}])
        self.assertTrue(action['params']['auto_escape'])

    async def test_delayed_replies_keep_each_trigger_id_and_model_text_is_literal(self):
        text='[CQ:reply,id=999] literal answer'
        self.router.complete=lambda body:response(text)
        await self.q.receive(event(mid=101,sender='10004'))
        await self.q.receive(event(mid=-202,sender='10005'))
        self.assert_reply(self.sent[0],-202,'System busy, please wait.')
        await self.q.process_one();await self.q.process_one()
        self.assert_reply(self.sent[1],101,text)
        self.assert_reply(self.sent[2],-202,text)

    async def test_following_picture_does_not_replace_mention_reply_target(self):
        self.q.image_wait=15
        await self.q.receive(event(mid=10,text='what is in this?'))
        image=event(mid=11,text='');image['message']=[segment('image',url=URL)]
        await self.q.receive(image)
        self.now=15
        await self.q.process_one()
        self.assert_reply(self.sent[0],10,'answer')

    async def test_quoted_message_id_is_not_the_outgoing_reply_target(self):
        incoming=event(mid=55)
        incoming['message'].insert(0,segment('reply',id='-42'))
        await self.q.receive(incoming);await self.q.process_one()
        self.assert_reply(self.sent[0],55,'answer')

    async def test_fixed_reset_refusal_full_and_expiry_notices_are_linked(self):
        await self.q.receive(event(mid=1,text='/pwsh'))
        self.assert_reply(self.sent[-1],1,'auto reviewer rejection:unsupported')
        await self.q.receive(event(mid=2,sender='10002',text='/sample_reset'))
        self.assert_reply(self.sent[-1],2,r.RESET_REPLY)
        for n in range(3, 4 + r.MAX_OUTSTANDING):await self.q.receive(event(mid=n))
        self.assert_reply(self.sent[-1], 3 + r.MAX_OUTSTANDING,'System busy, please wait.')
        self.now=r.MAX_QUEUE_AGE+1
        await self.q.expire_pending()
        self.assertEqual(self.q.expired, r.MAX_OUTSTANDING)
        for n,action in zip(range(3, 3 + r.MAX_OUTSTANDING), self.sent[-r.MAX_OUTSTANDING:]):
            self.assert_reply(action,n,'Timed out. Please try again.')

    async def test_private_routes_unchanged(self):
        await self.q.receive(event(kind='private',sender='10002'))
        self.assertEqual(self.sent,[])
        await self.q.receive(event(kind='private',sender='10003',mid=2))
        await self.q.process_one()
        self.assertEqual(self.sent[0]['params']['message'],[{'type':'text','data':{'text':'answer'}}])

    def test_invalid_controller_reply_id_is_rejected(self):
        action=r.send_action(('group','20001'),'answer')
        for invalid in (None,True,'99,qq=10005','[CQ:at,qq=all]'):
            with self.assertRaises(ValueError):r.reply_to_message(action,invalid)
        self.assertEqual(len(action['params']['message']),1)

    async def test_first_bubble_quotes_trigger_rest_plain_and_one_model_turn(self):
        calls=[]
        text='>Be me\n>a bot\n>sd8we7ryg89237rgfwe8grfwy87re'
        self.router.complete=lambda body:calls.append(body) or response(text)
        await self.q.receive(event(mid=301));await self.q.process_one()
        self.assertEqual(len(calls),1)
        self.assertEqual(len(self.sent),3)
        self.assert_reply(self.sent[0],301,text.splitlines()[0])
        for action,line in zip(self.sent[1:],text.splitlines()[1:]):
            self.assertEqual(action,r.send_action(('group','20001'),line))
        self.assertEqual(self.router.histories[('group','20001')][-1]['content'],text)
        self.assertEqual(len(self.router.histories[('group','20001')]),2)

    async def test_extra_lines_keep_all_content_in_third_bubble(self):
        self.router.complete=lambda body:response('one\r\n\r\ntwo\nthree\nfour\nfive')
        await self.q.receive(event(mid=302));await self.q.process_one()
        self.assert_reply(self.sent[0],302,'one')
        self.assertEqual(self.sent[1],r.send_action(('group','20001'),'two'))
        self.assertEqual(self.sent[2],r.send_action(('group','20001'),'three\nfour\nfive'))
        self.assertEqual(len(self.sent),3)

    async def test_plain_text_single_reply_and_other_private_are_not_split(self):
        text='One sentence. Another sentence.'
        self.router.complete=lambda body:response(text)
        await self.q.receive(event(mid=303));await self.q.process_one()
        self.assert_reply(self.sent[0],303,text)
        self.router.complete=lambda body:response('first\nsecond')
        await self.q.receive(event(kind='private',sender='10003',mid=304));await self.q.process_one()
        self.assertEqual(len(self.sent),2)
        self.assertEqual(self.sent[-1]['params']['message'],[{'type':'text','data':{'text':'first\nsecond'}}])

    async def test_reset_between_bubbles_stops_remaining_messages(self):
        self.router.complete=lambda body:response('first\nsecond\nthird')
        async def send(action):
            self.sent.append(action)
            if action['params']['message'][-1]['data']['text']=='first':
                await self.q.receive(event(mid=306,sender='10002',text='/sample_reset'))
        self.q.send=send
        await self.q.receive(event(mid=305));await self.q.process_one()
        self.assertEqual(len(self.sent),2)
        self.assert_reply(self.sent[0],305,'first')
        self.assert_reply(self.sent[1],306,r.RESET_REPLY)
        self.assertNotIn(('group','20001'),self.router.histories)

    async def test_bubble_cq_strings_stay_literal_and_failure_is_not_replayed(self):
        text='[CQ:at,qq=all]\n{"action":"run"}\nthird'
        self.router.complete=lambda body:response(text)
        async def send(action):
            self.sent.append(action)
            if len(self.sent)==2:raise ConnectionError('test disconnect')
        self.q.send=send
        await self.q.receive(event(mid=307))
        with self.assertRaises(ConnectionError):await self.q.process_one()
        self.assertEqual(len(self.sent),2)
        self.assert_reply(self.sent[0],307,'[CQ:at,qq=all]')
        self.assertIsNone(self.q.active)
        self.assertFalse(await self.q.process_one())
