import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {versions} from './versions.mjs';
for(const [file,key] of [['index','polaris'],['CMPS','cmps'],['PPIS','ppis'],['SITREP','sitrep'],['Piano','piano']]){
 const module=await import('./'+file+'.mjs');assert.equal(module.VERSION,versions[key],file);
}
console.log('PASS all five native component exports use the shared manifest.');

async function importUnavailable(body){
 const {default:fs}=await import('node:fs'),{default:path}=await import('node:path'),{default:assert}=await import('node:assert/strict');
 const read=fs.readFileSync,warnings=[];
 fs.readFileSync=function(file,...args){
  if(path.basename(String(file))==='VERSION.json'){
   if(body===null)throw Error('Synthetic missing manifest');
   return body;
  }
  return read.call(this,file,...args);
 };
 console.warn=message=>warnings.push(message);
 const keys=['polaris','control','cmps','ppis','sitrep','piano'];
 const expected=Object.fromEntries(keys.map(key=>[key,'unknown']));
 if(body?.startsWith('{"polaris"'))Object.assign(expected,JSON.parse(body));
 for(const [file,key]of [['index','polaris'],['CMPS','cmps'],['PPIS','ppis'],['SITREP','sitrep'],['Piano','piano']]){
  const module=await import(new URL('./'+file+'.mjs',import.meta.url));
  assert.equal(module.VERSION,expected[key],file);
 }
 assert.equal(warnings.length,1);
}
const partial=Object.fromEntries(Object.keys(versions).filter(key=>key!=='ppis').map(key=>[key,'fixture-'+key]));
for(const [name,body]of [['missing file',null],['bad JSON','{broken'],['missing key',JSON.stringify(partial)]]){
 const result=spawnSync(process.execPath,['--input-type=module','-e','('+importUnavailable.toString()+')('+JSON.stringify(body)+');'],{cwd:fileURLToPath(new URL('./',import.meta.url)),encoding:'utf8'});
 assert.equal(result.status,0,name+': '+result.stderr);
}
console.log('PASS native imports survive missing file, bad JSON and missing key; one shared warning and valid labels preserved.');
