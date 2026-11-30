import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function installExtraFixture(root){
 const relative=path.relative(os.tmpdir(),root);
 if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw Error('Temporary root required.');
 const folder=path.join(root,'.private/config');
 fs.mkdirSync(folder,{recursive:true});
 const rows=['SampleReader','SampleMonitor'].map((component,index)=>{
  const id=index?'sample-monitor':'sample-reader',cwd=path.join(root,'fixtures',id);
  fs.mkdirSync(cwd,{recursive:true});
  fs.writeFileSync(path.join(cwd,'open.ps1'),'throw "Synthetic launcher must never execute"');
  return {id,label:component,component,toolsAction:index?'monitorTools':'readerTools',toolsLabel:'Open tools',readLabel:'Read fixture',roomAir:!index,
   service:{id,group:'optional',owner:'external',url:null,start:{kind:'request-only'},health:{kind:'request-only'},launch:{cwd,entry:'open.ps1'}}};
 });
 const adapters=path.join(root,'.private/connections');fs.mkdirSync(adapters,{recursive:true});
 fs.writeFileSync(path.join(adapters,'sample-reader.mjs'),`export function read(){return {evidence:{at:Date.now(),healthy:true},reading:{metrics:[{measurement:'co2',unit:'ppm',eligible:true,reading:{value:600,privateField:'hidden'},measured_at_utc:new Date().toISOString()}]},checkedAt:Date.now()};}`);
 fs.writeFileSync(path.join(adapters,'sample-monitor.mjs'),`export function read(){return {evidence:{at:Date.now(),healthy:true,detail:'Fixture check complete.'},checkedAt:Date.now()};}`);
 fs.writeFileSync(path.join(folder,'extra-connections.json'),JSON.stringify(rows));
 return rows;
}
