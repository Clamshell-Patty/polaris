import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';import {execFileSync} from 'node:child_process';
import {lifecycle} from './lifecycle.mjs';
const source=fileURLToPath(new URL('../',import.meta.url));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),"polaris-phone ' "));
const root=path.join(temp,'repository with spaces 测试'),dsh=path.join(temp,'external host'),stateDir=path.join(dsh,'.dsh-local/launchpad');
const originalRoot=process.env.POLARIS_ROOT;let stopDesktopFixture=async()=>{};
try{
 for(const dir of ['control','config','.private/config','desktop/bin'])fs.mkdirSync(path.join(root,dir),{recursive:true});
 fs.mkdirSync(stateDir,{recursive:true});
 fs.copyFileSync(path.join(source,'control/services.mjs'),path.join(root,'control/services.mjs'));
 const data=JSON.parse(fs.readFileSync(path.join(source,'config/services.json'),'utf8'));
 const host=data.services.find(row=>row.id==='host-dsh');host.launch={cwd:dsh};host.controller={stateDir,recoveryModule:path.join(dsh,'recovery.mjs')};
 fs.writeFileSync(path.join(dsh,'recovery.mjs'),'export function recoverUserState(){throw Error("No host recovery in fixture");}');
 fs.writeFileSync(path.join(root,'config/services.json'),JSON.stringify(data));
 const project=path.join(temp,"phone folder ' alternate");fs.mkdirSync(path.join(project,'temp'),{recursive:true});
 fs.writeFileSync(path.join(project,'temp/phone-connection.log'),'synthetic phone log');
 const localFile=path.join(root,'.private/config/local.json');
 const values={phoneDshUrl:'http://127.0.0.1:43127',phoneProjectRoot:project,launchPhoneCwd:project,launchPhoneHostname:'phone.example.invalid'};
 const save=()=>fs.writeFileSync(localFile,JSON.stringify({values}));save();
 const readJson=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
 fs.mkdirSync(path.join(root,'lifecycle'),{recursive:true});
 fs.writeFileSync(path.join(root,'lifecycle/controller.mjs'),`import fs from 'node:fs';import path from 'node:path';fs.writeFileSync(path.join(${JSON.stringify(stateDir)},'status.json'),JSON.stringify({heartbeat:Date.now(),fixtureRoot:process.env.POLARIS_ROOT}));`);
 await lifecycle(root,dsh,()=>{throw Error('No real PPIS executor allowed.');}).ensureController();
 assert.equal(readJson(path.join(stateDir,'status.json')).fixtureRoot,root,'Control hands the root to its controller child');
 const controller=fs.readFileSync(path.join(source,'lifecycle/controller.mjs'),'utf8');
 const begin=controller.indexOf('let phoneConfigurationError = '),end=controller.indexOf('function getJson(',begin);assert(begin>0&&end>begin);
 const ports=[];
 const createProbe=()=>new Function('fs','path','readJson','stateDir','portOpen','pathToFileURL','atomicJson',controller.slice(begin,end)+';return {check:phoneReachable,error:()=>phoneConfigurationError};')(fs,path,readJson,stateDir,async port=>{ports.push(port);return true;},pathToFileURL,(file,value)=>fs.writeFileSync(file,JSON.stringify(value)));
 process.env.POLARIS_ROOT=root;
 let probe=createProbe();assert.equal(await probe.check(),true);assert.equal(ports.at(-1),43127);assert.equal(probe.error(),null);
 assert.equal(readJson(path.join(stateDir,'polaris-root.json')).root,root);
 delete process.env.POLARIS_ROOT;
 probe=createProbe();assert.equal(await probe.check(),true,'legacy launch reuses the root-only locator');
 values.phoneDshUrl='http://127.0.0.1:43128';save();assert.equal(await probe.check(),true);assert.equal(ports.at(-1),43128);
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
 for(const name of ['Install-QQRouterGate.mjs','Update-QQRouterGate.mjs']){
  if(!fs.existsSync(path.join(source,'connectors/qq',name)))continue;
  const text=fs.readFileSync(path.join(source,'connectors/qq',name),'utf8');
  const a=text.indexOf('let phoneRoot;'),b=text.indexOf('const {mintBackendCookie, browserAuthHash}',a);assert(a>0&&b>a);
  const resolve=new AsyncFunction('fs','path','pathToFileURL','DSH',text.slice(a,b)+';return phoneRoot;');
  assert.equal(await resolve(fs,path,pathToFileURL,dsh),project);
  delete values.phoneProjectRoot;save();await assert.rejects(resolve(fs,path,pathToFileURL,dsh),/PHONE_CONFIGURATION_UNAVAILABLE/);
  values.phoneProjectRoot=project;save();
 }
 const phoneSource=fs.readFileSync(path.join(source,'desktop/PhoneConnection.cs'),'utf8').split('partial class PolarisWindow')[0];
 const fixture=path.join(temp,'PhoneFixture.cs'),exe=path.join(root,'desktop/bin/PhoneFixture.exe');
 fs.writeFileSync(fixture,phoneSource+`
static class PpisPanel { internal static string Tail(string file){return System.IO.File.ReadAllText(file);} }
class PhoneFixture {static int Main(string[] args){try{if(args.Length>0 && args[0]=="bootstrap"){LifecyclePanel.ControllerRequest(args[1],"ensureControl").GetAwaiter().GetResult();return 0;}if(args.Length>0 && args[0]=="phone"){PhoneConnection.Run(args[1],args[2],args[3]=="true").GetAwaiter().GetResult();return 0;}if(args.Length>0 && args[0]=="reject-stop"){try{PhoneConnection.Run(args[1],"Stop",false).GetAwaiter().GetResult();return 8;}catch(System.InvalidOperationException){return 0;}}if(args.Length>0){try{PhoneConnection.ResolveRoot(args[0]);return 2;}catch{return 0;}}if(PhoneConnection.Root!=${JSON.stringify(project)})return 3;if(!PhoneConnection.ReadLog().Contains("synthetic phone log"))return 4;return 0;}catch{return 5;}}}
`);
 const csc=path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
 execFileSync(csc,['/nologo','/target:exe','/out:'+exe,'/r:System.Web.Extensions.dll','/r:System.Windows.Forms.dll','/r:System.Drawing.dll',path.join(source,'desktop/LifecyclePanel.cs'),fixture],{windowsHide:true,stdio:'pipe'});
 execFileSync(exe,[],{windowsHide:true,stdio:'pipe'});
 // Run the actual compiled C# bootstrap/phone methods against existing client code and a filesystem-only controller.
 for(const relative of ['control/dsh.mjs','control/lifecycle.mjs','control/prerequisites.mjs','control/services.mjs','lifecycle/core.mjs','lifecycle/entries.mjs','Polaris-DSH/versions.mjs']){const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.copyFileSync(path.join(source,relative),file);}
 const stopFile=path.join(stateDir,'desktop-fixture-stop'),eventsFile=path.join(stateDir,'desktop-fixture-requests.json'),bootsFile=path.join(stateDir,'desktop-fixture-boots.json');
 stopDesktopFixture=async()=>{const file=path.join(stateDir,'status.json');if(!fs.existsSync(file))return;const current=readJson(file);if(current.fixtureRoot!==root||!current.pid)return;fs.writeFileSync(stopFile,'stop');let gone=false;for(let i=0;i<100;i++){try{process.kill(current.pid,0);}catch(error){if(error.code==='ESRCH'){gone=true;break;}throw error;}await new Promise(resolve=>setTimeout(resolve,25));}assert(gone,'temporary desktop controller must exit before cleanup');};
 fs.writeFileSync(path.join(root,'lifecycle/controller.mjs'),`
import fs from 'node:fs';import path from 'node:path';import {atomicJson} from ${JSON.stringify(pathToFileURL(path.join(source,'lifecycle/core.mjs')).href)};
const root=${JSON.stringify(root)},state=${JSON.stringify(stateDir)},id='desktop-'+process.pid;
if(process.env.POLARIS_ROOT!==root)throw Error('Wrong desktop bootstrap root');
const read=(name,fallback)=>{try{return JSON.parse(fs.readFileSync(path.join(state,name),'utf8'));}catch{return fallback;}};
const boots=read('desktop-fixture-boots.json',[]);boots.push(process.pid);atomicJson(path.join(state,'desktop-fixture-boots.json'),boots);
const publish=()=>atomicJson(path.join(state,'status.json'),{heartbeat:Date.now(),pid:process.pid,controllerId:id,fixtureRoot:root,busy:false,actions:['ensureControl']});
fs.mkdirSync(path.join(state,'requests'),{recursive:true});fs.mkdirSync(path.join(state,'receipts'),{recursive:true});publish();
setInterval(()=>{if(fs.existsSync(path.join(state,'desktop-fixture-stop')))process.exit(0);for(const name of fs.readdirSync(path.join(state,'requests'))){const file=path.join(state,'requests',name),req=JSON.parse(fs.readFileSync(file,'utf8'));fs.unlinkSync(file);const events=read('desktop-fixture-requests.json',[]);events.push(req);atomicJson(path.join(state,'desktop-fixture-requests.json'),events);atomicJson(path.join(state,'receipts',name),{id:req.id,controllerId:req.controllerId,status:'completed',result:{ready:true}});}publish();},50);
`);
 fs.writeFileSync(path.join(stateDir,'preferences.json'),JSON.stringify({version:1,backend:'Strata',browser:true,phone:true,pet:false,blender:false}));
 fs.unlinkSync(path.join(stateDir,'status.json'));
 const runCompiled=args=>execFileSync(exe,args,{windowsHide:true,stdio:'ignore',timeout:20000});
 runCompiled(['bootstrap',root]);runCompiled(['bootstrap',root]);assert.equal(readJson(bootsFile).length,1,'warm bootstrap reuses one controller');
 runCompiled(['phone',root,'Start','false']);const beforeStop=readJson(eventsFile).length;runCompiled(['reject-stop',root]);assert.equal(readJson(eventsFile).length,beforeStop,'unconfirmed Stop submits nothing');runCompiled(['phone',root,'Stop','true']);
 const desktopRequests=readJson(eventsFile);assert.deepEqual(desktopRequests.map(req=>req.action),['ensureControl','ensureControl','startPhone','stopPhone']);assert.equal(desktopRequests.at(-1).confirmInterrupt,true);assert.equal(new Set(desktopRequests.map(req=>req.id)).size,4);assert.equal(fs.readFileSync(path.join(project,'temp/phone-connection.log'),'utf8'),'synthetic phone log','desktop no longer writes a helper transcript');
 await stopDesktopFixture();fs.writeFileSync(path.join(stateDir,'status.json'),JSON.stringify({heartbeat:0,controllerId:'stale-desktop',actions:['ensureControl']}));
 let staleRejected=false;try{runCompiled(['phone',root,'Start','false']);}catch(error){staleRejected=error.status===5;}assert(staleRejected,'stale controller rejects compiled phone mutation');assert.equal(readJson(eventsFile).length,4);assert.equal(readJson(bootsFile).length,1,'phone mutation has no automatic bootstrap/replay fallback');
 delete values.phoneProjectRoot;save();
 const before=ports.length;probe=createProbe();assert.equal(await probe.check(),false);assert.equal(ports.length,before);assert.match(probe.error(),/Phone settings unavailable/);
 execFileSync(exe,[root],{windowsHide:true,stdio:'pipe'});
 values.phoneProjectRoot=project;values.phoneDshUrl='http://example.invalid:43127';save();
 assert.equal(await probe.check(),false);assert.equal(ports.length,before,'invalid endpoint causes no network probe');
 fs.unlinkSync(path.join(stateDir,'polaris-root.json'));assert.equal(await createProbe().check(),false);
 console.log('PASS phone configuration: existing probe role with alternate endpoint; explicit/legacy reader root; both legacy phone-dependent maintenance readers; compiled real desktop resolver/log reader and bootstrap/phone request methods; one controller, no unconfirmed/stale mutation or replay; spaces/apostrophes; missing/invalid configuration rejects only phone work. No real service, installer, credential or route accessed.');
}finally{
 await stopDesktopFixture();
 if(originalRoot===undefined)delete process.env.POLARIS_ROOT;else process.env.POLARIS_ROOT=originalRoot;
 assert.equal(path.dirname(path.resolve(temp)),path.resolve(os.tmpdir()));
 assert(path.basename(temp).startsWith('polaris-phone'));
 fs.rmSync(temp,{recursive:true,force:true});
}
