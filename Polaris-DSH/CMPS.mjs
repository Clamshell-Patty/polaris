import {DEFAULT_POLARIS_ROOT,versions} from './versions.mjs';
import { assemble } from './CMPS/assembler.mjs';
import z from '@deepseek-ai/schemastery';
import {appendPluginRecord} from '@deepseek-ai/dsh-session';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {z as schema} from 'zod';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
export const name = 'CMPS';
export const VERSION=versions.cmps;
export { assemble, ROLE_NAMES, LIMITS } from './CMPS/assembler.mjs';
export const inject = ['systemPrompt', 'sessionProjections', 'sessions', 'tools'];
export const RECORD='plugin:polaris/identity';
export const SWITCH_RECORD='plugin:polaris/role-selection';
export const SWITCH_KEY='polarisRoleSelection';
const overrideSchema=schema.object({role:schema.string(),level:schema.enum(['standard','minimum']),revision:schema.number().int().nonnegative(),manual:schema.boolean().optional()});
export const switchProjection={key:SWITCH_KEY,stateVersion:1,
 stateSchema:schema.object({requestSeq:schema.number().int(),override:overrideSchema.nullable()}).nullable(),
 init:()=>null,apply:(state,event)=>event.type===SWITCH_RECORD?switchProjection.stateSchema.parse(event.data):state};
export const Config=z.object({polarisRoot:z.string().default(DEFAULT_POLARIS_ROOT).volatile()});

export function apply(ctx,config) {
  const assembled=new WeakMap();
  function isQQ(session){
    for(let i=0;session&&i<32;i++){
      if(/^onebot-(private|group)-/.test(String(session.id)))return true;
      session=session.header?.parentSession?ctx.sessions.get(session.header.parentSession):undefined;
    }
    return false;
  }
  ctx.sessionProjections.register(switchProjection);
  async function coreAtRoot(){
    const root=config?.polarisRoot.get()||'';
    if(!root||!path.isAbsolute(root))throw Error('Configure an absolute Polaris root before role switching.');
    return {root,core:await import(pathToFileURL(path.join(root,'cmps/library.mjs')).href)};
  }
  ctx.inject?.(['commands'],commandCtx=>commandCtx.commands.register({
    definitionId:'polaris-role',name:'polaris_role',description:'Select this CMPS session role directly (also when auto switching is off).',input:{hint:'[role-id|status|reset]',attachments:false},
    handler:async({agent,rawInput})=>{
      try{
        const session=agent.session;if(ctx.sessionProjections.stateOf(session,'agentPreset')!=='cmps')throw Error('Select the CMPS preset first.');
        const {root,core}=await coreAtRoot(),policy=core.settings(root),catalog=core.library(root),arg=rawInput.trim().replace(/^:\s*/,'');
        if(isQQ(session))return {kind:!arg||arg==='status'?'success':'error',text:'QQ chat role is fixed. Change its personality in CMPS Global public chat default.'};
        if(!arg||arg==='status')return {kind:'success',text:'Current: '+core.effectiveSelection(root,ctx.sessionProjections.stateOf(session,SWITCH_KEY)?.override).role+'. Roles: '+catalog.roles.map(r=>r.id).join(', ')};
        let override=null;
        if(arg!=='reset'){const selected=core.validateSelection(catalog,{...policy,role:arg});override={role:selected.role,level:selected.level,revision:policy.revision,manual:true};}
        const next=core.assemble(root,{override}).display;
        appendPluginRecord(session,SWITCH_RECORD,{requestSeq:-1,override});
        appendPluginRecord(session,'plugin:polaris/role-transition',{from:assembled.get(session)?.display.role??'defaults',to:next});
        core.reportSession(root,session.id,assembled.get(session)?.display,override);
        return {kind:'success',text:'Role: '+next.role+' · '+next.level+' persona. Applies to the next model request.'};
      }catch(e){return {kind:'error',text:e.message};}
    }
  }));
  ctx.tools.register(defineTool({name:'cmps_role',
    description:'Inspect or switch this CMPS session role and persona level for the next model request. Use status for available IDs. Simple tool tasks need no switch. Call switch/reset alone in a tool batch; return to defaults for user-facing presentation. No permission or identity changes.',
    parameters:{action:{type:'string',required:true,enum:['status','switch','reset']},role:{type:'string',description:'Installed role ID for switch. Each role sets its persona length.'},confidence:{type:'number',description:'Required for switch/reset: self-estimated fit, 0–1.'}},
    presentCall:args=>({card:'generic',title:args.action==='status'?'CMPS · current role':args.action==='reset'?'ROLE SWITCH → defaults':'ROLE SWITCH → '+args.role,kind:args.action==='status'?'read':'execute'}),
    output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
    async execute(args,exec){
      exec.signal.throwIfAborted();
      const session=exec.agent?.session;
      if(!session||ctx.sessionProjections.stateOf(session,'agentPreset')!=='cmps')throw Error('CMPS preset required.');
      if(isQQ(session))throw Error('QQ chat role is fixed.');
      const {root,core}=await coreAtRoot(),policy=core.settings(root),saved=ctx.sessionProjections.stateOf(session,SWITCH_KEY);
      if(args.action==='status')return JSON.stringify({enabled:policy.autoSwitch,confidenceThreshold:policy.confidenceThreshold,nextSelection:core.effectiveSelection(root,saved?.override),roles:core.library(root).roles.map(r=>({id:r.id,name:r.name,persona_level:r.persona_level}))});
      const batch=assembled.get(session);
      if(!Number.isInteger(batch?.requestSeq))throw Error('No current CMPS model response.');
      if(saved?.requestSeq===batch.requestSeq)throw Error('Only one role change per model response; wait for the next model request.');
      const override=core.requestRole(root,args);
      exec.signal.throwIfAborted();
      appendPluginRecord(session,SWITCH_RECORD,{requestSeq:batch.requestSeq,override});
      const next=core.assemble(root,{override}).display;
      try{
        appendPluginRecord(session,'plugin:polaris/role-transition',{sourceSeq:batch.requestSeq,from:batch.display.role,to:next,callId:exec.callId});
        core.reportSession(root,session.id,batch.display,override);
      }catch(e){console.warn('CMPS display update failed: '+e.message);}
      return JSON.stringify({status:'scheduled',applies:'next model request',selection:core.effectiveSelection(root,override)});
    }
  }), {when: async ({agent,signal})=>{
    if(ctx.sessionProjections.stateOf(agent.session,'agentPreset')!=='cmps'||isQQ(agent.session)||!config?.polarisRoot.get())return false;
    const {root,core}=await coreAtRoot();
    signal.throwIfAborted();
    return core.settings(root).autoSwitch;
  }});
  ctx.on('session/event',(session,event)=>{
    if(event.type==='turn/end'){assembled.delete(session);return;}
    if(!assembled.has(session))return;
    const snapshot=assembled.get(session);
    if(event.type==='assistant/message'){snapshot.requestSeq=event.seq;return;}
    if(event.type!=='step/start')return;
    const display=snapshot.display;
    // Attached DSH sessions reject reentrant appends during event publication.
    queueMicrotask(()=>{
      try{appendPluginRecord(session,RECORD,{turn:event.data.turn,step:event.data.step,sourceSeq:event.seq,...display});}
      catch(e){console.warn('CMPS: unable to publish identity badge: '+e.message);}
    });
  });
  ctx.on('system-prompt/assemble', async (_assembly, {agent}, next) => {
    const original = await next();
    if (!agent) return original;
    assembled.delete(agent.session);
    if (ctx.sessionProjections.stateOf(agent.session, 'agentPreset') !== 'cmps') return original;
    const publicChat=isQQ(agent.session);
    const input={publicChat,runtime:{harness:'DeepSeek Harness',capabilities:'Use the tool schemas supplied by DSH; permissions remain enforced by DSH.'}};
    const root=config?.polarisRoot.get()||'';
    let result;
    if(root){
      if(!path.isAbsolute(root))throw Error('CMPS: Polaris root must be an absolute folder.');
      try{const core=await import(pathToFileURL(path.join(root,'cmps/library.mjs')).href);const override=ctx.sessionProjections.stateOf(agent.session,SWITCH_KEY)?.override;result=core.assemble(root,{...input,override});try{core.reportSession(root,agent.session.id,result.display,override);}catch(e){console.warn('CMPS status unavailable: '+e.message);}}
      catch(e){throw Error('CMPS configuration unavailable. Open Polaris Control to repair it. '+e.message);}
    }else result=assemble(input);
    const {blocks}=result;
    assembled.set(agent.session,{display:structuredClone(result.display||{persona:'polaris',personaName:'Polaris',role:result.role,roleName:result.role,level:'standard',badge:{label:'STANDARD',foreground:'#000000',background:'#ffeb00'}})});
    const sections = Object.entries(blocks).filter(([,text])=>text).map(([key,text])=>({
      name:'polaris-cmps:'+key, text:'['+key+']\n'+text, interpolate:false
    }));
    // Native variables are resolved after all model-selection middleware has finished.
    sections[0] = {...sections[0], text:sections[0].text+'\nmodel: {{model}}\nprovider: {{provider}}', interpolate:true};
    const before = original.sections.findIndex(s=>s.name==='deployment:persona-prefix');
    const kept = original.sections.filter(s=>!['deployment:persona-prefix','deployment:persona-suffix'].includes(s.name));
    kept.splice(before<0 ? 0 : before,0,...sections);
    return {...original,sections:kept};
  });
}
