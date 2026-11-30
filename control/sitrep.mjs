import fs from 'node:fs';
import {serviceState} from './services.mjs';
import path from 'node:path';
import {sitrepStorage} from '../Polaris-DSH/SITREP/sounds.mjs';
import {versions,DEFAULT_POLARIS_ROOT} from '../Polaris-DSH/versions.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile);
export function speechStatus(settings,workers){
 const known=typeof settings?.enabled==='boolean'&&Number.isInteger(workers)&&workers>=0;
 const evidence={at:Date.now(),available:known,present:known&&workers>0,reachable:known&&settings.enabled,detail:!known?'Speech settings or worker observation unavailable.':!settings.enabled&&workers===0?'Speech disabled; zero TTS workers verified.':!settings.enabled?'Speech disabled; a worker remains. Check existing SITREP/voice controls.':'Speech capability enabled; playback/session activation is not proven.'};
 const capabilityEvidence={at:Date.now(),available:known,reachable:known,detail:'Settings/capability readable; per-session activation and playback are not measured.'};
 return {...serviceState(capabilityEvidence),capabilityEvidence,evidence,tts:serviceState(evidence).state,enabled:settings?.enabled??null,detail:evidence.detail,language:settings?.language??null,workers,ttsDetail:evidence.detail};
}
export async function sitrep(workers,root=DEFAULT_POLARIS_ROOT){
 let settings=null;
 try{const {stateDir}=await sitrepStorage(root);settings=JSON.parse(fs.readFileSync(path.join(stateDir,'state.json'),'utf8')).settings;}catch{}
 if(workers===undefined)try{const {stdout}=await run('powershell.exe',['-NoProfile','-Command',"@(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.Name -match '^python(w)?\\.exe$' -and $_.CommandLine -match '[\\/]tts-worker\\.py(?:[\" ]|$)' }).Count"],{windowsHide:true,timeout:3000,maxBuffer:1024});const n=Number(stdout.trim());if(stdout.trim()&&Number.isInteger(n))workers=n;}catch{}
 return {...speechStatus(settings,workers??null),version:versions.sitrep};
}
