import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import vm from 'node:vm';
import {soundLibrary,DEFAULT_PATTERN,soundPattern} from './sounds.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sitrep-presets-'));
try{
 let cmd=soundLibrary(dir),s=cmd('state');const act=(action,value)=>s=cmd(action,{revision:s.revision,...value});
 act('newPreset',{name:'Sound one'});const first=s.files.at(-1);assert.deepEqual(first.pattern,DEFAULT_PATTERN);
 act('duplicate',{id:first.id,name:'Sound two'});const second=s.files.at(-1);assert.notEqual(first.id,second.id);
 const pattern={bpm:30,wave:'triangle',notes:[{pitch:36,start:0,length:32},{pitch:95,start:31,length:1}]};
 act('savePreset',{id:second.id,pattern});assert.deepEqual(s.files.find(f=>f.id===first.id).pattern,DEFAULT_PATTERN);assert.deepEqual(s.files.at(-1).pattern,pattern);
 cmd=soundLibrary(dir);s=cmd('state');assert.deepEqual(cmd('audio',{id:second.id}).pattern,pattern);
 for(const n of [{pitch:35,start:0,length:1},{pitch:96,start:0,length:1},{pitch:60,start:31,length:2},{pitch:60,start:NaN,length:1}])assert.throws(()=>soundPattern({...pattern,notes:[n]}));
 assert.throws(()=>cmd('savePreset',{id:second.id,revision:'old',pattern}),/changed/);
 act('rename',{id:second.id,name:'Renamed'});assert.equal(s.files.at(-1).id,second.id);assert.equal(s.files.at(-1).name,'Renamed');
 act('toolSettings',{tool:{name:'read',text:'',showFileName:true,audio:{kind:'file',id:second.id}}});assert.throws(()=>act('remove',{id:second.id}),/assigned/);
 act('removeTool',{name:'read'});act('remove',{id:second.id});assert.ok(!s.files.some(f=>f.id===second.id));
 act('put',{kind:'tool',name:'audio.wav',data:Buffer.from('fixture').toString('base64')});const audio=s.files.at(-1);
 act('duplicate',{id:audio.id,name:'Audio copy'});assert.deepEqual(cmd('audio',{id:s.files.at(-1).id}),cmd('audio',{id:audio.id}));
 console.log('PASS default-copy, independent edits, preset reload, rename/duplicate/delete, assignment protection, pitch/beat validation and audio-copy bytes.');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
const box={console,Promise,Uint8Array,atob};vm.createContext(box);vm.runInContext(fs.readFileSync(new URL('./sounds-browser.js',import.meta.url),'utf8'),box);
let nodes=[],gains=[];
const ac={state:'running',currentTime:10,destination:{},createOscillator:node,createBufferSource:node,decodeAudioData:async()=>({duration:80}),createGain:()=>{const g={disconnected:false,connect(){},disconnect(){this.disconnected=true;},gain:{setValueAtTime(){},linearRampToValueAtTime(){}}};gains.push(g);return g;}};
function node(){const n={frequency:{},connect(){},disconnect(){this.disconnected=true;},start(at){this.at=at;},stop(at){if(at===undefined)this.stopped=true;else this.end=at;}};nodes.push(n);return n;}
const one=box.polarisPlayToolSound(ac,{pattern:{bpm:30,wave:'sine',notes:[{pitch:36,start:0,length:32},{pitch:95,start:31,length:1}]}},.5);
assert.equal(nodes.length,1);assert.equal(nodes[0].end,40);assert.ok(nodes[0].frequency.value<200);
const two=box.polarisPlayToolSound(ac,{kind:'tone',frequency:880,duration:.2},.5);await one;assert.ok(nodes[0].stopped&&nodes[0].disconnected&&gains[0].disconnected);assert.equal(nodes[1].at,10);
box.polarisStopSound();await two;assert.ok(nodes[1].stopped);
const clip=box.polarisPlayToolSound(ac,{buffer:{duration:80}},.5);assert.equal(nodes.at(-1).end,40);box.polarisStopSound();await clip;
let release;box.polarisSounds=()=>new Promise(resolve=>release=resolve);const before=nodes.length;
const late=box.polarisPlayToolSound(ac,{kind:'file',id:'fixture'},.5),latest=box.polarisPlayToolSound(ac,{kind:'tone',frequency:660,duration:1},.5);
release({data:'YQ=='});await late;assert.equal(nodes.length,before+1,'old async decode cannot restart after new sound');box.polarisStopSound();await latest;
assert.ok(!fs.readFileSync(new URL('./tool-sounds.js',import.meta.url),'utf8').includes('queue.then'));
assert.ok(!fs.readFileSync(new URL('./alerts.js',import.meta.url),'utf8').includes('createOscillator'));
console.log('PASS 30-second source cutoff, low piano notes, immediate interruption, pending-note cleanup, no queue, late decode suppression and shared notification renderer.');
