import fs from 'node:fs';
import path from 'node:path';
import {DEFAULT_POLARIS_ROOT} from './versions.mjs';

export function localSetting(key,fallback,root=DEFAULT_POLARIS_ROOT){
 let values;
 try{values=JSON.parse(fs.readFileSync(path.join(root,'.private/config/local.json'),'utf8').replace(/^\uFEFF/, '')).values;}
 catch(error){if(error.code==='ENOENT')return fallback;throw Error('Cannot read local setting '+key+'.');}
 if(!values||typeof values!=='object'||Array.isArray(values))throw Error('Invalid local settings.');
 return Object.hasOwn(values,key)?values[key]:fallback;
}
export function projectTimeZone(root){
 const zone=localSetting('timeZone','UTC',root);
 if(typeof zone!=='string'||!zone||/^[+-]/.test(zone))throw Error('Set timeZone to a valid IANA time zone.');
 try{new Intl.DateTimeFormat('en',{timeZone:zone});}catch{throw Error('Set timeZone to a valid IANA time zone.');}
 return zone;
}
