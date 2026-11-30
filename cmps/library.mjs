import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {versions} from '../Polaris-DSH/versions.mjs';
export const VERSION=versions.cmps;
const json=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const validId=id=>typeof id==='string'&&/^[a-z0-9][a-z0-9-]*$/.test(id);
function textFile(folder,file){
 if(typeof file!=='string'||path.isAbsolute(file))throw Error('Use a relative filename.');
 const target=fs.realpathSync(path.resolve(folder,file));
 const relative=path.relative(fs.realpathSync(folder),target);
 if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('File must stay inside its persona folder.');
 const text=fs.readFileSync(target,'utf8').replace(/^\uFEFF/,'').trim();
 if(!text||/\{\{/.test(text)||Array.from(text).length>24000)throw Error('Persona text is empty, oversized, or contains template placeholders.');
 return text;
}
export function library(root){
 const personas=[],roles=[],errors=[];
 for(const base of [path.join(root,'cmps'),path.join(root,'.private/cmps')]){
  const folder=path.join(base,'personas');
  if(fs.existsSync(folder))for(const entry of fs.readdirSync(folder,{withFileTypes:true}).filter(e=>e.isDirectory())){
   try{
    const dir=path.join(folder,entry.name),m=json(path.join(dir,'persona.json'));
    if(!validId(m.id)||typeof m.name!=='string'||personas.some(p=>p.id===m.id))throw Error('Invalid or duplicate persona ID/name.');
    const levels={};for(const level of ['standard','minimum'])levels[level]=textFile(dir,m.levels?.[level]);
    personas.push({id:m.id,name:m.name,levels});
   }catch(e){errors.push(entry.name+': '+e.message);}
  }
  const file=path.join(base,'roles.json');
  if(fs.existsSync(file))try{
   for(const [id,r] of Object.entries(json(file))){
    if(!validId(id)||roles.some(x=>x.id===id)||typeof r.mission!=='string'||typeof r.instructions!=='string')throw Error('Invalid or duplicate role: '+id);
    const badge=r.badge||{label:r.name||id,foreground:'#000000',background:'#ffeb00'};
    if(typeof badge.label!=='string'||!badge.label.trim()||badge.label.length>40||!/^#[0-9a-f]{6}$/i.test(badge.foreground)||!/^#[0-9a-f]{6}$/i.test(badge.background))throw Error('Invalid badge: '+id);
    if(r.persona_level!==undefined&&!['standard','minimum'].includes(r.persona_level))throw Error('Invalid persona_level: '+id);
    roles.push({...r,id,name:r.name||id,badge:{label:badge.label,foreground:badge.foreground,background:badge.background}});
   }
  }catch(e){errors.push(file+': '+e.message);}
 }
 return {personas,roles,errors};
}
export const settingsPath=root=>path.join(root,'.private/cmps/settings.json');
export function validateSelection(catalog,value){
 if(!value||!catalog.personas.some(p=>p.id===value.persona))throw Error('Selected persona is unavailable.');
 if(!catalog.roles.some(r=>r.id===value.role))throw Error('Selected role is unavailable.');
 if(!['standard','minimum'].includes(value.level))throw Error('Choose Standard or Minimum.');
 return {persona:value.persona,role:value.role,level:catalog.roles.find(r=>r.id===value.role).persona_level??value.level};
}
export function selection(root,catalog=library(root)){
 return validateSelection(catalog,settings(root,catalog));
}
export function settings(root,catalog=library(root)){
 const file=settingsPath(root);
 const value=fs.existsSync(file)?json(file):{persona:'gpt-astra-chan',role:'standard',level:'standard'};
 if(!Number.isSafeInteger(value.revision??0)||(value.revision??0)<0)throw Error('Invalid settings revision.');
 return {...validateSelection(catalog,value),publicPersona:publicPersona(catalog,value),...switchSettings(value),revision:value.revision??0};
}
function publicPersona(catalog,value){
 const id=value.publicPersona??value.persona;
 if(!catalog.personas.some(p=>p.id===id))throw Error('Selected public chat persona is unavailable.');
 return id;
}
export function publicSelection(root,catalog=library(root)){
 const defaults=settings(root,catalog);
 return validateSelection(catalog,{persona:defaults.publicPersona,role:'qq-chat',level:'standard'});
}
function switchSettings(value){
 const autoSwitch=value.autoSwitch??false,confidenceThreshold=value.confidenceThreshold??0.8;
 if(typeof autoSwitch!=='boolean'||!Number.isFinite(confidenceThreshold)||confidenceThreshold<0||confidenceThreshold>1)throw Error('Invalid role-switch toggle or confidence threshold (0–1).');
 return {autoSwitch,confidenceThreshold};
}
export function saveSelection(root,value){
 const file=settingsPath(root),previous=fs.existsSync(file)?json(file):{};
 const catalog=library(root);
 const fields={...validateSelection(catalog,value),publicPersona:publicPersona(catalog,{...previous,...value,publicPersona:value.publicPersona??previous.publicPersona??previous.persona??value.persona}),...switchSettings({...previous,...value})};
 const old={persona:previous.persona,role:previous.role,level:previous.level,publicPersona:previous.publicPersona??previous.persona,...switchSettings(previous)};
 if(Object.keys(fields).every(key=>fields[key]===old[key]))return {...fields,revision:previous.revision??0};
 // Revision is an override fence, not a save counter. Ordinary saves preserve roles.
 const selected={...previous,...fields,revision:(previous.revision??0)+(old.autoSwitch&&!fields.autoSwitch?1:0)};
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const temp=file+'.tmp';fs.writeFileSync(temp,JSON.stringify(selected,null,2)+'\n');fs.renameSync(temp,file);
 return selected;
}
export function effectiveSelection(root,override,catalog=library(root)){
 const defaults=settings(root,catalog);
 return validateSelection(catalog,(defaults.autoSwitch||override?.manual===true)&&override?.revision===defaults.revision?{...defaults,role:override.role,level:override.level}:defaults);
}
export function requestRole(root,{action,role,confidence}){
 const defaults=settings(root);
 if(!defaults.autoSwitch)throw Error('Model role switching is off.');
 if(!Number.isFinite(confidence)||confidence<defaults.confidenceThreshold||confidence>1)throw Error('Confidence is below the configured threshold or outside 0–1.');
 if(action==='reset')return null;
 if(action!=='switch')throw Error('Unknown role-switch action.');
 const target=validateSelection(library(root),{...defaults,role});
 const override={role:target.role,level:target.level,revision:defaults.revision};
 assemble(root,{override}); // Reject unusable blocks before recording the switch.
 return override;
}
// Small display-only bridge. No prompts, reasoning, transcripts or permissions.
export function reportSession(root,sessionId,display,override){
 const folder=path.join(root,'.private/runtime/dsh');fs.mkdirSync(folder,{recursive:true});
 const file=path.join(folder,createHash('sha256').update(sessionId).digest('hex')+'.json');
 fs.writeFileSync(file+'.tmp',JSON.stringify({sessionId,reportedAt:Date.now(),lastApplied:display??null,override:override??null}));
 fs.renameSync(file+'.tmp',file);
}
export function sessionReports(root){
 const folder=path.join(root,'.private/runtime/dsh'),rows=[];
 if(!fs.existsSync(folder))return rows;
 const defaults=settings(root),catalog=library(root);
 for(const file of fs.readdirSync(folder).filter(f=>f.endsWith('.json'))){
  try{const row=json(path.join(folder,file));
   const next=row.lastApplied?.publicChat?publicSelection(root,catalog):effectiveSelection(root,row.override,catalog),role=catalog.roles.find(r=>r.id===next.role);
   rows.push({...row,next:{...next,badge:role.badge},isOverride:!row.lastApplied?.publicChat&&!!((defaults.autoSwitch||row.override?.manual===true)&&row.override?.revision===defaults.revision)});
  }catch{rows.push({sessionId:file,error:'Session selection unavailable; inspect its blocks.'});}
 }
 return rows.sort((a,b)=>(b.reportedAt??0)-(a.reportedAt??0));
}
export function assemble(root,{runtime={},critical='',override,publicChat=false}={}){
 const catalog=library(root),selected=publicChat?publicSelection(root,catalog):effectiveSelection(root,override,catalog);
 const persona=catalog.personas.find(p=>p.id===selected.persona),role=catalog.roles.find(r=>r.id===selected.role);
 const lines=[];
 for(const key of ['harness','model','provider','capabilities'])if(runtime[key]!==undefined){
  if(typeof runtime[key]!=='string'||/[\r\n]/.test(runtime[key]))throw Error('Runtime facts must be single-line text.');
  lines.push(key+': '+runtime[key]);
 }
 const operations=fs.readFileSync(path.join(root,'cmps/operations.md'),'utf8').replace(/^\uFEFF/,'').trim();
 // The owner-choice rule is excluded even when QQ's role is selected in a private chat.
 const sharedOperations=selected.role==='qq-chat'?operations.split(/\r?\n\r?\n## Owner choices\r?\n/)[0]:operations;
 const blocks={runtime:lines.join('\n'),mission:role.mission,operations:publicChat?role.instructions:sharedOperations+'\n'+role.instructions,critical,persona:persona.levels[selected.level],memory:''};
 const limits={runtime:800,mission:600,operations:1400,critical:1000,persona:24000,memory:0};
 for(const [name,text]of Object.entries(blocks))if(typeof text!=='string'||Array.from(text).length>limits[name]||/\{\{/.test(text))throw Error('Invalid or oversized '+name+' block.');
 return {version:VERSION,selection:selected,display:{...selected,...(publicChat?{publicChat:true}:{}),personaName:persona.name,roleName:role.name,badge:{...role.badge}},blocks,text:Object.entries(blocks).filter(([,v])=>v).map(([k,v])=>'['+k+']\n'+v).join('\n\n')};
}
