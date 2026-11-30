import {DEFAULT_POLARIS_ROOT,versions} from './versions.mjs';
import fs from 'node:fs';import path from 'node:path';import {spawn} from 'node:child_process';
export function integrationControl(manager,file){
 let saved=null,busy=false;
 try{saved=JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 function persist(value){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file+'.tmp',JSON.stringify(value));fs.renameSync(file+'.tmp',file);saved=value;}
 async function rows(){const bundle=(await manager.listBundles()).find(b=>b.name==='polaris-dsh');if(!bundle?.enabled)throw Error('Enable the Polaris-DSH bundle in Plugins first.');const plugins=await manager.listPlugins();return bundle.rows.filter(r=>r.moduleName!=='polaris-dsh'&&r.entryId).map(r=>({...r,...plugins.find(p=>p.entryId===r.entryId)}));}
 async function state(){const items=await rows();return {versions,enabled:!saved,partial:!!saved&&items.some(r=>r.enabled),components:items.map(r=>({id:r.rowId,enabled:r.enabled})),busy};}
 async function set(enabled){
  if(typeof enabled!=='boolean')throw Error('Choose enabled or disabled.');if(busy)throw Error('Polaris integration change in progress.');busy=true;
  try{
   const initial=await rows();if(!initial.length)throw Error('Polaris components unavailable.');
   if(!enabled&&!saved)persist(Object.fromEntries(initial.map(r=>[r.rowId,r.enabled])));
   if(enabled&&!saved)return await state();
   for(const initialRow of initial){const row=(await rows()).find(r=>r.rowId===initialRow.rowId);const wanted=enabled?(saved[row?.rowId]??false):false;if(!row||row.enabled===wanted)continue;
    const result=await manager.setPluginEnabled(row.entryId,wanted);
    if(result.application!=='applied')throw Error('DSH could not apply '+row.rowId+': '+(result.error?.diagnostic||result.application));
   }
   if(enabled)persist(null);return await state();
  }finally{busy=false;}
 }
 return {state,set};
}
export function installDesktop(ctx){
 const controls=integrationControl(ctx.pluginManager,path.join(DEFAULT_POLARIS_ROOT,'.private/integration-switch.json'));let devices=[];
 function report(){const item=ctx.configEditor.configuration().find(v=>v.entry.options.id==='SITREP');if(!item)throw Error('SITREP settings unavailable.');return {item,value:{...item.inherited,...item.override}};}
 ctx.connection.fetch.register({path:'/api/polaris/desktop',methods:['POST'],requestBody:'buffered',fetch:async request=>{
  try{
   const raw=await request.text();if(raw.length>12000)throw Error('Request too large.');const {action,value={}}=JSON.parse(raw);
   if(action==='state'){let settings;try{settings=report().value;}catch{}return Response.json({...await controls.state(),report:settings,devices});}
   if(action==='enabled')return Response.json(await controls.set(value.enabled));
   if(action==='open'){await new Promise((resolve,reject)=>{const child=spawn(path.join(DEFAULT_POLARIS_ROOT,'desktop/bin/Polaris.exe'),[],{detached:true,stdio:'ignore',windowsHide:false});child.once('error',reject);child.once('spawn',()=>{child.unref();resolve();});});return Response.json({opened:true});}
   if(action==='devices'){if(!Array.isArray(value)||value.length>64||value.some(d=>typeof d.deviceId!=='string'||d.deviceId.length>1024||typeof d.label!=='string'||d.label.length>256))throw Error('Invalid output devices.');devices=value;return Response.json({ok:true});}
   if(action==='report'){
    if(typeof value.enabled!=='boolean'||!['auto','minimal'].includes(value.mode)||![80,120,200,300].includes(value.maxCharacters)||Object.keys(value).some(k=>!['enabled','mode','maxCharacters'].includes(k)))throw Error('Invalid report settings.');
    await ctx.configEditor.edit(report().item.entry,(current,inherited)=>({...inherited,...current,...value}));return Response.json({report:report().value});
   }
   throw Error('Unsupported Polaris action.');
  }catch(e){return Response.json({error:e.message},{status:400});}
 }});
}
