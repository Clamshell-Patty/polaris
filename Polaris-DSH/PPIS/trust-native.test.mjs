import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {registerGuess,commitGuesses} from './guess.mjs';import {registerDraft} from './draft.mjs';import {defaultTrust,trustAreas,guessPairs} from './trust.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'trust-native-')),dir=path.join(root,'.private/ppis');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'learning-settings.json'),JSON.stringify({enabled:true,guessFirst:true,draftAnswer:true}));
fs.mkdirSync(path.join(root,'.private/config'),{recursive:true});
fs.writeFileSync(path.join(root,'.private/config/local.json'),JSON.stringify({values:{lockedTrustAreas:['Lab equipment']}}));
const settings=defaultTrust(root);settings.enabled=true;settings.areas[trustAreas[0]].level='say';fs.writeFileSync(path.join(dir,'trust-settings.json'),JSON.stringify(settings));
const hooks={},session={id:'synthetic-owner',header:{},seq:0,eventAt:()=>null,requestHeader:()=>({config:{provider:'fixture',model:'fixture'}})};
const ctx={on:(n,f)=>hooks[n]=f,llm:{registration:()=>({adapter:{current:()=>({}),modelOf:()=>({baseUrl:'http://127.0.0.1'})}})}};
let area=trustAreas[0];registerGuess(ctx,{root,predict:async(_o,qs)=>qs.map(q=>({id:q.id,classification:'choice',area,guess:q.multi_select?[0,1]:0,confidence:.8}))});
const q=(text='Choose a format?',multi=false)=>({id:'q',question:text,options:[{label:'A'},{label:'B'}],multi_select:multi});
const ex=(question,id)=>({name:'ask_user_question',arguments:{questions:[question]},callId:id,signal:new AbortController().signal,agent:{session}});
try{
 for await(const _ of hooks['llm/stream']({sessionId:session.id,provider:'fixture',model:'fixture',messages:[]},async function*(){})){}
 const call=ex(q('x'.repeat(1990),true),'shown');const result={value:{pending:true}};
 assert.equal(await hooks['tools/execute'](call,async()=>{assert(call.arguments.questions[0].question.includes('Polaris predicts: A + B'));return result;}),result);
 const incoming={source:{kind:'user-question-reply',callId:'shown',outcome:'answered'},content:[{type:'text',text:JSON.stringify({questions:call.arguments.questions,answers:[{id:'q',selected:['A','B']}]})}]};
 const late=await hooks['agent/pre-step']({agent:{session},messages:[incoming]},async()=>({kind:'enter',messages:[incoming]}));assert.equal(late.messages.length,2);assert.equal(guessPairs(root)[0].commit.blind,false);assert.equal(guessPairs(root)[0].answer.correct,true);
 area='Spending';const hidden=ex(q('Choose another format?'),'hidden');await hooks['tools/execute'](hidden,async()=>{assert.equal(hidden.arguments.questions[0].question,'Choose another format?');return {value:{answers:[{id:'q',selected:['A']}]}};});assert(guessPairs(root).some(p=>p.commit.blind===true));
 area='Lab equipment';const off=ex(q('Choose a lab format?'),'off');const count=guessPairs(root).length;await hooks['tools/execute'](off,async()=>({value:{answers:[]}}));assert.equal(guessPairs(root).length,count);
 let tool;registerDraft({...ctx,tools:{register:t=>tool=t}},{root});await assert.rejects(tool.execute({question:'Synthetic',answer:'A',reason:'Brief',area:'Lab equipment'},ex(q(),'draft')),/Off/);assert(!fs.existsSync(path.join(root,'.private/learning-pilot/drafts')));
 const remaining=defaultTrust(root);remaining.enabled=true;remaining.areas.Spending.level='off';fs.writeFileSync(path.join(dir,'trust-settings.json'),JSON.stringify(remaining));assert.equal(commitGuesses(root,session,'race',[q('Race')],[{id:'q',classification:'choice',area:'Spending',guess:0,confidence:.5}]).length,0,'current setting wins before commit');
 console.log('PASS native trust Off gates, hidden Ask, shown multi-select before dispatch, long-question delayed reply and settings-change guard. No model calls.');
}finally{fs.rmSync(root,{recursive:true,force:true});}
