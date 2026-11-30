import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {registerQQProfiles} from './qq-profiles.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-profile-owner-'));
const flag = path.join(root, '.private/qq/public-profiles.enabled');
let tool, when, requests = 0, calls = 0, decision = 'rejected';
let baseUrl = 'http://127.0.0.1:8080';
const session = {id: 'desktop', header: {}, seq: 0, requestHeader: () => ({config: {}})};
const ctx = {
  tools: {register(value, options) { tool = value; when = options.when; }},

  llm: {registration: () => ({adapter: {current: () => ({}), modelOf: () => ({baseUrl})}})},
  approval: {effectivePolicy: () => 'ask', request: async () => { requests++; return decision; }}
};
const options = {root, run: async () => { calls++; return {id: '10004'}; }};
const invoke = (args, who = session) => tool.execute(args, {agent: {session: who}, signal: new AbortController().signal, callId: 'fixture'});
try {
  registerQQProfiles(ctx, options);
  assert.equal(tool, undefined);
  fs.mkdirSync(path.dirname(flag), {recursive: true});
  fs.writeFileSync(flag, '');
  registerQQProfiles(ctx, options);
  assert.equal(when({agent:{session:{...session,requestHeader:()=>null}},modelSelection:{provider:'test',model:'fixture'}}),true);
  const args = {action: 'add', id: '10004', note: 'Likes puzzles'};
  const denied = async who => {
    const visible = when({agent:{session:who},modelSelection:{provider:"test",model:"fixture"}});
    assert.equal(visible, false);
    await assert.rejects(invoke({action:'list'}, who));
  };
  await denied({...session, id: 'onebot-group-20001'});
  await denied({...session, header: {parentSession:'other'}});
  await denied({...session, seq:1, eventAt:()=>({type:'plugin:polaris/ppis-speaker', data:{speaker:'unknown'}})});
  baseUrl = 'https://example.invalid';
  await denied(session);
  baseUrl = 'http://127.0.0.1:8080';
  await assert.rejects(invoke(args), /declined/);
  assert.equal(calls, 0);
  decision = 'allowed-once';
  await invoke(args);
  const owner = {...session, seq:1, eventAt:()=>({type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'QQ note add 10004: Likes puzzles'}]}})};
  await invoke(args, owner);
  assert.equal(requests, 2);
  await invoke({action:'read',id:'10004'});
  assert.equal(calls, 3);
  const slug='ppis-00000000-0000-0000-0000-000000000001',ref=slug+'#s';
  const tags=['ppis.kind:person','ppis.scope:owner'];let revision='v1',pending;
  registerQQProfiles(ctx,{...options,run:async(_root,args)=>({id:args.id,name:'Fixture',qq_notes:['public'],private_notes:['PRIVATE'],summaries_by_chat:{'private:10004':['PRIVATE'],'group:20':['public']}}),selection:async()=>({}),call:async(_port,op,args)=>{
    if(op==='fetch')return {record:{linked_qq:tags.find(t=>t.startsWith('ppis.linked_qq:'))?.split(':')[1],kind:'person',scope:'owner',privacy:{visibility:'owner_private'},interlocutor:'owner',revision}};
    if(op==='read')return {revision,content:{sections:[{sid:'s',heading:'Fixture',tags}]}};
    if(op==='preview'){assert.equal(args.expected_revision,revision);pending=args.intent.tags;return {token:'preview',base_revision:revision};}
    if(op==='commit-approved'){tags.splice(0,tags.length,...pending);revision+='x';return {revision};}
    assert.equal(op,'discard');
  }});
  const link={action:'link',ref,revision,id:'10004'};
  assert.deepEqual(JSON.parse(await invoke({action:'read_linked',ref})),{linked:false});
  decision='rejected';await assert.rejects(invoke(link),/declined/);
  assert.ok(!tags.includes('ppis.linked_qq:10004'));
  await assert.rejects(invoke(link,{...session,id:'onebot-group-20001'}));
  decision='allowed-once';assert.equal(JSON.parse(await invoke(link)).linked,'10004');
  assert.ok(tags.includes('ppis.linked_qq:10004'));
  assert.deepEqual(JSON.parse(await invoke({action:'read_linked',ref})),{linked:true,id:'10004',name:'Fixture',qq_notes:['public'],group_summaries:{'group:20':['public']}});
  await assert.rejects(invoke(link),/stale/);
  const unlinkOwner={...owner,eventAt:()=>({type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'QQ unlink '+ref+' 10004'}]}})};
  decision='rejected';assert.equal(JSON.parse(await invoke({...link,action:'unlink',revision},unlinkOwner)).linked,null);
  assert.deepEqual(tags,['ppis.kind:person','ppis.scope:owner']);
  fs.unlinkSync(flag);
  await denied(session);
  console.log('Private QQ profile tool: access, edit, and switch checks passed.');
} finally { fs.rmSync(root, {recursive:true, force:true}); }
