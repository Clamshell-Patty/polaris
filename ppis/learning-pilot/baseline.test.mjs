import assert from 'node:assert/strict';import {split,guessIndex,prompt,recallMetrics,measurementItems,totals,repeatNoise,compareRuns,compareTriples,validateLearningItems,compareDiagnostic,run,hash} from './baseline.mjs';
const row=(id,file,date,answerIndex=0)=>({id,file,date,question:'Which design?',options:['A','B'],answer:answerIndex===null?'A and B':'A',answerIndex});
const rows=[row('a','old','2026-10-01'),row('b','new','2026-11-01'),row('c','new','2026-11-02',null),row('d','owner-reflection','2026-11-03',null)];
const frozen=split(rows);assert.equal(frozen.train.length,1);assert.equal(frozen.exam.length,3);assert.equal(frozen.scored.length,1);assert.equal(frozen.scored[0].id,'b');assert.throws(()=>split([rows[0]]));
assert.throws(()=>split([{...rows[0],answer:'B'},rows[1]]));
for(const v of ['2 because','0','3','',null])assert.equal(guessIndex(v,2),null);assert.equal(guessIndex(' 2 ',2),1);
const messages=prompt({...rows[0],answer:'DO_NOT_LEAK',answerIndex:123},'synthetic memory');assert.ok(!JSON.stringify(messages).includes('DO_NOT_LEAK'));assert.ok(!JSON.stringify(messages).includes('123'));assert.equal(messages[1].content,'synthetic memory');assert.equal(prompt(rows[0]).length,2);
const r=(ref,scope='owner',text='short')=>({ref,scope,text,score:2,tier:'on_demand',critical:false});
const recall={matches:[r('a'),r('b','project:x'),r('c'),{...r('d'),score:0}]},assembled={records:[r('a','owner','x'.repeat(121)),r('b','project:x')]};
assert.deepEqual(recallMetrics(recall,assembled),{correctionDelivered:false,ordinaryPreviewDelivered:true,kindDelivered:false,dreamDelivered:false,ownerMatches:2,ownerMissedByTwoLimit:1,ownerTruncated:1});
assert.deepEqual(recallMetrics({matches:[]},{records:[]}),{correctionDelivered:false,ordinaryPreviewDelivered:false,kindDelivered:false,dreamDelivered:false,ownerMatches:0,ownerMissedByTwoLimit:0,ownerTruncated:0});
console.log('PASS: chronological whole-interview split, answer validation/no leakage, exact scoring, observed owner recall limits and truncation.');

assert.equal(measurementItems({scored:[rows[1]],train:[rows[0],rows[2]]}).length,2);
assert.throws(()=>measurementItems({scored:[rows[0]],train:[rows[0]]}));
const result=(choice,expected)=>({choice,valid:choice!==null,correct:choice!==null&&choice===expected});
const make=()=>({protocol:{measurementVersion:2,splitHash:'synthetic'},summary:{completed:10,total:10,failed:false,storeUnchanged:true,before:{hash:'same'},after:{hash:'same'}},results:Array.from({length:10},(_,i)=>({id:'q'+i,partition:i<5?'heldBack':'openBook',area:'synthetic',expected:0,recall:{kindDelivered:false,dreamDelivered:false},results:{withoutMemory:result(0,0),withMemory:result(1,0)}}))});
const first=make(),second=make();assert.deepEqual(repeatNoise(first,second),{differences:0,passMark:3});
const improve=(r,ids)=>{for(const i of ids)r.results[i].results.withMemory=result(0,0);return r;};
assert.equal(compareRuns(first,second,make()).summary.verdict,'not_reaching_or_used');
assert.equal(compareRuns(first,second,improve(make(),[5,6,7])).summary.verdict,'remembered_not_carried_over');
assert.equal(compareRuns(first,second,improve(make(),[0,1,2,5,6,7])).summary.verdict,'helped');
const drift=make();drift.results[0].results.withoutMemory=result(1,0);assert.equal(compareRuns(first,second,drift).summary.verdict,'void');
const good=improve(make(),[0,1,2]);assert.equal(compareRuns(good,structuredClone(good),improve(make(),[5,6,7])).summary.verdict,'misled');
const noisy=make();noisy.results[0].results.withMemory=result(0,0);assert.equal(repeatNoise(first,noisy).passMark,4);assert.equal(compareRuns(first,noisy,improve(make(),[0,1,2,5,6,7])).summary.verdict,'remembered_not_carried_over');
const invalid=make();invalid.summary.failed=true;assert.throws(()=>repeatNoise(first,invalid));
const changed=make();changed.protocol.splitHash='other';assert.throws(()=>repeatNoise(first,changed));
const moved=make();moved.results[0].id='different';assert.throws(()=>repeatNoise(first,moved));
const dirty=make();dirty.summary.before.hash='different';assert.throws(()=>repeatNoise(first,dirty));
const delivered=recallMetrics({matches:[]},{records:[{kind:'habit',dream_run:'synthetic',scope:'owner',text:'synthetic'}]});assert(delivered.kindDelivered&&delivered.dreamDelivered);
assert.equal(totals(first.results).length,2);
assert(!JSON.stringify(compareRuns(first,second,make()).summary).includes('q0'));
console.log('PASS: learning/held-back lists, area totals, delivery flags, repeat noise, all five verdicts and invalid comparisons');

// Exercise the complete runner with synthetic service replies; no real model or memory access.
const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'baseline-m2-')),fetchBefore=globalThis.fetch,logBefore=console.log;
try{
 const write=(name,value)=>{const f=path.join(tmp,name);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,typeof value==='string'?value:JSON.stringify(value));};
 const bridge="export const peopleBudget=()=>0;export const correctionBudget=()=>0;export const previewBudget=()=>0;export const learnedBudget=()=>3000;export const projectKey=s=>s;export const memoryUpdate=()=>({content:[{type:'text',text:'SYNTHETIC_MEMORY'}]});";
 write('Polaris-DSH/PPIS/bridge.mjs',bridge);write('host/extensions/Polaris-DSH/PPIS/bridge.mjs',bridge);
 write('.private/cmps/settings.json',{role:'fixture',persona:'fixture'});write('.private/ppis/learning-settings.json',{enabled:true});write('.private/token','fixture-token');
 write('config/services.json',{version:1,services:['host-dsh','model-strata','ppis-memory','ppis-assembly'].map(id=>({id,group:'core',owner:'polaris',url:'http://127.0.0.1:1',start:{kind:'manual'},health:{kind:'http',path:'/health',method:'POST',tokenFile:'.private/token'},launch:{cwd:path.join(tmp,'host')}}))});
 const data={scored:[{...rows[1],answer:'ANSWER_SECRET',explanation:'EXPLANATION_SECRET'}],train:[{...rows[0],question:'learning fixture'}],exam:[rows[1]]};write('.private/split.json',{accepted:true,hash:hash(JSON.stringify(data)),data});
 let calls=0;globalThis.fetch=async(url,o)=>{let value;switch(new URL(url).pathname){
 case '/v1/models':value={data:[{id:'synthetic'}]};break;
 case '/documents':value={documents:['fixture']};break;
 case '/read':value={revision:'same',content:{sections:[]}};break;
 case '/assemble':value={records:[{ref:'x',text:'short',scope:'owner',kind:'habit',dream_run:'synthetic'}]};break;
 case '/recall':value={matches:[]};break;
 case '/v1/chat/completions':calls++;assert(!o.body.includes('ANSWER_SECRET'));assert(!o.body.includes('EXPLANATION_SECRET'));value={choices:[{message:{content:'1'},finish_reason:'stop'}]};break;
 default:throw Error('Unexpected request');}return {ok:true,json:async()=>value};};
 console.log=()=>{};await run(tmp,path.join(tmp,'.private/split.json'),path.join(tmp,'.private/result'));
 assert.equal(calls,4);const saved=JSON.parse(fs.readFileSync(path.join(tmp,'.private/result/results.json')));assert.deepEqual(saved.map(r=>r.partition),['heldBack','openBook']);assert(saved.every(r=>r.recall.dreamDelivered));
 const summary=JSON.parse(fs.readFileSync(path.join(tmp,'.private/result/summary.json')));assert(summary.storeUnchanged);assert.equal(summary.byArea.length,2);
 const dreamId='a'.repeat(32);write('.private/learning-pilot/dream-sources.json',{splits:{questionnaire:'split.json'}});
 write('.private/learning-pilot/dream-runs/'+dreamId+'/run.json',{managed:true,items:[{id:'questionnaire:a',question:'learning fixture',answer:'A'}],served:['questionnaire:a']});
 await run(tmp,path.join(tmp,'.private/split.json'),path.join(tmp,'.private/diagnostic'),{dreamRun:dreamId});
 const diagProtocol=JSON.parse(fs.readFileSync(path.join(tmp,'.private/diagnostic/protocol.json')));assert.equal(diagProtocol.mode,'diagnostic');assert.equal(diagProtocol.diagnostic.itemCount,1);assert.equal(calls,8);
}finally{globalThis.fetch=fetchBefore;console.log=logBefore;fs.rmSync(tmp,{recursive:true,force:true});}
console.log('PASS: full runner measures both lists, preserves frozen answers, records delivery and checks unchanged synthetic memory');

const triple=r=>Array.from({length:3},()=>{const x=structuredClone(r);x.protocol.measurementVersion=3;return x;});
const b3=triple(make()),a3=triple(improve(make(),[0,1,2,5,6,7]));
assert.equal(compareTriples(b3,a3).summary.verdict,'helped');
assert.throws(()=>compareTriples(b3.slice(1),a3));
assert.equal(compareTriples(b3,triple(make())).summary.verdict,'not_reaching_or_used');
assert.equal(compareTriples(b3,triple(improve(make(),[5,6,7]))).summary.verdict,'remembered_not_carried_over');
assert.equal(compareTriples(triple(good),triple(improve(make(),[5,6,7]))).summary.verdict,'misled');
const unsteady=structuredClone(a3);unsteady[1].results[0].results.withMemory=result(1,0);
assert.equal(compareTriples(b3,unsteady).summary.areas.heldBack.unsteady,1);
assert.equal(compareTriples(b3,unsteady).summary.gains,2);
unsteady[1].results[1].results.withMemory=result(1,0);
assert.equal(compareTriples(b3,unsteady).summary.verdict,'too_unsteady_to_judge');
unsteady[2].results[0].results.withoutMemory=result(1,0);
assert.equal(compareTriples(b3,unsteady).summary.verdict,'too_unsteady_to_judge');
const changed3=structuredClone(a3);changed3[1].summary.before.hash='changed';assert.throws(()=>compareTriples(b3,changed3));
assert.throws(()=>compareTriples([first,second,first],a3));
console.log('PASS: three-run stability, exclusions, all verdicts, control across six runs and protocol/store refusals');

// M3 defines control as held-back only; K3 explicitly preserves that boundary.
const openControlDrift=structuredClone(a3);
openControlDrift[1].results[9].results.withoutMemory=result(1,0);
assert.equal(compareTriples(b3,openControlDrift).summary.verdict,'helped');
assert.equal(compareTriples(b3,openControlDrift).summary.controlChanged,0);
const heldControlDrift=structuredClone(a3);
heldControlDrift[1].results[0].results.withoutMemory=result(1,0);
assert.equal(compareTriples(b3,heldControlDrift).summary.verdict,'helped');
assert.equal(compareTriples(b3,heldControlDrift).summary.controlUnsteady,1);
for(const run of heldControlDrift)run.results[0].results.withoutMemory=result(1,0);
assert.equal(compareTriples(b3,heldControlDrift).summary.verdict,'void');
const flicker=structuredClone(a3);for(const i of [0,1])flicker[1].results[i].results.withoutMemory=result(1,0);
assert.equal(compareTriples(b3,flicker).summary.verdict,'too_unsteady_to_judge');
console.log('PASS: accepted held-back control scope; open-book variation does not void');

assert.throws(()=>validateLearningItems([{id:'held',question:'secret',answer:'x'}],[{id:'held',question:'secret'}]));
assert.throws(()=>validateLearningItems([{id:'other',question:' SECRET ',answer:'x'}],[{id:'held',question:'secret'}]));
assert.deepEqual(validateLearningItems([{id:'learn',question:'learn only',answer:'A',explanation:'not supplied'}],[{id:'held',question:'secret'}]),[{question:'learn only',answer:'A'}]);
const d3=triple(improve(make(),[0,1,2,5,6,7]));for(const r of d3){r.protocol.mode='diagnostic';for(const row of r.results)row.results.withoutMemory=result(1,0);}
assert.equal(compareDiagnostic(d3).verdict,'lift');assert.throws(()=>compareDiagnostic(d3.slice(1)));
const unstable=structuredClone(d3);for(const i of [0,1])unstable[1].results[i].results.withMemory=result(1,0);
assert.equal(compareDiagnostic(unstable).verdict,'too_unsteady_to_judge');
const mixed=structuredClone(d3);mixed[0].protocol.thinking=true;assert.throws(()=>compareDiagnostic(mixed));
console.log('PASS: diagnostic held-back exclusion, learning-only payload, full runner, stability and protocol guards');

const timingOnly=structuredClone(d3);for(const r of timingOnly)r.protocol.diagnostic={sample:true};assert.throws(()=>compareDiagnostic(timingOnly));

{
const {comparePreviews}=await import('./baseline.mjs');
const prev=triple(make()),next=triple(make());
for(const [group,budget] of [[prev,0],[next,500]])for(const r of group){Object.assign(r.protocol,{mode:'standard',thinking:false,previewBudget:budget,learningSettingsHash:String(budget),learningSettingsWithoutPreviewHash:'same'});r.summary.questionsWithOrdinaryPreview=budget?10:0;}
assert.equal(comparePreviews(prev,next).summary.previewVerdict,'keep');
assert.deepEqual(comparePreviews(prev,next).summary.previewQuestions,{before:[0,0,0],after:[10,10,10]});
const harmed=structuredClone(prev);for(const r of harmed)for(const row of r.results.slice(0,3))row.results.withMemory=result(0,0);
assert.equal(comparePreviews(harmed,next).summary.previewVerdict,'disable');
const drift=structuredClone(next);drift[0].protocol.learningSettingsWithoutPreviewHash='different';assert.throws(()=>comparePreviews(prev,drift));
const mutated=structuredClone(next);mutated[0].summary.before.hash='different';assert.throws(()=>comparePreviews(prev,mutated));
console.log('PASS: preview experiment isolates setting change; exact keep/drop and unrelated settings/store refusal');

}

{
 const {compareCorrections}=await import('./baseline.mjs');const before=triple(make()),after=triple(make());
 for(const [group,budget]of [[before,0],[after,2000]])for(const r of group){Object.assign(r.protocol,{mode:'standard',thinking:false,correctionBudget:budget,learningSettingsHash:String(budget),learningSettingsWithoutPreviewHash:String(budget),learningSettingsWithoutCorrectionHash:'same'});r.summary.questionsWithCorrections=budget?10:0;}
 assert.equal(compareCorrections(before,after).summary.correctionVerdict,'keep');
 const empty=structuredClone(after);empty[0].summary.questionsWithCorrections=0;assert.throws(()=>compareCorrections(before,empty),/delivery required/);
 const drift=structuredClone(after);drift[0].protocol.learningSettingsWithoutCorrectionHash='changed';assert.throws(()=>compareCorrections(before,drift));
 const harmed=structuredClone(before);for(const r of harmed)for(const row of r.results.slice(0,3))row.results.withMemory=result(0,0);assert.equal(compareCorrections(harmed,after).summary.correctionVerdict,'disable');
 console.log('PASS: correction measurement requires delivery, isolates its setting and preserves no-harm/control rules');
}

const correctionMetrics=recallMetrics({matches:[]},{records:[{ref:'fixture',scope:'owner',tier:'on_demand',text:'x'.repeat(200),correction_lane:true}]});assert.equal(correctionMetrics.correctionDelivered,true);assert.equal(correctionMetrics.ordinaryPreviewDelivered,false);assert.equal(correctionMetrics.ownerTruncated,0);

{
 const {comparePeople}=await import('./baseline.mjs');
 const before=triple(make()),after=triple(make());
 for(const [group,budget] of [[before,0],[after,1400]])for(const r of group){
  Object.assign(r.protocol,{peopleBudget:budget,mode:'standard',thinking:false});
  r.results=r.results.filter(x=>x.partition==='heldBack');r.summary.total=r.summary.completed=r.results.length;
 }
 assert.equal(comparePeople(before,after).verdict,'keep');
 for(const r of before)for(const row of r.results.slice(0,3))row.results.withMemory=result(0,0);
 assert.equal(comparePeople(before,after).verdict,'disable');
 after[0].protocol.splitHash='different';assert.throws(()=>comparePeople(before,after));
}
