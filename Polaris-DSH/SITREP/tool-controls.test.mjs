import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {Session} from '@deepseek-ai/dsh-session';import {soundLibrary,installSounds} from './sounds.mjs';import {report} from './report.mjs';import {install,RECORD} from '../SITREP.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sitrep-tool-controls-'));
try{
 let cmd=soundLibrary(dir),s=cmd('state');const act=(action,value)=>s=cmd(action,{revision:s.revision,...value});
 const off={name:'pwsh',enabled:false,text:'CUSTOM PWSH',showFileName:true,audio:{kind:'tone',frequency:880,duration:.2}};
 act('toolSettings',{tool:off});const revision=s.revision;
 const calls=[{name:'pwsh',id:'a',arguments:{}},{name:'read',id:'b',arguments:{path:'polaris-wo-001.md'}}],batch={content:[{type:'text',text:'I am using PowerShell.'}],calls};
 assert.equal(report({...batch,calls:[calls[0]]},'en',120,'auto',s.tools),null);
 const mixed=report(batch,'en',120,'auto',s.tools);assert.equal(mixed.status,'template');assert.ok(!mixed.text.includes('PowerShell')&&!mixed.text.includes('CUSTOM'));assert.ok(mixed.text.includes('polaris w o 001'));
 const handlers={},session=Session.create('tool-controls-test');let runs=0,speech=0;
 install({on:(k,f)=>handlers[k]=f,systemPrompt:{context(){}}},{enabled:{get:()=>true},mode:{get:()=> 'auto'},maxCharacters:{get:()=>120}},{settings:{language:'en',enabled:true},enqueue:async()=>++speech},cmd);
 handlers['session/event'](session,{type:'assistant/message',seq:1,data:{turn:1,step:1,message:{content:calls.map(c=>({...c,type:'tool-call'}))}}});
 const invoke=(call,parent)=>handlers['tools/execute']({...call,callId:call.id,parent,agent:{session},signal:AbortSignal.timeout(5000)},async()=>++runs);
 await invoke(calls[0]);assert.equal(session.snapshotEvents().filter(e=>e.type===RECORD).length,0);assert.equal(speech,0);
 await invoke(calls[1]);assert.equal(speech,1);assert.equal(runs,2);assert.equal(session.snapshotEvents().filter(e=>e.type==='plugin:polaris/tool-sound').length,0);
 act('deleteTool',{name:'read'});assert.ok(!s.catalog.some(t=>t.name==='read'));assert.equal(report(batch,'en',120,'auto',s.tools,s.hiddenTools),null);
 await invoke({id:'nested',name:'read',arguments:{}},{callId:'b'});assert.equal(speech,1);assert.equal(runs,3,'disabled/deleted SitRep never blocks actual tools');
 cmd=soundLibrary(dir);s=cmd('state');assert.ok(s.hiddenTools.includes('read'));assert.equal(s.tools.find(t=>t.name==='pwsh').enabled,false);
 assert.equal(cmd('state').revision,s.revision,'reading settings never discovers tools');assert.throws(()=>cmd('discover',{names:['read']}),/Unknown/);
 act('refreshTools',{names:['read','pwsh','new_tool','read']});assert.equal(s.catalog.filter(t=>t.name==='read').length,1);assert.ok(!s.hiddenTools.includes('read'));assert.ok(!s.tools.some(t=>t.name==='read'));assert.equal(s.tools.find(t=>t.name==='pwsh').enabled,false);assert.ok(s.catalog.some(t=>t.name==='new_tool'));assert.ok(!s.catalog.some(t=>t.name==='model_memory'));
 assert.throws(()=>cmd('deleteTool',{revision,name:'pwsh'}),/changed/);
 console.log('PASS per-tool disable suppresses text/TTS/cues, Auto cannot leak disabled siblings, native tools still execute, delete survives disk reload, manual refresh restores defaults/preserves other overrides and excludes unavailable tools.');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
// Reading state must not call the runtime enumerator. Refresh ignores caller-supplied names.
const routeRoot=fs.mkdtempSync(path.join(os.tmpdir(),'sitrep-route-'));
fs.mkdirSync(path.join(routeRoot,'control'));fs.copyFileSync(new URL('../../control/services.mjs',import.meta.url),path.join(routeRoot,'control/services.mjs'));
fs.mkdirSync(path.join(routeRoot,'config'));fs.writeFileSync(path.join(routeRoot,'config/services.json'),JSON.stringify({version:1,services:[{id:'speech',group:'optional',owner:'polaris',url:null,start:{kind:'in-process'},health:{kind:'in-process'},storage:{stateDir:routeRoot,projectRoot:routeRoot}}]}));
let endpoint,scans=0;installSounds({fetch:{register:r=>endpoint=r.fetch}},()=>{scans++;return ['actual_runtime_tool'];},routeRoot);
const read=await endpoint(new Request('http://localhost/api/polaris/sounds',{method:'POST',body:JSON.stringify({action:'state'})}));assert.equal(read.status,200);assert.equal(scans,0);
// A stale revision prevents persistence; no live library is mutated by this check.
const stale=await endpoint(new Request('http://localhost/api/polaris/sounds',{method:'POST',body:JSON.stringify({action:'refreshTools',value:{revision:'stale',names:['forged']}})}));assert.equal(stale.status,400);assert.equal(scans,1);
console.log('PASS manual runtime enumeration boundary; passive reads perform no discovery.');

fs.rmSync(routeRoot,{recursive:true,force:true});
