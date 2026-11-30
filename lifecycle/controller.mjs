import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { atomicJson, readJson, preferences, plan, launchUrl, runSteps } from './core.mjs';
import {extraConnections} from '../control/services.mjs';
import { installedFile, launchTarget, registryCatalog, controllerRoots } from './entries.mjs';
import { profileContext } from './profile-context.mjs';
import {services,serviceStates,coreState} from '../control/services.mjs';
import {sitrep} from '../control/sitrep.mjs';
import {prerequisites,tailscale,stopDatabase} from '../control/prerequisites.mjs';
import {serviceActionsFor,stoppedAfterError} from '../control/dsh.mjs';


const roots = controllerRoots();
const {polarisRoot,hostRoot:root,codeRoot} = roots;
const serviceActions=serviceActionsFor(polarisRoot);
const {recoverUserState} = await import(pathToFileURL(roots.recoveryModule).href);
const {probeProcessOwner,currentProcessOwner,isSameOwner} = await import(pathToFileURL(path.join(path.dirname(roots.recoveryModule),'process-owner.mjs')).href);
const fixtureIndex = process.argv.indexOf('--test-state');
const stateDir = fixtureIndex < 0 ? roots.stateDir : path.resolve(process.argv[fixtureIndex + 1]);
if (fixtureIndex >= 0 && (![stateDir,polarisRoot].every(value=>value.startsWith(path.resolve(os.tmpdir())+path.sep)))) throw Error('Fixture registry and state must stay under the temporary directory.');
const requests = path.join(stateDir, 'requests');
const lock = path.join(stateDir, 'controller.lock');
const receipts=path.join(stateDir,'receipts');
let catalog = registryCatalog(polarisRoot);
const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const id = randomUUID();
const profile = fixtureIndex >= 0 ? {ready:true,message:'Synthetic original profile.'} : profileContext();
const processIdentity = currentProcessOwner();
fs.mkdirSync(requests, { recursive: true });
try { fs.mkdirSync(lock); }
catch (error) {
  if (error.code !== 'EEXIST') throw error;
  const ownerFile = path.join(lock, 'owner.json');
  let previous, previousBytes;
  try { previousBytes = fs.readFileSync(ownerFile); previous = JSON.parse(previousBytes.toString('utf8').replace(/^\uFEFF/,'')); } catch { process.exit(0); }
  try {
    const observed = probeProcessOwner(previous.pid);
    if (isSameOwner({...previous, approximateProcessStartedAt:fs.statSync(ownerFile).mtimeMs}, observed)
        && path.win32.basename(observed.imagePath).toLowerCase() === path.basename(process.execPath).toLowerCase()) process.exit(0);
  } catch (error) {
    if (error.code !== 'ESRCH') {
      if (!Number.isInteger(previous.pid) || previous.pid <= 0) process.exit(0);
      // Protected Windows services may deny a handle probe; CIM can still prove a different image name.
      const expected = path.basename(process.execPath).replaceAll("'", "''");
      const lookup = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop';$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${previous.pid}';if(-not $p){exit 3};if($p.Name -and $p.Name -ine '${expected}'){exit 4};exit 0`],
        {windowsHide:true, stdio:'ignore', timeout:10000, env:Object.fromEntries(Object.entries(process.env).filter(([key])=>key.toLowerCase()!=='psmodulepath'))});
      if (![3,4].includes(lookup.status)) process.exit(0);
    }
  }
  // Do not archive a lock replaced while the OS identity was being queried.
  try { if (!fs.readFileSync(ownerFile).equals(previousBytes)) process.exit(0); } catch { process.exit(0); }
  // Preserve stale evidence and never adopt its process IDs as stop authority.
  fs.renameSync(lock, `${lock}.stale-${randomUUID()}`);
  try { fs.mkdirSync(lock); } catch { process.exit(0); }
}
atomicJson(path.join(lock, 'owner.json'), { pid: process.pid, id, processIdentity });
fs.mkdirSync(receipts,{recursive:true});
const children = new Map();
let busy = false, cancelled = false, applied = null, url = null, processing = false;
let message = 'Choose your setup, then press Start workspace.', stage = 'Ready to start';
let lastRequest = null, lastError = false, lastCheckedAt = 0, dockerObservation=null;
let observed = { strata: false, lmServer: false, lmLoaded: 0, dsh: false, pet: false, blender: false };
let processes = { dsh: [], strata: [], pet: [], blender: [] }, processError = false;
let pairing, serviceObservations={}, speechObservation=null, coreRequested=false, pendingRoles={};
let optionalFailures={},connectionObservations={},selectedBackend='Strata';const requested={};
const alive = key => { const c = children.get(key); return c && c.exitCode === null && c.signalCode === null; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function componentPort(name){const url=new URL(catalog[name].url);if(!['127.0.0.1','localhost'].includes(url.hostname)||url.username||url.password||!url.port)throw Error('Invalid loopback endpoint for '+name+'.');return Number(url.port);}
function portOpen(port) {
  if(fixtureIndex>=0)return Promise.resolve(false);
  return new Promise(resolve => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let settled = false;
    const done = value => { if (!settled) { settled = true; socket.destroy(); resolve(value); } };
    socket.once('connect', () => done(true)); socket.once('error', () => done(false));
    socket.setTimeout(900, () => done(false));
  });
}
let phoneConfigurationError = null, recordedPolarisRoot = null;
async function phoneReachable() {
  try {
    const locator = path.join(stateDir, 'polaris-root.json');
    const polarisRoot = process.env.POLARIS_ROOT || readJson(locator).root;
    if (typeof polarisRoot !== 'string' || !path.isAbsolute(polarisRoot)) throw Error('PHONE_ROOT_REQUIRED');
    const {services} = await import(pathToFileURL(path.join(polarisRoot, 'control/services.mjs')).href);
    const phone = services(polarisRoot).get('phone-dsh'), endpoint = new URL(phone.url);
    if (!['http:', 'https:'].includes(endpoint.protocol) || !['127.0.0.1', 'localhost'].includes(endpoint.hostname) || !endpoint.port) throw Error('PHONE_ENDPOINT_INVALID');
    if (process.env.POLARIS_ROOT && recordedPolarisRoot !== polarisRoot) {
      atomicJson(locator, {version: 1, root: polarisRoot});
      recordedPolarisRoot = polarisRoot;
    }
    phoneConfigurationError = null;
    return await portOpen(Number(endpoint.port));
  } catch {
    phoneConfigurationError = 'Phone settings unavailable; configure the registry and Polaris root.';
    return false;
  }
}
function getJson(port, route) {
  if(fixtureIndex>=0)return Promise.resolve(null);
  return new Promise(resolve => {
    const headers = port === componentPort('lmStudio') ? { Authorization: `Bearer ${process.env.LM_STUDIO_API_KEY || 'lm-studio'}` } : {};
    const req = http.get({ host: '127.0.0.1', port, path: route, headers }, res => {
      let bytes = 0, text = '';
      res.on('data', chunk => { bytes += chunk.length; if (bytes > 4 * 1024 * 1024) { req.destroy(); resolve(null); } else text += chunk; });
      res.on('end', () => { try { resolve(res.statusCode === 200 ? JSON.parse(text) : null); } catch { resolve(null); } });
      res.on('error', () => resolve(null));
    });
    req.setTimeout(2000, () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}
async function observe({slow=false}={}) {
  if(fixtureIndex>=0){if(slow)lastCheckedAt=Date.now();return;}
  const [health, models, dsh, pet, blender, phone, inventory] = await Promise.all([
    getJson(componentPort('strata'), catalog.strata.controllerPath), getJson(componentPort('lmStudio'), catalog.lmStudio.controllerPath), portOpen(componentPort('dsh')), portOpen(componentPort('pet')), portOpen(componentPort('blender')), phoneReachable(),
    run(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(codeRoot, 'Component-Processes.ps1')], 15000, undefined, true).then(JSON.parse).catch(() => null),
  ]);
  processError = !inventory;
  processes = inventory ?? { dsh: [], strata: [], pet: [], blender: [] };
  observed = {
    strata: health?.service === 'strata' && health.loaded === true && health.model === catalog.strata.model,
    lmServer: Array.isArray(models?.models),
    lmLoaded: (models?.models ?? []).reduce((n, model) => n + (model.loaded_instances?.length ?? 0), 0),
    dsh, pet, blender, phone,
  };
  // Full observations run only at startup/request completion or explicit Check status, never on idle timers.
  if(slow){
  try{await run('docker.exe',['info','--format','{{.ServerVersion}}'],2000);dockerObservation={at:Date.now(),manual:true,healthy:true};}catch{dockerObservation={at:Date.now(),manual:true,healthy:false,detail:'Docker check failed at the last check.'};}
  try{speechObservation=await sitrep(inventory?.speechWorkers??null);for(const key of ['evidence','capabilityEvidence'])speechObservation[key]={...speechObservation[key],manual:true};}catch{speechObservation={evidence:{available:false}};}
  try{
    const metadata=JSON.parse(await run(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(polarisRoot,'control/Connections.ps1'),'-DshRoot',root,'-Action','Status'],15000,undefined,true));
    for(const [key,role]of [['router','qq-router'],['snowluma','qq-transport']]){const value=metadata[key];const evidence={at:Date.now(),available:!!value&&!/stale|unavailable|no previous/i.test(value.detail??'')&&(key==='router'||value.state!=='OFF'),present:value?.state!=='OFF',reachable:value?.state==='RDY',...(key==='router'&&value?.state==='RDY'?{healthy:true}:value?.state==='ERROR'?{healthy:false}:{}),detail:key==='router'?(value?.state==='OFF'?'QQ router is stopped.':'Existing QQ router connection check; use QQ controls for details.'):'Existing transport process/receipt; delivery is not proven.'};evidence.manual=true;if(key==='router')connectionObservations.router=evidence;else connectionObservations.snowluma=evidence;}
  }catch{connectionObservations.router={available:false};connectionObservations.snowluma={available:false};}
  }
  const extra={speech:speechObservation?.evidence??{available:false},'qq-router':connectionObservations.router??{available:false}};
  let backend=applied?.backend;try{backend??=readJson(path.join(stateDir,'preferences.json')).backend;}catch{}
  selectedBackend=backend??'Strata';
  serviceObservations=await services(polarisRoot).sample({backend,controller:{heartbeat:Date.now(),observed,processes,processError,requested},required:coreRequested,pending:pendingRoles,errors:optionalFailures,extra});
  for(const evidence of Object.values(serviceObservations))evidence.manual=true;
  if(slow)lastCheckedAt=Date.now();
}
function publish() {
  const currentObservations={...serviceObservations};for(const role of Object.keys(pendingRoles))currentObservations[role]={...currentObservations[role],at:Date.now(),pending:true};
  const currentStates=serviceStates(currentObservations);
  atomicJson(path.join(stateDir, 'status.json'), {
    manualStatus:true,checkedAt:lastCheckedAt,dockerObservation,phoneConfigurationError,serviceObservations:currentObservations,services:currentStates,core:coreState(currentStates,selectedBackend),connectionObservations,speechObservation,coreRequested,optionalFailures,requested,
    version: 1, features: 5, polarisApply: true, actions: ['startDsh','stopDsh','startStrata','stopStrata',...serviceActions], validationMode: 'fixed-paths', profile, controllerId: id, pid: process.pid, heartbeat: Date.now(), busy, stage, message, lastError, lastRequest,
    observed, processes, processError, applied, owned: { dsh: !!alive('dsh'), strata: !!alive('strata') }, canOpenDsh: !!url && !!alive('dsh'),
  });
}
function requireFiles(files) {
  const roots=[root,codeRoot,catalog.strata.cwd,catalog.pet.cwd,catalog.phone.cwd,path.dirname(catalog.lmStudio.exe),path.dirname(catalog.lmStudio.cli),path.dirname(catalog.blender.exe)];
  for (const file of files) installedFile(file,roots);
}
function verifyCommonEntries() {
  for (const file of ['Start-VisibleComponent.ps1','Component-Console.ps1','entries.mjs']) installedFile(path.join(codeRoot,file),[codeRoot]);
}
function checkProfile() {
  const current = fixtureIndex >= 0 ? profile : profileContext();
  if (!current.ready) throw Error(current.message);
}
function launch(key, executable, args, cwd, capture = false) {
  if(fixtureIndex>=0)throw Error('Fixture mode cannot launch an application.');
  if (alive(key)) return children.get(key);
  const child = spawn(executable, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NO_UPDATE_NOTIFIER: '1' } });
  let buffer = '';
  child.stdout.on('data', chunk => {
    if (!capture) return;
    buffer = (buffer + chunk.toString('utf8')).slice(-16384);
    const lines = buffer.split(/\r?\n/); buffer = lines.pop();
    for (const line of lines) { const candidate = launchUrl(line.replace(/\x1b\[[0-9;]*m/g, ''),catalog.dsh.url); if (candidate) url = candidate; }
  });
  // DSH output can contain signed URLs, user prompts and credentials. Never persist it.
  child.stderr.on('data', () => {});
  child.on('error', () => { message = `${key} could not start. Check its installed entry.`; lastError = true; });
  child.on('exit', () => { if (key === 'dsh') { url = null; applied = null; if (pairing && pairing.exitCode === null) pairing.kill(); } });
  children.set(key, child); return child;
}
async function launchVisible(key, value = {}) {
  verifyCommonEntries();
  launchTarget(catalog,key === 'dsh' ? 'Dsh' : 'Strata',root);
  let server, socket;
  const pipeName = `dsh-launchpad-${randomUUID()}`;
  if (key === 'dsh') {
    server = net.createServer(client => {
      if (socket) { client.destroy(); return; } socket = client; let pending = '';
      client.setEncoding('utf8'); client.on('error', () => {});
      client.on('data', chunk => {
        pending += chunk; if (pending.length > 8192) { client.destroy(); return; }
        const lines = pending.split(/\r?\n/); pending = lines.pop();
        for (const line of lines) { const candidate = launchUrl(line,catalog.dsh.url); if (candidate) url = candidate; }
      });
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(`\\\\.\\pipe\\${pipeName}`, resolve); });
  }
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(codeRoot, 'Start-VisibleComponent.ps1'), '-Component', key === 'dsh' ? 'Dsh' : 'Strata'];
  if (key === 'dsh') { args.push('-Provider', value.backend, '-PipeName', pipeName); if (value.phone) args.push('-Phone'); if (value.blender) args.push('-Blender'); }
  try {
    const child = launch(key, ps, args, root);
    const closePipe = () => { socket?.destroy(); server?.close(); };
    child.once('exit', closePipe); child.once('error', closePipe); return child;
  } catch (error) { socket?.destroy(); server?.close(); throw error; }
}
function run(executable, args, timeout = 20000, input, capture = false) {
  if(fixtureIndex>=0)throw Error('Fixture mode cannot execute a host helper.');
  // PPIS daemons can inherit a captured pipe; a temporary file preserves the JSON without waiting for them.
  if(capture==='file')return (async()=>{
    const directory=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-ppis-output-')),file=path.join(directory,'stdout.json');let descriptor;
    try{
      descriptor=fs.openSync(file,'wx');
      await run(executable,args,timeout,input,{descriptor});
      if(fs.statSync(file).size>1048576)throw Error('Control command output exceeded its size limit.');
      return fs.readFileSync(file,'utf8');
    }finally{
      try{if(descriptor!==undefined)fs.closeSync(descriptor);}
      finally{fs.rmSync(file,{force:true});fs.rmdirSync(directory);}
    }
  })();
  return new Promise((resolve, reject) => {
    // Windows PowerShell resolves its own modules when the controller inherits PowerShell 7 settings.
    const env = { ...process.env }; if (executable === ps) delete env.PSModulePath;
    const child = spawn(executable, args, { cwd: root, env, windowsHide: true, stdio: ['pipe', capture?.descriptor ?? (capture ? 'pipe' : 'ignore'), 'ignore'] });
    let output = '';
    if (capture === true) child.stdout.on('data', chunk => { output += chunk.toString('utf8'); if (output.length > 1048576) child.kill(); });
    const timer = setTimeout(() => { child.kill(); reject(Error('Control command timed out. Check the application before retrying.')); }, timeout);
    child.on('error', () => { clearTimeout(timer); reject(Error('Control command could not start.')); });
    child.on('close', code => { clearTimeout(timer); code === 0 ? resolve(output) : reject(Error('Control command failed. Check the application before retrying.')); });
    child.stdin.on('error', () => {}); child.stdin.end(input);
  });
}
function desktop(executable, args, cwd, extraEnv = {}, windowsHide = true) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, detached: true, windowsHide, stdio: 'ignore', env: { ...process.env, ...extraEnv } });
    child.once('error', () => reject(Error('The desktop application could not open. Check its installed entry.')));
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
async function waitFor(label, predicate, timeout, ownedKey) {
  stage = label; publish(); const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (cancelled) throw Error('Startup cancelled. Already started components are left running; use Stop started services if wanted.');
    if (ownedKey && !alive(ownedKey)) throw Error(`${ownedKey} exited before it became ready. Existing manual launchers remain available for diagnosis.`);
    if (await predicate()) return;
    await sleep(1000);
  }
  throw Error(`${label} timed out. Inspect the component before retrying; it was not restarted or killed.`);
}
async function petAction(show) {
  if (!show) return stopComponent('pet');
  if (!await portOpen(componentPort('dsh'))) throw Error('Start DSH and wait until it is ready before starting the pet.');
  // The pet is developed independently. Validate its installed entry, not a frozen source hash.
  requireFiles([catalog.pet.exe, path.join(catalog.pet.cwd, 'dist/renderer.js')]);
  await desktop(catalog.pet.exe, ['.', '--recover-window'], catalog.pet.cwd);
  await waitFor('Waiting for pet', () => portOpen(componentPort('pet')), 30000);
  stage = 'Running'; message = 'Pet opened after DSH. Restart pet can recover a stuck character.';
}
async function stopComponent(key) {
  await observe();
  const targets = processes[key] ?? [];
  const child = children.get(key);
  if (key === 'pet' && targets.length) {
    // Give Electron a chance to save preferences and release its single-instance lock.
    await desktop(catalog.pet.exe, ['.', '--quit'], catalog.pet.cwd);
    await sleep(1500);
  }
  if (alive(key)) {
    await run('taskkill.exe', ['/PID', String(child.pid), '/T', '/F']);
  } else if (targets.length) {
    await run(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(codeRoot, 'Component-Processes.ps1'), '-Action', 'Stop'], 20000, JSON.stringify({ component: key, processes: targets }));
  } else if (processError) throw Error('Process identity could not be read. No unverified process was stopped.');
  await waitFor(`Stopping ${key}`, async () => { await observe(); return !processError && !processes[key]?.length && !alive(key); }, 15000);
  if (key === 'dsh') { applied = null; url = null; if (pairing && pairing.exitCode === null) pairing.kill(); }
  stage = 'Stopped'; message = `${key} stopped. Other components were left running.`;
}
async function startStrata() {
  await observe();
  if (observed.strata) return;
  if (observed.lmLoaded > 0) throw Error('Unload the LM Studio model before starting Strata.');
  launchTarget(catalog,'Strata',root);
  if (!alive('strata') && (processes.strata.length || await portOpen(componentPort('strata')))) throw Error('Strata is running but not ready. Wait or stop that instance first.');
  if (!alive('strata')) await launchVisible('strata');
  message = 'Loading Strata. DSH and the other components can remain open.';
  await waitFor('Waiting for Strata', async () => { await observe(); return observed.strata; }, 600000, 'strata');
  stage = 'Running'; message = 'Strata is ready.';
}
async function phoneAction(start) {
  requireFiles([path.join(catalog.phone.cwd, `scripts/${start ? 'Start' : 'Stop'}-PhoneEntry.ps1`)]);
  if (start && (!alive('dsh') || !applied?.phone)) throw Error('Enable Private phone access, stop DSH if needed, then Start workspace to apply hostname trust.');
  await run(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(catalog.phone.cwd, `scripts/${start ? 'Start' : 'Stop'}-PhoneEntry.ps1`)], 60000);
  message = start ? 'Private phone entry enabled. Use Pair phone to scan the local QR code.' : 'Phone access stopped. DSH and Strata remain running.';
}
async function pairPhone() {
  requireFiles(['scripts/phone/Show-PhonePairing.ps1','scripts/phone/phone-pairing.mjs'].map(file=>path.join(root,file)));
  if (pairing && pairing.exitCode === null && pairing.signalCode === null) { message = 'The phone pairing window is already open.'; return; }
  const automatic = !!url && !!alive('dsh') && applied?.phone;
  if (alive('dsh') && !applied?.phone) throw Error('Restart DSH with Private phone access enabled before pairing.');
  const args = ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts/phone/Show-PhonePairing.ps1')];
  let payload;
  if (automatic) {
    const { makePairing } = await import(pathToFileURL(path.join(root, 'scripts/phone/phone-pairing.mjs')));
    payload = JSON.stringify(makePairing(url)); args.push('-FromStdin');
  }
  pairing = spawn(ps, args, { cwd: catalog.phone.cwd, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
  pairing.on('error', () => { message = 'Pairing window could not open.'; lastError = true; });
  pairing.stdin.on('error', () => {}); pairing.stdin.end(payload);
  message = automatic ? 'Scan the QR code in the pairing window.' : 'Paste the original DSH startup link in the local pairing window.';
}
async function openDsh() {
  if (!url || !alive('dsh')) throw Error('No launch link is held for this DSH. Use its original launcher link; existing browser tabs remain usable.');
  await run(ps, ['-NoProfile', '-Command', '$u=[Console]::In.ReadToEnd(); Start-Process -FilePath $u'], 15000, url);
}
async function startDshOnly(value) {
  await observe();
  if (observed.dsh) { message = 'DSH is already ready.'; return; }
  if (processError || processes.dsh.length || await portOpen(componentPort('dsh')) || await portOpen(18080)) throw Error('DSH or its relay is already starting or occupied. No duplicate was started.');
  const p = preferences(value);
  if (p.backend === 'Strata' && !observed.strata) throw Error('Start Strata first and wait until it is ready.');
  if (p.backend === 'LmStudio' && !observed.lmServer) throw Error('Start the selected LM Studio server first.');
  checkProfile(); verifyCommonEntries(); launchTarget(catalog,'Dsh',root); recoverUserState();
  stage = 'Starting DSH'; message = 'Opening the visible DSH console.'; publish();
  await launchVisible('dsh', p); applied = p;
  await waitFor('Waiting for DSH', async () => !!url && await portOpen(componentPort('dsh')), 90000, 'dsh');
  stage = 'Running'; message = 'DSH is ready. Other applications were left unchanged.';
}
async function restartDshOnly(value) {
  checkProfile();
  verifyCommonEntries(); launchTarget(catalog,'Dsh',root);
  if(!value&&!applied)throw Error('Active DSH launch choices are unavailable. Supply the recorded active choices; saved UI choices are not a running configuration.');
  const p = preferences(value ?? applied);
  await observe();
  // A maintenance restart must never start, stop, or reload an inference server.
  if (p.backend === 'Strata' && !observed.strata) throw Error('Strata is not ready. DSH was not stopped; start its existing provider separately.');
  if (p.backend === 'LmStudio' && !observed.lmServer) throw Error('LM Studio server is not ready. DSH was not stopped.');
  await stopComponent('dsh');
  recoverUserState();
  stage = 'Restarting DSH'; message = 'Maintenance restart: opening the normal visible DSH console.'; publish();
  await launchVisible('dsh', p); applied = p;
  await waitFor('Waiting for DSH', async () => !!url && await portOpen(componentPort('dsh')), 90000, 'dsh');
  stage = 'Running'; message = 'DSH restarted visibly. Maintenance functional checks remain separate.';
}
async function apply(value, polaris = false) {
  const p = preferences(value); await observe();
  const steps = plan(p, { ...observed, ownedDsh: !!alive('dsh'), applied }, polaris);
  const externalDsh = polaris && observed.dsh && !alive('dsh');
  if (polaris && p.backend === 'LmStudio' && !observed.lmServer) throw Error('LM Studio server is offline on port 1234. Enable it in LM Studio; Polaris will not start it.');
  verifyCommonEntries();
  if (!polaris && p.phone) requireFiles([path.join(catalog.phone.cwd,'scripts/Start-PhoneEntry.ps1'),path.join(root,'scripts/phone/Show-PhonePairing.ps1')]);
  // Complete core preflight before starting any heavy dependency.
  if (steps.includes('startDsh')) {
    checkProfile();
    launchTarget(catalog,'Dsh',root);
    if (await portOpen(componentPort('dsh')) || await portOpen(18080)) throw Error('DSH or its relay port is occupied. The existing process will not be changed.');
    recoverUserState();
  }
  if (p.backend === 'Strata') {
    // Reuse a ready server; a new launch checks installed paths, never historical hashes.
    if (!observed.strata) launchTarget(catalog,'Strata',root);
    if (!observed.strata && await portOpen(componentPort('strata'))) throw Error('Port 8080 is occupied by an unready or unknown service. Wait or inspect it; no duplicate will be started.');
  } else {
    if (alive('strata') || await portOpen(componentPort('strata'))) throw Error('Strata is running or starting. Stop it before using LM Studio model requests.');
    if (!polaris) {
    requireFiles([catalog.lmStudio.exe, catalog.lmStudio.cli]);
    const config = readJson(path.join(process.env.USERPROFILE, '.lmstudio/.internal/http-server-config.json'));
    if (config.networkInterface !== '127.0.0.1' || config.port !== 1234 || config.justInTimeModelLoading !== true) throw Error('LM Studio must retain loopback port 1234 and Just-in-Time loading. Review its server settings.');
    }
  }
  const failures=await runSteps(steps,async step=>{
    if (cancelled) throw Error('Cancelled; started components are left running.');
    if (step === 'startStrata') {
      await startStrata();
    } else if (step === 'openLmStudio') {
      await desktop(catalog.lmStudio.exe, [], path.dirname(catalog.lmStudio.exe));
      // The desktop app is handed to the owner; never close it in workspace cleanup.
    } else if (step === 'ensureLmServer') {
      stage = 'Enabling LM Studio server'; message = 'No model will be loaded. Choose models in DSH.'; publish();
      if (!observed.lmServer) await run(catalog.lmStudio.cli, ['server', 'start', '--port', String(componentPort('lmStudio'))], 60000);
      await waitFor('Waiting for LM Studio server', async () => { await observe(); return observed.lmServer; }, 60000);
    } else if (step === 'startDsh') {
      if (await portOpen(componentPort('dsh')) || await portOpen(18080)) throw Error('Another DSH/relay appeared during startup; nothing was overwritten.');
      recoverUserState();
      stage = 'Starting DSH'; message = p.backend === 'LmStudio' ? 'Opening DSH with the configured LM Studio model selected for on-demand loading.' : 'Connecting DSH to Strata.'; publish();
      await launchVisible('dsh', p); applied = p;
      await waitFor('Waiting for DSH', async () => !!url && await portOpen(componentPort('dsh')), 90000, 'dsh');
    } else if (step === 'showPet') await petAction(true);
    else if (step === 'stopPet') await petAction(false);
    else if (step === 'openDsh') {
      if (externalDsh) await run(ps, ['-NoProfile', '-Command', "Start-Process 'http://127.0.0.1:3080/'"], 15000);
      else await openDsh();
    }
    else if (step === 'startPhone') {
      requested['phone-dsh']=true;
      if (externalDsh) throw Error('Existing DSH was preserved, but phone trust is unknown. Restart DSH explicitly with phone enabled before enabling the helper.');
      await phoneAction(true);
    }
    else if (step === 'pairPhone') await pairPhone();
  },{optional:polaris,check:checkCancelled});
  optionalFailures={};for(const step of Object.keys(failures)){const role=step==='showPet'||step==='stopPet'?'pet':step==='openDsh'?'host-dsh':'phone-dsh';if(role!=='host-dsh')optionalFailures[role]=failures[step];}
  if (!externalDsh) applied = p; stage = 'Running';
  message = p.backend === 'LmStudio' ? 'LM Studio server ready. DSH uses the configured LM Studio model; it loads only when you send a request.' : 'Strata and DSH are ready.';
  if (externalDsh) message += ' Existing DSH reused unchanged; saved backend, phone and Blender choices have not been applied to it.';
  if (p.blender) message += ' Blender tools are enabled; connect the add-on in Blender.';
  if (p.pet && !p.browser) message += ' Pet can retain a pinned chat; automatic following needs a focused DSH tab.';
  if(!externalDsh)for(const role of ['phone-dsh','phone-strata','phone-login','phone-polaris'])requested[role]=p.phone;
  return {workspaceReady:true,optionalFailures:failures};
}
function checkCancelled(){if(cancelled)throw Error('Startup cancelled. Already started services remain running.');}
async function executeService(req){
 const report=value=>{checkCancelled();stage=value;publish();};
 const registry=services(polarisRoot);
 if(req.action.startsWith('ppis')){
  if(!['All','Memory','Assembly','Embeddings'].includes(req.component)&&!(req.component==='Inspector'&&req.action==='ppisStop'))throw Error('Unknown PPIS component.');
  const ids=req.component==='Inspector'?['ppis-memory']:req.component==='All'?['ppis-memory','ppis-assembly']:[{Memory:'ppis-memory',Assembly:'ppis-assembly',Embeddings:'embeddings'}[req.component]];
  const rows=ids.map(key=>registry.get(key)),launcher=rows[0].start;
  if(launcher.kind!=='ppis'||rows.some(row=>row.start.kind!=='ppis'||row.start.path!==launcher.path))throw Error('Invalid PPIS launch reference.');
  if(fixtureIndex>=0)throw Error('Fixture mode cannot execute a service executor.');
  checkCancelled();
  return JSON.parse(await run(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',launcher.path,'-Action',req.action.slice(4),'-Component',req.component],20000,undefined,'file'));
 }
 if(['StopRouter','StopSnowLuma','stopSpeech','stopDatabase'].includes(req.action)&&req.confirmInterrupt!==true)throw Error('Stopping requires confirmation.');
 if(fixtureIndex>=0)throw Error('Fixture mode cannot execute a service executor.');
 checkCancelled();
 if(req.action==='stopDatabase')return await stopDatabase(undefined,report);
 if(req.action==='stopSpeech'){
  await observe();
  if(processError)throw Error('Speech process inventory unavailable; no stop claimed.');
  if(!observed.dsh&&!processes.dsh.length&&processes.speechWorkers===0)return {stopped:true,alreadyStopped:true};
  const address=new URL(registry.get('control').url);
  if(address.protocol!=='http:'||!['127.0.0.1','localhost'].includes(address.hostname)||address.username||address.password||address.pathname!=='/'||address.search||address.hash)throw Error('Control needs its existing loopback URL.');
  const response=await fetch(new URL('/api/speech',address),{method:'POST',redirect:'error',headers:{Origin:address.origin,'Content-Type':'application/json'},body:JSON.stringify({action:'unload'}),signal:AbortSignal.timeout(20000)});
  if(!response.ok||(await response.json()).paused!==true)throw Error('Speech pause/unload did not complete; inspect existing speech controls.');
  await observe();
  if(processError||processes.speechWorkers!==0)throw Error('Speech worker absence could not be verified.');
  return {stopped:true,paused:true};
 }
 if(req.action==='ensurePrerequisites')return await prerequisites(true,undefined,undefined,report,checkCancelled,false);
 if(req.action==='ensureTailscale')return await tailscale(true,undefined,report);
 if(['StartRouter','StopRouter','StopSnowLuma','CheckSnowLuma'].includes(req.action)){
  // These command helpers return only ok; a daemon may inherit a captured output pipe.
  await run(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(polarisRoot,'control/Connections.ps1'),'-DshRoot',root,'-Action',req.action],120000);
  return {ok:true};
 }
 const extra=extraConnections(polarisRoot).find(row=>row.toolsAction===req.action);
 if(extra){
  const entry=launchTarget(registryCatalog(polarisRoot),extra.component,root);
  // A short attached helper (run clears PowerShell 7's module path) opens the tool with Start-Process in its own console, so menu tools can read input.
  const q=value=>"'"+String(value).replaceAll("'","''")+"'";
  const open='Start-Process -FilePath '+q(ps)+' -WorkingDirectory '+q(entry.cwd)+" -ArgumentList '-NoProfile','-STA','-ExecutionPolicy','RemoteSigned','-File',"+q('"'+entry.entry+'"');
  await run(ps,['-NoProfile','-NonInteractive','-Command',open],30000);
  return {ok:true};
 }
 if(req.action==='ensureControl'){
  const address=registry.get('control').url,endpoint=new URL(address);
  if(endpoint.protocol!=='http:'||!['127.0.0.1','localhost'].includes(endpoint.hostname)||!endpoint.port||endpoint.username||endpoint.password)throw Error('Control needs its existing loopback URL.');
  const ready=async()=>{try{const response=await fetch(address+'/api/lifecycle',{redirect:'error',signal:AbortSignal.timeout(2000)});return response.ok&&(await response.json()).service==='Polaris lifecycle';}catch{return false;}};
  if(await portOpen(Number(endpoint.port))){if(!await ready())throw Error('The configured Control endpoint is occupied by another service.');return {ready:true,reused:true};}
  const entry=installedFile(path.join(polarisRoot,'control/server.mjs'),[polarisRoot]);
  // The filesystem request is sufficient to start Control; its HTTP API is not a prerequisite.
  await desktop(process.execPath,[entry],polarisRoot,{POLARIS_ROOT:polarisRoot});
  for(let attempt=0;attempt<40;attempt++){checkCancelled();if(await ready())return {ready:true,reused:false};await sleep(250);}
  throw Error('Control did not become ready; inspect before retrying.');
 }
 throw Error('Unknown service operation.');
}
function receipt(req,status,result,error){
 atomicJson(path.join(receipts,req.id+'.json'),{version:1,id:req.id,controllerId:id,action:req.action,status,at:Date.now(),...(result===undefined?{}:{result}),...(error?{error}:{} )});
 if(['startPhone','stopPhone'].includes(req.action)){
  const action=req.action==='startPhone'?'Start':'Stop',phase=status==='running'?'requested':status==='completed'?'completed':'failed';
  try{
   const directory=path.join(catalog.phone.cwd,'temp');fs.mkdirSync(directory,{recursive:true});
   fs.appendFileSync(path.join(directory,'phone-connection.log'),`${new Date().toISOString()} ${action} phone connection ${phase}. Request ${req.id}${phase==='failed'?'; inspect the controller receipt for details':''}.\r\n`);
  }catch{console.error('Phone operation result could not be appended to the shared log; inspect its controller receipt.');}
 }
}
async function stopOwned() {
  // Explicit GUI confirmation covers interrupting work and force-closing these exact children.
  for (const key of ['dsh', 'strata']) {
    const child = children.get(key);
    if (!alive(key)) continue;
    await run('taskkill.exe', ['/PID', String(child.pid), '/T', '/F']);
    await waitFor(`Stopping ${key}`, async () => !alive(key), 10000);
  }
  applied = null; url = null; stage = 'Stopped';
  message = 'Services started here were stopped. Reused servers, LM Studio, Blender, pet and browser tabs were left alone.';
}
async function command(req) {
  if (req.version !== 1 || req.controllerId !== id || !/^[a-f0-9-]{36}$/.test(req.id)) return;
  if (!['apply', 'cancel', 'stop', 'open', 'showPet', 'stopPet', 'restartPet', 'startStrata', 'stopStrata', 'stopDsh', 'startDsh', 'restartDsh', 'stopBlender', 'startPhone', 'stopPhone', 'pairPhone', 'memories', 'openBlender', 'detach',...serviceActions].includes(req.action)) return;
  if(fs.existsSync(path.join(receipts,req.id+'.json')))return; // A consumed request is never replayed, including after restart.
  if (req.action === 'cancel') { cancelled = true;receipt(req,'completed',{cancelled:true});return; }
  if (busy) {receipt(req,'rejected',undefined,'Controller is busy; no action was executed.');return;}
  if (req.action === 'detach') {if([...children.keys()].some(alive)){receipt(req,'rejected',undefined,'Controller still owns running services.');return;}receipt(req,'completed',{detached:true});process.exit(0);return;}
  if(['apply','startDsh','restartDsh'].includes(req.action))coreRequested=true;
  if(['stop','stopDsh','stopDatabase'].includes(req.action))coreRequested=false;
  const role={startPhone:'phone-dsh',stopPhone:'phone-dsh',showPet:'pet',stopPet:'pet',openBlender:'blender',stopBlender:'blender',startDsh:'host-dsh',stopDsh:'host-dsh',startStrata:'model-strata',stopStrata:'model-strata',ensureControl:'control',StartRouter:'qq-router',StopRouter:'qq-router'}[req.action];
  if(role)requested[role]=!/^stop/i.test(req.action);
  const pending=req.action==='apply'?[req.preferences?.backend==='LmStudio'?'model-lmstudio':'model-strata','host-dsh']:['ppisStart','ppisRestart'].includes(req.action)?req.component==='All'?['ppis-memory','ppis-assembly']:[{Memory:'ppis-memory',Assembly:'ppis-assembly',Embeddings:'embeddings'}[req.component]]:req.action==='startPhone'?['phone-dsh','phone-strata','phone-login','phone-polaris']:role&&!/^[sS]top/.test(req.action)?[role]:[];
  pendingRoles=Object.fromEntries(pending.filter(Boolean).map(id=>[id,true]));
  receipt(req,'running');
  busy = true; cancelled = false; lastError = false; lastRequest = req.id; publish();
  let result;
  try {
    // Re-read selected installed paths. Historical hashes are optional audit metadata.
    catalog = registryCatalog(polarisRoot);
    if(req.action==='checkStatus'){stage='Checking status';message='Checking service status.';}
    else if(serviceActions.includes(req.action))result=await executeService(req);
    else if (req.action === 'apply') result=await apply(req.preferences, req.polaris === true);
    else if (req.action === 'stop') { if (req.confirmInterrupt !== true) throw Error('Stopping requires confirmation.'); await stopOwned(); }
    else if (req.action === 'open') await openDsh();
    else if (req.action === 'startDsh') await startDshOnly(req.preferences);
    else if (req.action === 'restartDsh') {
      if (req.confirmInterrupt !== true) throw Error('Restart requires an explicit request.');
      await restartDshOnly(req.preferences);
    }
    else if (req.action === 'showPet') await petAction(true);
    else if (req.action === 'restartPet') {
      if (req.confirmInterrupt !== true) throw Error('Restart requires an explicit request.');
      if (!await portOpen(componentPort('dsh'))) throw Error('Start DSH before restarting the pet.');
      await stopComponent('pet'); await petAction(true);
    }
    else if (req.action === 'startStrata') { verifyCommonEntries(); await startStrata(); }
    else if (['stopPet', 'stopStrata', 'stopDsh', 'stopBlender'].includes(req.action)) {
      if (req.confirmInterrupt !== true) throw Error('Stopping requires confirmation.');
      await stopComponent({ stopPet: 'pet', stopStrata: 'strata', stopDsh: 'dsh', stopBlender: 'blender' }[req.action]);
    }
    else if (req.action === 'startPhone' || req.action === 'stopPhone') {if(req.action==='stopPhone'&&req.confirmInterrupt!==true)throw Error('Stopping requires confirmation.');await phoneAction(req.action === 'startPhone');}
    else if (req.action === 'pairPhone') await pairPhone();
    else if (req.action === 'memories') await run(process.execPath, [path.join(root, 'scripts/Show-ModelMemory.mjs')]);
    else if (req.action === 'openBlender') {
      requireFiles([catalog.blender.exe]);
      await desktop(catalog.blender.exe, [], path.dirname(catalog.blender.exe), { DISABLE_TELEMETRY: 'true', BLENDER_HOST: new URL(catalog.blender.url).hostname, BLENDER_PORT: String(componentPort('blender')) });
      message = 'Blender opened. Enable its add-on and click Connect to MCP server.';
    }
  } catch (error) { stage = 'Needs attention'; message = String(error.message).slice(0, 700); lastError = true; }
  finally { if(role&&!lastError)delete optionalFailures[role];pendingRoles={};await observe({slow:true});if(req.action==='checkStatus'&&!lastError){stage='Status checked';message='Status check completed.';result={checkedAt:lastCheckedAt};}const verifiedStop=lastError&&stoppedAfterError(req.action,{processError,processes,observed,owned:{dsh:!!alive('dsh'),strata:!!alive('strata')}});receipt(req,lastError&&!verifiedStop?'failed':'completed',verifiedStop?{stopped:true}:result,lastError&&!verifiedStop?message:undefined);busy = false;publish(); }
}
process.on('exit', () => {
  try { if (readJson(path.join(lock, 'owner.json')).id === id) { fs.unlinkSync(path.join(lock, 'owner.json')); fs.rmdirSync(lock); } } catch {}
});
// No launch on controller startup, restored preferences, process recovery or sleep/resume.
if (!profile.ready) { stage = 'Profile needs attention'; message = profile.message; lastError = true; }
// Heartbeat/request polling stays cheap even while an observation helper is waiting.
setInterval(()=>{try{publish();}catch{/* A transient status-file lock must not stop supervised workloads. */}},1000);
await observe({slow:true}); publish();
setInterval(async () => {
  if (processing) return; processing = true;
  try {
    for (const name of fs.readdirSync(requests).filter(name => /^[a-f0-9-]{36}\.json$/.test(name)).slice(0, 32)) {
      const file = path.join(requests, name);
      try { if (fs.statSync(file).size > 8192) { fs.unlinkSync(file); continue; } const req = readJson(file); fs.unlinkSync(file); void command(req); } catch {}
    }
  } catch { /* A transient reader/file lock must not tear down supervised services. */ }
  finally { processing = false; }
}, 500);
