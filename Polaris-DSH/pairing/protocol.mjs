import {createHmac,timingSafeEqual,randomBytes} from 'node:crypto';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {DEFAULT_POLARIS_ROOT} from '../versions.mjs';
export function loopbackEndpoint(value,scheme='http:'){
  let url;try{url=new URL(value);}catch{throw Error('Endpoint configuration unavailable.');}
  if(typeof value!=='string'||url.protocol!==scheme||url.hostname!=='127.0.0.1'||url.username||url.password||url.search||url.hash||url.pathname!=='/'||![url.origin,url.origin+'/'].includes(value))throw Error('Endpoint configuration unavailable.');
  return scheme==='ws:'?value:url.origin;
}
export async function configuredEndpoint(root,id,role='url',scheme='http:'){
  try{
    const {services}=await import(pathToFileURL(path.join(root,'control/services.mjs')).href);
    const row=services(root).get(id);
    return loopbackEndpoint(role==='url'?row.url:row.endpoints?.[role],scheme);
  }catch{throw Error('Endpoint configuration unavailable.');}
}
export async function pairingOrigins(root=DEFAULT_POLARIS_ROOT){
  return {dshOrigin:await configuredEndpoint(root,'host-dsh'),petOrigin:await configuredEndpoint(root,'control')};
}
export function proof(key,message){return createHmac('sha256',key).update(message).digest('hex');}
export function validProof(key,message,supplied){return typeof supplied==='string'&&/^[a-f0-9]{64}$/.test(supplied)&&timingSafeEqual(Buffer.from(proof(key,message)),Buffer.from(supplied));}
export async function connectPet({key,launchLink,fetcher=fetch,petOrigin,signal,refresh=false}){
  petOrigin=loopbackEndpoint(petOrigin);
  const nonce=randomBytes(32).toString('hex');
  const options={redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(4000)]):AbortSignal.timeout(4000)};
  const response=await fetcher(`${petOrigin}/challenge?nonce=${nonce}`,options);
  if(!response.ok)throw Error('Pet unavailable.');
  const challenge=await response.json();
  if(typeof challenge.ready!=='boolean'||!validProof(key,`pet:${nonce}:${challenge.ready}`,challenge.proof))throw Error('Pet identity did not match.');
  if(challenge.ready && !refresh)return true;
  const link=launchLink();
  const accepted=await fetcher(`${petOrigin}/connect`,{...options,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({nonce,launchLink:link,proof:proof(key,`dsh:${nonce}:${link}`)})});
  if(!accepted.ok)throw Error('Pet connection was not accepted.');
  return true;
}
