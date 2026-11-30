import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const nodes=new Map(),all=[];
function make(){const n={children:[],dataset:{},value:'',checked:false,disabled:false,textContent:'',events:{},append(...v){this.children.push(...v);},replaceChildren(){this.children=[];},addEventListener(k,fn){this.events[k]=fn;}};all.push(n);return n;}
const get=id=>all.find(n=>n.id===id)||nodes.get(id)||(()=>{const n=make();nodes.set(id,n);return n;})();
let snapshot={settings:{revision:'one',enabled:false,muted:false,language:'ja',volume:.65,idleMinutes:5,threads:2,outputDevice:'browser-device',exportFolders:['E:/exports'],progressInstructions:'Keep brief.',profiles:Object.fromEntries(['ja','en','zh'].map(k=>[k,{voice:'sakura',emotions:{neutral:'neutral'}}]))},catalog:[{id:'sakura',label:'Sakura',samples:[{id:'neutral',label:'Neutral'}]}],runtime:{phase:'idle'},jobs:[],storageBytes:0,paused:false};
let calls=[],timer;
const settle=()=>new Promise(r=>setImmediate(r));
const ctx=vm.createContext({structuredClone,document:{getElementById:get,createElement:make,querySelectorAll:()=>all.filter(n=>n.dataset.action),addEventListener(){}},setTimeout:fn=>{timer=fn;},confirm:()=>true,fetch:async(_url,options)=>{const c=JSON.parse(options.body);calls.push(c);if(c.action==='settings'){snapshot={...snapshot,settings:{...c.value,revision:'two'}};}return {ok:true,json:async()=>structuredClone(snapshot)};}});
vm.runInContext(fs.readFileSync(new URL('./speech.js',import.meta.url),'utf8'),ctx);await settle();
assert.equal(get('threads').value,2);assert.equal(get('outputDevice').value,'browser-device');
get('settings').onsubmit({preventDefault(){}});await settle();assert.equal(calls.filter(c=>c.action==='settings').length,0,'no-op Save must not rewrite settings');
get('threads').value='1';get('settings').events.input();snapshot.settings={...snapshot.settings,revision:'external'};await timer();
assert.equal(get('threads').value,'1','poll retains dirty draft');assert.match(get('status').textContent,/changed in DSH/);
get('settings').onsubmit({preventDefault(){}});await settle();const save=calls.find(c=>c.action==='settings');assert.equal(save.value.revision,'one','preserve old revision for native conflict rejection');assert.equal(save.value.threads,1);assert.equal(save.value.outputDevice,'browser-device');assert.deepEqual(save.value.exportFolders,['E:/exports']);
assert.equal(get('dirty').textContent,'Saved');
console.log('PASS speech page: initial load, no-op save, dirty polling, revision binding, preserved browser device and export folders');
