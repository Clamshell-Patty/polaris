"""Configured reply windows for group messages, including mentions."""
from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from chat_router_review import local_setting
import re
def valid_zone(value):
    try:
        ZoneInfo(value)
    except (ValueError, TypeError, ZoneInfoNotFoundError):
        raise ValueError('Set timeZone to a valid IANA time zone') from None
    return value


def project_zone():
    return valid_zone(local_setting('timeZone', 'UTC'))


def validate_hours(hours):
    if hours is None:return
    if not isinstance(hours,dict) or set(hours)!={'start','end','timezone'}:raise ValueError('INVALID_AUTOMATIC_HOURS')
    for key in ('start','end'):
        if not isinstance(hours[key],str) or not re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]',hours[key]):raise ValueError('INVALID_AUTOMATIC_HOURS')
    if hours['start']==hours['end']:raise ValueError('EMPTY_AUTOMATIC_WINDOW')
    valid_zone(hours['timezone'])
def parse_window(value):
    parts = value.split('-') if isinstance(value, str) else []
    if len(parts) != 2:
        raise ValueError('HOURS_REQUIRED')
    hours = {'start': parts[0], 'end': parts[1], 'timezone': project_zone()}
    validate_hours(hours)
    return hours


def group_choice(policy, group):
    return policy.get('group_hours', {}).get(group, 'default')


def automatic_open(policy,now=None,*,group=None):
    choice = group_choice(policy, group)
    if choice == 'always':
        return True
    hours = policy.get('automatic_hours') if choice == 'default' else choice
    if hours is None:return False
    validate_hours(hours)
    local=(now or datetime.now(ZoneInfo(hours['timezone']))).astimezone(ZoneInfo(hours['timezone'])).strftime('%H:%M')
    start,end=hours['start'],hours['end']
    return start<=local<end if start<end else local>=start or local<end
def fresh_group_event(event,connected_at):
    if event.get('post_type')!='message' or event.get('message_type')!='group':return True
    timestamp=event.get('time')
    return type(timestamp) in (int,float) and timestamp>=int(connected_at)


DEFAULT_LIMITS = {'per_minute': 5, 'per_hour': 100}

def validate_limits(limits):
    if not isinstance(limits,dict):raise ValueError('INVALID_GROUP_LIMITS')
    for group,rate in limits.items():
        if not isinstance(group,str) or not re.fullmatch(r'[1-9][0-9]{0,19}',group):raise ValueError('INVALID_RATE_GROUP')
        if not isinstance(rate,dict) or set(rate)!=set(DEFAULT_LIMITS):raise ValueError('INVALID_GROUP_RATE')
        if any(type(n) is not int or not 0<=n<=3600 for n in rate.values()):raise ValueError('INVALID_GROUP_RATE')

def group_limits(policy,group):
    return policy.get('group_response_limits',{}).get(group,DEFAULT_LIMITS)

def take_automatic_slot(history,policy,group,now):
    # Only timestamps, never messages. Restart starts a fresh budget.
    times=history.setdefault(group,[])
    times[:]=[t for t in times if now-t<3600]
    rate=group_limits(policy,group)
    if len(times)>=rate['per_hour'] or sum(now-t<60 for t in times)>=rate['per_minute']:return False
    times.append(now)
    return True
