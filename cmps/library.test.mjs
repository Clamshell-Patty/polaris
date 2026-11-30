import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {library,assemble,selection,saveSelection} from './library.mjs';
import {createServer} from '../control/server.mjs';
const source=fileURLToPath(new URL('../',import.meta.url)),root=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-cmps-'));
try{
 fs.cpSync(path.join(source,'cmps'),path.join(root,'cmps'),{recursive:true});
 fs.cpSync(path.join(source,'control'),path.join(root,'control'),{recursive:true});
 const publicCatalog=library(root);
 assert.deepEqual(publicCatalog.personas.map(p=>p.id),['fable-chan','gpt-astra-chan','hydrogen-chan','neon-chan','opus-chan','sol-chan']);
 assert.deepEqual(publicCatalog.roles.map(p=>p.id).sort(),['agentic','qq-chat','roleplay','software-developer','standard']);
 assert.equal(assemble(root).selection.persona,'gpt-astra-chan');
 // Every selectable role must fit, including QQ selected outside a public chat.
 for(const persona of publicCatalog.personas)for(const role of publicCatalog.roles)for(const level of ['standard','minimum']){
  saveSelection(root,{persona:persona.id,role:role.id,level});
  assert.ok(Array.from(assemble(root).blocks.operations).length<=1400);
  assert.equal(assemble(root,{publicChat:true}).selection.role,'qq-chat');
 }
 saveSelection(root,{persona:'gpt-astra-chan',role:'standard',level:'standard'});
 const extra=path.join(root,'cmps/personas/fixture-persona');fs.mkdirSync(extra);
 fs.writeFileSync(path.join(extra,'persona.json'),JSON.stringify({id:'fixture-persona',name:'Fixture',levels:{standard:'standard.md',minimum:'minimum.md'}}));
 fs.writeFileSync(path.join(extra,'standard.md'),'Fixture public personality.');fs.writeFileSync(path.join(extra,'minimum.md'),'Fixture.');
 const snapshot=assemble(root);assert.equal(snapshot.display.badge.background,'#ffeb00');
 const rolesFile=path.join(root,'cmps/roles.json'),originalRoles=fs.readFileSync(rolesFile,'utf8');
 const changed=JSON.parse(originalRoles);changed.standard.badge.background='#ffffff';fs.writeFileSync(rolesFile,JSON.stringify(changed));
 assert.equal(assemble(root).display.badge.background,'#ffffff');assert.equal(snapshot.display.badge.background,'#ffeb00');
 changed.standard.badge.background='red';fs.writeFileSync(rolesFile,JSON.stringify(changed));assert.ok(library(root).errors.length);
 fs.writeFileSync(rolesFile,originalRoles);
 saveSelection(root,{persona:'gpt-astra-chan',role:'software-developer',level:'minimum'});
 assert.ok(assemble(root).blocks.persona.length<250);
 const before=selection(root);
 assert.throws(()=>saveSelection(root,{...before,persona:'missing'}),/unavailable/);
 assert.deepEqual(selection(root),before);
 const manifest=path.join(root,'cmps/personas/gpt-astra-chan/persona.json');
 const original=fs.readFileSync(manifest,'utf8'),m=JSON.parse(original.replace(/^\uFEFF/,''));m.levels.minimum='missing.md';
 fs.writeFileSync(manifest,JSON.stringify(m));assert.equal(library(root).personas.some(p=>p.id==='gpt-astra-chan'),false);assert.throws(()=>assemble(root),/unavailable/);
 fs.writeFileSync(manifest,original);
 const server=createServer(root);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const origin='http://127.0.0.1:'+server.address().port;
  assert.equal((await fetch(origin)).status,200);
  const data=await (await fetch(origin+'/api/cmps')).json();assert.equal(data.current.level,'minimum');
  assert.equal(data.apiVersion,5);assert.equal(data.current.autoSwitch,false);assert.equal(data.current.confidenceThreshold,0.8);
  assert.equal((await fetch(origin+'/api/cmps',{method:'PUT',headers:{'Content-Type':'application/json',Origin:'http://wrong'},body:JSON.stringify(before)})).status,403);
  const saved=await fetch(origin+'/api/cmps',{method:'PUT',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({...before,role:'standard',level:'standard'})});
  assert.equal(saved.status,200);assert.ok(assemble(root).blocks.persona.length>1000);
  const enabled=await fetch(origin+'/api/cmps',{method:'PUT',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({...before,autoSwitch:true,confidenceThreshold:0.9})});
  assert.equal(enabled.status,200);
  const current=(await (await fetch(origin+'/api/cmps')).json()).current;
  assert.equal(current.autoSwitch,true);assert.equal(current.confidenceThreshold,0.9);
  const invalid=await fetch(origin+'/api/cmps',{method:'PUT',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({...before,confidenceThreshold:1.5})});
  assert.equal(invalid.status,400);assert.deepEqual((await (await fetch(origin+'/api/cmps')).json()).current,current);
  const publicSave=await fetch(origin+'/api/cmps',{method:'PUT',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({...current,publicPersona:'fixture-persona'})});
  assert.equal(publicSave.status,200);
  const publicState=(await publicSave.json()).current;
  for(const key of ['persona','role','level','autoSwitch','confidenceThreshold','revision'])assert.equal(publicState[key],current[key]);
  const qq=assemble(root,{publicChat:true,override:{role:'software-developer',level:'minimum',revision:current.revision,manual:true}});
  assert.equal(qq.selection.role,'qq-chat');assert.equal(qq.selection.persona,'fixture-persona');assert.equal(qq.blocks.persona,'Fixture public personality.');
  assert.equal(assemble(root).selection.persona,current.persona);
  saveSelection(root,{...current,publicPersona:'gpt-astra-chan'});
  assert.equal(assemble(root,{publicChat:true}).selection.persona,'gpt-astra-chan');
 }finally{await new Promise(r=>server.close(r));}
 console.log('PASS: public-only library, real HTTP selection persistence, two levels, missing-block exclusion, rejected selection preserves current configuration, origin protection.');
}finally{fs.rmSync(root,{recursive:true,force:true});}
