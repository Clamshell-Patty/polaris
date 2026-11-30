// Canonical supervisor/IPC checks: synthetic roots, no real-launch execution.
import {installExtraFixture} from '../control/extra-connections.fixture.mjs';

import {EventEmitter} from 'node:events';
import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';import {randomUUID} from 'node:crypto';import {fileURLToPath,pathToFileURL} from 'node:url';
import {atomicJson,readJson,defaults,preferences,plan,launchUrl} from './core.mjs';
import {controllerRoots,registryCatalog,launchTarget,REPOSITORY_ROOT} from './entries.mjs';
import {profileContext} from './profile-context.mjs';
import {controllerState,requestApplication,waitApplication,launcherStatus,serviceActions} from '../control/dsh.mjs';
import {lifecycle} from '../control/lifecycle.mjs';
import * as workCore from './core.mjs';
import * as workStates from '../control/services.mjs';
const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-controller-'));
const root=path.join(fixture,'repository with spaces 测试'),host=path.join(fixture,'original external host 模型'),state=path.join(fixture,'separate queue');
const oldRoot=process.env.POLARIS_ROOT;let child,duplicate,owner,unrelated;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(test,label){for(let i=0;i<120;i++){if(await test())return;await sleep(75);}throw Error('Timed out: '+label);}
try{
 for(const dir of [path.join(root,'config'),path.join(root,'.private/config'),state,host])fs.mkdirSync(dir,{recursive:true});
 const data=JSON.parse(fs.readFileSync(path.join(REPOSITORY_ROOT,'config/services.json'),'utf8')),values={};
 function set(reference,value){assert(reference?.local);values[reference.local]=value;}
 function touch(file,text='synthetic'){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);}
 for(const row of data.services){
  const cwd=row.id==='host-dsh'?host:path.join(fixture,row.id);
  fs.mkdirSync(cwd,{recursive:true});
  if(row.launch)for(const [key,reference]of Object.entries(row.launch)){
   if(key==='required'){for(const [index,ref]of Object.entries(reference)){const file=path.join(cwd,index+'.asset');touch(file);set(ref,file);}continue;}
   let value=key==='cwd'?cwd:key==='entry'?(row.id==='model-strata'?'start.cmd':'start.ps1'):key==='stopEntry'?'stop.ps1':key==='model'?'synthetic-model':key==='hostname'?'phone.example.invalid':path.join(cwd,key+'.exe');
   set(reference,value);if(['exe','cli'].includes(key))touch(value);if(['entry','stopEntry'].includes(key))touch(path.join(cwd,value),'throw "Synthetic application must never run"');
  }
  if(row.url&&typeof row.url==='object')set(row.url,(row.id==='qq-transport'?'ws':'http')+'://127.0.0.1:49391/');
  function seed(item){if(item&&typeof item==='object'){if(item.local&&!Object.hasOwn(values,item.local))values[item.local]=path.join(cwd,'synthetic-reference');else for(const value of Object.values(item))seed(value);}}
  seed(row);
 }
 const hostRow=data.services.find(row=>row.id==='host-dsh'),recovery=path.join(host,'extensions/recovery.mjs');
 touch(recovery,'export function recoverUserState(){return {fixture:true};}');
 const hostInstall=process.env.POLARIS_TEST_DSH_ROOT;
 const identityModule=hostInstall?path.join(hostInstall,'extensions/xplatform/process-owner.mjs'):path.join(path.dirname(controllerRoots(REPOSITORY_ROOT).recoveryModule),'process-owner.mjs');
 const identityUrl=pathToFileURL(identityModule).href;
 const identityFixture=path.join(path.dirname(recovery),'process-owner.mjs');
 const identityExports='export * from '+JSON.stringify(identityUrl)+';';
 touch(identityFixture,identityExports);
 const {currentProcessOwner}=await import(identityUrl),identity=currentProcessOwner();
 set(hostRow.controller.stateDir,state);set(hostRow.controller.recoveryModule,recovery);
 fs.writeFileSync(path.join(root,'config/services.json'),JSON.stringify(data));
 fs.writeFileSync(path.join(root,'.private/config/local.json'),JSON.stringify({values}));
 installExtraFixture(root);
 process.env.POLARIS_ROOT=root;
 const roots=controllerRoots(root),catalog=registryCatalog(root);
 assert.equal(roots.hostRoot,host);assert.equal(roots.stateDir,state);assert.notEqual(roots.codeRoot,host);
 assert.equal(roots.codeRoot,path.dirname(fileURLToPath(import.meta.url)),'Controller code root must be its module folder, independent of host/state and folder depth.');
 const cli=spawnSync(process.execPath,[fileURLToPath(new URL('entries.mjs',import.meta.url)),'--roots'],{cwd:fixture,env:{...process.env,POLARIS_ROOT:root},encoding:'utf8'});assert.equal(cli.status,0,cli.stderr);assert(/^[\x00-\x7f]*$/.test(cli.stdout));assert.equal(JSON.parse(cli.stdout).hostRoot,host);
 assert.equal(controllerState(host,root),state);assert.equal(launchTarget(catalog,'Dsh',host).cwd,host);
 assert.equal(fs.existsSync(path.join(host,'config/launchpad.components.json')),false);
 for(const backend of ['Strata','LmStudio'])for(let bits=0;bits<16;bits++){
  const p={...defaults,backend,browser:!!(bits&1),pet:!!(bits&2),blender:!!(bits&4),phone:!!(bits&8)};
  assert.deepEqual(preferences(p),p);const actions=plan(p,{dsh:false,ownedDsh:false,strata:false,lmLoaded:0});
  assert(actions.includes('startDsh'));if(p.phone)assert(actions.indexOf('startPhone')>actions.indexOf('startDsh'));
 }
 assert.throws(()=>plan({...defaults,backend:'LmStudio'},{dsh:true,ownedDsh:true,applied:defaults,strata:false,lmLoaded:0}),/changed/);
 const origin='http://127.0.0.1:49380',link=origin+'/?token=synthetic';
 assert.equal(launchUrl('dsh web: '+link,origin),link);assert.equal(launchUrl('dsh web: http://192.0.2.1:49380/?token=synthetic',origin),null);
 assert.equal(launchUrl('dsh web: http://bad%url',origin),null);assert.equal(launchUrl('dsh web: '+link),null);
 const env={USERPROFILE:path.join(fixture,'original-user'),LOCALAPPDATA:path.join(fixture,'original-user/AppData/Local')};
 const physical=path.join(env.LOCALAPPDATA,'DeepSeekHarness/synthetic-dsh/profiles/web/package.json');
 assert(profileContext(env,{realpathSync:{native:()=>physical}},'synthetic-dsh').ready);
 assert(!profileContext(env,{realpathSync:{native:()=>path.join(root,'redirected')}},'synthetic-dsh').ready);
 assert(!profileContext(env,{realpathSync:{native:()=>physical}},null).ready);
 // Both retained entry modes reach a disposable desktop entry, never a real app.
 const redirect=fs.readFileSync(fileURLToPath(new URL('retained-entry/scripts/launchpad/Desktop-Launchpad.ps1',import.meta.url)),'utf8');
 const retainedWrapper=path.join(host,'scripts/launchpad/Desktop-Launchpad.ps1');touch(retainedWrapper,redirect);
 const marker=path.join(fixture,'redirect-reached.txt');
 touch(path.join(root,'Start-Polaris.cmd'),'@echo off\r\necho retained-entry-fixture>"'+marker+'"\r\nexit /b 0\r\n');
 atomicJson(path.join(host,'.dsh-local/launchpad/polaris-root.json'),{root});
 for(const configuredRoot of [root,'']){
  const result=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',retainedWrapper],{cwd:fixture,env:{...process.env,POLARIS_ROOT:configuredRoot},windowsHide:true,encoding:'utf8',timeout:15000});
  assert.equal(result.status,0,result.stderr);assert.equal(fs.readFileSync(marker,'utf8').trim(),'retained-entry-fixture');fs.unlinkSync(marker);
 }
 const controller=fileURLToPath(new URL('controller.mjs',import.meta.url));
 const boot=()=>spawn(process.execPath,[controller,'--test-state',state],{cwd:fixture,env:{...process.env,POLARIS_ROOT:root},windowsHide:false,stdio:['ignore','pipe','pipe']});
 // Exercise real startup with a living unrelated PID, never a Windows service.
 async function staleLock(label,previous,{legacy=false,probeOverride}={}){
  const directory=path.join(state,'controller.lock');fs.mkdirSync(directory);
  const file=path.join(directory,'owner.json'),bytes=Buffer.from(JSON.stringify(previous));fs.writeFileSync(file,bytes);
  if(legacy){const earlier=new Date(Date.now()-60000);fs.utimesSync(file,earlier,earlier);}
  const before=fs.readdirSync(state).filter(name=>name.startsWith('controller.lock.stale-'));
  if(probeOverride)touch(identityFixture,probeOverride);
  let errors='';child=boot();child.stdout.resume();child.stderr.on('data',data=>{errors=(errors+data).slice(-4000);});
  await wait(()=>{try{return readJson(file).pid===child.pid;}catch{return false;}},label+' startup '+errors);
  const archived=fs.readdirSync(state).filter(name=>name.startsWith('controller.lock.stale-')&&!before.includes(name));
  assert.equal(archived.length,1,label+' keeps stale evidence');assert(fs.readFileSync(path.join(state,archived[0],'owner.json')).equals(bytes));
  process.kill(previous.pid,0); // Original unrelated process must still be alive.
  const current=readJson(file);assert(current.processIdentity);assert.notEqual(current.id,previous.id);
  await wait(()=>{try{return readJson(path.join(state,'status.json')).controllerId===current.id;}catch{return false;}},label+' heartbeat');
  const stopId=randomUUID();atomicJson(path.join(state,'requests',stopId+'.json'),{version:1,id:stopId,controllerId:current.id,action:'detach'});
  await wait(()=>child.exitCode!==null,label+' empty detach');assert.equal(child.exitCode,0,errors);assert(!fs.existsSync(directory));
  touch(identityFixture,identityExports);
 }
 await staleLock('legacy reused live PID',{pid:process.pid,id:randomUUID()},{legacy:true});
 await staleLock('exact reused live PID',{pid:process.pid,id:randomUUID(),processIdentity:{...identity,creationFileTime:(BigInt(identity.creationFileTime)-10000000n).toString()}});
 const foreignProbe='export {currentProcessOwner,isSameOwner} from '+JSON.stringify(identityUrl)+';export function probeProcessOwner(){return '+JSON.stringify({...identity,imagePath:path.win32.join('C:\\Windows','System32','svchost.exe')})+';}';
 await staleLock('legacy other executable',{pid:process.pid,id:randomUUID()},{probeOverride:foreignProbe});
 unrelated=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command','Start-Sleep -Seconds 120'],{windowsHide:true,stdio:'ignore'});
 await new Promise((resolve,reject)=>{unrelated.once('spawn',resolve);unrelated.once('error',reject);});
 const deniedProbe='export {currentProcessOwner,isSameOwner} from '+JSON.stringify(identityUrl)+';export function probeProcessOwner(){throw Object.assign(Error("unavailable"),{code:"EPERM"});}';
 await staleLock('protected foreign process via CIM',{pid:unrelated.pid,id:randomUUID()},{probeOverride:deniedProbe});
 unrelated.kill();await new Promise(resolve=>unrelated.once('exit',resolve));
 const otherNodeIdentity={...identity,imagePath:path.win32.join('C:\\alternate-node',path.basename(process.execPath))};
 const replacementOwner={pid:process.pid,id:randomUUID(),processIdentity:identity};
 for(const [label,record,probe,expected=record]of [
  ['matching identity',{pid:process.pid,id:randomUUID(),processIdentity:identity},identityExports],
  ['matching other Node path',{pid:process.pid,id:randomUUID(),processIdentity:otherNodeIdentity},'export {currentProcessOwner,isSameOwner} from '+JSON.stringify(identityUrl)+';export function probeProcessOwner(){return '+JSON.stringify(otherNodeIdentity)+';}'],
  ['uncertain legacy',{pid:process.pid,id:randomUUID()},identityExports],
  ['invalid identity',{pid:process.pid,id:randomUUID(),processIdentity:{}},identityExports],
  ['denied lookup',{pid:process.pid,id:randomUUID()},'export {currentProcessOwner,isSameOwner} from '+JSON.stringify(identityUrl)+';export function probeProcessOwner(){throw Object.assign(Error("unavailable"),{code:"EPERM"});}'],
  ['owner replaced during probe',{pid:process.pid,id:randomUUID(),processIdentity:{...identity,creationFileTime:(BigInt(identity.creationFileTime)-10000000n).toString()}},'export {currentProcessOwner,isSameOwner} from '+JSON.stringify(identityUrl)+';import fs from "node:fs";export function probeProcessOwner(){fs.writeFileSync('+JSON.stringify(path.join(state,'controller.lock/owner.json'))+','+JSON.stringify(JSON.stringify(replacementOwner))+');return '+JSON.stringify(identity)+';}',replacementOwner]
 ]){
  const directory=path.join(state,'controller.lock'),file=path.join(directory,'owner.json');fs.mkdirSync(directory);const bytes=Buffer.from(JSON.stringify(record));fs.writeFileSync(file,bytes);touch(identityFixture,probe);
  duplicate=boot();duplicate.stdout.resume();duplicate.stderr.resume();await new Promise((resolve,reject)=>{duplicate.once('exit',code=>code===0?resolve():reject(Error(label+' refusal failed')));duplicate.once('error',reject);});
  assert(fs.readFileSync(file).equals(Buffer.from(JSON.stringify(expected))),label+' must preserve lock');fs.unlinkSync(file);fs.rmdirSync(directory);
 }
 touch(identityFixture,identityExports);
 let errors='';child=boot();child.stderr.on('data',data=>{errors=(errors+data).slice(-4000);});child.stdout.resume();
 await wait(()=>{try{owner=readJson(path.join(state,'controller.lock/owner.json'));return owner.pid===child.pid;}catch{return false;}},'canonical owner '+errors);
 await wait(()=>{try{return readJson(path.join(state,'status.json')).controllerId===owner.id;}catch{return false;}},'status');
 duplicate=boot();duplicate.stdout.resume();duplicate.stderr.resume();await new Promise((resolve,reject)=>{duplicate.once('exit',code=>code===0?resolve():reject(Error('Duplicate failed')));duplicate.once('error',reject);});
 assert.equal(readJson(path.join(state,'controller.lock/owner.json')).id,owner.id);
 function send(action,fields={}){const id=randomUUID();atomicJson(path.join(state,'requests',id+'.json'),{version:1,id,controllerId:owner.id,action,preferences:defaults,...fields});return id;}
 send('apply',{controllerId:randomUUID()});await sleep(650);assert.equal(readJson(path.join(state,'status.json')).lastRequest,null);
 const invalid=send('apply',{preferences:{version:99}});await wait(()=>{const s=readJson(path.join(state,'status.json'));return s.lastRequest===invalid&&!s.busy;},'invalid preferences');
 assert.match(readJson(path.join(state,'status.json')).message,/Saved choices/);
 await assert.rejects(requestApplication(host,{action:'stopDsh'},root),/Confirm/);
 const unconfirmed=send('stopDsh');await wait(()=>{const s=readJson(path.join(state,'status.json'));return s.lastRequest===unconfirmed&&!s.busy;},'confirmation boundary');assert.match(readJson(path.join(state,'status.json')).message,/confirmation/);
 const missingPreferences=send('apply',{preferences:null});await wait(()=>{const s=readJson(path.join(state,'status.json'));return s.lastRequest===missingPreferences&&!s.busy;},'missing preferences rejects without losing controller');assert.match(readJson(path.join(state,'status.json')).message,/Saved choices/);
 const manualCheck=send('checkStatus');await wait(()=>{const s=readJson(path.join(state,'status.json'));return s.lastRequest===manualCheck&&!s.busy&&fs.existsSync(path.join(state,'receipts',manualCheck+'.json'));},'manual check receipt');const checked=readJson(path.join(state,'receipts',manualCheck+'.json'));assert.equal(checked.status,'completed');assert(checked.result.checkedAt>0);assert.equal(readJson(path.join(state,'status.json')).checkedAt,checked.result.checkedAt);
 const guarded=send('apply');await wait(()=>{const s=readJson(path.join(state,'status.json'));return s.lastRequest===guarded&&!s.busy;},'no-real-launch guard');
 const after=readJson(path.join(state,'status.json'));assert.match(after.message,/Fixture mode cannot launch/);assert.deepEqual(after.owned,{dsh:false,strata:false});assert.equal(after.canOpenDsh,false);
 assert.equal(JSON.stringify(after).includes('token='),false);assert(launcherStatus(host,root).available);
 const fixtureRoot=process.env.POLARIS_ROOT;process.env.POLARIS_ROOT=path.join(fixture,'missing-default-root');
 try{const client=lifecycle(root,host,()=>{throw Error('No PPIS execution in fixture');});client.command('Cancel');await sleep(650);assert.equal(client.status().error,null,'Cancel must use the explicit registry root');}finally{process.env.POLARIS_ROOT=fixtureRoot;}
 await requestApplication(host,{action:'cancel'},root);await sleep(650);assert.equal(readJson(path.join(state,'status.json')).lastRequest,guarded);
 // Actual executor source, with local nonlaunching dependencies: verify boundary arguments and closed-Control recovery.
 const controllerSource=fs.readFileSync(controller,'utf8'),executorSource=controllerSource.slice(controllerSource.indexOf('async function executeService(req){'),controllerSource.indexOf('function receipt(req,'));
 // Stop Polaris finishes at the dedicated database stop; it ends the full-core request, preserving DSH/Strata.
 const intentSource=controllerSource.slice(controllerSource.indexOf("  if(['apply','startDsh','restartDsh']"),controllerSource.indexOf('  const role='));
 const coreIntent=new Function('action','initial',`const req={action};let coreRequested=initial;${intentSource};return coreRequested;`);
 assert.equal(coreIntent('stopDatabase',true),false,'Stop Polaris must clear full-core demand so intentionally stopped PPIS shows Off');
 for(const action of ['apply','startDsh','restartDsh'])assert.equal(coreIntent(action,false),true,'Explicit Start still requests core');
 assert.equal(coreIntent('stopSpeech',true),true,'Speech-only unload does not stop core');
 assert.equal(workStates.serviceState({at:Date.now(),present:false,reachable:false,required:coreIntent('stopDatabase',true)}).state,'Off');
 assert.equal(workStates.serviceState({at:Date.now(),present:false,reachable:false,required:coreIntent('apply',false)}).state,'Failed','Unexpected required absence stays Failed');
 // Exercise the actual helper spawn boundary without running any host command.
 // Actual apply source: missing phone/pet/browser helpers must not turn successful core startup into failure.
 // Actual observation path: OFF is valid absence, not a failed observation.
 const observationCalls=[];
 const observeSource=controllerSource.slice(controllerSource.indexOf('async function observe('),controllerSource.indexOf('function publish()'));
 const observer=new Function('deps',`const {path,Date,services,run,sitrep,getJson,componentPort,portOpen,phoneReachable,readJson,polarisRoot,root,codeRoot,ps,catalog}=deps;const fixtureIndex=-1,observationMaxAgeMs=90000,applied=null,coreRequested=false,pendingRoles={},optionalFailures={},requested={};let lastCheckedAt=0,dockerObservation=null,processError=false,processes={},observed={},speechObservation=null,connectionObservations={},selectedBackend,serviceObservations;${observeSource};return {observe,snapshot:()=>serviceObservations};`)({path,Date,catalog:{strata:{controllerPath:'/health'},lmStudio:{controllerPath:'/api/v1/models'}},polarisRoot:root,root:host,codeRoot:root,ps:'synthetic-powershell',readJson:()=>({backend:'Strata'}),componentPort:()=>49391,getJson:async()=>null,portOpen:async()=>false,phoneReachable:async()=>false,sitrep:async workers=>{observationCalls.push(['speech',workers]);return {evidence:{at:Date.now(),present:false,reachable:false}};},run:async(exe,args)=>{observationCalls.push(['run',args]);return JSON.stringify(args.some(arg=>String(arg).endsWith('Connections.ps1'))?{router:{state:'OFF',detail:'Stopped'},snowluma:{state:'OFF',detail:'SnowLuma stopped'}}:{dsh:[],strata:[],pet:[],blender:[],speechWorkers:0});},services:()=>({sample:async({extra})=>extra})});
 await observer.observe({slow:true});
 assert.equal(workStates.serviceState(observer.snapshot()['qq-router']).state,'Off','stopped unrequested router must be Off, not stale/Failed');
 assert.equal(workStates.serviceState({...observer.snapshot()['qq-router'],requested:true}).state,'Failed','stopped requested router must still fail');
 assert.match(workStates.serviceState({...observer.snapshot()['qq-router'],requested:true}).detail,/stopped/i,'requested absence retains a useful reason');
 assert.equal(workStates.serviceState({...observer.snapshot()['qq-router'],at:Date.now()-86400000}).state,'Off','manual observation retains its original stopped result');
 assert.equal(workStates.serviceState({...observer.snapshot()['qq-router'],available:false}).state,'Failed','real unavailable observations remain failed');
 assert.equal(observationCalls.find(row=>row[0]==='speech')[1],0,'speech uses the shared zero-worker inventory');
 const slowCalls=observationCalls.length,cachedAt=observer.snapshot()['qq-router'].at;
 await observer.observe();
 assert.equal(observationCalls.length,slowCalls+1,'fast wait observation runs inventory only, no QQ/speech helper');
 assert.equal(observer.snapshot()['qq-router'].at,cachedAt,'fast checks must not invent a new QQ observation time');
 const intervals=[],observationTimes=[];let fakeNow=0,publishes=0;
 const footer=controllerSource.slice(controllerSource.indexOf('// No launch on controller startup'));
 const scheduler=await new (Object.getPrototypeOf(async function(){}).constructor)('deps',`const {setInterval,Date,fs,profile,publish}=deps;let processing=false,busy=false,lastObserve=0,stage,message,lastError;const idleObserveMs=60000,requests='fixture';async function observe(options){observationTimes.push([Date.now(),options]);lastObserve=Date.now();}const observationTimes=deps.observationTimes;${footer};return {busy:value=>busy=value};`)({setInterval:(fn,ms)=>intervals.push({fn,ms}),Date:{now:()=>fakeNow},fs:{readdirSync:()=>[]},profile:{ready:true},publish:()=>publishes++,observationTimes});
 const heartbeat=intervals.find(row=>row.ms===1000).fn,tick=intervals.find(row=>row.ms===500).fn;
 fakeNow=59999;await tick();assert.equal(observationTimes.length,1,'no expensive idle checks before a minute');
 heartbeat();assert(publishes>=2,'heartbeat is independent from expensive observations');
 fakeNow=60000;await tick();assert.equal(observationTimes.length,1,'manual mode must not observe after an idle minute');
 scheduler.busy(true);fakeNow=120000;await tick();assert.equal(observationTimes.length,1,'idle checks never run, including during active requests');
 heartbeat();assert(publishes>=3);
 const applySource=controllerSource.slice(controllerSource.indexOf('async function apply('),controllerSource.indexOf('function checkCancelled()'));
 const coreCalls=[];let failCore=false;
 const applyFixture=new Function('deps',`const {preferences,plan,observe,verifyCommonEntries,requireFiles,checkProfile,launchTarget,portOpen,componentPort,recoverUserState,startStrata,desktop,run,waitFor,launchVisible,petAction,openDsh,phoneAction,pairPhone,publish,checkCancelled,runSteps,path,root,catalog,ps,process}=deps;let observed={strata:true,lmServer:false,dsh:false},applied=null,url='synthetic',stage,message,optionalFailures={},cancelled=false;const alive=()=>false;const requested={};${applySource};return value=>apply(value,true);`)({preferences:workCore.preferences,plan:()=>['startDsh','startPhone','showPet','openDsh','pairPhone'],observe:async()=>{},verifyCommonEntries:()=>{},requireFiles:()=>{throw Error('Synthetic optional helper missing');},checkProfile:()=>{},launchTarget:()=>{},portOpen:async()=>false,componentPort:()=>49398,recoverUserState:()=>{},startStrata:async()=>{},desktop:async()=>{},run:async()=>{},waitFor:async()=>{},launchVisible:async()=>{if(failCore)throw Error('Synthetic core launch failed');coreCalls.push('dsh');},petAction:async()=>{throw Error('Synthetic optional pet failed');},openDsh:async()=>{throw Error('Synthetic optional browser failed');},phoneAction:async()=>{throw Error('Synthetic optional phone failed');},pairPhone:async()=>{throw Error('Synthetic optional QR failed');},publish:()=>{},checkCancelled:()=>{},runSteps:workCore.runSteps,path,root:host,catalog:{phone:{cwd:host}},ps:'synthetic-powershell',process:{env:{}}});
 const coreResult=await applyFixture({...defaults,phone:true,pet:true});assert.equal(coreResult.workspaceReady,true);assert.deepEqual(coreCalls,['dsh']);assert.deepEqual(Object.keys(coreResult.optionalFailures),['startPhone','showPet','openDsh','pairPhone']);
 failCore=true;await assert.rejects(applyFixture({...defaults,phone:true,pet:true}),/Synthetic core launch failed/);
 const helperSource=controllerSource.slice(controllerSource.indexOf('function run(executable,'),controllerSource.indexOf('function desktop(executable,'));
 const helperCalls=[],helperEnv={PSModulePath:'synthetic PowerShell 7 modules',KEEP:'unchanged'},helperPs='synthetic-WindowsPowerShell';
 const helperRun=new Function('deps',`const {fixtureIndex,root,ps,spawn,process}=deps;${helperSource};return run;`)({fixtureIndex:-1,root:host,ps:helperPs,process:{env:helperEnv},spawn:(exe,args,options)=>{helperCalls.push({exe,args,options});const child=new EventEmitter();child.stdout=new EventEmitter();child.stdin=new EventEmitter();child.stdin.end=value=>{helperCalls.at(-1).input=value;queueMicrotask(()=>child.emit('close',0));};return child;}});
 await helperRun(helperPs,['-NoProfile','synthetic.ps1'],20000,'synthetic input',true);
 assert.equal(Object.hasOwn(helperCalls[0].options.env??helperEnv,'PSModulePath'),false,'Windows PowerShell resolves its own module path');
 assert.equal(helperEnv.PSModulePath,'synthetic PowerShell 7 modules','parent environment unchanged');
 assert.equal(helperCalls[0].options.env.KEEP,'unchanged');assert.equal(helperCalls[0].options.cwd,host);assert.equal(helperCalls[0].options.windowsHide,true);assert.deepEqual(helperCalls[0].options.stdio,['pipe','pipe','ignore']);assert.deepEqual(helperCalls[0].args,['-NoProfile','synthetic.ps1']);assert.equal(helperCalls[0].input,'synthetic input');
 await helperRun('synthetic-other-command',[]);assert.equal(helperCalls[1].options.env.PSModulePath,helperEnv.PSModulePath,'non-PowerShell environment retained');
 // Regression: execute the actual QQ branch and actual runner with a nested long-lived dummy.
 // A descendant must not hold up successful Start; no host helper or application is executed.
 const pipeRoot=path.join(fixture,'nested-startup'),pidFile=path.join(pipeRoot,'worker.pid');fs.mkdirSync(pipeRoot);
 const quotePs=value=>"'"+value.replaceAll("'","''")+"'";
 const worker=path.join(pipeRoot,'worker.ps1'),producer=path.join(pipeRoot,'producer.ps1');
 fs.writeFileSync(worker,'Start-Sleep -Seconds 30');
 fs.writeFileSync(producer,`$p=Start-Process powershell.exe -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',${quotePs(worker)}) -WindowStyle Hidden -PassThru -RedirectStandardOutput ${quotePs(path.join(pipeRoot,'worker.stdout'))} -RedirectStandardError ${quotePs(path.join(pipeRoot,'worker.stderr'))}\n$p.Id|Set-Content -LiteralPath ${quotePs(pidFile)}\nexit 0`);
 const wrapper=`$p=Start-Process powershell.exe -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',${quotePs(producer)}) -WindowStyle Hidden -PassThru -RedirectStandardOutput ${quotePs(path.join(pipeRoot,'producer.stdout'))} -RedirectStandardError ${quotePs(path.join(pipeRoot,'producer.stderr'))};$null=$p.Handle;if(-not $p.WaitForExit(6000)){throw 'Fixture start failed'};@{ok=$true}|ConvertTo-Json -Compress`;
 const realRun=new Function('deps',`const {fixtureIndex,root,ps,spawn,process}=deps;${helperSource};return run;`)({fixtureIndex:-1,root:pipeRoot,ps:'powershell.exe',spawn,process});
 let failing=false;
 const nestedExecute=new Function('deps',`const {services,polarisRoot,root,ps,path,run}=deps;const fixtureIndex=-1,checkCancelled=()=>{};${executorSource};return executeService;`)({services:()=>({}),polarisRoot:root,root:host,ps:'powershell.exe',path,run:(exe,args,timeout,input,capture)=>realRun(exe,['-NoProfile','-Command',failing?'exit 7':wrapper],4000,input,capture)});
 try{
  assert.deepEqual(await nestedExecute({action:'StartRouter'}),{ok:true});
  await wait(()=>fs.existsSync(pidFile),'dummy pid');const pid=Number(fs.readFileSync(pidFile,'utf8').replace(/^\uFEFF/,''));
  process.kill(pid,0); // Start completed while its daemon still lives.
  failing=true;await assert.rejects(nestedExecute({action:'CheckSnowLuma'}),/Control command failed/);
  await assert.rejects(nestedExecute({action:'StopSnowLuma'}),/confirmation/);
 }finally{
  if(fs.existsSync(pidFile)){
   const pid=Number(fs.readFileSync(pidFile,'utf8').replace(/^\uFEFF/,''));assert(Number.isInteger(pid)&&pid>0);
   const cleanup=spawnSync('powershell.exe',['-NoProfile','-Command',`$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}';if($p -and $p.CommandLine.Contains(${quotePs(worker)})){Stop-Process -Id ${pid} -Force}`],{windowsHide:true,encoding:'utf8',timeout:10000});assert.equal(cleanup.status,0,cleanup.stderr);
  }
 }
 // Actual PPIS launcher/executor regression: new daemons must not retain the reply pipe.
 const ppisRoot=path.join(fixture,'ppis-capture'),ppisEntry=path.join(ppisRoot,'Restart-PPIS.ps1');fs.mkdirSync(ppisRoot);
 fs.copyFileSync(path.join(REPOSITORY_ROOT,'ppis/Restart-PPIS.ps1'),ppisEntry);
 const pythonCheck=spawnSync('python.exe',['-c','import sys; print(sys.executable)'],{windowsHide:true,encoding:'utf8',timeout:10000});assert.equal(pythonCheck.status,0,'Installed Python is required for the isolated PPIS launcher regression');const fixturePython=pythonCheck.stdout.trim();
 fs.writeFileSync(path.join(ppisRoot,'Runtime.ps1'),`$ppisPython=${quotePs(fixturePython)}\n$ppisLibrary=${quotePs(ppisRoot)}\n`);
 const dummyEntries=['memory','assembly'].map(name=>{const file=path.join(ppisRoot,name,'server.py');fs.mkdirSync(path.dirname(file));fs.writeFileSync(file,'import time\ntime.sleep(45)\n');return file;});
 const captureDirectories=[],captureFs={...fs,mkdtempSync:template=>{const dir=fs.mkdtempSync(template);captureDirectories.push(dir);return dir;}};
 const ppisRun=new Function('deps',`const {fixtureIndex,root,ps,spawn,process,fs,os,path}=deps;${helperSource};return run;`)({fixtureIndex:-1,root:ppisRoot,ps:'powershell.exe',spawn,process,fs:captureFs,os,path});
 let ppisCommand=`function Get-NetTCPConnection {param($LocalPort,$State,$ErrorAction);return @()}; & ${quotePs(ppisEntry)} -Action Start -Component All`,ppisTimeout=3000;
 const ppisExecute=new Function('deps',`const {services,polarisRoot,root,ps,path,run}=deps;const fixtureIndex=-1,checkCancelled=()=>{};${executorSource};return executeService;`)({services:()=>({get:()=>({start:{kind:'ppis',path:ppisEntry}})}),polarisRoot:root,root:host,ps:'powershell.exe',path,run:(exe,args,timeout,input,capture)=>ppisRun(exe,['-NoProfile','-ExecutionPolicy','Bypass','-Command',ppisCommand],ppisTimeout,input,capture)});
 const noCaptureLeft=()=>{assert(captureDirectories.length>0,'PPIS must use file capture');assert(captureDirectories.every(dir=>!fs.existsSync(dir)),'Temporary reply directory leaked');};
 try{
  const result=await ppisExecute({action:'ppisStart',component:'All'});
  assert.deepEqual(Object.keys(result).sort(),['component','message','started','status']);assert.equal(result.status,'Start');assert.equal(result.component,'All');assert.match(result.message,/Command completed/);assert.equal(result.started.length,2);
  for(const worker of result.started){assert.deepEqual(Object.keys(worker).sort(),['component','log','pid']);process.kill(worker.pid,0);}noCaptureLeft();
  ppisCommand='exit 7';await assert.rejects(ppisExecute({action:'ppisStart',component:'All'}),/Control command failed/);noCaptureLeft();
  ppisCommand='Start-Sleep -Seconds 10';ppisTimeout=800;await assert.rejects(ppisExecute({action:'ppisStart',component:'All'}),/Control command timed out/);noCaptureLeft();ppisTimeout=3000;
  ppisCommand="[Console]::Out.Write('not-json')";await assert.rejects(ppisExecute({action:'ppisStart',component:'All'}),SyntaxError);noCaptureLeft();
  await assert.rejects(ppisRun('polaris-missing-fixture-'+randomUUID(),[],1000,undefined,'file'),/Control command could not start/);noCaptureLeft();
  await assert.rejects(ppisRun('powershell.exe',['-NoProfile','-Command',"[Console]::Out.Write(('x' * 1048577))"],3000,undefined,'file'),/output.*limit/i);noCaptureLeft();
 }finally{
  const cleanup=spawnSync('powershell.exe',['-NoProfile','-Command',`$targets=@(Get-CimInstance Win32_Process|Where-Object {$_.ExecutablePath -eq ${quotePs(fixturePython)} -and ($_.CommandLine.Contains(${quotePs(dummyEntries[0])}) -or $_.CommandLine.Contains(${quotePs(dummyEntries[1])}))});foreach($target in $targets){Stop-Process -Id $target.ProcessId -Force};$remaining=@(Get-CimInstance Win32_Process|Where-Object {$_.ExecutablePath -eq ${quotePs(fixturePython)} -and ($_.CommandLine.Contains(${quotePs(dummyEntries[0])}) -or $_.CommandLine.Contains(${quotePs(dummyEntries[1])}))});if($remaining.Count){throw 'Fixture workers remain'}`],{windowsHide:true,encoding:'utf8',timeout:10000});assert.equal(cleanup.status,0,'Owned PPIS dummy cleanup failed');
 }
 // Canonical receipt boundary publishes both surfaces' phone results to the existing shared log.
 const receiptSource=controllerSource.slice(controllerSource.indexOf('function receipt(req,'),controllerSource.indexOf('async function stopOwned()'));
 const phoneRoot=path.join(fixture,'synthetic phone'),receiptRoot=path.join(fixture,'synthetic receipts');fs.mkdirSync(receiptRoot);
 const writeReceipt=new Function('deps',`const {atomicJson,path,fs,receipts,id,catalog}=deps;${receiptSource};return receipt;`)({atomicJson,path,fs,receipts:receiptRoot,id:'synthetic-controller',catalog:{phone:{cwd:phoneRoot}}});
 const phoneLog=path.join(phoneRoot,'temp/phone-connection.log'),phoneReq={id:randomUUID(),action:'startPhone'};
 fs.mkdirSync(path.dirname(phoneLog),{recursive:true});fs.writeFileSync(phoneLog,'Synthetic retained helper output\r\n');
 writeReceipt(phoneReq,'running');writeReceipt(phoneReq,'completed',{ok:true});
 writeReceipt({...phoneReq,id:randomUUID(),action:'stopPhone'},'failed',undefined,'synthetic private error');
 const log=fs.readFileSync(phoneLog,'utf8');assert(log.startsWith('Synthetic retained helper output\r\n'));assert.match(log,/Start phone connection requested/);assert.match(log,/Start phone connection completed/);assert.match(log,/Stop phone connection failed/);assert(log.includes(phoneReq.id));assert(!log.includes('synthetic private error'));
 const previousLog=log;writeReceipt({id:randomUUID(),action:'StartRouter'},'completed',{ok:true});assert.equal(fs.readFileSync(phoneLog,'utf8'),previousLog);
 // Retained-log failure must not overturn an already-recorded successful operation.
 fs.rmSync(phoneLog);fs.mkdirSync(phoneLog);writeReceipt(phoneReq,'completed',{ok:true});assert.equal(readJson(path.join(receiptRoot,phoneReq.id+'.json')).status,'completed');
 const calls=[];let online=false,wrongControl=false,cancelExecutor=false,speechWorkers=0,speechHost=true,speechPaused=true,speechUnknown=false;
 const makeExecutor=mode=>new Function('deps',`const {fixtureIndex,services,polarisRoot,root,ps,run,prerequisites,tailscale,stopDatabase,observe,processes,observed,processError,checkCancelled,publish,desktop,portOpen,sleep,process,fetch,installedFile,path,launchTarget,registryCatalog,extraConnections}=deps;let stage;${executorSource};return executeService;`)({
  fixtureIndex:mode,services:()=>({get:key=>key==='control'?{url:'http://127.0.0.1:49392'}:{start:{kind:'ppis',path:path.join(root,'ppis/Restart-PPIS.ps1')}}}),polarisRoot:root,root:host,ps:'synthetic-powershell',path,process:{execPath:'synthetic-node'},
  stopDatabase:async()=>{calls.push(['stopDatabase']);return {mongo:'Stopped',search:'Stopped'};},observe:async()=>{},processes:{dsh:speechHost?[{}]:[],speechWorkers},observed:{dsh:speechHost},processError:speechUnknown,run:async(...args)=>{calls.push(['run',...args]);return '{"ok":true}';},prerequisites:async(...args)=>{calls.push(['prerequisites',...args]);return {docker:'Running'};},tailscale:async(...args)=>{calls.push(['tailscale',...args]);return 'Running';},checkCancelled:()=>{if(cancelExecutor)throw Error('cancelled');},publish:()=>{},
  desktop:async(...args)=>{calls.push(['desktop',...args]);online=true;},portOpen:async()=>online,sleep:async()=>{},fetch:async(url,options)=>{if(options?.method==='POST'){assert.equal(new URL(url).pathname,'/api/speech');assert.deepEqual(JSON.parse(options.body),{action:'unload'});assert.equal(options.headers.Origin,'http://127.0.0.1:49392');calls.push(['speechUnload']);return {ok:true,json:async()=>({paused:speechPaused})};}assert(online,'HTTP readiness cannot precede closed-Control start');return {ok:true,json:async()=>({service:wrongControl?'other':'Polaris lifecycle'})};},extraConnections:workStates.extraConnections,installedFile:file=>file,launchTarget:()=>({entry:'synthetic.ps1',cwd:host}),registryCatalog:()=>({})
 });
 const execute=makeExecutor(-1);
 for(const action of ['ppisStart','ppisStop','ppisRestart']){await execute({action,component:'Memory'});assert.deepEqual(calls.at(-1)[2].slice(-4),['-Action',action.slice(4),'-Component','Memory']);}
 await assert.rejects(execute({action:'ppisStart',component:'Unknown'}),/Unknown PPIS/);
 await execute({action:'ppisStop',component:'Inspector'});assert.deepEqual(calls.at(-1)[2].slice(-4),['-Action','Stop','-Component','Inspector']);
 await assert.rejects(execute({action:'ppisStart',component:'Inspector'}),/Unknown PPIS/);
 for(const action of ['stopSpeech','stopDatabase'])await assert.rejects(execute({action}),/confirmation/);
 await execute({action:'stopDatabase',confirmInterrupt:true});assert.equal(calls.at(-1)[0],'stopDatabase');
 assert.deepEqual(await execute({action:'stopSpeech',confirmInterrupt:true}),{stopped:true,paused:true});assert.equal(calls.at(-1)[0],'speechUnload');
 speechPaused=false;await assert.rejects(makeExecutor(-1)({action:'stopSpeech',confirmInterrupt:true}),/did not complete/);speechPaused=true;
 speechWorkers=1;await assert.rejects(makeExecutor(-1)({action:'stopSpeech',confirmInterrupt:true}),/absence could not be verified/);speechWorkers=0;
 speechUnknown=true;await assert.rejects(makeExecutor(-1)({action:'stopSpeech',confirmInterrupt:true}),/inventory unavailable/);speechUnknown=false;
 speechHost=false;const beforeSpeechAbsent=calls.length;assert.equal((await makeExecutor(-1)({action:'stopSpeech',confirmInterrupt:true})).alreadyStopped,true);assert.equal(calls.length,beforeSpeechAbsent);speechHost=true;
 await execute({action:'ensurePrerequisites'});assert.equal(calls.at(-1)[0],'prerequisites');assert.equal(calls.at(-1).at(-1),false);
 await execute({action:'ensureTailscale'});assert.equal(calls.at(-1)[0],'tailscale');
 for(const action of ['StartRouter','StopRouter','StopSnowLuma','CheckSnowLuma']){await execute({action,confirmInterrupt:true});assert.equal(calls.at(-1)[2].at(-1),action);}
 const beforeUnconfirmed=calls.length;await assert.rejects(execute({action:'StopRouter'}),/confirmation/);assert.equal(calls.length,beforeUnconfirmed);
 for(const action of ['monitorTools','readerTools']){await execute({action});const call=calls.at(-1);assert.match(call[2].at(-1),/^Start-Process -FilePath '.+' -WorkingDirectory '.+' -ArgumentList .+\.ps1"'$/,'tools open in their own console through an attached helper');}
 online=false;assert.deepEqual(await execute({action:'ensureControl'}),{ready:true,reused:false});const started=calls.filter(row=>row[0]==='desktop').length;
 assert.deepEqual(await execute({action:'ensureControl'}),{ready:true,reused:true});assert.equal(calls.filter(row=>row[0]==='desktop').length,started);
 wrongControl=true;await assert.rejects(execute({action:'ensureControl'}),/occupied/);wrongControl=false;
 const beforeFixture=calls.length;await assert.rejects(makeExecutor(0)({action:'ensurePrerequisites'}),/Fixture mode/);assert.equal(calls.length,beforeFixture);cancelExecutor=true;await assert.rejects(execute({action:'ensureTailscale'}),/cancelled/);cancelExecutor=false;
 atomicJson(path.join(state,'preferences.json'),defaults);
 // Exercise the shipped PowerShell compatibility entry, with original relative dependency names in the synthetic repository.
 for(const relative of ['control/start.ps1','control/dsh.mjs','control/services.mjs','lifecycle/core.mjs','lifecycle/entries.mjs','Polaris-DSH/versions.mjs']){const destination=path.join(root,relative);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(path.join(REPOSITORY_ROOT,relative),destination);}
 const compatibility=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(root,'control/start.ps1'),'-DshRoot',host,'-Component','Dsh'],{cwd:fixture,env:{...process.env,POLARIS_ROOT:root},windowsHide:true,encoding:'utf8',timeout:15000});
 assert.equal(compatibility.status,0,compatibility.stderr);const compatibilityTicket=JSON.parse(compatibility.stdout.trim());assert.equal(compatibilityTicket.status,'queued');await wait(()=>fs.existsSync(path.join(state,'receipts',compatibilityTicket.requestId+'.json'))&&!readJson(path.join(state,'status.json')).busy,'compatibility receipt');assert.equal(readJson(path.join(state,'receipts',compatibilityTicket.requestId+'.json')).action,'startDsh');
 // The real temporary controller rejects execution, busy requests and repeated IDs without launching any helper.
 assert(serviceActions.every(action=>readJson(path.join(state,'status.json')).actions.includes(action)));
 const first=send('ppisStart',{component:'Memory'}),second=send('ensureTailscale');
 await wait(()=>fs.existsSync(path.join(state,'receipts',first+'.json'))&&fs.existsSync(path.join(state,'receipts',second+'.json'))&&!readJson(path.join(state,'status.json')).busy,'service receipts');
 const pair=[first,second].map(id=>readJson(path.join(state,'receipts',id+'.json')));assert.deepEqual(pair.map(row=>row.status).sort(),['failed','rejected']);const executedId=pair.find(row=>row.status==='failed').id;const firstFile=path.join(state,'receipts',executedId+'.json'),firstReceipt=fs.readFileSync(firstFile,'utf8');
 await assert.rejects(waitApplication(host,{requestId:executedId,controllerId:owner.id},root),/Fixture mode/);
 atomicJson(path.join(state,'requests',executedId+'.json'),{version:1,id:executedId,controllerId:owner.id,action:'ppisStart',component:'Memory',preferences:defaults});await sleep(650);assert.equal(fs.readFileSync(firstFile,'utf8'),firstReceipt,'duplicate ID must not execute again');
 const uncertain={requestId:randomUUID(),controllerId:owner.id};const queuedCount=fs.readdirSync(path.join(state,'requests')).length;await assert.rejects(waitApplication(host,uncertain,root,{timeout:1}),/not replayed|no action was replayed/);assert.equal(fs.readdirSync(path.join(state,'requests')).length,queuedCount);
 const requestCount=fs.readdirSync(path.join(state,'requests')).length;await assert.rejects(requestApplication(host,{action:'StopSnowLuma'},root),/Confirm/);assert.equal(fs.readdirSync(path.join(state,'requests')).length,requestCount);
 send('detach');await wait(()=>!fs.existsSync(path.join(state,'controller.lock')),'normal empty detach');
 await wait(()=>child.exitCode!==null,'child exit');assert.equal(child.exitCode,0,errors);
 child=boot();child.stdout.resume();child.stderr.resume();await wait(()=>{try{return readJson(path.join(state,'controller.lock/owner.json')).pid===child.pid;}catch{return false;}},'replacement fixture owner');owner=readJson(path.join(state,'controller.lock/owner.json'));await wait(()=>readJson(path.join(state,'status.json')).controllerId===owner.id,'replacement status');
 atomicJson(path.join(state,'requests',executedId+'.json'),{version:1,id:executedId,controllerId:owner.id,action:'ensurePrerequisites',preferences:defaults});await sleep(650);assert.equal(fs.readFileSync(firstFile,'utf8'),firstReceipt,'consumed ID must survive controller restart');assert.equal(readJson(path.join(state,'status.json')).lastRequest,null);
 send('detach');await wait(()=>child.exitCode!==null,'replacement normal detach');assert.equal(child.exitCode,0);

 console.log('PASS canonical controller: reused live PID/exact identity/other executable recovery with byte-preserved archive and unrelated process retained; matching/uncertain/invalid/denied ownership blocks; PPIS launcher reply with daemons alive, full metadata, cleanup/success/failure/timeout/invalid JSON/spawn error/size limit; nested daemon startup completion before daemon exit, nonzero/confirmation preservation, shared phone receipt log and retained output; distinct code/host/state roots, no legacy catalog/source, 32 setup combinations, original profile/URL trust, same queue clients and retained desktop redirect through explicit root/host locator, duplicate refusal, stale/invalid/confirmation/cancel receipts, receipt-only Control/lifecycle clients, optional-helper failure isolated from core/legacy cancellation, existing executor arguments, Windows PowerShell own-module environment/unchanged parent and other helpers, closed-Control recovery, busy/stale/uncertain requests and persistent duplicate-ID refusal across restart, explicit no-real-launch guard and clean detach. No real Polaris service/application/model started; temporary process fixtures were closed.');
}finally{
 for(const p of [unrelated,duplicate,child])if(p&&p.exitCode===null&&p.signalCode===null){p.kill();await new Promise(resolve=>p.once('exit',resolve));}
 if(oldRoot===undefined)delete process.env.POLARIS_ROOT;else process.env.POLARIS_ROOT=oldRoot;
 assert.equal(path.dirname(fixture),path.resolve(os.tmpdir()));assert(path.basename(fixture).startsWith('polaris-controller-'));
 fs.rmSync(fixture,{recursive:true,force:true});
}

// Speech is optional; a copy without the speech connector skips this part.
if(!fs.existsSync(new URL('../connectors/speech/integrations/native-tts/service.mjs',import.meta.url)))console.log('SKIP: speech connector not present.');
else{
const {TtsService}=await import('../connectors/speech/integrations/native-tts/service.mjs');
const {defaults:ttsDefaults}=await import('../connectors/speech/integrations/native-tts/settings.mjs');
const speechDir=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-stop-speech-'));let engineStops=0;
try{
 const tts=new TtsService({dir:speechDir,catalog:[],engine:{stop:async()=>{engineStops++;}}});
 tts.settings={...ttsDefaults(),enabled:true};tts.records=[{id:randomUUID(),phase:'queued',text:'synthetic pending speech',createdAt:Date.now()}];
 const originalSettings=structuredClone(tts.settings),originalRecords=structuredClone(tts.records);
 assert.equal((await tts.unload()).paused,true);assert.equal(engineStops,1);assert.deepEqual(tts.settings,originalSettings);assert.deepEqual(tts.records,originalRecords);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(speechDir,'state.json'))).records,originalRecords);
 await assert.rejects(tts.enqueue({text:'synthetic new request'},{}),/paused/);
 await tts.unload();assert.equal(engineStops,2);assert.deepEqual(tts.records,originalRecords);
 console.log('PASS: existing native speech unload pauses/unloads, retains enable/voice/settings and pending records, rejects new work, and is repeatable; no synthesis.');
}finally{fs.rmSync(speechDir,{recursive:true,force:true});}
}
