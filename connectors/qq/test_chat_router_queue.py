import asyncio
import json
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


class QueueTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.prompt = Path(self.temp.name)/'prompt.md'
        self.prompt.write_text('be casual', encoding='utf-8')
        self.calls, self.sent = [], []
        def complete(body):
            self.calls.append(body)
            return response('done')
        self.router = legacy_router(POLICY, complete, self.prompt)
        async def send(action): self.sent.append(action)
        self.q = r.RouterQueue(self.router, send, image_wait=0)

    def texts(self):
        return [a['params']['message'][-1]['data']['text'] for a in self.sent]

    async def test_idle_reply_has_only_content(self):
        await self.q.receive(event())
        self.assertEqual(self.sent, [])
        await self.q.process_one()
        self.assertEqual(self.texts(), ['done'])

    async def test_five_global_positions_then_explicit_full(self):
        for n in range(1, r.MAX_OUTSTANDING + 2): await self.q.receive(event(mid=n))
        self.assertEqual(len(self.q.pending), r.MAX_OUTSTANDING)
        self.assertEqual(self.calls, [])
        self.assertEqual(len(self.texts()), r.MAX_OUTSTANDING)
        self.assertTrue(all(text in r.GROUP_REPLIES.banks['busy'] for text in self.texts()))
        self.assertEqual(self.q.full, 1)

    async def test_inflight_counts_towards_five_and_ack_is_immediate(self):
        started, finish = asyncio.Event(), asyncio.Event()
        async def answer(prepared):
            started.set(); await finish.wait()
            return r.send_action(prepared[0], 'done')
        self.router.answer = answer
        await self.q.receive(event(mid=1))
        task = asyncio.create_task(self.q.process_one())
        await started.wait()
        for n in range(2, r.MAX_OUTSTANDING + 2): await self.q.receive(event(mid=n))
        self.assertEqual(len(self.q.pending), r.MAX_OUTSTANDING - 1)
        self.assertEqual(len(self.sent), r.MAX_OUTSTANDING)
        self.assertEqual(self.q.full, 1)
        finish.set(); await task
        self.assertEqual('done', self.texts()[-1])

    async def test_private_bypass_and_duplicate_no_ack(self):
        await self.q.receive(event(kind='private', sender='10002'))
        self.assertEqual(self.sent, [])
        await self.q.receive(event(mid=2)); await self.q.receive(event(mid=2))
        self.assertEqual(len(self.sent), 0)

    async def test_screened_messages_bypass_full_queue_and_model(self):
        for n in range(r.MAX_OUTSTANDING): await self.q.receive(event(mid=n+1))
        await self.q.receive(event(mid=7, text='/pwsh'))
        self.assertIn(self.texts()[-1], r.GROUP_REPLIES.banks['reject_unsupported'])
        self.assertEqual(len(self.q.pending), r.MAX_OUTSTANDING)
        self.assertEqual(self.calls, [])

    async def test_fifo_ticket_response_and_context(self):
        for n in range(1, r.MAX_OUTSTANDING + 1): await self.q.receive(event(mid=n, text=f'message {n}'))
        for n in range(1, r.MAX_OUTSTANDING + 1):
            self.assertTrue(await self.q.process_one())
            self.assertEqual('done', self.texts()[-1])
        self.assertEqual([x['messages'][-1]['content'] for x in self.calls], [f'message {n}' for n in range(1, r.MAX_OUTSTANDING + 1)])
        for previous, current in zip(self.calls, self.calls[1:]):
            self.assertIn(previous['messages'][-1], current['messages'][1:-1])
        self.assertFalse(await self.q.process_one())

    async def test_expired_queue_never_calls_model(self):
        self.q.clock=lambda:0
        await self.q.receive(event())
        self.q.clock=lambda:r.MAX_QUEUE_AGE+1
        await self.q.process_one()
        self.assertEqual(self.calls, [])
        self.assertIn(self.texts()[-1], r.GROUP_REPLIES.banks['timeout'])

    async def test_pending_expires_during_active_private_wait_and_frees_capacity(self):
        started, finish = asyncio.Event(), asyncio.Event()
        async def answer(prepared):
            started.set(); await finish.wait()
            return r.send_action(prepared[0], 'done')
        self.router.answer = answer
        self.q.clock=lambda:0
        await self.q.receive(event(mid=1))
        processing=asyncio.create_task(self.q.process_one())
        await started.wait()
        for n in range(2, r.MAX_OUTSTANDING + 1): await self.q.receive(event(mid=n))
        self.q.clock=lambda:r.MAX_QUEUE_AGE+1
        await self.q.expire_pending()
        self.assertEqual(len(self.q.pending),0)
        self.assertEqual(self.q.expired, r.MAX_OUTSTANDING - 1)
        self.assertIsNotNone(self.q.active)
        await self.q.receive(event(mid=7))
        self.assertEqual(len(self.q.pending),1)
        self.assertIn(self.texts()[-1], r.GROUP_REPLIES.banks['busy'])
        finish.set(); await processing

    async def test_ack_delivered_before_model_even_when_previous_finishes(self):
        ack_entered, finish_ack = asyncio.Event(), asyncio.Event()
        async def send(action):
            if action['params']['message'][-1]['data']['text'] in r.GROUP_REPLIES.banks['busy']:
                ack_entered.set(); await finish_ack.wait()
            self.sent.append(action)
        self.q.send = send
        await self.q.receive(event(mid=1))
        receiving = asyncio.create_task(self.q.receive(event(mid=2)))
        await ack_entered.wait()
        await self.q.process_one()
        self.sent.clear(); self.calls.clear()
        processing = asyncio.create_task(self.q.process_one())
        await asyncio.sleep(0)
        self.assertEqual(self.calls, [])
        finish_ack.set(); await receiving; await processing
        self.assertEqual(len(self.texts()), 2)
        self.assertIn(self.texts()[0], r.GROUP_REPLIES.banks['busy'])
        self.assertEqual(self.texts()[1], 'done')


class Transport(unittest.TestCase):
    def test_background_header_and_missing_capability_fails_closed(self):
        requests = []
        class Reply:
            def __init__(self, body): self.body = body
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self, size):
                import json
                return json.dumps(self.body).encode()
        class Opener:
            def open(self, req, timeout):
                requests.append(req)
                if req.full_url.endswith('/count_tokens'):
                    return Reply({'input_tokens': 40})
                return Reply(health if req.data is None else response())
        health={'service':'strata','status':'ok','loaded':True,'model':'alternate-local-fixture','max_context':262144}
        with patch.object(r.urllib.request, 'build_opener', return_value=Opener()):
            with self.assertRaisesRegex(ValueError,'PRIVATE_PRIORITY_NOT_AVAILABLE'):
                r.strata_completion(r.payload('prompt', [], 'hello'))
            self.assertEqual(len(requests), 1)
            health['background_priority']=r.BACKGROUND_PROTOCOL
            health['model']=''
            with self.assertRaisesRegex(ValueError,'MODEL_NOT_READY'):
                r.strata_completion(r.payload('prompt', [], 'hello'))
            health['model']='alternate-local-fixture'
            r.strata_completion(r.payload('prompt', [], 'hello'))
        self.assertEqual([json.loads(req.data)['model'] for req in requests if req.data],
                         ['alternate-local-fixture', 'alternate-local-fixture'])
        self.assertEqual(requests[-1].get_header('X-strata-background'), r.BACKGROUND_PROTOCOL)


if __name__ == '__main__': unittest.main()
