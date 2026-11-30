import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

function projectRoot(){
 const checkout=fileURLToPath(new URL('../',import.meta.url));
 let root=process.env.POLARIS_ROOT;
 if(!root&&fs.existsSync(path.join(checkout,'config/services.json')))return path.resolve(checkout);
 if(!root){
  try{root=JSON.parse(fs.readFileSync('.dsh-local/launchpad/polaris-root.json','utf8').replace(/^\uFEFF/,'')).root;}catch{}
 }
 if(typeof root!=='string'||!path.isAbsolute(root)||!fs.existsSync(path.join(root,'config/services.json')))
  throw Error('Set POLARIS_ROOT or configure the DSH launchpad Polaris root.');
 return path.resolve(root);
}
export const DEFAULT_POLARIS_ROOT=projectRoot();
export function readVersions(root=DEFAULT_POLARIS_ROOT){
 let value;try{value=JSON.parse(fs.readFileSync(path.join(root,'VERSION.json'),'utf8'));}catch{}
 const labels={},missing=[];
 for(const key of ['polaris','control','cmps','ppis','sitrep','piano']){
  const label=value?.[key];
  if(typeof label==='string'&&label.trim())labels[key]=label;
  else{labels[key]='unknown';missing.push(key);}
 }
 if(missing.length)console.warn('Polaris VERSION.json labels unavailable: '+missing.join(', ')+'. Using unknown.');
 return Object.freeze(labels);
}
export const versions=readVersions();
