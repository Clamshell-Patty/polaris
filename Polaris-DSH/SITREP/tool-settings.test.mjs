import {TOOL_LABELS} from './tool-labels.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import vm from 'node:vm';
import {Session} from '@deepseek-ai/dsh-session';
import {soundLibrary} from './sounds.mjs';import {report,toolReport} from './report.mjs';import {install} from '../SITREP.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sitrep-tool-settings-'));
try{
 let command=soundLibrary(dir),s=command('state');assert.equal(s.catalog.length,Object.keys(TOOL_LABELS).length);assert.deepEqual(s.tools,[]);
 const save=tool=>s=command('toolSettings',{revision:s.revision,tool});
 const pwsh={name:'pwsh',text:'Using {tool}',showFileName:false,audio:{kind:'tone',frequency:880,duration:.2}};
 save(pwsh);assert.throws(()=>command('toolSettings',{revision:'stale',tool:pwsh}),/changed/);
 for(const tool of [{...pwsh,name:'__proto__'},{...pwsh,text:'x\ny'},{...pwsh,audio:{kind:'file',id:'../bad'}},{...pwsh,audio:{kind:'tone',frequency:0,duration:30}}])assert.throws(()=>save(tool));
 command=soundLibrary(dir);s=command('state');assert.deepEqual(s.tools,[pwsh]);
 save({...pwsh,name:'manual_tool',audio:{kind:'none'}});assert.ok(s.catalog.some(t=>t.name==='manual_tool'));
 s=command('refreshTools',{revision:s.revision,names:['observed_tool','pwsh']});assert.throws(()=>command('refreshTools',{revision:'stale',names:['pwsh']}),/changed/);
 assert.ok(s.catalog.find(t=>t.name==='observed_tool').observed);
 s=command('removeTool',{revision:s.revision,name:'manual_tool'});assert.ok(!s.catalog.some(t=>t.name==='manual_tool'));
 s=command('put',{kind:'tool',name:'tone.wav',data:Buffer.from('RIFF fixture').toString('base64')});const id=s.files.at(-1).id;
 save({...pwsh,audio:{kind:'file',id}});assert.throws(()=>command('remove',{revision:s.revision,id}),/assigned/);
 assert.equal(soundLibrary(dir)('audio',{id}).data,Buffer.from('RIFF fixture').toString('base64'));
 const call={name:'read',arguments:JSON.stringify({file_path:'C:/private/polaris-wo-001.md'})};
 assert.equal(toolReport(call,'en',{text:'Reading',showFileName:true}),'Reading — polaris w o 001');
 assert.equal(toolReport(call,'en',{text:'Reading {file}',showFileName:false}),'Reading');
 assert.equal(toolReport(call,'en',{showFileName:false}),'I am reading a document');
 assert.ok(!toolReport({name:'tts_generate_file',arguments:{outputPath:'secret.wav'}},'en',{text:'{function}',showFileName:false}).includes('secret'));
 const batch={content:[{type:'text',text:'Reading secret filename.'}],calls:[call]};
 const hidden=report(batch,'en',120,'auto',[{name:'read',text:'',showFileName:false}]);assert.equal(hidden.status,'template');assert.ok(!hidden.text.includes('secret'));
 const capped=report(batch,'en',40,'minimal',[{name:'read',text:'x'.repeat(300),showFileName:true}]);assert.ok(Array.from(capped.text).length<=40);
 const handlers={},session=Session.create('sitrep-custom-test'),controller=new AbortController();let enabled=true,runs=0;
 install({on:(name,fn)=>handlers[name]=fn,systemPrompt:{context(){}},tools:{schemas:()=>[{name:'new_live_tool'}]}},{enabled:{get:()=>enabled},mode:{get:()=> 'minimal'},maxCharacters:{get:()=>120}},{settings:{language:'en',enabled:false}},command);
 function announce(){handlers['session/event'](session,{type:'assistant/message',seq:1,data:{turn:1,step:1,message:{content:[{type:'tool-call',id:'a',name:'pwsh',arguments:'{}'},{type:'tool-call',id:'b',name:'read',arguments:'{}'}]}}});}
 announce();for(const [callId,name]of [['a','pwsh'],['b','read']])await handlers['tools/execute']({callId,name,arguments:{command:'PRIVATE'},agent:{session},signal:controller.signal},async()=>++runs);
 let sounds=session.snapshotEvents().filter(e=>e.type==='plugin:polaris/tool-sound');assert.equal(sounds.length,1);assert.equal(sounds[0].data.play.id,id);assert.ok(!JSON.stringify(sounds).includes('PRIVATE'));assert.equal(session.deriveMessages().length,0);assert.equal(runs,2);
 assert.ok(!command('state').catalog.some(t=>t.name==='new_live_tool'),'execution does not automatically change the tool list');
 await handlers['tools/execute']({callId:'nested',name:'pwsh',arguments:{},parent:{callId:'b'},agent:{session},signal:controller.signal},async()=>++runs);
 assert.equal(session.snapshotEvents().filter(e=>e.type==='plugin:polaris/tool-sound').length,2);
 enabled=false;announce();await handlers['tools/execute']({callId:'a',name:'pwsh',agent:{session},signal:controller.signal},async()=>++runs);assert.equal(session.snapshotEvents().filter(e=>e.type==='plugin:polaris/tool-sound').length,2);
 console.log('PASS tool settings: installed tool catalog, dynamic/manual rows, validation/conflicts, disk reload, file assignment, text/filename overrides, Auto suppression, actual-call cues, nested/off and content isolation.');
}finally{fs.rmSync(dir,{recursive:true,force:true});}

const sandbox={console,Date,Promise};vm.createContext(sandbox);vm.runInContext(fs.readFileSync(new URL('./tool-sounds.js',import.meta.url),'utf8'),sandbox);
const observable=value=>{const listeners=new Set();return {getSnapshot:()=>value,subscribe:f=>(listeners.add(f),()=>listeners.delete(f)),set:v=>{value=v;for(const fn of listeners)fn();},count:()=>listeners.size};};
const event=(seq,time=1000)=>({type:'event',event:{type:'plugin:polaris/tool-sound',seq,time,data:{tool:'pwsh',play:{kind:'tone'}}}});
const source=observable({revision:1,entries:[event(1)],change:{kind:'replace',entries:[event(1)]}}),binding={eventSource:source};
const list=observable({byId:{s:{}}}),status=observable({}),played=[];
const stop=sandbox.sitrepWatchToolSounds({list,binding:()=>binding},status,(data,time)=>played.push({data,time}),()=>1000);
for(const [kind,seq,time]of [['replace',2,1000],['prepend',1,1000],['append',3,1000],['append',3,1000],['append',4,-20000],['append',5,1000]])source.set({revision:source.getSnapshot().revision+1,entries:[],change:{kind,entries:[event(seq,time)]}});
assert.equal(played.length,2,'only new, fresh appended events play');stop();assert.equal(source.count(),0);assert.equal(list.count(),0);assert.equal(status.count(),0);
vm.runInContext(fs.readFileSync(new URL('./sounds-browser.js',import.meta.url),'utf8'),sandbox);
const seen=[];let ended;
const sourceNode={connect(){},disconnect(){},start:t=>seen.push(['start',t]),stop:t=>{seen.push(['stop',t]);queueMicrotask(()=>sourceNode.onended());},frequency:{},set onended(fn){ended=fn;},get onended(){return ended;}};
const ac={state:'running',currentTime:4,destination:{},createGain:()=>({connect(){},disconnect(){},gain:{setValueAtTime(){},linearRampToValueAtTime(){}}}),createOscillator:()=>sourceNode};
await sandbox.polarisPlayToolSound(ac,{kind:'tone',frequency:880,duration:.2},.5);assert.equal(sourceNode.frequency.value,880);assert.deepEqual(seen,[['start',4],['stop',4.2]]);
console.log('PASS native live-event consumer: history/repeat/stale suppression, disposal, and generated tone scheduling. No UI or physical listening test.');
const audioActions=[];
Object.assign(sandbox,{localStorage:{getItem:()=> 'test-browser'},crypto:{randomUUID:()=> 'test-tab'},structuredClone,AbortSignal,setTimeout,document:{visibilityState:'visible',hasFocus:()=>true},AudioContext:class{state='running';async resume(){}},fetch:async(_url,request)=>{const cmd=JSON.parse(request.body);audioActions.push(cmd.action);return {ok:true,json:async()=>({settings:{revision:'r',enabled:false,muted:false},designated:cmd.action==='designate'?'test-browser':null,outputTab:cmd.action==='designate'?'test-tab':null})};}});
if(fs.existsSync(new URL('./voice/client.js',import.meta.url))){
vm.runInContext(fs.readFileSync(new URL('./voice/client.js',import.meta.url),'utf8'),sandbox);
const voice=sandbox.sitrepVoice(()=>({createElement(){}}));await voice.ready();assert.equal(voice.outputHere(),true);assert.equal(voice.enabled(),false);assert.deepEqual(audioActions,['state','designate']);
console.log('PASS independent audio ownership: gesture readiness designates this tab while TTS stays disabled.');
}
const ownerBox=vm.createContext({AudioContext:class{state='running';async resume(){}async close(){}},document:{addEventListener(){},removeEventListener(){}},setTimeout});
vm.runInContext(fs.readFileSync(new URL('./audio-owner.js',import.meta.url),'utf8'),ownerBox);
const owner=ownerBox.sitrepVoice();await owner.ready();assert.equal(owner.context().state,'running');assert.equal(owner.outputHere(),true);assert.equal(owner.enabled(),false);
let cleanup;owner.apply({effect:fn=>{cleanup=fn();}});assert.equal(typeof cleanup,'function');cleanup();
console.log('PASS stand-in audio owner without speech: readiness, playback window and cleanup.');
