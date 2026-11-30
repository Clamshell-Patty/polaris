"""Private owner operations on the router's existing per-person files."""
import json
import os
from pathlib import Path
import re
import sys

if __name__ == '__main__':
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from chat_router_memory import ChatMemory, NOTES_TOKENS


def enabled():
    root = Path(os.environ.get('POLARIS_ROOT') or Path(__file__).resolve().parents[2])
    return (root / '.private/qq/public-profiles.enabled').is_file()


def profile(memory, args):
    action = args['action']
    if action == 'list':
        after = args.get('after', '')
        if after and not re.fullmatch(r'[1-9][0-9]{0,19}', after):
            raise ValueError('Invalid page cursor')
        ids = sorted(p.stem for p in memory.root.glob('*.json')
                     if re.fullmatch(r'[1-9][0-9]{0,19}', p.stem) and p.stem > after)
        people = []
        for ident in ids[:50]:
            snap = memory.load(ident)
            if snap.valid and snap.digest:
                people.append({'id': ident, 'name': snap.data['name']})
        return {'people': people, 'next': ids[49] if len(ids) > 50 else None}

    ident = args.get('id')
    snap = memory.load(ident)
    if not snap.valid or not snap.digest:
        raise ValueError('Unknown or unreadable QQ profile')
    data = snap.data
    if action == 'read':
        return {'id': ident, 'name': data['name'], 'qq_notes': data.get('qq_notes', []),
                'private_notes': data['notes'], 'summaries_by_chat': {
                    k: v['summary'] for k, v in data['chats'].items()
                    if v['summary']}}
    if action not in ('add', 'remove'):
        raise ValueError('Unknown profile action')
    note = args.get('note')
    if not isinstance(note, str) or not note.strip():
        raise ValueError('An exact note is required')
    field = 'notes' if action == 'remove' and args.get('privateNote') is True else 'qq_notes'
    notes = data.setdefault(field, [])
    if action == 'add':
        note = note.strip()
        if note in notes:
            return {'id': ident, 'already_present': note}
        if len(note) > 120 or len(notes) >= 20:
            raise ValueError('QQ notes allow 20 entries of up to 120 characters per person')
        notes.insert(0, note)
    elif note in notes:
        notes.remove(note)
    else:
        raise ValueError('Exact note not found')
    if not memory.save(snap):
        raise ValueError('Profile changed or unavailable. Read it again.')
    return {'id': ident, 'added' if action == 'add' else 'removed': note}


def notes_for_turn(memory, snapshot, participants):
    """Only project QQ notes belonging to actual senders, within one shared allowance."""
    result = {}
    for sender in dict.fromkeys([snapshot.sender, *participants]):
        person = snapshot if sender == snapshot.sender else memory.load(sender)
        for note in person.data.get('qq_notes', []):
            proposed = {**result, sender: [*result.get(sender, []), note]}
            if memory.text_tokens(proposed) > NOTES_TOKENS:
                break
            result = proposed
    return result


if __name__ == '__main__':
    from chat_router_review import configured_path
    try:
        if not enabled():
            raise ValueError('QQ profiles are off')
        memory = ChatMemory(configured_path('dataRoot') / '.chat-router/memory/users', None)
        result = profile(memory, json.load(sys.stdin))
        print(json.dumps(result))
    except (OSError, TypeError, KeyError, ValueError) as exc:
        print(json.dumps({'error': str(exc) if type(exc) is ValueError else 'QQ profile unavailable'}))
        sys.exit(1)
