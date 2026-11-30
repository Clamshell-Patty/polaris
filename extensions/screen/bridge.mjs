import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const executable = path.join(root, '.dsh-local/screen/build/dsh-screen.exe');
const receiptPath = path.join(root, '.dsh-local/screen/build/build-receipt.json');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const fail = code => { throw new Error(code); };
export function validateTarget(target) {
  if (!target || typeof target !== 'object' || Array.isArray(target)) fail('INVALID_TARGET');
  if (Object.keys(target).some(k => !['kind', 'id'].includes(k))) fail('INVALID_TARGET');
  if (!['window', 'display', 'all_displays'].includes(target.kind)) fail('INVALID_TARGET');
  if (target.kind === 'all_displays') { if ('id' in target) fail('INVALID_TARGET'); }
  else if (typeof target.id !== 'string' || !/^(window|display)_\{[0-9a-f-]{36}\}$/i.test(target.id) || !target.id.startsWith(target.kind + '_')) fail('INVALID_TARGET');
  return target;
}
export function verifyBuild() {
  try {
    const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8').replace(/^\uFEFF/, ''));
    const source = path.join(root, 'extensions/screen/native/ScreenCapture.cpp');
    if (sha(fs.readFileSync(executable)) === receipt.executableSha256?.toLowerCase() &&
        sha(fs.readFileSync(source)) === receipt.sourceSha256?.toLowerCase()) return;
  } catch (error) {
    if (error.code === 'ENOENT') fail('SCREEN_HELPER_NOT_BUILT: run scripts/Build-DshScreen.ps1');
  }
  fail('SCREEN_HELPER_BUILD_MISMATCH: run scripts/Build-DshScreen.ps1');
}

// One private helper per requesting session. No service discovery, shell, or sockets.
export class ScreenHelper {
  constructor({ spawnHelper = () => { verifyBuild(); return spawn(executable, [], { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR } }); }, idleMs = 10 * 60_000 } = {}) {
    this.spawnHelper = spawnHelper; this.idleMs = idleMs; this.child = null; this.pending = null; this.buffer = ''; this.idle = null;
  }
  start() {
    if (this.child) return;
    const child = this.spawnHelper(); this.child = child; this.buffer = '';
    this.closed = new Promise(resolve => child.once('close', resolve));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (this.child !== child) return;
      this.buffer += chunk;
      if (this.buffer.length > 230 * 1024 * 1024) { this.abort('SCREEN_RESPONSE_TOO_LARGE'); return; }
      let pos;
      while ((pos = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, pos); this.buffer = this.buffer.slice(pos + 1);
        const pending = this.pending;
        if (!pending) { this.abort('SCREEN_PROTOCOL_ERROR'); return; }
        try {
          const result = JSON.parse(line);
          if (result.requestId !== pending.id) fail('SCREEN_PROTOCOL_ERROR');
          delete result.requestId; pending.resolve(result);
        } catch { this.abort('SCREEN_PROTOCOL_ERROR'); }
      }
    });
    // Never forward native diagnostics or ambient window contents into logs.
    child.stderr.resume();
    child.stdin.on('error', () => this.abort('SCREEN_HELPER_PIPE_ERROR'));
    child.once('error', () => this.abort('SCREEN_HELPER_UNAVAILABLE'));
    child.once('close', () => { if (this.child === child) { this.child = null; this.buffer = ''; this.pending?.reject(new Error('SCREEN_HELPER_EXITED')); } });
  }
  abort(code) { this.pending?.reject(new Error(code)); this.child?.kill(); }
  async stop() {
    clearTimeout(this.idle); this.abort('SCREEN_CANCELLED');
    if (this.child) await this.closed;
  }
  async call(op, target, signal, settingsPath) {
    signal?.throwIfAborted(); if (this.pending) fail('SCREEN_BUSY');
    if (op === 'capture_listed_window' && target?.kind !== 'window') fail('INVALID_TARGET');
    if(op==='overview'&&target?.kind!=='all_displays')fail('INVALID_TARGET');
    if (op === 'overview' || op === 'capture' || op === 'capture_listed_window') validateTarget(target); else if (op !== 'list' || target !== undefined) fail('INVALID_OPERATION');
    clearTimeout(this.idle); this.start();
    const id = randomUUID(); let timer;
    const abort = () => this.abort('SCREEN_CANCELLED');
    try {
      const result = await new Promise((resolve, reject) => {
        this.pending = { id, resolve, reject };
        signal?.addEventListener('abort', abort, { once: true });
        timer = setTimeout(() => this.abort('SCREEN_TIMEOUT'), 90_000);
        if (signal?.aborted) { abort(); return; }
        this.child.stdin.write(JSON.stringify({ requestId: id, op, ...(target ? { target } : {}) }) + '\n');
      });
      if (op === 'capture_listed_window' && result.status === 'error') {
        const code = result.errors?.[0]?.code;
        if (code === 'WINDOW_TITLE_CHANGED') {
          // Host-supplied private settings, never tool arguments. Check the whole title before shortening it.
          const title = result.errors[0].observedTitle;
          const reply = { status: 'wrong_page', text: 'The window title changed.' };
          try {
            const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8').replace(/^\uFEFF/, ''));
            const clean = s => s.normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
            const label = clean(title);
            if (settings.enabled === true && label) {
              reply.observedTitle = [...label].slice(0, 160).join('');
            }
          } catch { /* Missing or invalid settings: report the switch without its title. */ }
          return reply;
        }
        if (code === 'WINDOW_TITLE_UNAVAILABLE') return { status: 'unverified_page', text: 'I could not verify the window title, so I did not describe the page.' };
      }
      return result;
    } catch (error) {
      this.child?.kill(); if (this.child) await this.closed;
      throw error;
    } finally {
      clearTimeout(timer); signal?.removeEventListener('abort', abort); this.pending = null;
      this.idle = setTimeout(() => { void this.stop(); }, this.idleMs); this.idle.unref();
    }
  }
}

export function decodeImages(result) {
  if (!result || !Array.isArray(result.images) || !Array.isArray(result.errors) || result.images.length > 8 || result.errors.length > 8) fail('SCREEN_PROTOCOL_ERROR');
  let total = 0;
  return result.images.map(image => {
    if (image.mediaType !== 'image/png' || typeof image.data !== 'string' || image.data.length > 28 * 1024 * 1024) fail('SCREEN_INVALID_IMAGE');
    const data = Buffer.from(image.data, 'base64'); total += data.length;
    if (total > 160 * 1024 * 1024 || data.length > 20 * 1024 * 1024 || data.length < 24 || data.toString('base64') !== image.data
      || data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || data.readUInt32BE(16) !== image.width || data.readUInt32BE(20) !== image.height
      || !Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width < 1 || image.height < 1 || image.width > 8192 || image.height > 8192
      || image.width * image.height > 64_000_000 || typeof image.label !== 'string' || image.label.length > 1024 || !Number.isFinite(Date.parse(image.capturedAt))) fail('SCREEN_INVALID_IMAGE');
    return { data, mediaType: 'image/png', name: `screen-${randomUUID()}.png` };
  });
}
