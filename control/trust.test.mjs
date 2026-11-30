import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {createServer} from './server.mjs';import {defaultTrust} from '../Polaris-DSH/PPIS/trust.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'trust-page-')),source=fileURLToPath(new URL('../',import.meta.url));
fs.mkdirSync(path.join(root,'config'));fs.cpSync(path.join(source,'config/services.json'),path.join(root,'config/services.json'));fs.mkdirSync(path.join(root,'control'));
for(const n of ['trust.html','trust.js'])fs.copyFileSync(path.join(source,'control',n),path.join(root,'control',n));
fs.mkdirSync(path.join(root,'.private/config'),{recursive:true});
fs.writeFileSync(path.join(root,'.private/config/local.json'),JSON.stringify({values:{lockedTrustAreas:['Lab equipment']}}));
const dir=path.join(root,'.private/ppis');fs.mkdirSync(dir,{recursive:true});const s=defaultTrust(root);s.enabled=true;fs.writeFileSync(path.join(dir,'trust-settings.json'),JSON.stringify(s));
const server=createServer(root,{dshRoot:path.join(root,'dsh')});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
const post=(body,from=origin)=>fetch(origin+'/api/trust',{method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify(body)});
try{
 const html=await fetch(origin+'/trust');assert.equal(html.status,200);assert((await html.text()).includes('Review question areas'));assert.equal((await fetch(origin+'/trust.js')).status,200);
 let v=await(await fetch(origin+'/api/trust')).json();assert.equal(v.areas.length,6);assert(v.areas.find(r=>r.area==='Lab equipment').locked);assert.equal(v.areas.find(r=>r.area==='Home and devices').level,'off');
 assert.equal((await post({action:'level',area:'Spending',level:'off',revision:v.revision},'http://wrong')).status,403);
 assert.equal((await post({action:'level',area:'Lab equipment',level:'ask',revision:v.revision})).status,400);
 assert.equal((await post({action:'level',area:'Spending',level:'say',revision:v.revision})).status,400);
 assert.equal((await post({action:'level',area:'Spending',level:'act_tell',revision:v.revision})).status,400);
 const changed=await post({action:'level',area:'Spending',level:'off',revision:v.revision});assert.equal(changed.status,200);v=await changed.json();assert.equal(v.areas.find(r=>r.area==='Spending').level,'off');
 assert.equal((await post({action:'level',area:'Spending',level:'ask',revision:v.revision-1})).status,400);
 assert.equal((await post({action:'level',area:'Spending',level:'ask',revision:v.revision,locked:false})).status,400);
 assert.equal((await post({action:'area',id:'a'.repeat(64),area:'Lab equipment',revision:v.revision})).status,400);
 console.log('PASS trust HTTP page/data, six defaults, origin/locked/eligibility/unsupported/stale/unknown-field refusals and actual saved Off. Synthetic only.');
 if(process.argv.includes('--serve')){console.log('UI_FIXTURE '+origin+'/trust');await new Promise(resolve=>{process.stdin.once('data',resolve);process.once('SIGINT',resolve);});}
}finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(root,{recursive:true,force:true});}
