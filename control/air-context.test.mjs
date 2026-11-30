import {installExtraFixture} from './extra-connections.fixture.mjs';
import assert from 'node:assert/strict';
import {roomAirContext} from './connections.mjs';

let now=Date.now(), calls=0, busy=false, air;
const get=roomAirContext(()=>air,async()=>{calls++;throw Error('fixture offline');},()=>busy,()=>now);
const metric=(measurement,unit,age,eligible=true)=>({measurement,unit,reading:{value:22,private:'omit'},measured_at_utc:new Date(now-age).toISOString(),eligible});
air={metrics:[metric('temperature','celsius',0),metric('pressure','pascal',3600000),metric('humidity','percent',-1),metric('co2','ppm',5,false),metric('other','other',0)],unrelated:{private:true}};
assert.deepEqual(get(),{metrics:[{name:'temperature',unit:'celsius',value:22,measured_at_utc:air.metrics[0].measured_at_utc,eligible:true}]});
assert.equal(calls,0);
air.metrics=[air.metrics[0]]; // Test this measurement at the exact ten-minute boundary.
now+=600000;get();assert.equal(calls,0);
now++;get();get();assert.equal(calls,1);
air=null;now+=600000;get();assert.equal(calls,1);now++;busy=true;get();assert.equal(calls,1);
busy=false;assert.deepEqual(get(),{metrics:[]});assert.equal(calls,2);
console.log('PASS: air-only projection, freshness, busy guard and shared cooldown including failure.');

{
 const {createServer}=await import('./server.mjs'),fs=await import('node:fs'),path=await import('node:path'),os=await import('node:os');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-air-route-')),dsh=path.join(root,'dsh'),server=createServer(root,{dshRoot:dsh});
 try{
  fs.mkdirSync(path.join(root,'config'));fs.writeFileSync(path.join(root,'config/services.json'),JSON.stringify({version:1,services:[]}));
  installExtraFixture(root);
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));const origin='http://127.0.0.1:'+server.address().port,url=origin+'/api/air-context';
  const post=(o=origin)=>fetch(url,{method:'POST',headers:{Origin:o,'Content-Type':'application/json'}});
  assert.equal((await fetch(url)).status,403);assert.equal((await post('http://wrong')).status,403);
  const first=await post();assert.equal(first.status,200);assert.deepEqual(await first.json(),{metrics:[]});
  let next;for(let i=0;i<20;i++){next=await(await post()).json();if(next.metrics?.length)break;await new Promise(r=>setTimeout(r,10));}
  assert.equal(next.metrics.length,1);assert.deepEqual(Object.keys(next.metrics[0]).sort(),['eligible','measured_at_utc','name','unit','value']);assert.equal(next.metrics[0].value,600);
 }finally{server.closeAllConnections();await new Promise(ok=>server.close(ok));fs.rmSync(root,{recursive:true,force:true});}
 console.log('PASS: real Control endpoint denies GET/bad origin, returns cached air-only data after background fixture read.');
}
