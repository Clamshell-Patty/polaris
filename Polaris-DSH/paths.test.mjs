import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {services} from '../control/services.mjs';
import {projectTimeZone} from './settings.mjs';
import {DEFAULT_POLARIS_ROOT} from './versions.mjs';

const source=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
const dsh=process.env.POLARIS_TEST_DSH_ROOT||services(DEFAULT_POLARIS_ROOT).get('host-dsh').launch.cwd;
const host=createRequire(path.join(dsh,'package.json'));
const {evaluate}=await import(pathToFileURL(host.resolve('@deepseek-ai/cordis-plugin-loader')));
const yaml=host('yaml');
function expression(name,field){
 const rows=yaml.parse(fs.readFileSync(path.join(source,name),'utf8'),{
  customTags:[{tag:'tag:yaml.org,2002:js',resolve:value=>({expression:value})}]
 });
 return field(rows).expression;
}
const sqlite=expression('Polaris-DSH/cordis.patch.yml',rows=>rows.flatMap(row=>row.insert||[])
 .find(row=>row.id==='optional-session-search').config.find(row=>row.id==='optional-session-query-sqlite').config.path);
// Speech is optional; a copy without the speech connector skips its patch check.
const speech=fs.existsSync(path.join(source,'connectors/speech/integrations/native-tts/cordis.patch.yml'))?expression('connectors/speech/integrations/native-tts/cordis.patch.yml',rows=>rows[0].insert[0].config.projectRoot):null;
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'polaris folder test '));
const root=path.join(tmp,'project with spaces'),cwd=process.cwd(),prior=process.env.POLARIS_ROOT;
try{
 for(const rel of ['config','control','Polaris-DSH','.private/config'])fs.mkdirSync(path.join(root,rel),{recursive:true});
 for(const rel of ['control/services.mjs','VERSION.json','Polaris-DSH/versions.mjs'])fs.copyFileSync(path.join(source,rel),path.join(root,rel));
 const voice=path.join(tmp,'external speech');
 assert.equal(projectTimeZone(root),'UTC');
 fs.writeFileSync(path.join(root,'config/services.json'),JSON.stringify({version:1,services:[
  {id:'speech',group:'optional',owner:'external',url:null,start:{kind:'manual'},health:{kind:'process'},storage:{projectRoot:{local:'sitrepProjectRoot'}}}
 ]}));
 fs.writeFileSync(path.join(root,'.private/config/local.json'),JSON.stringify({values:{sitrepProjectRoot:voice,timeZone:'Europe/Paris'}}));
 assert.equal(projectTimeZone(root),'Europe/Paris');
 const installed=path.join(tmp,'installed adapter');fs.mkdirSync(installed);
 fs.copyFileSync(path.join(source,'Polaris-DSH/versions.mjs'),path.join(installed,'versions.mjs'));
 const probe=file=>execFileSync(process.execPath,['--input-type=module','-e',
  'const m=await import('+JSON.stringify(pathToFileURL(file).href)+');process.stdout.write(m.DEFAULT_POLARIS_ROOT)'],
  {cwd:tmp,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 process.chdir(tmp);
 delete process.env.POLARIS_ROOT;
 assert.equal(probe(path.join(root,'Polaris-DSH/versions.mjs')),root);
 assert.throws(()=>probe(path.join(installed,'versions.mjs')),/Set POLARIS_ROOT/);
 fs.mkdirSync('.dsh-local/launchpad',{recursive:true});
 fs.writeFileSync('.dsh-local/launchpad/polaris-root.json','\uFEFF'+JSON.stringify({root}));
 for(const explicit of [false,true]){
  if(explicit)process.env.POLARIS_ROOT=root;
  assert.equal(probe(path.join(installed,'versions.mjs')),root);
  assert.equal(evaluate({},sqlite),path.join(root,'.private/ppis/session-search.sqlite'));
  if(speech)assert.equal(evaluate({},speech),voice);
 }
 fs.writeFileSync(path.join(root,'.private/config/local.json'),'{"values":{}}');
 if(speech)assert.throws(()=>evaluate({},speech),/sitrepProjectRoot/);
 console.log('PASS relocated checkout, installed adapter, DSH locator, explicit root, Cordis SQLite and speech settings.');
}finally{
 process.chdir(cwd);if(prior===undefined)delete process.env.POLARIS_ROOT;else process.env.POLARIS_ROOT=prior;
 fs.rmSync(tmp,{recursive:true,force:true});
}
