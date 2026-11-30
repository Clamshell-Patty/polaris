import assert from 'node:assert/strict';
import { apply as registerPresent } from '@deepseek-ai/dsh-tool-present';
import { spawn } from 'node:child_process';
import { ScreenHelper, validateTarget, decodeImages } from '../extensions/screen/bridge.mjs';
import { registerScreen } from '../extensions/screen/index.mjs';
const id = 'window_{11111111-1111-1111-1111-111111111111}';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const picture = n => ({ id: `display_${n}`, kind: 'display', label: `Synthetic display ${n}`, width: 1, height: 1, capturedAt: new Date().toISOString(), mediaType: 'image/png', data: png.toString('base64') });
const exec = provider => ({ signal: new AbortController().signal, agent: { session: { id: 'test', header: {}, requestHeader: () => ({ config: { provider, model: 'fixture-only' } }) } } });
let result = { status: 'ok', images: [picture(1), picture(2), picture(3)], errors: [] };
let stopCount = 0, calls = 0, saveCount = 0; const tools = new Map(); let cleanup; let rejectStore = false, modality = ['text', 'image'];
const ctx = {
  effect: callback => { cleanup = callback(); },
  systemPrompt: { section() {} },
  tools: { register: tool => tools.set(tool.name, tool) },
  llm: { resolveModelInfo: async () => ({ inputModalities: modality }) },
  attachments: { saveImages: async inputs => { saveCount++; if (rejectStore) throw new Error('IMAGE_TOO_LARGE'); return inputs.map((input, i) => ({ id: `fixture-${i}`, mediaType: input.mediaType, width: 1, height: 1 })); } },
};
registerScreen(ctx, () => ({ child: true, call: async () => { calls++; return result; }, stop: async () => { stopCount++; } }));
const capture = tools.get('screen_capture'); const args = { target: { kind: 'all_displays' } };
const previousFetch=globalThis.fetch;
ctx.llm.registration=()=>({adapter:{current:()=>({}),profileOf:()=>({}),config:{resolveApiKey:async()=>null},modelOf:()=>({id:'fixture-only',api:'openai-completions',baseUrl:'http://127.0.0.1/v1'})}});
globalThis.fetch=async (_url,options)=>{assert.equal(JSON.parse(options.body).messages[1].content.length,4);return {ok:true,json:async()=>({choices:[{message:{content:'Synthetic result'}}]})};};
const value = await capture.execute(args, exec('strata-local'));
const projected = capture.output.render(args, value);
assert.equal(projected.filter(c => c.type === 'image').length, 0);
assert.equal(projected.filter(c => c.type === 'text').length, 1);
assert.ok(!value.includes(png.toString('base64'))); assert.equal(saveCount, 0);
result.errors = [{ kind: 'display', code: 'DISPLAY_CHANGED' }]; result.status = 'partial';
assert.equal(JSON.parse(capture.output.render(args, await capture.execute(args, exec('lm-studio')))[0].text).status, 'partial');
globalThis.fetch=previousFetch;
const fsTest=await import('node:fs/promises'),osTest=await import('node:os'),pathTest=await import('node:path');
const dirTest=await fsTest.mkdtemp(pathTest.join(osTest.tmpdir(),'screen-save-'));process.env.POLARIS_SCREENSHOT_DIR=dirTest;
try{const saved=JSON.parse(JSON.parse(await capture.execute({...args,mode:'save'},exec('strata-local'))).content[0].text);assert.equal(saved.files.length,3);for(const file of saved.files)assert.deepEqual(await fsTest.readFile(file),png);
let present, onResult, receipt;
registerPresent({
  tools: {register: tool => {present = tool;}},
  on: (event, handler) => {assert.equal(event,'tools/result'); onResult = handler;},
  agents: {turnBoundaryOf: () => ({openTurnStartSeq: 1, lastTurn: 1})},
  workingDirectory: {ensure: async () => dirTest},
  fs: {lstat: async file => ({type:(await fsTest.lstat(file)).isFile()?'file':'other'}),
       resolve: async file => file, stat: async file => ({type:(await fsTest.stat(file)).isFile()?'file':'other'}),
       processPath: file => file}
}, {maxFiles:8});
const sendExec=exec('strata-local');
Object.assign(sendExec,{callId:'screen-save',rootCallId:'screen-save',token:Symbol(),toolSet:{}});
ctx.tools.executable=(name, agent, toolSet)=>{
  assert.equal(name,'present');assert.equal(agent,sendExec.agent);assert.equal(toolSet,sendExec.toolSet);
  return present;
};
ctx.waterfall=async (...args)=>args.at(-1)();
ctx.events={dispatch:()=>[onResult]};
ctx.tools.checkGuards=child=>{
  assert.equal(child.parent,sendExec.token);assert.equal(child.rootCallId,sendExec.rootCallId);
};
sendExec.agent.session.append=(event,data)=>{assert.equal(event,'deliverables/presented');receipt=data;};
const sendArgs={...args,mode:'save',deliver:true};
const sent=JSON.parse(JSON.parse(await capture.execute(sendArgs,sendExec)).content[0].text);
assert.equal(sent.presented,true);
assert.deepEqual(receipt.files,sent.files.map(path=>({path})));
assert.equal(sent.files.length,3);
for(const file of sent.files)assert.deepEqual(await fsTest.readFile(file),png);
ctx.tools.checkGuards=()=>({kind:'deny',reason:'present denied'});
await assert.rejects(capture.execute(sendArgs,sendExec),/presentation failed: present denied/);
}finally{delete process.env.POLARIS_SCREENSHOT_DIR;await fsTest.rm(dirTest,{recursive:true,force:true});}
const localRegistration = ctx.llm.registration;
ctx.llm.registration = () => ({ adapter: {
  current: () => ({}),
  modelOf: () => ({ id: 'fixture-only', api: 'openai-completions', baseUrl: 'https://remote.invalid/v1' }),
} });
try {
  const helperCalls = calls;
  const selected = exec('strata-local');
  await assert.rejects(tools.get('screen_list').execute({}, selected), /LOCAL_ROUTE_REQUIRED/);
  await assert.rejects(capture.execute({ ...args, mode: 'save' }, selected), /LOCAL_ROUTE_REQUIRED/);
  assert.equal(calls, helperCalls);
} finally { ctx.llm.registration = localRegistration; }
const before = calls; await assert.rejects(capture.execute(args, exec('cloud-provider')), /LOCAL_ROUTE_REQUIRED/); assert.equal(calls, before);
modality = ['text']; await assert.rejects(capture.execute(args, exec('strata-local')), /IMAGE_DELIVERY_UNAVAILABLE/); modality = ['image'];
const nested = exec('strata-local'); nested.agent.session.header.parentSession = 'parent'; await assert.rejects(capture.execute(args, nested), /MAIN_SESSION_REQUIRED/);
result = { status: 'error', errors: [{ code: 'WINDOW_MINIMIZED' }], images: [] }; await assert.rejects(capture.execute(args, exec('strata-local')), /WINDOW_MINIMIZED/);
validateTarget({ kind: 'window', id });
for (const target of [{ kind: 'all_displays', id }, { kind: 'window', id: 'not-an-instance' }, { kind: 'window', id, command: 'bad' }]) assert.throws(() => validateTarget(target), /INVALID_TARGET/);
assert.throws(() => decodeImages({ images: [{ ...picture(1), width: 2 }], errors: [] }), /INVALID_IMAGE/);
assert.throws(() => decodeImages({ images: [{ ...picture(1), data: 'bad' }], errors: [] }), /INVALID_IMAGE/);
await cleanup(); assert.equal(stopCount, 1);

let child;
const hanging = new ScreenHelper({ spawnHelper: () => (child = spawn(process.execPath, ['-e', 'process.stdin.resume()'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })) });
const abort = new AbortController(); const waiting = hanging.call('list', undefined, abort.signal); abort.abort();
await assert.rejects(waiting, /CANCELLED/); assert.ok(child.exitCode !== null || child.signalCode !== null); await hanging.stop();
const responsive = new ScreenHelper({ idleMs: 30, spawnHelper: () => (child = spawn(process.execPath, ['-e', 'require("node:readline").createInterface({input:process.stdin}).on("line",s=>{let q=JSON.parse(s);console.log(JSON.stringify({requestId:q.requestId,windows:[],displays:[]}))})'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })) });
await responsive.call('list'); await responsive.closed; assert.equal(responsive.child, null); await responsive.stop();
console.log('PASS: screen schema/rendering, three-image and partial delivery, no raw PNG in canonical result, store refusal, local route and modality guard, main-session scope, capture failure, argument/image validation, cleanup, cancellation and idle expiry. Synthetic only; no model/network calls.');

// Use only stand-ins: no actual windows, attachments or vision service.
{
 const fs=await import('node:fs'),path=await import('node:path'),os=await import('node:os');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'optional-look-')),file=path.join(dir,'settings.json'),oldFetch=globalThis.fetch;
 const execution=exec('strata-local'),grant={file,provider:'strata-local',model:'fixture-only',origin:'http://127.0.0.1',active:()=>true};
 execution.agent.session[Symbol.for('polaris.pc-awareness.turn')]=grant;
 ctx.llm.registration=()=>({adapter:{current:()=>({}),profileOf:()=>({}),config:{resolveApiKey:async()=>null},modelOf:()=>({id:grant.model,api:'openai-completions',baseUrl:grant.origin+'/v1'})}});
 const list=tools.get('screen_list'),baselineSaves=saveCount,baselineCalls=calls;
 try{
  await assert.rejects(list.execute({},execution),/ordinary screenshots/i);
  await assert.rejects(capture.execute(args,execution),/ordinary screenshots/i);
  assert.equal(calls,baselineCalls);assert.equal(saveCount,baselineSaves);
  fs.writeFileSync(file,JSON.stringify({enabled:true}));
  result={windows:[{id,windowKey:'stable',label:'Drawing'},{id:'blocked',label:'Drawing bank'},{id:'unrelated',label:'Mail'}]};
  const offered=await list.execute({awareness:true},execution);assert.deepEqual(JSON.parse(JSON.parse(offered).content[0].text).windows.map(w=>w.label),['Drawing','Drawing bank','Mail']);
  const target={kind:'window',id};
  await assert.rejects(capture.execute({target},execution),/ordinary screenshots/i);
  await assert.rejects(capture.execute({describe:true,target:{...target,id:'not-listed'}},execution),/NOT_OFFERED/);
  result={status:'ok',images:[picture(1)],errors:[]};
  let descriptions=0;globalThis.fetch=async()=>{descriptions++;return Response.json({choices:[{message:{content:'A drawing.'}}]});};
  assert.match(await capture.execute({describe:true},execution),/drawing/i);
  result={status:'ok',images:[{...picture(1),...target,label:'Drawing'}],errors:[]};
  const text=await capture.execute({describe:true,target},execution);assert.deepEqual(JSON.parse(JSON.parse(text).content[0].text),{description:'A drawing.'});
  await assert.rejects(capture.execute({describe:true,target},execution),/NOT_OFFERED/);assert.equal(descriptions,2);assert.equal(saveCount,baselineSaves);
  execution.agent.session[Symbol.for('polaris.pc-awareness.turn')]={...grant,manualOnly:true,listed:false,used:false,overview:false};
  result={windows:[{id:'fresh-id',windowKey:'stable',label:'New active tab'}],idleSeconds:12};
  assert.match(await list.execute({},execution),/New active tab/);
  const changed=JSON.parse(JSON.parse(await list.execute({awareness:true},execution)).content[0].text);
  assert.equal(changed.idleSeconds,12);assert.equal(changed.changes.changed[0].before.label,'Drawing');
  assert.deepEqual(changed.changes.closed,['Drawing bank','Mail']);
 }finally{globalThis.fetch=oldFetch;fs.rmSync(dir,{recursive:true,force:true});}
 console.log('PASS: plain tools blocked before helper/store, unrestricted window diff, transient overview and focused follow-up.');
}
