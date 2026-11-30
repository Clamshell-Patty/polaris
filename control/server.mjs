import {trustPageData,trustPageAction} from './trust.mjs';
import {services,serviceState} from './services.mjs';
import {connections} from './connections.mjs';
import {pairing} from './pairing.mjs';
import {speech,sounds,integration} from './speech.mjs';
import {overview} from './overview.mjs';
import {monitor} from './monitor.mjs';
import {lifecycle} from './lifecycle.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const runFile=promisify(execFile);let ppisBusy=false;
import http from 'node:http';
import {createHmac, randomBytes} from 'node:crypto';
import {configuredEndpoint} from '../Polaris-DSH/pairing/protocol.mjs';
import {versions} from '../Polaris-DSH/versions.mjs';
import fs from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import {library,settings,saveSelection,sessionReports} from '../cmps/library.mjs';
import {applicationStatus,requestApplication,waitApplication,launchConfig,strataRamMode} from './dsh.mjs';
export function createServer(root,{dshRoot,executePpis=runFile}={}){
 const registry=services(root),pair=pairing(root);
 const hostRoot=()=>dshRoot??registry.get('host-dsh').launch.cwd;
 let lifecycleClient,connectionClient;
 const operations=()=>lifecycleClient??=lifecycle(root,hostRoot(),ppis,registry);
 const links=()=>connectionClient??=connections(root,hostRoot());
 async function ppis(action,component='All'){
  if(!['All','Memory','Assembly','Embeddings'].includes(component)&&!(component==='Inspector'&&action==='Stop'))throw Error('Unknown PPIS component.');
  const ids=component==='Inspector'?['ppis-memory']:component==='All'?['ppis-memory','ppis-assembly']:[{Memory:'ppis-memory',Assembly:'ppis-assembly',Embeddings:'embeddings'}[component]];
  const definitions=ids.map(id=>registry.get(id)),launcher=definitions[0].start;
  const target=launcher.path;
  if(launcher.kind!=='ppis'||definitions.some(item=>item.start.kind!=='ppis'||item.start.path!==target))throw Error('Invalid PPIS launch reference.');
  if(action!=='Status'){const ticket=await requestApplication(hostRoot(),{action:'ppis'+action,component},root);const result=await waitApplication(hostRoot(),ticket,root,{timeout:25000});return {...result,requestId:ticket.requestId};}
  if(ppisBusy)throw Error('PPIS action in progress.');ppisBusy=true;
  try{
   const {stdout}=await executePpis('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',target,'-Action',action,'-Component',component],{windowsHide:true,timeout:20000,maxBuffer:65536});
   const result=JSON.parse(stdout.replace(/^\uFEFF/,''));
   const health=await operations().health(component);return {...result,health,services:Object.fromEntries(Object.entries(health).map(([key,value])=>[({memory:'ppis-memory',assembly:'ppis-assembly',embeddings:'embeddings'})[key],serviceState({at:Date.now(),healthy:value.ok,required:true})]))};
  }
  finally{ppisBusy=false;}
 }
 return http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  const expected='127.0.0.1:'+req.socket.localPort;
  const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
  if(req.headers.host!==expected)return send(403,{error:'Local address required.'});
  try{
   if(['/challenge','/connect','/desktop-link'].includes(new URL(req.url,'http://'+expected).pathname))return await pair(req,send);
   if(req.method==='GET'&&['/connections','/connections.js'].includes(req.url)){res.writeHead(200,{'Content-Type':req.url.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self' https://polaris.local; base-uri 'none'"});return res.end(fs.readFileSync(path.join(root,'control',req.url.endsWith('.js')?'connections.js':'connections.html')));}
   if(req.url==='/api/air-context'){
    if(req.method!=='POST'||req.headers.origin!=='http://'+expected||req.headers['content-type']!=='application/json')return send(403,{error:'Use Polaris Control.'});
    if(operations().status().busy)return send(409,{error:'Polaris lifecycle operation in progress.'});
    return send(200,links().airContext());
   }
   if(req.url==='/api/qq-group-hours'){
    const writing=req.method==='PUT';
    if(!writing && req.method!=='GET')return send(405,{error:'Use the group hours setting.'});
    if(writing && (req.headers.origin!=='http://'+expected || req.headers['content-type']!=='application/json'))
      return send(403,{error:'Save from Polaris Settings.'});
    let body='';
    if(writing){
      for await(const part of req){body+=part;if(body.length>65536)return send(413,{error:'Settings too large.'});}
    }
    try {
      const python=registry.get('qq-router').launch.python;
      const script=fileURLToPath(new URL('../connectors/qq/chat_router_settings.py',import.meta.url));
      const task=runFile(python,['-B',script,writing?'hours-save':'hours-read'],{
        env:{...process.env,POLARIS_ROOT:root},windowsHide:true,timeout:20000,maxBuffer:1024*1024});
      task.child.stdin.on('error',()=>{}); // The helper can exit before reading invalid input.
      task.child.stdin.end(body);
      const {stdout}=await task;
      return send(200,JSON.parse(stdout));
    } catch(error){
      if(error.stderr?.includes('POLICY_REVISION_CHANGED'))return send(409,{error:'Settings changed. Reopen the panel to load them.'});
      return send(writing?400:503,{error:writing?'Could not save. Check the hours and the router configuration.':'Could not load QQ group hours. Check the router configuration.'});
    }
   }
   if(req.url==='/api/qq-review-model'){
    const writing=req.method==='PUT';
    if(!writing && req.method!=='GET')return send(405,{error:'Use the reviewer model setting.'});
    if(writing && (req.headers.origin!=='http://'+expected || req.headers['content-type']!=='application/json'))
      return send(403,{error:'Save from Polaris Settings.'});
    const payload={at:Math.floor(Date.now()/1000),nonce:randomBytes(16).toString('hex')};
    if(writing){
      let body='';for await(const part of req){body+=part;if(body.length>8192)return send(413,{error:'Settings too large.'});}
      payload.settings=JSON.parse(body);
    }
    const gate=await configuredEndpoint(root,'qq-router','gate');
    const file=path.join(registry.get('qq-router').launch.dataRoot,'config/chat-router/dsh-gate.local.json');
    const key=Buffer.from(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')).key,'hex');
    if(key.length!==32)throw Error('QQ gate key unavailable.');
    const body=JSON.stringify(payload);
    try {
      const result=await fetch(gate+'/review-settings',{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
        headers:{'content-type':'application/json','x-qq-router-signature':createHmac('sha256',key).update(body).digest('hex')},body});
      if(!result.ok)return send(409,{error:writing?'Could not save. Check the server address and refresh the model list.':'Could not load the DSH model list.'});
      return send(200,await result.json());
    } catch { return send(503,{error:'The QQ gate is unavailable. Check that DSH is running.'}); }
   }
   if(req.url==='/api/connections'){
    if(req.method==='GET')return send(200,await links().status());
    if(req.method!=='POST'||req.headers.origin!=='http://'+expected||req.headers['content-type']!=='application/json')return send(403,{error:'Use Polaris Control.'});
    if(operations().status().busy)return send(409,{error:'Polaris lifecycle operation in progress.'});
    let body='';for await(const part of req){body+=part;if(body.length>1024)return send(413,{error:'Request too large.'});}
    const value=JSON.parse(body);return send(200,await links().action(value.action,value.confirmInterrupt===true));
   }
   if(req.method==='GET'&&req.url==='/'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self' https://polaris.local; base-uri 'none'"});
    return res.end(fs.readFileSync(path.join(root,'control/index.html'),'utf8').replaceAll('{{CONTROL_VERSION}}',versions.control));
   }
   if(req.method==='GET'&&['/trust','/trust.js'].includes(req.url)){
    res.writeHead(200,{'Content-Type':req.url.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self' https://polaris.local; base-uri 'none'"});
    return res.end(fs.readFileSync(path.join(root,'control',req.url==='/trust'?'trust.html':'trust.js')));
   }
   if(req.url==='/api/trust'){
    if(req.method==='GET')return send(200,trustPageData(root));
    if(req.method!=='POST'||req.headers.origin!=='http://'+expected||req.headers['content-type']!=='application/json')return send(403,{error:'Use Polaris trust controls.'});
    let body='';for await(const part of req){body+=part;if(body.length>2048)return send(413,{error:'Request too large.'});}
    return send(200,trustPageAction(root,JSON.parse(body)));
   }
   if(req.url==='/api/desktop-settings'){
    const file=path.join(root,'.private/desktop-settings.json');
    if(req.method==='GET')return send(200,fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{closeToTray:false});
    if(req.method!=='PUT'||req.headers.origin!=='http://'+expected||req.headers['content-type']!=='application/json')return send(403,{error:'Use Polaris Settings.'});
    let body='';for await(const part of req){body+=part;if(body.length>256)return send(413,{error:'Request too large.'});}
    const value=JSON.parse(body);if(typeof value.closeToTray!=='boolean'||Object.keys(value).length!==1)return send(400,{error:'Choose a close behavior.'});
    fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file+'.tmp',JSON.stringify(value));fs.renameSync(file+'.tmp',file);return send(200,value);
   }
   if(req.method==='GET'&&['/launch-config','/strata-ram'].includes(req.url)){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self' https://polaris.local; base-uri 'none'"});
    return res.end(fs.readFileSync(path.join(root,'control',req.url==='/strata-ram'?'strata-ram.html':'launch-config.html')));
   }
   if(['/api/launch-config','/api/strata-ram'].includes(req.url)){
    const setting = value => req.url === '/api/strata-ram' ? strataRamMode(root,value) : launchConfig(hostRoot(),value,root);
    if(req.method==='GET')return send(200,await setting());
    if(req.method!=='PUT'||req.headers.origin!=='http://'+expected||req.headers['content-type']!=='application/json')return send(403,{error:'Save from Polaris Control.'});
    if(operations().status().busy)return send(409,{error:'Polaris lifecycle operation in progress.'});
    let body='';for await(const part of req){body+=part;if(body.length>1024)return send(413,{error:'Request too large.'});}
    return send(200,await setting(JSON.parse(body)));
   }
   const editorPath=new URL(req.url,'http://'+expected).pathname;
   if(req.method==='GET'&&['/sound-editor','/sound-editor.js','/webaudio-pianoroll.js'].includes(editorPath)){
    const target={'/sound-editor':'control/sound-editor.html','/sound-editor.js':'control/sound-editor.js','/webaudio-pianoroll.js':'control/vendor/webaudio-pianoroll/webaudio-pianoroll.js'}[editorPath];
    res.writeHead(200,{'Content-Type':editorPath.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'"});return res.end(fs.readFileSync(path.join(root,target)));
   }
   if(req.method==='GET'&&['/sounds','/sounds-page.js','/sounds-browser.js','/tools','/tools-page.js'].includes(req.url)){
    const target={'/sounds':'control/sounds.html','/sounds-page.js':'control/sounds-page.js','/sounds-browser.js':'Polaris-DSH/SITREP/sounds-browser.js','/tools':'control/tools.html','/tools-page.js':'control/tools-page.js'}[req.url];
    res.writeHead(200,{'Content-Type':req.url.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self' https://polaris.local; base-uri 'none'"});
    return res.end(fs.readFileSync(path.join(root,target)));
   }
   if(req.url==='/api/integration'&&req.method==='POST'){
    if(req.headers.origin!=='http://'+expected||req.headers['content-type']!=='application/json')return send(403,{error:'Use Polaris Control.'});
    let body='';for await(const part of req){body+=part;if(body.length>12000)return send(413,{error:'Request too large.'});}
    const {action,value}=JSON.parse(body);return send(200,await integration(action,value));
   }
   if(req.url==='/api/sounds'&&req.method==='POST'){
    if(req.headers.origin!=='http://'+expected||req.headers['content-type']!=='application/json')return send(403,{error:'Use Polaris Control.'});
    let body='';for await(const part of req){body+=part;if(body.length>7*1024*1024+4096)return send(413,{error:'Sound file too large.'});}
    const {action,value}=JSON.parse(body);return send(200,await sounds(action,value));
   }
   if(req.method==='GET'&&req.url==='/speech.js'){

    res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});
    return res.end(fs.readFileSync(path.join(root,'control/speech.js')));
   }
   if(req.method==='GET'&&req.url==='/speech'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self' https://polaris.local; base-uri 'none'"});
    return res.end(fs.readFileSync(path.join(root,'control/speech.html')));
   }
   if(req.url==='/api/speech'&&req.method==='POST'){
    if(req.headers.origin!=='http://'+expected||req.headers['content-type']!=='application/json')return send(403,{error:'Use Polaris Control.'});
    let body='';for await(const part of req){body+=part;if(body.length>30000)return send(413,{error:'Request too large.'});}
    const {action,value}=JSON.parse(body);return send(200,await speech(action,value));
   }
   if(req.method==='GET'&&req.url==='/api/cmps'){
    const catalog=library(root);let current=null;
    try{current=settings(root,catalog);}catch(e){catalog.errors.push(e.message);}
    return send(200,{apiVersion:5,personas:catalog.personas.map(p=>({id:p.id,name:p.name})),roles:catalog.roles.map(r=>({id:r.id,name:r.name,persona_level:r.persona_level})),current,errors:catalog.errors});
   }
   if(req.url==='/api/lifecycle'){
    if(req.method==='GET')return send(200,operations().status());
    if(req.method!=='POST'||req.headers.origin!=='http://'+expected||req.headers['content-type']!=='application/json')return send(403,{error:'Use Polaris Control.'});
    let body='';for await(const part of req){body+=part;if(body.length>1024)return send(413,{error:'Request too large.'});}
    const value=JSON.parse(body);
    if(['Stop','StopPolaris','StopAll'].includes(value.action)&&value.confirmInterrupt!==true)return send(400,{error:'Stopping requires confirmation.'});
    return send(202,operations().command(value.action));
   }
   if(req.method==='GET'&&req.url==='/api/versions')return send(200,versions);
   if(req.method==='GET'&&req.url==='/api/overview')return send(200,await overview(root,hostRoot(),await links().status()));
   if(req.method==='GET'&&req.url==='/api/monitor')return send(200,await monitor());
   if(req.method==='GET'&&req.url==='/api/status'){const launcher=await applicationStatus(hostRoot(),root),optional=await links().status();for(const {id} of optional.extra??[])if(optional[id])launcher.services[id]={state:optional[id].state,detail:optional[id].detail,group:'optional'};return send(200,{launcher,sessions:sessionReports(root),registry:registry.summary()});}
   if(req.method==='POST'&&req.url==='/api/applications'){
    if(operations().status().busy)return send(409,{error:'Polaris lifecycle operation in progress.'});
    if(req.headers.origin!=='http://'+expected||req.headers['content-type']!=='application/json')return send(403,{error:'Use Polaris Control.'});
    let body='';for await(const part of req){body+=part;if(body.length>4096)return send(413,{error:'Request too large.'});}
    return send(202,await requestApplication(hostRoot(),JSON.parse(body),root));
   }
   if(new URL(req.url,'http://'+expected).pathname==='/api/ppis'&&(req.method==='GET'||req.method==='POST')){
    let action='Status',component=new URL(req.url,'http://'+expected).searchParams.get('component')||'All';
    if(req.method==='POST'){
     if(req.headers.origin!=='http://'+expected||req.headers['content-type']!=='application/json')return send(403,{error:'Use Polaris Control.'});
     let body='';for await(const part of req){body+=part;if(body.length>1024)return send(413,{error:'Request too large.'});}
     const value=JSON.parse(body);action=value.action;component=value.component||'All';if(!['Start','Stop','Restart'].includes(action))throw Error('Unknown PPIS action.');
    }
    if(operations().status().busy&&req.method==='POST')return send(409,{error:'Polaris lifecycle operation in progress.'});
    return send(200,await ppis(action,component));
   }
   if(req.method==='PUT'&&req.url==='/api/cmps'){
    if(req.headers.origin!=='http://'+expected||req.headers['content-type']!=='application/json')return send(403,{error:'Save from Polaris Control.'});
    let body='';for await(const part of req){body+=part;if(body.length>4096)return send(413,{error:'Request too large.'});}
    return send(200,{current:saveSelection(root,JSON.parse(body))});
   }
   send(404,{error:'Not found.'});
  }catch(e){send(400,{error:e.message});}
 });
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 const root=fileURLToPath(new URL('../',import.meta.url));
 const server=createServer(root);
 server.on('error',e=>{console.error('Polaris Control: '+e.message);process.exitCode=1;});
 server.listen(3091,'127.0.0.1',()=>console.log('Polaris Control '+versions.control+' — http://127.0.0.1:3091\nKeep this console open. Closing Control does not stop DSH or Strata.'));
}
