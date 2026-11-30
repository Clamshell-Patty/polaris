// Run with an existing Playwright installation and the router's configured Python.
// PLAYWRIGHT_MODULE and BROWSER_EXECUTABLE can select an installed test runtime.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createServer} from './server.mjs';
import {services} from './services.mjs';
import {installExtraFixture} from './extra-connections.fixture.mjs';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE):'playwright');
const source=fileURLToPath(new URL('../',import.meta.url));
const python=process.env.POLARIS_TEST_PYTHON||services(source).get('qq-router').launch.python;
const root=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-hours-browser-'));
const offline=http.createServer((_,res)=>{res.writeHead(503);res.end();});
const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser,server;
try {
 await listen(offline);
 const policy={schema:1,bot_id:'10001',private_peer:'10002',groups:['20001','20002','20003'],
  listen_groups:['20001'],dsh_groups:['20003'],other_private:[],require_mention:true,revision:0,
  onebot_url:'ws://127.0.0.1:'+offline.address().port+'/',onebot_token:'fixture',dsh_patch:'fixture',
  automatic_hours:{timezone:'UTC',start:'10:00',end:'23:00'}};
 execFileSync(python,['-B','-c',
  'import sys,json;sys.path.insert(0,sys.argv[1]);from fixture_setup import install;install(sys.argv[2],json.load(sys.stdin))',
  path.join(source,'connectors/qq'),root],{input:JSON.stringify(policy),windowsHide:true});
 installExtraFixture(root);
 for(const name of ['connections.html','connections.js'])fs.copyFileSync(path.join(source,'control',name),path.join(root,'control',name));
 server=createServer(root,{dshRoot:path.join(root,'fixture-dsh')});
 await listen(server);
 const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE});
 const page=await browser.newPage();
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.goto(origin+'/connections');
 for(const label of ['SampleReader','SampleMonitor']){
  const card=page.locator('#cards section').filter({has:page.getByRole('heading',{name:new RegExp(label)})});
  await card.getByRole('button',{name:'Open tools'}).waitFor();
  await card.getByRole('button',{name:'Read fixture'}).click();
  await card.getByRole('heading',{name:label+' / RDY'}).waitFor();
 }
 const panel=page.locator('#qq-review + #qq-hours');
 await panel.locator('summary').click();
 const rows=panel.locator('.session');
 await rows.nth(3).waitFor();
 assert.equal(await rows.count(),4);
 assert.match(await rows.first().innerText(),/Default hours \(UTC\)/);
 for(let tier=1;tier<=3;tier++)assert.match(await rows.nth(tier).innerText(),new RegExp('Tier '+tier));
 const save=panel.getByRole('button',{name:'Save hours'});
 assert(await save.isDisabled());
 assert.equal(await rows.nth(1).locator('input:visible').count(),0);
 const row=rows.nth(3), select=row.getByRole('combobox');
 const policyFile=path.join(root,'config/chat-router/policy.local.json');
 const read=()=>JSON.parse(fs.readFileSync(policyFile,'utf8'));
 const persist=async()=>{
  await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/qq-group-hours'&&r.request().method()==='PUT'&&r.ok()),save.click()]);
  await panel.getByText('Saved.',{exact:true}).waitFor();
  assert(await save.isDisabled());
 };
 await select.selectOption('always');
 assert(await row.getByText('Answers at any time').isVisible());
 assert.equal(await save.evaluate(b=>getComputedStyle(b).backgroundColor),'rgb(255, 213, 0)');
 await persist();
 assert.equal(read().group_hours['20003'],'always');
 await select.selectOption('custom');
 await save.click();
 assert.match(await row.getByRole('alert').innerText(),/both/);
 const times=row.locator('input');
 await times.nth(0).fill('19:00');await times.nth(1).fill('19:00');await save.click();
 assert.match(await row.getByRole('alert').innerText(),/must differ/);
 assert.equal(read().revision,1);
 await times.nth(1).fill('01:00');await rows.first().locator('input').first().fill('11:00');
 await persist();
 assert.deepEqual(read().group_hours['20003'],{timezone:'UTC',start:'19:00',end:'01:00'});
 assert.equal(read().automatic_hours.start,'11:00');assert.equal(read().revision,2);
 await page.reload();await panel.locator('summary').click();await times.nth(1).waitFor();
 assert.equal(await times.nth(1).inputValue(),'01:00');
 await select.selectOption('default');await persist();
 assert.deepEqual(read().group_hours,{});assert.equal(read().revision,3);
 assert(await row.getByText('11:00 to 23:00').isVisible());
 for(const [requestOrigin,revision,groups,status] of [
  ['http://localhost',3,{},403],[origin,1,{},409],[origin,3,{'20001':'always','20002':'08:00-08:00'},400]
 ]){
  const res=await fetch(origin+'/api/qq-group-hours',{method:'PUT',headers:{Origin:requestOrigin,'Content-Type':'application/json'},
   body:JSON.stringify({revision,shared:'10:00-23:00',groups})});
  assert.equal(res.status,status);assert.equal(read().revision,3);
 }
 assert.deepEqual(errors,[]);
 console.log('PASS isolated Connections browser, all choices, shared hours, atomic refusal, stale edits and origin checks.');
} finally {
 await browser?.close();
 for(const instance of [server,offline])if(instance?.listening)await new Promise(resolve=>instance.close(resolve));
 fs.rmSync(root,{recursive:true,force:true});
}
