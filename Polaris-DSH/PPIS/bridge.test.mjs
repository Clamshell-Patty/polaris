import assert from 'node:assert/strict';
import {Session,appendPluginRecord} from '@deepseek-ai/dsh-session';
import {registerAssembly,requireLocalRoute,projectKey,memoryWritingRule} from './bridge.mjs';
let endpoint='http://127.0.0.1:8080/v1';const hooks={};let calls=0;
const llm={registration:()=>({adapter:{current:()=>({}),modelOf:()=>({baseUrl:endpoint})}})};
const original={variables:{provider:'local',model:'test'},sections:[{name:'native',text:'Keep me'}],contexts:[{name:'existing',text:'Keep me'}],tools:[{name:'native_tool'}]};
const session={id:'test',header:{cwd:process.cwd()},surface:{nodes:[]},seq:1,eventAt:()=>({type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'test'}]}})};
const ctx={llm,on:(name,fn)=>hooks[name]=fn};
const target=Session.create('ppis-test',[],{id:'ppis-test',version:4,isSeeded:false,createdAt:0});
registerAssembly(ctx,{record:(_session,data)=>appendPluginRecord(target,'plugin:polaris/ppis-delivery',data),selection:async()=>({role:'developer'}),call:async(port,op,args)=>{calls++;assert.equal(args.context.role,'developer');assert.equal(args.query,'incoming current prompt');return {records:[{ref:'fixture#1',text:'Data {{example}}',critical:true,interlocutor:'chatgpt'}],retained:{},included:[],omitted:[],coverage:'fixture'};}});
const result=await hooks['system-prompt/assemble'](original,{agent:{session}},async()=>original);
assert.ok(result.contexts.find(c=>c.name==='ppis:delivery').text.includes('When answering who owns something or belongs to a group, distinguish what the record establishes from what you infer. If the relationship is unknown, say so.'));
assert.equal(result.sections,original.sections);assert.equal(result.contexts[0],original.contexts[0]);assert.equal(result.tools,original.tools);assert.equal(original.sections.length,1);
assert.equal(result.contexts[2].interpolate,false);assert.ok(projectKey(process.cwd()).startsWith('p_'));
const update=await hooks['agent/pre-step']({agent:{session},messages:[{source:{kind:'user'},content:[{type:'text',text:'incoming current prompt'}]}]},async()=>({kind:'enter',messages:[]}));assert.match(update.messages[0].content[0].text,/Data \{\{example\}\}/);
hooks['session/event'](session,{type:'step/start',seq:1});
await new Promise(resolve=>queueMicrotask(resolve));
const receipt=target.eventAt(target.seq-1);
assert.equal(receipt.type,'plugin:polaris/ppis-delivery');
assert.equal(receipt.data.sourceSeq,1);
assert.equal(receipt.data.role,'developer');
assert.equal(Object.hasOwn(receipt.data,'persona'),false);
assert.deepEqual(receipt.data.included,[]);
endpoint='https://cloud.invalid/v1';
assert.equal((await hooks['system-prompt/assemble'](original,{agent:{session}},async()=>original)).contexts.length,original.contexts.length);
assert.equal(calls,1);
let dispatched=false;await assert.rejects(async()=>{for await(const x of hooks['llm/stream']({provider:'local',model:'test'},async function*(){dispatched=true;})){} });assert.equal(dispatched,false);
assert.throws(()=>requireLocalRoute({registration:()=>({adapter:{}})},{}));
console.log('PASS: native context/tools preserved, literal memory, effective role, unbound cloud dispatch and unknown adapter blocked before delivery.');

// The endpoint can change between turns. Only freshly prepared public data may
// accompany a native cloud request, irrespective of unrelated private sessions.
{
 const route={provider:'fixture',model:'selectable'};
 const s={...session,requestHeader:()=>({config:route})};
 const h={}, c={llm,sessions:{get:id=>id===s.id?s:undefined},on:(name,fn)=>h[name]=fn};
 let response={records:[],retained:{},publicGroup:true}, selections=0;
 registerAssembly(c,{selection:async()=>{selections++;return {};},moodAllowance:()=>0,
  call:async(_port,_op,body)=>{
   if(endpoint.startsWith('https://')){
    assert.equal(body.context.destination,'cloud');assert.equal(body.context.place,'public');
    assert(!body.context.correction_private);assert(!body.tokenizer_origin);
   }
   return response;
  }});
 const step=()=>h['agent/pre-step']({agent:{session:s},messages:[],modelSelection:route},async()=>({kind:'enter',messages:[]}));
 const send=async(options)=>{let dispatched=false;for await(const _ of h['llm/stream'](options,async function*(){dispatched=true;})){}return dispatched;};
 const request={...route,sessionId:s.id};
 await step();assert.equal(selections,0);assert(await send(request));
 await assert.rejects(send({...request,model:'other'}));
 await assert.rejects(send({...request,sessionId:'unbound'}));
 response={...response,records:[{scope:'owner',text:'unrelated private fixture'}]};
 await assert.rejects(step(),/invalid scope/);
 response={records:[],retained:{},publicGroup:true};
 endpoint='http://127.0.0.1';await step();assert.equal(selections,1);
 endpoint='https://cloud.invalid/v1';await assert.rejects(send(request),/endpoint changed/);
 await step();assert(await send(request));
}
// Q1: deterministic clock formatting and actual pre-step delivery, using no live services.
const {timeNotice,timeSettings}=await import('./bridge.mjs');
const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path');
const privateRoot=fs.mkdtempSync(path.join(os.tmpdir(),'ppis-time-'));
const previousTZ=process.env.TZ;
try{
 assert.match(memoryWritingRule(privateRoot),/language of the conversation/);
 fs.mkdirSync(path.join(privateRoot,'.private/config'),{recursive:true});
 fs.writeFileSync(path.join(privateRoot,'.private/config/local.json'),JSON.stringify({values:{memoryLanguages:{critical:'en',other:'zh'}}}));
 const rule=memoryWritingRule(privateRoot);
 assert.match(rule,/mission-critical memories in English/);assert.match(rule,/non-critical memories in Chinese/);assert.match(rule,/exact tool names/);assert.match(rule,/破防/);
 process.env.TZ='Europe/London';
 const context={destination:'local',interlocutor:'owner'};
 const timed={...session,header:{...session.header,createdAt:Date.parse('2026-11-14T21:00:00Z')}};
 const now=new Date('2026-11-14T23:30:00Z');
 assert.equal(timeNotice(timed,context,true,now).content[0].text,'Local time: 2026-11-14 (Saturday) 23:30 GMT+0; conversation age: 150 min elapsed since creation.');
 assert.match(timeNotice(timed,context,true,new Date('2026-11-15T00:01:00Z')).content[0].text,/2026-11-15 \(Sunday\) 00:01 GMT\+0; conversation age: 181 min/);
 const dst={...timed,header:{createdAt:Date.parse('2026-10-25T00:30:00Z')}};
 assert.match(timeNotice(dst,context,true,new Date('2026-10-25T01:30:00Z')).content[0].text,/01:30 GMT\+0; conversation age: 60 min/);
 for(const start of [undefined,null,NaN,now.getTime()+1])assert.match(timeNotice({...timed,header:{createdAt:start}},context,true,now).content[0].text,/age: unavailable/);
 assert.equal(timeNotice(timed,context,false,now),null);
 for(const other of [{interlocutor:'chatgpt'},{interlocutor:'unknown'},{source_platform:'qq'},{qq_owner:true},{destination:'cloud'}])assert.equal(timeNotice(timed,{...context,...other},true,now),null);
 assert.equal(timeNotice({...timed,id:'onebot-private-123'},context,true,now),null);
 assert.equal(timeSettings(privateRoot),false);
 fs.mkdirSync(path.join(privateRoot,'.private/ppis'),{recursive:true});
 const file=path.join(privateRoot,'.private/ppis/time-awareness.json');
 for(const text of ['{','null','{"enabled":"true"}','{"enabled":false}']){fs.writeFileSync(file,text);assert.equal(timeSettings(privateRoot),false);}
 fs.writeFileSync(file,'{"enabled":true}');assert.equal(timeSettings(privateRoot),true);
 endpoint='http://127.0.0.1:8080/v1';
 const timeHooks={};let enabled=false,assemblyCalls=0;
 registerAssembly({llm,on:(name,fn)=>timeHooks[name]=fn},{timeEnabled:()=>enabled,call:async()=>{assemblyCalls++;return {records:[],retained:{},included:[],omitted:[],coverage:'fixture'};}});
 const decision={kind:'enter',messages:[{fixture:'native message'}]};
 const input={agent:{session:timed},messages:[{source:{kind:'user'},content:[{type:'text',text:'synthetic turn'}]}]};
 await timeHooks['system-prompt/assemble'](original,{agent:input.agent},async()=>original);
 const run=messages=>timeHooks['agent/pre-step']({...input,messages:messages??input.messages},async()=>decision);
 assert.equal(await run(),decision,'off returns the original decision object');
 enabled=true;const delivered=await run();assert.equal(delivered.messages.length,2);assert.equal(delivered.messages[0],decision.messages[0]);assert.equal(delivered.messages[1].source.kind,'ppis-time');
 assert.match(delivered.messages[1].content[0].text,/Local time:/);
 assert.equal(await run([]),decision,'tool continuation adds no clock notice');
 assert.equal(await run([{source:{kind:'plugin:dsh-onebot'},content:[]}]),decision,'even malformed QQ metadata cannot get clock notice');
 const tester={...timed,seq:1,eventAt:()=>({type:'plugin:polaris/ppis-speaker',data:{speaker:'chatgpt'}})};
 await timeHooks['system-prompt/assemble'](original,{agent:{session:tester}},async()=>original);
 assert.equal(await timeHooks['agent/pre-step']({...input,agent:{session:tester}},async()=>decision),decision);
 enabled=false;assert.equal(await run(),decision,'switching back off restores exact old answer');
 assert.equal(assemblyCalls,6,'clock adds no service calls');
 console.log('PASS: local clock/rollover/DST, persisted elapsed age, missing timestamp, owner-only new-turn delivery, off equality and private switch.');
}finally{
 if(previousTZ===undefined)delete process.env.TZ;else process.env.TZ=previousTZ;
 assert.equal(path.dirname(fs.realpathSync(privateRoot)),fs.realpathSync(os.tmpdir()));
 fs.rmSync(privateRoot,{recursive:true,force:true});
}

const {learnedBudget}=await import('./bridge.mjs');
const budgetRoot=fs.mkdtempSync(path.join(os.tmpdir(),'ppis-budget-'));const oldWarn=console.warn;let warnings=0;
try{
 fs.mkdirSync(path.join(budgetRoot,'.private/ppis'),{recursive:true});const file=path.join(budgetRoot,'.private/ppis/learning-settings.json');
 console.warn=()=>warnings++;
 for(const text of ['{','null','{"learnedBudget":3001}','{"learnedBudget":true}','{"learnedBudget":1.5}']){
  fs.writeFileSync(file,text);assert.equal(learnedBudget(budgetRoot,{strict:false}),0);assert.throws(()=>learnedBudget(budgetRoot));
 }
 assert.equal(warnings,1);
 const badHooks={};registerAssembly({llm,on:(n,f)=>badHooks[n]=f},{learnedAllowance:()=>learnedBudget(budgetRoot,{strict:false}),call:async(_p,_o,args)=>{
  assert.equal(args.learned_budget,0);return {records:[{ref:'ordinary#1',text:'Ordinary retained',tier:'always',interlocutor:'owner'}],retained:{},included:[],omitted:[],coverage:'fixture'};
 }});
 endpoint='http://127.0.0.1:8080/v1';await badHooks['system-prompt/assemble'](original,{agent:{session}},async()=>original);
 const delivered=await badHooks['agent/pre-step']({agent:{session},messages:[{source:{kind:'user'},content:[{type:'text',text:'fixture'}]}]},async()=>({kind:'enter',messages:[]}));
 assert.match(delivered.messages[0].content[0].text,/Ordinary retained/);
 fs.writeFileSync(file,'{}');assert.equal(learnedBudget(budgetRoot),3000);
}finally{console.warn=oldWarn;fs.rmSync(budgetRoot,{recursive:true,force:true});}
console.log('PASS: invalid settings preserve live ordinary memory, one warning, strict measurement refusal');

const {previewBudget}=await import('./bridge.mjs');
const previewRoot=fs.mkdtempSync(path.join(os.tmpdir(),'ppis-preview-'));
try{
 fs.mkdirSync(path.join(previewRoot,'.private/ppis'),{recursive:true});const file=path.join(previewRoot,'.private/ppis/learning-settings.json');
 for(const body of ['{','null','{"enabled":true,"previewBudget":501}','{"enabled":true,"previewBudget":true}','{"enabled":true,"previewBudget":null}']){fs.writeFileSync(file,body);assert.equal(previewBudget(previewRoot),0);assert.throws(()=>previewBudget(previewRoot,{strict:true}));}
 fs.writeFileSync(file,'{"enabled":true,"previewBudget":500}');assert.equal(previewBudget(previewRoot),500);
 fs.writeFileSync(file,'{"enabled":false,"previewBudget":500}');assert.equal(previewBudget(previewRoot),0);
 const {peopleBudget}=await import('./bridge.mjs');
 for(const [s,expected] of [[{enabled:true,peopleFactsBudget:700},700],[{enabled:true,peopleFactsBudget:1401},0],[{enabled:false,peopleFactsBudget:1400},0],[{enabled:true},0]]){
  fs.writeFileSync(file,JSON.stringify(s));assert.equal(peopleBudget(previewRoot),expected);
 }
 const hooks={},args=[];registerAssembly({llm,on:(n,f)=>hooks[n]=f},{previewAllowance:()=>500,peopleAllowance:()=>1400,call:async(_p,_o,a)=>{args.push(a);return {records:[{ref:'fixture',preview_lane:true,lane_text:'Memory preview [fixture; owner]\nshort…'}],retained:{}};}});
 endpoint='http://127.0.0.1:8080/v1';
 await hooks['system-prompt/assemble'](original,{agent:{session}},async()=>original);
 const result=await hooks['agent/pre-step']({agent:{session},messages:[{source:{kind:'user'},content:[{type:'text',text:'synthetic'}]}]},async()=>({kind:'enter',messages:[]}));
 assert.equal(args.at(-1).people_budget,1400);assert.equal(args.at(-1).preview_budget,500);assert.match(result.messages[0].content[0].text,/short…/);
 const qq={...session,id:'onebot-group-123'};await hooks['system-prompt/assemble'](original,{agent:{session:qq}},async()=>original);
 await hooks['agent/pre-step']({agent:{session:qq},messages:[{source:{kind:'plugin:dsh-onebot'},content:[{type:'text',text:'synthetic'}]}]},async()=>({kind:'enter',messages:[]}));assert.equal(args.at(-1).preview_budget,undefined);assert.equal(args.at(-1).people_budget,undefined);
}finally{fs.rmSync(previewRoot,{recursive:true,force:true});}
console.log('PASS: bounded preview settings, native delivery and QQ exclusion');

{
 const {roomNotice,fetchRoomAir}=await import('./bridge.mjs');
 const session={id:'fixture-owner',seq:0,header:{},eventAt:()=>null},owner={interlocutor:'owner',destination:'local'},messages=[{source:{kind:'user'}}];
 let calls=0;const row={name:'co2',value:600,unit:'ppm',measured_at_utc:new Date(Date.now()-60000).toISOString(),eligible:true},air=async()=>{calls++;return [row];};
 for(const [s,c,m] of [[session,{...owner,interlocutor:'chatgpt'},messages],[{...session,header:{parentSession:'parent'}},owner,messages],[session,{...owner,source_platform:'qq'},messages],[session,owner,[{source:{kind:'plugin:dsh-onebot'}}]],[session,owner,[]]]){
  assert.equal(await roomNotice(s,c,m,air),null);
 }
 assert.equal(calls,0);
 const notice=await roomNotice(session,owner,messages,air);assert.match(notice.content[0].text,/co2 600 ppm/);
 session.seq=1;session.eventAt=()=>({type:'user/message',data:notice});
 assert.equal(await roomNotice(session,owner,messages,air),null);
 row.measured_at_utc=new Date(Date.now()-1000).toISOString();
 assert.ok(await roomNotice(session,owner,messages,air));
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'room-control-'));
 const server=(await import('node:http')).createServer((req,res)=>{assert.equal(req.method,'POST');assert.equal(req.url,'/api/air-context');assert.equal(req.headers.origin,'http://'+req.headers.host);});
 try{
  await new Promise(done=>server.listen(0,'127.0.0.1',done));fs.mkdirSync(path.join(dir,'control'));
  fs.writeFileSync(path.join(dir,'control/services.mjs'),"export const services=()=>({get:()=>({url:'http://127.0.0.1:"+server.address().port+"'})})");
  assert.deepEqual(await fetchRoomAir(dir),[]);fs.mkdirSync(path.join(dir,'.private/ppis'),{recursive:true});fs.writeFileSync(path.join(dir,'.private/ppis/room-air.json'),'{"enabled":true}');
  let start=Date.now();assert.equal(await roomNotice(session,owner,messages,()=>fetchRoomAir(dir)),null);assert.ok(Date.now()-start<1600);
  server.closeAllConnections();await new Promise(done=>server.close(done));
  assert.equal(await roomNotice(session,owner,messages,()=>fetchRoomAir(dir)),null);
 }finally{server.closeAllConnections();server.close();fs.rmSync(dir,{recursive:true,force:true});}
 console.log('PASS: owner-only air, first-turn delivery, duplicate suppression, new measurement, slow/offline Control.');
}

{
 const {pcNotice}=await import('./bridge.mjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'pc-grant-')),file=path.join(dir,'settings.json');
 try{
  const s={id:'owner',header:{},seq:0},who={destination:'local',interlocutor:'owner'},msg=[{source:{kind:'user'}}],routes=new WeakMap([[s,{provider:'strata-local',model:'fixture'}]]),clock={last:-Infinity};
  const check=(c=who)=>pcNotice(s,c,msg,file,routes,null,clock);
  assert.equal(check(),null);fs.writeFileSync(file,JSON.stringify({enabled:false}));assert.equal(check(),null);
  fs.writeFileSync(file,JSON.stringify({enabled:true}));
  assert.equal(check({...who,source_platform:'qq'}),null);assert.equal(check({...who,interlocutor:'chatgpt'}),null);
  s.header.parentSession='parent';assert.equal(check(),null);delete s.header.parentSession;
  assert.ok(check());assert.equal(check(),null);const key=Symbol.for('polaris.pc-awareness.turn');assert.ok(s[key].active());
  delete s[key]; // next owner turn, still inside the automatic interval
  msg[0].content=[{type:'text',text:'What changed on my desktop since your last look?'}];
  const lastOffer=clock.last;
  assert.equal(check(),null);assert.equal(s[key].manualOnly,true);assert.ok(s[key].active());
  s[key].reserve();assert.equal(clock.last,lastOffer);assert.equal(clock.next,undefined);
  delete s[key];assert.equal(check({...who,interlocutor:'chatgpt'}),null);assert.equal(s[key],undefined);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}

{
 const events=[], handlers={}, s={...session,header:{},get seq(){return events.length;},eventAt:i=>events[i]};
 let every=6, mood=0, persona='fixture';
 let records=[], omitted=0;
 endpoint='http://127.0.0.1:8080/v1';
 registerAssembly({llm,on:(name,fn)=>handlers[name]=fn},{reflectionEvery:()=>every,timeEnabled:()=>false,
  moodAllowance:()=>mood,selection:async()=>({persona}),call:async()=>({records,retained:{},lanes:{mood_diary:{allowance:mood,omitted_count:omitted}}})});
 await handlers['system-prompt/assemble'](original,{agent:{session:s}},async()=>original);
 async function faceRule(){
  const prompt=await handlers['system-prompt/assemble'](original,{agent:{session:s}},async()=>original);
  return prompt.contexts.find(c=>c.name==='ppis:face-continuity')?.text;
 }
 assert.equal(await faceRule(),undefined);
 mood=900;
 assert.match(await faceRule(),/first mood.*kind mood.*write one first-person diary entry before your farewell/);
 persona=null;assert.equal(await faceRule(),undefined);persona='fixture';
 async function firstMood(){
  const msg={source:{kind:'user'},content:[{type:'text',text:'Hello'}]};
  const result=await handlers['agent/pre-step']({agent:{session:s},messages:[msg]},async()=>({kind:'enter',messages:[msg]}));
  return result.messages.some(m=>m.source.kind==='ppis-face-start');
 }
 assert.equal(await firstMood(),true);
 omitted=1;assert.equal(await firstMood(),false);omitted=0;
 records=[{ref:'test#mood',revision:'a',kind:'mood',mood_lane:true,lane_text:'Simulated mood: calm'}];
 assert.equal(await firstMood(),false);records=[];
 mood=0;assert.equal(await firstMood(),false);
 async function turn(kind='user'){
  const msg={source:{kind},content:[{type:'text',text:'fixture'}]}, input={kind:'enter',messages:[msg]};
  const out=await handlers['agent/pre-step']({agent:{session:s},messages:[msg]},async()=>input);
  for(const data of out.messages)events.push({type:'user/message',data});
  return out.messages.find(m=>m.source.kind==='ppis-reflection');
 }
 for(let i=1;i<=12;i++){
  assert.equal(await turn('fixture-notice'),undefined);
  const notice=await turn();assert.equal(Boolean(notice),i%6===0);
  if(notice)assert.ok(!notice.content[0].text.includes('diary'));
 }
 every=0;for(let i=0;i<6;i++)assert.equal(await turn(),undefined);
 every=1;mood=900;assert.match((await turn()).content[0].text,/diary/);
 s.header.parentSession='parent';assert.equal(await faceRule(),undefined);assert.equal(await turn(),undefined);delete s.header.parentSession;
 s.id='onebot-group-123';assert.equal(await faceRule(),undefined);assert.equal(await turn(),undefined);s.id='private-fixture';
 events.push({type:'plugin:polaris/ppis-speaker',data:{speaker:'claude'}});assert.equal(await faceRule(),undefined);assert.equal(await turn(),undefined);
 console.log('PASS: reflection on sixth and twelfth owner messages, off, optional face, child, tester and QQ exclusions');
}
