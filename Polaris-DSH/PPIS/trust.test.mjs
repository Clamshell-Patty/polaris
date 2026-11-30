import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {defaultTrust,readTrust,trustStats,trustView,changeTrust,refreshTrust,guessPolicy,trustAreas} from './trust.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ppis-trust-')),file=path.join(root,'.private/ppis/trust-settings.json'),folder=path.join(root,'.private/learning-pilot/live-guesses');
fs.mkdirSync(path.join(root,'.private/config'),{recursive:true});
fs.writeFileSync(path.join(root,'.private/config/local.json'),JSON.stringify({values:{lockedTrustAreas:['Lab equipment']}}));
const area=trustAreas[0];fs.mkdirSync(path.dirname(file),{recursive:true});fs.mkdirSync(folder,{recursive:true});
const set=s=>fs.writeFileSync(file,JSON.stringify(s));
const pair=(n,correct=true,blind=true,a=area)=>{const id=n.toString(16).padStart(64,'0'),at=new Date(1700000000000+n*1000).toISOString(),commit={id,area:a,committedAt:at,options:['A','B'],guess:0,question:'Synthetic choice '+n,blind};return {commit,answer:{id,committedAt:at,answeredAt:at,area:a,guess:0,scored:true,correct,answer:{selected:[correct?'A':'B']}}};};
const store=p=>{fs.writeFileSync(path.join(folder,p.commit.id+'.json'),JSON.stringify(p.commit));fs.writeFileSync(path.join(folder,p.commit.id+'.answer.json'),JSON.stringify(p.answer));};
try{
 assert.equal(guessPolicy(root,area),null);const s=defaultTrust(root);s.enabled=true;set(s);assert.equal(guessPolicy(root,'Lab equipment'),'off');
 for(const [count,hits,eligible]of [[19,19,false],[20,16,false],[20,17,true],[21,18,true]]){const rows=Array.from({length:count},(_,i)=>pair(i,i>=count-hits));assert.equal(trustStats(rows)[0].eligible,eligible);}
 const visible=Array.from({length:20},(_,i)=>pair(i,true,false));assert.equal(trustStats(visible)[0].eligible,false);assert.equal(trustStats(visible)[0].visibleScored,20);
 assert.throws(()=>changeTrust(root,{action:'level',area:'Lab equipment',level:'ask',revision:0}),/Locked/);assert.throws(()=>changeTrust(root,{action:'level',area,level:'act_tell',revision:0}),/available/);assert.throws(()=>changeTrust(root,{action:'level',area,level:'say',revision:0}),/eligible/);
 const rows=Array.from({length:20},(_,i)=>pair(i,i>=3));rows.forEach(store);assert.equal(refreshTrust(root).length,0);assert.equal(readTrust(root).areas[area].level,'ask','eligibility never raises a level');
 changeTrust(root,{action:'level',area,level:'say',revision:0});assert.equal(readTrust(root).areas[area].level,'say');assert.throws(()=>changeTrust(root,{action:'level',area,level:'off',revision:0}),/changed/);
 for(let i=20;i<30;i++)store(pair(i,i<26,false));assert.equal(refreshTrust(root).length,0,'6/10 does not demote');
 store(pair(25,false,false));assert.equal(refreshTrust(root).length,1,'5/10 demotes');assert.equal(readTrust(root).areas[area].level,'ask');assert.equal(refreshTrust(root).length,0,'drop notice once');
 changeTrust(root,{action:'level',area,level:'off',revision:readTrust(root).revision});assert.equal(refreshTrust(root).length,0);assert.equal(readTrust(root).areas[area].level,'off');
 const old=pair(50,true,true,'Old label');store(old);assert.equal(trustView(root).records.find(r=>r.id===old.commit.id).assigned,false);const before=fs.readFileSync(path.join(folder,old.commit.id+'.json'));
 changeTrust(root,{action:'area',id:old.commit.id,area:'Spending',revision:readTrust(root).revision});assert.equal(trustView(root).areas.find(r=>r.area==='Spending').blindScored,1);assert(before.equals(fs.readFileSync(path.join(folder,old.commit.id+'.json'))));
 const locked=readTrust(root);locked.areas['Lab equipment'].locked=false;set(locked);changeTrust(root,{action:'level',area:'Lab equipment',level:'ask',revision:locked.revision});assert.equal(readTrust(root).areas['Lab equipment'].level,'ask','only private-file change unlocks');
 fs.writeFileSync(file+'.lock','fixture');assert.throws(()=>changeTrust(root,{}),/busy/);fs.unlinkSync(file+'.lock');
 const bad=pair(99);bad.answer.correct=false;store(bad);assert.throws(()=>trustView(root),/mismatch/);fs.writeFileSync(file,'{');assert.throws(()=>guessPolicy(root,area),/./);
 console.log('PASS trust 19/20 and 16/17 thresholds, visible exclusion, 6/5 demotion, no automatic raise, Off/locked, revision/lock rejection, correction preservation and corruption refusal.');
}finally{fs.rmSync(root,{recursive:true,force:true});}
