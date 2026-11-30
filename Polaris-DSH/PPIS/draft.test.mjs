import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createUserMessage} from '@deepseek-ai/dsh-llm';
import {registerDraft,draftEnabled,draftAreas} from './draft.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ppis-draft-')),settings=path.join(root,'.private/ppis/learning-settings.json'),dir=path.join(root,'.private/learning-pilot/drafts');
fs.mkdirSync(path.dirname(settings),{recursive:true});
const set=value=>fs.writeFileSync(settings,typeof value==='string'?value:JSON.stringify(value));
const native=[],session={id:'synthetic-owner',header:{},get seq(){return native.length;},eventAt:i=>native[i],requestHeader:()=>({config:{provider:'fixture',model:'fixture'}})};
const message=(v,kind='user')=>createUserMessage({source:{kind},content:[{type:'text',text:v}]});
const add=m=>native.push({type:'user/message',data:m});
let tools=[],hooks={},cloud=false;
const ctx={on:(n,f)=>hooks[n]=f,tools:{register:t=>tools.push(t)},llm:{registration:()=>({adapter:{current:()=>({}),modelOf:()=>({baseUrl:cloud?'https://example.invalid':'http://127.0.0.1:8080/v1'})}})}};
const exec=(callId='call-1',s=session)=>({agent:{session:s},signal:new AbortController().signal,callId});
const args={question:'Choose a compact or detailed report?',answer:'Keep it compact.',reason:'The short option fits this request.',area:draftAreas[1]};
const drafts=()=>fs.readdirSync(dir).filter(n=>/^[a-f0-9]{64}\.json$/.test(n)).map(n=>JSON.parse(fs.readFileSync(path.join(dir,n),'utf8')));
const outcomes=()=>fs.readdirSync(dir).filter(n=>n.endsWith('.outcome.json')).map(n=>JSON.parse(fs.readFileSync(path.join(dir,n),'utf8')));
async function reply(value,{kind='user',append=true,s=session}={}){const m=append?message(value,kind):native.filter(e=>e.type==='user/message').at(-1).data;const decision={kind:'enter',messages:[m]};const got=await hooks['agent/pre-step']({agent:{session:s},messages:[m]},async()=>decision);if(append)add(m);return {got,decision};}
try{
 for(const value of ['null','{',{}, {draftAnswer:false},{enabled:true}]){set(value);assert(!draftEnabled(root));registerDraft(ctx,{root});assert.equal(tools.length,0);assert.deepEqual(hooks,{});}
 set({draftAnswer:true});registerDraft(ctx,{root});assert.equal(tools.length,1);assert(!('outcome' in tools[0].parameters));
 const tool=tools[0];add(message('Draft my answer to this synthetic question.'));
 const rendered=await tool.execute(args,exec());assert(rendered.startsWith('## Answer to send\n\n```\nKeep it compact.\n```\n\n'));assert(rendered.includes('## Why I think so — stays here\n\n'));
 assert.equal(drafts().length,1);assert(!JSON.stringify(drafts()).includes(args.reason));assert.equal(outcomes().length,0);
 assert.equal(await tool.execute(args,exec()),rendered);assert.equal(drafts().length,1);await assert.rejects(tool.execute({...args,answer:'different'},exec()),/different content/);
 assert.equal((await reply('"used"')).got.messages.length,1);assert.equal((await reply('used')).got.messages.length,2);assert.equal(outcomes()[0].outcome,'used');
 const repeat=await reply('rejected');assert.equal(repeat.got,repeat.decision);assert.equal(outcomes().length,1);assert.equal(outcomes()[0].outcome,'used');
 await tool.execute(args,exec('call-2'));const record2=drafts().find(r=>r.callId==='call-2');
 await reply('rejected',{append:false});assert(!outcomes().some(o=>o.id===record2.id),'old owner message cannot settle later draft');
 await reply('edited',{kind:'user-question-reply'});assert.equal(outcomes().length,1);
 await reply('used',{s:{...session,id:'other-chat'}});assert.equal(outcomes().length,1);
 tools=[];hooks={};registerDraft(ctx,{root});await reply('edited');assert.equal(outcomes().length,2,'pending draft survives plugin restart');
 const RealDate=globalThis.Date,frozen=new RealDate().toISOString();globalThis.Date=class extends RealDate{constructor(...a){super(...(a.length?a:[frozen]));}};try{await tool.execute(args,exec('call-3'));await tool.execute(args,exec('call-4'));}finally{globalThis.Date=RealDate;}await reply('rejected');
 assert(outcomes().some(o=>o.id===drafts().find(r=>r.callId==='call-4').id));assert(!outcomes().some(o=>o.id===drafts().find(r=>r.callId==='call-3').id));
 await reply('used');assert.equal(outcomes().length,3,'never fall back to an older pending draft');
 const context={contexts:[{name:'native',text:'unchanged'}]};const on=await hooks['system-prompt/assemble']({}, {agent:{session}},async()=>context);assert.equal(on.contexts[0],context.contexts[0]);assert(on.contexts[1].text.includes('Never send'));
 for(const answer of ['**literal**\n- bullet', '```text\nquoted\n```', '````']){
  const s={...session,id:'fence-fixture'},fence='`'.repeat(Math.max(3,...Array.from(answer.matchAll(/`+/g),m=>m[0].length+1)));
  const value=await tool.execute({...args,answer},exec('fence-'+answer.length,s));
  assert.equal(value,'## Answer to send\n\n'+fence+'\n'+answer+'\n'+fence+'\n\n## Why I think so — stays here\n\n'+args.reason);
 }
 assert(on.contexts[1].text.includes('preserving the fenced code block'));
 for(const s of [{...session,id:'onebot-group-1'},{...session,header:{parentSession:'parent'}},{...session,eventAt:()=>({type:'plugin:polaris/ppis-speaker',data:{speaker:'chatgpt'}})},{...session,eventAt:()=>({type:'user/message',data:{source:{kind:'plugin:dsh-onebot',qq:{kind:'private',chat:'qq:private:1',sender:'qq:1',owner:true}}}})}]){
  await assert.rejects(tool.execute(args,exec('blocked',s)),/private owner/);
  assert.equal(await hooks['system-prompt/assemble']({}, {agent:{session:s}},async()=>context),context);
  const r=await reply('used',{s});assert.equal(r.got,r.decision);
 }
 cloud=true;await assert.rejects(tool.execute(args,exec('cloud')),/loopback/);const ordinary=await reply('ordinary chat');assert.equal(ordinary.got,ordinary.decision);cloud=false;
 set({draftAnswer:false});const count=fs.readdirSync(dir).length;await assert.rejects(tool.execute(args,exec('disabled')),/off/);const off=await reply('used');assert.equal(off.got,off.decision);assert.equal(fs.readdirSync(dir).length,count);assert.equal(await hooks['system-prompt/assemble']({}, {agent:{session}},async()=>context),context);
 set({draftAnswer:true});const bad=path.join(dir,'b'.repeat(64)+'.json');fs.writeFileSync(bad,JSON.stringify({id:'../invalid'}));await assert.rejects(tool.execute(args,exec('corrupt')),/Invalid draft record/);const failed=await reply('used');assert(failed.got.messages.at(-1).content[0].text.includes('could not be recorded'));
 console.log('PASS draft native tool rendering, private gates, no reason duplication, once-only outcomes, restart/replay/latest-draft attribution and off parity. No model calls.');
}finally{fs.rmSync(root,{recursive:true,force:true});}
