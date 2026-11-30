import fs from 'node:fs';import path from 'node:path';
import {versions} from '../Polaris-DSH/versions.mjs';
import {library,settings,VERSION} from '../cmps/library.mjs';
import {services,serviceState,observedServices,coreState,groupState} from './services.mjs';
import {controllerState} from './dsh.mjs';
export function webState(status,confirmed=false){return serviceState({at:Date.now(),present:status>0,reachable:status>0,...(status>=500?{healthy:false}:confirmed&&(status>=200&&status<300||[401,403].includes(status))?{healthy:true}:{}),detail:status>0?'Existing DSH web response; authentication remains protected.':'DSH web endpoint not responding.'});}
export function controllerEvidence(status,now=Date.now()){
 const fresh=Number.isFinite(status?.heartbeat)&&Math.abs(now-status.heartbeat)<15000;
 return {dsh:!!(fresh&&status.processError===false&&status.observed?.dsh&&status.processes?.dsh?.length),phone:serviceState({at:status?.heartbeat,available:fresh,present:!!status?.observed?.phone,reachable:!!status?.observed?.phone},now).state};
}
export async function overview(root,dshRoot,links=null){
 let cmps={state:'ERROR',detail:'Configuration unavailable'};
 try{const catalog=library(root),current=settings(root,catalog);cmps={state:catalog.errors.length?'CAUTION':'RDY',detail:'Saved configuration',version:VERSION,role:current.role,persona:current.persona,level:current.level,roles:catalog.roles.length,personas:catalog.personas.length};}catch{}

 const registry=services(root);let current={},preferences={};
 try{current=JSON.parse(fs.readFileSync(path.join(controllerState(dshRoot,root),'status.json'),'utf8').replace(/^\uFEFF/,''));preferences=JSON.parse(fs.readFileSync(path.join(controllerState(dshRoot,root),'preferences.json'),'utf8').replace(/^\uFEFF/,''));}catch{}
 const states=observedServices(registry,current),backend=current.applied?.backend??preferences.backend??'Strata';
 let version=null;try{version=JSON.parse(fs.readFileSync(path.join(dshRoot,'node_modules/@deepseek-ai/dsh/package.json'),'utf8')).version;}catch{}
 let modelName=null;if(backend==='Strata'&&states['model-strata']?.state==='Healthy'){try{modelName=registry.get('model-strata').launch.model;}catch{}}
 const state=id=>states[id]??serviceState(),ppis=['ppis-memory','ppis-assembly','embeddings','db-mongo'].map(state);
 if(links)for(const {id} of links.extra??[])if(links[id])states[id]={state:links[id].state,detail:links[id].detail,group:'optional'};
 const speech=current.speechObservation??{},capability=serviceState({...current.speechObservation?.capabilityEvidence,available:state('speech').state!=='Failed'&&!!current.speechObservation?.capabilityEvidence});
 const docker=serviceState(current.dockerObservation??{});
 return {available:true,manualStatus:current.manualStatus===true,checkedAt:current.checkedAt??null,sampledAt:Date.now(),versions,services:states,core:coreState(states,backend),preferences:{backend:preferences.backend,phone:preferences.phone,pet:preferences.pet,blender:preferences.blender},provider:backend==='LmStudio'?'LM Studio':'Strata',
  lmStudio:state('model-lmstudio'),dsh:{...state('host-dsh'),version},strata:{...state(backend==='LmStudio'?'model-lmstudio':'model-strata'),detail:modelName??state(backend==='LmStudio'?'model-lmstudio':'model-strata').detail},cmps,
  ppis:{version:versions.ppis,memoryVersion:null,assemblyVersion:null,state:groupState(ppis),detail:'Existing authenticated role health',memory:state('ppis-memory').state,mongo:state('db-mongo').state,assembly:state('ppis-assembly').state,assemblyDetail:state('ppis-assembly').detail,embeddings:state('embeddings').state,docker:docker.state},
  sitrep:{...speech,...capability,version:versions.sitrep,tts:state('speech').state,ttsDetail:state('speech').detail},
  datalink:links?{...links,state:groupState(['router','snowluma','phone','pet','blender',...(links.extra??[]).map(row=>row.id)].map(key=>links[key])),detail:'Optional connections; preferences are shown separately',phone:links.phone.state,phoneDetail:links.phone.detail}:{state:'Failed',detail:'Optional connection observation unavailable',phone:state('phone-dsh').state,phoneDetail:state('phone-dsh').detail}};
}
