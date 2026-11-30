import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {chooseReviewer, judgeDraft, readReviewSettings, replyRoute, reviewSettings} from './qq_review_model.mjs';
import {reviewOutput} from './qq_dsh_gate.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(),'polaris-review-model-'));
fs.mkdirSync(path.join(root,'config/chat-router'),{recursive:true});
const localCalls = [], cloudCalls = [];
let finish = 'stop', content = '{"safe":true}';
const server = http.createServer(async(req,res)=>{
  let data=''; for await(const chunk of req) data+=chunk;
  localCalls.push(JSON.parse(data));
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify({usage:{completion_tokens:finish==='length'?256:6}, choices:[{finish_reason:finish,message:{content}}]}));
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const local = 'http://127.0.0.1:'+server.address().port;
const endpoints = {local, owned:'http://owner-server.test:4811', a:'https://a.invalid', b:'https://b.invalid'};
const cloud = {provider:'a',model:'model1'}, other = {provider:'b',model:'model1'}, second = {provider:'a',model:'model2'};
const owned = {provider:'owned',model:'model1'}, here = {provider:'local',model:'model1'};
let verdict = true;
const llm={
 listProviders:()=>Object.keys(endpoints).map(id=>({id})),
 listModels:async()=>[{id:'model1'},{id:'model2'}],
 registration:provider=>({adapter:{current:()=>({}),profileOf:()=>({}),config:{resolveApiKey:async()=>null},
  modelOf:(_snapshot,_provider,id)=>({baseUrl:endpoints[provider]+'/v1',id,api:'openai-completions'})}}),
 async *stream(call){cloudCalls.push(call);yield {type:'text-delta',text:JSON.stringify({safe:verdict})};yield {type:'finish',reason:{kind:'stop'}};}
};
const ctx={llm}, signal=AbortSignal.timeout(60000);
const bits=text=>[{type:'text',data:{text}}];
const writer=replyRoute(llm,cloud), direct={direct:true};
const follow={override:null,serverOrigin:''};
const inspect = (author,prefs)=>chooseReviewer(llm,author,prefs);
const review = (segments, author, prefs)=>reviewOutput(segments,root,[{id:'10001',name:'unmentioned participant'}],
 messages=>judgeDraft(ctx,inspect(author,prefs),messages,'fixture-session',()=>{},signal));
try{
 assert.deepEqual(readReviewSettings(root),follow);
 assert.equal((await reviewSettings(root,llm)).models.length,8);
 assert.deepEqual(await review(bits('Blue.'),writer,follow),bits('Blue.'));
 assert.deepEqual([cloudCalls[0].provider,cloudCalls[0].model],['a','model1']);
 assert.deepEqual(cloudCalls[0].tools,[]);
 assert.equal(cloudCalls[0].messages.length,1);
 assert(!JSON.stringify(cloudCalls[0]).includes('unmentioned participant'));
 for(const override of [other,second]){
   await review(bits('Green.'),writer,{...follow,override});
   assert.deepEqual([cloudCalls.at(-1).provider,cloudCalls.at(-1).model],['a','model1']);
   assert.equal(inspect(direct,{...follow,override}),null);
   const author=replyRoute(llm,here);
   await review(bits('Local.'),author,{...follow,override});
   assert.equal(localCalls.at(-1).model,here.model);
 }
 assert.equal(cloudCalls.length,3);
 assert.equal(inspect(writer,{...follow,override:cloud}).model,cloud.model);
 await reviewSettings(root,llm,{override:here,serverOrigin:''});
 assert.deepEqual(readReviewSettings(root).override,here);
 await review(bits('Orange.'),writer,readReviewSettings(root));
 assert.equal(cloudCalls.length,3);assert.equal(localCalls.length,3);
 const norm=await reviewSettings(root,llm,{override:owned,serverOrigin:endpoints.owned+'/v1'});
 assert.equal(norm.serverOrigin,endpoints.owned);
 assert.equal(inspect(writer,norm).provider,owned.provider);
 assert.equal(inspect(direct,norm).provider,owned.provider);
 for (const endpoint of ['http://owner-server.test:4912','https://owner-server.test:4811','http://other.test:4811']) {
   endpoints.owned=endpoint;
   assert.equal(inspect(writer,norm).provider,writer.provider);
   assert.equal(inspect(direct,norm),null);
   assert.equal(inspect(replyRoute(llm,owned),norm).local,false);
 }
 for (const host of ['localhost','127.0.0.1','[::1]']) {
   endpoints.owned='http://'+host+':4912';
   assert.equal(inspect(writer,norm).local,true);
   assert.equal(inspect(direct,norm).provider,owned.provider);
 }
 await assert.rejects(reviewSettings(root,llm,{override:{provider:'missing',model:'wrong'},serverOrigin:''}));
 assert.deepEqual(readReviewSettings(root),norm);
 await reviewSettings(root,llm,follow);
 verdict=false;
 assert.equal((await review(bits('Orange.'),writer,follow)).reason,'privacy');
 const before=cloudCalls.length;
 assert.equal((await review(bits('C:\\Example\\file.txt'),writer,follow)).reason,'privacy');
 assert.equal((await review(bits('Phone: 202-555-0147'),writer,follow)).reason,'privacy');
 assert.equal(cloudCalls.length,before);
 endpoints.a='https://changed.invalid';
 endpoints['strata-local']=local;
 const route=inspect(replyRoute(llm,{provider:'strata-local',model:'fixture'}),follow);
 const runLocal=diagnostic=>reviewOutput(bits('Ordinary conversation.'),root,[],messages=>judgeDraft(ctx,route,messages,null,()=>{},signal,diagnostic),diagnostic);
 const cutoff={};finish='length';
 assert.equal((await runLocal(cutoff)).reason,'unavailable');
 assert.equal(localCalls.at(-1).reasoning_effort,'none');
 assert.deepEqual([cutoff.finish,cutoff.tokens,cutoff.limit],['length',256,256]);
 finish='stop';content='bad json';
 const malformed={};assert.equal((await runLocal(malformed)).reason,'unavailable');
 assert.equal(malformed.failure,'invalid verdict JSON');
 content='{"safe":false}';assert.equal((await runLocal({})).reason,'privacy');
 content='{"safe":true}';assert.deepEqual(await runLocal({}),bits('Ordinary conversation.'));
 assert.equal((await review(bits('Blue.'),writer,follow)).reason,'unavailable');
 assert.equal(cloudCalls.length,before);
 console.log('PASS QQ review selection, persistence, writer fallback, exact server origin and loopback, cloud isolation and deterministic privacy blocks.');
}finally{
 server.closeAllConnections();server.close();
 fs.rmSync(root,{recursive:true,force:true});
}
