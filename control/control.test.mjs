import {installExtraFixture} from './extra-connections.fixture.mjs';
import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import vm from 'node:vm';import {fileURLToPath} from 'node:url';
import {createServer} from './server.mjs';import {requestApplication,applicationStatus,serviceActions} from './dsh.mjs';
import {saveSelection,settings,assemble,requestRole,reportSession,sessionReports} from '../cmps/library.mjs';
const source=fileURLToPath(new URL('../',import.meta.url)),temp=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-control-'));
const root=path.join(temp,'polaris'),dsh=path.join(temp,'dsh');
const originalPolarisRoot=process.env.POLARIS_ROOT;process.env.POLARIS_ROOT=root;
try{
 for(const name of ['cmps','control'])fs.cpSync(path.join(source,name),path.join(root,name),{recursive:true});
 const defaults={persona:'gpt-astra-chan',publicPersona:'gpt-astra-chan',role:'standard',level:'standard',autoSwitch:true,confidenceThreshold:0.8};
 saveSelection(root,defaults);const file=path.join(root,'.private/cmps/settings.json'),bytes=fs.readFileSync(file,'utf8');
 saveSelection(root,defaults);assert.equal(fs.readFileSync(file,'utf8'),bytes);
 const override=requestRole(root,{action:'switch',role:'software-developer',confidence:1});
 reportSession(root,'fixture-one',assemble(root).display,override);
 assert.equal(sessionReports(root)[0].isOverride,true);assert.equal(sessionReports(root)[0].next.level,'minimum');
 saveSelection(root,{...defaults,role:'roleplay',level:'minimum'});
 assert.equal(settings(root).level,'standard','roleplay enforces long persona');
 assert.equal(sessionReports(root)[0].next.role,'software-developer','save preserves session override');
 saveSelection(root,{...defaults,autoSwitch:false});assert.equal(sessionReports(root)[0].isOverride,false);
 const folder=path.join(dsh,'.dsh-local/launchpad');fs.mkdirSync(folder,{recursive:true});fs.mkdirSync(path.join(dsh,'scripts/launchpad'),{recursive:true});
 fs.mkdirSync(path.join(root,'config'),{recursive:true});
 const registry=JSON.parse(fs.readFileSync(path.join(source,'config/services.json'),'utf8'));
 const host=registry.services.find(row=>row.id==='host-dsh');host.launch={cwd:dsh};host.controller={stateDir:folder,recoveryModule:path.join(dsh,'recovery.mjs')};
 fs.writeFileSync(path.join(dsh,'recovery.mjs'),'export function recoverUserState(){throw Error("No host recovery in fixture");}');
 const engineDir=path.join(temp,'strata'), launchDir=path.join(engineDir,'config','mtp-launch');
 fs.mkdirSync(launchDir,{recursive:true});
 registry.services.find(row=>row.id==='model-strata').launch={cwd:engineDir};
 const profileFile=path.join(launchDir,'profile.json');
 const original={args:['--mtp','models/mtp/rt','--low-ram'],vision:{gpu:false}};
 fs.writeFileSync(profileFile,JSON.stringify(original));
 fs.writeFileSync(path.join(root,'config/services.json'),JSON.stringify(registry));
 installExtraFixture(root);
 fs.writeFileSync(path.join(root,'.private/config/local.json'),JSON.stringify({values:{strataRamProfile:'config/mtp-launch/profile.json'}}));
 const status={serviceObservations:{'host-dsh':{at:Date.now(),present:true,reachable:true},'model-strata':{at:Date.now(),healthy:true}},heartbeat:Date.now(),controllerId:'fixture-controller',actions:['startDsh','startStrata','startPhone','stopPhone','pairPhone',...serviceActions,'readerTools','monitorTools'],canOpenDsh:true,observed:{dsh:false,strata:true},processes:{dsh:[],strata:[{}]},busy:false};
 const statusFile=path.join(folder,'status.json');fs.writeFileSync(statusFile,JSON.stringify(status));fs.writeFileSync(path.join(folder,'preferences.json'),JSON.stringify({version:1,backend:'Strata',browser:true,pet:false,blender:false,phone:false}));
 await assert.rejects(requestApplication(dsh,{action:'stopStrata'}),/Confirm/);
 const server=createServer(root,{dshRoot:dsh});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const origin='http://127.0.0.1:'+server.address().port;
  const ramUrl=origin+'/api/strata-ram';
  const saveRam=(mode,from=origin)=>fetch(ramUrl,{method:'PUT',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify({mode})});
  const ramPage=await (await fetch(origin+'/strata-ram')).text();
  assert.match(ramPage,/button type="button" value="full"/);
  assert.deepEqual(await (await fetch(ramUrl)).json(),{mode:'low'});
  assert.equal((await saveRam('full','http://wrong')).status,403);
  assert.equal((await saveRam('invalid')).status,400);
  assert.deepEqual(await (await saveRam('full')).json(),{mode:'full'});
  assert.deepEqual(JSON.parse(fs.readFileSync(profileFile)),{...original,args:['--mtp','models/mtp/rt','--no-low-ram']});
  assert.deepEqual(await (await saveRam('low')).json(),{mode:'low'});
  assert.deepEqual(JSON.parse(fs.readFileSync(profileFile)),original);
  const configUrl=origin+'/api/launch-config';
  const prefsFile=path.join(folder,'preferences.json'),beforePrefs=fs.readFileSync(prefsFile,'utf8');
  const saveConfig=value=>fetch(configUrl,{method:'PUT',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(value)});
  assert.deepEqual(await(await fetch(configUrl)).json(),{...JSON.parse(beforePrefs),snowluma:false,qqRouter:false});
  assert.equal((await saveConfig({backend:'Strata',phone:false})).status,200);
  assert.equal(fs.readFileSync(prefsFile,'utf8'),beforePrefs,'unchanged save preserves file');
  assert.equal((await saveConfig({backend:'LmStudio',phone:true})).status,200);
  assert.deepEqual(JSON.parse(fs.readFileSync(prefsFile)),{version:1,backend:'LmStudio',browser:true,pet:false,blender:false,phone:true,snowluma:false,qqRouter:false});
  assert.equal((await saveConfig({backend:'Other',phone:true})).status,400);
  assert.equal((await saveConfig({pet:true})).status,200);
  assert.deepEqual(JSON.parse(fs.readFileSync(prefsFile)),{version:1,backend:'LmStudio',browser:true,pet:true,blender:false,phone:true,snowluma:false,qqRouter:false},'partial save changes a supported choice and preserves the others');
  assert.equal((await saveConfig({pet:'yes'})).status,400);
  assert.equal((await saveConfig({unknown:true})).status,400);
  assert.equal((await fetch(configUrl,{method:'PUT',headers:{Origin:'http://wrong','Content-Type':'application/json'},body:'{}'})).status,403);
  fs.writeFileSync(statusFile,JSON.stringify({...status,busy:true}));
  assert.equal((await saveConfig({backend:'Strata',phone:false})).status,400);
  fs.writeFileSync(statusFile,JSON.stringify(status));
  fs.writeFileSync(prefsFile,beforePrefs);
  const badComponent=await fetch(origin+'/api/ppis?component=Unknown');
  assert.equal(badComponent.status,400);assert.match((await badComponent.json()).error,/Unknown PPIS component/);
  const badBody=await fetch(origin+'/api/ppis?component=Memory',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'Start',component:'Unknown'})});
  assert.equal(badBody.status,400);assert.match((await badBody.json()).error,/Unknown PPIS component/);
  for(const action of ['startDsh','startStrata','stopDsh','stopStrata','openDsh','checkStatus']){
   const r=await fetch(origin+'/api/applications',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action,confirmInterrupt:action.startsWith('stop')})});assert.equal(r.status,202);const receipt=await r.json();const queued=JSON.parse(fs.readFileSync(path.join(folder,'requests',receipt.requestId+'.json')));assert.equal(queued.action,action==='openDsh'?'open':action);assert.equal(queued.controllerId,status.controllerId);
  }
  assert.equal((await fetch(origin+'/api/applications',{method:'POST',headers:{Origin:'http://wrong','Content-Type':'application/json'},body:'{}'})).status,403);
  // HTTP must remain pending until its own matching controller receipt completes.
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function queuedAfter(before){for(let n=0;n<80;n++){const name=fs.readdirSync(path.join(folder,'requests')).find(name=>!before.has(name));if(name)return JSON.parse(fs.readFileSync(path.join(folder,'requests',name)));await delay(10);}throw Error('No synthetic request queued');}
  fs.mkdirSync(path.join(folder,'receipts'),{recursive:true});
  for(const action of ['StartRouter','StopRouter','StopSnowLuma','CheckSnowLuma','startPhone','stopPhone','pairPhone']){
   const before=new Set(fs.readdirSync(path.join(folder,'requests')));let settled=false;
   const request=fetch(origin+'/api/connections',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action,confirmInterrupt:/^stop/i.test(action)})}).then(r=>{settled=true;return r;});
   const queued=await queuedAfter(before);assert.equal(queued.action,action);await delay(40);assert.equal(settled,false,'queue submission is not completion: '+action);
   assert.equal((await(await fetch(origin+'/api/connections')).json()).busy,true);
   const receipt={version:1,id:queued.id,controllerId:status.controllerId,action,status:'running'};
   fs.writeFileSync(path.join(folder,'receipts',queued.id+'.json'),JSON.stringify(receipt));await delay(30);assert.equal(settled,false);
   fs.writeFileSync(path.join(folder,'receipts',queued.id+'.json'),JSON.stringify({...receipt,status:'completed',result:{ok:true}}));
   const response=await request;assert.equal(response.status,200);const result=await response.json();assert.equal(result.requestId,queued.id);assert.equal(result.status,'completed');
  }
  for(const action of ['StartRouter','startPhone']){
   const before=new Set(fs.readdirSync(path.join(folder,'requests')));
   const request=fetch(origin+'/api/connections',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action})});const queued=await queuedAfter(before);
   fs.writeFileSync(path.join(folder,'receipts',queued.id+'.json'),JSON.stringify({id:queued.id,controllerId:status.controllerId,status:'failed',error:'Synthetic helper failed'}));
   const response=await request;assert.equal(response.status,400);assert.match((await response.json()).error,/Synthetic helper failed/);
  }
  for(const action of ['readerTools','monitorTools']){
   const response=await fetch(origin+'/api/connections',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action})});assert.equal(response.status,200);assert.equal((await response.json()).status,'queued');
  }
  const beforeRejected=fs.readdirSync(path.join(folder,'requests')).length;
  assert.equal((await fetch(origin+'/api/connections',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'StopRouter'})})).status,400);
  fs.writeFileSync(statusFile,JSON.stringify({...status,busy:true}));await assert.rejects(requestApplication(dsh,{action:'ppisStart',component:'Memory'}),/busy/);assert.equal(fs.readdirSync(path.join(folder,'requests')).length,beforeRejected);fs.writeFileSync(statusFile,JSON.stringify(status));

  const state=await(await fetch(origin+'/api/status')).json();assert.equal(state.sessions.length,1);assert.equal(state.launcher.controllerAvailable,true);assert.equal(state.launcher.services['host-dsh'].state,'Reachable');assert.equal(state.launcher.services['model-strata'].state,'Healthy');
  fs.writeFileSync(statusFile,JSON.stringify({...status,heartbeat:0}));assert.equal((await applicationStatus(dsh)).available,true);assert.equal((await applicationStatus(dsh)).controllerAvailable,false);assert(Object.values((await applicationStatus(dsh)).services).every(row=>row.state==='Failed'));
  await assert.rejects(requestApplication(dsh,{action:'startDsh'}),/Open AI Launchpad/);
 }finally{await new Promise(r=>server.close(r));}
 // Execute the shipped page script: dirty state and no-op submission, no browser required.
 const nodes=new Map(),make=()=>({value:'',checked:false,disabled:false,textContent:'',children:[],style:{},classList:{toggle(){}},append(...x){this.children.push(...x);},replaceChildren(){this.children=[];}});
 const get=id=>{if(!nodes.has(id))nodes.set(id,make());return nodes.get(id);};let puts=0;
 const html=fs.readFileSync(path.join(root,'control/index.html'),'utf8'),script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
 vm.runInNewContext(script,{document:{getElementById:get,createElement:make,querySelectorAll:()=>[],hidden:false},setInterval:()=>{},confirm:()=>true,fetch:async(url,options)=>{if(options?.method==='PUT')puts++;return {ok:true,json:async()=>url==='/api/ppis'?{services:{'ppis-memory':{state:'Healthy'},'ppis-assembly':{state:'Reachable'}}}:url==='/api/cmps'?{apiVersion:5,current:defaults,personas:[{id:'gpt-astra-chan',name:'Astra'}],roles:[{id:'standard',name:'Standard',persona_level:'standard'}],errors:[]}:{sessions:[],launcher:{available:false}}};}});
 await new Promise(r=>setImmediate(r));await get('ppisCheck').onclick();assert.equal(get('ppisState').textContent,'Memory: RDY · Assembly: STBY');assert.equal(get('save').textContent,'Saved');assert.equal(get('save').disabled,true);
 await get('form').onsubmit({preventDefault(){}});assert.equal(puts,0);
 get('autoSwitch').checked=false;get('form').oninput();assert.match(get('save').textContent,/unsaved/);assert.match(get('status').textContent,/Unsaved/);assert.match(get('warning').textContent,/resets/);
 // Execute the shipped Connections page, including pending buttons, completion and failure.
 const cNodes=new Map(),cGet=id=>{if(!cNodes.has(id))cNodes.set(id,{...make(),addEventListener(){}});return cNodes.get(id);};let finishPost;
 const cDocument={getElementById:cGet,createElement:make,querySelectorAll:()=>[cGet('refresh'),...cGet('cards').children.flatMap(row=>row.children.filter(item=>item.onclick))]};
 const cContext=vm.createContext({document:cDocument,location:{hash:''},confirm:()=>true,fetch:async(url,options)=>options?.method==='POST'?new Promise(resolve=>finishPost=resolve):{ok:true,json:async()=>({router:{state:'Healthy'},snowluma:{state:'Reachable'},phone:{state:'Reachable'}})}});
 vm.runInContext(fs.readFileSync(path.join(source,'control/connections.js'),'utf8'),cContext);await new Promise(r=>setImmediate(r));
 assert.match(cGet('cards').children[0].children[0].textContent,/RDY/);assert.match(cGet('cards').children[1].children[0].textContent,/STBY/);
 assert.match(cGet('cards').children[1].children[1].textContent,/Delivery.*not.*checked/i);
 for(const [action,expected]of [['StartRouter','QQ connection started'],['stopPhone','Phone access stopped'],['startPhone','Phone access enabled'],['pairPhone','Phone pairing window opened']]){
  const pending=vm.runInContext(`run('${action}')`,cContext);await new Promise(r=>setImmediate(r));assert.match(cGet('message').textContent,/Starting|Stopping|Enabling|Opening/);assert(cDocument.querySelectorAll().every(b=>b.disabled));
  finishPost({ok:true,json:async()=>({requestId:'synthetic',status:'completed'})});await pending;assert.match(cGet('message').textContent,new RegExp(expected));assert(!cGet('message').textContent.includes('Queued'));assert(cDocument.querySelectorAll().every(b=>!b.disabled));
 }
 const failed=vm.runInContext("run('StartRouter')",cContext);await new Promise(r=>setImmediate(r));finishPost({ok:false,json:async()=>({error:'Synthetic timeout; inspect before retrying.'})});await failed;assert.match(cGet('message').textContent,/Synthetic timeout/);assert(cDocument.querySelectorAll().every(b=>!b.disabled));
 console.log('PASS: matching QQ/phone HTTP receipts, pending buttons, operation failure and shipped Connections messages; role-owned persona length; no-op file preservation; saved overrides preserved; snapshot status/count; stop queue and controller-independent start availability; stop confirmation; stale/origin rejection; actual page dirty-state and no-op submit. No real process controlled.');
}finally{if(originalPolarisRoot===undefined)delete process.env.POLARIS_ROOT;else process.env.POLARIS_ROOT=originalPolarisRoot;fs.rmSync(temp,{recursive:true,force:true});}

const shell=fs.readFileSync(path.join(source,'desktop/ui/index.html'),'utf8'),program=fs.readFileSync(path.join(source,'desktop/Program.cs'),'utf8');
assert(shell.includes("polarisCommand('stop-polaris')\">Stop Polaris"));
// Stop All is confirmed by two clicks in the page; the guard sends the stored command.
assert(shell.includes('data-guard="Confirm stop all" data-command="stop-all"'));assert(shell.includes('polarisCommand(b.dataset.command)'));
assert(program.includes('if(action=="StopPolaris" && MessageBox.Show'),'only Stop Polaris keeps the native dialog');
assert(program.includes('command=="stop-polaris")await LifecycleCommand("StopPolaris")'));assert(program.includes('command=="stop-all")await LifecycleCommand("StopAll")'));
console.log('PASS: distinct Stop Polaris and Stop All shell/native commands; Stop All two-click guard without native dialog.');
