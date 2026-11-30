"""Local R0 observations. Only counts, opaque observation IDs and group aliases cross the writer queue."""
from datetime import datetime, timezone
from chat_router_hours import automatic_open, group_choice
from chat_router_review import local_setting
import contextvars
import hmac
import json
import math
from pathlib import Path
import queue
import re
import secrets
import sqlite3
import subprocess
import threading
import time
import unicodedata
import urllib.request
import uuid

DAY = 86_400_000
CAP = 64 * 1024 * 1024
NAMES = local_setting('qqBotNames', [])
INITIAL = local_setting('qqBotInitial', '')
if not isinstance(NAMES,list) or len(NAMES)>32 or any(not isinstance(n,str) or not n.strip() or len(n)>64 for n in NAMES):
    raise ValueError('Invalid qqBotNames setting')
if not isinstance(INITIAL,str) or len(INITIAL)>1:
    raise ValueError('Invalid qqBotInitial setting')
OUTCOMES = 'tier0_ignored listened batched dispatched merged ambient_inactive ambient_busy_dropped rate_limited budget_refused system_busy timed_out gate_busy_same_group handoff_unconfirmed fixed_reply member_notice screened control_command duplicate error'.split()
SCHEMA = Path(__file__).with_name('qq_watchdog.sql')
CURRENT = contextvars.ContextVar('qq_observation', default=None)


def now():
    return time.time_ns() // 1_000_000


def uid():
    return uuid.uuid4().hex


def shadow(text, names=NAMES, initial=INITIAL):
    text = text.strip()
    if initial and (text == initial or (text.startswith(initial) and len(text) > 1 and
                       (text[1].isspace() or unicodedata.category(text[1]).startswith('P')))):
        return initial
    for i, name in enumerate(names, 1):
        if re.search(r'(?<![A-Za-z0-9])' + re.escape(name) + r'(?![A-Za-z0-9])', text):
            return i
    return None


def observe(watch, callback, *args):
    """Keep an instrumentation failure out of the QQ operation it observes."""
    if watch is not None:
        try:
            return callback(*args)
        except Exception:
            watch.errors += 1
    return None


def trim(db, at, cap=CAP):
    db.execute('DELETE FROM events WHERE at < ?', (at - 30 * DAY,))
    page = db.execute('PRAGMA page_size').fetchone()[0]
    while True:
        pages = db.execute('PRAGMA page_count').fetchone()[0]
        free = db.execute('PRAGMA freelist_count').fetchone()[0]
        if (pages-free)*page < cap - min(cap//8, 65536):
            break
        if not db.execute('DELETE FROM events WHERE id IN (SELECT id FROM events ORDER BY at LIMIT 128)').rowcount:
            break
    db.execute('PRAGMA incremental_vacuum(128)')


class Recorder:
    def __init__(self, folder, *, clock=now, cap=CAP, names=NAMES):
        self.folder, self.clock, self.cap, self.names = Path(folder), clock, cap, names
        self.jobs = queue.Queue(4096)
        self.errors = 0
        self.alarms = {}
        self.external_errors=0
        self.running = set()
        self.aliases = {}
        self.authors = {}
        self.quotes = {}
        self.acks = {}
        self.day = self.key = None
        self.policy_state = None
        self.lock = threading.Lock()
        self.directory_key = None
        self.ready = threading.Event()
        self.thread = threading.Thread(target=self._write, daemon=True, name='qq-counts')
        self.thread.start()

    def _write(self):
        try:
            db = sqlite3.connect(self.folder/'watchdog-router.sqlite3', timeout=0, isolation_level=None)
            db.executescript(SCHEMA.read_text())
            page=db.execute('PRAGMA page_size').fetchone()[0]
            db.execute(f'PRAGMA max_page_count={max(8,self.cap//page)}')
            db.executescript('CREATE TABLE IF NOT EXISTS aliases(digest TEXT PRIMARY KEY, alias TEXT UNIQUE);'
                             'CREATE TABLE IF NOT EXISTS local_key(k BLOB);')
            db.execute('INSERT INTO local_key SELECT randomblob(32) WHERE NOT EXISTS(SELECT 1 FROM local_key)')
            self.directory_key = db.execute('SELECT k FROM local_key').fetchone()[0]
            self.aliases = dict(db.execute('SELECT digest,alias FROM aliases'))
            trim(db,self.clock(),self.cap)
        except (OSError, sqlite3.Error):
            self.errors += 1
            db = None
        finally:
            self.ready.set()
        writes = 0
        while True:
            job = self.jobs.get()
            try:
                if job is None:
                    return
                if db is None:
                    self.errors += 1
                    continue
                if job[0]=='alias':
                    db.execute('INSERT OR IGNORE INTO aliases VALUES(?,?)',job[1:])
                else:
                    db.execute('INSERT OR REPLACE INTO events VALUES(?,?,?,?,?)',job)
                writes += 1
                if writes % 64 == 0 or job[1]=='sample':
                    trim(db,self.clock(),self.cap)
            except (OSError, sqlite3.Error):
                self.errors += 1
            finally:
                self.jobs.task_done()
                if job is None and db is not None:
                    db.close()

    def put(self, job):
        try:
            self.jobs.put_nowait(job)
        except queue.Full:
            self.errors += 1

    def alias(self, group):
        if self.directory_key is None:
            return None
        digest = hmac.digest(self.directory_key,str(group).encode(),'sha256').hex()
        with self.lock:
            if digest not in self.aliases:
                self.aliases[digest] = 'G'+str(len(self.aliases)+1)
                self.put(('alias',digest,self.aliases[digest]))
            return self.aliases[digest]

    def row(self, kind, grp, data, *, key=None, at=None):
        self.put((key or uid(),kind,self.clock() if at is None else at,grp,json.dumps(data,separators=(',',':'),allow_nan=False)))

    def receive(self, event, router):
        if event.get('message_type')!='group' or event.get('post_type') not in ('message','message_sent'):
            return None
        group, sender = str(event.get('group_id','')), str(event.get('user_id',''))
        if not group.isdecimal() or not sender.isdecimal():
            return None
        policy = router.policy
        grp = self.alias(group)
        if not grp:
            self.errors += 1
            return None
        at = self.clock()
        if self.day != at//DAY:
            self.key, self.day = secrets.token_bytes(32), at//DAY
        segments = event.get('message')
        segments = [s for s in segments if isinstance(s,dict) and isinstance(s.get('data'),dict)] if isinstance(segments,list) else []
        text = ''.join(s['data']['text'] for s in segments if s.get('type')=='text' and isinstance(s['data'].get('text'),str))
        bot=policy['bot_id']
        tier=0 if group not in policy['groups'] else 1 if group in policy.get('listen_groups',()) else 3 if group in policy.get('dsh_groups',()) else 2
        role='bot' if sender==bot else 'owner' if sender==policy['private_peer'] else 'member'
        def open_at(stamp):
            instant = datetime.fromtimestamp(stamp / 1000, timezone.utc)
            return automatic_open(policy, instant, group=group)
        # The window may close between a message and the next scheduled read.
        replay_open = {}
        for minutes in (15, 30):
            width = minutes * 60000
            replay_open[str(minutes)] = open_at((at // width + 1) * width)
        row=dict(id=uid(),at=at,group=grp,tier=tier,in_hours=open_at(at),replay_open=replay_open,owner_window=role=='owner' or router.activity_clock()<router.owner_active_until.get(group,0),
                 sender_role=role,sender_day=hmac.digest(self.key,sender.encode(),'sha256').hex()[:24],
                 chars=len(text),images=sum(s.get('type')=='image' for s in segments),
                 sticker_only=bool(segments) and all(s.get('type') in ('face','mface') or s.get('type')=='text' and all(c.isspace() or unicodedata.category(c) in ('So','Sk','Mn','Cf') for c in str(s['data'].get('text',''))) for s in segments),
                 command=text.lstrip().startswith('/'),mentioned=any(s.get('type')=='at' and str(s['data'].get('qq'))==bot for s in segments),
                 reply_to_bot=False,reply_to_other=False,shadow_checked=True,name_shadow=shadow(text,self.names),group_busy=grp in self.running,burst=None,outcome=None,turn=None)
        mid=str(event.get('message_id',''))
        self.remember_author(group,mid,role)
        quote=next((str(s['data'].get('id')) for s in segments if s.get('type')=='reply'),None)
        if quote:
            self.quotes[row['id']]=quote
            if len(self.quotes)>4096: self.quotes.pop(next(iter(self.quotes)))
            author=self.authors.get((group,quote))
            row['reply_to_bot']=None if author is None else author=='bot'
            row['reply_to_other']=None if author is None else author!='bot'
        self.save(row)
        return row

    def remember_author(self,group,mid,role):
        self.authors[(group,mid)]=role
        if len(self.authors)>4096: self.authors.pop(next(iter(self.authors)))

    def sending(self,echo,group,segments):
        ctx=CURRENT.get() or {}
        chars=sum(len(s['data']['text']) for s in segments if s.get('type')=='text')
        self.acks[echo]=(self.alias(group),str(group),ctx.get('turn'),ctx.get('kind','fixed_reply'),chars)
        if len(self.acks)>4096:
            self.acks.pop(next(iter(self.acks)))
            self.errors+=1

    def ack(self,event):
        entry=self.acks.pop(event.get('echo'),None)
        if entry and event.get('retcode')==0:
            alias,group,turn,kind,chars=entry
            self.remember_author(group,str((event.get('data') or {}).get('message_id')),'bot')
            self.row('outbound',alias,dict(turn=turn,kind=kind,chars=chars))

    def save(self, row):
        self.row('message',row['group'],row,key=row['id'],at=row['at'])

    def change(self, code, grp=None):
        data = {'code': code}
        if code == 'router_start':
            data['shadow_checked'] = True
        self.row('change',grp,data)

    def group_change(self, code, group):
        self.change(code, self.alias(group))

    def policy(self, p):
        values = {}
        for group in p['groups']:
            tier = 1 if group in p.get('listen_groups', ()) else 3 if group in p.get('dsh_groups', ()) else 2
            choice = group_choice(p, group)
            hours = (choice, p.get('automatic_hours') if choice == 'default' else None)
            values[self.alias(group)] = (tier, p.get('group_talkativeness', {}).get(group, 'normal'), hours)
        current=(p.get('revision',0),values)
        if self.policy_state is not None and self.policy_state!=current:
            rev, old=self.policy_state
            if rev!=current[0]: self.change('policy_revision')
            for group in old.keys()|values.keys():
                a,b=old.get(group,(0,'normal', None)),values.get(group,(0,'normal', None))
                if a[0]!=b[0]: self.change('tier',group)
                if a[1]!=b[1]: self.change('talkativeness',group)
                if a[0] and b[0] and a[2]!=b[2]: self.change('hours',group)
        self.policy_state=current

    def status(self):
        return {'recording_errors':self.errors+self.external_errors,'alarms':dict(self.alarms)}

    def close(self):
        self.jobs.put(None)
        self.thread.join(3)


def finish(prepared, code):
    for row in getattr(prepared,'wd_rows',()):
        row['outcome']=code
        prepared.wd.save(row)


def delivery_kind(text,host,reset):
    if text==reset: return 'reset_reply'
    if text.startswith('auto reviewer rejection:'): return 'rejection_notice'
    return {'System busy, please wait.':'system_busy','Timed out. Please try again.':'timed_out',
            'DSH route unavailable. Ask the owner to check the connection.':'route_unavailable',
            'DSH handoff could not be confirmed. No automatic retry was made.':'handoff_unconfirmed'}.get(text,'fixed_reply' if host else 'reply')


def resolved_quote(mid,bot):
    ctx=CURRENT.get()
    if not ctx or not ctx.get('watch'): return
    for row in ctx['rows']:
        if ctx['watch'].quotes.get(row['id'])==mid:
            row.update(reply_to_bot=bot,reply_to_other=not bot)
            ctx['watch'].save(row)


def dispatch(p,request):
    rows=getattr(p,'wd_rows',())
    if not rows: return
    ctx=CURRENT.get()
    at=p.wd.clock()
    turn=uid()
    kind='ambient' if p.automatic else 'owner' if rows[0]['sender_role']=='owner' else 'addressed'
    group=rows[0]['group']
    request['watchdog']={'turn':turn,'group':group,'kind':kind}
    ctx['turn']=turn
    for row in rows:
        row['turn']=turn
        p.wd.save(row)
    p.wd_turn=dict(turn=turn,group=group,kind=kind,messages=len(rows),senders=len(set(getattr(p,'batch_senders',[p.sender]))),
                   first_msg_at=min(r['at'] for r in rows),burst_closed_at=getattr(p,'wd_closed',p.wd_queued),
                   queued_at=p.wd_queued,dispatched_at=at,gate_answer=None,gate_answer_at=None,queue_at_start=ctx.get('depth',0))
    p.wd.row('dispatch',group,p.wd_turn,key=turn,at=at)


def gate_answer(p,result):
    t=getattr(p,'wd_turn',None)
    if not t:return
    accepted=result.get('accepted') is True
    code=result.get('code')
    answer='accepted' if accepted else code if code in ('BUSY','DUPLICATE','unconfirmed') else 'error'
    t.update(gate_answer=answer,gate_answer_at=p.wd.clock())
    p.wd.row('dispatch',t['group'],t,key=t['turn'],at=t['dispatched_at'])
    for i,row in enumerate(p.wd_rows):
        row['outcome']=('merged' if i else 'dispatched') if accepted else {'BUSY':'gate_busy_same_group','DUPLICATE':'duplicate','unconfirmed':'handoff_unconfirmed'}.get(answer,'error')
        p.wd.save(row)


def record_stop(folder):
    path=Path(folder)/'watchdog-router.sqlite3'
    if not path.is_file():return
    db=sqlite3.connect(path,timeout=0)
    try:
        last=db.execute("SELECT json_extract(body,'$.code') FROM events WHERE kind='change' AND json_extract(body,'$.code') IN ('router_stop','router_start') ORDER BY at DESC LIMIT 1").fetchone()
        if last==('router_start',):
            db.execute("INSERT INTO events VALUES(?,'change',?,NULL,?)",(uid(),now(),'{"code":"router_stop"}'))
            db.commit()
    finally:db.close()


def outbound(kind):
    context=CURRENT.get()
    if context:
        context['kind']=kind


def read_rows(folder, side, kind=None, since=0):
    path=Path(folder)/('watchdog-'+side+'.sqlite3')
    if not path.is_file(): return []
    db=sqlite3.connect(path.resolve().as_uri()+'?mode=ro',uri=True,timeout=.1)
    try:
        sql='SELECT id,kind,at,grp,body FROM events WHERE at>=?'
        args=[since]
        if kind:
            sql+=' AND kind=?'
            args.append(kind)
        return [(i,k,t,g,json.loads(body)) for i,k,t,g,body in db.execute(sql+' ORDER BY at,id',args)]
    finally:
        db.close()


def gpu_sample():
    reply=subprocess.run(['nvidia-smi','--query-gpu=utilization.gpu,memory.used,power.draw','--format=csv,noheader,nounits'],
                         capture_output=True,text=True,timeout=2,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    rows=[[float(v) if v.strip() not in ('[N/A]','N/A') else None for v in line.split(',')] for line in reply.stdout.splitlines()]
    return [row for row in rows if len(row)==3 and all(v is None or math.isfinite(v) for v in row)]


def get_json(url):
    from chat_router import NoRedirect
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    with opener.open(url,timeout=1.5) as response:
        return json.loads(response.read(2_000_000))


def strata_sample(url):
    raw=get_json(url+'/metrics')
    live=raw.get('live',{})
    return {k:live[k] for k in ('queued','prompt_tokens','generated','tok_s','prefill_tok_s_mean')
            if type(live.get(k)) in (int,float) and math.isfinite(live[k])}


if __name__=='__main__':
    import argparse
    p=argparse.ArgumentParser();p.add_argument('--record-stop',required=True,type=Path)
    try:record_stop(p.parse_args().record_stop)
    except (sqlite3.Error,OSError):pass  # Diagnostic failure must not change Stop.
