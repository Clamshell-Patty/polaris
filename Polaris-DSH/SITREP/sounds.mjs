import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {DEFAULT_POLARIS_ROOT} from '../versions.mjs';
import {randomUUID} from 'node:crypto';
import {TOOL_LABELS} from './tool-labels.mjs';
const defaults={enabled:true,volume:.5,backgroundOnly:false};
export const DEFAULT_PATTERN={bpm:120,wave:'sine',notes:[{pitch:76,start:0,length:.25},{pitch:79,start:.5,length:.25}]};
export function soundPattern(p){
 if(!p||!Number.isFinite(p.bpm)||p.bpm<30||p.bpm>300||!['sine','triangle','square','sawtooth'].includes(p.wave)||!Array.isArray(p.notes)||p.notes.length>512)throw Error('Use 30–300 BPM and at most 512 notes.');
 const maxBeats=Number.isFinite(p.maxBeats)&&p.maxBeats>0?p.maxBeats:32;const notes=p.notes.map(n=>{if(!Number.isInteger(n.pitch)||n.pitch<36||n.pitch>95||!Number.isFinite(n.start)||n.start<0||!Number.isFinite(n.length)||n.length<=0||n.start+n.length>maxBeats)throw Error(`Notes must stay within C2–B6 and ${maxBeats} beats.`);return {pitch:n.pitch,start:n.start,length:n.length};});
 return {bpm:p.bpm,wave:p.wave,notes};
}
const toolName=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(v)&&!['__proto__','constructor','prototype'].includes(v);
export function toolSetting(value,files){
 if(value?.enabled!==undefined&&typeof value.enabled!=='boolean')throw Error('Choose whether reporting is enabled.');
 if(!value||!toolName(value.name)||typeof value.text!=='string'||value.text.length>300||/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value.text)||typeof value.showFileName!=='boolean')throw Error('Use an exact tool ID, report text up to 300 characters, and a filename switch.');
 const a=value.audio;let audio;
 if(a?.kind==='none')audio={kind:'none'};
 else if(a?.kind==='tone'&&Number.isFinite(a.frequency)&&a.frequency>=200&&a.frequency<=2000&&Number.isFinite(a.duration)&&a.duration>=.05&&a.duration<=2)audio={kind:'tone',frequency:a.frequency,duration:a.duration};
 else if(a?.kind==='file'&&files.some(f=>f.id===a.id&&f.kind==='tool'))audio={kind:'file',id:a.id};
 else throw Error('Choose None, a 200–2000 Hz tone (0.05–2 seconds), or an uploaded tool audio file.');
 return {name:value.name,text:value.text.trim(),showFileName:value.showFileName,audio,...(value.enabled===undefined?{}:{enabled:value.enabled})};
}
export function soundLibrary(dir){
 const file=path.join(dir,'library.json');let state;
 try{state=JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;state={revision:randomUUID(),initialized:false,preferences:defaults,files:[],imported:[]};}
 const snapshot=()=>({revision:state.revision,initialized:state.initialized,preferences:state.preferences,files:state.files,tools:state.tools||[],hiddenTools:state.hiddenTools||[],catalog:[...new Set([...(state.catalogNames??Object.keys(TOOL_LABELS)),...(state.discovered||[]),...(state.tools||[]).map(t=>t.name)])].filter(n=>!(state.hiddenTools||[]).includes(n)).sort().map(name=>({name,label:TOOL_LABELS[name]||name,observed:(state.discovered||[]).includes(name)}))});
 function preferences(v){if(!v||typeof v.enabled!=='boolean'||typeof v.backgroundOnly!=='boolean'||!Number.isFinite(v.volume)||v.volume<0||v.volume>1)throw Error('Invalid sound preferences.');return {enabled:v.enabled,volume:v.volume,backgroundOnly:v.backgroundOnly};}
 function save(next){fs.mkdirSync(dir,{recursive:true});next.revision=randomUUID();fs.writeFileSync(file+'.tmp',JSON.stringify(next));fs.renameSync(file+'.tmp',file);state=next;return snapshot();}
 return function command(action,value={}){
  if(action==='state')return snapshot();
  if(action==='refreshTools'){
   if(value.revision!==state.revision)throw Error('Tool settings changed. Reload before detecting tools.');
   const names=[...new Set((value.names||[]).filter(toolName))];if(!names.length)throw Error('No loaded tools available. Open a DSH session and try again.');
   return save({...state,catalogNames:names,discovered:names,hiddenTools:(state.hiddenTools||[]).filter(n=>!names.includes(n))});
  }
  if(action==='deleteTool'){
   if(value.revision!==state.revision)throw Error('Tool settings changed. Reload before deleting.');
   if(!toolName(value.name))throw Error('Invalid tool ID.');
   return save({...state,tools:(state.tools||[]).filter(t=>t.name!==value.name),hiddenTools:[...new Set([...(state.hiddenTools||[]),value.name])]});
  }
  if(['newPreset','duplicate','rename','savePreset'].includes(action)){
   if(value.revision!==state.revision)throw Error('Sound library changed. Reload before saving.');
   const entry=state.files.find(f=>f.id===value.id);
   const name=typeof value.name==='string'?value.name.trim():'';
   if(action!=='savePreset'&&(!name||name.length>100||/[\x00-\x1f\x7f]/.test(name)))throw Error('Choose a sound name up to 100 characters.');
   if(action==='rename'){if(!entry)throw Error('Sound not found.');return save({...state,files:state.files.map(f=>f.id===entry.id?{...f,name}:f)});}
   if(action==='savePreset'){if(entry?.format!=='preset')throw Error('Editable preset not found.');const pattern=soundPattern(value.pattern);return save({...state,files:state.files.map(f=>f.id===entry.id?{...f,pattern}:f)});}
   if(state.files.filter(f=>f.kind==='tool').length>=100)throw Error('Maximum 100 tool sounds.');
   if(action==='duplicate'&&!entry)throw Error('Sound not found.');
   const id=randomUUID();
   let copy=action==='newPreset'?{kind:'tool',format:'preset',pattern:structuredClone(DEFAULT_PATTERN)}:{...entry,kind:'tool'};
   if(action==='duplicate'&&entry.format!=='preset'){fs.copyFileSync(path.join(dir,entry.id+'.audio'),path.join(dir,id+'.audio'),fs.constants.COPYFILE_EXCL);}
   return save({...state,files:[...state.files,{...copy,id,name}]});
  }
  if(action==='toolSettings'){
   if(value.revision!==state.revision)throw Error('Tool settings changed. Reload before saving.');
   const row=toolSetting(value.tool,state.files),rows=state.tools||[];
   if(rows.length>=512&&!rows.some(t=>t.name===row.name))throw Error('Maximum 512 custom tool rows.');
   return save({...state,tools:[...rows.filter(t=>t.name!==row.name),row],hiddenTools:(state.hiddenTools||[]).filter(n=>n!==row.name)});
  }
  if(action==='removeTool'){
   if(value.revision!==state.revision)throw Error('Tool settings changed. Reload before removing.');
   return save({...state,tools:(state.tools||[]).filter(t=>t.name!==value.name)});
  }
  if(action==='settings'){if(value.revision!==state.revision)throw Error('Sound settings changed. Reload before saving.');return save({...state,initialized:true,preferences:preferences(value.preferences)});}
  if(action==='importPreferences'){if(state.initialized)return snapshot();return save({...state,initialized:true,preferences:preferences(value)});}
  if(action==='put'||action==='import'){
   if(action==='import'&&typeof value.id==='string'&&state.imported.includes(value.id))return snapshot();
   if(state.files.filter(f=>f.kind==='tool').length>=100&&value.kind==='tool'||state.files.filter(f=>f.kind!=='tool').length>=20&&value.kind!=='tool')throw Error('Maximum 100 tool files and 20 notification files.');
   if(!['attention','done','tool'].includes(value.kind)||typeof value.name!=='string'||value.name.length>255||! /\.(wav|mp3|ogg|m4a|flac|aac)$/i.test(value.name))throw Error('Choose an audio file.');
   if(typeof value.data!=='string'||value.data.length>7*1024*1024||(value.data.length%4!==0||! /^[A-Za-z0-9+/]*={0,2}$/.test(value.data)))throw Error('Invalid audio data.');
   const bytes=Buffer.from(value.data,'base64');if(!bytes.length||bytes.length>5*1024*1024)throw Error('Maximum 5 MiB per file.');
   if(action==='import'&&(typeof value.id!=='string'||! /^(?:[a-f0-9-]{36}|legacy-[a-f0-9]{64})$/.test(value.id)))throw Error('Invalid import identity.');
   const id=randomUUID();fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,id+'.audio'),bytes,{flag:'wx'});
   // Retain original browser IDs separately so a removed imported file stays removed.
   return save({...state,files:[...state.files,{id,kind:value.kind,name:path.basename(value.name),bytes:bytes.length}],imported:action==='import'?[...state.imported,value.id]:state.imported});
  }
  if(action==='remove'){if(value.revision!==state.revision)throw Error('Sound library changed. Reload before removing.');if((state.tools||[]).some(t=>t.audio.kind==='file'&&t.audio.id===value.id))throw Error('This file is assigned to a tool. Change that tool first.');if(!state.files.some(f=>f.id===value.id))throw Error('Sound file not found.');return save({...state,files:state.files.filter(f=>f.id!==value.id)});}
  if(action==='audio'){const entry=state.files.find(f=>f.id===value.id);if(!entry)throw Error('Sound file not found.');return entry.format==='preset'?{pattern:entry.pattern}:{data:fs.readFileSync(path.join(dir,entry.id+'.audio')).toString('base64')};}
  throw Error('Unknown sound action.');
 };
}
export async function sitrepStorage(root=DEFAULT_POLARIS_ROOT){
 try{
  const {services}=await import(pathToFileURL(path.join(root,'control/services.mjs')).href);
  const {stateDir,projectRoot}=services(root).get('speech').storage??{};
  if(![stateDir,projectRoot].every(value=>typeof value==='string'&&path.isAbsolute(value)))throw Error();
  return {stateDir,projectRoot};
 }catch{throw Error('SITREP storage configuration unavailable.');}
}
let sharedLibrary,sharedDir;
export async function getSoundLibrary(root=DEFAULT_POLARIS_ROOT){
 const {stateDir}=await sitrepStorage(root),dir=path.join(stateDir,'event-sounds');
 if(sharedDir!==dir){const command=soundLibrary(dir);sharedLibrary=command;sharedDir=dir;}
 return sharedLibrary;
}
export function installSounds(connection,detectTools=()=>[],root=DEFAULT_POLARIS_ROOT){
 connection.fetch.register({path:'/api/polaris/sounds',methods:['POST'],requestBody:'buffered',fetch:async request=>{
  try{const raw=await request.text();if(raw.length>7*1024*1024+4096)return Response.json({error:'Sound file too large.'},{status:413});const {action,value}=JSON.parse(raw);const command=await getSoundLibrary(root);const data=action==='refreshTools'?{revision:value?.revision,names:detectTools()}:value;return Response.json(command(action,data),{headers:{'Cache-Control':'no-store'}});}
  catch(e){return Response.json({error:e.message},{status:400});}
 }});
}
