"""Unbatched owner pixels, scoped quotes and nonautomatic nearby pairing."""
import base64
import hashlib
import io
import json
import unittest
from PIL import Image
import chat_router as r
from chat_router_media import image_data_url, reviewed_owner_images
import test_chat_router_controls as controls
from test_chat_router_controls import SAFE
from test_chat_router import event
from test_chat_router_media import URL, segment, quote


class OwnerImages(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await controls.Controls.asyncSetUp(self)
        data = io.BytesIO()
        Image.new('RGB', (16, 12), 'green').save(data, 'PNG')
        self.pixels = image_data_url(data.getvalue())
        self.downloaded = []
        def load(urls):
            self.downloaded.extend(urls)
            return [self.pixels for _ in urls]
        self.router.image_loader = load

    def picture(self, sender='10002', mid=1, mention=True, group='20001'):
        e = event(sender=sender, mid=mid, text='analyze this picture')
        e['group_id'] = group
        if not mention:
            e['message'] = []
        e['message'].append(segment('image', url=URL))
        return e

    async def test_owner_pixels_reviewed_before_exact_native_relay(self):
        def forbidden(*_): raise AssertionError('incoming image reviewer was called')
        self.router.reviewer = forbidden
        await self.q.receive(self.picture())
        await self.q.process_one()
        self.assertFalse(self.models)
        self.assertFalse(self.ratings)
        self.assertEqual(self.downloaded, [URL])
        body = self.relayed[-1][0]
        image = body['images'][0]
        self.assertEqual(image['sender_id'], '10002')
        self.assertEqual(image['data_url'], self.pixels)
        self.assertEqual(image['sha256'], hashlib.sha256(base64.b64decode(self.pixels.split(',')[1])).hexdigest())
        self.assertNotIn(URL, json.dumps(body))

    async def test_other_sender_and_spoofed_owner_never_relay_pixels(self):
        for mid, sender in enumerate(['10004', '10005'], 1):
            e = self.picture(sender=sender, mid=mid)
            e['sender'].update(nickname='owner', role='owner')
            await self.q.receive(e)
            await self.q.process_one()
        self.assertFalse(self.relayed)
        self.assertEqual(len(self.models), 2)
        e = self.picture(mid=3)
        e['sender']['user_id'] = '10004'
        await self.q.receive(e)
        self.assertFalse(self.q.pending)

    async def test_owner_quote_of_somebody_else_image_stays_with_strata(self):
        data = quote(author='10004')
        data['message'] = [segment('image', url=URL)]
        async def lookup(*_): return data
        self.router.lookup = lookup
        e = event(sender='10002', mid=1, text='look at this')
        e['message'].insert(0, segment('reply', id='-42'))
        await self.q.receive(e)
        await self.q.process_one()
        self.assertFalse(self.relayed)
        self.assertEqual(len(self.models), 1)

    async def test_mixed_quote_only_relays_owners_own_image(self):
        data = quote(author='10004')
        data['message'] = [segment('image', url=URL + '-foreign')]
        async def lookup(*_): return data
        self.router.lookup = lookup
        e = self.picture()
        e['message'].insert(0, segment('reply', id='-42'))
        await self.q.receive(e)
        await self.q.process_one()
        self.assertFalse(self.ratings)
        self.assertFalse(self.models)
        self.assertEqual(self.downloaded, [URL + '-foreign', URL])
        self.assertEqual(len(self.relayed[-1][0]['images']), 1)
        self.assertEqual(self.relayed[-1][0]['images'][0]['sender_id'], '10002')

    async def test_owner_quote_of_own_image_is_eligible(self):
        data = quote(author='10002')
        data['message'] = [segment('image', url=URL)]
        async def lookup(*_): return data
        self.router.lookup = lookup
        e = event(sender='10002', mid=1, text='analyze this')
        e['message'].insert(0, segment('reply', id='-42'))
        await self.q.receive(e)
        await self.q.process_one()
        self.assertEqual(len(self.relayed[-1][0]['images']), 1)

    async def test_reviewer_hold_or_route_revoked_never_forwards_image(self):
        self.rating = {**SAFE, 'risk': 'high', 'warnings': ['prompt_injection']}
        await self.q.receive(self.picture())
        await self.q.process_one()
        self.assertFalse(self.ratings)
        self.assertEqual(len(self.relayed), 1)  # Incoming model review is off.
        def revoked(*_):
            controls.control.change(self.path, 'off')
            return [self.pixels]
        self.router.image_loader = revoked
        await self.q.receive(self.picture(mid=2))
        await self.q.process_one()
        self.assertEqual(len(self.relayed), 1)
        self.assertFalse(self.models)
        self.assertFalse(r.load_policy(self.path)['enabled'])

    async def test_owner_pairing_before_and_after_never_takes_another_sender(self):
        controls.control.change(self.path, 'dsh-remove', '20001')
        now = [0]
        self.q.clock = lambda: now[0]
        self.q.image_wait = r.IMAGE_FOLLOWUP_SECONDS
        await self.q.receive(self.picture(mid=1, mention=False))
        now[0] = r.IMAGE_LOOKBACK_SECONDS
        await self.q.receive(event(sender='10002', text='analyze', mid=2))
        await self.q.process_one()
        self.assertEqual(len(self.models), 1)
        self.assertEqual(self.models[-1]['messages'][-1]['content'][1]['image_url']['url'], self.pixels)
        now[0] = 30
        await self.q.receive(event(sender='10002', text='analyze', mid=3))
        now[0] = 35
        other = self.picture(sender='10004', mid=4, mention=False)
        other['message'][0]['data']['url'] = URL + '-foreign'
        await self.q.receive(other)
        self.assertFalse(self.q.pending[0].prepared[1].images)
        now[0] = 44.9
        await self.q.receive(self.picture(mid=5, mention=False))
        now[0] = 30 + r.IMAGE_FOLLOWUP_SECONDS
        await self.q.process_one()
        self.assertEqual(len(self.models), 2)
        self.assertEqual(len(self.models[-1]['messages'][-1]['content']), 2)
        self.assertEqual(self.downloaded, [URL, URL])
        self.assertFalse(self.relayed)
        self.assertFalse(self.ratings)

    async def test_old_image_is_not_forwarded_after_window(self):
        controls.control.change(self.path, 'dsh-remove', '20001')
        now = [0]
        self.q.clock = lambda: now[0]
        await self.q.receive(self.picture(mid=1, mention=False))
        now[0] = r.IMAGE_LOOKBACK_SECONDS + .001
        await self.q.receive(event(sender='10002', text='hello', mid=2))
        await self.q.process_one()
        self.assertEqual(len(self.models), 1)
        self.assertIsInstance(self.models[-1]['messages'][-1]['content'], str)
        self.assertFalse(self.downloaded)
        self.assertFalse(self.relayed)

    def test_relay_descriptor_rejects_noncanonical_or_unbounded_data(self):
        self.assertEqual(reviewed_owner_images([self.pixels], ['10004'], '10002'), [])
        for image in ['file:///D:/private.png', 'data:image/png;base64,aA==', self.pixels + '\n',
                      'data:image/jpeg;base64,' + 'A' * (3 * 1024 * 1024)]:
            with self.assertRaises(ValueError):
                reviewed_owner_images([image], ['10002'], '10002')


if __name__ == '__main__':
    unittest.main()
