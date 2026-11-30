import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {DEFAULT_POLARIS_ROOT,versions} from './versions.mjs';
import z from '@deepseek-ai/schemastery';
import {appendPluginRecord} from '@deepseek-ai/dsh-session';
// Speech is optional: a copy without the voice module still reports in text.
const voiceModule=new URL('./SITREP/voice/index.mjs',import.meta.url);
const applyVoice=fs.existsSync(voiceModule)?(await import(voiceModule.href)).apply:null;
const silentVoice={settings:{language:'English',enabled:false,muted:true},paused:true};
import {report,shortLine} from './SITREP/report.mjs';
import {installToolEvents} from './SITREP/events.mjs';
import {getSoundLibrary,sitrepStorage} from './SITREP/sounds.mjs';
export {shortLine};
export const name='SITREP',VERSION=versions.sitrep,RECORD='plugin:polaris/sitrep';
export const inject=['tools','sessions','jobs','systemPrompt','connection','sandboxPolicy','shell'];
export const Config=z.object({enabled:z.boolean().default(true).volatile(),maxCharacters:z.natural().min(40).max(300).default(120).volatile(),mode:z.union([z.const('auto'),z.const('minimal')]).default('auto').volatile(),notificationEvents:z.array(z.object({id:z.string(),enabled:z.boolean().default(false),type:z.union(['pwsh','edit','read','read_image','other'].map(v=>z.const(v))),phase:z.union(['start','done','error'].map(v=>z.const(v))).default('start'),play:z.object({kind:z.union(['sound','file','folder'].map(v=>z.const(v))),source:z.string()})})).default([]).volatile()});
export function install(ctx,config,voice,library=()=>({tools:[]}),describeCommand){
 const batches=new WeakMap();
 ctx.systemPrompt.context({name:'sitrep-report',order:181,required:false,interpolate:false,text:()=>config.enabled.get()&&config.mode.get()==='auto'?`Before tool calls, write one brief public progress sentence in ${voice.settings.language}. Describe the next action without private reasoning. Do not call speech tools; SITREP handles speech.`:''});
 ctx.on('session/event',(session,event)=>{
  if(event.type==='turn/end'){batches.delete(session);return;}
  if(event.type!=='assistant/message')return;
  const {message,turn,step}=event.data,calls=message.content.filter(b=>b.type==='tool-call');
  if(!config.enabled.get()||event.data.interrupted||!calls.length){batches.delete(session);return;}
  batches.set(session,{turn,step,sourceSeq:event.seq,content:message.content,calls,pending:null});
 });
 ctx.on('tools/execute',async(exec,next)=>{
  const session=exec.agent?.session;let batch=session&&batches.get(session);
  if(!config.enabled.get()||!batch)return next();
  // Nested native calls carry their actual arguments; never parse orchestration code.
  if(exec.parent)batch={...batch,content:[],calls:[{id:exec.callId,name:exec.name,arguments:exec.arguments}],pending:null};
  else if(!batch.calls.some(c=>c.id===exec.callId))return next();
  exec.signal.throwIfAborted();
  try{
   const saved=library('state'),row=saved.tools.find(t=>t.name===exec.name);
   if(saved.hiddenTools?.includes(exec.name)||row?.enabled===false)return next();
   if(row&&row.audio.kind!=='none')appendPluginRecord(session,'plugin:polaris/tool-sound',{callId:exec.callId,tool:exec.name,play:row.audio});
  }catch(e){console.warn('SITREP tool sound unavailable: '+e.message);}
  batch.pending??=Promise.resolve().then(async()=>{
   if(exec.signal.aborted||!config.enabled.get())return;
   const saved=library('state'),line=report(batch,voice.settings.language,config.maxCharacters.get(),config.mode.get(),saved.tools,saved.hiddenTools,describeCommand);
   if(!line)return;
   appendPluginRecord(session,RECORD,{turn:batch.turn,step:batch.step,sourceSeq:batch.sourceSeq,title:'SITREP',...line});
   if(voice.settings.enabled&&!voice.settings.muted&&!voice.paused){
    try{await voice.enqueue({text:line.text,settingsRevision:voice.settings.revision},exec,{kind:'progress'});}
    catch(e){console.warn('SITREP speech not accepted: '+e.message);}
   }
  });
  await batch.pending.catch(e=>console.warn('SITREP report unavailable: '+e.message));
  exec.signal.throwIfAborted();return next();
 });
}
export async function apply(ctx,config){
 let voice;
 const storage=await sitrepStorage(),library=await getSoundLibrary();
 if(applyVoice)await applyVoice(ctx,{...storage,onService:service=>voice=service});
 else voice=silentVoice;
 const reporters=[];
 try{
  const {extraConnections}=await import(pathToFileURL(path.join(DEFAULT_POLARIS_ROOT,'control/services.mjs')));
  for(const entry of extraConnections(DEFAULT_POLARIS_ROOT).filter(row=>row.commandReport===true)){
   const adapter=await import(pathToFileURL(path.join(DEFAULT_POLARIS_ROOT,'.private/connections',entry.id+'.mjs')));
   reporters.push(await adapter.commandReporter(DEFAULT_POLARIS_ROOT));
  }
 }catch{console.warn('Optional connection progress reports unavailable.');}
 const describeCommand=(command,language)=>{
  for(const describe of reporters){const line=describe(command,language);if(line)return line;}
  return '';
 };
 install(ctx,config,voice,library,describeCommand);
 installToolEvents(ctx,config.notificationEvents);
}
