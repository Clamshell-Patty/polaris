import path from 'node:path';
import {localSetting} from '../../Polaris-DSH/settings.mjs';

function absolute(value){
 if(typeof value!=='string'||!value||/^[\\/]{2}[?.][\\/]/.test(value)||/^[A-Za-z]:(?![\\/])/.test(value))return null;
 return path.isAbsolute(value)?path.normalize(value):null;
}
export function blockedMemeRoots(root){
 const values=localSetting('memeBlockedRoots',[],root);
 if(!Array.isArray(values))throw Error('Configure memeBlockedRoots as a list of absolute roots.');
 return values.map(value=>{
  const normalized=absolute(typeof value==='string'&&/^[A-Za-z]:$/.test(value)?value+path.sep:value);
  if(!normalized)throw Error('Configure memeBlockedRoots as a list of absolute roots.');
  return normalized;
 });
}
function inside(root,value){
 const relative=path.relative(root,value);
 return !relative||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep));
}
export function memePathBlocked(value,roots,{scan=false}={}){
 if(!roots.length)return true;
 const normalized=absolute(value);
 return !normalized||roots.some(root=>inside(root,normalized)||(scan&&inside(normalized,root)));
}
