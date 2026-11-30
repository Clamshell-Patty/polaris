import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {plan,apply,rollback} from './ppis-deploy.mjs';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-ppis-deploy-'));
try{
 const source=path.join(temp,'source'),plugin=path.join(temp,'plugin');fs.mkdirSync(path.join(source,'Polaris-DSH/PPIS'),{recursive:true});fs.mkdirSync(path.join(plugin,'PPIS'),{recursive:true});
 fs.writeFileSync(path.join(plugin,'package.json'),'{"name":"polaris-dsh"}');
 fs.writeFileSync(path.join(source,'Polaris-DSH/PPISPrivacy.mjs'),'privacy fixture');fs.writeFileSync(path.join(plugin,'PPISPrivacy.mjs'),'privacy fixture');
 fs.writeFileSync(path.join(source,'Polaris-DSH/PPIS.mjs'),'export const migrated=true;\n');fs.writeFileSync(path.join(plugin,'PPIS.mjs'),'export const migrated=false;\n');
 fs.writeFileSync(path.join(source,'Polaris-DSH/PPIS/library.json'),'{}');fs.writeFileSync(path.join(plugin,'PPIS/library.json'),'{}');
 fs.writeFileSync(path.join(plugin,'CMPS.mjs'),'unchanged cmps fixture');const sibling=fs.readFileSync(path.join(plugin,'CMPS.mjs'));
 const p=plan(source,plugin);assert.equal(p.rows.filter(r=>r.changed).length,1);
 fs.writeFileSync(path.join(plugin,'PPIS.mjs'),'newer writer');assert.throws(()=>apply(p,path.join(temp,'bad')),/changed since check/);
 fs.writeFileSync(path.join(plugin,'PPIS.mjs'),'export const migrated=false;\n');
 const receipt=path.join(temp,'receipt');const record=apply(plan(source,plugin),receipt);assert.equal(record.changed,1);assert(sibling.equals(fs.readFileSync(path.join(plugin,'CMPS.mjs'))));
 assert.equal(rollback(record,receipt).restored,1);assert.equal(fs.readFileSync(path.join(plugin,'PPIS.mjs'),'utf8'),'export const migrated=false;\n');
 const same=path.join(temp,'same');fs.copyFileSync(path.join(source,'Polaris-DSH/PPIS.mjs'),path.join(plugin,'PPIS.mjs'));
 assert.equal(apply(plan(source,plugin),same).restartRequired,false);
 assert.throws(()=>apply(plan(source,plugin),same),/./,'existing receipt must not be overwritten');
 console.log('PASS scoped apply/rollback, sibling preservation, source/target drift rejection and identical-file no-restart behavior. Fixture only.');
}finally{if(path.dirname(path.resolve(temp))!==path.resolve(os.tmpdir())||!path.basename(temp).startsWith('polaris-ppis-deploy-'))throw Error('Unsafe fixture cleanup path');fs.rmSync(temp,{recursive:true,force:true});}
