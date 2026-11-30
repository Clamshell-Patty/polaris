"""Public synthetic settings for tests; never reads the installed QQ catalog."""
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile

CODE = Path(__file__).resolve().parent


def install(root, policy=None):
    root = Path(root).resolve()
    if not root.is_relative_to(Path(tempfile.gettempdir()).resolve()):
        raise ValueError('Fixture root must be a temporary directory')
    local = root/'.private/config/local.json'
    local.parent.mkdir(parents=True, exist_ok=True)
    # The catalog and all group command aliases below are synthetic.
    values = {'memeBlockedRoots': [str(root/'blocked-test-media')],
              'qqCommandAliases': {
                  'sample_dsh_remove': 'dsh-remove',
                  'sample_reset': 'reset',
                  'sample_off': 'off',
                  'second_sample_off': 'off',
                  'sample_restart': 'restart',
                  'second_sample_dsh_remove': 'dsh-remove',
                  'sample_strata_all': 'strata-all',
                  'sample_help': 'help',
                  'sample_status': 'status',
                  'sample_list': 'list',
                  'sample_available_groups': 'available-groups',
                  'sample_available_private': 'available-private',
                  'sample_dsh_list': 'dsh-list',
                  'sample_dsh_add': 'dsh-add',
                  'sample_add_group': 'add-group',
                  'sample_remove_group': 'remove-group',
                  'sample_add_private': 'add-private',
                  'sample_remove_private': 'remove-private',
              }}
    local.write_text(json.dumps({'values': values}), encoding='utf-8')
    config = root / 'config/chat-router'
    config.mkdir(parents=True, exist_ok=True)
    (root / '.chat-router').mkdir(exist_ok=True)
    shutil.copyfile(CODE / 'fixtures/group-replies.json', config / 'group-replies.json')
    if policy is not None:
        (config / 'policy.local.json').write_text(json.dumps(policy), encoding='utf-8')
    (config / 'master-prompt.md').write_text('Synthetic test prompt only.', encoding='utf-8')
    registry = {'version': 1, 'services': [
        {'id': 'host-dsh', 'group': 'core', 'owner': 'external', 'url': None,
         'start': {'kind': 'manual'}, 'health': {'kind': 'process'},
         'launch': {'cwd': os.environ.get('POLARIS_TEST_DSH_ROOT')}},
        {'id': 'qq-router', 'group': 'optional', 'owner': 'polaris', 'url': None,
         'start': {'kind': 'manual'}, 'health': {'kind': 'process'},
         'endpoints': {'gate': 'http://127.0.0.1:49104'},
         'launch': {'dataRoot': str(root), 'python': sys.executable}},
        {'id': 'qq-transport', 'group': 'optional', 'owner': 'external',
         'url': (policy or {}).get('onebot_url', 'ws://127.0.0.1:49920/'),
         'start': {'kind': 'manual'}, 'health': {'kind': 'process'}}]}
    (root / 'config/services.json').write_text(json.dumps(registry), encoding='utf-8')
    (root / 'control').mkdir(exist_ok=True)
    shutil.copyfile(CODE.parents[1] / 'control/services.mjs', root / 'control/services.mjs')
    return root
