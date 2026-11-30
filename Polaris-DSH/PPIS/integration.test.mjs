import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {apply} from '../PPIS.mjs';
import {registerPrivacy} from './privacy.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ppis-native-test-'));
fs.mkdirSync(path.join(root,'.private/ppis'),{recursive:true});fs.writeFileSync(path.join(root,'.private/ppis/service-token'),'synthetic-test-token');
let tool,outcome='rejected',commits=0,discards=0,reason='',endpoint='http://127.0.0.1:8080/v1';const handlers={};
const session={id:'synthetic',header:{cwd:root},requestHeader:()=>({config:{provider:'fixture',model:'fixture'}})};
const ctx={on:(name,fn)=>handlers[name]=fn,tools:{register:value=>tool=value,guard:()=>{}},sessionProjections:{stateOf:()=>null},
 llm:{registration:()=>({adapter:{current:()=>({}),modelOf:()=>({baseUrl:endpoint})}})},
 approval:{request:async req=>{reason=req.reason;return outcome;}}};
let notebookResults; let notebookFetch;let fixtureLearning={};
let recallContext; let readExtraTags=[];let lastPreview; let readScope="ppis.scope:conversation:synthetic";
const previousFetch=globalThis.fetch;
globalThis.fetch=async(url,options)=>{
 const args=JSON.parse(options.body);const operation=new URL(url).pathname;
 let result;
 if(operation==='/preview')lastPreview=args;
 if(operation==='/preview')result={token:'one-time',base_revision:args.expected_revision,before:null,after:{body:args.body,tags:args.intent.tags,sections:[{sid:"mixed-case"}]}};
 else if(operation==='/commit-approved'){commits++;result={saved:true};}
 else if(operation==='/read')result={revision:'r1',content:{kind:'working',sections:[{sid:'s1',body_sha256:'hash',tags:[readScope,...readExtraTags]},{sid:'mixed-case',body_sha256:'hash',tags:[readScope,...readExtraTags]}]}};
 else if(operation==='/recall'){recallContext=args.context;result={matches:[{ref:'fixture#1',revision:'r1',text:'x'.repeat(160)+'FULL_DETAIL',interlocutor:'owner',...fixtureLearning}],selected:[],coverage:'fixture',...(notebookResults?{notebook_matches:notebookResults}:{})};}
 else if(operation==='/fetch'){recallContext=args.context;result=args.ref.startsWith('imported-notebook#')?{record:notebookFetch??null}:args.ref==='fixture#1'?{record:{ref:args.ref,revision:'r1',text:'FULL_DETAIL'}}:{record:null};}
 else if(operation==='/discard'){discards++;result={discarded:true};}
 else throw Error('Unexpected endpoint');
 return {ok:true,json:async()=>result};
};
try{
 apply(ctx,{polarisRoot:root});
 const exec={agent:{session},signal:new AbortController().signal,callId:'synthetic'};
 const args={action:'create',heading:'Test',content:'Exact synthetic memory',scope:'project'};
 const created=JSON.parse(await tool.execute(args,exec));assert.equal(created.saved,true);assert.equal(created.ref,lastPreview.slug+"#mixed-case");assert.equal(commits,1);assert.equal(discards,1);
 assert.equal(lastPreview.intent.inject,'on_demand');
 // The fixture holds the backend revision constant. Exercise first attempts at the tool boundary.
 const correctionCounts={current:0,stale:0,abbreviated:0,imported:0};
 const messages={};
 for(let i=0;i<12;i++){
  const receipt=JSON.parse(await tool.execute(args,exec));
  const ref=receipt.ref;
  const attempt={action:'correct',ref,revision:'r1',content:'Synthetic replacement'};
  const before=commits;
  await tool.execute(attempt,exec);
  assert.equal(commits,before+1);
  correctionCounts.current++;
  for(const [name,override,expected] of [
   ['stale',{revision:'r0'},/Memory changed/],
   ['abbreviated',{ref:ref.slice(0,13)},/full editable entry ref/],
   ['imported',{ref:'imported-notebook#imp-synthetic'},/Imported notebook entries are read-only/]
  ]){
   await assert.rejects(tool.execute({...attempt,...override},exec),error=>{
    messages[name]=error.message;
    return expected.test(error.message);
   });
   correctionCounts[name]++;
  }
  assert.equal(commits,before+1);
 }
 console.log('Correction cases',correctionCounts,messages);
 commits=1;discards=1;
 // Off ignores new fields, including invalid values, preserving ordinary create.
 await tool.execute({...args,kind:'unknown',confidence:'invalid',evidence:['bad id']},exec);
 assert.equal(lastPreview.body,args.content);assert(!lastPreview.intent.tags.some(t=>t.startsWith('ppis.kind:')));
 const learningFile=path.join(root,'.private/ppis/learning-settings.json');
 fs.writeFileSync(learningFile,JSON.stringify({enabled:true}));
 await tool.execute({...args,kind:'decision_pattern',confidence:'medium',evidence:['fixture-q1','fixture-q2'],dreamRun:'fixture-run'},exec);
 assert(lastPreview.intent.tags.includes('ppis.kind:decision_pattern'));assert(lastPreview.intent.tags.includes('ppis.confidence:medium'));assert(lastPreview.intent.tags.includes('ppis.dream_run:fixture-run'));
 assert.equal(lastPreview.body,args.content+'\n\nEvidence: fixture-q1, fixture-q2');
 await assert.rejects(tool.execute({...args,kind:'unknown'},exec),/Unknown kind/);
 await assert.rejects(tool.execute({...args,kind:'habit',confidence:'certain'},exec),/confidence/);
 await assert.rejects(tool.execute({...args,kind:'habit',evidence:['bad id']},exec),/evidence/);
 const priorKindPreview=lastPreview;
 await tool.execute({...args,kind:'correction',tier:'first_line'},exec);
 assert(lastPreview.intent.tags.includes('ppis.kind:correction'));assert(lastPreview.intent.tags.some(t=>t.startsWith('ppis.correction_at:')));assert.equal(lastPreview.intent.inject,'always');
 for(const change of ['child','tester','qq']){
  session.header.parentSession=change==='child'?'parent':undefined;session.id=change==='qq'?'onebot-private-123':'synthetic';session.seq=change==='tester'?1:0;session.eventAt=()=>({type:'plugin:polaris/ppis-speaker',data:{speaker:'chatgpt'}});
  await assert.rejects(tool.execute({...args,kind:'correction'},exec),/private owner|public memory/i);
 }
 session.header.parentSession=undefined;session.id='synthetic';session.seq=0;session.eventAt=()=>undefined;
 readExtraTags=['ppis.kind:correction'];await tool.execute({action:'correct',ref:'ppis-12345678-1234-1234-1234-123456789abc#s1',revision:'r1',content:'Original synthetic\nRepeated: 2026-11-16'},exec);assert.equal(lastPreview.intent.tags,undefined);assert.equal(lastPreview.intent.inject,undefined);readExtraTags=[];lastPreview=priorKindPreview;
 fixtureLearning={kind:'habit',confidence:'medium',dream_run:'fixture-run'};
 const kindSearch=JSON.parse(await tool.execute({action:'search',query:'fixture',kind:'habit'},exec));assert.equal(recallContext.memory_kind,'habit');assert.equal(kindSearch.matches[0].kind,'habit');assert.equal(kindSearch.matches[0].confidence,'medium');assert.equal(kindSearch.matches[0].dreamRun,'fixture-run');
 fs.writeFileSync(learningFile,JSON.stringify({enabled:false}));
 const offSearch=JSON.parse(await tool.execute({action:'search',query:'fixture',kind:'unknown'},exec));assert.equal(recallContext.memory_kind,undefined);assert.equal(offSearch.matches[0].kind,undefined);fixtureLearning={};
 commits=1;discards=1;

 assert(lastPreview.intent.tags.includes('ppis.interlocutor:owner'));
 session.seq=1;session.eventAt=()=>({type:'plugin:polaris/ppis-speaker',data:{speaker:'chatgpt'}});
 const countBefore=commits;
 await tool.execute({...args,scope:'owner'},exec);
 assert.equal(commits,countBefore+1);
 assert(lastPreview.intent.tags.includes('ppis.scope:interlocutor:chatgpt'));
 assert(lastPreview.intent.tags.includes('ppis.interlocutor:chatgpt'));
 assert(lastPreview.intent.tags.includes('ppis.source_session:synthetic'));
 await assert.rejects(tool.execute({action:'correct',ref:'ppis-00000000-0000-0000-0000-000000000000#s1',revision:'r1',content:'Tester must not rewrite owner'},exec));
 const chatgptCounts={commits,discards};
 for(const tester of ['claude','gemini']){
  session.eventAt=()=>({type:'plugin:polaris/ppis-speaker',data:{speaker:tester}});
  const before=commits;
  await tool.execute({...args,scope:'owner'},exec);
  assert.equal(commits,before+1);
  assert(lastPreview.intent.tags.includes('ppis.scope:interlocutor:'+tester));
  assert(lastPreview.intent.tags.includes('ppis.interlocutor:'+tester));
  assert(!lastPreview.intent.tags.includes('ppis.scope:owner'));
  await assert.rejects(tool.execute({action:'correct',ref:'ppis-00000000-0000-0000-0000-000000000000#s1',revision:'r1',content:'Tester must not rewrite owner'},exec));
  assert(JSON.parse(await tool.execute({action:'search',query:'fixture',interlocutor:tester},exec)));
 }
 await assert.rejects(tool.execute({action:'search',query:'fixture',interlocutor:'agent:claude'},exec),/Invalid participant selector/);
 commits=chatgptCounts.commits;discards=chatgptCounts.discards;
 session.seq=0;session.eventAt=()=>undefined;
 // Return counters to the existing fixture's relative baseline.
 commits--;discards--;

 const baselineCommits=commits,baselineDiscards=discards;
 const selected=JSON.parse(await tool.execute({action:'search',mission:'polaris-wo-002',tool:'playwright'},exec));
 assert.equal(recallContext.mission,'polaris-wo-002');assert.equal(recallContext.tool,'playwright');assert.equal(selected.matches[0].preview.length,120);assert(!JSON.stringify(selected).includes('FULL_DETAIL'));const fetched=JSON.parse(await tool.execute({action:'get',ref:'fixture#1'},exec));assert.equal(fetched.content,'FULL_DETAIL');assert.equal(JSON.parse(await tool.execute({action:'get',ref:'missing#1'},exec)).found,false);
 const plain=JSON.parse(await tool.execute({action:'search'},exec));assert.equal(recallContext.mission,undefined);
 const withoutNotebook=JSON.parse(await tool.execute({action:'search',query:'alpha beta'},exec));
 notebookResults=Array.from({length:8},(_,i)=>({ref:'imported-notebook#note-'+i,revision:1,preview:'n'.repeat(160),
  notebook:{label:'Imported notebook entry from 2026-11-01; original wording, not confirmed current.',name:'Original name',source:'original/file.json#entry',speaker:'not recorded'}}));
 const withNotebook=JSON.parse(await tool.execute({action:'search',query:'alpha beta'},exec));
 assert.equal(withNotebook.notebook_matches.length,6);
 assert(withNotebook.notebook_matches.every(r=>r.preview.length===120));
 const {notebook_matches,...normalOnly}=withNotebook;assert.deepEqual(normalOnly,withoutNotebook);
 const translatedNotebook=JSON.parse(await tool.execute({action:'search',query:'alpha beta',queryTranslation:'fixture translation'},exec));
 assert.equal(translatedNotebook.notebook_matches.length,6);assert.equal(new Set(translatedNotebook.notebook_matches.map(r=>r.ref)).size,6);
 notebookFetch={ref:notebookResults[0].ref,revision:1,text:'Whole original notebook text',source_platform:'imported-notebook',notebook:notebookResults[0].notebook};
 const notebookRead=JSON.parse(await tool.execute({action:'get',ref:notebookFetch.ref},exec));
 assert.equal(notebookRead.content,notebookFetch.text);assert.deepEqual(notebookRead.notebook,notebookFetch.notebook);
 for(const action of ['correct','set_tier'])await assert.rejects(tool.execute({action,ref:notebookFetch.ref,revision:'1',content:'change',tier:'second_line'},exec),/Imported notebook entries are read-only/);
 notebookResults=undefined;notebookFetch=undefined;
 assert.deepEqual(JSON.parse(await tool.execute({action:'search',query:'alpha beta'},exec)),withoutNotebook);
 assert.equal(JSON.parse(await tool.execute({action:'get',ref:'imported-notebook#note-0'},exec)).found,false);

 readExtraTags=['ppis.mission:polaris-wo-002','ppis.tool:playwright'];
 const scopedEdit={action:'correct',ref:'ppis-12345678-1234-1234-1234-123456789abc#s1',revision:'r1',content:'Scoped correction'};
 await assert.rejects(tool.execute(scopedEdit,exec),/applicability/);
 await assert.rejects(tool.execute({...scopedEdit,mission:'other',tool:'playwright'},exec),/applicability/);
 await tool.execute({...scopedEdit,mission:'polaris-wo-002',tool:'playwright'},exec);
 assert.equal(lastPreview.intent.tags,undefined);
 readExtraTags=[];

 await tool.execute({...args,mission:'polaris-wo-002',tool:'playwright'},exec);
 assert(lastPreview.intent.tags.includes('ppis.mission:polaris-wo-002'));
 assert(lastPreview.intent.tags.includes('ppis.tool:playwright'));
 for(const invalid of ['', 'Wrong ID', 'x'.repeat(97)])await assert.rejects(tool.execute({...args,mission:invalid},exec));
 await assert.rejects(tool.execute({...args,personaSpecific:true},exec),/No active CMPS persona/);
 fs.mkdirSync(path.join(root,'cmps'),{recursive:true});
 fs.writeFileSync(path.join(root,'cmps/library.mjs'),"export function effectiveSelection(){return {role:'developer',persona:'polaris'}}");
 ctx.sessionProjections.stateOf=(_session,key)=>key==='agentPreset'?'cmps':null;
 await tool.execute({...args,personaSpecific:true,roleSpecific:true},exec);
 assert(lastPreview.intent.tags.includes('ppis.persona:polaris'));assert(lastPreview.intent.tags.includes('ppis.role:developer'));
 ctx.sessionProjections.stateOf=()=>null;
 commits=baselineCommits;discards=baselineDiscards;
 outcome='allowed-once';
 for(const [tier,inject] of Object.entries({mission_critical:'always',first_line:'always',second_line:'on_demand',third_line:'never'})){
  await tool.execute({...args,tier},exec);
  assert.equal(lastPreview.intent.inject,inject);
  assert.equal(lastPreview.intent.tags.includes('ppis.critical'),tier==='mission_critical');
 }
 await tool.execute({...args,emotion:JSON.stringify({kind:'model_simulated',feeling:'curious',circumstances:'Synthetic test'})},exec);
 assert.match(lastPreview.body,/Simulated model interaction state, not an experienced feeling/);
 assert.match(lastPreview.body,/Do not assume this remains current/);
 assert(lastPreview.intent.tags.includes('ppis.emotion:model_simulated'));
 await assert.rejects(tool.execute({...args,emotion:JSON.stringify({kind:'user_inferred',feeling:'frustrated',circumstances:'Test'})},exec));
 const edit={action:'correct',ref:'ppis-12345678-1234-1234-1234-123456789abc#s1',revision:'r1',content:'Corrected synthetic content'};
 await tool.execute(edit,exec);
 assert.equal(lastPreview.expected_revision,'r1');assert.equal(lastPreview.intent.body_sha256,'hash');
 assert.equal(lastPreview.intent.tags,undefined);assert.equal(lastPreview.intent.inject,undefined);
 for(const tier of ['mission_critical','first_line','second_line','third_line']){
  await tool.execute({action:'set_tier',ref:edit.ref,revision:'r1',tier},exec);
  assert.equal(lastPreview.intent.op,'set_tags');assert.equal(lastPreview.body,undefined);
  assert(lastPreview.intent.tags.includes(readScope));
  assert.equal(lastPreview.intent.tags.includes('ppis.critical'),tier==='mission_critical');
 }
 const beforeRejected=commits;
 await assert.rejects(tool.execute({action:'set_tier',ref:edit.ref,revision:'r1',tier:'unknown'},exec));
 await assert.rejects(tool.execute({...edit,revision:'old'},exec));
 await assert.rejects(tool.execute({...edit,tier:'first_line'},exec));
 readScope='ppis.scope:conversation:other';await assert.rejects(tool.execute(edit,exec));
 assert.equal(commits,beforeRejected);
 await tool.execute({action:'set_emotion',emotion:JSON.stringify({kind:'model_simulated',feeling:'focused',circumstances:'Synthetic test'}),ttlMinutes:10},exec);
 assert.equal(lastPreview.intent.inject,'never');assert(lastPreview.intent.tags.includes('ppis.state:model_simulated'));
 assert(lastPreview.intent.tags.includes('ppis.scope:conversation:synthetic'));
 await assert.rejects(tool.execute({action:'set_emotion',emotion:'{}',ttlMinutes:0},exec));
 await tool.execute({action:'set_emotion',emotion:JSON.stringify({kind:'user_reported',feeling:'calm',circumstances:'Test'})},exec);
 assert(lastPreview.intent.tags.includes('ppis.state:user_reported'));
 await assert.rejects(tool.execute({action:'set_emotion',emotion:JSON.stringify({kind:'user_inferred',feeling:'calm',circumstances:'Test'})},exec));
 await tool.execute({action:'set_emotion',emotion:JSON.stringify({kind:'user_inferred',feeling:'calm',circumstances:'Test',confidence:0.4})},exec);
 assert(lastPreview.intent.tags.includes('ppis.state:user_inferred'));

 const saved=commits;
 // Every route into or out of critical authority, including rewrites, asks.
 readScope='ppis.scope:conversation:synthetic';
 for(const operation of [
  {...args,tier:'mission_critical'},
  {action:'set_tier',ref:edit.ref,revision:'r1',tier:'mission_critical'},
  {action:'set_tier',ref:edit.ref,revision:'r1',tier:'second_line'},
  edit]){
  readExtraTags=operation===edit||operation.tier==='second_line'?['ppis.critical']:[];
  for(const denied of ['rejected','cancelled','unavailable']){
   outcome=denied;reason='';const before=commits,discarded=discards;
   await assert.rejects(tool.execute(operation,exec),/not approved/);
   assert.equal(commits,before);assert.equal(discards,discarded+1);
   assert.match(reason,/exact Mission Critical memory change/);
  }
  outcome='allowed-once';const before=commits;
  await tool.execute(operation,exec);assert.equal(commits,before+1);
 }
 readExtraTags=[];
 const approvedCount=commits;
 ctx.approval.request=async()=>{throw Error('Ordinary memory must not request approval');};
 await tool.execute(args,exec);await tool.execute(edit,exec);
 assert.equal(commits,approvedCount+2);
 const abort=new AbortController(),beforeAbort=commits;
 ctx.approval.request=async()=>{abort.abort();return 'allowed-once';};
 await assert.rejects(tool.execute({...args,tier:'mission_critical'},{...exec,signal:abort.signal}));
 assert.equal(commits,beforeAbort);
 delete ctx.approval;
 await assert.rejects(tool.execute({...args,tier:'mission_critical'},exec),/requires native manual approval/);
 assert.equal(commits,beforeAbort);
 const finalSaved=commits;
 await assert.rejects(tool.execute({...args,tier:'invalid'},exec));assert.equal(commits,finalSaved);
 const guard={};registerPrivacy({...ctx,on:(name,fn)=>guard[name]=fn},root);
 endpoint='https://remote.invalid/v1';let sent=false;
 await assert.rejects(async()=>{for await(const part of guard['llm/stream']({provider:'fixture',model:'fixture'},async function*(){sent=true;})){} });
 assert.equal(sent,false);
 await assert.rejects(tool.execute(args,exec));assert.equal(commits,finalSaved);
 console.log('PASS: Mission Critical create/promote/demote/correct require individual approval; denial/cancellation/unavailable discard without commit; ordinary writes remain automatic; remote guard preserved.');
 // Public scope changes must use an exact manual decision even with a local owner session.
 endpoint='http://127.0.0.1:8080/v1';
 ctx.approval={effectivePolicy:()=> 'ask'};
 let applied=0, discarded=0, approvedReason;
 ctx.approval.request=async request=>{approvedReason=request.reason;return outcome;};
 globalThis.fetch=async(url,options)=>{
  const op=new URL(url).pathname, a=JSON.parse(options.body);
  const replies={'/fetch':{record:{scope:'owner',revision:'r1'}},
   '/scope-preview':{slug:'fixture',token:'move',before:{text:'fixture before'},after:{text:'fixture after'}},
   '/commit-approved':{saved:true},'/discard':{}};
  if(op==='/scope-preview')assert.equal(a.scope,'public');
  if(op==='/commit-approved')applied++;
  if(op==='/discard')discarded++;
  assert(Object.hasOwn(replies,op));
  return {ok:true,json:async()=>replies[op]};
 };
 const move={action:'set_scope',scope:'public',ref:'fixture#1',revision:'r1'};
 outcome='rejected';
 await assert.rejects(tool.execute(move,exec),/declined/);
 assert.equal(applied,0);assert.equal(discarded,1);
 outcome='allowed-once';
 await tool.execute(move,exec);
 assert.match(approvedReason,/fixture before/);assert.match(approvedReason,/fixture after/);
 assert.equal(applied,1);assert.equal(discarded,2);
 ctx.approval.effectivePolicy=()=> 'allow';
 await assert.rejects(tool.execute(move,exec),/manual approval/);
 console.log('Public scope requires exact manual approval in private DSH.');
 let recordScope='public', latestIntent;
 globalThis.fetch=async(url,options)=>{
  const op=new URL(url).pathname,a=JSON.parse(options.body);
  const section={sid:'s1',tags:['ppis.scope:public'],body_sha256:'hash'};
  if(op==='/preview')latestIntent=a.intent;
  const replies={'/fetch':{record:{scope:recordScope,revision:'r1'}},
   '/read':{revision:'r1',content:{sections:[section]}},
   '/preview':{slug:'fixture',token:'edit',after:{sections:[section]}},
   '/commit-approved':{saved:true},'/discard':{}};
  assert(Object.hasOwn(replies,op));return {ok:true,json:async()=>replies[op]};
 };
 const published=JSON.parse(await tool.execute({action:'create',scope:'public',content:'Fixture joke'},exec));
 assert(published.saved);assert.deepEqual(latestIntent.tags,['ppis.scope:public','ppis.source:dsh']);
 const publicEdit={ref:published.ref,revision:'r1'};
 await tool.execute({...publicEdit,action:'revise',content:'Changed joke'},exec);
 assert.equal(latestIntent.op,'replace_section');
 await tool.execute({...publicEdit,action:'forget'},exec);
 assert(latestIntent.tags.includes('ppis.archived'));
 recordScope='owner';
 await assert.rejects(tool.execute({...publicEdit,action:'forget'},exec),/Only public/);

}finally{globalThis.fetch=previousFetch;}


