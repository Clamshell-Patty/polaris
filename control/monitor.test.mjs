import assert from 'node:assert/strict';
import {monitorValues} from './monitor.mjs';
const raw={time:10,live:{state:'idle',queued:0},engine:{model:'original',max_context:1000,expert_cache_mib:2048},requests:[{prompt_tokens:100,output_tokens:20,reused:40,prompt_ms:2000,decode_tok_s:12,hit_rate:.8,prompt:'PRIVATE'}],hardware:{gpu_mem_used:2*1024**3,gpu_mem_total:4*1024**3,gpu_util:0,ram_used:1,ram_total:4},private:'PRIVATE'};
const value=monitorValues(raw);
assert.equal(value.values.pre,30);assert.equal(value.values.ctx,12);assert.equal(value.values.reu,40);assert.equal(value.values.hit,80);assert.equal(value.values.gpu,0);assert.equal(value.values.vram,2);assert.equal(value.values.exp,2);assert.equal(value.values.ram,25);assert.equal(value.sampledAt,10000);assert(!JSON.stringify(value).includes('PRIVATE'));
const missing=monitorValues({});assert(Object.values(missing.values).every(v=>v===null));
const live=monitorValues({...raw,live:{state:'generating',tok_s:25,prefill_tok_s_mean:100,prompt_tokens:200,generated:10}});assert.equal(live.values.spd,25);assert.equal(live.values.ctx,21);assert.equal(live.values.pre,100);
console.log('PASS: units, zero versus absent sensors, current/last request semantics, private fields excluded.');
