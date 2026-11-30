// Compare artifacts only. This command never deploys, starts speech, or writes a bundle.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
const option=name=>{const i=process.argv.indexOf('--'+name);return i<0?undefined:process.argv[i+1];};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const project=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
try {
 const modulePath=option('esbuild');if(!modulePath)throw Error('Supply --esbuild with the existing esbuild/lib/main.js path.');
 const esbuild=await import(pathToFileURL(path.resolve(modulePath)).href);
 if(typeof esbuild.build!=='function')throw Error('The selected esbuild module must expose build().');
 const root=path.join(project,'Polaris-DSH');
 const {browserParts}=await import(pathToFileURL(path.join(root,'SITREP/build.mjs')).href),parts=browserParts(path.join(root,'SITREP'));
 const browser=Buffer.from(parts.map(f=>fs.readFileSync(path.join(root,'SITREP',f),'utf8')).join('\n'));
 if(!browser.equals(fs.readFileSync(path.join(root,'client.js'))))throw Error('Shared browser artifact differs. Do not overwrite CMPS/PPIS UI; review a coordinated build.');
 const source=path.join(project,'connectors/speech');
 if(!fs.existsSync(source)){console.log(JSON.stringify({module:'SITREP',browserReproduced:true,voiceReproduced:null,esbuild:esbuild.version,speechExecuted:false,note:'Speech connector not present.'}));process.exit(0);}
 const built=await esbuild.build({absWorkingDir:source,entryPoints:['integrations/native-tts/host.mjs'],outfile:path.join(source,'cache/native-tts-package/index.mjs'),
  bundle:true,platform:'node',format:'esm',target:'node22',packages:'external',write:false,metafile:true});
 const voice=Buffer.from(built.outputFiles[0].contents);
 if(!voice.equals(fs.readFileSync(path.join(root,'SITREP/voice/index.mjs'))))throw Error('Speech bundle differs from the qualified artifact; no file was overwritten.');
 const receipt={module:'SITREP',checkedAt:new Date().toISOString(),esbuild:esbuild.version,browserSha256:hash(browser),voiceSha256:hash(voice),
  sourceInputs:Object.keys(built.metafile.inputs).sort(),sourceHashes:Object.fromEntries(Object.keys(built.metafile.inputs).sort().map(f=>[f,hash(fs.readFileSync(path.join(source,f)))])),
  browserReproduced:true,voiceReproduced:true,artifactsWritten:false,speechExecuted:false};
 const out=option('out');if(out){fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(receipt,null,2));}
 console.log(JSON.stringify({module:'SITREP',browserReproduced:true,voiceReproduced:true,esbuild:esbuild.version,speechExecuted:false,receipt:out??null}));
} catch(error) {console.error(error.message);process.exitCode=1;}
