"""Generate the local R0 report. No writes to source databases or network calls."""
import argparse
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
import json
import math
import os
from pathlib import Path
from statistics import median
import tempfile

import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from chat_router_watchdog import DAY, OUTCOMES, now, read_rows

ALARMS='stuck_turn lost_message no_end router_silent gate_down recording_error'.split()
SETUP_CHANGES = {'tier', 'talkativeness', 'policy_revision', 'group_model', 'hours'}
TOKENS=('tokens_in','tokens_cached','tokens_out','tokens_reasoning')


def distribution(values):
    x=sorted(values)
    return dict(n=len(x),median=median(x),p90=x[math.ceil(.9*len(x))-1],longest=x[-1]) if x else dict(n=0,median=None,p90=None,longest=None)


def ratio(n,d):
    return n/d if n is not None and d else None


def summarize(messages,turns,outbound,alarms,changes,samples,seconds,window, *, silent_turns=None):
    hours=seconds/3600
    turns=[t for t in turns if t.get('started_at') is not None]
    kind=Counter(t['kind'] for t in turns)
    completed=[t for t in turns if t.get('ended_at') is not None]
    if silent_turns is None:
        silent_turns = {t['turn'] for t in completed if t.get('end') == 'no_reply'}
    silent_addressed = sum(m['turn'] in silent_turns for m in messages
                           if m['sender_role'] != 'bot' and m['outcome'] != 'duplicate'
                           and (m['mentioned'] or m['reply_to_bot']))
    by_id={t['turn']:t for t in turns}
    tokens={}
    for key in TOKENS:
        values=[t[key] for t in turns if t.get(key) is not None]
        amount=sum(values) if values else None
        tokens[key]=dict(total=amount,measured_turns=len(values),per_turn=ratio(amount,len(values)),per_hour=ratio(amount,hours))
    gpu_s=energy=coverage=util_coverage=power_coverage=0
    for at,s,ms in samples:
        contributors=set(s['turns'])
        share=ratio(len(contributors & by_id.keys()),len(contributors))
        if not share or not ms or not s['gpu']: continue
        duration=ms/1000*share
        coverage+=duration
        for util,mem,power in s['gpu']:
            if util is not None:
                gpu_s+=util/100*duration;util_coverage+=duration
            if power is not None:
                energy+=power*duration/3600;power_coverage+=duration
    waits=[];stages=defaultdict(list);overlap=[];alone=[]
    for m in messages:
        t=by_id.get(m['turn'])
        if not t or not (m['mentioned'] or m['reply_to_bot']):continue
        chain=[m['at']]+[t.get(k) for k in ('burst_closed_at','queued_at','dispatched_at','gate_answer_at','first_bubble_at')]
        if chain[-1] is not None:waits.append((chain[-1]-chain[0])/1000)
        for label,a,b in zip(('burst','queue_admission','queue_wait','gate','first_bubble'),chain,chain[1:]):
            if a is not None and b is not None:stages[label].append((b-a)/1000)
    for t in completed:
        if t.get('started_at') is not None:
            (overlap if t.get('others_max',0)>0 else alone).append((t['ended_at']-t['started_at'])/1000)
    shadow=defaultdict(lambda:dict(count=0,also_mentioned=0))
    for m in messages:
        if m.get('shadow_checked') and m['name_shadow'] is not None:
            item=shadow[str(m['name_shadow'])];item['count']+=1;item['also_mentioned']+=m['mentioned']
    replay={}
    for mins in (15,30):
        width=mins*60000
        buckets=defaultdict(list)
        for m in messages:
            if m['tier']==3 and m['sender_role']!='bot' and m['in_hours'] and m.get('replay_open', {}).get(str(mins), True) and not m['owner_window'] and m['chars'] and not m['sticker_only'] and not m['command'] and m['outcome']!='duplicate':
                buckets[m['at']//width].append(m['at'])
        eligible=[(i,ts) for i,ts in buckets.items() if len(ts)>=5 and window[0]<=i*width and (i+1)*width<=window[1]]
        replay[str(mins)]={'would_run':len(eligible),'could_speak':sum((i+1)*width-max(ts)<120000 for i,ts in eligible)}
    ambient=[b['at'] for b in outbound if b['kind']=='reply' and by_id.get(b['turn'],{}).get('kind')=='ambient']
    addressed=sorted(m['at'] for m in messages if m['sender_role']!='bot' and m['outcome']!='duplicate' and (m['mentioned'] or m['reply_to_bot']))
    return {
        'Q1':dict(turns=len(turns),turns_by_kind=dict(kind),per_hour_by_kind={k:ratio(v,hours) for k,v in kind.items()},
                  no_reply_share=ratio(sum(t.get('end')=='no_reply' for t in completed),len(completed)),tokens=tokens,
                  gpu_seconds=gpu_s if util_coverage else None,gpu_seconds_per_turn=ratio(gpu_s,len(turns)) if util_coverage else None,
                  gpu_seconds_per_hour=ratio(gpu_s,hours) if util_coverage else None,gpu_sampled_turn_seconds=coverage,energy_Wh=energy if power_coverage else None,
                  steps=sum(t.get('steps',0) for t in turns),strata_samples=sum(bool(s['strata']) for _,s,_ in samples)),
        'Q2':dict(wait_seconds=distribution(waits),stage_seconds={k:distribution(v) for k,v in stages.items()}),
        'Q3':dict(addressed_messages_ended_no_reply=silent_addressed, outcomes={k:sum(m['outcome']==k for m in messages) for k in OUTCOMES},
                  pending=sum(m['outcome'] is None for m in messages),alarms={k:sum(a.get('count',1) for a in alarms if a['code']==k) for k in ALARMS}),
        'Q4':dict(overlap_seconds=distribution(overlap),alone_seconds=distribution(alone)),
        'Q5':dict(addressed_while_busy=sum(bool(m['group_busy'] and (m['mentioned'] or m['reply_to_bot'])) for m in messages)),
        'Q6':dict(shadow),
        'Q7':dict(interval_minutes=replay,actual_ambient_turns=kind['ambient']),
        'Q8':dict(unprompted_bubbles=len(ambient),after_each_bubble=[dict(at_ms=t,responses=bisect_right(addressed,t+120000)-bisect_right(addressed,t),observed_ms=min(120000,window[1]-t)) for t in ambient],
                  responses_within_2m=sum(bisect_right(addressed,t+120000)-bisect_right(addressed,t) for t in ambient),
                  not_needed=sum(c['code']=='not_needed' for c in changes))}


def report(folder,until=None):
    until=now() if until is None else until
    records=sorted(read_rows(folder,'router',since=until-30*DAY)+read_rows(folder,'gate',since=until-30*DAY),key=lambda r:r[2])
    # Gate notifications are copied by the router with their original IDs.
    records=list({('outbound' if r[1]=='bubble' else r[1],r[0]):r for r in records if r[2]<=until}.values())
    shadow_start = min((at for _, kind, at, _, data in records
                        if kind in ('change', 'message') and data.get('shadow_checked')), default=None)
    start = max(until - 7 * DAY, records[0][2]) if records else until
    result = dict(start_ms=start, end_ms=until, observation_days=(until-start)/DAY, judgment_days=7,
                  retention_days=30, q6_start_ms=max(start, shadow_start) if shadow_start is not None else None,
                  periods=[], totals={}, marks=[])
    turns={};out={};samples=[]; stream=[]
    for key,k,at,g,d in records:
        if k in ('dispatch','native'):
            turns.setdefault(key,{}).update(d)
        elif k in ('outbound','bubble'):
            out[key]=(at,g,{**d,'at':at})
        elif k=='sample':samples.append((at,d))
        else:stream.append((at,g,k,d))
    for at,g,b in out.values():stream.append((at,g,'outbound',b))
    # Infer busy from precise native start/end when the five-second view lagged.
    edges=defaultdict(list)
    restarts=sorted(at for at,_,k,d in stream if k=='change' and d['code']=='gate_restart')
    for t in turns.values():
        if t.get('started_at') is not None:
            edges[t['group']].append((t['started_at'],1))
            end=t.get('ended_at')
            if end is None:
                i=bisect_right(restarts,t['started_at'])
                if i<len(restarts):end=restarts[i]
            if end is not None:edges[t['group']].append((end,-1))
    bounds={g:sorted(ev) for g,ev in edges.items()}
    from itertools import accumulate
    busy={g:([a for a,_ in e],list(accumulate(n for _,n in e))) for g,e in bounds.items()}
    # Keep the turn join across setup boundaries. Q3 belongs to the period of
    # each addressed message, even when its native turn finishes in the next one.
    silent_turns = {t['turn'] for t in turns.values() if t.get('end') == 'no_reply'
                    and t.get('ended_at') is not None and t['ended_at'] <= until}
    groups = defaultdict(list)
    setup = defaultdict(set)
    global_rows = defaultdict(list)
    for at, group, kind, data in stream:
        if at < start:
            continue
        if kind == 'change':
            if data['code'] in SETUP_CHANGES:
                setup[group].add(at)
            else:
                result['marks'].append(dict(at_ms=at, group=group, code=data['code']))
        if group is None:
            global_rows[kind].append((at, data))
            continue
        if kind == 'message' and group in busy:
            times, counts = busy[group]
            index = bisect_right(times, at) - 1
            if index >= 0:
                data['group_busy'] = counts[index] > 0
        groups[group].append((at, kind, data))
    for t in turns.values():
        at = t.get('dispatched_at', t.get('started_at'))
        if at is not None and start <= at <= until:
            groups[t['group']].append((at, 'turn', t))

    sample_times = [at for at, _ in samples]
    def window_samples(a, b):
        # A sample describes the time until its successor, capped at a live sampling interval.
        rows = []
        for i in range(max(0, bisect_left(sample_times, a) - 1), bisect_left(sample_times, b)):
            at, sample = samples[i]
            next_at = sample_times[i + 1] if i + 1 < len(samples) else at
            span = min(next_at, b) - max(at, a) if next_at - at <= 7500 else 0
            if at >= a or span > 0:
                rows.append((at, sample, max(0, span)))
        return rows

    def global_alarms(a, b):
        counts = Counter()
        for at, alarm in global_rows['alarm']:
            if a <= at < b:
                counts[alarm['code']] += alarm.get('count', 1)
        return {k: counts[k] for k in ALARMS}

    def section(events, a, b, samples_in_window, split):
        rows = defaultdict(list)
        crossing = 0
        for _, kind, data in events:
            if kind == 'turn' and split:
                end = data.get('ended_at')
                if end is None and data.get('started_at') is not None:
                    end = until
                if end is not None and end >= b:
                    crossing += 1
                    continue
            rows[kind].append(data)
        measures = summarize(rows['message'], rows['turn'], rows['outbound'], rows['alarm'], rows['change'],
                             samples_in_window, (min(until, b) - a) / 1000, (a, b), silent_turns=silent_turns)
        if shadow_start is None or b <= shadow_start:
            measures['Q6'] = None
        if split:
            return dict(changes=[c['code'] for c in rows['change'] if c['code'] in SETUP_CHANGES],
                        turns_crossing_change=crossing, **measures)
        return measures

    end = until + 1  # Include a row stamped at the report instant.
    all_samples = window_samples(start, end)
    result['global_alarms'] = global_alarms(start, end)
    periods = {}
    for group, events in sorted(groups.items()):
        events.sort(key=lambda e: e[0])
        times = [at for at, _, _ in events]
        result['totals'][group] = section(events, start, end, all_samples, False)
        cuts = sorted({start, end} | setup[None] | setup[group])
        for a, b in zip(cuts, cuts[1:]):
            if (a, b) not in periods:
                periods[a, b] = dict(start_ms=a, end_ms=min(until, b),
                                      changes=[d['code'] for at, d in global_rows['change']
                                               if at == a and d['code'] in SETUP_CHANGES],
                                      global_alarms=global_alarms(a, b), groups={})
            subset = events[bisect_left(times, a):bisect_left(times, b)]
            periods[a, b]['groups'][group] = section(subset, a, b, window_samples(a, b), True)
    result['periods'] = [periods[key] for key in sorted(periods)]
    return result


def publish(folder, until=None):
    summary=report(folder,until)
    md=['# QQ router watchdog','',f"Observed {summary['observation_days']:.3f} days. Judge after seven days.",
        'GPU seconds use sampled utilization. Concurrent turns share sampled device energy equally. Missing observations appear as null.','']
    from datetime import datetime, timezone
    def stamp(v):
        return datetime.fromtimestamp(v/1000, timezone.utc).strftime('%Y-%m-%d %H:%M:%S')
    since = summary['q6_start_ms']
    md.extend([f"Q6 counts cover corrected observations from {stamp(since)} UTC." if since is not None
               else "Q6 has no corrected observations in this window.", ''])
    labels=['Compute','Addressed wait','Outcomes and alarms','Overlap','Busy arrivals','Name matches','Catch-up replay','Responses to ambient replies']
    md.extend(['## Change marks', ''])
    for m in summary['marks']:
        md.append(f"- {stamp(m['at_ms'])} UTC · {m['group'] or 'All groups'} · {m['code']}")
    if not summary['marks']:
        md.append('None.')
    md.append('')
    total = dict(start_ms=summary['start_ms'], end_ms=summary['end_ms'], groups=summary['totals'],
                 global_alarms=summary['global_alarms'], changes=[])
    for p in [total, *summary['periods']]:
        title = 'Whole-window totals' if p is total else 'Setup period'
        md.extend([f"## {title} · {stamp(p['start_ms'])} to {stamp(p['end_ms'])} UTC",'',
                   *(['Setup changes '+(', '.join(p['changes']) or 'none')+'.',''] if p is not total else []),
                   'Global alarms '+(', '.join(f'{k} ({v})' for k,v in p['global_alarms'].items() if v) or 'none')+'.',''])
        if not p['groups']:md.extend(['No group observations in this period.',''])
        for g,r in p['groups'].items():
            md.extend([f'### {g}', ''])
            if p is not total:
                md.extend([f"Group setup changes {', '.join(r['changes']) or 'none'}. "
                           f"Turns crossing the next setup change {r['turns_crossing_change']}.", ''])
            for i,label in enumerate(labels,1):
                md.extend([f'**Q{i} {label}**','','| Measure | Value |','|---|---:|'])
                def measures(value,prefix=''):
                    if isinstance(value,dict):
                        for key,child in value.items():
                            yield from measures(child,(prefix+' / ' if prefix else '')+str(key))
                    elif isinstance(value,list):
                        for i,child in enumerate(value,1):yield from measures(child,prefix+' / '+str(i))
                    else:
                        yield prefix,'—' if value is None else f'{value:.3f}' if isinstance(value,float) else str(value)
                values = r[f'Q{i}']
                if i == 6 and values is None:
                    md.append('| Coverage | No corrected observations |')
                elif i == 6 and not values:
                    md.append('| Matches | 0 |')
                else:
                    md.extend(f'| {key} | {value} |' for key,value in measures(values))
                md.append('')
    for name,body in [('json',json.dumps(summary,indent=2)),('md','\n'.join(md))]:
        with tempfile.NamedTemporaryFile('w',dir=folder,encoding='utf8',delete=False) as f:
            f.write(body+'\n')
        os.replace(f.name,Path(folder)/('watchdog-report.'+name))
    return summary


if __name__=='__main__':
    from chat_router_review import configured_path
    folder=configured_path('dataRoot')/'.chat-router'
    summary=publish(folder)
    print(f"Recorded {summary['observation_days']:.3f} days. Reports in {folder}")
