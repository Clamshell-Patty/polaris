import {projectTimeZone} from '../settings.mjs';
import {speakerOf} from './speaker.mjs';
import {appendPluginRecord} from '@deepseek-ai/dsh-session';
import {createUserMessage} from '@deepseek-ai/dsh-llm';
import {randomUUID} from 'node:crypto';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {requireLocalRoute,projectKey} from './bridge.mjs';
const TITLE='PPIS memory tier review';
const PROMPT='Run the owner-authorized PPIS memory tier review. Call ppis_review run, assess its candidates, and use ppis_memory set_tier with exact ref/revision for justified changes. Preserve Mission Critical and emotional state. Do not change text, scope or privacy. Summarize changes and reasons. Never create or enable schedules during the review.';
const RECEIPT='plugin:polaris/ppis-review';
function receipts(session){const rows=[];for(let i=session.seq-1;i>=0;i--){const e=session.eventAt(i);if(e?.type===RECEIPT){rows.push(e.data);}}return rows;}
const REPORT='ppis-review-report';
const verdicts=new Map([['pass','user_accepted'],['passed','user_accepted'],['通过','user_accepted'],['reject','rejected'],['rejected','rejected'],['不通过','rejected']]);
function ownerChat(session){
 const who=speakerOf(session);
 return !session.header?.parentSession && who.interlocutor==='owner' && !who.source_platform && !/^(onebot-|qq:)/.test(session.id);
}
function reportText(r){
 const dream=r.dream;
 const short=id=>String(id).split('-')[0].slice(0,8);
 const lines=dream?['Dream '+short(dream.runId)+' · '+(dream.items??'unknown')+' items served · '+dream.created+' created · '+dream.corrected+' corrected · '+dream.faded+' dream tier moves.']:[];
 if(dream?.feed){
  const f=dream.feed;
  lines.push('Private saves: '+f.size+' eligible, '+f.offered+' offered, '+f.cited+' cited.'+(f.alert?' Feed empty for '+f.streak+' consecutive completed dreams. Check ppis_dream feed.':''));
 }
 if(dream?.retest){
  const t=dream.retest;
  lines.push('Corrections repeated: '+t.repeated+'/'+t.in_force+' in force; '+t.rewritten+' rewritten. Always shown: '+t.always_chars+'/'+t.allowance+' characters.');
  if(t.longest.length)lines.push('Over allowance. Longest: '+t.longest.join(', '));
  if(t.not_held.length)lines.push('The model does not hold this: '+t.not_held.join(', '));
 }
 lines.push('Review '+short(r.runId)+' · '+r.reviewed+' reviewed in '+r.batches+' batches (model reported '+r.changed+' changes).');
 const audit=r.audit;
 if(audit){
  lines.push('Observed tier moves: '+(audit.moves.map(m=>m.ref+' '+m.from+' → '+m.to).join(', ')||'0')+'.');
  lines.push('Replaced, missing or otherwise unavailable: '+(audit.exceptions.map(e=>e.ref+' ('+e.state+')').join(', ')||'0')+'.');
 }else lines.push('Final candidate check unavailable.');
 if(r.summary)lines.push('Reviewer: '+r.summary.slice(0,350));
 lines.push('Does this run pass? Reply 通过 / 不通过 or pass / reject.');
 return lines.join('\n');
}
export function registerReview(ctx,{call,selection,root,record=(session,data)=>appendPluginRecord(session,RECEIPT,data)}){
 const pending=new WeakMap();
 function awaiting(session){
  if(pending.has(session))return pending.get(session);
  const posted=new Set(), waiting=[];
  for(let i=session.seq-1;i>=0;i--){
   const e=session.eventAt(i);
   if(e.type==='user/message' && e.data.source?.kind===REPORT)posted.add(e.data.source.runId);
   if(e.type===RECEIPT && e.data.reportPending && !posted.has(e.data.runId))waiting.unshift(e.data);
  }
  pending.set(session,waiting);
  return waiting;
 }
 ctx.on('session/event',async(session,event)=>{
  if(event.type!=='turn/end' && !(event.type==='user/message' && event.data.source?.kind==='user'))return;
  // DSH forbids appending from inside synchronous event publication.
  await Promise.resolve();
  if(event.type==='turn/end'){
   const reports=awaiting(session);
   if(!reports.length || !ownerChat(session))return;
   while(reports.length){
    const receipt=reports[0];
    const body=reportText(receipt);
    session.append('user/message',createUserMessage({source:{kind:REPORT,form:'notice',runId:receipt.runId,summary:body.replaceAll('\n',' ')},content:[{type:'text',text:body}]}),{surfaceOp:'append'});
    reports.shift();
   }
  }
  if(event.type!=='user/message'||event.data.source?.kind!=='user'||!ownerChat(session))return;
  const blocks=event.data.content??[];
  const verdict=blocks.length===1 && blocks[0].type==='text' && verdicts.get(blocks[0].text.trim().toLowerCase());
  if(!verdict)return;
  for(let seq=event.seq-1;seq>=0;seq--){
   const prior=session.eventAt(seq);
   if(prior.type===RECEIPT && prior.data.ownerVerdict)return;
   if(prior.type!=='user/message')continue;
   if(prior.data.source?.kind==='user')return;
   if(prior.data.source?.kind===REPORT){
    record(session,{runId:prior.data.source.runId,status:'owner_verdict',ownerVerdict:verdict,sourceSeq:event.seq,at:new Date().toISOString()});return;
   }
  }
 });
 const review=defineTool({name:'ppis_review',description:'Run a PPIS memory tier review now, or enable/disable/check daily model reviews. Interpret requests such as review my memories or turn daily memory review off with this tool. Daily defaults OFF. Enabling uses this native DSH conversation and its model; may use GPU unattended. Manual run works while daily is off. Always call finish after judging candidates, even with zero changes; status includes persistent review receipts. Finish counts are model-reported, not independent proof.',parameters:{action:{type:'string',required:true,enum:['run','finish','enable','disable','status']},runId:{type:'string',description:'Run receipt ID returned by run; required for finish or subsequent batches.'},reviewed:{type:'integer'},changed:{type:'integer'},summary:{type:'string',description:'finish only: concise outcome, including no-change results.'},time:{type:'string',description:'enable only, HH:mm; default 18:00 in the configured time zone.'},offset:{type:'integer',description:'run only, next_offset from previous batch; default 0.'}},output:{schema:{type:'string'},render:(_a,v)=>[{type:'text',text:v}]},async execute(args,exec){
  exec.signal.throwIfAborted();const session=exec.agent?.session;
  if(!session||session.header.parentSession)throw Error('Main DSH session required');
  requireLocalRoute(ctx.llm,session.requestHeader().config);
  if(args.action==='finish'){
   const rows=receipts(session).filter(r=>r.runId===args.runId);
   if(!rows.length||rows.some(r=>r.status==='completed'))throw Error('Unknown or already completed review');
   const fetched=rows.filter(r=>r.status==='candidates_fetched').reduce((n,r)=>n+r.candidates,0);
   if(!Number.isSafeInteger(args.reviewed)||args.reviewed<0||args.reviewed>fetched||!Number.isSafeInteger(args.changed)||args.changed<0||args.changed>args.reviewed||typeof args.summary!=='string'||!args.summary.trim()||args.summary.length>1000)throw Error('Invalid review completion');
   const batches=rows.filter(r=>r.status==='candidates_fetched').reverse();
   const tiers=Object.assign({},...batches.slice().reverse().map(r=>r.tiers??{}));
   let audit=null;
   if(ownerChat(session) && batches.every(r=>r.tiers)){
    const context={destination:'local',conversation:session.id,project:projectKey(session.header.cwd),...await selection(session),...speakerOf(session)};
    try{const checked=await call(3092,'review/check',{context,tiers},exec.signal);
     if(Array.isArray(checked.moves)&&Array.isArray(checked.exceptions))audit=checked;
    }catch{exec.signal.throwIfAborted();}
   }
   const reports=ownerChat(session)?awaiting(session):null;
   const receipt={reportPending:Boolean(reports),dream:batches[0]?.dream??null,batches:batches.length,audit,runId:args.runId,status:'completed',at:new Date().toISOString(),reviewed:args.reviewed,changed:args.changed,summary:args.summary,evidence:'model_reported'};
   record(session,receipt);
   if(reports)reports.push(receipt);
   return JSON.stringify(receipt);
  }
  if(args.action==='run'){
   const offset=args.offset??0;if(!Number.isSafeInteger(offset)||offset<0)throw Error('Invalid review offset');
   const prior=args.runId?receipts(session).filter(r=>r.runId===args.runId):[];
   if((offset>0&&!prior.length)||prior.some(r=>r.status==='completed')||(args.runId&&!prior.length))throw Error('Unknown or completed review run');
   const runId=args.runId||randomUUID();
   const context={destination:'local',conversation:session.id,project:projectKey(session.header.cwd),...await selection(session),...speakerOf(session)};
   const skipDocs=prior.find(r=>r.skipDocs)?.skipDocs??exec.dreamTierDocs??[];
   const result=await call(3092,'review',{context,offset,...(skipDocs.length?{skip_docs:skipDocs}:{})},exec.signal);
   record(session,{runId,status:'candidates_fetched',at:new Date().toISOString(),offset,tiers:Object.fromEntries(result.candidates.map(r=>[r.ref,r.tier])),...(!prior.length && exec.dreamReport?{dream:exec.dreamReport}:{}),...(!prior.length && skipDocs.length?{skipDocs}:{}),candidates:result.candidates.length,total:result.total??null,next_offset:result.next_offset??null});
   return JSON.stringify({...result,runId,instruction:'Judge relevance, durability and redundancy from the provided evidence; no invented usage history. Use ppis_memory set_tier(ref,revision,tier) for justified first_line/second_line/third_line changes. Preserve critical records and emotional state. No deletion, text rewrite or scope/privacy changes. Explain changes. Process next_offset if present, at most 4 batches per invocation; report remaining work. Uncertain candidates keep their tier. Pass runId for further batches. Finally call ppis_review finish with runId, reviewed and changed counts, and a concise summary even when changed=0; incomplete runs remain candidates_fetched, never completed.'});
  }
  const tasks=(await ctx.schedule.list({sessionId:session.id})).filter(t=>t.title===TITLE&&t.prompt===PROMPT);
  if(args.action==='status'){const history=receipts(session);return JSON.stringify({enabled:tasks.length>0,tasks,history:history.slice(0,20).map(({tiers,...r})=>r.status==='completed'?{...r,ownerVerdict:history.find(v=>v.runId===r.runId&&v.ownerVerdict)?.ownerVerdict??null}:r),scope:'this conversation',default:'off'});}
  if(args.action==='disable'){for(const t of tasks)await ctx.schedule.delete({sessionId:session.id,id:t.id},exec.signal);return JSON.stringify({enabled:false,note:'Future schedules removed. Native DSH may retain an already queued review; stop any currently running review separately.'});}
  if(args.action!=='enable')throw Error('Unknown review action');
  if(tasks.length)return JSON.stringify({enabled:true,tasks});
  const time=args.time??'18:00';if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw Error('Time must be HH:mm');
  const task=await ctx.schedule.create(session.id,{title:TITLE,prompt:PROMPT,daily:{time:time+':00',time_zone:projectTimeZone(root)}},exec.signal);
  return JSON.stringify({enabled:true,task});
 }});
 ctx.tools.register(review);
 return async (exec,tierMoves=[],dreamReport)=>JSON.parse(await review.execute({action:'run'},{...exec,dreamReport,dreamTierDocs:[...new Set(tierMoves.map(move=>move.ref.split('#')[0]))]}));
}
