import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readVersions,versions} from '../Polaris-DSH/versions.mjs';
import {VERSION} from '../cmps/library.mjs';
import {createServer} from './server.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-versions-'));
try{
 // Real release metadata still has to validate in tests, while production keeps loading.
 assert(Object.values(versions).every(label=>typeof label==='string'&&label.trim()&&label!=='unknown'));
 const labels=Object.fromEntries(Object.keys(versions).map(key=>[key,'fixture-'+key]));
 const unknown=Object.fromEntries(Object.keys(versions).map(key=>[key,'unknown']));
 function readFixture(){
  const warnings=[],warn=console.warn;console.warn=message=>warnings.push(message);
  try{return {labels:readVersions(fixture),warnings};}finally{console.warn=warn;}
 }
 for(const [name,body]of [['missing file',null],['bad JSON','{broken']]){
  if(body!==null)fs.writeFileSync(path.join(fixture,'VERSION.json'),body);
  const result=readFixture();assert.deepEqual(result.labels,unknown,name);assert.equal(result.warnings.length,1,name);
 }
 fs.writeFileSync(path.join(fixture,'VERSION.json'),JSON.stringify(labels));
 assert.deepEqual(readFixture(),{labels,warnings:[]});
 for(const label of [undefined,42,' ']){
  const partial={...labels,ppis:label};fs.writeFileSync(path.join(fixture,'VERSION.json'),JSON.stringify(partial));
  const result=readFixture();assert.deepEqual(result.labels,{...labels,ppis:'unknown'});assert.equal(result.warnings.length,1);assert.match(result.warnings[0],/ppis/);
 }
 assert.equal(VERSION,versions.cmps);
 // Metadata and the settings page must open before the DSH host is configured.
 fs.mkdirSync(path.join(fixture,'control'));
 fs.copyFileSync(path.join(root,'control/index.html'),path.join(fixture,'control/index.html'));
 const server=createServer(fixture);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const url='http://127.0.0.1:'+server.address().port;
  assert.deepEqual(await (await fetch(url+'/api/versions')).json(),versions);
  const html=await (await fetch(url+'/')).text();
  assert(html.includes(versions.control));assert(!html.includes('{{CONTROL_VERSION}}'));
  const rejected=await new Promise((resolve,reject)=>{
   http.get(url+'/api/versions',{headers:{Host:'example.invalid'}},res=>{res.resume();resolve(res.statusCode);}).on('error',reject);
  });
  assert.equal(rejected,403);
 }finally{await new Promise(resolve=>server.close(resolve));}
 // Current metadata must not retain an independently typed release label.
 for(const file of ['package.json','locale/en.json','CMPS/locale/en.json','PPIS/locale/en.json','SITREP/locale/en.json'])
  assert(!/Mk\d+ReV\w+/.test(fs.readFileSync(path.join(root,'Polaris-DSH',file),'utf8')),file);
 console.log('PASS manifest propagation, unknown fallback and one warning per failed read, Control HTTP label and host boundary; static metadata has no competing labels.');
}finally{fs.rmSync(fixture,{recursive:true,force:true});}
