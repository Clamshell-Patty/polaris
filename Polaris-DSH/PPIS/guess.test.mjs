import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {registerGuess,eligibleQuestions,commitGuesses,settleGuesses} from './guess.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'p6-test-')),settings=path.join(root,'.private/ppis/learning-settings.json');fs.mkdirSync(path.dirname(settings),{recursive:true});
const write=(enabled=true,guessFirst=true)=>fs.writeFileSync(settings,JSON.stringify({enabled,guessFirst}));write();
const events={},session={id:'synthetic-owner',requestHeader:()=>({config:{provider:'local',model:'synthetic'}}),seq:4,header:{},eventAt:()=>undefined};let predictions=0,mode='choice';
const ctx={on:(name,fn)=>events[name]=fn,llm:{registration:()=>({adapter:{current:()=>({}),modelOf:()=>({baseUrl:'http://127.0.0.1'})}})}};
registerGuess(ctx,{root,predict:async(_options,qs)=>{predictions++;return qs.map(q=>({id:q.id,classification:mode,area:'Building things',guess:1,confidence:.6}));}});
const question=(label='Which interface do you prefer?')=>({id:'choice',question:label,options:[{label:'Plain'},{label:'Detailed'}]});
const exec=(q=question(),id='call-1',s=session)=>({name:'ask_user_question',arguments:{questions:[q]},callId:id,signal:new AbortController().signal,agent:{session:s}});
async function capture(){for await(const _ of events['llm/stream']({sessionId:session.id,provider:'local',model:'synthetic',messages:[]},async function*(){})){};}
const answer={isError:false,value:{answers:[{id:'choice',selected:['Detailed']}]},content:[{type:'text',text:'NATIVE_JSON'}]};
try{
 await capture();let dispatched=false;
 const got=await events['tools/execute'](exec(),async()=>{
  dispatched=true;const names=fs.readdirSync(path.join(root,'.private/learning-pilot/live-guesses'));assert.equal(names.length,1);const c=JSON.parse(fs.readFileSync(path.join(root,'.private/learning-pilot/live-guesses',names[0])));assert.equal(c.guess,1);assert(!JSON.stringify(exec().arguments).includes('guess'));return answer;
 });
 assert(dispatched);assert.deepEqual(got.content,answer.content);assert.deepEqual(got.value,answer.value);assert(got.additionalContexts[0].content[0].text.includes('"correct":true'));
 const count=predictions;assert.equal(await events['tools/execute'](exec(question(),'replay'),async()=>answer),answer);assert.equal(predictions,count,'duplicate question must not re-guess after answer');
 for(const q of [question('Is DSH idle?'),question('Did the test pass?')])assert.equal(eligibleQuestions([q]).length,0);
 mode='status';const status=await events['tools/execute'](exec(question('Is the setup ready?'),'status'),async()=>answer);assert.equal(status,answer);mode='choice';
 write(false,true);const offCount=predictions;assert.equal(await events['tools/execute'](exec(question('Choose another style?'),'off'),async()=>answer),answer);assert.equal(predictions,offCount);write();
 for(const s of [{...session,id:'onebot-group-123'},{...session,header:{parentSession:'parent'}},{...session,eventAt:()=>({type:'plugin:polaris/ppis-speaker',data:{speaker:'chatgpt'}})}])assert.equal(await events['tools/execute'](exec(question('Private style?'),'nonowner',s),async()=>answer),answer);
 const lateQ=question('Which layout do you prefer?'),pending={isError:false,value:{pending:true},content:[]};assert.equal(await events['tools/execute'](exec(lateQ,'late'),async()=>pending),pending);
 const incoming={source:{kind:'user-question-reply',callId:'late',outcome:'answered'},content:[{type:'text',text:JSON.stringify({questions:[lateQ],answers:[{id:'choice',selected:['Plain']}]})}]};
 const late=await events['agent/pre-step']({agent:{session},messages:[incoming]},async()=>({kind:'enter',messages:[incoming]}));assert.equal(late.messages.length,2);assert(late.messages[1].content[0].text.includes('"correct":false'));
 const again=await events['agent/pre-step']({agent:{session},messages:[incoming]},async()=>({kind:'enter',messages:[incoming]}));assert.equal(again.messages.length,1);
 const cancel=await events['tools/execute'](exec(question('Which theme do you prefer?'),'cancel'),async()=>({isError:true,content:[]}));assert(cancel.isError);assert(!cancel.additionalContexts);
 const custom=await events['tools/execute'](exec(question('Which font do you prefer?'),'custom'),async()=>({...answer,value:{answers:[{id:'choice',selected:[],custom:'Neither'}]}}));assert(custom.additionalContexts[0].content[0].text.includes('"scored":false'));
 assert.throws(()=>settleGuesses(root,[{id:'bad',committedAt:'2026-11-15',options:['x'],questionId:'x'}],[],new Date('2025-01-01')),/predates/);
 console.log('PASS: commit before dispatch, hidden prediction, native JSON preserved, duplicate refusal, status/off/speaker/QQ/child guards, late/repeated/cancelled/custom answers');
}finally{fs.rmSync(root,{recursive:true,force:true});}

const helperRoot=fs.mkdtempSync(path.join(os.tmpdir(),'p6-helper-'));
try{
 fs.mkdirSync(path.join(helperRoot,'.private/ppis'),{recursive:true});fs.writeFileSync(path.join(helperRoot,'.private/ppis/learning-settings.json'),JSON.stringify({enabled:true,guessFirst:true}));
 const hooks={},s={id:'helper',seq:1,header:{},eventAt:()=>undefined};let drift=false,bad=false,fixtureOutput=null;
 const c={on:(n,f)=>hooks[n]=f,llm:{registration:ctx.llm.registration,stream:async function*(o){assert.deepEqual(o.tools,[]);assert.equal(o.maxTokens,512);assert(!o.sessionId);assert(o.messages.some(m=>JSON.stringify(m).includes('SYNTHETIC_CONTEXT')));if(drift)s.seq++;if(fixtureOutput){yield* fixtureOutput;return;}yield {type:'text-delta',text:bad?'not JSON':JSON.stringify([{id:'choice',classification:'choice',area:'Building things',guess:0,confidence:.5}])};}}};
 registerGuess(c,{root:helperRoot});
 for await(const _ of hooks['llm/stream']({sessionId:'helper',provider:'local',model:'fixture',messages:[{role:'user',content:[{type:'text',text:'SYNTHETIC_CONTEXT'}]}]},async function*(){})){}
 drift=true;assert.equal(await hooks['tools/execute'](exec(question('Choose a window?'),'drift',s),async()=>answer),answer);assert(!fs.existsSync(path.join(helperRoot,'.private/learning-pilot/live-guesses')));
 drift=false;bad=true;assert.equal(await hooks['tools/execute'](exec(question('Choose a window?'),'bad',s),async()=>answer),answer);
 bad=false;const result=await hooks['tools/execute'](exec(question('Choose a window?'),'good',s),async()=>answer);assert(result.additionalContexts);
 const receipts=fs.readFileSync(path.join(helperRoot,'.private/learning-pilot/guess-diagnostics.jsonl'),'utf8').trim().split('\n').map(x=>JSON.parse(x));
 assert(receipts.some(x=>x.stage==='context_changed'&&x.sequenceChanged));assert(receipts.some(x=>x.stage==='prediction_failed'&&x.error==='SyntaxError'));assert(receipts.some(x=>x.stage==='prediction_completed'&&x.committed===1));
 for(const row of receipts)assert(Object.keys(row).every(k=>['at','sessionId','callId','stage','sequenceChanged','error','committed','classifications','output'].includes(k)));
 assert.deepEqual(receipts.find(x=>x.stage==='prediction_failed').output,{textChars:8,reasoningChars:0,finish:'missing',fenced:false,arrayStart:false,arrayEnd:false});
 assert(!JSON.stringify(receipts).includes('SYNTHETIC_CONTEXT'));assert(!JSON.stringify(receipts).includes('Choose a window'));
 for(const [id,chunks,shape] of [
  ['empty',[{type:'reasoning-delta',text:'PRIVATE_REASONING'},{type:'finish',reason:{kind:'max-tokens'}}],{textChars:0,reasoningChars:17,finish:'max-tokens',fenced:false,arrayStart:false,arrayEnd:false}],
  ['fenced',[{type:'text-delta',text:'```json\n[]\n```'},{type:'finish',reason:{kind:'stop'}}],{textChars:14,reasoningChars:0,finish:'stop',fenced:true,arrayStart:false,arrayEnd:false}],
  ['truncated',[{type:'text-delta',text:'[{"id":'},{type:'finish',reason:{kind:'max-tokens'}}],{textChars:7,reasoningChars:0,finish:'max-tokens',fenced:false,arrayStart:true,arrayEnd:false}],
 ]){fixtureOutput=chunks;assert.equal(await hooks['tools/execute'](exec(question('Synthetic '+id),id,s),async()=>answer),answer);const raw=fs.readFileSync(path.join(helperRoot,'.private/learning-pilot/guess-diagnostics.jsonl'),'utf8');const last=JSON.parse(raw.trim().split('\n').at(-1));assert.deepEqual(last.output,shape);assert(!raw.includes('PRIVATE_REASONING'));}
 console.log('PASS: production helper request shape/parser, context preservation, malformed prediction fallback and sequence-drift refusal');
}finally{fs.rmSync(helperRoot,{recursive:true,force:true});}
