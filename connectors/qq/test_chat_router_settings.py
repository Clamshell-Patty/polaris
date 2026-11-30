import os
from fixture_setup import install as install_fixture
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from chat_router_settings import change
from chat_router_hours import DEFAULT_LIMITS


class Settings(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'policy.json'
        self.policy = {"schema": 1, "bot_id": "10001", "private_peer": "10002", "groups": ["20001"],
                       "other_private": [], "require_mention": True, "onebot_url": "ws://127.0.0.1:49920/",
                       "onebot_token": "fixture-only", "dsh_patch": "fixture", "dsh_patch_sha256": "a" * 64}
        self.path.write_text(json.dumps(self.policy), encoding='utf-8')

    def test_add_remove_group_changes_only_groups(self):
        change(self.path, 'add-group', '20002')
        change(self.path, 'add-group', '20002')
        data = json.loads(self.path.read_text())
        self.assertEqual(data['groups'], ['20001', '20002'])
        data['groups'] = self.policy['groups']
        self.assertEqual(data.pop('revision'), 2)
        expected = {**self.policy, 'group_response_limits': {group: dict(DEFAULT_LIMITS) for group in ('20001', '20002')}}
        self.assertEqual(data, expected)
        change(self.path, 'remove-group', '20002')
        self.assertEqual(json.loads(self.path.read_text()), {**expected, 'listen_groups': [], 'revision': 3})

    def test_private_added_only_to_chat_only_list(self):
        change(self.path, 'add-private', '10003')
        data = json.loads(self.path.read_text())
        self.assertEqual(data['other_private'], ['10003'])
        self.assertEqual(data['private_peer'], '10002')
        change(self.path, 'remove-private', '10003')
        self.assertEqual(json.loads(self.path.read_text()), {**self.policy, 'group_response_limits': {'20001': dict(DEFAULT_LIMITS)}, 'revision': 2})

    def test_privileged_private_cannot_be_added_or_removed(self):
        original = self.path.read_bytes()
        for action in ('add-private', 'remove-private'):
            for ident in ('10002', '10001', 'abc', '', '../file'):
                with self.assertRaises(ValueError):
                    change(self.path, action, ident)
                self.assertEqual(self.path.read_bytes(), original)

    def test_actual_embedded_python_cli_from_foreign_directory(self):
        root = Path(self.temp.name) / 'router fixture'
        scripts = root / 'scripts'
        config = root / 'config/chat-router'
        scripts.mkdir(parents=True); config.mkdir(parents=True)
        for name in ('chat_router.py', 'chat_router_profiles.py', 'chat_router_media.py', 'chat_router_memory.py', 'chat_router_settings.py', 'chat_router_control.py', 'chat_router_review.py', 'chat_router_replies.py', 'chat_router_batch.py', 'chat_router_hours.py', 'qq_review_status.txt', 'qq_member_notice.json'):
            shutil.copy2(Path(__file__).parent / name, scripts / name)
        shutil.copy2(Path(__file__).parent / 'fixtures/group-replies.json', config / 'group-replies.json')
        policy_path = config / 'policy.local.json'
        policy_path.write_text(json.dumps(self.policy), encoding='utf-8')
        install_fixture(root, self.policy)
        result = subprocess.run([sys.executable, '-B', str(scripts / 'chat_router_settings.py'),
                                 'add-group', '20002'], cwd=self.temp.name, env={**os.environ, 'POLARIS_ROOT': str(root)},
                                capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('saved', result.stdout)
        self.assertEqual(json.loads(policy_path.read_text())['groups'], ['20001', '20002'])
        self.assertNotIn('fixture-only', result.stdout + result.stderr)


if __name__ == '__main__':
    unittest.main()
