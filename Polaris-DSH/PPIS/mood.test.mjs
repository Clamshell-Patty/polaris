import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {apply} from '../PPIS.mjs';
import {moodBudget,faceStart,memoryUpdate} from './bridge.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ppis-mood-'));
fs.mkdirSync(path.join(root,'.private/ppis'),{recursive:true});fs.mkdirSync(path.join(root,'cmps'));
fs.writeFileSync(path.join(root,'.private/ppis/service-token'),'synthetic');
fs.writeFileSync(path.join(root,'cmps/library.mjs'),"export const effectiveSelection=(_r,o)=>({role:'standard',persona:o?.persona??'face-a'});export const publicSelection=()=>({role:'qq-chat',persona:'face-a'});");
const setting=path.join(root,'.private/ppis/learning-settings.json');
fs.writeFileSync(setting,JSON.stringify({enabled:true,moodDiaryBudget:900}));
let tool,face='face-a';const docs=new Map(),pending=new Map();let next=0;
const previous=globalThis.fetch;
globalThis.fetch=async(url,options)=>{
 const a=JSON.parse(options.body),op=new URL(url).pathname;let result;
 if(op==='/read')result=docs.get(a.slug)??{revision:null,content:null};
 else if(op==='/preview'){
  const prior=docs.get(a.slug)??{revision:null,content:null};
  result={token:String(++next),base_revision:prior.revision};pending.set(result.token,{...a,base:prior.revision});
 }else if(op==='/discard'){pending.delete(a.token);result={};}
 else if(op==='/commit-approved'){
  const p=pending.get(a.token),prior=docs.get(p.slug)??{revision:null,content:null};assert.equal(prior.revision,p.base);
  docs.set(p.slug,{revision:String(next),content:{kind:'working',sections:[{sid:'s',body:p.body,body_sha256:'hash',tags:p.intent.tags}]}});result={saved:true};
 }else throw Error('Unexpected synthetic operation '+op);
 return {ok:true,json:async()=>result};
};
const ctx={on:()=>{},tools:{register:t=>tool=t,guard:()=>{}},sessionProjections:{stateOf:(_s,k)=>k==='agentPreset'?'cmps':{override:{persona:face}}},sessions:{get:()=>null},llm:{registration:()=>({adapter:{current:()=>({}),modelOf:()=>({baseUrl:'http://127.0.0.1:8080/v1'})}})}};
const session={id:'synthetic-conversation',header:{cwd:root},seq:0,eventAt:()=>null,requestHeader:()=>({config:{provider:'fixture',model:'fixture'}})};
const exec={agent:{session},signal:new AbortController().signal,callId:'synthetic'};
const args={action:'create',kind:'mood',scope:'owner',personaSpecific:true,heading:'Synthetic',content:'calm'};
try{
 apply(ctx,{polarisRoot:root});
 await assert.rejects(tool.execute({...args,kind:'diary',confidence:'high'},exec),/omit confidence/);
 await assert.rejects(tool.execute({...args,tier:'first_line'},exec),/tier must be omitted or second_line/);
 await assert.rejects(tool.execute({...args,roleSpecific:false},exec),/omit roleSpecific/);
 assert.equal(docs.size,0,'rejected arguments never write');
 await tool.execute(args,exec);assert.equal(docs.size,1);
 await tool.execute({...args,content:'curious'},exec);assert.equal(docs.size,1);assert.equal([...docs.values()][0].content.sections[0].body,'curious');
 const tags=[...docs.values()][0].content.sections[0].tags;assert(tags.includes('ppis.persona:face-a'));assert(tags.some(t=>t.startsWith('ppis.face_at:')));
 tags.push('ppis.critical');await assert.rejects(tool.execute(args,exec),/protected/);tags.pop();
 face='face-b';await tool.execute(args,exec);assert.equal(docs.size,2);
 await tool.execute({...args,kind:'diary',content:'x'.repeat(600)},exec);assert.equal(docs.size,3);
 await assert.rejects(tool.execute({...args,kind:'diary'},exec),/one diary/);
 face='face-a';await assert.rejects(tool.execute({...args,kind:'diary'},exec),/one diary/);
 session.id='another-conversation';await assert.rejects(tool.execute({...args,kind:'diary',content:'x'.repeat(601)},exec),/600/);
 await assert.rejects(tool.execute({...args,personaSpecific:false},exec),/personaSpecific/);
 await assert.rejects(tool.execute({...args,scope:'conversation'},exec),/owner scope/);
 session.id='onebot-private-123';await assert.rejects(tool.execute(args,exec),/private owner|public memory/i);
 session.id='tester';session.seq=1;session.eventAt=()=>({type:'plugin:polaris/ppis-speaker',data:{speaker:'chatgpt'}});await assert.rejects(tool.execute(args,exec),/private owner/);
 session.seq=0;session.header.parentSession='parent';await assert.rejects(tool.execute(args,exec),/private owner/);delete session.header.parentSession;
 for(const value of ['{','null','{"enabled":true,"moodDiaryBudget":901}','{"enabled":true,"moodDiaryBudget":true}','{"enabled":true,"moodDiaryBudget":0}']){
  fs.writeFileSync(setting,value);assert.equal(moodBudget(root),0);await assert.rejects(tool.execute(args,exec),/off/);
 }
 const context={interlocutor:'owner',persona:'face-a'},messages=[{source:{kind:'user'}}];
 assert(faceStart(session,context,messages));
 session.seq=1;session.eventAt=()=>({type:'plugin:polaris/ppis-delivery',data:{faceStart:true}});assert(!faceStart(session,context,messages));
 session.seq=2;session.eventAt=()=>({type:'user/message',data:{source:{kind:'user'}}});assert(!faceStart(session,context,messages));
 session.seq=0;assert(!faceStart(session,{...context,interlocutor:'chatgpt'},messages));assert(!faceStart(session,context,[{source:{kind:'plugin:dsh-onebot'}}]));
 const records=[{ref:'z',text:'mood',mood_lane:true,lane_text:'Simulated mood'},{ref:'y',text:'new',mood_lane:true,lane_text:'Newest diary'},{ref:'a',text:'old',mood_lane:true,lane_text:'Older diary'}];
 const update=memoryUpdate(new Map(),{records,retained:{}}).content[0].text;assert(update.indexOf('Simulated mood')<update.indexOf('Newest diary'));assert(update.indexOf('Newest diary')<update.indexOf('Older diary'));
 console.log('PASS: native tool mood replacement, face isolation, diary once/600, private owner gates, disabled/malformed settings, persisted start guard and delivery order.');
}finally{globalThis.fetch=previous;fs.rmSync(root,{recursive:true,force:true});}
