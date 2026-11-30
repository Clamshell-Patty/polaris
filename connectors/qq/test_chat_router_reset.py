import asyncio
import copy
import threading
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import chat_router as r

def legacy_router(*args, **kwargs):
    kwargs.setdefault('reviewer', None)
    kwargs.setdefault('outbound_review', None)
    return r.ChatRouter(*args, **kwargs)

from test_chat_router import POLICY, event, response


class ResetTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        prompt = Path(self.temp.name) / 'prompt.md'
        prompt.write_text('be casual', encoding='utf-8')
        self.calls, self.sent = [], []
        self.router = legacy_router(POLICY, lambda body: self.calls.append(body) or response('done'), prompt)
        async def send(action):
            self.sent.append(action)
        self.q = r.RouterQueue(self.router, send, image_wait=0)

    def texts(self):
        return [a['params']['message'][-1]['data']['text'] for a in self.sent]

    # Keep the production turn/queue code in these tests; replace only inference.
    async def test_owner_reset_clears_only_target_and_bypasses_full_queue(self):
        target, other = ('group', '20001'), ('group', '20002')
        self.router.policy = copy.deepcopy(POLICY)
        self.router.policy['groups'].add('20002')
        self.router.histories[target] = [{'role': 'assistant', 'content': 'old style'}]
        self.router.histories[other] = [{'role': 'assistant', 'content': 'keep'}]
        for n in range(1, r.MAX_OUTSTANDING):
            await self.q.receive(event(mid=n))
        await self.q.receive(event(group='20002', mid=5))
        self.assertEqual(len(self.q.pending), r.MAX_OUTSTANDING)
        with patch.object(r, 'read_prompt', side_effect=AssertionError('reset read prompt')), patch.object(r, 'blocked', side_effect=AssertionError('reset screened')):
            await self.q.receive(event(sender='10002', text='/sample_reset', mid=6))
        self.assertEqual(self.texts()[-1], r.RESET_REPLY)
        self.assertNotIn(target, self.router.histories)
        self.assertIn(other, self.router.histories)
        self.assertEqual(len(self.q.pending), 1)
        self.assertEqual(self.q.pending[0].prepared[0], other)
        self.assertEqual(self.calls, [])
        await self.q.process_one()
        self.assertEqual(self.texts()[-1], 'done')

    async def test_reset_stays_behind_identity_admission_mention_and_dedup(self):
        target = ('group', '20001')
        self.router.histories[target] = ['keep']
        e = event(sender='10002', text='/sample_reset', mid=1)
        e['message'] = e['message'][1:]
        await self.q.receive(e)
        await self.q.receive(event(sender='10002', group='29999', text='/sample_reset', mid=2))
        await self.q.receive(event(kind='private', sender='10002', text='/sample_reset', mid=3))
        e = event(sender='10002', text='/sample_reset', mid=4)
        e['sender']['user_id'] = '10004'
        await self.q.receive(e)
        self.assertEqual(self.sent, [])
        self.assertEqual(self.router.histories[target], ['keep'])
        await self.q.receive(event(sender='10002', text='/sample_reset', mid=5))
        self.router.histories[target] = ['new']
        await self.q.receive(event(sender='10002', text='/sample_reset', mid=5))
        self.assertEqual(self.texts(), [r.RESET_REPLY])
        self.assertEqual(self.router.histories[target], ['new'])

    async def test_nonowner_and_reset_with_arguments_are_still_refused(self):
        target = ('group', '20001')
        self.router.histories[target] = ['keep']
        refused = (
            ('10004', '/sample_reset'), ('10004', '/sample_reset'),
            ('10004', '/sample_reset'), ('10004', '/sample_reset'),
            ('10002', '/new'), ('10002', '/reset'), ('10002', '/reset all'),
            ('10002', '/ new all'), ('10002', '/reset\npwsh'), ('10002', 'please /reset'),
        )
        for n, (sender, text) in enumerate(refused, 1):
            await self.q.receive(event(sender=sender, text=text, mid=n))
        self.assertEqual(len(self.texts()), 10)
        self.assertTrue(all(text in r.GROUP_REPLIES.banks['refusal'] for text in self.texts()[:4]))
        self.assertTrue(all(text in r.GROUP_REPLIES.banks['reject_unsupported'] for text in self.texts()[4:]))
        self.assertEqual(self.router.histories[target], ['keep'])
        self.assertEqual(self.calls, [])

    async def test_owner_aliases_are_exact_and_local(self):
        target = ('group', '20001')
        for n, text in enumerate(('/sample_reset', '/sample_reset', '/sample_reset', '/sample_reset', '/sample_reset'), 1):
            self.router.histories[target] = ['old style']
            await self.q.receive(event(sender='10002', text=text, mid=n))
            self.assertNotIn(target, self.router.histories)
        self.assertEqual(self.texts(), [r.RESET_REPLY] * 5)
        self.assertEqual(self.calls, [])

    async def test_reset_does_not_cancel_another_groups_inference(self):
        self.router.policy = copy.deepcopy(POLICY)
        self.router.policy['groups'].add('20002')
        started, finish = asyncio.Event(), asyncio.Event()
        async def answer(prepared):
            started.set()
            await finish.wait()
            return r.send_action(prepared[0], 'other group answer')
        self.router.answer = answer
        await self.q.receive(event(group='20002', mid=1))
        task = asyncio.create_task(self.q.process_one())
        await started.wait()
        await self.q.receive(event(sender='10002', text='/sample_reset', mid=2))
        finish.set()
        await task
        self.assertEqual(self.texts(), [r.RESET_REPLY, 'other group answer'])
        self.assertEqual(self.sent[-1]['params']['group_id'], '20002')

    async def test_reset_during_inference_discards_reply_and_context_even_on_error(self):
        target = ('group', '20001')
        for fail in (False, True):
            started, finish = asyncio.Event(), threading.Event()
            loop = asyncio.get_running_loop()
            def complete(body):
                loop.call_soon_threadsafe(started.set)
                if not finish.wait(5):
                    raise TimeoutError('test release missing')
                if fail:
                    raise ValueError('old completion failed')
                return response('old style')
            self.router.complete = complete
            mid = 10 if fail else 1
            await self.q.receive(event(mid=mid))
            task = asyncio.create_task(self.q.process_one())
            try:
                await asyncio.wait_for(started.wait(), 3)
                await self.q.receive(event(sender='10002', text='/sample_reset', mid=mid+1))
            finally:
                finish.set()
                await asyncio.wait_for(task, 3)
            self.assertNotIn(target, self.router.histories)
            self.assertEqual(self.router.inflight, {})
        self.assertEqual(self.texts(), [r.RESET_REPLY, r.RESET_REPLY])
        self.router.complete = lambda body: self.calls.append(body) or response('fresh')
        await self.q.receive(event(text='hello again', mid=20))
        await self.q.process_one()
        self.assertEqual([m['role'] for m in self.calls[-1]['messages']], ['system', 'user'])
        self.assertEqual(self.texts()[-1], 'fresh')

    async def test_reset_while_active_waits_for_ack_never_calls_model(self):
        # This state occurs if an older completion finishes during a busy send.
        await self.q.receive(event(mid=1))
        ack = self.q.pending[0].acknowledged
        ack.clear()
        task = asyncio.create_task(self.q.process_one())
        await asyncio.sleep(0)
        await self.q.receive(event(sender='10002', text='/sample_reset', mid=2))
        ack.set()
        await task
        self.assertEqual(self.calls, [])
        self.assertEqual(self.texts(), [r.RESET_REPLY])
