import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';
import {Context} from '@deepseek-ai/cordis';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import * as NativeExecutor from '@deepseek-ai/dsh-tool-executor-native';
import ToolRuntime from '@deepseek-ai/dsh-tools';
import ProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import Commands from '@deepseek-ai/dsh-commands';
import SessionStore from '@deepseek-ai/dsh-session';
import {z} from 'zod';
import {apply,SWITCH_KEY,SWITCH_RECORD,RECORD,switchProjection} from '../CMPS.mjs';

// This test is run from the source layout: Polaris-DSH and cmps share one root.
const source=process.argv[2]||fileURLToPath(new URL('../../',import.meta.url));
const {saveSelection,settings,effectiveSelection}=await import(pathToFileURL(path.join(source,'cmps/library.mjs')).href);
const root=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-switch-'));
const ctx=new Context();
try{
 fs.cpSync(path.join(source,'cmps'),path.join(root,'cmps'),{recursive:true});
 fs.mkdirSync(path.join(root,'config'));fs.writeFileSync(path.join(root,'config/services.json'),JSON.stringify({version:1,services:[]}));
 fs.copyFileSync(path.join(source,'VERSION.json'),path.join(root,'VERSION.json'));
 fs.mkdirSync(path.join(root,'Polaris-DSH'));
 fs.copyFileSync(path.join(source,'Polaris-DSH/versions.mjs'),path.join(root,'Polaris-DSH/versions.mjs'));
 await ctx.plugin(SystemPrompt,{includeHarnessIdentity:false}).await();
 await ctx.plugin(ToolRuntime).await();
 await ctx.plugin(NativeExecutor).await();
 await ctx.plugin(ProjectionRegistry).await();
 await ctx.plugin(SessionStore).await();
 await ctx.plugin(Commands).await();
 ctx.sessionProjections.register({key:'agentPreset',stateVersion:1,stateSchema:z.string(),init:()=> 'cmps',apply:(state,event)=>event.type==='plugin:test/preset'?event.data.value:state});
 apply(ctx,{polarisRoot:{get:()=>root}});
 const session=ctx.sessions.create('switch-fixture'),other=ctx.sessions.create('other-fixture');
 const agent={session,options:{provider:'fixture',model:'fixture'}};
 const admission=who=>ctx.tools.resolve({agent:who,modelSelection:who.options,signal:AbortSignal.timeout(5000)});
 const assembly=async(who=agent)=>{
   const toolSet=await admission(who);
   try{return await ctx.systemPrompt.assemble({agent:who,scope:who,toolSet});}
   finally{toolSet.dispose();}
 };
 let seq=0;
 const announce=async()=>{session.append('step/start',{turn:1,step:++seq});await Promise.resolve();return session.append('assistant/message',{turn:1,step:seq,message:{source:{kind:'model',provider:'fixture',model:'fixture'},content:[{type:'text',text:'Fixture action.'}]}},{surfaceOp:'append'});};
 const execute=async(args,who=agent)=>{
   const toolSet=await admission(who);
   try{
     const batch=await ctx.tools.execute({calls:[{type:'toolCall',id:'fixture-'+seq,name:'cmps_role',arguments:JSON.stringify(args)}],agent:who,toolSet,signal:AbortSignal.timeout(5000)});
     return batch.results[0].result;
   }finally{toolSet.dispose();}
 };
 await new Promise(r=>setImmediate(r));
 assert.equal(settings(root).autoSwitch,false);
 const manual=await ctx.commands.execute(agent,'/polaris_role software-developer',[],AbortSignal.timeout(5000));
 assert.equal(manual?.result.kind,'success',manual?.result.text);assert.equal(effectiveSelection(root,ctx.sessionProjections.stateOf(session,SWITCH_KEY)?.override).role,'software-developer');
 const selected=ctx.sessionProjections.stateOf(session,SWITCH_KEY);
 await ctx.commands.execute(agent,'/polaris_role missing',[],AbortSignal.timeout(5000));assert.deepEqual(ctx.sessionProjections.stateOf(session,SWITCH_KEY),selected);
 await ctx.commands.execute(agent,'/polaris_role reset',[],AbortSignal.timeout(5000));assert.equal(effectiveSelection(root,ctx.sessionProjections.stateOf(session,SWITCH_KEY)?.override).role,'standard');

 assert.ok(!(await assembly()).tools.some(t=>t.name==='cmps_role'));
 await announce();assert.equal((await execute({action:'switch',role:'software-developer',confidence:1})).isError,true);
 saveSelection(root,{persona:'gpt-astra-chan',role:'standard',level:'standard',autoSwitch:true,confidenceThreshold:0.8});
 const original=await assembly();assert.ok(original.tools.some(t=>t.name==='cmps_role'));
 const response=await announce();
 for(const args of [{action:'switch',role:'software-developer',confidence:0.7},{action:'switch',role:'missing',confidence:1}])assert.equal((await execute(args)).isError,true);
 assert.equal(ctx.sessionProjections.stateOf(session,SWITCH_KEY)?.override,null);
 assert.equal((await execute({action:'switch',role:'software-developer',confidence:0.9})).isError,false);
 const saved=ctx.sessionProjections.stateOf(session,SWITCH_KEY);
 const before=settings(root);saveSelection(root,before);assert.deepEqual(settings(root),before,'no-op save changes nothing');
 saveSelection(root,{...before,confidenceThreshold:0.85});assert.equal(settings(root).revision,before.revision);
 assert.equal(effectiveSelection(root,saved.override).role,'software-developer','unrelated save preserves session role');
 assert.equal(saved.requestSeq,response.seq);assert.equal(saved.override.role,'software-developer');
 assert.equal(effectiveSelection(root,ctx.sessionProjections.stateOf(other,SWITCH_KEY)?.override).role,'standard');
 assert.equal((await execute({action:'reset',confidence:1})).isError,true,'same response cannot schedule a second switch');
 assert.ok(original.sections.find(s=>s.name==='polaris-cmps:mission').text.includes('everyday'));
 const switched=await assembly();assert.ok(switched.sections.find(s=>s.name==='polaris-cmps:mission').text.includes('software'));
 assert.ok(switched.sections.find(s=>s.name==='polaris-cmps:persona').text.length<260);
 assert.equal(session.snapshotEvents().filter(e=>e.type===RECORD).at(-1).data.role,'standard','the earlier response retains the earlier badge');
 const replay=session.snapshotEvents().reduce(switchProjection.apply,null);assert.deepEqual(replay,saved,'native record replays durable selection');
 assert.equal(session.deriveMessages().length,2,'display/selection records add no model messages');
 await announce();assert.equal((await execute({action:'reset',confidence:1})).isError,false);
 assert.equal(ctx.sessionProjections.stateOf(session,SWITCH_KEY).override,null);
 assert.ok((await assembly()).sections.find(s=>s.name==='polaris-cmps:mission').text.includes('everyday'));
 await announce();assert.equal((await execute({action:'switch',role:'software-developer',confidence:1})).isError,false);
 saveSelection(root,{...settings(root),autoSwitch:false});
 assert.ok(!(await assembly()).tools.some(t=>t.name==='cmps_role'));
 assert.equal(effectiveSelection(root,ctx.sessionProjections.stateOf(session,SWITCH_KEY).override).role,'standard');
 saveSelection(root,{...settings(root),autoSwitch:true});
 assert.equal(effectiveSelection(root,ctx.sessionProjections.stateOf(session,SWITCH_KEY).override).role,'standard','reenabling must not resurrect an old override');
 session.append('plugin:test/preset',{value:'standard'});
 assert.ok(!(await assembly()).tools.some(t=>t.name==='cmps_role'));
 assert.equal((await execute({action:'status'})).isError,true);
 assert.ok(session.snapshotEvents().some(e=>e.type===SWITCH_RECORD));
 assert.ok(session.snapshotEvents().some(e=>e.type==='plugin:polaris/role-transition'));
 const qq=ctx.sessions.create('onebot-group-10002');
 const qa={session:qq,options:{provider:'fixture',model:'fixture'}};
 const qm=await assembly(qa);
 assert.match(qm.sections.find(s=>s.name==='polaris-cmps:mission').text,/QQ conversations/);
 assert.ok(!qm.tools.some(t=>t.name==='cmps_role'));
 await ctx.commands.execute(qa,'/polaris_role software-developer',[],AbortSignal.timeout(5000));
 assert.equal(ctx.sessionProjections.stateOf(qq,SWITCH_KEY),null);
 assert.equal((await execute({action:'switch',role:'software-developer',confidence:1},qa)).isError,true);
 const dm=ctx.sessions.create('onebot-private-10001');
 assert.match((await ctx.systemPrompt.assemble({agent:{session:dm,options:qa.options}})).sections.find(s=>s.name==='polaris-cmps:mission').text,/QQ conversations/);
 console.log('PASS: native QQ group/private assembly uses fixed QQ role; model and direct role changes blocked.');
 console.log('PASS: attached native DSH tool dispatch and session projection; off/threshold/invalid IDs; next-request switching; other-session isolation; same-response rejection; replay; reset; hot-off; no stale reactivation; other presets blocked.');
}finally{await ctx.fiber.dispose();fs.rmSync(root,{recursive:true,force:true});}
