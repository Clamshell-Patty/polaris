import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function command(file,args,timeout=20000){
 try {return (await exec(file,args,{windowsHide:true,timeout,maxBuffer:65536})).stdout.trim();}
 catch(error) {throw Error(`${file}: ${String(error.stderr||error.message).trim().slice(0,1200)}`);}
}
export async function tailscale(start=false,run=command,report=()=>{}){
 const result={};
 report('Checking Tailscale');
 let service=await run('powershell.exe',['-NoProfile','-Command',"(Get-Service -Name Tailscale -ErrorAction Stop).Status.ToString()"]);
 if(service!=='Running'&&start){
  await run('powershell.exe',['-NoProfile','-Command',"Start-Service -Name Tailscale -ErrorAction Stop; (Get-Service Tailscale).WaitForStatus('Running',[TimeSpan]::FromSeconds(20))"]);
  service='Running';
 }
 result.tailscale=service;
 if(service==='Running'){
  const state=JSON.parse(await run('tailscale.exe',['status','--json']));
  result.tailscale=state.BackendState;
 }
 if(start&&result.tailscale!=='Running')throw Error('Tailscale needs sign-in or operator attention. Open Tailscale; existing network settings were not changed.');
 return result.tailscale;
}
async function databaseContainers(run){
 const containers=[];
 for(const serviceName of ['mongo','search']){
  const name=`polaris-qualification-${serviceName}-1`;
  let data;
  try{data=(await run('docker.exe',['inspect','--format','{{json .Id}}|{{json .State}}|{{json .Config.Labels}}',name])).split('|').map(JSON.parse);}
  catch{throw Error(`Required existing container ${name} is missing or unreadable. No container was changed.`);}
  const [id,state,labels]=data;
  if(!/^[a-f0-9]{64}$/.test(id)||labels?.['com.docker.compose.project']!=='polaris-qualification'||labels?.['com.docker.compose.service']!==serviceName||typeof state?.Running!=='boolean')throw Error(`Container identity mismatch: ${name}. No container was changed.`);
  containers.push({id,name,serviceName,state});
 }
 return containers;
}
export async function stopDatabase(run=command,report=()=>{}){
 // Preflight both before stopping either. The engine, init container and volumes stay intact.
 const containers=await databaseContainers(run),result={},errors=[];
 for(const item of containers.slice().reverse()){
  try{
  if(item.state.Running){report('Stopping '+item.name);await run('docker.exe',['stop','--time','15',item.id],25000);}
  const running=JSON.parse(await run('docker.exe',['inspect','--format','{{json .State.Running}}',item.id]));
  if(running!==false)throw Error(item.name+' is not verified stopped.');
  result[item.serviceName]='Stopped';
  }catch(error){errors.push(item.serviceName+': '+error.message);}
 }
 if(errors.length)throw Error(errors.join('; '));
 return result;
}
// Start only existing resources. Never compose-up, recreate, pull, or touch volumes.
export async function prerequisites(start=false,run=command,sleep=pause,report=()=>{},checkCancel=()=>{},includeTailscale=true){
 const result={};
 const invoke=run;run=async(...args)=>{checkCancel();const value=await invoke(...args);checkCancel();return value;};
 if(includeTailscale)result.tailscale=await tailscale(start,run,report);
 report('Checking Docker engine');
 const dockerReady=async()=>{try{await run('docker.exe',['info','--format','{{.ServerVersion}}'],3000);return true;}catch{return false;}};
 let ready=await dockerReady();
 if(!ready&&start){
  await run('powershell.exe',['-NoProfile','-Command',"$p=Join-Path $env:ProgramFiles 'Docker\\Docker\\Docker Desktop.exe'; if(-not (Get-Process 'Docker Desktop' -ErrorAction SilentlyContinue)){Start-Process -FilePath $p -WindowStyle Normal}"]);
  report('Waiting for Docker engine');
  const deadline=Date.now()+120000;
  while(!ready&&Date.now()<deadline){checkCancel();await sleep(2000);ready=await dockerReady();}
  checkCancel();
 }
 result.docker=ready?'Running':'Off';
 if(!ready){if(start)throw Error('Docker engine did not become ready. Open Docker Desktop and inspect its status.');return result;}
 result.containers={};
 // Inspect both identities before changing either one; retain the existing init container.
 const containers=await databaseContainers(run);
 for(const item of containers){
  if(!item.state.Running&&start){
   report('Starting '+item.name);
   await run('docker.exe',['start',item.name]);
   item.state=JSON.parse(await run('docker.exe',['inspect','--format','{{json .State}}',item.name]));
   if(!item.state.Running)throw Error(item.name+' exited; inspect its Docker logs.');
  }
  result.containers[item.serviceName]=item.state.Running?'Running':item.state.Status;
 }
 return result;
}
