import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {soundLibrary} from './sounds.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-sounds-'));
try{
 let cmd=soundLibrary(dir);const original={id:'12345678-1234-1234-1234-123456789abc',kind:'attention',name:'test.wav',data:Buffer.from('fixture').toString('base64')};
 let s=cmd('import',original);const id=s.files[0].id;assert.equal(cmd('audio',{id}).data,original.data);assert.equal(cmd('import',original).files.length,1);
 s=cmd('importPreferences',{enabled:false,volume:.25,backgroundOnly:true});assert.equal(s.preferences.enabled,false);
 s=cmd('settings',{revision:s.revision,preferences:{enabled:true,volume:.3,backgroundOnly:false}});assert.equal(cmd('importPreferences',{enabled:false,volume:0,backgroundOnly:true}).preferences.volume,.3);
 assert.throws(()=>cmd('settings',{revision:'stale',preferences:s.preferences}),/changed/);
 s=cmd('remove',{revision:s.revision,id});assert.equal(s.files.length,0);assert.ok(fs.existsSync(path.join(dir,id+'.audio')),'removal preserves recoverable bytes');
 cmd=soundLibrary(dir);assert.equal(cmd('import',original).files.length,0,'removed imports do not return after restart');
 assert.throws(()=>cmd('audio',{id:'../../other'}),/not found/);assert.throws(()=>cmd('put',{...original,name:'test.exe'}),/audio file/);
 console.log('PASS sound library: additive import, deduplication, revision conflicts, preference preservation, restart, recoverable removal, target validation');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
