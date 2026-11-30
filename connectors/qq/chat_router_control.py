"""Exact owner controls, live policy edits and read-only QQ directory discovery."""
from __future__ import annotations
import asyncio
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import tempfile
import sqlite3
from contextlib import closing
import time

from chat_router_review import configured_path, local_setting
ROOT = configured_path('dataRoot')
POLICY = ROOT / 'config/chat-router/policy.local.json'
# Aliases are conveniences, never authentication. Normal commands are private-only.
LEVEL_ACTIONS = {'level-quiet', 'level-normal', 'level-chatty'}
TIER_ACTIONS={'tier-0','tier-1','tier-2','tier-3'}
GROUP_ACTIONS = {'dsh-remove','reset','off','restart','strata-all','help','status','list',
                 'available-groups','available-private','dsh-list','dsh-add','add-group',
                 'remove-group','add-private','remove-private'}
ACTIONS = GROUP_ACTIONS | {'on','hours','rate'} | TIER_ACTIONS | LEVEL_ACTIONS
ALIASES = local_setting('qqCommandAliases', {})
if not isinstance(ALIASES, dict) or any(not re.fullmatch('[a-z_]{1,64}', key) or
                                        not isinstance(value, str) or value not in GROUP_ACTIONS
                                        for key, value in ALIASES.items()):
    raise ValueError('Invalid qqCommandAliases setting')
RESET_LABEL = next((key for key, action in ALIASES.items() if action == 'reset'), 'group_reset')
ID_ACTIONS = {'add-group', 'remove-group', 'add-private', 'remove-private', 'dsh-add', 'dsh-remove'} | TIER_ACTIONS | LEVEL_ACTIONS


def ident(value):
    return str(value) if not isinstance(value, bool) and isinstance(value, (str, int)) and re.fullmatch(r'[1-9][0-9]{0,19}', str(value)) else None


def apply_hours(policy, shared, groups):
    from chat_router_hours import parse_window
    if shared is not None:
        policy['automatic_hours'] = parse_window(shared)
    if not isinstance(groups, dict):
        raise ValueError('INVALID_GROUP_HOURS')
    admitted = set(map(str, policy['groups']))
    for group, value in groups.items():
        if group not in admitted:
            raise ValueError('ADMIT_GROUP_FIRST')
        choices = policy.setdefault('group_hours', {})
        if value == 'default':
            choices.pop(group, None)
        else:
            choices[group] = 'always' if value == 'always' else parse_window(value)


@contextmanager
def policy_lock(path):
    import msvcrt
    with path.with_suffix('.lock').open('a+b') as handle:
        if handle.tell() == 0:
            handle.write(b'0'); handle.flush()
        deadline = time.monotonic() + 3
        while True:
            try:
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise ValueError('POLICY_BUSY')
                time.sleep(.02)
        try:
            yield
        finally:
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)


def change(path, action, chat_id=None, *, expected_revision=None, receipt_file=None):
    """Locked read/modify/validate/replace; preserves binding and credentials."""
    from chat_router import load_policy
    path = Path(path)
    if action not in ID_ACTIONS | {'on', 'off', 'strata-all','hours','hours-panel','rate', 'unwanted', 'prompt-refresh'}:
        raise ValueError('UNKNOWN_ACTION')
    value = ident(chat_id)
    if action in ID_ACTIONS and not value:
        raise ValueError('NUMERIC_ID_REQUIRED')
    with policy_lock(path):
        p = json.loads(path.read_text(encoding='utf-8-sig'))
        load_policy(path)
        if expected_revision is not None and p.get('revision', 0) != expected_revision:
            raise ValueError('POLICY_REVISION_CHANGED')
        if action.endswith('private') and value in (str(p['private_peer']), str(p['bot_id'])):
            raise ValueError('PINNED_BINDING_IMMUTABLE')
        if action == 'unwanted':
            group, reply_id = chat_id
            if p.get('unwanted_feedback') is not True or group not in set(map(str, p.get('dsh_groups', []))) or not receipt_file.is_file():
                return None
            with closing(sqlite3.connect(receipt_file.as_uri() + '?mode=ro', uri=True)) as db:
                proof = db.execute('SELECT 1 FROM ambient_sends WHERE grp=? AND id=?', (group, reply_id)).fetchone()
            if not proof:
                return None
            state = p.setdefault('unwanted_by_group', {}).setdefault(group, {})
            votes = state.setdefault('votes', {})
            if reply_id in votes:
                return None
            now = time.time()
            votes[reply_id] = now
            state['quiet_until'] = now + 600
            credits = [at for at in state.get('credits', []) if at > now - 86400] + [now]
            lowered = None
            if len(credits) >= 3:
                level = p.get('group_talkativeness', {}).get(group, 'normal')
                lowered = {'chatty':'normal', 'normal':'quiet'}.get(level)
                if lowered:
                    p.setdefault('group_talkativeness', {})[group] = lowered
                credits = []
            state['credits'] = credits
        elif action in LEVEL_ACTIONS:
            if value not in set(map(str, p.get('dsh_groups', []))):
                raise ValueError('TIER_3_REQUIRED')
            levels = p.setdefault('group_talkativeness', {})
            if action == 'level-normal':
                levels.pop(value, None)
            else:
                levels[value] = action.removeprefix('level-')
        elif action == 'prompt-refresh':
            group, cadence = str(chat_id).split()
            if group not in set(map(str,p.get('dsh_groups', []))) or not re.fullmatch(r'(?:[1-9]|1[0-9]|20)',cadence):
                raise ValueError('TOP_TIER_GROUP_AND_INTERVAL_1_TO_20_REQUIRED')
            p.setdefault('promptRefreshEvery', {})[group] = int(cadence)
        elif action=='rate':
            parts=str(chat_id).split()
            if len(parts)!=3 or not ident(parts[0]) or not all(re.fullmatch(r'[0-9]{1,4}',x) for x in parts[1:]):raise ValueError('RATE_REQUIRED')
            if parts[0] not in set(map(str,p['groups'])):raise ValueError('ADMIT_GROUP_FIRST')
            p.setdefault('group_response_limits',{})[parts[0]]={'per_minute':int(parts[1]),'per_hour':int(parts[2])}
        elif action=='hours':
            parts = str(chat_id).split()
            if len(parts) == 1:
                apply_hours(p, parts[0], {})
            elif len(parts) == 2:
                apply_hours(p, None, {parts[0]: parts[1]})
            else:
                raise ValueError('HOURS_REQUIRED')
        elif action == 'hours-panel':
            if expected_revision is None or not isinstance(chat_id, dict) or set(chat_id) != {'shared', 'groups'}:
                raise ValueError('INVALID_GROUP_HOURS')
            if not isinstance(chat_id['shared'], str):
                raise ValueError('HOURS_REQUIRED')
            apply_hours(p, chat_id['shared'], chat_id['groups'])
        elif action in TIER_ACTIONS:
            tier=int(action[-1])
            if 'strata_groups' in p:p['strata_groups']=[x for x in p['strata_groups'] if x!=value]
            for key in ('groups','dsh_groups','listen_groups'):
                values=[x for x in map(str,p.get(key,[])) if x!=value]
                if (key=='groups' and tier>0) or (key=='dsh_groups' and tier==3) or (key=='listen_groups' and tier==1):values.append(value)
                p[key]=values
        elif action in {'on', 'off'}:
            p['enabled'] = action == 'on'
        elif action == 'strata-all':
            p['strata_groups'] = [g for g in p['groups'] if g not in p.get('listen_groups', [])]
            p['dsh_groups'] = []
        elif action in {'dsh-add', 'dsh-remove'}:
            if action == 'dsh-add' and value not in set(map(str, p['groups'])):
                raise ValueError('ADMIT_GROUP_FIRST')
            values = list(dict.fromkeys(map(str, p.get('dsh_groups', []))))
            if action == 'dsh-add' and value not in values:
                values.append(value)
            if action == 'dsh-remove':
                values = [x for x in values if x != value]
            fallback=[g for g in p.get('strata_groups',[]) if g!=value]
            if action=='dsh-remove' and value in p['groups'] and value not in p.get('listen_groups',[]):fallback.append(value)
            p['strata_groups']=fallback
            p['dsh_groups'] = values
            if action=='dsh-add':p['listen_groups']=[x for x in p.get('listen_groups',[]) if str(x)!=value]
        else:
            key = 'groups' if action.endswith('group') else 'other_private'
            values = list(dict.fromkeys(map(str, p[key])))
            if action.startswith('add') and value not in values:
                values.append(value)
            if action.startswith('remove'):
                values = [x for x in values if x != value]
            p[key] = values
            if action=='remove-group' and 'strata_groups' in p:p['strata_groups']=[g for g in p['strata_groups'] if g!=value]
            if action=='remove-group':p['listen_groups']=[x for x in p.get('listen_groups',[]) if str(x)!=value]
            if action == 'remove-group' and 'dsh_groups' in p:
                p['dsh_groups'] = [x for x in p['dsh_groups'] if str(x) != value]
        if action in ('remove-group', 'tier-0'):
            p.get('group_hours', {}).pop(value, None)
        if 'group_talkativeness' in p:
            active = set(map(str, p.get('dsh_groups', [])))
            p['group_talkativeness'] = {g: level for g, level in p['group_talkativeness'].items() if g in active}
        from chat_router_hours import DEFAULT_LIMITS
        for group in p['groups']:
            p.setdefault('group_response_limits',{}).setdefault(str(group),dict(DEFAULT_LIMITS))
        if action != 'unwanted':
            p['revision'] = p.get('revision', 0) + 1
        fd, temp = tempfile.mkstemp(prefix='.policy-', suffix='.local.json', dir=path.parent)
        try:
            with os.fdopen(fd, 'w', encoding='utf-8') as handle:
                json.dump(p, handle, ensure_ascii=False, indent=2)
                handle.flush(); os.fsync(handle.fileno())
            result = load_policy(Path(temp))
            os.replace(temp, path)
            return lowered if action == 'unwanted' else result
        finally:
            if os.path.exists(temp):
                os.unlink(temp)


def dsh_group_ids(p):
    return set(p['groups']) - set(p.get('listen_groups', [])) - set(p.get('strata_groups', []))


def public_policy(p):
    from chat_router_hours import group_limits, group_choice
    return {'enabled': p.get('enabled', True), 'reviewer_enabled': p.get('reviewer_enabled', True),
            'revision': p.get('revision', 0), 'owner_private': p['private_peer'],
            'admitted_groups': sorted(p['groups']), 'admitted_private': sorted(p['other_private']),
            'dsh_groups': sorted(dsh_group_ids(p)),
            'strata_only_groups': sorted(p.get('strata_groups', [])),
            'group_tiers': {g:1 if g in p.get('listen_groups',[]) else 3 if g in p.get('dsh_groups',[]) else 2 for g in sorted(p['groups'])},
            'unwanted_replies': {g: len(v.get('votes', {})) for g, v in p.get('unwanted_by_group', {}).items() if g in p['groups']},
            'group_response_limits': {g:dict(group_limits(p,g)) for g in sorted(p['groups'])},
            'group_talkativeness': {g: p.get('group_talkativeness', {}).get(g, 'normal') for g in sorted(p.get('dsh_groups', []))},
            'automatic_hours': p.get('automatic_hours'),
            'group_hours': {g: group_choice(p, g) for g in sorted(p['groups'])},
            'automatic_replies': 'tier 2 during owner activity and tier 3 throughout hours, per-group rolling minute/hour caps; all group replies including mentions share caps; excess skipped',
            'group_tools': 'native approvals' if p.get('group_tools', False) else 'disabled'}


def parse_control(event, p):
    """Authenticate the sender, then parse only their own exact command text."""
    if not isinstance(event, dict) or event.get('post_type') != 'message' or ident(event.get('self_id')) != p['bot_id']:
        return None
    if ident(event.get('user_id')) != p['private_peer']:
        return None
    sender = event.get('sender')
    if not isinstance(sender, dict) or ident(sender.get('user_id')) != p['private_peer']:
        return None
    kind, group = event.get('message_type'), ident(event.get('group_id'))
    if kind not in ('private', 'group') or (kind == 'private' and event.get('sub_type') != 'friend'):
        return None
    if kind == 'group' and group not in p['groups']:
        return None
    segments = event.get('message')
    if not isinstance(segments, list) or not 1 <= len(segments) <= 8:
        return None
    parts, mentioned, replied = [], False, False
    for seg in segments:
        if not isinstance(seg, dict) or not isinstance(seg.get('data'), dict):
            return None
        if seg.get('type') == 'text' and isinstance(seg['data'].get('text'), str):
            parts.append(seg['data']['text'])
        elif seg.get('type') == 'at' and ident(seg['data'].get('qq')) == p['bot_id']:
            mentioned = True
        elif seg.get('type') == 'reply' and not replied and re.fullmatch(r'-?[0-9]{1,20}', str(seg['data'].get('id', ''))):
            # Only transport metadata. Never fetch or execute the quoted message.
            replied = True
            reply_id = str(seg['data']['id'])
        else:
            return None
    text = ''.join(parts).strip()
    if kind == 'group':
        if mentioned and not replied and text.split(maxsplit=1)[:1] == ['/musical_chairs']:
            fields = text.split()
            if (len(fields) in (1, 3) and len(text) <= 1024
                    and all(part.isprintable() and not part.startswith('--') for part in fields[1:])):
                return 'model', fields[1:], kind, group
            return 'model-usage', None, kind, group
        if text == '/not_needed' and replied and p.get('unwanted_feedback') is True:
            return 'unwanted', reply_id, kind, group
        match = re.fullmatch(r'/([a-z_]+)(?:[ \t]+([1-9][0-9]{0,19}))?', text)
        if not match or match[1] not in ALIASES:
            return None
        action, value = ALIASES[match[1]], match[2]
        if action not in {'reset', 'off', 'restart'} and (not mentioned or replied):
            return None
    else:
        cadence = re.fullmatch(r'/router[ \t]+prompt-refresh[ \t]+([1-9][0-9]{0,19}[ \t]+(?:[1-9]|1[0-9]|20))', text)
        if cadence:
            return ('prompt-refresh',cadence[1],kind,group)
        rate=re.fullmatch(r'/router[ \t]+rate[ \t]+([1-9][0-9]{0,19}[ \t]+[0-9]{1,4}[ \t]+[0-9]{1,4})',text)
        if rate:return ('rate',rate[1],kind,group)
        hours=re.fullmatch(r'/router[ \t]+hours[ \t]+((?:[1-9][0-9]{0,19}[ \t]+(?:always|default|[0-9:]+-[0-9:]+))|[0-9:]+-[0-9:]+)',text)
        if hours:return ('hours',hours[1],kind,group)
        match = re.fullmatch(r'/router[ \t]+([a-z0-9-]+)(?:[ \t]+([1-9][0-9]{0,19}))?', text)
        if not match or match[1] not in ACTIONS:
            return None
        action, value = match[1], match[2]
    if action in ID_ACTIONS:
        if value is None and kind == 'group' and action in {'dsh-add', 'dsh-remove'}:
            value = group
        if value is None:
            return ('help', None, kind, group)
    elif value is not None:
        return ('help', None, kind, group)
    if action == 'reset' and kind != 'group':
        return ('help', None, kind, group)
    return action, value, kind, group


def help_text():
    lines = ['QQ controls: verified owner account only. Group aliases, when configured, are listed below.',
             'Private /router ACTION [ID] | group alias [ID]',
             'Private DSH: /help lists direct-chat commands. /musical_chairs checks this private session; /musical_chairs PROVIDER MODEL switches it. No mention required.',
             'Group: mention the bot with /musical_chairs to check the current DSH selection or /musical_chairs PROVIDER MODEL to switch this group. Confirmation is private.',
             'Private /router prompt-refresh GROUP_ID N sets QQ group prompt cadence (1-20; default 5).',
             'When feedback is enabled, reply to an unsolicited group message with /not_needed.',
             'Private /router level-quiet|level-normal|level-chatty GROUP_ID sets unaddressed speech in a tier-3 group.',
             'Private /router tier-0|tier-1|tier-2|tier-3 GROUP_ID: ignore | silent listen | DSH during owner activity | DSH during scheduled hours.',
             'Tier 1 retains text briefly in RAM only; no replies or model calls. Tier 2 can answer or stay quiet for five minutes after the verified owner writes in that group. Tier 3 can answer or stay quiet throughout configured hours. Hours apply to both, including mentions. No offline backlog is replayed.']
    if not ALIASES:
        lines.extend('/router '+action+(' ID' if action in ID_ACTIONS else '') for action in sorted(GROUP_ACTIONS))
    for alias, action in ALIASES.items():
        suffix = ' ID' if action in ID_ACTIONS else ''
        lines.append(f'{action}{suffix} | /{alias}{suffix}')
    return '\n'.join(lines + ['Private /router rate GROUP_ID PER_MINUTE PER_HOUR: all group replies including mentions; 0 pauses group replies. Default 5/minute, 100/hour. Tier 2 mentions also require owner activity. Excess skipped, never deferred.','Private /router hours 10:00-23:00: shared configured hours for groups using Default hours.','Private /router hours GROUP_ID always | default | HH:MM-HH:MM sets one group, including mentions.','Private /router on: start the stopped router through native DSH.',
        'Configured group reset aliases start a fresh session for that group. Group /new and /reset remain disabled.',
        'Configured off and restart aliases affect only the router.',
        'These reset/stop/restart controls need no @mention and work with QQ Reply; only your own command text is parsed.',
        'Group dsh-add/dsh-remove may omit ID for this group.',
        'off stops the router process; pinned DSH DM stays alive. Private /router on starts it.',
        'strata-all empties every group DSH route; admits no new chats.',
        'list = admission; available-* = live QQ directory, not permission.',
        'Group help/lists are private replies. Use native /new to reset your DSH DM.'])


async def directory(p, kind):
    """No sends, joins, kicks or friend mutations: the live bot directory only."""
    from websockets.asyncio.client import connect
    action = {'groups': 'get_group_list', 'private': 'get_friend_list'}[kind]
    async with asyncio.timeout(12):
        async with connect(p['onebot_url'], additional_headers={'Authorization': 'Bearer ' + p['onebot_token']},
                           proxy=None, open_timeout=3, close_timeout=1, max_size=2_000_000, max_queue=8) as ws:
            async def call(name):
                await ws.send(json.dumps({'action': name, 'params': {}, 'echo': 'directory-' + name}))
                async for raw in ws:
                    frame = json.loads(raw)
                    if isinstance(frame, dict) and frame.get('echo') == 'directory-' + name:
                        if frame.get('retcode') != 0:
                            raise ValueError('DIRECTORY_REJECTED')
                        return frame.get('data')
                raise ValueError('DIRECTORY_DISCONNECTED')
            login = await call('get_login_info')
            if not isinstance(login, dict) or ident(login.get('user_id')) != p['bot_id']:
                raise ValueError('IDENTITY_UNVERIFIED')
            items = await call(action)
            if not isinstance(items, list) or len(items) > 10000:
                raise ValueError('INVALID_DIRECTORY')
            key, name = ('group_id', 'group_name') if kind == 'groups' else ('user_id', 'nickname')
            return [{'id': ident(x.get(key)), 'name': str(x.get(name, ''))[:160],
                     'admitted': ident(x.get(key)) in p['groups' if kind == 'groups' else 'other_private'],
                     'dsh': ident(x.get(key)) in dsh_group_ids(p) if kind == 'groups' else ident(x.get(key)) == p['private_peer']}
                    for x in items if isinstance(x, dict) and ident(x.get(key))]
