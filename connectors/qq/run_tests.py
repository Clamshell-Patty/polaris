"""Run existing QQ suites with public fixture data and temporary state only."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime
from unittest.mock import patch
from zoneinfo import ZoneInfo
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fixture_setup import install

CODE = Path(__file__).resolve().parent
if sys.argv[1:] == ['--router-tests']:
    # Ordinary conversation fixtures require an open window. Boundary tests
    # supply their own instants and still exercise the real schedule logic.
    noon = datetime(2026, 1, 15, 12, tzinfo=ZoneInfo('UTC'))
    with patch('chat_router_hours.datetime') as clock:
        clock.now.return_value = noon
        unittest.main(module=None, argv=[__file__, 'discover', '-v', '-s', str(CODE), '-p', 'test_chat_router*.py'])

with tempfile.TemporaryDirectory(prefix='polaris-qq-suite-') as temporary:
    if not os.environ.get('POLARIS_TEST_DSH_ROOT'):
        # Only resolve the host dependency directory. All router data stays in the fixture.
        lookup = """import {services} from './control/services.mjs';
const cwd=services(process.env.POLARIS_ROOT||process.cwd()).get('host-dsh').launch.cwd;
process.stdout.write(cwd);"""
        os.environ['POLARIS_TEST_DSH_ROOT'] = subprocess.check_output(
            ['node', '--input-type=module', '-e', lookup], cwd=CODE.parents[1], text=True)
    root = install(temporary)
    env = {**os.environ, 'POLARIS_ROOT': str(root), 'PYTHONDONTWRITEBYTECODE': '1', 'POLARIS_TEST_PYTHON': sys.executable}
    commands = [
        [sys.executable, '-B', __file__, '--router-tests'],
        [sys.executable, '-B', str(CODE / 'test_qq_endpoints.py'), '-q'],
        ['node', str(CODE / 'test_qq_dsh_gate.mjs')],
        ['node', str(CODE / 'test_qq_review_model.mjs')],
    ]
    failures = 0
    for command in commands:
        result = subprocess.run(command, cwd=CODE.parents[1], env=env, stdout=sys.stdout, stderr=sys.stderr, creationflags=subprocess.CREATE_NO_WINDOW)
        failures += result.returncode != 0
    sys.exit(bool(failures))
