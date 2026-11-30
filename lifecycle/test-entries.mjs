import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import os from 'node:os';import {fileURLToPath,pathToFileURL} from 'node:url';
import {launchTarget,installedFile} from './entries.mjs';
const root=path.dirname(fileURLToPath(import.meta.url)),fixture=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-entry-'));
const layer=path.join(fixture,'launch layer 测试'),app=path.join(fixture,'Strata old 模型'),other=path.join(fixture,'outside');
for(const p of [path.join(layer,'scripts/launchpad'),path.join(layer,'config'),path.join(layer,'.dsh-local/launchpad'),app,other])fs.mkdirSync(p,{recursive:true});
fs.copyFileSync(path.join(root,'Component-Console.ps1'),path.join(layer,'scripts/launchpad/Component-Console.ps1'));
fs.writeFileSync(path.join(layer,'scripts/launchpad/entries.mjs'),`import fs from 'node:fs';import {launchTarget} from ${JSON.stringify(pathToFileURL(path.join(root,'entries.mjs')).href)};const root=${JSON.stringify(layer)};const catalog=JSON.parse(fs.readFileSync(root+'/config/launchpad.components.json','utf8'));console.log(JSON.stringify(process.argv[2]==='--roots'?{hostRoot:root}:process.argv[2]==='--catalog'?catalog:launchTarget(catalog,process.argv[3],root)));`);
const entry=path.join(app,'start-server.cmd'),catalog={version:2,validationMode:'fixed-paths',strata:{cwd:app,entry:'start-server.cmd',required:[],files:[{path:path.join(app,'removed-internal.py'),sha256:'obsolete'}]}};
const save=()=>fs.writeFileSync(path.join(layer,'config/launchpad.components.json'),JSON.stringify(catalog));
function script(marker,code=0){fs.writeFileSync(entry,'@echo off\r\necho '+marker+'\r\nexit /b '+code+'\r\n');}
const quote=s=>"'"+s.replaceAll("'","''")+"'";
function launch(){return spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-Command','& '+quote(path.join(layer,'scripts/launchpad/Component-Console.ps1'))+' -Component Strata'],{cwd:other,windowsHide:false,encoding:'utf8',timeout:20000});}
script('FIXED_ENTRY_V1');save();
assert.equal(launchTarget(catalog,'Strata',layer).entry,entry);
let r=launch();assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/FIXED_ENTRY_V1/);
script('FIXED_ENTRY_V2');r=launch();assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/FIXED_ENTRY_V2/);
assert.throws(()=>launchTarget({...catalog,strata:{...catalog.strata,entry:'../outside/start-server.cmd'}},'Strata',layer),/outside/);
assert.throws(()=>installedFile(app,[fixture]),/not a file/);
fs.writeFileSync(path.join(other,'outside.cmd'),'@echo off\r\nexit /b 0\r\n');
fs.symlinkSync(other,path.join(app,'linked'),'junction');
assert.throws(()=>launchTarget({...catalog,strata:{...catalog.strata,entry:'linked/outside.cmd'}},'Strata',layer),/resolves outside/);
script('FIXTURE_NONZERO',7);r=launch();assert.equal(r.status,1);assert.match(r.stderr,/exited with code 7/);
catalog.strata.entry='missing.cmd';save();r=launch();assert.equal(r.status,1);assert.match(r.stderr,/missing/);
assert(!fs.existsSync(path.join(app,'missing.cmd')));
console.log('Fixed-path launch fixtures passed: actual console dispatch, updated entry used without hash refresh, spaces/CJK paths, foreign working directory, missing/directory/outside/junction rejection, nonzero exit propagation. No real application or model started.');



// QQ code, runtime and state are independent; strict code-folder admission stays.
const routerCode=path.join(layer,'router'),routerData=path.join(other,'router data');
fs.mkdirSync(routerCode);fs.mkdirSync(path.join(routerData,'.chat-router'),{recursive:true});
fs.mkdirSync(path.join(routerData,'config/chat-router'),{recursive:true});
const worker=path.join(routerCode,'chat_router.py'),start=path.join(routerCode,'Start-ChatRouter.ps1'),python=path.join(other,'python.exe');
for(const file of [worker,start,python])fs.writeFileSync(file,'synthetic');
fs.writeFileSync(path.join(routerData,'config/chat-router/policy.local.json'),'{}');
catalog.chatRouter={cwd:layer,entry:'router/Start-ChatRouter.ps1',stopEntry:'router/Stop-ChatRouter.ps1',required:[worker,start],dataRoot:routerData,python};
assert.equal(launchTarget(catalog,'ChatRouter',layer).entry,start);
assert.throws(()=>launchTarget({...catalog,chatRouter:{...catalog.chatRouter,required:[worker,python]}},'ChatRouter',layer),/outside/);
save();
const resolved=launchTarget(catalog,'ChatRouter',layer);
const ps=`$ErrorActionPreference='Stop'
. ${quote(path.join(root,'ChatRouter-Controls.ps1'))}
$launch=ConvertFrom-Json ${quote(JSON.stringify(catalog.chatRouter))}
$script:entryJson=${quote(JSON.stringify(resolved))}
$script:catalogJson=${quote(JSON.stringify(catalog))}
$script:process=[pscustomobject]@{ExecutablePath=$launch.python;CommandLine=('"'+$launch.required[0]+'"');CreationDate=[DateTime]::UtcNow.AddSeconds(-2)}
function Get-CimInstance { $script:process }
function node.exe { $global:LASTEXITCODE=0; if($args[1] -eq '--resolve'){$script:entryJson}elseif($args[1] -eq '--catalog'){$script:catalogJson}else{throw 'Unexpected fixture node call'} }
function Start-Process { param($FilePath,$ArgumentList,$WorkingDirectory,$WindowStyle,[switch]$PassThru,$RedirectStandardOutput,$RedirectStandardError)
 if($WorkingDirectory -ne $launch.cwd -or $WindowStyle -ne 'Hidden' -or $RedirectStandardOutput -ne (Join-Path $launch.dataRoot '.chat-router/launchpad.stdout.log') -or $RedirectStandardError -ne (Join-Path $launch.dataRoot '.chat-router/launchpad.stderr.log')){throw 'QQ launch/log paths changed'}
 [pscustomobject]@{Handle=[IntPtr]::Zero}
}
$status=Join-Path $launch.dataRoot '.chat-router/status.json'
function Save-Fixture($age=0) { @{pid=4242;at=([DateTimeOffset]::UtcNow.ToUnixTimeSeconds()-$age);state='ready'} | ConvertTo-Json | Set-Content -LiteralPath $status -Encoding UTF8 }
Save-Fixture
$view=Get-ChatRouterView $launch
if(-not $view.Running -or $view.Text -ne 'Connected to QQ'){throw 'Split-path status failed'}
$script:process.CommandLine='"wrong-worker.py"'
if((Get-ChatRouterView $launch).Running){throw 'Wrong worker admitted'}
$script:process.CommandLine=('"'+$launch.required[0]+'"')
$script:process.ExecutablePath='wrong-python.exe'
if((Get-ChatRouterView $launch).Running){throw 'Wrong Python admitted'}
$script:process.ExecutablePath=$launch.python
$script:process.CreationDate=[DateTime]::UtcNow.AddSeconds(5)
if((Get-ChatRouterView $launch).Running){throw 'Reused PID admitted'}
$script:process.CreationDate=[DateTime]::UtcNow.AddSeconds(-40)
Save-Fixture 30
$view=Get-ChatRouterView $launch
if(-not $view.Running -or $view.Text -ne 'Process running; status is stale'){throw 'Stale status accepted as ready'}
$script:process=$null
if((Get-ChatRouterView $launch).Running){throw 'Absent process admitted'}
$null=Start-ChatRouterControl 'synthetic-resolver' Start
Remove-Item -LiteralPath $status
Remove-Item -LiteralPath (Split-Path -Parent $status)
$blocked=$false
try{$null=Start-ChatRouterControl 'synthetic-resolver' Start}catch{$blocked=$_.Exception.Message -like '*no empty fallback*'}
if(-not $blocked){throw 'Missing external log folder admitted'}
if(Test-Path -LiteralPath (Join-Path $launch.cwd '.chat-router')){throw 'Code-folder state created'}
'Split QQ paths, identity/freshness, external logs and missing-state rejection passed.'`;
let qr=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-Command',ps],{cwd:other,windowsHide:true,encoding:'utf8',timeout:15000});
assert.equal(qr.status,0,qr.stdout+qr.stderr);console.log(qr.stdout.trim());
// Runtime remains mandatory before any policy mutation or application launch.
fs.mkdirSync(path.join(routerData,'.chat-router'));
fs.writeFileSync(path.join(layer,'config/services.json'),JSON.stringify({version:1,services:[]}));
const readerDir=path.join(layer,'lifecycle');fs.mkdirSync(readerDir,{recursive:true});
fs.copyFileSync(path.join(layer,'scripts/launchpad/entries.mjs'),path.join(readerDir,'entries.mjs'));
catalog.chatRouter.python=path.join(other,'missing-python.exe');save();
qr=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.resolve(root,'../connectors/qq/Start-ChatRouter.ps1')],{cwd:other,env:{...process.env,POLARIS_ROOT:layer},windowsHide:true,encoding:'utf8',timeout:15000});
assert.equal(qr.status,1);assert.match(qr.stderr,/Configured QQ Python unavailable/);
assert.equal(fs.readFileSync(path.join(routerData,'config/chat-router/policy.local.json'),'utf8'),'{}');
console.log('Missing external Python rejects before policy change or application launch.');

assert.equal(path.dirname(fixture),path.resolve(os.tmpdir()));assert(path.basename(fixture).startsWith("polaris-entry-"));fs.rmSync(fixture,{recursive:true,force:true});
