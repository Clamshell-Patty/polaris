"""Bounded OneBot reply/image input. No tool dispatch or model-selected fetches."""
from __future__ import annotations

import asyncio
import base64
import hashlib
from dataclasses import dataclass, field
import http.client
import io
import ipaddress
import json
from pathlib import Path
import unicodedata
import re
import socket
import ssl
import time
from urllib.parse import urlsplit

MEMBER_NOTICE = json.loads(Path(__file__).with_name('qq_member_notice.json').read_text(encoding='utf-8'))
# Only the displayed reply is customizable. Notice recognition and the public summary stay common to both runtimes.
from chat_router_review import local_setting
MEMBER_NOTICE['reply'] = local_setting('qqMemberNoticeReply', MEMBER_NOTICE['reply'])
if not isinstance(MEMBER_NOTICE['reply'],str) or not 1 <= len(MEMBER_NOTICE['reply']) <= 180 or not MEMBER_NOTICE['reply'].isprintable() or '[CQ:' in MEMBER_NOTICE['reply']:
    raise ValueError('Invalid qqMemberNoticeReply setting')
MEMBER_NOTICE_HEADER = re.compile(MEMBER_NOTICE['header'], re.IGNORECASE)

MAX_IMAGES = 6
MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_IMAGE_PIXELS = 16_000_000
MAX_IMAGE_EDGE = 1280
MAX_RELAY_IMAGE_BYTES = 2 * 1024 * 1024
IMAGE_HOSTS = frozenset(('multimedia.nt.qq.com.cn', 'gchat.qpic.cn', 'c2cpicdw.qpic.cn'))


def message_id(value):
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        return None
    return str(value) if re.fullmatch(r'-?[0-9]{1,20}', str(value)) else None


def qq_id(value):
    return isinstance(value, (str, int)) and not isinstance(value, bool) and bool(re.fullmatch(r'[1-9][0-9]{0,19}', str(value)))


def image_location(url):
    if not isinstance(url, str) or len(url) > 8192 or any(ord(c) < 33 for c in url):
        raise ValueError('INVALID_IMAGE_URL')
    parsed = urlsplit(url)
    if (parsed.scheme not in ('http', 'https') or parsed.hostname not in IMAGE_HOSTS
            or parsed.username or parsed.password or parsed.fragment
            or parsed.port not in (None, 443) or '\\' in url):
        raise ValueError('INVALID_IMAGE_URL')
    # Legacy QQ HTTP URLs are upgraded; never fetch plaintext or follow redirects.
    return parsed.hostname, (parsed.path or '/') + ('?' + parsed.query if parsed.query else '')


@dataclass
class ChatInput:
    text: str | None
    mentioned: bool = False
    reply_id: str | None = None
    images: list[str] = field(default_factory=list)
    quote: dict | None = None
    member_notice: bool = False


def parse_message(event, bot_id, *, quoted=False):
    result = ChatInput('')
    segments = event.get('message')
    if not isinstance(segments, list) or len(segments) > 128:
        result.text = None
        return result
    parts, invalid = [], False
    for segment in segments:
        if not isinstance(segment, dict) or not isinstance(segment.get('data'), dict):
            invalid = True
            continue
        kind, data = segment.get('type'), segment['data']
        if kind == 'text' and isinstance(data.get('text'), str):
            parts.append(data['text'])
        elif kind == 'at' and (qq_id(data.get('qq')) or data.get('qq') == 'all'):
            if str(data['qq']) == bot_id:
                result.mentioned = True
                if quoted:
                    parts.append(' @bot ')
            else:
                parts.append(' @' + str(data['qq']) + ' ')
        elif kind == 'face' and message_id(data.get('id')) is not None:
            parts.append('[QQ face ' + str(data['id']) + ']')
        elif kind == 'reply':
            if quoted:
                parts.append('[earlier reply omitted]')
            elif result.reply_id is not None or message_id(data.get('id')) is None:
                invalid = True
            else:
                result.reply_id = message_id(data['id'])
        elif kind == 'image':
            try:
                image_location(data.get('url'))
                if data.get('type') == 'flash':
                    raise ValueError('FLASH_IMAGE_UNSUPPORTED')
                result.images.append(data['url'])
            except ValueError:
                invalid = True
        else:
            invalid = True
        if sum(map(len, parts)) > 6000:
            invalid = True
            break
    result.text = ''.join(parts).strip()
    if invalid or len(result.images) > MAX_IMAGES or (not result.text and not result.images and not result.reply_id and not result.mentioned):
        result.text = None
    elif event.get('message_type') == 'group':
        # Mentions and reply references are transport metadata, including in a quoted message.
        words = ''.join(seg['data']['text'] for seg in segments if seg['type'] == 'text')
        if MEMBER_NOTICE_HEADER.match(unicodedata.normalize('NFKC', words).lstrip()):
            result.member_notice = True
            result.text = MEMBER_NOTICE['summary']
            result.images.clear()
    return result


async def get_message(policy, mid):
    """A separate bounded read-only socket keeps the receiver/reset path independent."""
    from websockets.asyncio.client import connect
    if message_id(mid) is None:
        raise ValueError('INVALID_REPLY_ID')
    async with asyncio.timeout(8):
        async with connect(policy['onebot_url'], additional_headers={'Authorization': 'Bearer ' + policy['onebot_token']},
                           proxy=None, open_timeout=3, close_timeout=1, max_size=524288, max_queue=8) as ws:
            async def call(action, params):
                echo = 'router-input-' + action
                await ws.send(json.dumps({'action': action, 'params': params, 'echo': echo}))
                async for raw in ws:
                    frame = json.loads(raw)
                    if isinstance(frame, dict) and frame.get('echo') == echo:
                        if frame.get('retcode') != 0 or not isinstance(frame.get('data'), dict):
                            raise ValueError('REPLY_LOOKUP_FAILED')
                        return frame['data']
                raise ValueError('REPLY_LOOKUP_DISCONNECTED')
            identity = await call('get_login_info', {})
            if str(identity.get('user_id')) != policy['bot_id']:
                raise ValueError('ONEBOT_IDENTITY_MISMATCH')
            return await call('get_msg', {'message_id': int(mid)})


def checked_quote(data, target, mid, bot_id):
    # Do not feed content to a model until the adapter confirms the exact group.
    if (not isinstance(data, dict) or target[0] != 'group'
            or data.get('message_type') != 'group' or str(data.get('group_id')) != target[1]
            or message_id(data.get('message_id')) != mid):
        raise ValueError('REPLY_SCOPE_MISMATCH')
    sender = data.get('sender', {})
    uid = data.get('user_id')
    if (not qq_id(uid) or not isinstance(sender, dict)
            or (sender.get('user_id') is not None and str(sender['user_id']) != str(uid))):
        raise ValueError('REPLY_SENDER_INVALID')
    parsed = parse_message(data, bot_id, quoted=True)
    if parsed.text is None:
        raise ValueError('REPLY_CONTENT_UNSUPPORTED')
    return {'author': str(uid), 'text': parsed.text[:3000], 'images': parsed.images}


class PublicHTTPSConnection(http.client.HTTPSConnection):
    def connect(self):
        addresses = socket.getaddrinfo(self.host, 443, type=socket.SOCK_STREAM)
        if not addresses or any(not ipaddress.ip_address(item[4][0]).is_global for item in addresses):
            raise ValueError('NON_PUBLIC_IMAGE_ADDRESS')
        # Connect to the checked address directly: no second DNS lookup/rebinding.
        family, socktype, proto, _, address = addresses[0]
        raw = socket.socket(family, socktype, proto)
        raw.settimeout(self.timeout)
        try:
            raw.connect(address)
            self.sock = self._context.wrap_socket(raw, server_hostname=self.host)
        except BaseException:
            raw.close()
            raise


def download_image(url):
    host, path = image_location(url)
    connection = PublicHTTPSConnection(host, timeout=8, context=ssl.create_default_context())
    deadline = time.monotonic() + 20
    try:
        connection.request('GET', path, headers={'User-Agent': 'QQ-Chat-Router/1', 'Accept': 'image/*', 'Accept-Encoding': 'identity'})
        response = connection.getresponse()
        if response.status != 200:
            raise ValueError('IMAGE_HTTP_FAILED')
        length = response.getheader('Content-Length')
        if length and (not length.isdigit() or int(length) > MAX_IMAGE_BYTES):
            raise ValueError('IMAGE_TOO_LARGE')
        chunks, size = [], 0
        while True:
            if time.monotonic() > deadline:
                raise ValueError('IMAGE_TIMEOUT')
            chunk = response.read1(min(65536, MAX_IMAGE_BYTES + 1 - size))
            if not chunk:
                return b''.join(chunks)
            size += len(chunk)
            if size > MAX_IMAGE_BYTES:
                raise ValueError('IMAGE_TOO_LARGE')
            chunks.append(chunk)
    finally:
        connection.close()


def image_data_url(data):
    from PIL import Image, ImageOps
    if not isinstance(data, bytes) or len(data) > MAX_IMAGE_BYTES:
        raise ValueError('IMAGE_TOO_LARGE')
    with Image.open(io.BytesIO(data)) as original:
        if original.format not in ('JPEG', 'PNG', 'WEBP', 'GIF') or original.width * original.height > MAX_IMAGE_PIXELS:
            raise ValueError('IMAGE_FORMAT_OR_SIZE')
        original.seek(0)  # A bounded still frame for animations, never a video.
        original.thumbnail((MAX_IMAGE_EDGE, MAX_IMAGE_EDGE))
        frame = ImageOps.exif_transpose(original).convert('RGBA')
        flattened = Image.new('RGB', frame.size, 'white')
        flattened.paste(frame, mask=frame.getchannel('A'))
        out = io.BytesIO()
        flattened.save(out, format='JPEG', quality=90)
        return 'data:image/jpeg;base64,' + base64.b64encode(out.getvalue()).decode('ascii')


def load_images(urls):
    if len(urls) > MAX_IMAGES:
        raise ValueError('TOO_MANY_IMAGES')
    return [image_data_url(download_image(url)) for url in urls]


def reviewed_owner_images(images, authors, owner):
    """Bind only the owner's already-normalized, reviewed pixels to the relay."""
    if len(images) != len(authors) or len(images) > MAX_IMAGES:
        raise ValueError('IMAGE_PROVENANCE_MISMATCH')
    selected = []
    for image, author in zip(images, authors):
        if author != owner:
            continue
        if not isinstance(image, str) or not image.startswith('data:image/jpeg;base64,'):
            raise ValueError('IMAGE_RELAY_FORMAT')
        encoded = image.split(',', 1)[1]
        if len(encoded) > 4 * ((MAX_RELAY_IMAGE_BYTES + 2) // 3):
            raise ValueError('IMAGE_RELAY_SIZE')
        data = base64.b64decode(encoded, validate=True)
        if (not data or len(data) > MAX_RELAY_IMAGE_BYTES or not data.startswith(b'\xff\xd8\xff')
                or base64.b64encode(data).decode('ascii') != encoded):
            raise ValueError('IMAGE_RELAY_FORMAT')
        selected.append({'data_url': image, 'sha256': hashlib.sha256(data).hexdigest(), 'sender_id': author})
    return selected
