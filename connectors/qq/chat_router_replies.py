"""Local group-only notice wording; no model, network, identity or policy decisions."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import random
import sys
import tempfile
import threading

sys.path.insert(0, str(Path(__file__).resolve().parent))
from chat_router_control import ident, policy_lock

from chat_router_review import configured_path, local_setting
ROOT = configured_path('dataRoot')
BOOK = ROOT / 'config/chat-router/group-replies.json'
STATE = ROOT / '.chat-router/group-reply-state.json'
REASON_TRIGGERS = {f'auto reviewer rejection:{reason}': f'reject_{reason}'
                   for reason in ('privacy', 'unavailable', 'unsupported')}


class GroupReplies:
    def __init__(self, state_path=None, *, book_path=BOOK):
        self.book = json.loads(Path(book_path).read_text(encoding='utf-8'))
        self.banks = self.book['banks']
        if self.book.get('version') != 1 or not isinstance(self.banks, dict) or not 1 <= len(self.banks) <= 32:
            raise ValueError('GROUP_REPLY_BOOK_INVALID')
        required_terms = local_setting('qqReplyRequiredTerms', [])
        if not isinstance(required_terms,list) or any(not isinstance(term,str) or not term for term in required_terms):
            raise ValueError('Invalid qqReplyRequiredTerms setting')
        for bank in self.banks.values():
            if (not isinstance(bank, list) or not 2 <= len(bank) <= 64
                    or any(not isinstance(s, str) or not 1 <= len(s) <= 180 or any(term not in s for term in required_terms)
                           or any(c in s for c in '\r\n\x00') or '[CQ:' in s for s in bank)
                    or len(set(bank)) != len(bank)):
                raise ValueError('GROUP_REPLY_BANK_INVALID')
        if (any(v not in self.banks for v in self.book['messages'].values())
                or any(not p.get('text') or p.get('bank') not in self.banks for p in self.book['prefixes'])):
            raise ValueError('GROUP_REPLY_MAPPING_INVALID')
        self.state_path = Path(state_path) if state_path is not None else None
        self.memory = {}
        self.mutex = threading.RLock()
        self.random = random.SystemRandom()
        self.state_errors = 0

    def kind(self, text):
        text = text.strip()
        if text in REASON_TRIGGERS:
            kind = REASON_TRIGGERS[text]
            return kind if kind in self.banks else 'refusal'
        return self.book['messages'].get(text) or next(
            (p['bank'] for p in self.book['prefixes'] if text.startswith(p['text'])), None)

    def _pick(self, state, group, kind):
        values = self.banks[kind]
        digest = hashlib.sha256(json.dumps(values, ensure_ascii=False).encode()).hexdigest()
        group_state = state.pop(group, {})
        if not isinstance(group_state, dict):
            group_state = {}
        previous = group_state.get(kind, {})
        if not isinstance(previous, dict):
            previous = {}
        last = previous.get('last')
        bag = previous.get('remaining') if previous.get('digest') == digest else None
        if (not isinstance(bag, list) or not bag or len(bag) > len(values)
                or any(type(i) is not int or not 0 <= i < len(values) for i in bag)
                or len(set(bag)) != len(bag) or last in bag):
            bag = list(range(len(values)))
            self.random.shuffle(bag)
            if bag[-1] == last:
                bag[0], bag[-1] = bag[-1], bag[0]
        chosen = bag.pop()
        group_state[kind] = {'digest': digest, 'last': chosen, 'remaining': bag}
        state[group] = group_state
        while len(state) > 256:
            state.pop(next(iter(state)))
        return values[chosen]

    def _persisted(self, group, kind):
        path = self.state_path
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.is_symlink() or path.resolve().parent != path.parent.resolve():
            raise ValueError('GROUP_REPLY_STATE_PATH_CHANGED')
        with policy_lock(path):
            try:
                with path.open('rb') as handle:
                    raw = handle.read(1024 * 1024 + 1)
                if len(raw) > 1024 * 1024:
                    raise ValueError('GROUP_REPLY_STATE_TOO_LARGE')
                state = json.loads(raw)
                if not isinstance(state, dict) or len(state) > 256:
                    raise ValueError('GROUP_REPLY_STATE_INVALID')
            except FileNotFoundError:
                state = {}
            answer = self._pick(state, group, kind)
            temporary = None
            try:
                with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as handle:
                    temporary = Path(handle.name)
                    json.dump(state, handle, ensure_ascii=False, separators=(',', ':'))
                    handle.flush()
                    os.fsync(handle.fileno())
                os.replace(temporary, path)
            finally:
                if temporary is not None:
                    temporary.unlink(missing_ok=True)
            return answer

    def select(self, group, kind):
        if not ident(group) or kind not in self.banks:
            raise ValueError('GROUP_REPLY_SCOPE_INVALID')
        group = str(group)
        with self.mutex:
            if self.state_path is not None:
                try:
                    return self._persisted(group, kind)
                except (OSError, ValueError, TypeError):
                    # Wording-state failure cannot expose the original error or
                    # relax any decision. Fall back to process-local rotation.
                    self.state_errors += 1
            return self._pick(self.memory, group, kind)

    def replace(self, group, text):
        kind = self.kind(text)
        return self.select(group, kind) if kind else text


# Importing the router in fixtures never touches production rotation state.
# The live worker explicitly enables the shared file at startup.
GROUP_REPLIES = GroupReplies()

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--group', required=True)
    parser.add_argument('--kind', required=True)
    parser.add_argument('--state-file', type=Path, default=STATE)
    args = parser.parse_args()
    selector = GroupReplies(args.state_file)
    answer = selector.select(args.group, args.kind)
    sys.stdout.buffer.write(json.dumps({'text': answer, 'state_errors': selector.state_errors}, ensure_ascii=False).encode('utf-8'))
