import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {run,status} from './local-worker.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-worker-'));
const privateDir=path.join(root,'.private/learning-pilot');fs.mkdirSync(privateDir,{recursive:true});fs.mkdirSync(path.join(root,'config'));
const cfg={enabled:true,service:'model-strata',maxInputCharacters:80,jobsPerHour:2,maxOutputTokens:64,timeoutSeconds:2};
const save=()=>fs.writeFileSync(path.join(privateDir,'worker-settings.json'),JSON.stringify(cfg));
let requests=[],responseMode='ok';
const server=http.createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;requests.push({path:req.url,body:raw?JSON.parse(raw):null});res.setHeader('Content-Type','application/json');if(req.url==='/v1/models')res.end(JSON.stringify({data:[{id:'synthetic'}]}));else if(responseMode==='error'){res.statusCode=500;res.end('{}');}else res.end(JSON.stringify({choices:[{message:{content:'Three apples.'},finish_reason:responseMode==='length'?'length':'stop'}]}));});
try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 fs.writeFileSync(path.join(root,'config/services.json'),JSON.stringify({version:1,services:[{id:'model-strata',group:'core',owner:'external',url:'http://127.0.0.1:'+server.address().port,start:{kind:'external'},health:{kind:'none'}}]}));
 const job={task:'summarise',text:'The supplied box contains three apples.'};
 await assert.rejects(run(root,job),/off/);assert.equal(requests.length,0);save();
 await assert.rejects(run(root,{...job,text:'x'.repeat(81)}),/character limit/);
 await assert.rejects(run(root,{task:'predict-owner',text:'Choose for the owner'}),/owner-choice/);assert.equal(requests.length,0);
 const first=run(root,job);await assert.rejects(run(root,job),/busy/);assert.equal(await first,'Three apples.');
 const sent=requests.find(r=>r.body)?.body;assert.deepEqual(sent.messages.map(m=>m.role),['system','user']);assert.equal(sent.messages[1].content,job.text);assert.equal(sent.tools,undefined);assert.equal(sent.max_tokens,64);assert.equal(sent.chat_template_kwargs.enable_thinking,false);
 responseMode='error';await assert.rejects(run(root,job),/HTTP 500/);assert.equal(status(root).attempted,2);assert.equal(status(root).completed,1);
 const before=requests.length;await assert.rejects(run(root,job),/hourly limit/);assert.equal(requests.length,before);
 const usageFile=path.join(privateDir,'worker-usage.json'),u=JSON.parse(fs.readFileSync(usageFile));assert(!JSON.stringify(u).includes(job.text));u.recent=[Date.now()-3600001];fs.writeFileSync(usageFile,JSON.stringify(u));
 responseMode='length';await assert.rejects(run(root,job),/output limit/);assert.equal(status(root).completed,1);
 cfg.jobsPerHour=5;save();await new Promise(resolve=>server.close(resolve));
 await assert.rejects(run(root,job),/server unavailable/);assert.equal(status(root).attempted,3);assert.equal(status(root).busy,false);
 cfg.enabled=false;save();await assert.rejects(run(root,job),/off/);
 console.log('PASS local worker: off, stopped server, size/hour limits, concurrent refusal, supplied-text-only request, answer-only output, persisted counts and failure handling. Stand-in server only.');
}finally{server.close();fs.rmSync(root,{recursive:true,force:true});}
