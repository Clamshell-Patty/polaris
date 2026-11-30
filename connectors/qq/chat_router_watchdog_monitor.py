"""Read-only probes and recording checks run independently of the reply queue."""
import json
from pathlib import Path
import sqlite3
from subprocess import TimeoutExpired
import threading
import time

from chat_router_watchdog import DAY, get_json, gpu_sample, now, read_rows, strata_sample


def faulty(now_ms, running, pending, dispatches, ended, bubbles, status_at, misses, *, stuck_ms=300000, lost_ms=300000, no_end_ms=600000):
    for t in running:
        if now_ms-t['at']>=stuck_ms:
            yield 'stuck_turn',t['group'],t['turn']
    for row in pending:
        if (row['mentioned'] or row['reply_to_bot']) and not row['outcome'] and row['turn'] not in bubbles and now_ms-row['at']>=lost_ms:
            yield 'lost_message',row['group'],row['id']
    for t in dispatches:
        if t['gate_answer'] in (None,'accepted','unconfirmed') and t['turn'] not in ended and now_ms-t['dispatched_at']>=no_end_ms:
            yield 'no_end',t['group'],t['turn']
    if now_ms-status_at>=60000: yield 'router_silent',None,'router'
    if misses>=2: yield 'gate_down',None,'gate'


def pending_checks(folder,at,lost_ms,no_end_ms):
    # Queries return unresolved observations only. A long recording never has to
    # deserialize every healthy message on the sampler's five-second path.
    db=sqlite3.connect((folder/'watchdog-router.sqlite3').resolve().as_uri()+'?mode=ro',uri=True,timeout=.1)
    try:
        gate=folder/'watchdog-gate.sqlite3'
        if gate.is_file():
            db.execute('ATTACH DATABASE ? AS gate',(gate.resolve().as_uri()+'?mode=ro',))
            missing="AND NOT EXISTS(SELECT 1 FROM gate.events n WHERE n.id=e.id AND json_extract(n.body,'$.ended_at') IS NOT NULL)"
            unanswered="AND NOT EXISTS(SELECT 1 FROM gate.events n WHERE n.id=json_extract(e.body,'$.turn') AND json_extract(n.body,'$.bubbles')>0)"
        else:
            missing=unanswered=''
        messages=[json.loads(b) for b, in db.execute("SELECT body FROM events e WHERE kind='message' AND at BETWEEN ? AND ? AND json_extract(body,'$.outcome') IS NULL "+unanswered,(at-30*DAY,at-lost_ms))]
        turns=[json.loads(b) for b, in db.execute("SELECT body FROM events e WHERE kind='dispatch' AND at BETWEEN ? AND ? "+missing,(at-30*DAY,at-no_end_ms))]
        return messages,turns
    finally:
        db.close()


class Monitor:
    def __init__(self,watch,status_file,gate,strata,counts,*,gpu=gpu_sample,metrics=strata_sample,health=get_json):
        self.watch,self.status_file,self.gate,self.strata,self.counts=watch,Path(status_file),gate,strata,counts
        self.gpu,self.metrics,self.health=gpu,metrics,health
        self.stop_event=threading.Event()
        self.active=set()
        self.misses=self.last_sample=self.last_errors=0
        self.cursor=watch.clock()-30*DAY
        self.cursor_key=''
        self.thresholds={'stuck_ms':300000,'lost_ms':300000,'no_end_ms':600000}
        self.thread=threading.Thread(target=self.run,daemon=True,name='qq-watchdog-sampler')

    def tick(self):
        w=self.watch
        at=w.clock()
        try:
            packet=self.health(self.gate+'/health')
            if packet.get('ok') is not True: raise ValueError()
            gate=packet['watchdog']
            running=gate['running']
            w.running={t['group'] for t in running}
            self.misses=0
        except (OSError,ValueError,KeyError,TypeError):
            gate={}; running=[];self.misses+=1
        # The router owns outbound rows. Import gate-confirmed sends with a stable
        # key so a restart between the receipt and import cannot duplicate them.
        gate_file=w.folder/'watchdog-gate.sqlite3'
        if gate_file.is_file():
            try:
                db=sqlite3.connect(gate_file.resolve().as_uri()+'?mode=ro',uri=True,timeout=.15)
                try:
                    incoming=db.execute("SELECT id,kind,at,grp,body FROM events WHERE kind IN ('change','bubble','alarm') AND (at,id)>(?,?) ORDER BY at,id LIMIT 128",(self.cursor,self.cursor_key)).fetchall()
                finally:db.close()
                for key,kind,when,group,body in incoming:
                    w.row('outbound' if kind=='bubble' else kind,group,json.loads(body),key=key,at=when)
                    self.cursor,self.cursor_key=when,key
            except (OSError,ValueError,sqlite3.Error):w.errors+=1
        try: status_at=int(self.status_file.stat().st_mtime*1000)
        except OSError: status_at=at-60000
        try: pending,turns=pending_checks(w.folder,at,self.thresholds['lost_ms'],self.thresholds['no_end_ms'])
        except sqlite3.Error:
            w.errors+=1
            pending,turns=[],[]
        alarms=set(faulty(at,running,pending,turns,set(),set(),status_at,self.misses,**self.thresholds))
        w.external_errors=gate.get('recording_errors',0)
        errors=w.errors+w.external_errors
        if errors!=self.last_errors:
            alarms.add(('recording_error',None,'storage'))
            w.row('alarm',None,{'code':'recording_error','count':max(1,errors-self.last_errors)})
            self.last_errors=errors
        for code,group,key in alarms-self.active:
            # The gate can observe a completely stopped router independently.
            if code not in ('recording_error','router_silent') or code=='router_silent' and not gate.get('router_silent'):
                w.row('alarm',group,{'code':code},key=(code+'-'+key if group else None))
        self.active=alarms
        w.alarms={code:sum(a[0]==code for a in alarms) for code,_,_ in alarms}
        if not running and at-self.last_sample<60000:return
        self.last_sample=at
        try: devices=self.gpu()
        except (OSError,ValueError,TimeoutError,TimeoutExpired):devices=[]
        try: metrics=self.metrics(self.strata)
        except (OSError,ValueError,TypeError):metrics={}
        waiting,bursts=self.counts()
        w.row('sample',None,dict(gpu=devices,strata=metrics,running=len(running),turns=[t['turn'] for t in running],waiting=waiting,bursts=bursts),at=at)

    def run(self):
        due=time.monotonic()
        while not self.stop_event.is_set():
            try:self.tick()
            except Exception:self.watch.errors+=1
            due=max(due+5,time.monotonic())
            self.stop_event.wait(max(0,due-time.monotonic()))

    def start(self):self.thread.start()
