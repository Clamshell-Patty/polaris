import {services,serviceState,observedServices,coreState} from './services.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {requestApplication,waitApplication,controllerState} from './dsh.mjs';
import {prerequisites} from './prerequisites.mjs';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
function background(file,args,cwd,env){
 return new Promise((resolve,reject)=>{
  // Keep the existing controller alive when Control reloads. No output is consumed.
  const p=spawn(file,args,{cwd,env,windowsHide:true,detached:true,stdio:'ignore'});
  p.once('error',reject);p.once('spawn',()=>{p.unref();resolve();});
 });
}
export {stoppedAfterError} from './dsh.mjs';
export function lifecycle(root,dshRoot,ppis,registry=services(root)){
 const state={service:'Polaris lifecycle',busy:false,stage:'Not launched',error:null,details:{},canStop:false};
 let cancelled=false;const checkCancel=()=>{if(cancelled)throw Error('Startup cancelled. Already started services remain running.');};
 function controller(){try{const s=read(path.join(controllerState(dshRoot,root),'status.json'));return Date.now()-s.heartbeat<15000?s:null;}catch{return null;}}
 async function ensureController(){
  if(controller())return;
  await background(process.execPath,[path.join(root,'lifecycle/controller.mjs')],dshRoot,{...process.env,POLARIS_ROOT:root});
  for(let i=0;i<30;i++){await sleep(1000);if(controller())return;}
  throw Error('Existing Launchpad controller did not become available. Inspect its lock/status; no competing controller was installed.');
 }
 async function request(action){
  checkCancel();
  const ticket=await requestApplication(dshRoot,{action:action==='open'?'openDsh':action,confirmInterrupt:action.startsWith('stop')},root);
  return await waitApplication(dshRoot,ticket,root,{checkCancel,report:current=>{state.stage=current.message;}});
 }
 async function embeddings(){
  const healthy=async()=>(await registry.check('embeddings')).ok;
  if(await healthy())return 'Ready (reused)';
  await ppis('Start','Embeddings');
  for(let i=0;i<90;i++){checkCancel();await sleep(1000);if(await healthy())return 'Ready';}
  throw Error('Embeddings did not become ready. Inspect its PPIS console output.');
 }
 async function start(){
  await ensureController();
  state.canStop=true;state.details={};const errors=[];
  const choices=read(path.join(controllerState(dshRoot,root),'preferences.json'));
  state.details.optional={};
  if(choices.phone){try{state.details.tailscale=await request('ensureTailscale');}catch(error){checkCancel();state.details.optional.phone='Phone/Tailscale check failed; use phone controls.';}}
  checkCancel();
  try{
   state.stage='Starting core workspace';const result=await request('apply');
   state.details.workspace='Core workspace request completed';
   for(const [step,reason]of Object.entries(result?.optionalFailures??{}))state.details.optional[step]=reason;
  }catch(error){checkCancel();state.details.workspace=error.message;errors.push('Workspace: '+error.message);}
  checkCancel();
  if(!errors.length){
   for(const [key,action] of [['snowluma','CheckSnowLuma'],['qqRouter','StartRouter']]){
    if(choices[key]!==true)continue;
    try{await request(action);}catch(error){checkCancel();state.details.optional[key]=error.message;}
   }
  }
  try{await startPpis();}
  catch(error){checkCancel();state.details.ppis=error.message;errors.push('PPIS: '+error.message);}
  if(errors.length)throw Error(errors.join('\n'));
  const latest=observedServices(registry,controller()),checks=await health(),embedding=await registry.check('embeddings'),at=Date.now();
  for(const [id,ok]of [['ppis-memory',checks.memory.ok],['ppis-assembly',checks.assembly.ok],['embeddings',embedding.ok],['db-mongo',checks.memory.ok],['control',true]])latest[id]={...serviceState({at,required:true,healthy:ok}),group:'core'};
  state.details.core=coreState(latest,choices.backend);state.details.checkedAt=at;
  if(state.details.core!=='Healthy')throw Error('Core health failed; inspect the affected service state. Optional failures are listed separately.');
  state.stage='Core Polaris running';
 }
 async function startPpis(){
  state.details.prerequisites=await request('ensurePrerequisites');
  checkCancel();state.stage='Starting embeddings';state.details.embeddings=await embeddings();
  checkCancel();state.stage='Starting PPIS';await ppis('Start');
  let ready=false;
  for(let i=0;i<30;i++){
   checkCancel();const result=await health();
   if(result.memory.ok&&result.assembly.ok){ready=true;break;}
   await sleep(1000);
  }
  if(!ready)throw Error('PPIS health did not become ready. Inspect Memory/Assembly output.');
  state.details.ppis='Memory and Assembly health OK';
 }
 async function health(component='All'){
  const ids=component==='All'?{memory:'ppis-memory',assembly:'ppis-assembly'}:{[component.toLowerCase()]:{Memory:'ppis-memory',Assembly:'ppis-assembly',Embeddings:'embeddings'}[component]};
  if(Object.values(ids).some(id=>!id))throw Error('Unknown PPIS component.');
  return Object.fromEntries(await Promise.all(Object.entries(ids).map(async([name,id])=>[name,await registry.check(id)])));
 }
 async function stop(all){
  await ensureController();
  state.details={};const errors=[];
  const targets=[['Pet',()=>request('stopPet')],['Speech',()=>request('stopSpeech')],['Inspector',()=>ppis('Stop','Inspector')],['Assembly',()=>ppis('Stop','Assembly')],['Memory',()=>ppis('Stop','Memory')],['Embeddings',()=>ppis('Stop','Embeddings')],['Database',()=>request('stopDatabase')],...(all?[['DSH',()=>request('stopDsh')],['Strata',()=>request('stopStrata')]]:[])];
  for(const [name,action] of targets){
   state.stage='Stopping '+name;try{await action();state.details[name]='Stopped';}catch(error){state.details[name]='Failed: '+error.message;errors.push(name+': '+error.message);}
  }
  if(errors.length)throw Error('Some components could not stop: '+errors.join('; '));
  state.stage=all?'All Polaris workloads stopped':'Polaris services stopped; DSH and Strata remain running';state.canStop=false;
 }
 return {
  ensureController,health,
  status:()=>{const current=controller(),states=observedServices(registry,current);return structuredClone({...state,services:states,core:coreState(states,current?.applied?.backend??'Strata'),registry:registry.summary()});},
  command(action){
   if(action==='Cancel'){cancelled=true;state.stage='Cancellation requested';if(controller())void requestApplication(dshRoot,{action:'cancel'},root).catch(error=>{state.error=error.message;});return structuredClone(state);}
   if(!['Start','Stop','StopPolaris','StopAll','Check'].includes(action))throw Error('Unknown lifecycle action.');
   if(state.busy)throw Error('A Polaris lifecycle operation is already running.');
   if(action!=='Check')for(const id of ['ppis-memory','ppis-assembly','embeddings',...(action==='Start'?[]:['ppis-inspector','speech','db-mongo'])])registry.get(id);
   cancelled=false;state.busy=true;state.error=null;state.stage=action+' requested';
   (action==='Start'?start():action.startsWith('Stop')?stop(action!=='StopPolaris'):prerequisites(false).then(value=>{state.details.prerequisites=value;state.stage='Prerequisites checked';}))
    .catch(error=>{state.error=error.message;state.stage=cancelled?'Cancelled':'Needs attention';})
    .finally(()=>{state.busy=false;});
   return structuredClone(state);
  }
 };
}
