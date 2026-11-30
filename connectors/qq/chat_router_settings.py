"""Manage QQ admission and reviewed DSH group routes without exposing credentials."""
import argparse
import json
import asyncio
from pathlib import Path
import sys

# Tulpa's embedded Python omits the invoked script directory from sys.path.
# Resolve only this installed sibling module; do not change the shared runtime.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from chat_router import POLICY, identifier, load_policy
from chat_router_control import ACTIONS, change as edit_policy, directory, help_text, public_policy


def change(policy_path, action, chat_id):
    return edit_policy(policy_path, action, chat_id)


def panel_state(p, names):
    settings = public_policy(p)
    from chat_router_hours import project_zone
    return {'revision': settings['revision'], 'timeZone': project_zone(), 'shared': settings['automatic_hours'],
            'groups': [{'id': g, 'name': names.get(g, ''), 'tier': tier, 'hours': settings['group_hours'][g]}
                       for g, tier in settings['group_tiers'].items()]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=sorted((ACTIONS - {'reset', 'restart'}) | {'hours-read', 'hours-save'}))
    parser.add_argument("chat_id", nargs="?")
    parser.add_argument("per_minute", nargs="?")
    parser.add_argument("per_hour", nargs="?")
    parser.add_argument("--expected-revision", type=int)
    args = parser.parse_args()
    try:
        if args.action == "rate":
            args.chat_id = " ".join(str(x) for x in (args.chat_id,args.per_minute,args.per_hour))
        elif args.action == 'hours' and args.per_minute is not None and args.per_hour is None:
            args.chat_id = f'{args.chat_id} {args.per_minute}'
        elif args.per_minute is not None or args.per_hour is not None:
            raise ValueError("UNEXPECTED_ARGUMENTS")
        p = load_policy()
        if args.action == 'hours-read':
            try:
                names = {row['id']: row['name'] for row in asyncio.run(directory(p, 'groups')) if row['admitted']}
            except Exception:
                # Directory names are optional when the OneBot connection is unavailable.
                names = {}
            print(json.dumps(panel_state(p, names)))
        elif args.action == 'hours-save':
            body = json.load(sys.stdin)
            if not isinstance(body, dict) or type(body.get('revision')) is not int:
                raise ValueError('INVALID_GROUP_HOURS')
            revision = body.pop('revision')
            p = edit_policy(POLICY, 'hours-panel', body, expected_revision=revision)
            print(json.dumps(panel_state(p, {})))
        elif args.action in {"list", "status"}:
            print(json.dumps(public_policy(p), indent=2))
        elif args.action == 'help':
            print(help_text())
        elif args.action == 'dsh-list':
            print(json.dumps({'dsh_groups': public_policy(p)['dsh_groups']}, indent=2))
        elif args.action.startswith('available-'):
            print(json.dumps(asyncio.run(directory(p, args.action.split('-')[1])), ensure_ascii=True, indent=2))
        else:
            edit_policy(POLICY, args.action, args.chat_id, expected_revision=args.expected_revision)
            print("Router policy saved. Live reload applies automatically; pinned private DSH binding preserved.")
    except Exception as exc:
        if args.action in {'hours-read', 'hours-save'}:
            if str(exc) == 'POLICY_REVISION_CHANGED':
                raise SystemExit('POLICY_REVISION_CHANGED') from None
            raise SystemExit('Invalid hours or router settings.') from None
        raise SystemExit("Command failed: check the ID, policy and connection. The pinned DSH private binding cannot be changed here.") from None


if __name__ == "__main__":
    main()
