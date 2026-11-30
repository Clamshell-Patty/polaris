// The worker and the signed gate use the same interpretation of the physical patch.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import {DEFAULT_POLARIS_ROOT} from '../../Polaris-DSH/versions.mjs';
import {services} from '../../control/services.mjs';
export const DSH = services(DEFAULT_POLARIS_ROOT).get('host-dsh').launch?.cwd;
if(typeof DSH!=='string'||!path.isAbsolute(DSH))throw Error('Configure host-dsh.launch.cwd (launchDshCwd).');
const requireDsh = createRequire(path.join(DSH,'package.json'));
export const importDsh = name => import(pathToFileURL(requireDsh.resolve('@deepseek-ai/dsh-'+name)));
const YAML = requireDsh('yaml');
const adapter = new URL('./onebot.mjs', import.meta.url).href;
// An expression in a protected field cannot attest to a literal binding.
const tags = { logLevel: 'silent', customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: () => Symbol('expression') }] };

export function qqBoundaryProblem(source, policy) {
  let rows;
  try {
    const document = YAML.parseDocument(source, tags);
    if (document.errors.length) return 'profile';
    rows = document.toJS();
  } catch { return 'profile'; }
  if (!Array.isArray(rows)) return 'profile';
  const declarations = rows.flatMap(row => Array.isArray(row?.insert) ? row.insert : []);
  const adapters = declarations.filter(row => row?.id === 'dsh-onebot');
  const overrides = rows.filter(row => row?.id === 'dsh-onebot');
  if (adapters.length !== 1 || adapters[0].name !== adapter || overrides.length !== 1) return 'adapter';
  const row = overrides[0];
  if (row.name !== undefined && row.name !== adapter) return 'adapter';
  if ((row.disabled ?? adapters[0].disabled ?? false) !== false) return 'disabled';
  const config = row.config;
  if (!config || typeof config !== 'object') return 'config';
  const expected = {
    mode: 'forward', url: policy.onebot_url, accessToken: policy.onebot_token,
    botQQ: policy.bot_id, dmPolicy: 'allowlist', groupPolicy: 'disabled',
    allowAllUsers: false, requireMention: true,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (value === undefined || value === '' || config[key] !== value) return key;
  }
  for (const key of ['allowFrom', 'adminUsers']) {
    if (!policy.private_peer || !Array.isArray(config[key]) || config[key].length !== 1 ||
        config[key][0] !== policy.private_peer) return key;
  }
  return '';
}

// Reading bytes on each guard also catches same-size rewrites with a preserved timestamp.
// Reparse only when the file or its expected policy binding changes.
export function gateBoundaryCheck() {
  let previous, binding, problem;
  return policy => {
    let bytes;
    try { bytes = fs.readFileSync(policy.dsh_patch); } catch { return 'profile'; }
    const key = JSON.stringify([policy.bot_id, policy.private_peer, policy.onebot_url, policy.onebot_token]);
    if (previous?.equals(bytes) && binding === key) return problem;
    const next = qqBoundaryProblem(bytes.toString('utf8'), policy);
    if (next && (next !== problem || !previous)) console.warn('QQ routing blocked. Check OneBot setting ' + next + '.');
    else if (!next && previous && !previous.equals(bytes)) console.info('DSH profile changed. QQ routing settings verified.');
    previous = bytes; binding = key; problem = next;
    return next;
  };
}

// Worker IPC contains private settings on stdin only. Return only a field name.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { source, binding } = JSON.parse(fs.readFileSync(0, 'utf8'));
    process.stdout.write(qqBoundaryProblem(source, binding) || 'ok');
  } catch { process.exitCode = 1; }
}
