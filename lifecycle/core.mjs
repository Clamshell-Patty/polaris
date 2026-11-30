import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';

export const defaults = Object.freeze({ version: 1, backend: 'Strata', browser: true, pet: false, blender: false, phone: false, snowluma: false, qqRouter: false });
export function preferences(value) {
  if (!value || value.version !== 1 || !['Strata', 'LmStudio'].includes(value.backend) ||
      ['browser', 'pet', 'blender'].some(key => typeof value[key] !== 'boolean') ||
      ['phone','snowluma','qqRouter'].some(key => value[key] !== undefined && typeof value[key] !== 'boolean')) throw Error('Saved choices are invalid or from a newer version. Recover them in Settings.');
  return Object.fromEntries(Object.keys(defaults).map(key => [key, value[key] ?? defaults[key]]));
}
export function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { flag: 'wx' });
  try {
    for (let attempt = 0; ; attempt++) {
      try { fs.renameSync(temp, file); break; }
      catch (error) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt === 5) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      }
    }
  } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}
export function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
export function digest(file) { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
export function launchUrl(line,origin='http://127.0.0.1:3080') {
  const match = line.match(/^dsh web: (https?:\/\/\S+)/);
  if (!match) return null;
  let url,expected;try{url=new URL(match[1]);expected=new URL(origin).origin;}catch{return null;}
  if (url.origin !== expected || url.username || url.password) return null;
  return url.href;
}
export function onDemandSettings(model, context, output) {
  if (!Number.isSafeInteger(context) || context < 4096 || context > 1048576) throw Error('Review the selected model context in LM Studio or specify -ContextWindow.');
  const allowance = output ?? Math.min(65535, Math.floor(context / 2));
  if (!Number.isSafeInteger(allowance) || allowance < 1 || allowance >= context) throw Error('The output allowance must fit in the selected model context.');
  return { model, context, output: allowance };
}
// Pure plan: no process or endpoint operation can occur during these checks.
export function plan(value, state, polaris = false) {
  const p = preferences(value);
  if (state.dsh && !state.ownedDsh && !polaris) throw Error('DSH was started elsewhere. Keep using it, or close its launcher before applying this setup. It will not be restarted here.');
  if (state.ownedDsh && (state.applied.backend !== p.backend || state.applied.blender !== p.blender || !!state.applied.phone !== p.phone)) throw Error('Backend, Blender or phone mode changed. Stop DSH, then press Start to apply. Existing chats retain their selected model.');
  if (p.backend === 'Strata' && state.lmLoaded > 0) throw Error('LM Studio has a loaded model. Unload it in LM Studio before starting Strata.');
  if (p.backend === 'LmStudio' && state.strata) throw Error('Strata is still loaded. Stop it before using LM Studio model requests.');
  const steps = [];
  if (p.backend === 'Strata' && !state.strata) steps.push('startStrata');
  if (!state.ownedDsh && !(polaris && state.dsh)) {
    if (p.backend === 'LmStudio' && !polaris) steps.push('openLmStudio', 'ensureLmServer');
    steps.push('startDsh');
  }
  if (p.phone && !(polaris && state.phone)) steps.push('startPhone');
  steps.push(p.pet ? 'showPet' : 'stopPet');
  if (p.browser) steps.push('openDsh');
  if (p.phone) steps.push('pairPhone');
  return steps;
}

export async function runSteps(steps,execute,{optional=false,check=()=>{}}={}){
 const failures={};
 for(const step of steps){check();try{await execute(step);}catch(error){check();if(!optional||!['startPhone','pairPhone','showPet','stopPet','openDsh'].includes(step))throw error;failures[step]='Optional operation failed; use its existing controls to inspect/retry.';}}
 return failures;
}
