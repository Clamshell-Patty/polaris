import {services,observedServices,extraConnections} from './services.mjs';
import net from 'node:net';
import {fileURLToPath} from 'node:url';

const portOpen=port=>new Promise(resolve=>{const s=net.connect({host:'127.0.0.1',port});const done=v=>{s.destroy();resolve(v);};s.once('connect',()=>done(true));s.once('error',()=>done(false));s.setTimeout(600,()=>done(false));});
export async function applicationStatus(root,polarisRoot){const old=launcherStatus(root,polarisRoot);let current={};try{current=read(path.join(controllerState(root,polarisRoot),'status.json'));}catch{}return {...old,services:observedServices(services(polarisRoot??controllerRoots().polarisRoot),current),available:true,controllerAvailable:old.available,busy:old.available&&old.busy,dshProcess:old.available&&old.dshProcess,strataProcess:old.available&&old.strataProcess,dsh:await portOpen(3080),strata:await portOpen(8080),message:'All actions use the existing controller; service states show current evidence.'};}
import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';
import * as core from '../lifecycle/core.mjs';
import {controllerRoots} from '../lifecycle/entries.mjs';
export function controllerState(dshRoot,root){const paths=controllerRoots(root);if(path.resolve(dshRoot)!==paths.hostRoot)throw Error('Controller host root mismatch.');return paths.stateDir;}
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
export function launcherStatus(dshRoot,root){
 try{
  const state=read(path.join(controllerState(dshRoot,root),'status.json'));
  const fresh=Number.isFinite(state.heartbeat)&&Math.abs(Date.now()-state.heartbeat)<15000;
  return {available:fresh,busy:!!state.busy,message:fresh?state.message:'Open AI Launchpad to start its controller.',
   canOpenDsh:!!state.canOpenDsh,controllerId:state.controllerId,actions:state.actions??[],lastRequest:state.lastRequest,
   dsh:!!state.observed?.dsh,strata:!!state.observed?.strata,
   dshProcess:!!state.processes?.dsh?.length,strataProcess:!!state.processes?.strata?.length};
 }catch{return {available:false,message:'Open AI Launchpad to start its controller.'};}
}
export function stoppedAfterError(action,status){
 const key={stopDsh:'dsh',stopStrata:'strata'}[action];
 return !!key && status.processError===false && Array.isArray(status.processes?.[key]) && status.processes[key].length===0 && status.observed?.[key]===false && status.owned?.[key]===false;
}
export const serviceActions=['checkStatus','ppisStart','ppisStop','ppisRestart','ensurePrerequisites','ensureTailscale','StartRouter','StopRouter','StopSnowLuma','CheckSnowLuma','ensureControl','stopSpeech','stopDatabase'];
export const serviceActionsFor=root=>[...serviceActions,...extraConnections(root).map(row=>row.toolsAction)];
export async function requestApplication(dshRoot,{action,confirmInterrupt=false,component},root){
 const allowedServices=serviceActionsFor(root??controllerRoots().polarisRoot);
 if(!['apply','startDsh','stopDsh','startStrata','stopStrata','openDsh','startPhone','openBlender','stopBlender','showPet','stopPet','restartPet','cancel','memories','stopPhone','pairPhone','restartDsh',...allowedServices].includes(action))throw Error('Unknown application action.');
 if(action.startsWith('ppis')&&!['All','Memory','Assembly','Embeddings'].includes(component)&&!(component==='Inspector'&&action==='ppisStop'))throw Error('Unknown PPIS component.');
 const state=launcherStatus(dshRoot,root);
 if(!state.available)throw Error(state.message);
 if(state.busy&&action!=='cancel')throw Error('Launchpad is busy: '+state.message);
 if(allowedServices.includes(action)&&!state.actions.includes(action))throw Error('The controller needs its approved update before this operation. No direct launch was attempted.');
 if(['startDsh','startStrata'].includes(action)&&!state.actions.includes(action))throw Error('Restart AI Launchpad once to load its new Start DSH command.');
 if((action.startsWith('stop')||action==='restartPet'||action==='restartDsh'||['StopRouter','StopSnowLuma'].includes(action))&&confirmInterrupt!==true)throw Error('Confirm that stopping may interrupt active work.');
 if(action==='openDsh'){if(!state.canOpenDsh)throw Error('Use the original DSH console link; the launcher has no browser link for this instance.');action='open';}

 const id=randomUUID(),preferences=action==='cancel'||allowedServices.includes(action)?core.defaults:core.preferences(read(path.join(controllerState(dshRoot,root),'preferences.json')));
 if(action==='apply'&&preferences.backend==='LmStudio'&&!read(path.join(controllerState(dshRoot,root),'status.json')).polarisApply)throw Error('The running controller needs its next normal restart to load manual-only LM Studio support. No app was started or stopped.');
 core.atomicJson(path.join(controllerState(dshRoot,root),'requests',id+'.json'),{version:1,id,controllerId:state.controllerId,action,preferences,confirmInterrupt,...(component?{component}:{}),...(action==='apply'?{polaris:true}:{})});
 return {requestId:id,controllerId:state.controllerId,status:'queued'};
}

function strataRamProfile(root) {
 let values = {};
 try { values = JSON.parse(fs.readFileSync(path.join(root, '.private/config/local.json'), 'utf8').replace(/^﻿/, '')).values ?? {}; }
 catch (error) { if (error.code !== 'ENOENT') throw Error('Cannot read local settings.'); }
 const value = values.strataRamProfile;
 if (typeof value !== 'string' || !value.trim()) throw Error('Set strataRamProfile (the Strata launch profile file, relative to the Strata folder) in local settings.');
 return value;
}

export function strataRamMode(root, value) {
 const cwd = services(root).get('model-strata').launch?.cwd;
 if (!cwd || !path.isAbsolute(cwd)) throw Error('Strata launch directory is unavailable.');
 const file = path.resolve(cwd, strataRamProfile(root));
 const config = read(file);
 const ramFlags = config.args.filter(arg => arg === '--low-ram' || arg === '--no-low-ram');
 if (ramFlags.length !== 1) throw Error('Expected one RAM mode in the Strata launch configuration.');
 const current = ramFlags[0] === '--low-ram' ? 'low' : 'full';
 if (value === undefined) return {mode: current};
 if (!value || Object.keys(value).length !== 1 || !['low', 'full'].includes(value.mode)) throw Error('Choose Low RAM or Full RAM.');
 if (value.mode !== current) {
  config.args[config.args.indexOf(ramFlags[0])] = value.mode === 'low' ? '--low-ram' : '--no-low-ram';
  core.atomicJson(file, config);
 }
 return {mode: value.mode};
}

export async function launchConfig(dshRoot,value,root){
 const file=path.join(controllerState(dshRoot,root),'preferences.json');
 const state=launcherStatus(dshRoot,root);if(value!==undefined&&state.available&&state.busy)throw Error('Launcher is busy.');
 if(value?.recover===true){
  // Same Launchpad recovery: retain the old file, then save default choices.
  if(fs.existsSync(file))fs.renameSync(file,file+'.recovered-'+randomUUID());
  core.atomicJson(file,core.defaults);return core.defaults;
 }
 const current=core.preferences(read(file));
 if(value===undefined)return current;
 if(!value||Object.keys(value).some(k=>!['backend','browser','pet','blender','phone','snowluma','qqRouter'].includes(k)))throw Error('Invalid launch choices.');
 const next=core.preferences({...current,...value});
 if(JSON.stringify(current)!==JSON.stringify(next))core.atomicJson(file,next);
 return next;
}

export async function waitApplication(dshRoot,ticket,root,{timeout=900000,checkCancel=()=>{},report=()=>{}}={}){
 if(!ticket||!/^[a-f0-9-]{36}$/.test(ticket.requestId)||typeof ticket.controllerId!=='string')throw Error('Invalid request receipt.');
 const directory=controllerState(dshRoot,root),end=Date.now()+timeout;
 while(Date.now()<end){
  checkCancel();
  const file=path.join(directory,'receipts',ticket.requestId+'.json');
  if(fs.existsSync(file)){
   const receipt=read(file);
   if(receipt.id!==ticket.requestId||receipt.controllerId!==ticket.controllerId)throw Error('Request receipt identity changed; inspect before retrying.');
   if(receipt.status==='completed')return receipt.result;
   if(['failed','rejected'].includes(receipt.status))throw Error(receipt.error||'Controller operation failed.');
  }
  const current=launcherStatus(dshRoot,root);
  if(!current.available||current.controllerId!==ticket.controllerId)throw Error('Controller connection lost; request '+ticket.requestId+' was not replayed. Inspect its receipt.');
  report(current);await new Promise(resolve=>setTimeout(resolve,250));
 }
 throw Error('Request '+ticket.requestId+' timed out. Inspect its receipt; no action was replayed.');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{if(process.argv[2]!=='--request')throw Error('Use --request <polaris-root> <dsh-root> <action>.');console.log(JSON.stringify(await requestApplication(process.argv[4],{action:process.argv[5]},process.argv[3])));}catch(error){console.error(error.message);process.exitCode=1;}
}
