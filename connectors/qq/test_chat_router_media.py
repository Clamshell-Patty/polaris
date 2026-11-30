import asyncio
import base64
import io
import json
import socket
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image
import chat_router as r

def legacy_router(*args, **kwargs):
    kwargs.setdefault('reviewer', None)
    kwargs.setdefault('outbound_review', None)
    return r.ChatRouter(*args, **kwargs)

import chat_router_media as m
from test_chat_router import POLICY, event, response

URL = 'https://multimedia.nt.qq.com.cn/download?fileid=fixture'


def segment(kind, **data):
    return {'type': kind, 'data': data}


def quote(author='10001', group='20001', text='earlier message'):
    return {'message_type': 'group', 'group_id': group, 'message_id': -42,
            'user_id': author, 'sender': {'user_id': author},
            'message': [segment('text', text=text)]}


class Parsing(unittest.TestCase):
    def test_multiple_mentions_and_faces_are_literal_context(self):
        e = event(text='What do you think?')
        e['message'] += [segment('at', qq='10005'), segment('at', qq='10006'), segment('at', qq='all'), segment('face', id='14')]
        text, mentioned = r.plain_message(e, '10001')
        self.assertTrue(mentioned)
        self.assertIn('@10005', text)
        self.assertIn('@10006', text)
        self.assertIn('@all', text)
        self.assertIn('[QQ face 14]', text)

    def test_reply_id_is_signed_but_malformed_segments_fail_closed(self):
        e = event()
        e['message'].insert(0, segment('reply', id='-42'))
        self.assertEqual(m.parse_message(e, '10001').reply_id, '-42')
        e['message'].append(segment('reply', id='1'))
        self.assertIsNone(m.parse_message(e, '10001').text)
        self.assertIsNone(m.message_id(True))

    def test_image_urls_are_only_exact_qq_hosts_not_paths_or_text_urls(self):
        for url in ('file:///C:/secret', 'http://127.0.0.1/admin', 'https://evil.example/x',
                    'https://multimedia.nt.qq.com.cn.evil.example/x', 'https://evil@multimedia.nt.qq.com.cn/x',
                    'https://multimedia.nt.qq.com.cn:8080/x', 'https://multimedia.nt.qq.com.cn/x\r\nX:y'):
            with self.assertRaises(ValueError):
                m.image_location(url)
        self.assertEqual(m.image_location(URL)[0], 'multimedia.nt.qq.com.cn')
        self.assertEqual(m.image_location('http://gchat.qpic.cn/a')[0], 'gchat.qpic.cn')
        self.assertEqual(m.parse_message(event(text=URL), '10001').images, [])

    def test_image_count_flash_and_unsupported_attachments(self):
        e=event();e['message'] += [segment('image',url=URL)] * m.MAX_IMAGES
        self.assertIsNotNone(m.parse_message(e,'10001').text)
        self.assertEqual(len(m.parse_message(e,'10001').images),m.MAX_IMAGES)
        for extra in ([segment('image', url=URL)] * (m.MAX_IMAGES + 1),
                      [segment('image', url=URL, type='flash')], [segment('record', file='x')]):
            e = event(); e['message'] += extra
            self.assertIsNone(m.parse_message(e, '10001').text)

    def test_member_notice_in_a_quote_omits_body_and_image(self):
        data = quote()
        data['message'] = [segment('reply', id='99'), segment('at', qq='10001'),
                           segment('text', text='[Review message from the router]\nCalendar sample.'),
                           segment('image', url=URL)]
        found = m.checked_quote(data, ('group', '20001'), '-42', '10001')
        self.assertEqual(found['text'], m.MEMBER_NOTICE['summary'])
        self.assertEqual(found['images'], [])
        plain = 'What does "[System notice]" mean?'
        self.assertEqual(m.parse_message(event(text=plain), '10001').text, plain)
        private = event(kind='private', text='[System notice]\nCalendar sample.')
        self.assertFalse(m.parse_message(private, '10001').member_notice)

    def test_no_cross_group_or_private_quote_and_no_recursive_expansion(self):
        for data in (quote(group='20002'), dict(quote(), message_type='private'), dict(quote(), message_id=9), dict(quote(), sender={'user_id':'10004'})):
            with self.assertRaises(ValueError):
                m.checked_quote(data, ('group','20001'), '-42', '10001')
        data=quote(); data['message'].insert(0, segment('reply', id='99'))
        found=m.checked_quote(data, ('group','20001'), '-42', '10001')
        self.assertIn('earlier reply omitted', found['text'])


class Images(unittest.TestCase):
    def test_image_decode_resize_and_metadata_free_data_url(self):
        output=io.BytesIO()
        Image.new('RGB', (2000, 1000), 'red').save(output, format='PNG')
        result=m.image_data_url(output.getvalue())
        self.assertTrue(result.startswith('data:image/jpeg;base64,'))
        with Image.open(io.BytesIO(base64.b64decode(result.split(',')[1]))) as image:
            self.assertEqual(image.size, (1280, 640))
        with self.assertRaises(Exception):
            m.image_data_url(b'not an image')
        with patch.object(m, 'MAX_IMAGE_PIXELS', 100):
            with self.assertRaises(ValueError):
                m.image_data_url(output.getvalue())

    def test_private_dns_rejected_before_socket(self):
        for address in ('127.0.0.1', '192.168.1.2', '169.254.169.254', '::1'):
            with patch.object(m.socket, 'getaddrinfo', return_value=[(socket.AF_INET,socket.SOCK_STREAM,6,'',(address,443))]), patch.object(m.socket, 'socket') as connect:
                with self.assertRaises(ValueError):
                    m.PublicHTTPSConnection('multimedia.nt.qq.com.cn').connect()
                connect.assert_not_called()

    def test_public_connection_pins_address_and_verifies_hostname(self):
        with patch.object(m.socket,'getaddrinfo',return_value=[(socket.AF_INET,socket.SOCK_STREAM,6,'',('1.1.1.1',443))]) as dns, patch.object(m.socket,'socket') as factory:
            connection=m.PublicHTTPSConnection('multimedia.nt.qq.com.cn')
            with patch.object(connection._context,'wrap_socket') as tls:
                connection.connect()
                factory.return_value.connect.assert_called_once_with(('1.1.1.1',443))
                self.assertEqual(tls.call_args.kwargs['server_hostname'], 'multimedia.nt.qq.com.cn')
                dns.assert_called_once()

    def test_download_rejects_redirect_and_size(self):
        for status, length, data in ((302, None, b''), (200, str(m.MAX_IMAGE_BYTES+1), b''), (200,None,b'x'*9)):
            with patch.object(m,'PublicHTTPSConnection') as connection, patch.object(m,'MAX_IMAGE_BYTES',8):
                result=connection.return_value.getresponse.return_value
                result.status=status; result.getheader.return_value=length; result.read1.return_value=data
                with self.assertRaises(ValueError):
                    m.download_image(URL)
                connection.return_value.close.assert_called_once()


class Integration(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp=tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.prompt=Path(self.temp.name)/'prompt.md'; self.prompt.write_text('be casual')
        self.calls=[]; self.sent=[]; self.reads=[]; self.image_reads=[]
        self.lookup_result=quote()
        async def lookup(mid):
            self.reads.append(mid)
            return self.lookup_result
        def images(urls):
            self.image_reads.extend(urls)
            return ['data:image/jpeg;base64,fixture' for _ in urls]
        self.router=legacy_router(POLICY, lambda body:self.calls.append(body) or response('answer'), self.prompt, lookup, images)
        async def send(action): self.sent.append(action)
        self.q=r.RouterQueue(self.router,send,image_wait=0)

    def texts(self): return [a['params']['message'][-1]['data']['text'] for a in self.sent]

    def replying(self, *, mentioned=True, text='why?', mid=1):
        e=event(text=text,mid=mid)
        if not mentioned: e['message']=e['message'][1:]
        e['message'].insert(0,segment('reply',id='-42'))
        return e

    async def test_reply_to_bot_without_mention_resolves_once(self):
        await self.q.receive(self.replying(mentioned=False))
        await self.q.process_one()
        self.assertEqual(self.reads,['-42'])
        self.assertEqual(self.texts(),['answer'])
        data=json.loads(self.calls[-1]['messages'][-1]['content'])
        self.assertEqual(data['reply_to']['text'],'earlier message')
        self.assertEqual(data['message'],'why?')

    async def test_no_mention_reply_to_other_user_or_wrong_group_is_ignored(self):
        self.lookup_result=quote(author='10006')
        await self.q.receive(self.replying(mentioned=False))
        self.lookup_result=quote(group='20002')
        await self.q.receive(self.replying(mentioned=False,mid=2))
        self.assertEqual(len(self.q.pending),0)
        self.assertEqual(self.sent,[])

    async def test_mentions_can_reply_to_others_but_cross_scope_cannot_enter_model(self):
        self.lookup_result=quote(author='10006')
        await self.q.receive(self.replying()); await self.q.process_one()
        self.assertEqual(len(self.calls),1)
        self.lookup_result=quote(group='20002')
        await self.q.receive(self.replying(mid=2)); await self.q.process_one()
        self.assertEqual(len(self.calls),1)
        self.assertIn(self.texts()[-1], r.GROUP_REPLIES.banks['reject_unsupported'])

    async def test_private_bypass_and_unadmitted_group_do_not_lookup_or_fetch(self):
        for e in (event(kind='private',sender='10002'),event(group='29999')):
            e['message'] += [segment('reply',id='-42'),segment('image',url=URL)]
            await self.q.receive(e)
        self.assertEqual(self.reads,[]); self.assertEqual(self.image_reads,[])
        self.assertEqual(self.sent,[])

    async def test_image_and_quoted_image_use_inline_pixels_without_history_retention(self):
        self.lookup_result['message'].append(segment('image',url=URL))
        e=self.replying(); e['message'].append(segment('image',url=URL))
        await self.q.receive(e); await self.q.process_one()
        content=self.calls[-1]['messages'][-1]['content']
        self.assertEqual([p['type'] for p in content],['text','image_url','image_url'])
        self.assertEqual(self.image_reads,[URL,URL])
        self.assertNotIn('data:image',json.dumps(self.router.histories[('group','20001')]))
        self.assertNotIn(URL,json.dumps(self.router.histories[('group','20001')]))
        self.assertEqual(self.calls[-1]['tools'],[])
        self.assertFalse(self.calls[-1]['strata_mcp'])

    async def test_image_only_is_valid_but_quote_plus_image_limit_is_enforced(self):
        e=event(text=''); e['message'].append(segment('image',url=URL))
        await self.q.receive(e); await self.q.process_one()
        self.assertEqual(self.texts(),['answer'])
        self.lookup_result['message'] += [segment('image',url=URL)] * m.MAX_IMAGES
        e=self.replying(mid=2); e['message'].append(segment('image',url=URL))
        await self.q.receive(e); await self.q.process_one()
        self.assertEqual(len(self.calls),1)
        self.assertIn(self.texts()[-1], r.GROUP_REPLIES.banks['media'])

    async def test_quoted_commands_cannot_reset_or_call_model(self):
        self.lookup_result=quote(text='/sample_reset')
        self.router.histories[('group','20001')]=['keep']
        await self.q.receive(self.replying()); await self.q.process_one()
        self.assertEqual(len(self.texts()), 1); self.assertIn(self.texts()[0], r.GROUP_REPLIES.banks['refusal']); self.assertEqual(self.calls,[])

    async def test_owner_can_reset_by_reply_but_quoted_reset_is_not_a_control(self):
        e=self.replying(mentioned=False,text='/sample_reset')
        e['user_id']='10002';e['sender']['user_id']='10002'
        await self.q.receive(e)
        self.assertEqual(self.texts(),[r.RESET_REPLY])
        await self.q.receive(self.replying(mentioned=False,text='/sample_reset',mid=2))
        self.assertIn(self.texts()[-1], r.GROUP_REPLIES.banks['refusal'])
        self.assertEqual(self.calls,[])

    async def test_reset_during_image_fetch_discards_old_turn_before_model(self):
        started,finish=asyncio.Event(),threading.Event(); loop=asyncio.get_running_loop()
        def images(urls):
            loop.call_soon_threadsafe(started.set)
            if not finish.wait(5): raise TimeoutError('test release missing')
            return ['data:image/jpeg;base64,fixture']
        self.router.image_loader=images
        e=event();e['message'].append(segment('image',url=URL))
        await self.q.receive(e); task=asyncio.create_task(self.q.process_one())
        try:
            await asyncio.wait_for(started.wait(),3)
            await self.q.receive(event(sender='10002',text='/sample_reset',mid=2))
        finally:
            finish.set(); await task
        self.assertEqual(self.calls,[])
        self.assertEqual(self.texts(),[r.RESET_REPLY])
