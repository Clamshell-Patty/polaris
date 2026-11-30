import assert from 'node:assert/strict';
import {prerequisites,stopDatabase} from './prerequisites.mjs';
async function scenario({engine=true,containers=true,wrong=false,start=true}={}){
 const calls=[];
 const run=async(file,args)=>{
  calls.push([file,args]);
  if(file==='powershell.exe')return 'Running';
  if(file==='tailscale.exe')return '{"BackendState":"Running"}';
  if(args[0]==='info'){if(!engine)throw Error('off');return '1';}
  if(args[0]==='start'){containers=true;return args[1];}
  if(args[0]==='inspect'){
   const service=args.at(-1).includes('mongo-')?'mongo':'search';
   const state=JSON.stringify({Running:containers,Status:containers?'running':'exited'});
   return args[2].includes('|')?JSON.stringify('a'.repeat(64))+'|'+state+'|'+JSON.stringify({'com.docker.compose.project':wrong?'other':'polaris-qualification','com.docker.compose.service':service}):state;
  }
  throw Error('Unexpected command');
 };
 return {calls,run,start};
}
let s=await scenario();await prerequisites(true,s.run);assert(!s.calls.some(([,a])=>a[0]==='start'));assert(!s.calls.some(([,a])=>a.join(' ').includes('Start-Service')));
s=await scenario({containers:false});await prerequisites(true,s.run);assert.equal(s.calls.filter(([,a])=>a[0]==='start').length,2);
s=await scenario({containers:false});await prerequisites(false,s.run);assert(!s.calls.some(([,a])=>a[0]==='start'));
s=await scenario({wrong:true});await assert.rejects(prerequisites(true,s.run),/identity mismatch/);assert(!s.calls.some(([,a])=>a[0]==='start'));
s=await scenario({engine:false});assert.equal((await prerequisites(false,s.run)).docker,'Off');assert(!s.calls.some(([,a])=>a[0]==='inspect'));
console.log('PASS: running reuse, existing stopped containers start, status is read-only, foreign labels blocked, absent engine status.');

// Both identities are checked before any stop; mutations address immutable IDs.
const ids={mongo:'a'.repeat(64),search:'b'.repeat(64)};
async function stopScenario({wrong=false,running=true,stuck=false,unreadable=false}={}){
 const calls=[],states={mongo:running,search:running};
 const run=async(file,args)=>{
  calls.push([file,args]);assert.equal(file,'docker.exe');
  if(unreadable)throw Error('Synthetic Docker unavailable');
  const key=Object.keys(ids).find(k=>args.at(-1)===ids[k]||args.at(-1)===`polaris-qualification-${k}-1`);assert(key,'No unrelated container admitted');
  if(args[0]==='stop'){assert.equal(args.at(-1),ids[key]);if(!stuck)states[key]=false;return '';}
  assert.equal(args[0],'inspect');
  if(args[2].includes('|'))return [ids[key],{Running:states[key]},{'com.docker.compose.project':wrong&&key==='search'?'unrelated':'polaris-qualification','com.docker.compose.service':key}].map(JSON.stringify).join('|');
  return JSON.stringify(states[key]);
 };
 return {calls,run};
}
let db=await stopScenario();assert.deepEqual(await stopDatabase(db.run),{search:'Stopped',mongo:'Stopped'});assert.deepEqual(db.calls.slice(0,2).map(c=>c[1][0]),['inspect','inspect']);assert.equal(db.calls.filter(c=>c[1][0]==='stop').length,2);
db=await stopScenario({running:false});await stopDatabase(db.run);assert(!db.calls.some(c=>c[1][0]==='stop'),'Repeated Stop has no workload start or stop');
db=await stopScenario({wrong:true});await assert.rejects(stopDatabase(db.run),/identity mismatch/);assert(!db.calls.some(c=>c[1][0]==='stop'),'Foreign second identity blocks every mutation');
db=await stopScenario({stuck:true});await assert.rejects(stopDatabase(db.run),/not verified stopped/);
db=await stopScenario({unreadable:true});await assert.rejects(stopDatabase(db.run),/unreadable/);assert(!db.calls.some(c=>c[1][0]==='stop'));
console.log('PASS: exact database identities, immutable-ID stops, idempotence, unavailable/foreign/still-running rejection, no engine/volume/unrelated mutation.');
