import assert from 'node:assert/strict';
import {publicTool} from './qq_public_sandbox.mjs';

let active=true, seen;
const grant={};
const tool=publicTool({root:'unused',publicRoot:'unused',authorize:()=>{if(!active)throw Error('revoked');return {group:'123',g:grant};},
 memory:async(group,args)=>{seen={group,args};return {saved:true,ref:'synthetic#1',revision:'r1'};}});
const exec={signal:new AbortController().signal};
const result=await tool.execute({action:'remember',text:'synthetic joke'},exec);
assert.equal(result.saved,true);assert.deepEqual(seen,{group:'123',args:{action:'remember',text:'synthetic joke'}});
await tool.execute({action:'revise',ref:'synthetic#1',revision:'r1',text:'updated'},exec);
assert.equal(seen.args.ref,'synthetic#1');
await tool.execute({action:'forget',ref:'synthetic#1',revision:'r1'},exec);
await assert.rejects(tool.execute({action:'remember',text:'safe',scope:'owner'},exec),/PUBLIC_ARGUMENT_BLOCKED/);
active=false;await assert.rejects(tool.execute({action:'remember',text:'safe'},exec),/revoked/);
console.log('QQ group memory actions use the active group and reject extra metadata.');
