import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {services} from './services.mjs';
import {lifecycle} from './lifecycle.mjs';
import {createServer} from './server.mjs';
import {saveSelection} from '../cmps/library.mjs';
const source=fileURLToPath(new URL('../',import.meta.url));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-registry-'));
let healthServer,control,receiptWorker,stopCold=async()=>{};
try{
 fs.mkdirSync(path.join(temp,'config'));fs.mkdirSync(path.join(temp,'.private/config'),{recursive:true});
 fs.mkdirSync(path.join(temp,'.private/ppis'));
 fs.cpSync(path.join(source,'cmps'),path.join(temp,'cmps'),{recursive:true});
 saveSelection(temp,{persona:'gpt-astra-chan',publicPersona:'gpt-astra-chan',role:'standard',level:'standard',autoSwitch:false,confidenceThreshold:.8});
 const configFile=path.join(temp,'config/services.json'),localFile=path.join(temp,'.private/config/local.json');
 const data=JSON.parse(fs.readFileSync(path.join(source,'config/services.json'),'utf8'));
 assert.equal(data.services.length,18);assert.equal(new Set(data.services.map(s=>s.id)).size,18);
 const requests=[];let rejectHealth=false;
 healthServer=http.createServer((req,res)=>{
  requests.push({method:req.method,auth:req.headers.authorization,url:req.url});
  const authenticated=req.headers.authorization==='Bearer synthetic-token';
  res.writeHead(rejectHealth?503:req.method==='POST'&&!authenticated?401:200,{'Content-Type':'application/json'});
  res.end(JSON.stringify({status:'ok',privateFixture:'never return this health body'}));
 });
 await new Promise(resolve=>healthServer.listen(0,'127.0.0.1',resolve));
 const privateOrigin='http://127.0.0.1:'+healthServer.address().port;
 for(const row of data.services){
  if(['ppis-memory','ppis-assembly','embeddings'].includes(row.id))row.url={local:'fixtureEndpoint'};
  if(row.start.kind==='ppis')row.start.path='fixture launcher.ps1';
 }
 const local={values:{fixtureEndpoint:privateOrigin,ppisToken:'.private/ppis/token',sitrepStateDir:path.join(temp,'state'),sitrepProjectRoot:path.join(temp,'engine')}};
 const save=()=>{fs.writeFileSync(configFile,JSON.stringify(data));fs.writeFileSync(localFile,JSON.stringify(local));};save();
 fs.writeFileSync(path.join(temp,'.private/ppis/token'),'synthetic-token');
 const registry=services(temp),ops=lifecycle(temp,path.join(temp,'dsh'),()=>{throw Error('No real executor allowed.');},registry);
 assert.equal(registry.get('ppis-memory').url,privateOrigin);
 assert.equal(registry.get('speech').url,null);
 const extrasFile=path.join(temp,'.private/config/extra-connections.json');
 fs.writeFileSync(extrasFile,'{incomplete');
 assert.equal(registry.get('ppis-memory').url,privateOrigin);
 fs.unlinkSync(extrasFile);
 assert.throws(()=>registry.get('phone-dsh'),/Local setting missing/);
 assert.equal((await registry.check('embeddings')).ok,true);
 assert.deepEqual(await ops.health(),{memory:{ok:true},assembly:{ok:true}});
 assert.equal(requests.filter(r=>r.method==='POST'&&r.auth==='Bearer synthetic-token').length,2);
 const fixtureHost=path.join(temp,'dsh'),controllerState=path.join(fixtureHost,'.dsh-local/launchpad');
 fs.mkdirSync(controllerState,{recursive:true});fs.mkdirSync(path.join(controllerState,'receipts'));fs.mkdirSync(path.join(controllerState,'requests'));
 const host=data.services.find(row=>row.id==='host-dsh');host.launch={cwd:fixtureHost};host.controller={stateDir:controllerState,recoveryModule:path.join(fixtureHost,'recovery.mjs')};fs.writeFileSync(path.join(fixtureHost,'recovery.mjs'),'export function recoverUserState(){}');save();
 fs.writeFileSync(path.join(controllerState,'status.json'),JSON.stringify({heartbeat:Date.now(),controllerId:'registry-fixture',actions:['ppisStart','ppisStop','ppisRestart','ensureTailscale','ensurePrerequisites','stopSpeech','stopDatabase','CheckSnowLuma','StartRouter'],busy:false}));
 fs.writeFileSync(path.join(controllerState,'preferences.json'),JSON.stringify({version:1,backend:'Strata',browser:true,phone:false,pet:false,blender:false}));
 const mutations=[];
 receiptWorker=setInterval(()=>{for(const name of fs.readdirSync(path.join(controllerState,'requests'))){const file=path.join(controllerState,'requests',name),req=JSON.parse(fs.readFileSync(file));mutations.push(req);fs.writeFileSync(path.join(controllerState,'receipts',name),JSON.stringify({id:req.id,controllerId:req.controllerId,status:'completed',result:{status:req.action.slice(4),component:req.component}}));fs.unlinkSync(file);}},10);
 let executed=[];
 control=createServer(temp,{dshRoot:path.join(temp,'dsh'),executePpis:async(file,args)=>{executed.push({file,args});return {stdout:'{"memory":true,"assembly":true}'};}});
 await new Promise(resolve=>control.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+control.address().port;
 const readPpis=()=>fetch(origin+'/api/ppis').then(r=>r.json());
 const result=await readPpis();
 assert.equal(result.memory,true);assert.equal(result.assembly,true);assert.equal(result.services['ppis-memory'].state,'Healthy');assert.equal(result.services['ppis-assembly'].state,'Healthy');
 assert.deepEqual(result.health,{memory:{ok:true},assembly:{ok:true}});
 assert.equal(executed.length,1);assert.equal(executed[0].args[4],path.join(temp,'fixture launcher.ps1'));
 assert.deepEqual(executed[0].args.slice(5),['-Action','Status','-Component','All']);
 assert.equal(requests.filter(r=>r.method==='POST').length,4,'both Control and lifecycle use the changed private endpoint');
 const metadata=await(await fetch(origin+'/api/lifecycle')).json();
 const serialized=JSON.stringify(metadata);
 for(const privateValue of [privateOrigin,'synthetic-token','never return this health body','fixture launcher.ps1'])assert(!serialized.includes(privateValue));
 assert.equal(metadata.registry.services.find(s=>s.id==='phone-dsh').configured,false);
 assert.equal(metadata.registry.services.find(s=>s.id==='ppis-memory').configured,true);
 for(const action of ['Start','Stop','Restart']){
  const response=await fetch(origin+'/api/ppis',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action,component:'Memory'})});
  assert.equal(response.status,200);const completed=await response.json();assert.equal(completed.status,action);assert.equal(completed.requestId,mutations.at(-1).id);assert.equal(mutations.at(-1).action,'ppis'+action);assert.equal(mutations.at(-1).component,'Memory');assert.equal(executed.length,1,'mutations do not invoke the Control executor');
 }
 // Begin with no controller process/status; bootstrap only a harmless filesystem-receipt fixture.
 clearInterval(receiptWorker);receiptWorker=null;
 const statusFile=path.join(controllerState,'status.json'),stopFile=path.join(controllerState,'fixture-stop'),eventsFile=path.join(controllerState,'fixture-requests.json'),bootsFile=path.join(controllerState,'fixture-boots.json');
 const readFixture=file=>JSON.parse(fs.readFileSync(file,'utf8'));
 stopCold=async()=>{
  if(!fs.existsSync(statusFile))return;
  const current=readFixture(statusFile);if(current.fixtureRoot!==temp||!Number.isInteger(current.pid))return;
  fs.writeFileSync(stopFile,'stop');let stopped=false;
  for(let attempt=0;attempt<100;attempt++){try{process.kill(current.pid,0);}catch(error){if(error.code==='ESRCH'){stopped=true;break;}throw error;}await new Promise(resolve=>setTimeout(resolve,25));}
  assert(stopped,'synthetic controller must exit before fixture cleanup/rebootstrap');fs.unlinkSync(statusFile);fs.unlinkSync(stopFile);
 };
 const fakeController=path.join(temp,'lifecycle/controller.mjs');fs.mkdirSync(path.dirname(fakeController),{recursive:true});
 fs.writeFileSync(fakeController,`
import fs from 'node:fs';import path from 'node:path';import {atomicJson} from ${JSON.stringify(pathToFileURL(path.join(source,'lifecycle/core.mjs')).href)};
const state=${JSON.stringify(controllerState)},root=${JSON.stringify(temp)},id='fixture-'+process.pid;
if(process.env.POLARIS_ROOT!==root)throw Error('Wrong bootstrap root');
const read=(name,fallback)=>{try{return JSON.parse(fs.readFileSync(path.join(state,name),'utf8'));}catch{return fallback;}};
const boots=read('fixture-boots.json',[]);boots.push(process.pid);atomicJson(path.join(state,'fixture-boots.json'),boots);
const publish=()=>atomicJson(path.join(state,'status.json'),{serviceObservations:Object.fromEntries(['model-strata','host-dsh'].map(id=>[id,{at:Date.now(),healthy:true,group:'core'}])),heartbeat:Date.now(),controllerId:id,pid:process.pid,fixtureRoot:root,busy:false,actions:['ppisStart','ppisStop','ppisRestart','ensureTailscale','ensurePrerequisites','stopSpeech','stopDatabase','CheckSnowLuma','StartRouter']});
publish();setInterval(()=>{if(fs.existsSync(path.join(state,'fixture-stop')))process.exit(0);for(const name of fs.readdirSync(path.join(state,'requests')).filter(name=>name.endsWith('.json'))){const file=path.join(state,'requests',name),req=JSON.parse(fs.readFileSync(file,'utf8'));fs.unlinkSync(file);const events=read('fixture-requests.json',[]);events.push(req);atomicJson(path.join(state,'fixture-requests.json'),events);const optional=fs.existsSync(path.join(state,'fixture-optional-failure')),failed=fs.existsSync(path.join(state,'fixture-pet-failure'))&&req.action==='stopPet'||fs.existsSync(path.join(state,'fixture-stop-failure'))&&req.action==='stopSpeech'||optional&&req.action==='ensureTailscale'||fs.existsSync(path.join(state,'fixture-core-failure'))&&req.action==='apply';atomicJson(path.join(state,'receipts',name),{id:req.id,controllerId:req.controllerId,status:failed?'failed':'completed',...(failed?{error:'Synthetic selected operation failed'}:{result:{status:req.action.slice(4),component:req.component,...(optional&&req.action==='apply'?{optionalFailures:{startPhone:'Synthetic optional phone failure'}}:{})}})});}publish();},50);
`);
 fs.unlinkSync(statusFile);assert(!fs.existsSync(statusFile));assert(!fs.existsSync(bootsFile));
 let collected=0;const collectCold=()=>{const events=readFixture(eventsFile);mutations.push(...events.slice(collected));collected=events.length;};
 const waitLifecycle=async(expectedStage,timeout=20000)=>{
  const end=Date.now()+timeout;let result,cause;
  while(Date.now()<end){
   try{result=await(await fetch(origin+'/api/lifecycle',{signal:AbortSignal.timeout(Math.max(1,end-Date.now()))})).json();}
   catch(error){cause=error;break;}
   if(!result.busy&&result.stage===expectedStage)return result;
   await new Promise(resolve=>setTimeout(resolve,25));
  }
  throw Error('Synthetic lifecycle did not reach '+expectedStage+'; last state: '+JSON.stringify(result),{cause});
 };
 await assert.rejects(waitLifecycle('Never completes',250),/Never completes; last state:.*"busy":false.*"stage":"Not launched"/,'idle without the expected result must time out with last-state diagnostics');
 const mutationCount=mutations.length,executorCount=executed.length;
 const lifecycleStart=await fetch(origin+'/api/lifecycle',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'Start'})});assert.equal(lifecycleStart.status,202);
 let finished=await waitLifecycle('Core Polaris running');
 assert.equal(finished.busy,false);assert.equal(finished.error,null,'cold Start must bootstrap its controller');collectCold();assert.equal(readFixture(bootsFile).length,1);assert.equal(readFixture(statusFile).fixtureRoot,temp);assert.deepEqual(mutations.slice(mutationCount).map(row=>row.action),['apply','ensurePrerequisites','ppisStart']);assert.equal(executed.length,executorCount,'lifecycle mutations never invoke Control executors');
 const choicesURL=origin+'/api/launch-config',requestJSON={'Content-Type':'application/json',Origin:origin};
 const migrated=await (await fetch(choicesURL)).json();
 assert.equal(migrated.snowluma,false);assert.equal(migrated.qqRouter,false);
 for(const [snowluma,qqRouter] of [[true,false],[false,true],[true,true],[false,false]]){
  const saved=await fetch(choicesURL,{method:'PUT',headers:requestJSON,body:JSON.stringify({snowluma,qqRouter})});
  assert.equal(saved.status,200);
  assert.deepEqual(await (await fetch(choicesURL)).json(),{...migrated,snowluma,qqRouter});
  const before=readFixture(eventsFile).length;
  assert.equal((await fetch(origin+'/api/lifecycle',{method:'POST',headers:requestJSON,body:JSON.stringify({action:'Start'})})).status,202);
  await waitLifecycle('Core Polaris running');
  assert.deepEqual(readFixture(eventsFile).slice(before).map(r=>r.action).filter(a=>['CheckSnowLuma','StartRouter'].includes(a)),
   [...(snowluma?['CheckSnowLuma']:[]),...(qqRouter?['StartRouter']:[])]);
 }
 collectCold();
 fs.writeFileSync(path.join(controllerState,'preferences.json'),JSON.stringify({version:1,backend:'Strata',browser:true,phone:true,pet:false,blender:false}));fs.writeFileSync(path.join(controllerState,'fixture-optional-failure'),'synthetic');
 await fetch(origin+'/api/lifecycle',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'Start'})});const optionalStart=await waitLifecycle('Core Polaris running');assert.equal(optionalStart.error,null,'optional Tailscale/phone failures cannot fail healthy core');assert.equal(optionalStart.details.core,'Healthy');assert(optionalStart.details.optional.phone&&optionalStart.details.optional.startPhone);collectCold();
 fs.writeFileSync(path.join(controllerState,'fixture-core-failure'),'synthetic');await fetch(origin+'/api/lifecycle',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'Start'})});const failedStart=await waitLifecycle('Needs attention');assert.match(failedStart.error,/Workspace/,'failed core request still fails startup');collectCold();
 for(const name of ['fixture-optional-failure','fixture-core-failure'])fs.unlinkSync(path.join(controllerState,name));
 await stopCold();assert(!fs.existsSync(statusFile),'cold Stop begins without a controller');
 const beforeStop=mutations.length;
 assert.equal((await fetch(origin+'/api/lifecycle',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'Stop'})})).status,400);assert.equal(mutations.length,beforeStop);
 assert.equal((await fetch(origin+'/api/lifecycle',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'Stop',confirmInterrupt:true})})).status,202);
 finished=await waitLifecycle('All Polaris workloads stopped');
 assert.equal(finished.busy,false);assert.equal(finished.error,null,'cold Stop must bootstrap its controller');collectCold();assert.equal(readFixture(bootsFile).length,2);assert.deepEqual(mutations.slice(beforeStop).map(row=>row.action),['stopPet','stopSpeech','ppisStop','ppisStop','ppisStop','ppisStop','stopDatabase','stopDsh','stopStrata']);assert.equal(executed.length,executorCount);
 // New explicit actions require confirmation and preserve the exact shared-service boundary.
 const postLifecycle=value=>fetch(origin+'/api/lifecycle',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(value)});
 for(const action of ['StopPolaris','StopAll'])assert.equal((await postLifecycle({action})).status,400);
 const beforePolaris=mutations.length;
 assert.equal((await postLifecycle({action:'StopPolaris',confirmInterrupt:true})).status,202);
 assert.equal((await postLifecycle({action:'StopAll',confirmInterrupt:true})).status,400,'Busy lifecycle rejects a competing stop');
 const stopped=await waitLifecycle('Polaris services stopped; DSH and Strata remain running');assert.equal(stopped.error,null);collectCold();
 const polarisMutations=mutations.slice(beforePolaris);
 assert.deepEqual(polarisMutations.map(r=>[r.action,r.component]),[['stopPet',undefined],['stopSpeech',undefined],['ppisStop','Inspector'],['ppisStop','Assembly'],['ppisStop','Memory'],['ppisStop','Embeddings'],['stopDatabase',undefined]]);
 assert.match(stopped.stage,/DSH and Strata remain running/);assert.equal(Object.keys(stopped.details).length,7);assert.equal(stopped.details.Pet,'Stopped');assert.equal(polarisMutations[0].confirmInterrupt,true,'Pet close keeps the interrupt confirmation');
 const beforeAll=mutations.length;assert.equal((await postLifecycle({action:'StopAll',confirmInterrupt:true})).status,202);assert.equal((await waitLifecycle('All Polaris workloads stopped')).error,null);collectCold();
 assert.deepEqual(mutations.slice(beforeAll).map(r=>[r.action,r.component]),[...polarisMutations.map(r=>[r.action,r.component]),['stopDsh',undefined],['stopStrata',undefined]]);
 // A failed target is visible and does not prevent remaining admitted stops.
 fs.writeFileSync(path.join(controllerState,'fixture-stop-failure'),'yes');const beforeFailure=mutations.length;
 assert.equal((await postLifecycle({action:'StopPolaris',confirmInterrupt:true})).status,202);const failedStop=await waitLifecycle('Needs attention');collectCold();
 assert.match(failedStop.error,/Some components could not stop/);assert.match(failedStop.details.Speech,/Failed/);assert.equal(failedStop.details.Database,'Stopped');assert.equal(mutations.length-beforeFailure,7);
 fs.unlinkSync(path.join(controllerState,'fixture-stop-failure'));
 fs.writeFileSync(path.join(controllerState,'fixture-pet-failure'),'yes');const beforePetFailure=mutations.length;
 assert.equal((await postLifecycle({action:'StopPolaris',confirmInterrupt:true})).status,202);const failedPet=await waitLifecycle('Needs attention');collectCold();
 assert.match(failedPet.error,/Pet:/);assert.match(failedPet.details.Pet,/Failed/);assert.equal(failedPet.details.Speech,'Stopped');assert.equal(failedPet.details.Database,'Stopped');
 assert.deepEqual(mutations.slice(beforePetFailure).map(r=>[r.action,r.component]),polarisMutations.map(r=>[r.action,r.component]),'Pet failure must not skip later approved targets or start an app');
 fs.unlinkSync(path.join(controllerState,'fixture-pet-failure'));

 rejectHealth=true;
 assert.equal((await readPpis()).health.memory.ok,false);
 assert.equal((await ops.health()).assembly.ok,false);rejectHealth=false;
 // A missing credential cannot silently downgrade the authenticated check.
 fs.unlinkSync(path.join(temp,'.private/ppis/token'));
 const beforeRequests=requests.length;
 assert.equal((await registry.check('ppis-memory')).ok,false);assert.equal(requests.length,beforeRequests);
 fs.writeFileSync(path.join(temp,'.private/ppis/token'),'synthetic-token');
 const memory=data.services.find(s=>s.id==='ppis-memory');
 memory.start.path='../outside.ps1';save();
 assert.throws(()=>ops.command('Start'),/Invalid PPIS launch reference/);
 assert.equal(ops.status().busy,false);
 const beforeExec=executed.length;
 assert.equal((await fetch(origin+'/api/ppis')).status,400);assert.equal(executed.length,beforeExec);
 memory.start.path='fixture launcher.ps1';
 memory.url='file:///not-an-endpoint';save();assert.throws(()=>registry.get('ppis-memory'),/Invalid service URL/);
 memory.url={local:'fixtureEndpoint'};save();
 memory.health.method='DELETE';save();
 assert.throws(()=>ops.command('Start'),/Invalid health reference/);assert.equal(ops.status().busy,false);
 memory.health.method='POST';save();
 fs.writeFileSync(localFile,'{"privateFixture":"withheld-value", bad json');
 const hidden=JSON.stringify(registry.summary());assert(!hidden.includes('withheld-value'));assert(!hidden.includes(temp));
 save();
 fs.writeFileSync(configFile,'{"services": bad json');
 assert.equal((await fetch(origin+'/api/cmps')).status,200,'settings stay available on malformed registry');
 assert.equal((await fetch(origin+'/api/ppis')).status,400);assert.equal(executed.length,beforeExec);
 fs.unlinkSync(configFile);
 assert.equal((await fetch(origin+'/api/cmps')).status,200,'settings stay available on missing registry');
 assert.equal((await fetch(origin+'/api/lifecycle')).status,200);
 const start=await fetch(origin+'/api/lifecycle',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{"action":"Start"}'});
 assert.equal(start.status,400);assert.equal(executed.length,beforeExec);assert.equal(ops.status().busy,false);
 console.log('PASS registry: 18 public IDs; same alternate private endpoint in Control/lifecycle; authenticated health; existing executor arguments; private-safe metadata/errors; optional missing; invalid/missing configuration rejects PPIS/lifecycle mutation while settings stay available. optional Tailscale/phone failure with healthy core and failing core request; cold lifecycle Start/Stop each bootstrap one synthetic controller; no production services controlled.');
}finally{
 if(receiptWorker)clearInterval(receiptWorker);
 await stopCold();
 if(control)await new Promise(resolve=>control.close(resolve));
 if(healthServer)await new Promise(resolve=>healthServer.close(resolve));
 fs.rmSync(temp,{recursive:true,force:true});
}
