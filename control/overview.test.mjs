import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {webState,controllerEvidence} from './overview.mjs';
import {services,serviceState,serviceStates,observedServices,coreIds,coreState} from './services.mjs';
const now=Date.now(),ev=value=>({at:now,...value});
assert.equal(serviceState(ev({present:false,reachable:false}),now).state,'Off');
assert.equal(serviceState(ev({pending:true}),now).state,'Starting');
assert.equal(serviceState(ev({present:true,reachable:true}),now).state,'Reachable');
assert.equal(serviceState(ev({healthy:true}),now).state,'Healthy');
for(const value of [{required:true,present:false,reachable:false},{healthy:false},{available:false,healthy:true},{at:now-16000,healthy:true},{at:now-16000,present:false,reachable:false}])assert.equal(serviceState(ev(value),now).state,'Failed');
assert.equal(serviceState(ev({preference:true,present:false,reachable:false}),now).state,'Off','saved choice never implies running');
assert.equal(serviceState(ev({at:now-60000,maxAgeMs:90000,healthy:true}),now).state,'Healthy','normal slow idle sample stays fresh');
assert.equal(serviceState(ev({at:now-90001,maxAgeMs:90000,healthy:true}),now).state,'Failed','idle freshness remains bounded');
assert.equal(serviceState(ev({at:now-90001,maxAgeMs:Infinity,healthy:true}),now).state,'Failed');
assert.equal(serviceState(ev({at:now-90001,maxAgeMs:99999999,present:false,reachable:false}),now).state,'Failed','no unbounded Off from cached evidence');
const captured=serviceState(ev({at:now-86400000,manual:true,healthy:true}),now);assert.equal(captured.state,'Healthy','manual last-checked result does not expire');assert.equal(captured.checkedAt,now-86400000);const retained=observedServices({summary:()=>({services:[{id:'fixture',group:'core'}]})},{heartbeat:now-86400000,serviceObservations:{fixture:{at:now-86400000,manual:true,healthy:true}}},now);assert.equal(retained.fixture.state,'Healthy','last checked state is separate from controller availability');assert.equal(serviceState(ev({at:now-86400000,manual:true,available:false,healthy:true}),now).state,'Failed','actual failed check still fails');
assert.equal(webState(200).state,'Reachable');for(const status of [401,403]){assert.equal(webState(status).state,'Reachable');assert.equal(webState(status,true).state,'Healthy');}
assert.equal(webState(0).state,'Off');assert.equal(webState(500,true).state,'Failed');
const s={heartbeat:now,processError:false,observed:{dsh:true,phone:true},processes:{dsh:[{pid:1}]}};
assert.deepEqual(controllerEvidence(s,now),{dsh:true,phone:'Reachable'});assert.deepEqual(controllerEvidence({...s,heartbeat:now-16000},now),{dsh:false,phone:'Failed'});
assert.equal(controllerEvidence({...s,processError:true},now).dsh,false);assert.equal(controllerEvidence(null,now).phone,'Failed');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-status-'));let server;
try{
 let failAuth=false,modelLoaded=true,loadedName='alternate-model';
 server=http.createServer((req,res)=>{const auth=req.method!=='POST'||req.headers.authorization==='Bearer synthetic-health';res.writeHead(!auth||failAuth&&req.method==='POST'?401:200,{'Content-Type':'application/json'});res.end(JSON.stringify(req.url==='/model'?{service:'strata',loaded:modelLoaded,model:loadedName}:req.url==='/manual'?{models:[]}:{status:'ok',privateBody:'never-forward-this'}));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 const rows=coreIds('Strata').map(id=>({id,group:'core',owner:'polaris',url:id==='db-mongo'?origin.replace('http:','mongodb:'):origin,start:{kind:'manual'},health:id==='db-mongo'||id==='host-dsh'?{kind:'tcp'}:{kind:'http',path:id==='model-strata'?'/model':'/',method:id.startsWith('ppis-')?'POST':'GET',...(id.startsWith('ppis-')?{tokenFile:'token',expect:{status:'ok'}}:{})},...(id==='model-strata'?{launch:{model:'fixture-model'}}:{})}));
 rows.push({id:'model-lmstudio',group:'optional',owner:'external',url:origin,start:{kind:'manual'},health:{kind:'http',path:'/manual',method:'GET'}},{id:'ppis-inspector',group:'optional',owner:'polaris',url:origin,start:{kind:'manual'},health:{kind:'tcp'}},{id:'sample-reader',group:'optional',owner:'external',url:null,start:{kind:'request-only'},health:{kind:'request-only'}});
 fs.mkdirSync(path.join(temp,'config'));fs.writeFileSync(path.join(temp,'config/services.json'),JSON.stringify({version:1,services:rows}));fs.writeFileSync(path.join(temp,'token'),'synthetic-health');
 const registry=services(temp),controller={...s,heartbeat:Date.now()},sample=()=>registry.sample({backend:'Strata',controller,required:true});
 let observations=await sample(),states=serviceStates(observations);assert.equal(coreState(states,'Strata'),'Healthy');assert.equal(states['ppis-inspector'].state,'Reachable');assert.equal(states['sample-reader'].state,'Off');
 states['phone-dsh']={state:'Failed'};assert.equal(coreState(states,'Strata'),'Healthy','optional failure cannot fail healthy core');
 states['host-dsh']={state:'Failed'};assert.equal(coreState(states,'Strata'),'Failed','core failure still fails');
 failAuth=true;states=serviceStates(await sample());assert.equal(states['ppis-memory'].state,'Failed');assert.equal(coreState(states,'Strata'),'Failed');failAuth=false;
 loadedName=' ';states=serviceStates(await sample());assert.equal(states['model-strata'].state,'Failed','empty engine identity');loadedName='alternate-model';
 modelLoaded=false;states=serviceStates(await sample());assert.equal(states['model-strata'].state,'Failed','listening model with unready health never Healthy');assert.equal(coreState(states,'LmStudio'),'Healthy','unused Strata failure does not fail selected manual provider');
 observations=await sample();assert(Object.values(observedServices(registry,{heartbeat:now-16000,serviceObservations:observations})).every(row=>row.state==='Failed'));
 const serialized=JSON.stringify(serviceStates(observations));for(const privateValue of [origin,'synthetic-health','never-forward-this','fixture-model',temp])assert(!serialized.includes(privateValue));
}finally{if(server)await new Promise(resolve=>server.close(resolve));fs.rmSync(temp,{recursive:true,force:true});}
console.log('PASS five states; port-only Reachable; preferences separate; authenticated/core/model failures; selected manual provider; stale never Healthy/Off; optional failure does not fail healthy core; safe metadata. No real service or external read.');
