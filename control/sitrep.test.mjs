import assert from 'node:assert/strict';
import fs from 'node:fs';
import {speechStatus} from './sitrep.mjs';
assert.equal(speechStatus({enabled:false},0).tts,'Off');
assert.equal(speechStatus({enabled:false},1).tts,'Reachable');
assert.equal(speechStatus({enabled:false},null).tts,'Failed');
assert.equal(speechStatus(null,0).tts,'Failed');
assert.equal(speechStatus({enabled:true},0).tts,'Reachable');
console.log('PASS TTS off requires both disabled setting and known zero workers');

// Shipped speech reader: supplied inventory is authoritative, including unknown/failure.
const source=fs.readFileSync(new URL('sitrep.mjs',import.meta.url),'utf8').split('export async function sitrep')[1];
let queries=0,failQuery=false;
const read=new Function('fs','speechStatus','versions','run','sitrepStorage','path','DEFAULT_POLARIS_ROOT',`return async function sitrep${source}`)({readFileSync:()=>JSON.stringify({settings:{enabled:false}})},speechStatus,{sitrep:'fixture'},async()=>{queries++;if(failQuery)throw Error('fixture');return {stdout:'0'};},async()=>({stateDir:'fixture'}),{join:()=> 'fixture'},'fixture');
assert.equal((await read(0)).tts,'Off');assert.equal(queries,0,'shared inventory must avoid another process scan');
assert.equal((await read(null)).tts,'Failed');assert.equal(queries,0,'failed inventory stays unknown without a hidden retry');
assert.equal((await read()).tts,'Off');assert.equal(queries,1,'standalone caller retains its original fallback');

failQuery=true;const failed=await read();assert.equal(failed.tts,'Failed');assert.equal(failed.workers,null,'standalone query failure retains explicit unknown count');
