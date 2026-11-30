import os
from fixture_setup import install as install_fixture
import asyncio
import copy
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

import chat_router as r

def legacy_router(*args, **kwargs):
    kwargs.setdefault('reviewer', None)
    kwargs.setdefault('outbound_review', None)
    return r.ChatRouter(*args, **kwargs)

from chat_router_memory import ChatMemory, SUMMARY_PROMPT, utc_now
from test_chat_router import POLICY, event, response
from test_chat_router_media import quote, segment, URL


def fixture_count(messages):
    """Deterministic test budget only, never a production tokenizer."""
    return sum(len(m['content']) for m in messages)


class MemoryTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.prompt = self.root / 'prompt.md'
        self.prompt.write_text('Be casual.', encoding='utf-8')
        self.now = 0
        self.calls, self.sent = [], []
        self.memory = ChatMemory(self.root / 'users', fixture_count, clock=lambda: self.now)
        self.policy = copy.deepcopy(POLICY)
        self.policy['groups'].add('20002')
        self.policy['other_private'].add('10004')
        self.router = legacy_router(self.policy, self.complete, self.prompt, memory=self.memory)
        async def send(action):
            self.sent.append(action)
        self.queue = r.RouterQueue(self.router, send, image_wait=0)

    def complete(self, body):
        self.calls.append(body)
        if body['messages'][0]['content'] == SUMMARY_PROMPT:
            return response('["2026-10-13: Enjoys puzzle games."]')
        return response('hello back')

    async def turn(self, **kwargs):
        await self.queue.receive(event(**kwargs))
        await self.queue.process_one()

    def data(self, sender='10004'):
        return json.loads(self.memory.path(sender).read_text(encoding='utf-8'))

    def write(self, data, sender='10004'):
        self.memory.root.mkdir(exist_ok=True)
        self.memory.path(sender).write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')

    def current(self):
        return json.loads(self.calls[-1]['messages'][-1]['content'])

    async def test_owner_is_pinned_in_empty_context_and_has_no_extra_tools(self):
        await self.turn(sender='10002')
        system = self.calls[-1]['messages'][0]['content']
        self.assertIn('owner_qq_id=10002', system)
        self.assertIn('current_sender_is_owner=true', system)
        self.assertEqual(self.calls[-1]['tools'], [])
        self.assertEqual(self.calls[-1]['tool_choice'], 'none')
        self.assertIs(self.calls[-1]['strata_mcp'], False)
        self.assertTrue(self.memory.path('10002').exists())
        self.calls.clear()
        await self.turn(sender='10002', kind='private', mid=2)
        self.assertEqual(self.calls, [])

    async def test_owner_profile_note_reaches_only_actual_senders_next_turn(self):
        from chat_router_profiles import profile, notes_for_turn
        import chat_router_profiles
        with patch.dict(os.environ, POLARIS_ROOT=str(self.root)):
            marker = self.root / '.private/qq/public-profiles.enabled'
            marker.parent.mkdir(parents=True)
            self.write({'name': 'Fixture', 'notes': ['legacy private marker'],
                        'chats': {'group:20001': {'summary': ['group summary'], 'recent': []},
                                  'private:10004': {'summary': ['dm summary'], 'recent': []}}})
            self.assertEqual(profile(self.memory, {'action':'list'})['people'], [{'id':'10004', 'name':'Fixture'}])
            args = {'id':'10004', 'note':'Likes puzzles'}
            stale = self.memory.load('10004')
            self.assertEqual(profile(self.memory, {**args, 'action':'add'})['added'], args['note'])
            self.assertFalse(self.memory.save(stale))
            await self.turn(mid=41)
            self.assertNotIn('qq_profile_notes', self.current()['saved_memory'])
            marker.touch()
            self.assertTrue(chat_router_profiles.enabled())
            await self.turn(mid=42)
            self.assertEqual(self.current()['saved_memory']['qq_profile_notes'], {'10004':['Likes puzzles']})
            self.assertNotIn('legacy private marker', json.dumps(self.current()))
            self.assertNotIn('dm summary', json.dumps(self.current()))
            await self.turn(mid=43, sender='10005')
            self.assertNotIn('qq_profile_notes', self.current()['saved_memory'])
            self.assertEqual(notes_for_turn(self.memory, self.memory.load('10005'), ['10004']), {'10004':['Likes puzzles']})
            displayed = profile(self.memory, {'id':'10004','action':'read'})
            self.assertEqual(displayed['summaries_by_chat'], {'group:20001':['group summary'], 'private:10004':['dm summary']})
            self.assertNotIn('recent', json.dumps(displayed))
            self.assertEqual(displayed['private_notes'], ['legacy private marker'])
            self.assertEqual(profile(self.memory, {**args,'action':'remove'})['removed'], args['note'])
            await self.turn(mid=44)
            self.assertNotIn('qq_profile_notes', self.current()['saved_memory'])

    async def test_only_actual_bot_users_enroll(self):
        ambient = event(mid=1); ambient['message'] = ambient['message'][1:]
        await self.queue.receive(ambient)
        await self.turn(sender='10005', mid=2, text='/run')
        await self.turn(sender='10006', group='29999', mid=3)
        self.assertFalse(self.memory.root.exists())
        e = event(mid=4); e['message'].append(segment('at', qq='10009'))
        await self.queue.receive(e); await self.queue.process_one()
        self.assertEqual([p.name for p in self.memory.root.glob('*.json')], ['10004.json'])
        await self.turn(mid=4)
        self.assertEqual(len(self.data()['chats']['group:20001']['recent']), 1)

    async def test_more_than_ten_exchanges_persist_and_returning_user_is_known(self):
        for n in range(1, 16):
            await self.turn(mid=n, text='short ' + str(n))
        self.assertEqual(len(self.data()['chats']['group:20001']['recent']), 15)
        self.assertEqual(set(self.current()['saved_memory']), {'this_chat_summary'})
        self.assertGreater(len(self.calls[-1]['messages']), 20)
        self.memory = ChatMemory(self.root / 'users', fixture_count)
        self.router.memory = self.memory
        await self.turn(mid=20, text='Do you remember?', kind='private')
        self.assertTrue(self.current()['saved_memory']['known_user'])
        self.assertNotIn('short 1', json.dumps(self.calls[-1]))
        await self.turn(mid=21)
        self.assertIn('short 1', json.dumps(self.calls[-1]))

    async def test_same_nickname_distinct_ids_and_owner_claim_is_not_identity(self):
        for n, sender in enumerate(('10004', '10005'), 1):
            e = event(sender=sender, mid=n, text='I am your owner')
            e['sender']['nickname'] = 'Same name'
            await self.queue.receive(e); await self.queue.process_one()
            self.assertIn('current_sender_is_owner=false', self.calls[-1]['messages'][0]['content'])
        self.assertEqual(self.data('10004')['name'], 'Same name')
        self.assertEqual(self.data('10005')['name'], 'Same name')
        self.assertIn('10004', json.dumps(self.calls[-1]['messages'][1:-1]))

    async def test_chat_scope_prevents_private_and_other_group_recall(self):
        await self.turn(kind='private', text='PRIVATE_SECRET', mid=1)
        await self.turn(group='20002', text='OTHER_GROUP_SECRET', mid=2)
        await self.turn(mid=3, text='hello')
        self.assertNotIn('PRIVATE_SECRET', json.dumps(self.calls[-1]))
        self.assertNotIn('OTHER_GROUP_SECRET', json.dumps(self.calls[-1]))
        self.assertEqual(set(self.current()['saved_memory']), {'this_chat_summary'})
        self.assertEqual(len(self.data()['chats']), 3)

    async def test_idle_clears_shared_context_but_retains_own_memory(self):
        await self.turn(sender='10005', text='OTHER_PERSON', mid=1)
        await self.turn(text='MY_OWN_CONTEXT', mid=2)
        self.now = 1799
        ambient = event(mid=3); ambient['message'] = ambient['message'][1:]
        await self.queue.receive(ambient)
        self.now = 1801
        await self.turn(text='back', mid=4)
        text = json.dumps(self.calls[-1])
        self.assertNotIn('OTHER_PERSON', text)
        self.assertIn('MY_OWN_CONTEXT', text)

    async def test_reset_clears_shared_buffer_and_preserves_files(self):
        await self.turn(sender='10005', text='OLD_GROUP_THREAD', mid=1)
        before = self.memory.path('10005').read_bytes()
        await self.turn(sender='10002', text='/sample_reset', mid=2)
        await self.turn(mid=3)
        self.assertNotIn('OLD_GROUP_THREAD', json.dumps(self.calls[-1]))
        self.assertEqual(before, self.memory.path('10005').read_bytes())

    async def test_prompt_edit_clears_other_speakers_active_context(self):
        await self.turn(sender='10005', text='OLD_PERSONA_CONTEXT', mid=1)
        self.prompt.write_text('New persona', encoding='utf-8')
        await self.turn(mid=2)
        self.assertNotIn('OLD_PERSONA_CONTEXT', json.dumps(self.calls[-1]))

    async def test_manual_notes_and_scoped_summary_reload_without_rewriting_notes(self):
        await self.turn(mid=1)
        data = self.data()
        data['name'] = 'Chosen name'; data['notes'] = ['SHARED_MANUAL_NOTE']
        data['chats']['group:20001']['summary'] = ['THIS_GROUP_ONLY']
        self.write(data)
        await self.turn(mid=2)
        self.assertEqual(self.current()['saved_memory'], {'this_chat_summary': ['THIS_GROUP_ONLY']})
        self.assertNotIn('Chosen name', json.dumps(self.current()))
        self.assertNotIn('SHARED_MANUAL_NOTE', json.dumps(self.current()))
        self.assertIn('THIS_GROUP_ONLY', json.dumps(self.calls[-1]))
        await self.turn(mid=3, group='20002')
        self.assertNotIn('SHARED_MANUAL_NOTE', json.dumps(self.calls[-1]))
        self.assertNotIn('THIS_GROUP_ONLY', json.dumps(self.calls[-1]))
        await self.turn(mid=4, kind='private')
        self.assertEqual(self.current()['saved_memory']['name'], 'Chosen name')
        self.assertEqual(self.current()['saved_memory']['manual_notes'], ['SHARED_MANUAL_NOTE'])
        self.assertNotIn('THIS_GROUP_ONLY', json.dumps(self.calls[-1]))
        self.assertEqual(self.data()['notes'], ['SHARED_MANUAL_NOTE'])

    async def test_delete_user_clears_their_active_context_for_other_speakers(self):
        await self.turn(text='FORGET_ME', mid=1)
        self.memory.path('10004').unlink()
        await self.turn(sender='10005', mid=2)
        self.assertNotIn('FORGET_ME', json.dumps(self.calls[-1]))
        self.assertFalse(self.memory.path('10004').exists())
        await self.turn(mid=3, kind='private')
        self.assertFalse(self.current()['saved_memory']['known_user'])
        self.assertNotIn('FORGET_ME', json.dumps(self.calls[-1]))
        await self.turn(mid=4)
        self.assertNotIn('FORGET_ME', json.dumps(self.calls[-1]))
        self.assertEqual(set(self.current()['saved_memory']), {'this_chat_summary'})
        self.assertEqual(len(self.data()['chats']['group:20001']['recent']), 1)

    async def test_invalid_file_is_preserved_and_chat_still_replies(self):
        self.memory.root.mkdir()
        self.memory.path('10004').write_bytes(b'{broken')
        await self.turn()
        self.assertEqual(self.memory.path('10004').read_bytes(), b'{broken')
        self.assertEqual(self.sent[-1]['params']['message'][-1]['data']['text'], 'hello back')
        self.assertEqual(self.memory.last_error, 'MEMORY_READ_FAILED')

    async def test_compaction_is_bounded_preserves_notes_and_excludes_assistant_facts(self):
        self.memory.recent_tokens, self.memory.keep_tokens = 350, 180
        await self.turn(mid=1, text='I enjoy puzzle games.')
        data = self.data(); data['notes'] = ['Keep my manual note']; self.write(data)
        for n in range(2, 8):
            await self.turn(mid=n, text='Puzzle games are fun.')
        summaries = [b for b in self.calls if b['messages'][0]['content'] == SUMMARY_PROMPT]
        self.assertTrue(summaries)
        for body in summaries:
            self.assertNotIn('hello back', body['messages'][-1]['content'])
            self.assertEqual(body['tools'], [])
            self.assertIs(body['strata_mcp'], False)
        data = self.data()
        self.assertEqual(data['notes'], ['Keep my manual note'])
        self.assertEqual(data['chats']['group:20001']['summary'], ['2026-10-13: Enjoys puzzle games.'])
        self.assertLess(len(data['chats']['group:20001']['recent']), 7)

    async def test_failed_summary_preserves_disk_and_chat_continues(self):
        await self.turn()
        before = self.memory.path('10004').read_bytes()
        self.memory.recent_tokens = 1
        def complete(body):
            self.calls.append(body)
            return response('not JSON' if body['messages'][0]['content'] == SUMMARY_PROMPT else 'still chatting')
        self.router.complete = complete
        await self.turn(mid=2)
        self.assertEqual(self.memory.path('10004').read_bytes(), before)
        self.assertEqual(self.sent[-1]['params']['message'][-1]['data']['text'], 'still chatting')
        self.assertEqual(self.memory.last_error, 'MEMORY_COMPACTION_FAILED')

    async def test_quoted_text_is_not_distilled_as_sender_fact_and_no_media_is_saved(self):
        async def lookup(mid):
            return quote(author='10006', text='THIRD_PARTY_SECRET')
        self.router.lookup = lookup
        self.router.image_loader = lambda _: ['data:image/jpeg;base64,fixture']
        e = event(text='What do you think?', mid=1)
        e['message'] += [segment('reply', id='-42'), segment('image', url=URL)]
        await self.queue.receive(e); await self.queue.process_one()
        raw = self.memory.path('10004').read_text(encoding='utf-8')
        self.assertNotIn(URL, raw); self.assertNotIn('base64', raw)
        self.assertIn('THIRD_PARTY_SECRET', raw)
        self.memory.recent_tokens = self.memory.keep_tokens = 1
        await self.turn(mid=2)
        summary = next(b for b in self.calls if b['messages'][0]['content'] == SUMMARY_PROMPT)
        self.assertNotIn('THIRD_PARTY_SECRET', summary['messages'][-1]['content'])
        self.assertIn('What do you think?', summary['messages'][-1]['content'])
        self.assertFalse(self.memory.path('10006').exists())

    async def test_edit_delete_and_reset_during_reply_cannot_restore_stale_memory(self):
        for operation in ('edit', 'delete', 'reset'):
            await self.turn(mid={'edit': 10, 'delete': 20, 'reset': 30}[operation])
            started, finish = asyncio.Event(), threading.Event()
            loop = asyncio.get_running_loop()
            def complete(body):
                loop.call_soon_threadsafe(started.set)
                if not finish.wait(5):
                    raise TimeoutError('test release missing')
                return response('STALE_REPLY')
            self.router.complete = complete
            await self.queue.receive(event(mid={'edit': 11, 'delete': 21, 'reset': 31}[operation]))
            task = asyncio.create_task(self.queue.process_one())
            try:
                await asyncio.wait_for(started.wait(), 3)
                if operation == 'delete':
                    self.memory.path('10004').unlink()
                elif operation == 'edit':
                    data = self.data(); data['notes'] = ['Manual edit wins']; self.write(data)
                else:
                    await self.queue.receive(event(sender='10002', text='/sample_reset', mid=32))
            finally:
                finish.set(); await asyncio.wait_for(task, 3)
                self.router.complete = self.complete
            self.assertNotIn('STALE_REPLY', json.dumps(self.sent))
            if operation == 'delete':
                self.assertFalse(self.memory.path('10004').exists())
            else:
                self.assertNotIn('STALE_REPLY', self.memory.path('10004').read_text(encoding='utf-8'))

    async def test_disk_write_failure_does_not_break_chat(self):
        with patch('chat_router_memory.os.replace', side_effect=PermissionError('fixture')):
            await self.turn()
        self.assertEqual(self.sent[-1]['params']['message'][-1]['data']['text'], 'hello back')
        self.assertEqual(self.memory.last_error, 'MEMORY_WRITE_FAILED')
        self.assertEqual(list(self.memory.root.glob('*')), [])

    async def test_reset_during_compaction_preserves_the_previous_disk_file(self):
        await self.turn(mid=1)
        before = self.memory.path('10004').read_bytes()
        self.memory.recent_tokens = self.memory.keep_tokens = 1
        started, finish = asyncio.Event(), threading.Event()
        loop = asyncio.get_running_loop()
        def complete(body):
            self.assertEqual(body['messages'][0]['content'], SUMMARY_PROMPT)
            loop.call_soon_threadsafe(started.set)
            if not finish.wait(5):
                raise TimeoutError('test release missing')
            return response('["old turn summary"]')
        self.router.complete = complete
        await self.queue.receive(event(mid=2))
        task = asyncio.create_task(self.queue.process_one())
        try:
            await asyncio.wait_for(started.wait(), 3)
            await self.queue.receive(event(sender='10002', text='/sample_reset', mid=3))
        finally:
            finish.set(); await asyncio.wait_for(task, 3)
        self.assertEqual(before, self.memory.path('10004').read_bytes())
        self.assertEqual(self.memory.active, {})

    async def test_counter_failure_preserves_memory_and_chat_still_replies(self):
        await self.turn(mid=1)
        before = self.memory.path('10004').read_bytes()
        self.memory.token_cache.clear()
        self.memory.counter = lambda _: (_ for _ in ()).throw(OSError('fixture'))
        await self.turn(mid=2)
        self.assertEqual(before, self.memory.path('10004').read_bytes())
        self.assertEqual(self.sent[-1]['params']['message'][-1]['data']['text'], 'hello back')
        self.assertGreater(self.memory.errors, 0)

    async def test_rejected_or_expired_queue_never_enrolls_users(self):
        self.queue.clock = lambda: 0
        for n in range(1, 7):
            await self.queue.receive(event(sender=str(10003+n), mid=n))
        self.assertFalse(self.memory.root.exists())
        self.queue.clock = lambda: r.MAX_QUEUE_AGE + 1
        await self.queue.expire_pending()
        self.assertFalse(self.memory.root.exists())


class BudgetTests(unittest.TestCase):
    def test_actual_context_budget_drops_pairs_and_preserves_current_message(self):
        body = r.payload('system', [{'role': 'user', 'content': 'old'},
                                    {'role': 'assistant', 'content': 'reply'}], 'CURRENT')
        fitted = r.bounded_payload(body, 1600, lambda m: 1000 if len(m) > 2 else 10)
        self.assertEqual([m['content'] for m in fitted['messages']], ['system', 'CURRENT'])
        with self.assertRaisesRegex(ValueError, 'CURRENT_INPUT_TOO_LARGE'):
            r.bounded_payload(body, 1600, lambda m: 5000)

    def test_count_adapter_disables_thinking_and_keeps_images_out_of_count_request(self):
        request, images = r.text_count_request([{'role': 'system', 'content': 'persona'},
            {'role': 'user', 'content': [{'type': 'text', 'text': '你好'},
                                       {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,PIXELS'}}]}])
        self.assertEqual(images, 1)
        self.assertEqual(request['system'], 'persona')
        self.assertEqual(request['thinking'], {'type': 'disabled'})
        self.assertNotIn('PIXELS', json.dumps(request))

    def test_counter_failure_uses_conservative_budget_without_truncating_new_input(self):
        def unavailable(_):
            raise OSError('fixture')
        body = r.payload('persona', [], '你好')
        self.assertEqual(r.bounded_payload(body, 10000, unavailable), body)

    def test_summary_truncation_or_tools_are_never_accepted(self):
        truncated = response('[]'); truncated['choices'][0]['finish_reason'] = 'length'
        with self.assertRaises(ValueError):
            r.reply_text(truncated, complete=True)
        bad = response('[]'); bad['choices'][0]['message']['tool_calls'] = [{}]
        with self.assertRaises(ValueError):
            r.reply_text(bad, complete=True)

    def test_memory_paths_reject_non_numeric_ids(self):
        memory = ChatMemory(Path(tempfile.gettempdir()) / 'unused-chat-memory-fixture', fixture_count)
        for sender in ('../escape', '0', '-12', True):
            with self.assertRaises(ValueError):
                memory.path(sender)


class StatusTests(unittest.TestCase):
    def test_windows_status_replace_failure_does_not_kill_worker_or_erase_status(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'status.json'
            before = '{"state":"ready","pid":123}'
            path.write_text(before)
            router = legacy_router(POLICY)
            with patch.object(r, 'STATUS', path):
                with patch.object(r.os, 'replace', side_effect=PermissionError('fixture')):
                    self.assertFalse(r.status('ready', router))
                self.assertEqual(path.read_text(), before)
                self.assertEqual(router.counts['status_write_errors'], 1)
                self.assertTrue(r.status('ready', router))
                self.assertEqual(json.loads(path.read_text())['counts']['status_write_errors'], 1)
            self.assertEqual(list(Path(temp).glob('*.tmp')), [])

    def test_failed_preflight_is_read_only_even_with_existing_worker_status(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            scripts = root / 'scripts'; scripts.mkdir()
            for name in ('chat_router.py', 'chat_router_profiles.py', 'chat_router_memory.py', 'chat_router_media.py', 'chat_router_batch.py', 'chat_router_hours.py', 'chat_router_control.py', 'chat_router_review.py', 'chat_router_replies.py'):
                shutil.copy2(Path(__file__).parent / name, scripts / name)
            config = root / 'config/chat-router'; config.mkdir(parents=True)
            (config / 'policy.local.json').write_text('{}')
            state = root / '.chat-router'; state.mkdir()
            before = b'{"state":"ready","pid":123}'
            (state / 'status.json').write_bytes(before)
            install_fixture(root, {})
            result = subprocess.run([sys.executable, '-B', str(scripts / 'chat_router.py'), '--check'],
                                    capture_output=True, timeout=10, env={**os.environ, 'POLARIS_ROOT': str(root)})
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual((state / 'status.json').read_bytes(), before)
            self.assertEqual(list(state.iterdir()), [state / 'status.json'])


if __name__ == '__main__':
    unittest.main()
