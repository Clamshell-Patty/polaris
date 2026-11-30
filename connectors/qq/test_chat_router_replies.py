import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor

import chat_router as r
from chat_router_replies import GroupReplies, ROOT
from chat_router_review import obvious_private


class GroupNoticeTests(unittest.TestCase):
    def test_missing_reason_banks_fall_back_without_leaking_trigger(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / 'group-replies.json'
            book = json.loads((Path(__file__).parent / 'fixtures/group-replies.json').read_text(encoding='utf-8'))
            for reason in ('privacy', 'unavailable', 'unsupported'):
                del book['banks']['reject_' + reason]
            path.write_text(json.dumps(book, ensure_ascii=False), encoding='utf-8')
            selector = GroupReplies(book_path=path)
            for reason in ('privacy', 'unavailable', 'unsupported'):
                self.assertIn(selector.replace('20001', 'auto reviewer rejection:' + reason), selector.banks['refusal'])

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'rotation.json'
        self.selector = GroupReplies(self.path)

    def child_pick(self, kind='refusal'):
        result = subprocess.run([sys.executable, '-B', str(Path(__file__).with_name('chat_router_replies.py')),
                                 '--group', '20001', '--kind', kind, '--state-file', str(self.path)],
                                capture_output=True, check=True, timeout=10)
        reply = json.loads(result.stdout)
        self.assertEqual(reply['state_errors'], 0)
        return reply['text']

    def test_no_repeat_until_full_bank_and_no_adjacent_cycle_repeat(self):
        for kind, bank in self.selector.banks.items():
            answers = [self.selector.select('20001', kind) for _ in range(len(bank) * 3)]
            for offset in range(0, len(answers), len(bank)):
                self.assertEqual(set(answers[offset:offset + len(bank)]), set(bank))
            self.assertTrue(all(a != b for a, b in zip(answers, answers[1:])))

    def test_new_process_and_router_instance_share_rotation(self):
        bank = self.selector.banks['refusal']
        replies = [self.selector.select('20001', 'refusal')]
        replies.append(self.child_pick())
        restarted = GroupReplies(self.path)
        replies += [restarted.select('20001', 'refusal') for _ in range(len(bank) - 2)]
        self.assertEqual(len(set(replies)), len(bank))

    def test_concurrent_native_helpers_do_not_select_same_slot(self):
        with ThreadPoolExecutor(max_workers=4) as pool:
            replies = list(pool.map(lambda _: self.child_pick(), range(8)))
        self.assertEqual(len(set(replies)), 8)

    def test_groups_and_banks_have_independent_rotations(self):
        self.selector.select('20001', 'refusal')
        self.selector.select('20002', 'refusal')
        self.selector.select('20001', 'busy')
        state = json.loads(self.path.read_text(encoding='utf-8'))
        self.assertEqual(len(state['20001']['refusal']['remaining']), 7)
        self.assertEqual(len(state['20002']['refusal']['remaining']), 7)
        self.assertEqual(len(state['20001']['busy']['remaining']), 4)

    def test_every_fixed_group_error_changes_but_private_bytes_do_not(self):
        for text, kind in self.selector.book['messages'].items():
            group = r.send_action(('group', '20001'), text)
            private = r.send_action(('private', '10002'), text)
            self.assertIn(group['params']['message'][0]['data']['text'], self.selector.banks[kind])
            self.assertEqual(private['params']['message'][0]['data']['text'], text)
        for text in ('DSH approval expired after 60 seconds.', 'Router command failed.', 'Ordinary answer, 23.5 C.'):
            self.assertEqual(r.send_action(('private', '10002'), text)['params']['message'][0]['data']['text'], text)

    def test_native_errors_do_not_leak_dynamic_detail(self):
        for prefix in self.selector.book['prefixes']:
            text = prefix['text'] + 'SECRET_TEST_DETAIL'
            group = r.send_action(('group', '20001'), text)
            self.assertNotIn('SECRET_TEST_DETAIL', json.dumps(group))
            self.assertIn(group['params']['message'][0]['data']['text'], self.selector.banks[prefix['bank']])

    def test_normal_responses_and_successful_owner_controls_unchanged(self):
        for text in ('normal answer', 'How is your day going?', 'Chat reset.', 'Router enabled.'):
            self.assertEqual(r.send_action(('group', '20001'), text)['params']['message'][0]['data']['text'], text)

    def test_bad_state_keeps_original_errors_hidden_and_does_not_touch_other_files(self):
        self.path.write_text('invalid JSON', encoding='utf-8')
        first = self.selector.select('20001', 'refusal')
        second = self.selector.select('20001', 'refusal')
        self.assertIn(first, self.selector.banks['refusal'])
        self.assertNotEqual(first, second)
        self.assertEqual(self.selector.state_errors, 2)
        self.assertEqual(self.path.read_text(encoding='utf-8'), 'invalid JSON')

    def test_reply_banks_are_plain_safe_static_text_not_templates(self):
        all_replies = [text for bank in self.selector.banks.values() for text in bank]
        self.assertEqual(len(all_replies), 57)
        self.assertEqual(len(set(all_replies)), 57)
        for text in all_replies:
            self.assertTrue(text.strip())
            self.assertFalse(obvious_private(text))
            for marker in ('reviewer', 'DSH', 'Strata', '{{', '[CQ:', '\n'):
                self.assertNotIn(marker, text)


if __name__ == '__main__':
    unittest.main()
