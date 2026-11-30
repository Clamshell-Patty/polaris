import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {registerAssembly,correctionBudget,memoryUpdate} from './bridge.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'correction-fixture-'));fs.mkdirSync(path.join(root,'.private/ppis'),{recursive:true});
const file=path.join(root,'.private/ppis/learning-settings.json');
try{
 assert.equal(correctionBudget(root),0);
 for(const [value,expected]of [[0,0],[2000,2000],[2001,0],[-1,0],[true,0],['2000',0]]){fs.writeFileSync(file,JSON.stringify({enabled:true,correctionBudget:value}));assert.equal(correctionBudget(root),expected);}
 for(const body of ['broken','null','[]','{"enabled":false,"correctionBudget":2000}']){fs.writeFileSync(file,body);assert.equal(correctionBudget(root),0);}
 const hooks={};let enabled=false,args;
 const llm={registration:()=>({adapter:{current:()=>({}),modelOf:()=>({baseUrl:'http://127.0.0.1'})}})};
 registerAssembly({llm,on:(n,f)=>hooks[n]=f},{correctionEnabled:()=>enabled,correctionAllowance:()=>2000,previewAllowance:()=>0,moodAllowance:()=>0,timeEnabled:()=>false,call:async(_p,_op,a)=>{args=a;return {records:[],retained:{},included:[],omitted:[],coverage:'fixture'};}});
 const session={id:'fixture',header:{},surface:{nodes:[]},seq:0,eventAt:()=>undefined},agent={session},original={variables:{provider:'fixture',model:'fixture'},contexts:[]};
 const assemble=()=>hooks['system-prompt/assemble'](original,{agent},async()=>original);
 const feedback=r=>r.contexts.find(c=>c.name==='ppis:feedback').text;
 const off=feedback(await assemble());enabled=true;assert.match(feedback(await assemble()),/Repeated: YYYY-MM-DD/);
 for(const mode of ['child','tester','qq']){session.header=mode==='child'?{parentSession:'parent'}:{};session.id=mode==='qq'?'onebot-private-123':'fixture';session.seq=mode==='tester'?1:0;session.eventAt=()=>({type:'plugin:polaris/ppis-speaker',data:{speaker:'chatgpt'}});assert.equal(feedback(await assemble()),off);}
 session.header={};session.id='fixture';session.seq=0;session.eventAt=()=>undefined;enabled=false;assert.equal(feedback(await assemble()),off);
 const run=()=>hooks['agent/pre-step']({agent,messages:[{source:{kind:'user'},content:[{type:'text',text:'Synthetic'}]}]},async()=>({kind:'enter',messages:[]}));
 await run();assert.equal(args.correction_budget,2000);session.header.parentSession='parent';await run();assert.equal(args.correction_budget,undefined);
 const row=(ref,rank)=>({ref,text:'Synthetic',tier:'always',critical:false,interlocutor:'owner',kind:'correction',correction_lane:true,correction_rank:rank,lane_text:'Memory ['+ref+']\nSynthetic'});
 const update=memoryUpdate(new Map([['omitted','old']]),{retained:{},records:[row('a',1),row('z',0)]});assert.deepEqual(update.source.entries.map(r=>r.ref),['z','a']);assert.deepEqual(update.source.removed,['omitted']);
 console.log('PASS: correction bounds, private instruction and delivery gates, off equality, ordered updates and withdrawal');
}finally{fs.rmSync(root,{recursive:true,force:true});}
