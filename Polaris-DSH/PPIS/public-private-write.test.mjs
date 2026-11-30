import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {apply} from '../PPIS.mjs';
import {registerAssembly} from './bridge.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'ppis-public-private-'));
fs.mkdirSync(path.join(root,'.private/ppis'),{recursive:true});
fs.writeFileSync(path.join(root,'.private/ppis/service-token'),'synthetic-token');
let tool,guard,body,endpoint='http://127.0.0.1:8080';
const ctx={on:()=>{},tools:{register:t=>tool=t,guard:g=>{guard=g;}},sessionProjections:{stateOf:()=>null},
 llm:{registration:()=>({adapter:{current:()=>({}),modelOf:()=>({baseUrl:endpoint})}})}};
const source={kind:'plugin:dsh-onebot',qq:{kind:'private',chat:'qq:private:456',sender:'qq:456',owner:true}};
const session={id:'onebot-private-456',header:{},seq:1,eventAt:()=>({type:'user/message',data:{source}}),requestHeader:()=>({config:{provider:'fixture',model:'fixture'}})};
const exec={agent:{session},signal:new AbortController().signal,name:'ppis_memory'};
const original=globalThis.fetch;
globalThis.fetch=async(url,opts)=>{assert.equal(new URL(url).pathname,'/public/write');body=JSON.parse(opts.body);return {ok:true,json:async()=>({saved:true,ref:'synthetic#1',revision:'r1'})};};
try{
 apply(ctx,{polarisRoot:root});
 const args={action:'remember',content:'synthetic joke'};
 assert.equal(guard({...exec,arguments:args}),undefined);
 assert.equal(typeof guard({...exec,arguments:{action:'search'}}),'string');
 assert.equal(typeof guard({...exec,name:'ppis_dream',arguments:{action:'start'}}),'string');
 assert.equal(JSON.parse(await tool.execute(args,exec)).saved,true);
 assert.deepEqual(body,{action:'remember',chat:'qq:private:456',text:'synthetic joke'});
 endpoint='https://api.invalid/v1';
 assert.equal(JSON.parse(await tool.execute(args,exec)).saved,true);
 assert.deepEqual(body,{action:'remember',chat:'qq:private:456',text:'synthetic joke'});
 await assert.rejects(tool.execute({...args,scope:'owner'},exec),/Only public memory/);
 await tool.execute({action:'revise',content:'updated',ref:'synthetic#1',revision:'r1'},exec);
 assert.deepEqual(body,{action:'revise',chat:'qq:private:456',text:'updated',ref:'synthetic#1',revision:'r1'});
 await tool.execute({action:'forget',ref:'synthetic#1',revision:'r1'},exec);
 assert.deepEqual(body,{action:'forget',chat:'qq:private:456',ref:'synthetic#1',revision:'r1'});
 const hooks={};let enabled=true;
 registerAssembly({llm:ctx.llm,on:(name,fn)=>hooks[name]=fn},{call:async()=>({}),publicMemoryEnabled:()=>enabled});
 const prompt=Object.freeze({variables:{provider:'fixture',model:'fixture'},contexts:Object.freeze([])});
 const on=await hooks['system-prompt/assemble']({}, {agent:{session}},async()=>prompt);
 assert(on.contexts.some(row=>row.name==='ppis:public-memory'));assert.equal(prompt.contexts.length,0);
 enabled=false;
 const off=await hooks['system-prompt/assemble']({}, {agent:{session}},async()=>prompt);
 assert(!off.contexts.some(row=>row.name==='ppis:public-memory'));
 console.log('QQ private memory tool forwards only the public write actions and transport chat.');
}finally{globalThis.fetch=original;fs.rmSync(root,{recursive:true,force:true});}
