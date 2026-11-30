// The gate alone sees native turns, usage, tool execution and confirmed OneBot sends.
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {DatabaseSync} from 'node:sqlite';

const day=86400000, cap=64*1024*1024;
const id=()=>randomUUID().replaceAll('-','');
const validTurn=v=>typeof v==='string' && /^[0-9a-f]{32}$/.test(v);
const validGroup=v=>typeof v==='string' && /^G[1-9]\d*$/.test(v);
if(!isMainThread && workerData?.qqWatchdog){
  let db, insert, count=0, silent=false;
  function write([key,kind,at,group,body]){
    if(!db){
      const connection=new DatabaseSync(path.join(workerData.folder,'watchdog-gate.sqlite3'));
      try{
        connection.exec(fs.readFileSync(new URL('./qq_watchdog.sql',import.meta.url),'utf8'));
        const page=connection.prepare('PRAGMA page_size').get().page_size;
        connection.exec('PRAGMA max_page_count='+Math.floor(cap/page));
        insert=connection.prepare('INSERT OR REPLACE INTO events VALUES(?,?,?,?,?)');
        db=connection;
      }catch(e){connection.close();throw e;}
    }
    insert.run(key,kind,at,group,JSON.stringify(body));
    if(count++%32===0){
      db.prepare('DELETE FROM events WHERE at<?').run(Date.now()-30*day);
      const page=db.prepare('PRAGMA page_size').get().page_size;
      while((db.prepare('PRAGMA page_count').get().page_count-db.prepare('PRAGMA freelist_count').get().freelist_count)*page>cap-65536){
        if(!db.prepare('DELETE FROM events WHERE id IN (SELECT id FROM events ORDER BY at LIMIT 128)').run().changes)break;
      }
      db.exec('PRAGMA incremental_vacuum(128)');
    }
  }
  const check=()=>{
    let stale=true;
    try{stale=Date.now()-fs.statSync(path.join(workerData.folder,'status.json')).mtimeMs>=60000;}catch{}
    if(stale && !silent) {
      try{const at=Date.now();write([id(),'alarm',at,null,{code:'router_silent'}]);}
      catch{parentPort.postMessage({error:1});}
    }
    silent=stale;parentPort.postMessage({silent});
  };
  const timer=setInterval(check,5000);
  const retention=setInterval(()=>{
    try{db?.prepare('DELETE FROM events WHERE at<?').run(Date.now()-30*day);db?.exec('PRAGMA incremental_vacuum(128)');}
    catch{parentPort.postMessage({error:1});}
  },3600000);
  parentPort.on('message',row=>{
    if(row===null){clearInterval(timer);clearInterval(retention);db?.close();parentPort.close();return;}
    try{write(row);parentPort.postMessage({done:1});}
    catch{parentPort.postMessage({done:1,error:1});}
  });
}

export class GateWatch {
  constructor(folder){
    this.active=new Map();this.models=new Map();this.usage=new WeakMap();this.errors=0;this.pending=0;this.silent=false;this.instance=id();
    try{
      this.worker=new Worker(new URL(import.meta.url),{workerData:{qqWatchdog:true,folder},execArgv:[]});
      this.worker.on('error',()=>{this.errors++;this.worker=null;});
      this.worker.on('message',m=>{this.errors+=m.error||0;this.pending-=m.done||0;if('silent' in m)this.silent=m.silent;});
      this.worker.unref();
      this.row('change',null,{code:'gate_restart'});
    }catch{this.errors++;}
  }
  row(kind,group,data,key=id(),at=Date.now()){
    if(!this.worker || this.pending>=4096){this.errors++;return;}
    try{this.worker.postMessage([key,kind,at,group,data]);this.pending++;}catch{this.errors++;}
  }
  save(t){if(t)this.row('native',t.group,t,t.turn,t.started_at);}
  start(meta,following=false){
    if(!validGroup(meta?.group)||!validTurn(meta.turn)||!['owner','addressed','ambient'].includes(meta.kind))return;
    const others=[...this.active.values()].filter(t=>t.group!==meta.group);
    const t={turn:following?id():meta.turn,group:meta.group,parent:following?meta.turn:null,kind:following?'owner':meta.kind,
      started_at:Date.now(),others_at_start:others.length,others_max:others.length,steps:0,tools:{},model:null,
      tokens_in:null,tokens_cached:null,tokens_out:null,tokens_reasoning:null,prompt_refresh:false,
      review_calls:0,review_seconds:0,review_result:null,bubbles:0,reply_chars:0,first_bubble_at:null,last_bubble_at:null,ended_at:null,end:null};
    for(const other of others){other.others_max=Math.max(other.others_max,others.filter(x=>x.group!==other.group).length+1);this.save(other);}
    this.active.set(t.turn,t);this.save(t);return t;
  }
  end(t,reason){
    if(!t)return;
    if(!t.ended_at){t.ended_at=Date.now();this.active.delete(t.turn);}
    if(reason==='revoked' && t.end)return;
    t.end=reason||((t.review_result && t.review_result!=='passed')?'reviewer_blocked':t.bubbles?'replied':'no_reply');
    this.save(t);
  }
  model(group,name){
    if(!validGroup(group)||typeof name!=='string')return;
    if(this.models.has(group)&&this.models.get(group)!==name)this.row('change',group,{code:'group_model'});
    this.models.set(group,name);
  }
  async *stream(stream,t,model){
    if(!t){yield* stream;return;}
    t.steps++;t.model=typeof model==='string'?model:t.model;this.model(t.group,t.model);this.save(t);
    let usage;
    try{for await(const chunk of stream){if(chunk?.type==='usage')usage=chunk.usage;yield chunk;}}
    finally{
      // DSH usage frames are cumulative per request. Count the final snapshot once.
      const totals=this.usage.get(t)??{};
      this.usage.set(t,totals);
      for(const [field,key] of Object.entries({tokens_in:'inputTokens',tokens_cached:'cacheReadTokens',tokens_out:'outputTokens',tokens_reasoning:'reasoningTokens'})){
        const value=totals[field]??={steps:0,sum:0};
        if(Number.isFinite(usage?.[key])){value.steps++;value.sum+=usage[key];}
        t[field]=value.steps===t.steps?value.sum:null;
      }
      this.save(t);
    }
  }
  tool(t,name,ms){
    if(!t || !['qq_public','img-gen-remote'].includes(name))return;
    const stat=t.tools[name]??={count:0,seconds:0};stat.count++;stat.seconds+=ms/1000;this.save(t);
  }
  review(t,diagnostic){
    if(!t)return;
    t.review_calls++;t.review_seconds+=diagnostic.elapsedMs/1000;t.review_result=diagnostic.verdict;this.save(t);
  }
  bubble(t,kind,chars){
    if(!t)return;
    const at=Date.now();t.first_bubble_at??=at;t.last_bubble_at=at;t.bubbles++;t.reply_chars+=chars;
    if(t.ended_at && t.end==='no_reply')t.end=kind==='rejection_notice'?'reviewer_blocked':'replied';
    this.save(t);this.row('bubble',t.group,{turn:t.turn,kind,chars},id(),at);
  }
  status(){return {instance:this.instance,running:[...this.active.values()].map(t=>({turn:t.turn,group:t.group,at:t.started_at})),recording_errors:this.errors,router_silent:this.silent};}
  close(){if(this.worker){this.worker.ref();this.worker.postMessage(null);}}
}
