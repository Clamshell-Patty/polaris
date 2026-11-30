import asyncio
import copy
import json
from pathlib import Path
import tempfile
import unittest

import chat_router as r

def legacy_router(*args, **kwargs):
    kwargs.setdefault('reviewer', None)
    kwargs.setdefault('outbound_review', None)
    return r.ChatRouter(*args, **kwargs)

from test_chat_router import POLICY, event, response
from test_chat_router_media import URL, segment, quote


class Pairing(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        prompt = Path(self.temp.name) / 'prompt.md'; prompt.write_text('be casual')
        self.now = 0
        self.calls, self.sent, self.downloads = [], [], []
        policy = copy.deepcopy(POLICY); policy['groups'].add('20002')
        async def lookup(mid):
            data = quote(author='10006')
            data['message'] = [segment('image', url=URL + '-quoted')]
            return data
        def images(urls):
            self.downloads.extend(urls)
            return ['data:image/jpeg;base64,fixture' for _ in urls]
        self.router = legacy_router(policy, lambda body: self.calls.append(body) or response('answer'), prompt, lookup, images)
        async def send(action): self.sent.append(action)
        self.q = r.RouterQueue(self.router, send, clock=lambda: self.now)

    def photo(self, mid=1, sender='10004', group='20001', url=URL, caption=''):
        e = event(mid=mid, sender=sender, group=group, text=caption)
        e['message'] = [segment('text', text=caption), segment('image', url=url)]
        return e

    def texts(self): return [x['params']['message'][-1]['data']['text'] for x in self.sent]

    async def test_picture_before_mention_is_used_once_without_ambient_fetch(self):
        await self.q.receive(self.photo(caption='my picture'))
        self.assertEqual(self.calls, []); self.assertEqual(self.downloads, [])
        self.assertEqual(len(self.q.pending), 0); self.assertEqual(self.sent, [])
        self.now = 14
        await self.q.receive(event(mid=2, text='what is this?'))
        self.assertTrue(await self.q.process_one())
        self.assertEqual(self.downloads, [URL])
        self.assertIn('my picture', self.calls[-1]['messages'][-1]['content'][0]['text'])
        await self.q.receive(event(mid=3, text='hello'))
        self.assertFalse(await self.q.process_one())
        self.now = 29
        await self.q.process_one()
        self.assertIsInstance(self.calls[-1]['messages'][-1]['content'], str)
        self.assertEqual(self.downloads, [URL])

    async def test_mention_then_photo_including_bare_mention(self):
        await self.q.receive(event(text='', mid=1))
        self.assertFalse(await self.q.process_one())
        self.now = 14
        await self.q.receive(self.photo(mid=2))
        self.assertFalse(await self.q.process_one())
        self.now = 15
        self.assertTrue(await self.q.process_one())
        self.assertEqual(self.texts(), ['answer'])
        self.assertEqual(self.downloads, [URL])

    async def test_expired_before_and_after_do_not_pair(self):
        await self.q.receive(self.photo())
        self.now = 16
        await self.q.receive(event(mid=2))
        self.now = 32
        await self.q.receive(self.photo(mid=3, url=URL+'-late'))
        await self.q.process_one()
        self.assertEqual(self.downloads, [])
        self.assertIsInstance(self.calls[-1]['messages'][-1]['content'], str)

    async def test_each_preceding_picture_keeps_its_own_fifteen_second_expiry(self):
        await self.q.receive(self.photo(mid=1))
        self.now = 14
        await self.q.receive(self.photo(mid=2, url=URL+'-fresh'))
        self.now = 16
        await self.q.receive(event(mid=3)); await self.q.process_one()
        self.assertEqual(self.downloads, [URL+'-fresh'])

    async def test_sender_and_group_are_both_required(self):
        await self.q.receive(self.photo(sender='10005', mid=1))
        await self.q.receive(self.photo(group='20002', mid=2))
        await self.q.receive(event(mid=3))
        await self.q.receive(self.photo(sender='10005', mid=4))
        await self.q.receive(self.photo(group='20002', mid=5))
        self.now = 15
        await self.q.process_one()
        self.assertEqual(self.downloads, [])

    async def test_same_sender_nonpicture_breaks_adjacency_other_senders_do_not(self):
        await self.q.receive(self.photo())
        other = event(mid=2, sender='10005'); other['message'] = other['message'][1:]
        await self.q.receive(other)
        await self.q.receive(event(mid=3))
        await self.q.process_one()
        self.assertEqual(self.downloads, [URL])
        await self.q.receive(self.photo(mid=4))
        own = event(mid=5); own['message'] = own['message'][1:]
        await self.q.receive(own)
        await self.q.receive(event(mid=6))
        await self.q.receive(own | {'message_id':7})
        await self.q.receive(self.photo(mid=8))
        await self.q.process_one()
        self.assertEqual(self.downloads, [URL])

    async def test_two_consecutive_photos_pair_before_or_after(self):
        await self.q.receive(self.photo(mid=1))
        await self.q.receive(self.photo(mid=2, url=URL+'-2'))
        await self.q.receive(event(mid=3)); await self.q.process_one()
        self.assertEqual(self.downloads, [URL, URL+'-2'])
        await self.q.receive(event(mid=4))
        await self.q.receive(self.photo(mid=5))
        await self.q.receive(self.photo(mid=6, url=URL+'-2'))
        self.assertFalse(await self.q.process_one())  # Below the six-picture limit, wait for grace.
        self.now = r.IMAGE_FOLLOWUP_SECONDS
        self.assertTrue(await self.q.process_one())
        self.assertEqual(self.downloads, [URL, URL+'-2']*2)
        await self.q.receive(event(mid=7))
        full = self.photo(mid=8)
        full['message'] += [segment('image',url=URL)] * (r.MAX_IMAGES - 1)
        await self.q.receive(full)
        self.assertTrue(await self.q.process_one())  # Full capacity ends grace immediately.
        self.assertEqual(self.downloads, [URL, URL+'-2']*2 + [URL]*r.MAX_IMAGES)

    async def test_explicit_reply_to_picture_wins_and_needs_no_caption(self):
        await self.q.receive(self.photo())
        e = event(mid=2, text='')
        e['message'].insert(0, segment('reply', id='-42'))
        await self.q.receive(e)
        self.assertTrue(await self.q.process_one())
        self.assertEqual(self.downloads, [URL+'-quoted'])
        self.assertEqual(self.texts(), ['answer'])

    async def test_full_cap_includes_grace_period_and_ready_work_can_pass_waiter(self):
        for n in range(r.MAX_OUTSTANDING - 1):
            await self.q.receive(event(mid=n+1, sender=str(10004+n)))
        ready = self.photo(mid=r.MAX_OUTSTANDING, sender='10009')
        ready['message'].insert(0, segment('at', qq=POLICY['bot_id']))
        await self.q.receive(ready)
        self.assertEqual(len(self.q.pending), r.MAX_OUTSTANDING)
        self.assertTrue(all(item.ready_at > self.now for item in list(self.q.pending)[:-1]))
        self.assertEqual(self.calls, [])
        await self.q.receive(event(mid=r.MAX_OUTSTANDING + 1, sender='10010'))
        self.assertEqual(self.q.full, 1); self.assertIn(self.texts()[-1], r.GROUP_REPLIES.banks['busy'])
        self.assertTrue(await self.q.process_one())
        self.assertEqual(len(self.q.pending), r.MAX_OUTSTANDING - 1)
        self.assertEqual(self.downloads, [URL])
        self.assertEqual(len(self.calls), 1)

    async def test_reset_clears_pending_pairs_and_recent_group_images(self):
        await self.q.receive(self.photo(sender='10005', mid=1))
        await self.q.receive(event(mid=2))
        await self.q.receive(event(mid=3, sender='10002', text='/sample_reset'))
        self.assertEqual(len(self.q.pending), 0); self.assertEqual(self.q.recent_images, {})
        self.assertEqual(self.texts(), [r.RESET_REPLY])
        self.now = 15
        self.assertFalse(await self.q.process_one())
        self.assertEqual(self.downloads, [])

    async def test_duplicates_spoofs_and_private_bypass_cannot_seed_cache(self):
        await self.q.receive(self.photo())
        await self.q.receive(event(mid=2)); await self.q.process_one()
        await self.q.receive(self.photo())
        e=self.photo(mid=3);e['sender']['user_id']='10009'
        await self.q.receive(e)
        private=self.photo(mid=4,sender='10002');private.update(message_type='private',sub_type='friend')
        await self.q.receive(private)
        await self.q.receive(self.photo(mid=5,group='29999'))
        self.assertEqual(self.q.recent_images, {})
        self.assertEqual(self.downloads, [URL])

    async def test_image_caption_screened_and_overflow_rejected(self):
        await self.q.receive(self.photo(caption='/pwsh'))
        await self.q.receive(event(mid=2)); await self.q.process_one()
        self.assertEqual(len(self.texts()), 1); self.assertIn(self.texts()[0], r.GROUP_REPLIES.banks['reject_unsupported']); self.assertEqual(self.downloads, [])
        await self.q.receive(event(mid=3))
        e = self.photo(mid=4); e['message'] += [segment('image', url=URL)] * r.MAX_IMAGES
        await self.q.receive(e); await self.q.process_one()
        self.assertIn(self.texts()[-1], r.GROUP_REPLIES.banks['media']); self.assertEqual(self.calls, [])

    async def test_recent_metadata_is_bounded_and_expires(self):
        for n in range(r.MAX_NEARBY_SENDERS + 5):
            await self.q.receive(self.photo(mid=n+1, sender=str(20000+n)))
        self.assertEqual(len(self.q.recent_images), r.MAX_NEARBY_SENDERS)
        self.now = 16
        await self.q.expire_pending()
        self.assertEqual(self.q.recent_images, {})

    async def test_consumer_wakes_when_grace_expires_without_new_messages(self):
        self.q = r.RouterQueue(self.router, self.q.send, image_wait=0.02)
        task = asyncio.create_task(self.q.consume())
        try:
            await self.q.receive(event())
            async with asyncio.timeout(2):
                while not self.sent:
                    await asyncio.sleep(0.01)
            self.assertEqual(self.texts(), ['answer'])
        finally:
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
