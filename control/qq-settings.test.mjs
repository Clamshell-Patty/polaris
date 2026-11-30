import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {configuredEndpoint,pairingOrigins,connectPet,proof,loopbackEndpoint} from '../Polaris-DSH/pairing/protocol.mjs';
const source=fileURLToPath(new URL('../',import.meta.url));
const root=fs.mkdtempSync(path.join(os.tmpdir(),"polaris-qq ' "));
const oldRoot=process.env.POLARIS_ROOT;
try{
 for(const dir of ['config','.private/config','control','Polaris-DSH/pairing'])fs.mkdirSync(path.join(root,dir),{recursive:true});
 fs.copyFileSync(path.join(source,'control/services.mjs'),path.join(root,'control/services.mjs'));
 fs.copyFileSync(path.join(source,'Polaris-DSH/pairing/protocol.mjs'),path.join(root,'Polaris-DSH/pairing/protocol.mjs'));
 fs.writeFileSync(path.join(root,'Polaris-DSH/versions.mjs'),'export const DEFAULT_POLARIS_ROOT='+JSON.stringify(root)+';');
 const data=JSON.parse(fs.readFileSync(path.join(source,'config/services.json'),'utf8'));
 data.services.find(row=>row.id==='host-dsh').url='http://127.0.0.1:49101';
 data.services.find(row=>row.id==='control').url='http://127.0.0.1:49102';
 fs.writeFileSync(path.join(root,'config/services.json'),JSON.stringify(data));
 const values={qqTransportUrl:'ws://127.0.0.1:49103/',qqGateUrl:'http://127.0.0.1:49104',qqTransportLauncher:process.execPath,qqRouterLauncher:process.execPath,phoneDshUrl:'http://127.0.0.1:49105',phoneProjectRoot:root};
 function seedReferences(value){if(value&&typeof value==='object'){if(Object.hasOwn(value,'local')&&!Object.hasOwn(values,value.local))values[value.local]=path.join(root,'synthetic-reference');else for(const item of Object.values(value))seedReferences(item);}}
 for(const row of data.services)if(['host-dsh','qq-transport','qq-router','phone-dsh'].includes(row.id))seedReferences(row.launch||{});
 seedReferences(data.services.find(row=>row.id==='host-dsh').controller);
 const save=()=>fs.writeFileSync(path.join(root,'.private/config/local.json'),JSON.stringify({values}));save();
 process.env.POLARIS_ROOT=root;
 assert.deepEqual(await pairingOrigins(root),{dshOrigin:'http://127.0.0.1:49101',petOrigin:'http://127.0.0.1:49102'});
 assert.equal(await configuredEndpoint(root,'qq-transport','url','ws:'),values.qqTransportUrl);
 assert.equal(await configuredEndpoint(root,'qq-router','gate'),values.qqGateUrl);
 // Exercise the native listener's configured/default expression and test override.
 const gate=fs.readFileSync(path.join(source,'connectors/qq/qq_dsh_gate.mjs'),'utf8');
 const selection=gate.split('\n').find(line=>line.includes('const gatePort ='));
 assert(selection);assert(gate.includes("server.listen(gatePort, '127.0.0.1')"));
 const listenerPort=new Function('options','loopbackEndpoint','services','polarisRoot','http',selection+';return gatePort;');
 const resolvePort=(endpoint,options={})=>listenerPort(options,loopbackEndpoint,()=>({get:id=>{assert.equal(id,'qq-router');return {endpoints:{gate:endpoint}};}}),root,{globalAgent:{defaultPort:80}});
 assert.equal(resolvePort(values.qqGateUrl),49104);
 assert.equal(resolvePort('http://127.0.0.1:48104'),48104);
 assert.equal(resolvePort(undefined,{port:0}),0);
 for(const endpoint of [undefined,'bad','http://192.0.2.1:48104','http://127.0.0.1:48104/private','http://user@127.0.0.1:48104'])assert.throws(()=>resolvePort(endpoint),/configuration unavailable/);
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
 for(const name of ['Configure-ChatRouter.mjs','Install-QQRouterGate.mjs','Update-QQRouterGate.mjs']){
  if(!fs.existsSync(path.join(source,'connectors/qq',name)))continue;
  const text=fs.readFileSync(path.join(source,'connectors/qq',name),'utf8');
  const role=name.startsWith('Configure')?'transportUrl':'gateOrigin';
  let endpointRoot=root,end=0;
  if(role!=='transportUrl'){
   const begin=text.indexOf('let phoneRoot;');end=text.indexOf('const {mintBackendCookie',begin);
   assert(begin>=0&&end>begin);
   const bootstrap=await new AsyncFunction('fs','path','pathToFileURL','DSH',text.slice(begin,end)+';return {phoneRoot,endpointRoot};')(fs,path,pathToFileURL,root);
   assert.equal(bootstrap.phoneRoot,root);endpointRoot=bootstrap.endpointRoot;
  }
  const qqBegin=text.indexOf('let '+role+';',end),qqEnd=text.indexOf("} catch { throw Error('QQ_CONFIGURATION_UNAVAILABLE'); }",qqBegin);
  assert(qqBegin>end&&qqEnd>qqBegin);
  const suffix="} catch { throw Error('QQ_CONFIGURATION_UNAVAILABLE'); }";
  const actual=await new AsyncFunction('path','pathToFileURL','endpointRoot',text.slice(qqBegin,qqEnd+suffix.length)+';return '+role+';')(path,pathToFileURL,endpointRoot);
  assert.equal(actual,role==='transportUrl'?values.qqTransportUrl:values.qqGateUrl);
  if(role==='transportUrl'){
   const check=text.split('\n').find(line=>line.includes("fail('ONEBOT_TRANSPORT_MISMATCH')"));
   const validate=new Function('node','c','transportUrl','fail',check);
   const node={accessToken:'synthetic',host:'127.0.0.1',port:49103,role:'Universal'},c={accessToken:'synthetic',url:values.qqTransportUrl};
   const fail=()=>{throw Error('mismatch');};validate(node,c,values.qqTransportUrl,fail);
   assert.throws(()=>validate({...node,port:49106},c,values.qqTransportUrl,fail));
   assert.throws(()=>validate(node,{...c,url:'ws://127.0.0.1:49106/'},values.qqTransportUrl,fail));
   assert.throws(()=>validate({...node,accessToken:'other'},c,values.qqTransportUrl,fail));
  }else{
   const calls=[...text.matchAll(/fetch\(gateOrigin \+ '\/health'/g)];
   assert.equal(calls.length,name.startsWith('Install')?2:1);
  }
 }
 const key=Buffer.alloc(32,7),calls=[];
 await connectPet({key,petOrigin:values.qqGateUrl,launchLink:()=> 'synthetic-link',fetcher:async(url,options)=>{
  calls.push(url);assert.equal(new URL(url).origin,values.qqGateUrl);assert.equal(options.redirect,'error');
  if(calls.length===1){const nonce=new URL(url).searchParams.get('nonce');return {ok:true,json:async()=>({ready:false,proof:proof(key,`pet:${nonce}:false`)})};}
  const body=JSON.parse(options.body);assert.equal(body.proof,proof(key,`dsh:${body.nonce}:synthetic-link`));return {ok:true};
 }});assert.equal(calls.length,2);
 await assert.rejects(connectPet({key,petOrigin:'http://192.0.2.1:49104',launchLink:()=>'',fetcher:()=>{throw Error('must not fetch');}}),/configuration unavailable/);
 await assert.rejects(connectPet({key,petOrigin:values.qqGateUrl,launchLink:()=>'',fetcher:async()=>({ok:true,json:async()=>({ready:true,proof:'0'.repeat(64)})})}),/identity did not match/);
 // Exercise the actual native caller without loading plugins, a profile or keys.
 const native=fs.readFileSync(path.join(source,'Polaris-DSH/index.mjs'),'utf8');
 const applySource=native.slice(native.indexOf('export function apply')).replace('export function apply','function apply');
 let installs=0,dispose,seen,done;
 const reached=new Promise(resolve=>{done=resolve;});
 const apply=new Function('path','DEFAULT_POLARIS_ROOT','installDesktop','installSounds','installPiano','loadPairingKey','connectPet','pairingOrigins','setTimeout','clearTimeout',applySource+';return apply;')(
  path,root,()=>installs++,()=>installs++,()=>installs++,async location=>{assert.equal(location,path.join(root,'.private/dsh-pairing.key'));return key;},async options=>{seen={origin:options.petOrigin,link:options.launchLink()};done();},()=>pairingOrigins(root),()=>0,()=>{});
 apply({inject(_deps,callback){callback({connection:{authenticatedUrl:origin=>origin+'/synthetic-link'},tools:{schemas:()=>[]},agents:{list:()=>[]},effect(callback){dispose=callback();}});}});
 await reached;dispose();assert.equal(installs,3);assert.deepEqual(seen,{origin:'http://127.0.0.1:49102',link:'http://127.0.0.1:49101/synthetic-link'});
 for(const bad of ['http://192.0.2.1:49104','http://127.0.0.1:49104/path','http://synthetic@127.0.0.1:49104','https://127.0.0.1:49104','not-a-url']){
  values.qqGateUrl=bad;save();await assert.rejects(configuredEndpoint(root,'qq-router','gate'),/^Error: Endpoint configuration unavailable\.$/);
 }
 delete values.qqGateUrl;save();await assert.rejects(configuredEndpoint(root,'qq-router','gate'),/configuration unavailable/);
 assert.equal((await pairingOrigins(root)).petOrigin,'http://127.0.0.1:49102','missing QQ settings do not break pairing');
 fs.unlinkSync(path.join(root,'config/services.json'));await assert.rejects(pairingOrigins(root),/configuration unavailable/);
 console.log('PASS QQ endpoints: alternate registry roles, all maintenance readers, transport/token mismatch rejection, actual native caller wiring, signed challenge and untrusted/bad/missing endpoint rejection. Synthetic only; no real process, policy, key, network request or message.');
}finally{
 if(oldRoot===undefined)delete process.env.POLARIS_ROOT;else process.env.POLARIS_ROOT=oldRoot;
 assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert(path.basename(root).startsWith('polaris-qq'));
 fs.rmSync(root,{recursive:true,force:true});
}
