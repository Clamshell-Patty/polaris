import {services,serviceState,observedServices,groupState,extraConnections} from './services.mjs';
import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';
import {requestApplication,waitApplication,controllerState} from './dsh.mjs';
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
export function roomAirContext(readCached,startRefresh,isBusy,now=Date.now){
 let lastAttempt=-Infinity;
 const units={temperature:'celsius',humidity:'percent',co2:'ppm',pm25:'microgram_per_cubic_meter',voc:'ppb',radon:'becquerel_per_cubic_meter',pressure:'pascal'};
 return ()=>{
  const at=now(),metrics=[];let newest=-Infinity;
  for(const row of readCached()?.metrics??[]){
   if(!Object.hasOwn(units,row.measurement)||row.unit!==units[row.measurement]||typeof row.measured_at_utc!=='string')continue;
   const stamp=Date.parse(row.measured_at_utc);
   if(!Number.isFinite(stamp)||stamp>at)continue;
   newest=Math.max(newest,stamp);
   if(row.eligible===true&&at-stamp<3600000&&Number.isFinite(row.reading?.value))
    metrics.push({name:row.measurement,value:row.reading.value,unit:row.unit,measured_at_utc:new Date(stamp).toISOString(),eligible:true});
  }
  if(at-newest>600000&&at-lastAttempt>600000&&!isBusy()){
   lastAttempt=at;void startRefresh().catch(()=>{}); // The manual action owns the busy guard and failure report.
  }
  return {metrics};
 };
}
export function connections(root,dshRoot){
 const registry=services(root);let snapshot=null,pending=null,busy=false,currentAction=null;
 const observed=new Map();
 async function status(){
  if(snapshot&&Date.now()-snapshot.sampledAt<5000)return snapshot;
  if(pending)return pending;
  pending=(async()=>{
   let controller={},prefs={};try{controller=read(path.join(controllerState(dshRoot,root),'status.json'));prefs=read(path.join(controllerState(dshRoot,root),'preferences.json'));}catch{}
   const states=observedServices(registry,controller),idle=()=>({at:Date.now(),present:false,reachable:false,detail:'Not requested; use the existing explicit read/check button.'});
   const manual=(value,name)=>({...value,...serviceState({...value?.evidence??idle(),manual:!!value,pending:busy&&currentAction===name})});
   const phoneRows=['phone-dsh','phone-strata','phone-login','phone-polaris'].map(id=>states[id]);
   const transportEvidence=controller.connectionObservations?.snowluma;const transport=serviceState({...transportEvidence,available:!!transportEvidence&&transportEvidence.available!==false&&(transportEvidence.manual===true||Number.isFinite(controller.heartbeat)&&Math.abs(Date.now()-controller.heartbeat)<15000)});
   const extra=extraConnections(root).map(({id,label,readLabel,toolsAction,toolsLabel})=>({id,label,readLabel,toolsAction,toolsLabel}));
   snapshot={extra,...Object.fromEntries(extra.map(({id})=>[id,manual(observed.get(id),id)])),router:states['qq-router'],snowluma:transport,phone:{state:groupState(phoneRows),detail:'Local phone helper observations; phone sign-in/delivery needs a real phone check.',preference:prefs.phone},blender:{...states.blender,preference:prefs.blender},pet:{...states.pet,preference:prefs.pet},busy,sampledAt:Date.now()};
   return snapshot;
  })().finally(()=>{pending=null;});return pending;
 }
 async function action(name,confirmInterrupt=false){
  if(busy)throw Error('Connection action in progress.');
  const entries=extraConnections(root),extra=entries.find(row=>row.id===name);
  if(!extra&&!['StartRouter','StopRouter','StopSnowLuma','CheckSnowLuma','openBlender','stopBlender','showPet','stopPet','restartPet','startPhone','stopPhone','pairPhone','memories','restartDsh',...entries.map(row=>row.toolsAction)].includes(name))throw Error('Unknown connection action.');
  if(['StopRouter','StopSnowLuma','stopBlender','stopPet','restartPet','restartDsh','stopPhone'].includes(name)&&!confirmInterrupt)throw Error('Confirm interruption first.');
  busy=true;currentAction=name;snapshot=null;
  try{
   if(extra){
    const adapter=await import(pathToFileURL(path.join(root,'.private/connections',extra.id+'.mjs')));
    observed.set(name,await adapter.read({root,dshRoot}));
   }else{
    const ticket=await requestApplication(dshRoot,{action:name,confirmInterrupt},root);
    if(!['StartRouter','StopRouter','StopSnowLuma','CheckSnowLuma','startPhone','stopPhone','pairPhone'].includes(name))return ticket;
    await waitApplication(dshRoot,ticket,root,{timeout:['startPhone','stopPhone','pairPhone'].includes(name)?90000:180000});
    return {...ticket,status:'completed'};
   }
   return {ok:true};
  }catch(error){
   if(!extra)throw error;
   const detail=extra.label+' check failed. Inspect its controls.';
   observed.set(name,{evidence:{at:Date.now(),healthy:false,detail}});
   throw Error(detail);
  }
  finally{busy=false;snapshot=null;}
 }
 const airSource=()=>extraConnections(root).find(row=>row.roomAir===true)?.id;
 const airContext=roomAirContext(()=>observed.get(airSource())?.reading,async()=>{const id=airSource();if(id)await action(id);},()=>busy);
 return {status,action,airContext};
}
