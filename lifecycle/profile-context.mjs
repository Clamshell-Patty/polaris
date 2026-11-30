import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// DSH keeps each installation's profiles under a folder named after the installation folder.
async function installName(env) {
  try {
    const root = env.POLARIS_ROOT || (await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '../Polaris-DSH/versions.mjs')))).DEFAULT_POLARIS_ROOT;
    const { services } = await import(pathToFileURL(path.join(root, 'control/services.mjs')));
    const cwd = services(root).get('host-dsh').launch.cwd;
    return typeof cwd === 'string' && path.isAbsolute(cwd) ? path.basename(cwd) : null;
  } catch { return null; }
}
const configuredName = await installName(process.env);

export function profileContext(env = process.env, io = fs, name = configuredName) {
  if (!name) return { ready: false, redirected: false, message: 'The DSH folder is not configured. Set the host-dsh launch folder (launchDshCwd).' };
  const expected = env.USERPROFILE && path.join(env.USERPROFILE, 'AppData/Local/DeepSeekHarness', name, 'profiles/web/package.json');
  const requested = env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'DeepSeekHarness', name, 'profiles/web/package.json');
  if (!expected || !requested) return { ready: false, redirected: false, message: 'The Windows user profile is unavailable.' };
  try {
    const physical = io.realpathSync.native(requested);
    const ready = physical.toLowerCase() === expected.toLowerCase();
    return { ready, redirected: !ready, requested, physical, message: ready ? 'Normal Windows profile verified.' : 'This launcher inherited a redirected Windows profile. Reopen it through the desktop entry.' };
  } catch { return { ready: false, redirected: false, requested, message: 'The installed DSH profile could not be read. No application was started.' }; }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(JSON.stringify(profileContext()));
