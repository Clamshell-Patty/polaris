// Fixed entry paths are operational; historical hashes are diagnostics only.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {services,extraConnections} from '../control/services.mjs';
import {DEFAULT_POLARIS_ROOT} from '../Polaris-DSH/versions.mjs';
export const ROOT=path.dirname(fileURLToPath(import.meta.url));
function inside(file,root){const relative=path.relative(root,file);return relative!==''&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep);}
export function installedFile(file,roots){
 if(typeof file!=='string'||!path.isAbsolute(file))throw Error('Installed file path must be absolute: '+file);
 const resolved=path.resolve(file),allowed=roots.filter(r=>typeof r==='string'&&path.isAbsolute(r)).map(r=>path.resolve(r));
 if(!allowed.some(r=>inside(resolved,r)))throw Error('Launch entry is outside its configured application folder: '+resolved);
 if(!fs.existsSync(resolved)||!fs.statSync(resolved).isFile())throw Error('Required installed file is missing or is not a file: '+resolved+'. Restore it in the configured folder; startup will not install it.');
 const physical=fs.realpathSync.native(resolved);
 if(!allowed.some(r=>{try{return inside(physical,fs.realpathSync.native(r));}catch{return false;}}))throw Error('Launch entry resolves outside its configured application folder: '+resolved);
 return resolved;
}
export const REPOSITORY_ROOT=process.env.POLARIS_ROOT||DEFAULT_POLARIS_ROOT;
export function controllerRoots(polarisRoot=process.env.POLARIS_ROOT||REPOSITORY_ROOT){
 const host=services(polarisRoot).get('host-dsh'),hostRoot=host.launch?.cwd,stateDir=host.controller?.stateDir,recoveryModule=host.controller?.recoveryModule;
 if(![polarisRoot,hostRoot,stateDir,recoveryModule].every(value=>typeof value==='string'&&path.isAbsolute(value)))throw Error('Controller roots unavailable; repair local registry references.');
 return {polarisRoot:path.resolve(polarisRoot),hostRoot:path.resolve(hostRoot),stateDir:path.resolve(stateDir),codeRoot:ROOT,recoveryModule:installedFile(recoveryModule,[hostRoot])};
}
export function registryCatalog(polarisRoot=process.env.POLARIS_ROOT||REPOSITORY_ROOT){
 const reader=services(polarisRoot),catalog={version:2,validationMode:'fixed-paths'};
 const roles={dsh:'host-dsh',strata:'model-strata',lmStudio:'model-lmstudio',pet:'pet',phone:'phone-dsh',blender:'blender',tulpa:'qq-transport',chatRouter:'qq-router'};
 const extra=extraConnections(polarisRoot);
 catalog.extraComponents=Object.fromEntries(extra.map(row=>[row.component,row.id]));
 for(const [name,id] of [...Object.entries(roles),...extra.map(row=>['extra:'+row.id,row.id])]){
  let row;
  try{row=reader.get(id);}catch(error){if(name.startsWith('extra:'))continue;throw error;}
  if(!row.launch||typeof row.launch!=='object')throw Error('Launch definition unavailable for '+id+'.');
  const launch={...row.launch};
  if(launch.required)launch.required=Object.values(launch.required);
  catalog[name]={...launch,url:row.url,controllerPath:row.health.controllerPath};
 }
 return catalog;
}
export function launchTarget(catalog,component,root=controllerRoots().hostRoot){
 if(catalog.version!==2||catalog.validationMode!=='fixed-paths')throw Error('Unsupported launch definitions; repair the registry launch fields.');
 const app=component==='Strata'?catalog.strata:component==='Dsh'?catalog.dsh:Object.hasOwn(catalog.extraComponents??{},component)?catalog['extra:'+catalog.extraComponents[component]]:component==='Tulpa'?catalog.tulpa:component.startsWith('ChatRouter')?catalog.chatRouter:null;
 if(!app||typeof app.cwd!=='string'||!path.isAbsolute(app.cwd)||typeof app.entry!=='string'||!app.entry||path.isAbsolute(app.entry))throw Error('Configure an absolute cwd and relative entry for '+component+' in the registry launch fields.');
 const entryName=component==='ChatRouterStop'?app.stopEntry:app.entry;
 if(typeof entryName!=='string'||!entryName||path.isAbsolute(entryName))throw Error('Configure a relative entry for '+component);
 const cwd=path.resolve(app.cwd);
 if(component==='Dsh'&&cwd.toLowerCase()!==path.resolve(root).toLowerCase())throw Error('DSH cwd must be this launch layer folder; move the complete installation deliberately.');
 const extension=component==='Strata'?'.cmd':'.ps1';
 if(path.extname(entryName).toLowerCase()!==extension)throw Error(component+' entry must be a '+extension+' file.');
 const entry=installedFile(path.resolve(cwd,entryName),[cwd]);
 for(const file of app.required??[])installedFile(file,[cwd]);
 return{component,cwd,entry,model:app.model??null,validation:'fixed-paths'};
}
export function inspectCatalog(catalog,root=controllerRoots().hostRoot){
 const rows=[];
 function check(name,cwd,files){const row={application:name,cwd,files:[],status:'READY'};for(const file of files){try{row.files.push({path:installedFile(file,[cwd,root]),status:'PRESENT'});}catch(e){row.status='MISSING_OR_INVALID';row.files.push({path:file,error:e.message});}}rows.push(row);}
 for(const component of ['Dsh','Strata',...Object.keys(catalog.extraComponents??{}),...(catalog.tulpa?['Tulpa']:[]),...(catalog.chatRouter?['ChatRouter','ChatRouterStop']:[])]){try{rows.push({...launchTarget(catalog,component,root),status:'READY'});}catch(e){rows.push({application:component,status:'MISSING_OR_INVALID',error:e.message});}}
 check('LM Studio',path.dirname(catalog.lmStudio.exe),[catalog.lmStudio.exe]);
 check('LM Studio CLI',path.dirname(catalog.lmStudio.cli),[catalog.lmStudio.cli]);
 check('DSH pet',catalog.pet.cwd,[catalog.pet.exe,path.join(catalog.pet.cwd,'dist/renderer.js')]);
 check('Private phone entry',catalog.phone.cwd,['Start-PhoneEntry.ps1','Stop-PhoneEntry.ps1'].map(n=>path.join(catalog.phone.cwd,'scripts',n)));
 check('Private phone pairing',root,['scripts/phone/Show-PhonePairing.ps1','scripts/phone/phone-pairing.mjs'].map(n=>path.join(root,n)));
 check('Blender',path.dirname(catalog.blender.exe),[catalog.blender.exe]);
 return{validation:'fixed-paths',hashes:'optional audit only; not startup admission',servicesStarted:false,applications:rows};
}
// ASCII JSON crosses Windows PowerShell code pages without changing original paths.
const wireJson=value=>JSON.stringify(value).replace(/[\u007f-\uffff]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const polarisRoot=process.env.POLARIS_ROOT||REPOSITORY_ROOT,catalog=registryCatalog(polarisRoot),roots=controllerRoots(polarisRoot);
  if(process.argv[2]==='--resolve'&&['Dsh','Strata',...Object.keys(catalog.extraComponents),'Tulpa','ChatRouter','ChatRouterStop'].includes(process.argv[3]))console.log(wireJson(launchTarget(catalog,process.argv[3],roots.hostRoot)));
  else if(process.argv[2]==='--catalog')console.log(wireJson(catalog));
  else if(process.argv[2]==='--roots')console.log(wireJson(roots));
  else if(process.argv.length===2||process.argv[2]==='--check'){const result=inspectCatalog(catalog,roots.hostRoot);console.log(wireJson(result));if(result.applications.some(r=>r.status!=='READY'))process.exitCode=1;}
  else throw Error('Use --check or --resolve with a configured component name.');
 }catch(error){console.error(error.message);process.exitCode=1;}
}

