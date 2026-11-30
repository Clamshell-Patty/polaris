import assert from 'node:assert/strict';
import {apply} from '../CMPS.mjs';
let hook;
apply({on:(name,fn)=>{if(name==='system-prompt/assemble')hook=fn;},tools:{register:()=>{}},sessionProjections:{register:()=>{},stateOf:(s,key)=>key==='agentPreset'?s.preset:null}});
const input={sections:[{name:'harness',text:'DSH'},{name:'deployment:persona-prefix',text:'OLD PERSONA'},{name:'tool-guide',text:'TOOLS'},{name:'deployment:persona-suffix',text:'OLD SUFFIX'}],contexts:[{name:'dsh-persist-profile',text:'memory fixture'}],tools:[{name:'pwsh'}],variables:{model:'fixture-model',provider:'fixture-provider'}};
for(const preset of ['standard','custom-preset',null])assert.equal(await hook(input,{agent:{session:{preset}}},async()=>input),input);
const result=await hook(input,{agent:{session:{preset:'cmps'}}},async()=>input);
assert.equal(result.contexts,input.contexts);assert.equal(result.tools,input.tools);
assert.equal(result.variables,input.variables);
assert.equal(result.sections.filter(s=>s.text.includes('OLD')).length,0);
assert.ok(result.sections.some(s=>s.name==='polaris-cmps:persona'&&s.text.includes('Polaris')));
assert.ok(result.sections.some(s=>s.name==='tool-guide'));
assert.equal(input.sections.length,4);
console.log('PASS: CMPS-only selection, existing presets unchanged, native tools/context preserved, input not mutated.');
if(process.argv[2]){
 apply({on:(name,fn)=>{if(name==='system-prompt/assemble')hook=fn;},tools:{register:()=>{}},sessionProjections:{register:()=>{},stateOf:(s,key)=>key==='agentPreset'?s.preset:null}},{polarisRoot:{get:()=>process.argv[2]}});
 const external=await hook(input,{agent:{session:{preset:'cmps'}}},async()=>input);
 assert.ok(external.sections.some(s=>s.name==='polaris-cmps:persona'&&s.text.length>100));
 assert.equal(external.tools,input.tools);assert.equal(external.contexts,input.contexts);
 assert.equal(await hook(input,{agent:{session:{preset:'standard'}}},async()=>input),input);
 console.log('PASS: configured independent Polaris core assembles through the native DSH adapter; other presets remain isolated.');
}
