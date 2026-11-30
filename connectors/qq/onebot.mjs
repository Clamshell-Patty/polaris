// Compose the installed OneBot transport and chat bridge with the Polaris router.
// The Web profile owns the OneBot package, its settings page and its schema.
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {installPrivateCommands} from './private_commands.mjs';
import {installGate, reservedControl} from './qq_dsh_gate.mjs';

const home=process.env.DSH_HOME || path.join(os.homedir(),'.dsh');
const profile=createRequire(path.join(home,'profiles/web/package.json'));
const entry=pathToFileURL(profile.resolve('dsh-onebot-qq'));
const upstream=await import(entry);
const moduleFromOneBot=file=>import(new URL(file,entry));
const {ChatBridge}=await moduleFromOneBot('./bridge.js');
const {OneBotConnection}=await moduleFromOneBot('./connection.js');
const {DEFERRED_PREFIX}=await moduleFromOneBot('./deferred.js');
const {MediaStore}=await moduleFromOneBot('./media.js');
const {Transcriber}=await moduleFromOneBot('./stt.js');
const {createPokeHandler}=await moduleFromOneBot('./poke.js');
const {configureNapcatApi}=await moduleFromOneBot('./napcat-api.js');
const {configureSendSegments}=await moduleFromOneBot('./tools.js');
const {setFaceStyle}=await moduleFromOneBot('./cq.js');
const {redactSnapshot}=await moduleFromOneBot('./health.js');
const {resolveUserQuestions}=await moduleFromOneBot('./ask-tool.js');
const {defineTool}=await import(pathToFileURL(createRequire(entry).resolve('@deepseek-ai/dsh-tools')));
const {TraceSink}=await moduleFromOneBot('./trace.js');
const {InboundRecorder}=await moduleFromOneBot('./record.js');
const {InjectChannel}=await moduleFromOneBot('./inject.js');
const {COMMANDS,helpText,tryHandleCommand}=await moduleFromOneBot('./commands.js');
export const {Config,name}=upstream;
export const inject=[...new Set([...upstream.inject,'attachments','sandboxPolicy'])];

export function apply(ctx,settings){
  const c=upstream.resolveDeprecatedConfig(settings);
  if(c.groupPolicy!=='disabled'||c.dmPolicy!=='allowlist'||c.allowAllUsers
    ||c.allowFrom.length!==1||c.adminUsers.length!==1||c.adminUsers[0]!==c.allowFrom[0]){
    throw Error('The signed QQ router requires raw groups disabled and one matching private peer and administrator.');
  }
  const mediaDir=c.mediaDir||upstream.defaultMediaDir();
  const levels=['debug','info','warn','error'];
  const log=(level,text)=>{if(levels.indexOf(level)>=levels.indexOf(c.logLevel))console[level]('[dsh-onebot] '+text);};
  setFaceStyle(c.faceStyle);
  configureSendSegments(c.segments);
  configureNapcatApi({allow:c.napcatApiAllow,fileRoots:c.napcatApiFileRoots});
  const connection=new OneBotConnection({mode:c.mode,url:c.url,host:c.host,port:c.port,accessToken:c.accessToken,
    reconnectMaxAttempts:c.reconnectMaxAttempts,callTimeoutMs:30000,log});
  const media=new MediaStore(mediaDir,c.tempTtlHours,c.inboundImageMaxPx,{
    maxBytes:c.inboundFileMaxBytes,allowPrivateHosts:c.allowPrivateHosts,fileRefRoots:c.fileRefRoots,allowCidrs:c.allowCidrs});
  const transcriber=new Transcriber({enabled:c.sttEnabled,engine:c.sttEngine,command:c.sttCommand,args:c.sttArgs,model:c.sttModel,timeoutMs:c.sttTimeoutMs});
  const policy={dmPolicy:c.dmPolicy,groupPolicy:c.groupPolicy,allowFrom:c.allowFrom,groupAllowFrom:c.groupAllowFrom,
    adminUsers:c.adminUsers,allowAllUsers:false,requireMention:c.requireMention};
  let gate;
  let bridge;
  function receive(event,options){
    if(event.message_type!=='private'||!c.allowFrom.includes(String(event.user_id)))return;
    if(reservedControl(event))return gate.handlePrivateControl(event);
    return bridge.handleInbound(event,options);
  }
  const trace=c.traceEnabled?new TraceSink({dir:mediaDir,level:c.traceLevel,log}):undefined;
  const recorder=c.recordInbound?new InboundRecorder({dir:mediaDir,redact:c.inboxRedact,log}):undefined;
  const debugInput=c.injectEnabled?new InjectChannel({dir:mediaDir,dryRun:c.injectDryRun,
    intervalMs:c.injectIntervalMs,handleEvent:event=>receive(event,{injected:true}),trace,log}):undefined;
  const bridgeSettings={...c};
  delete bridgeSettings.accessToken;
  bridge=new ChatBridge({ctx,connection,media,transcriber,policy,log,dshHome:upstream.dshHome(),
    agents:ctx.agents,sessions:ctx.sessions,agentPresets:ctx.agentPresets,commands:ctx.commands,
    sessionPersistence:ctx.sessionPersistence,workspaceRegistry:ctx.workspaceRegistry,agentDefaultModel:ctx.agentDefaultModel,
    defaultModel:()=>ctx.agentDefaultModel.currentSelection(),llmCatalog:ctx.llm,
    hostReady:async()=>{await ctx.get('loader')?.await();},
    get sessionTitle(){return upstream.resolveSessionTitle(ctx);},
    get userQuestions(){return resolveUserQuestions(ctx);},
    config:{...bridgeSettings,mediaDir,maxImageBytes:c.outboundImageMaxBytes,maxInboundFileBytes:c.inboundFileMaxBytes,trace,recorder,inject:debugInput},
    configSnapshot:()=>redactSnapshot(c)});
  installPrivateCommands(bridge,c.allowFrom[0],{COMMANDS,helpText,tryHandleCommand});
  // The delay notice remains configurable in OneBot. Strip its generated
  // prefix only at the final deferred delivery, before the normal send checks.
  const deliverDeferred=bridge.deferred.deliverWithRetry.bind(bridge.deferred);
  bridge.deferred.deliverWithRetry=(pending,text)=>deliverDeferred(pending,
    DEFERRED_PREFIX && text.startsWith(DEFERRED_PREFIX) ? text.slice(DEFERRED_PREFIX.length) : text);
  connection.onMessage=event=>{void receive(event);};
  connection.onMeta=event=>upstream.logMetaEvent(connection.selfId,event,c.logLevel);
  connection.onNotice=createPokeHandler({pokeEnabled:c.pokeEnabled,selfId:()=>connection.selfId,dispatch:event=>{void receive(event);},log});
  connection.onFailure=(stage,detail)=>bridge.registerConnectionFailure(stage,detail);
  ctx.effect(async()=>{
    gate=installGate(ctx,bridge,c,defineTool);
    async function stop(){
      try{gate();}finally{
        try{await debugInput?.stop();}finally{
          try{await bridge.stop();}finally{await connection.stop();}
        }
      }
    }
    try{await bridge.start();await connection.start();await debugInput?.start();}
    catch(error){await stop();throw error;}
    return stop;
  },'Polaris signed QQ channel');
}
