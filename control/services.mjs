import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';

// One evidence rule for controller, Control and its render-only surfaces.
export function serviceState(evidence={},now=Date.now()){
 const {at,available=true,pending=false,required=false,requested=false,present,reachable,healthy,error,manual=false,maxAgeMs=15000}=evidence;
 const maxAge=Number.isFinite(maxAgeMs)?Math.min(90000,Math.max(15000,maxAgeMs)):15000;
 let state;
 if(!available||!Number.isFinite(at)||(!manual&&Math.abs(now-at)>maxAge))state='Failed';
 else if(pending)state='Starting';
 else if(error||healthy===false)state='Failed';
 else if(healthy===true)state='Healthy';
 else if(reachable===true||present===true)state='Reachable';
 else if(present===false&&reachable===false&&!required&&!requested)state='Off';
 else state='Failed';
 const detail=!available||!Number.isFinite(at)||(!manual&&Math.abs(now-at)>maxAge)?(manual?'Observation unavailable at last check.':'Observation unavailable or stale; refresh the existing status check.'):evidence.detail||({Off:'Not requested; no running capability observed.',Starting:'Request pending.',Reachable:'Endpoint or process responds; function not proven.',Healthy:'Role-specific check passed.',Failed:'Required/requested service absent or its check failed.'}[state]);
 return {state,detail,...(manual?{checkedAt:at}:{})};
}
export function serviceStates(observations,now=Date.now()){
 return Object.fromEntries(Object.entries(observations??{}).map(([id,evidence])=>[id,{...serviceState(evidence,now),group:evidence.group}]));
}
export function groupState(items){
 const states=items.map(item=>item?.state??'Failed');
 return states.includes('Failed')?'Failed':states.includes('Starting')?'Starting':states.includes('Reachable')?'Reachable':states.length&&states.every(s=>s==='Off')?'Off':states.length&&states.every(s=>s==='Healthy'||s==='Off')?'Healthy':'Failed';
}
export function coreIds(backend){return [backend==='LmStudio'?'model-lmstudio':'model-strata','host-dsh','control','db-mongo','embeddings','ppis-memory','ppis-assembly'];}
export function coreState(states,backend){const rows=coreIds(backend).map(id=>states[id]);return rows.some(row=>!row||row.state==='Failed')?'Failed':rows.some(row=>row.state==='Starting')?'Starting':rows.some(row=>row.state==='Reachable')?'Reachable':rows.some(row=>row.state==='Off')?'Off':'Healthy';}
export function observedServices(reader,controller,now=Date.now()){
 const fresh=Number.isFinite(controller?.heartbeat)&&Math.abs(now-controller.heartbeat)<15000;
 return Object.fromEntries(reader.summary().services.map(({id,group})=>{const evidence=controller?.serviceObservations?.[id];return [id,{...serviceState({...evidence,available:!!evidence&&(evidence.manual===true||fresh)&&evidence.available!==false},now),group:evidence?.group??group}];}));
}

// Only installed, operator-configured extensions can contribute optional connections.
const warnedExtraConfigs=new Set();
export function extraConnections(root){
 try{
  const rows=readExtraConnections(root);
  warnedExtraConfigs.delete(root);
  return rows;
 }catch{
  if(!warnedExtraConfigs.has(root))console.warn('Optional connections disabled. Check .private/config/extra-connections.json.');
  warnedExtraConfigs.add(root);
  return [];
 }
}
function readExtraConnections(root){
 const file=path.join(root,'.private/config/extra-connections.json');
 let rows;
 try{rows=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}catch(error){if(error.code==='ENOENT')return [];throw Error('Invalid extra connections configuration.');}
 if(!Array.isArray(rows)||rows.length>32)throw Error('Invalid extra connections configuration.');
 const registry=JSON.parse(fs.readFileSync(path.join(root,'config/services.json'),'utf8').replace(/^\uFEFF/,''));
 const ids=new Set(registry.services.map(row=>row.id)),actions=new Set(),components=new Set();
 for(const row of rows){
  if(typeof row?.id!=='string'||!/^[a-z][a-z0-9-]{0,47}$/.test(row.id)||Object.hasOwn(Object.prototype,row.id)||['extra','busy','router','snowluma','phone','pet','blender','sampledAt'].includes(row.id)||ids.has(row.id)||
     !/^[A-Z][A-Za-z0-9]{0,47}$/.test(row.component)||components.has(row.component)||
     ['Dsh','Strata','Tulpa','ChatRouter','ChatRouterStop'].includes(row.component)||
     !/^[a-z][A-Za-z0-9]{0,47}Tools$/.test(row.toolsAction)||actions.has(row.toolsAction)||
     [row.label,row.readLabel,row.toolsLabel].some(v=>typeof v!=='string'||!v.trim()||v.length>100)||
     row.service?.id!==row.id||row.service.group!=='optional'||row.service.owner!=='external'||
     row.service.url!==null||!row.service.launch?.cwd||!row.service.launch?.entry||
     row.service.start?.kind!=='request-only'||row.service.health?.kind!=='request-only')throw Error('Invalid extra connection.');
  ids.add(row.id);components.add(row.component);actions.add(row.toolsAction);
 }
 if(rows.filter(row=>row.roomAir===true).length>1)throw Error('Only one room air connection may provide the current reading.');
 return rows;
}

// Read on demand: a bad registry must not prevent the settings server loading.
export function services(root){
 function read(relative){
  try{return JSON.parse(fs.readFileSync(path.join(root,relative),'utf8').replace(/^\uFEFF/,''));}
  catch{throw Error('Service configuration unavailable; repair '+relative+'.');}
 }
 function entries(){
  const data=read('config/services.json'),ids=new Set();
  if(data?.version!==1||!Array.isArray(data.services))throw Error('Invalid service registry format.');
  const rows=[...data.services,...extraConnections(root).map(entry=>entry.service)];
  for(const row of rows){
   if(!row||typeof row.id!=='string'||!/^[-a-z0-9]+$/.test(row.id)||ids.has(row.id)||!['core','optional'].includes(row.group)||!['external','polaris'].includes(row.owner)||typeof row.start?.kind!=='string'||typeof row.health?.kind!=='string'||!Object.hasOwn(row,'url'))throw Error('Invalid service registry entry.');
   ids.add(row.id);
  }
  return rows;
 }
 function get(id){
  const row=entries().find(row=>row.id===id);if(!row)throw Error('Service not registered: '+id+'.');
  function resolve(value){
   if(value&&typeof value==='object'){
    if(Object.hasOwn(value,'local')){
     const key=value.local,values=read('.private/config/local.json').values;
     if(typeof key!=='string'||!Object.hasOwn(values??{},key)||typeof values[key]!=='string'||!values[key].trim())throw Error('Local setting missing for '+id+': '+key+'.');
     return values[key];
    }
    return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,resolve(item)]));
   }
   return value;
  }
  const resolved=resolve(row);
  if(resolved.url!==null){
   let url;try{url=new URL(resolved.url);}catch{throw Error('Invalid service URL for '+id+'.');}
   if(!['http:','https:','ws:','wss:','mongodb:'].includes(url.protocol)||url.username||url.password)throw Error('Invalid service URL for '+id+'.');
  }
  if(resolved.start.kind==='ppis'){
   const launch=resolved.start;
   if(typeof launch.path!=='string'||!launch.path||!['Memory','Assembly','Embeddings'].includes(launch.component))throw Error('Invalid PPIS launch reference for '+id+'.');
   const target=path.resolve(root,launch.path),relative=path.relative(root,target);
   if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('Invalid PPIS launch reference for '+id+'.');
   launch.path=target;
  }
  if(resolved.health.kind==='http'){
   const h=resolved.health;
   let base,url;try{base=new URL(resolved.url);url=new URL(h.path,base);}catch{throw Error('Invalid health reference for '+id+'.');}
   if(typeof h.path!=='string'||!h.path.startsWith('/')||!['http:','https:'].includes(base.protocol)||!['127.0.0.1','localhost'].includes(base.hostname)||url.origin!==base.origin||!['GET','POST'].includes(h.method)||(h.tokenFile!==undefined&&(typeof h.tokenFile!=='string'||!h.tokenFile)))throw Error('Invalid health reference for '+id+'.');
  }
  return resolved;
 }
 function summary(){
  try{return {services:entries().map(({id,group,owner})=>{
   try{get(id);return {id,group,owner,configured:true};}
   catch(error){return {id,group,owner,configured:false,error:error.message};}
  })};}catch(error){return {services:[],error:error.message};}
 }
 async function check(id){
  try{
   const service=get(id),h=service.health;
   if(h.kind!=='http')throw Error('No automatic HTTP health check configured for '+id+'.');
   const base=new URL(service.url),url=new URL(h.path,base);
   const options={method:h.method,headers:{},redirect:'error',signal:AbortSignal.timeout(1500)};
   if(h.tokenFile){
    const token=fs.readFileSync(path.resolve(root,h.tokenFile),'utf8').trim();
    if(!token)throw Error('Missing local health credential.');
    options.headers.Authorization='Bearer '+token;
   }
   if(h.method==='POST'){options.headers['Content-Type']='application/json';options.body='{}';}
   const response=await fetch(url,options);
   if(!response.ok)throw Error('Health response failed.');
   if(h.expect){const body=await response.json();if(Object.entries(h.expect).some(([key,value])=>body[key]!==value))throw Error('Health response did not match.');}
   return {ok:true};
  }catch{return {ok:false,error:'Health check unavailable or failed for '+id+'.'};}
 }
 async function sample({controller={},backend='Strata',required=false,pending={},errors={},extra={}}={}){
  const observations={},at=Date.now(),requiredIds=new Set(required?coreIds(backend):[]);
  const tcp=url=>new Promise(resolve=>{const socket=net.connect({host:new URL(url).hostname,port:Number(new URL(url).port)});let done=false;const finish=value=>{if(done)return;done=true;socket.destroy();resolve(value);};socket.once('connect',()=>finish({present:true,reachable:true}));socket.once('error',e=>finish(e.code==='ECONNREFUSED'?{present:false,reachable:false}:{available:false}));socket.setTimeout(1500,()=>finish({available:false}));});
  await Promise.all(entries().map(async row=>{
   const id=row.id,group=id==='model-lmstudio'?(backend==='LmStudio'?'core':'optional'):id==='model-strata'?(backend==='Strata'?'core':'optional'):row.group;
   let evidence={at,group,required:requiredIds.has(id),pending:!!pending[id],requested:!!controller.requested?.[id]};
   try{
    const service=get(id),h=service.health;
    if(extra[id])evidence={...evidence,...extra[id]};
    else if(['request-only','in-process'].includes(h.kind))evidence={...evidence,present:false,reachable:false,detail:'No capability operation requested; no automatic external read.'};
    else if(h.kind==='process'){
     const key={pet:'pet',blender:'blender'}[id];
     evidence={...evidence,available:!!key&&controller.processError===false&&Number.isFinite(controller.heartbeat)&&Math.abs(at-controller.heartbeat)<15000,present:!!controller.processes?.[key]?.length,reachable:!!controller.observed?.[key],requested:!!controller.requested?.[id]};
    }else{
     const base=new URL(service.url);
     if(!['127.0.0.1','localhost'].includes(base.hostname))throw Error('Local role only');
     if(id==='host-dsh'||h.kind==='http'){
      const route=id==='host-dsh'?'/':h.controllerPath??h.path;
      const options={method:id==='host-dsh'?'GET':h.method,headers:{},redirect:'error',signal:AbortSignal.timeout(1500)};
      if(h.tokenFile){const token=fs.readFileSync(path.resolve(root,h.tokenFile),'utf8').trim();if(!token)throw Error('Health credential unavailable');options.headers.Authorization='Bearer '+token;}
      if(id==='model-lmstudio')options.headers.Authorization='Bearer '+(process.env.LM_STUDIO_API_KEY||'lm-studio');
      if(options.method==='POST'){options.headers['Content-Type']='application/json';options.body='{}';}
      try{
       const response=await fetch(new URL(route,base),options);let healthy=response.ok;
       if(id==='host-dsh'){
        healthy=(response.ok||[401,403].includes(response.status))&&Number.isFinite(controller.heartbeat)&&Math.abs(at-controller.heartbeat)<15000&&controller.processError===false&&!!controller.processes?.dsh?.length&&!!controller.observed?.dsh;
        await response.body?.cancel();evidence={...evidence,available:Number.isFinite(controller.heartbeat)&&Math.abs(at-controller.heartbeat)<15000&&controller.processError===false,present:true,reachable:true,...(healthy?{healthy:true}:response.status>=500?{healthy:false}:{})};
       }else{
        if(response.ok&&(h.expect||id.startsWith('model-')||id==='embeddings')){
         const body=await response.json();
         if(h.expect) healthy=Object.entries(h.expect).every(([key,value])=>body[key]===value);
         else if(id==='model-strata') healthy=body.service==='strata'&&body.loaded===true&&typeof body.model==='string'&&body.model.trim().length>0;
         else if(id==='model-lmstudio') healthy=Array.isArray(body.models);
         else healthy=body.status==='ok';
        }else await response.body?.cancel();
        evidence={...evidence,present:true,reachable:true,healthy,...(id==='model-lmstudio'&&healthy?{detail:'Manual model-server API ready; no model loading or inference was performed.'}:{})};
       }
      }catch(error){evidence={...evidence,...(error.cause?.code==='ECONNREFUSED'?{present:false,reachable:false}:{available:false})};}
     }else evidence={...evidence,...await tcp(service.url)};
    }
   }catch{evidence={...evidence,available:false,detail:'Role configuration/check unavailable; use its existing controls.'};}
   if(errors[id])evidence={...evidence,error:true,detail:errors[id]};
   observations[id]=evidence;
  }));
  // The existing authenticated Memory health includes its database operation.
  if(observations['db-mongo']?.reachable&&observations['ppis-memory']?.healthy===true)observations['db-mongo'].healthy=true;
  return observations;
 }
 return {get,summary,check,sample};
}
