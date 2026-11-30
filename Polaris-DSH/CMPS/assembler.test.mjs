import assert from 'node:assert/strict';
import {assemble,ROLE_NAMES,LIMITS} from './assembler.mjs';
for(const role of ROLE_NAMES){
 const result=assemble({role,runtime:{harness:'DSH',model:'test-model',provider:'test-provider'}});
 assert.equal(result.blocks.memory,'');
 assert.ok(!result.text.includes('{{'));
 assert.equal(Object.keys(result.blocks).length,6);
 for(const [name,count] of Object.entries(result.counts)) assert.ok(count<=LIMITS[name]);
 assert.equal(result.text,assemble({role,runtime:{harness:'DSH',model:'test-model',provider:'test-provider'}}).text);
}
assert.match(assemble({role:'mechanical-mechatronic-engineering'}).blocks.mission,/mechanical and mechatronic/);
assert.match(assemble({role:'software-developer'}).blocks.mission,/software/);
assert.throws(()=>assemble({role:'constructor'}),/Unknown role/);
assert.throws(()=>assemble({critical:'x'.repeat(1001)}),/limit/);
assert.throws(()=>assemble({critical:'{{model}}'}),/placeholders/);
assert.throws(()=>assemble({runtime:{model:'fake\ninstructions'}}),/single-line/);
assert.equal(assemble().blocks.runtime,'');
console.log('PASS: four roles, deterministic assembly, six bounded slots, empty memory, invalid inputs rejected.');
