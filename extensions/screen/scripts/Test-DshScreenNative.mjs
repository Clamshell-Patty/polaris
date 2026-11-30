// Captures only a test-owned labeled window, never a user's display or application.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ScreenHelper, decodeImages } from '../extensions/screen/bridge.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', path.join(root, 'scripts/screen-fixture.ps1')], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
const lines = createInterface({ input: fixture.stdout }); const queue = []; const waiters = [];
lines.on('line', line => { const value = JSON.parse(line); const waiter = waiters.shift(); waiter ? waiter(value) : queue.push(value); });
fixture.stderr.on('data', () => {});
const send = async command => {
  fixture.stdin.write(command + '\n');
  let timer; try { return await Promise.race([queue.length ? Promise.resolve(queue.shift()) : new Promise(resolve => waiters.push(resolve)), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('FIXTURE_TIMEOUT')), 15_000); })]); } finally { clearTimeout(timer); }
};
const helper = new ScreenHelper(); const checks = [];
try {
  const opened = await send('create'); assert.equal(opened.ok, true);
  if(process.argv.includes('--local-description')){
    const {exercise}=await import('./Test-DshScreenDescription.mjs');
    await exercise(opened.title,process.env.SCREEN_TEST_MODEL,process.env.SCREEN_TEST_BASE_URL);
  }else{
  const listed = await helper.call('list'); const target = listed.windows.find(w => w.label === opened.title); assert.ok(target); assert.ok(listed.displays.length >= 1);
  checks.push('target listing with real topology');
  const args = { kind: 'window', id: target.id };
  if (process.argv.includes('--title-check')) {
    assert.equal((await helper.call('capture_listed_window', args)).status, 'ok', 'unchanged fixture');
    const settings = path.join(root, '.tmp', 'title-policy-' + process.pid + '.json');
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, JSON.stringify({ enabled: true }), { flag: 'wx' });
    try {
      assert.equal((await send('drawing')).ok, true);
      const changed = await helper.call('capture_listed_window', args, undefined, settings);
      assert.deepEqual(changed, { status: 'wrong_page', text: 'The window title changed.', observedTitle: 'Sketchbook - reference drawing' });
      assert.deepEqual(await helper.call('capture_listed_window', args), { status: 'wrong_page', text: 'The window title changed.' });
      assert.equal((await send('rename')).ok, true);
      assert.ok((await helper.call('capture_listed_window', args, undefined, settings)).observedTitle);
    } finally { fs.unlinkSync(settings); }
    assert.equal((await helper.call('capture', args)).status, 'ok', 'manual capture after rename');
    console.log('PASS: stable title allowed; allowed tab named; changed tabs named and missing settings withheld; no images on change; manual capture unaffected.');
  } else {
  const first = await helper.call('capture', args); assert.equal(first.status, 'ok', JSON.stringify(first.errors ?? first.code)); const png = decodeImages(first)[0].data;
  const dir = path.join(root, '.tmp/dsh-screen-tests'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'fixture.png'), png);
  assert.equal((await send('status')).foreground, opened.foreground); checks.push('fresh WGC fixture capture without focus change');
  const covered = await send('cover'); const second = await helper.call('capture', args); assert.equal(second.status, 'ok'); decodeImages(second);
  fs.writeFileSync(path.join(dir, 'covered-fixture.png'), decodeImages(second)[0].data);
  assert.equal((await send('status')).foreground, covered.foreground); checks.push('covered fixture capture without focus change');
  await send('minimize'); const minimized = await helper.call('capture', args); assert.equal(minimized.errors[0].code, 'WINDOW_MINIMIZED'); checks.push('minimized explicit failure');
  await send('close'); await send('create'); const stale = await helper.call('capture', args); assert.equal(stale.status, 'error'); assert.ok(stale.code === 'STALE_TARGET' || stale.errors?.[0]?.code === 'STALE_TARGET'); checks.push('closed target rejected after same-title reopen');
  const refreshed = await helper.call('list'); const next = refreshed.windows.find(w => w.label === opened.title); assert.ok(next);
  await helper.call('list'); const oldList = await helper.call('capture', { kind: 'window', id: next.id }); assert.equal(oldList.code, 'STALE_TARGET'); checks.push('refresh invalidates old IDs');
  const receipt = { checkedAtUtc: new Date().toISOString(), checks, displayCount: listed.displays.length, sourceWidth: first.images[0].width, sourceHeight: first.images[0].height, capturedUserApplications: false, localModelCalls: 0, multiDisplayCapture: 'NOT RUN', liveDshDelivery: 'NOT RUN' };
  fs.writeFileSync(path.join(dir, 'native-receipt.json'), JSON.stringify(receipt, null, 2) + '\n'); console.log(JSON.stringify(receipt, null, 2));
  }
  }
} finally { await helper.stop(); try { await send('exit'); } finally { fixture.kill(); lines.close(); } }
