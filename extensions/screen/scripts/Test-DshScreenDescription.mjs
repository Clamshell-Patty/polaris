import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {registerAssembly} from '../extensions/Polaris-DSH/PPIS/bridge.mjs';
import {registerScreen} from '../extensions/screen/index.mjs';
import {ScreenHelper} from '../extensions/screen/bridge.mjs';
export async function exercise(title,model,baseUrl){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'screen-look-')), file=path.join(dir,'settings.json');
 const tools=new Map(),hooks={},route={provider:'strata-local',model};
 const session={id:'fixture',header:{},seq:0,surface:{nodes:[]},requestHeader:()=>({config:route})};
 const agent={session}, messages=[{source:{kind:'user'},content:[{type:'text',text:'Test fixture'}]}];
 const cancel=new AbortController(),exec={agent,signal:cancel.signal};
 const adapter={current:()=>({}),profileOf:()=>({}),config:{resolveApiKey:async()=>undefined},modelOf:()=>({baseUrl,id:model,api:'openai-completions'})};
 const ctx={llm:{registration:()=>({adapter}),resolveModelInfo:async()=>({inputModalities:['image']})},on:(n,fn)=>hooks[n]=fn,effect:()=>{},systemPrompt:{section(){}},tools:{register:t=>tools.set(t.name,t)},attachments:{saveImages(){assert.fail('unexpected attachment')}}};
 registerAssembly(ctx,{pcSettingsFile:file,timeEnabled:()=>false,call:async()=>({records:[],retained:{},included:[],omitted:[]})});
 const helper=new ScreenHelper();registerScreen(ctx,()=>helper);
 const invoke=async(n,args)=>JSON.parse(JSON.parse(await tools.get(n).execute(args,exec)).content[0].text);
 const run=async()=>hooks['agent/pre-step']({...exec,messages},async()=>({kind:'enter',messages:[]}));
 const set=enabled=>fs.writeFileSync(file,JSON.stringify({enabled}));
 const oldFetch=globalThis.fetch;let sent=0,usage;
 try{
  await hooks['system-prompt/assemble']({}, {agent},async()=>({variables:route,contexts:[]}));
  set(false);assert.equal((await run()).messages.length,0);await assert.rejects(invoke('screen_list',{awareness:true}),/OWNER_TURN/);
  set(true);
  for(const id of ['onebot-private-123','qq:fixture']){
    session.id=id;assert.equal((await run()).messages.length,0);
  }
  session.id='fixture';session.seq=1;session.eventAt=()=>({type:'plugin:polaris/ppis-speaker',data:{speaker:'chatgpt'}});assert.equal((await run()).messages.length,0);session.seq=0;
  session.header.parentSession='fixture-parent';assert.equal((await run()).messages.length,0);delete session.header.parentSession;
  assert.equal((await run()).messages.length,1);assert.equal((await run()).messages.length,0);
  const list=await invoke('screen_list',{awareness:true});const target={kind:'window',id:list.windows.find(w=>w.label===title).id};
  // Only capture the named fixture in the attended vision test.
  globalThis.fetch=async(url,options)=>{
   assert.equal(new URL(url).origin,new URL(baseUrl).origin);sent++;
   if(process.env.SCREEN_TEST_CANCEL==='1'){
     return new Promise((_,reject)=>{
       options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true});
       cancel.abort();
     });
   }
   const payload=JSON.parse(options.body);
   const variant=process.env.TEST_OPERATOR_VARIANT || 'variant unknown';
   const operator=process.env.TEST_OPERATOR_NAME || 'Test operator';
   payload.messages[1].content[0].text=`Synthetic test by ${operator} (${variant}). Briefly describe this test window.`;
   const response=await oldFetch(url,{...options,body:JSON.stringify(payload)});if(response.ok)usage=(await response.clone().json()).usage;
   return response;
  };
  if(process.env.SCREEN_TEST_CANCEL==='1'){
    await assert.rejects(invoke('screen_capture',{describe:true,target}),{name:'AbortError'});
    assert.equal(helper.child,null);assert.equal(sent,1);
    console.log('PASS: cancelled vision transport; no result, retry or retained helper.');return;
  }
  const start=Date.now();const reply=await invoke('screen_capture',{describe:true,target});
  assert.match(reply.description,/42|DSH SCREEN TEST/i);assert.equal(sent,1);assert.equal(helper.child,null);
  await assert.rejects(invoke('screen_capture',{describe:true,target}),/NOT_OFFERED/);
  hooks['session/event'](session,{type:'turn/end'});await assert.rejects(invoke('screen_list',{awareness:true}),/OWNER_TURN/);
  console.log(JSON.stringify({description:reply.description,elapsedMs:Date.now()-start,usage,modelRequests:sent}));
 }finally{globalThis.fetch=oldFetch;await helper.stop();fs.rmSync(dir,{recursive:true,force:true});}
}
