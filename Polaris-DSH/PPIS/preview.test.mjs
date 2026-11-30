import assert from 'node:assert/strict';import {memoryUpdate} from './bridge.mjs';
const a={ref:'test#1',text:'x'.repeat(200)+' HIDDEN_DETAIL',scope:'owner',tier:'on_demand',critical:false,interlocutor:'chatgpt'};
const update=memoryUpdate(new Map(),{records:[a],retained:{}});assert.match(update.content[0].text,/Memory preview/);assert(!update.content[0].text.includes('HIDDEN_DETAIL'));
for(const r of [{...a,tier:'always'},{...a,critical:true}])assert(memoryUpdate(new Map(),{records:[r],retained:{}}).content[0].text.includes('HIDDEN_DETAIL'));
const retained=new Map(update.source.entries.map(x=>[x.ref,x.fingerprint]));assert(memoryUpdate(retained,{records:[{...a,text:a.text+' correction'}],retained:{}}),'Changes beyond preview must not disappear');
console.log('PASS optional previews bounded, critical/first-line complete, beyond-preview correction detected');

const kind={...a,ref:'a-kind#1',kind_preview:true,text:'k'.repeat(599)+'Z'+'NOT_DELIVERED'};
const fullKind=memoryUpdate(new Map(),{records:[kind],retained:{}});
assert(fullKind.content[0].text.includes('k'.repeat(599)+'Z'));assert(!fullKind.content[0].text.includes('NOT_DELIVERED'));
const kindState=new Map(fullKind.source.entries.map(x=>[x.ref,x.fingerprint]));
const downgraded=memoryUpdate(kindState,{records:[],retained:{[kind.ref]:{...kind,kind_preview:undefined}}});
assert.match(downgraded.content[0].text,/Memory preview/);assert(!downgraded.content[0].text.includes('Z'));
const ordered=memoryUpdate(new Map(),{records:[kind,{...a,ref:'z-first#1',tier:'always'},{...a,ref:'z-critical#1',critical:true},a],retained:{}}).content[0].text;
assert(ordered.indexOf('z-critical#1')<ordered.indexOf('z-first#1'));assert(ordered.indexOf('z-first#1')<ordered.indexOf('a-kind#1'));assert(ordered.indexOf('a-kind#1')<ordered.indexOf('test#1'));
console.log('PASS kind text capped at 600, retained downgrade, critical/first-line/kind ordering');
