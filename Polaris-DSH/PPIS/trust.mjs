import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {localSetting} from '../settings.mjs';
export const trustAreas=['Scope and approvals for AI work','Wording and tone of replies','Everyday preferences','Spending','Home and devices'];
export function configuredTrustAreas(root){
 const extra=localSetting('lockedTrustAreas',[],root);
 if(!Array.isArray(extra)||extra.some(area=>typeof area!=='string'||!area.trim()||area.length>80||Object.hasOwn(Object.prototype,area))||new Set([...trustAreas,...extra]).size!==trustAreas.length+extra.length)throw Error('Invalid lockedTrustAreas setting');
 return [...trustAreas,...extra];
}
const settingsFile=root=>path.join(root,'.private/ppis/trust-settings.json');
const guessFolder=root=>path.join(root,'.private/learning-pilot/live-guesses');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
export function defaultTrust(root){return {schema:1,enabled:false,revision:0,areas:Object.fromEntries((root?configuredTrustAreas(root):trustAreas).map((area,i)=>[area,{level:i<4?'ask':'off',locked:i>=trustAreas.length}])),corrections:{},notices:[]};}
export function readTrust(root){
 const file=settingsFile(root);if(!fs.existsSync(file))return defaultTrust(root);const s=read(file),allowed=configuredTrustAreas(root);
 if(s?.schema!==1||typeof s.enabled!=='boolean'||!Number.isSafeInteger(s.revision)||s.revision<0||!s.areas||!s.corrections||!Array.isArray(s.notices)||Object.keys(s.areas).length!==allowed.length)throw Error('Invalid trust settings; no trust operation allowed');
 for(const area of allowed){const row=s.areas[area];if(!row||!['off','ask','say'].includes(row.level)||typeof row.locked!=='boolean'||row.locked&&row.level!=='off')throw Error('Invalid trust level');}
 for(const [id,area] of Object.entries(s.corrections))if(!/^[a-f0-9]{64}$/.test(id)||!allowed.includes(area))throw Error('Invalid area correction');
 return s;
}
export function guessPolicy(root,area){const s=readTrust(root);return !s.enabled?null:s.areas[area]?.level??'off';}
export function guessAreas(root,legacy){const s=readTrust(root);return s.enabled?Object.keys(s.areas):legacy;}
export function guessPairs(root){
 const folder=guessFolder(root);if(!fs.existsSync(folder))return [];
 return fs.readdirSync(folder).filter(n=>/^[a-f0-9]{64}\.json$/.test(n)).map(n=>{
  const commit=read(path.join(folder,n));if(commit.id!==n.slice(0,-5)||!Number.isFinite(Date.parse(commit.committedAt)))throw Error('Invalid guess record');
  const f=path.join(folder,n.replace('.json','.answer.json')),answer=fs.existsSync(f)?read(f):null;
  if(answer&&(answer.id!==commit.id||answer.committedAt!==commit.committedAt||!Number.isFinite(Date.parse(answer.answeredAt))||Date.parse(answer.answeredAt)<Date.parse(commit.committedAt)))throw Error('Invalid guess answer');
  if(answer?.scored===true){
   const picks=Array.isArray(commit.guess)?commit.guess:[commit.guess],selected=answer.answer?.selected;
   if(!Array.isArray(commit.options)||!picks.length||picks.some(i=>!Number.isInteger(i)||i<0||i>=commit.options.length)||new Set(picks).size!==picks.length||!Array.isArray(selected)||!selected.length||new Set(selected).size!==selected.length||selected.some(v=>!commit.options.includes(v))||answer.answer.custom?.trim()||(!commit.multiSelect&&(picks.length!==1||selected.length!==1)))throw Error('Invalid scored guess');
   const correct=JSON.stringify([...picks].sort((a,b)=>a-b))===JSON.stringify(selected.map(v=>commit.options.indexOf(v)).sort((a,b)=>a-b));
   if(answer.correct!==correct||answer.area!==commit.area||JSON.stringify(answer.guess)!==JSON.stringify(commit.guess))throw Error('Guess score mismatch');
  }
  return {commit,answer};
 });
}
export function trustStats(pairs,corrections={},areas=trustAreas){
 return areas.map(area=>{
  const scored=pairs.filter(p=>(corrections[p.commit.id]??p.commit.area)===area&&p.answer?.scored===true).sort((a,b)=>Date.parse(a.answer.answeredAt)-Date.parse(b.answer.answeredAt)||a.commit.id.localeCompare(b.commit.id));
  const blind=scored.filter(p=>p.commit.blind!==false),last20=blind.slice(-20),last10=scored.slice(-10);
  return {area,scored:scored.length,hits:scored.filter(p=>p.answer.correct).length,blindScored:blind.length,blindHits:blind.filter(p=>p.answer.correct).length,visibleScored:scored.length-blind.length,visibleHits:scored.filter(p=>p.commit.blind===false&&p.answer.correct).length,last20Hits:last20.filter(p=>p.answer.correct).length,last10Count:last10.length,last10Hits:last10.filter(p=>p.answer.correct).length,eligible:last20.length===20&&last20.filter(p=>p.answer.correct).length>=17};
 });
}
function edit(root,update){
 const file=settingsFile(root);fs.mkdirSync(path.dirname(file),{recursive:true});const lock=file+'.lock';let fd;
 try{fd=fs.openSync(lock,'wx');}catch(e){if(e.code==='EEXIST')throw Error('Trust settings busy; reload and retry');throw e;}
 try{
  const s=readTrust(root),result=update(s);
  if(result.changed){s.revision++;const temp=file+'.tmp';fs.writeFileSync(temp,JSON.stringify(s,null,2)+'\n',{flag:'wx'});try{fs.renameSync(temp,file);}catch(e){fs.unlinkSync(temp);throw e;}}
  return result.value;
 }finally{fs.closeSync(fd);fs.unlinkSync(lock);}
}
function drop(s,pairs){
 if(!s.enabled)return [];
 const notices=[];
 for(const row of trustStats(pairs,s.corrections,Object.keys(s.areas)))if(s.areas[row.area].level==='say'&&row.last10Count===10&&row.last10Hits<6){
  s.areas[row.area].level='ask';const n={id:randomUUID(),at:new Date().toISOString(),area:row.area,text:row.area+' returned to Ask: '+row.last10Hits+' correct of the last 10 scored guesses (including guesses shown before answering).'};s.notices.push(n);notices.push(n);
 }
 return notices;
}
export function refreshTrust(root){
 if(!readTrust(root).enabled)return [];
 const pairs=guessPairs(root);if(!trustStats(pairs,readTrust(root).corrections,configuredTrustAreas(root)).some(r=>r.last10Count===10&&r.last10Hits<6&&readTrust(root).areas[r.area].level==='say'))return [];
 return edit(root,s=>{const notices=drop(s,guessPairs(root));return {changed:notices.length>0,value:notices};});
}
export function trustView(root){
 const s=readTrust(root),pairs=guessPairs(root);
 return {enabled:s.enabled,revision:s.revision,areas:trustStats(pairs,s.corrections,Object.keys(s.areas)).map(r=>({...r,...s.areas[r.area]})),notices:s.notices,records:pairs.map(({commit:c,answer:a})=>({id:c.id,question:c.question,at:c.committedAt,area:s.corrections[c.id]??c.area,originalArea:c.area,assigned:Object.hasOwn(s.areas,s.corrections[c.id]??c.area),blind:c.blind!==false,scored:a?.scored===true,correct:a?.scored===true?a.correct:null})).sort((a,b)=>b.at.localeCompare(a.at))};
}
export function changeTrust(root,request){
 return edit(root,s=>{
  if(!s.enabled)throw Error('Trust controls are disabled in private settings');
  if(request.revision!==s.revision)throw Error('Trust settings changed; reload before saving');
  const pairs=guessPairs(root);
  if(request.action==='level'){
   const row=s.areas[request.area];if(!row||!['off','ask','say'].includes(request.level))throw Error('Choose an available area and level');
   if(row.locked&&request.level!=='off')throw Error('Locked off; page cannot unlock this area');
   if(request.level==='say'&&row.level!=='say'&&!trustStats(pairs,s.corrections,Object.keys(s.areas)).find(r=>r.area===request.area).eligible)throw Error('Not eligible: need 17 correct of the last 20 blind guesses');
   row.level=request.level;
  }else if(request.action==='area'){
   if(!pairs.some(p=>p.commit.id===request.id)||!Object.hasOwn(s.areas,request.area))throw Error('Choose an existing guess and listed area');
   s.corrections[request.id]=request.area;
  }else throw Error('Unknown trust action');
  drop(s,pairs);return {changed:true,value:{saved:true}};
 });
}

export function trustInstruction(root){
 try{const s=readTrust(root);return s.enabled?'Trust areas and levels: '+JSON.stringify(s.areas)+'. Off means no guess and no draft; never relabel a question to bypass Off. Ask predictions stay hidden. For Say the guess first the host adds the prediction to the question panel before the owner answers; it is not blind accuracy. Only the owner changes levels. Acting alone is unavailable.':'';}
 catch{return 'Trust settings unavailable: do not guess or draft. Ordinary questions can continue.';}
}
