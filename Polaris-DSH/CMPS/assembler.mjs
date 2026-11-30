import { readFileSync } from 'node:fs';
export const VERSION = 'MK1ReV0B';
export const LIMITS = Object.freeze({runtime:800,mission:600,operations:1400,critical:1000,persona:24000,memory:0});
const read = name => readFileSync(new URL('./library/' + name, import.meta.url), 'utf8').trim();
export const ROLE_NAMES = Object.freeze(Object.keys(JSON.parse(read('roles.json'))));
function bounded(name, text) {
  if (typeof text !== 'string') throw new TypeError(name + ' must be text');
  if (/\{\{[^}]*\}\}/.test(text)) throw new Error(name + ': template placeholders are unsupported');
  if ([...text].length > LIMITS[name]) throw new Error(name + ': character limit exceeded');
  return text.trim();
}
// Pure composition relative to supplied host facts; no DSH hooks, database or model calls.
export function assemble({role='standard',runtime={},critical=''}={}) {
  const roles=JSON.parse(read('roles.json'));
  if (!Object.hasOwn(roles,role)) throw new Error('Unknown role: ' + role);
  const lines=[];
  for (const key of ['harness','model','provider','capabilities']) {
    if (runtime[key] === undefined) continue;
    if (typeof runtime[key] !== 'string' || /[\r\n]/.test(runtime[key])) throw new TypeError('Runtime facts must be single-line text');
    lines.push(key + ': ' + runtime[key]);
  }
  const selected=roles[role];
  const blocks={runtime:lines.join('\n'),mission:selected.mission,
    operations:read('operations.md')+'\n'+selected.instructions,
    critical,persona:read('Polaris.md'),memory:''};
  for (const name of Object.keys(blocks)) blocks[name]=bounded(name,blocks[name]);
  const counts=Object.fromEntries(Object.entries(blocks).map(([name,text])=>[name,[...text].length]));
  const text=Object.entries(blocks).filter(([,value])=>value).map(([name,value])=>'['+name+']\n'+value).join('\n\n');
  return {version:VERSION,role,blocks,counts,text};
}
