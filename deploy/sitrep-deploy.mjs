import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function files(root){return fs.readdirSync(root,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(root,e.name)):[path.join(root,e.name)]);}
function inside(root,file){const rel=path.relative(fs.realpathSync(root),fs.realpathSync(file));if(rel.startsWith('..')||path.isAbsolute(rel))throw Error('File escapes its registered root.');}
export function plan(source,plugin){
 if(JSON.parse(fs.readFileSync(path.join(plugin,'package.json'),'utf8')).name!=='polaris-dsh')throw Error('Not an existing Polaris plugin installation.');
 const sourcePlugin=path.join(source,'Polaris-DSH');
 const sharedClient={source:path.join(sourcePlugin,'client.js'),target:path.join(plugin,'client.js')};
 inside(source,sharedClient.source);inside(plugin,sharedClient.target);
 sharedClient.sourceHash=hash(sharedClient.source);sharedClient.targetHash=hash(sharedClient.target);
 if(sharedClient.sourceHash!==sharedClient.targetHash)throw Error('Shared browser client needs coordinated CMPS/PPIS validation; SITREP will not overwrite it.');
 const paths=['SITREP.mjs',...files(path.join(sourcePlugin,'SITREP')).filter(f=>!f.includes('.test.')&&/\.(mjs|js|json|md)$/.test(f)).map(f=>path.relative(sourcePlugin,f))];
 const rows=paths.map(rel=>({source:path.join(sourcePlugin,rel),target:path.join(plugin,rel),relative:path.join('Polaris-DSH',rel)}));
 for(const row of rows){inside(source,row.source);inside(plugin,row.target);row.sourceHash=hash(row.source);row.targetHash=hash(row.target);row.changed=row.sourceHash!==row.targetHash;}
 const targets=new Set(rows.map(r=>path.resolve(r.target)));
 const siblings=files(plugin).filter(f=>!targets.has(path.resolve(f))).map(f=>({file:f,hash:hash(f)}));
 return {module:'SITREP',source,plugin,rows,siblings,sharedClient};
}
function validate(p){
 if(p.module!=='SITREP')throw Error('Wrong module plan.');
 const fresh=plan(p.source,p.plugin);
 if(JSON.stringify(fresh)!==JSON.stringify(p))throw Error('Source or deployment changed since check; review a fresh plan.');
}
function protect(siblings){for(const r of siblings)if(hash(r.file)!==r.hash)throw Error('Unrelated plugin file changed.');}
export function apply(p,receipt){
 validate(p);if(fs.existsSync(path.join(receipt,'deployment.json')))throw Error('Receipt already exists.');fs.mkdirSync(receipt,{recursive:true});const changed=p.rows.filter(r=>r.changed);
 for(const r of changed){const backup=path.join(receipt,'before',r.relative);fs.mkdirSync(path.dirname(backup),{recursive:true});if(fs.existsSync(backup))throw Error('Recovery file already exists.');fs.copyFileSync(r.target,backup);}
 const copied=[];
 try{
  for(const r of changed){if(hash(r.target)!==r.targetHash)throw Error('Deployment drift before copy.');fs.copyFileSync(r.source,r.target);copied.push(r);if(hash(r.target)!==r.sourceHash)throw Error('Copy verification failed.');}
  protect(p.siblings);
 }catch(error){for(const r of copied.reverse())fs.copyFileSync(path.join(receipt,'before',r.relative),r.target);throw error;}
 const record={...p,appliedAt:new Date().toISOString(),changed:changed.length,restartRequired:changed.length>0};
 fs.writeFileSync(path.join(receipt,'deployment.json'),JSON.stringify(record,null,2));return record;
}
export function rollback(record,receipt){
 if(record.module!=='SITREP')throw Error('Wrong module receipt.');
 const changed=record.rows.filter(r=>r.changed);
 for(const r of changed){if(hash(r.target)!==r.sourceHash||hash(path.join(receipt,'before',r.relative))!==r.targetHash)throw Error('Rollback drift; no files restored.');}
 protect(record.siblings);
 for(const r of changed){fs.copyFileSync(path.join(receipt,'before',r.relative),r.target);if(hash(r.target)!==r.targetHash)throw Error('Rollback verification failed.');}
 protect(record.siblings);return {restored:changed.length,restartRequired:changed.length>0};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const [action,...args]=process.argv.slice(2);const option=name=>{const i=args.indexOf('--'+name);return i<0?undefined:args[i+1];};
  const source=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
  if(action==='check'){
   if(!option('plugin'))throw Error('Supply the existing installed plugin directory with --plugin.');
   const p=plan(source,path.resolve(option('plugin')));
   const output=option('out');if(!output)throw Error('Supply an ignored local plan path with --out.');
   fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(p,null,2));console.log(JSON.stringify({module:'SITREP',files:p.rows.length,changed:p.rows.filter(r=>r.changed).length,plan:output}));
  }else if(action==='apply'){
   const input=option('plan'),receipt=option('receipt');if(!input||!receipt)throw Error('Supply --plan and a new ignored --receipt directory.');
   const result=apply(JSON.parse(fs.readFileSync(input,'utf8')),receipt);console.log(JSON.stringify({module:'SITREP',changed:result.changed,restartRequired:result.restartRequired,receipt}));
  }else if(action==='rollback'){
   const receipt=option('receipt');if(!receipt)throw Error('Supply --receipt.');console.log(JSON.stringify(rollback(JSON.parse(fs.readFileSync(path.join(receipt,'deployment.json'),'utf8')),receipt)));
  }else throw Error('Use check, apply or rollback. No service is restarted by this script.');
 }catch(error){console.error(error.message);process.exitCode=1;}
}
