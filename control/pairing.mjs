import {loadPairingKey} from '../Polaris-DSH/pairing/secure-key.mjs';
import {proof,validProof} from '../Polaris-DSH/pairing/protocol.mjs';
import {connectSpeech,speechReady,desktopLink} from './speech.mjs';
export function pairing(root){
 let keyPromise;const challenges=new Map();
 return async(req,send)=>{
  if(req.headers.origin||req.headers['sec-fetch-site'])return send(403,{error:'Native pairing only.'});
  const key=await(keyPromise??=loadPairingKey(root+'/.private/dsh-pairing.key',{create:true}).catch(e=>{keyPromise=null;throw e;}));
  const url=new URL(req.url,'http://127.0.0.1');
  if(req.method==='GET'&&url.pathname==='/challenge'){
   const nonce=url.searchParams.get('nonce');if(!/^[a-f0-9]{64}$/.test(nonce??''))return send(400,{error:'Invalid challenge.'});
   for(const [n,expires] of challenges)if(expires<=Date.now())challenges.delete(n);
   if(challenges.size>=32)challenges.delete(challenges.keys().next().value);
   challenges.set(nonce,Date.now()+15000);const ready=speechReady();
   return send(200,{ready,proof:proof(key,`pet:${nonce}:${ready}`)});
  }
  if(req.method!=='POST'||req.headers['content-type']!=='application/json')return send(405,{error:'JSON POST required.'});
  let body='';for await(const part of req){body+=part;if(Buffer.byteLength(body)>8192)return send(413,{error:'Too large.'});}
  const data=JSON.parse(body),expires=challenges.get(data.nonce);
  if(url.pathname==='/desktop-link'){
   if(!expires||expires<=Date.now()||!validProof(key,`desktop:${data.nonce}`,data.proof))return send(403,{error:'Invalid proof.'});
   challenges.delete(data.nonce);const link=await desktopLink();return send(200,{link,proof:proof(key,`desktop:${data.nonce}:${link}`)});
  }
  if(!expires||expires<=Date.now()||typeof data.launchLink!=='string'||!validProof(key,`dsh:${data.nonce}:${data.launchLink}`,data.proof))return send(403,{error:'Invalid proof.'});
  challenges.delete(data.nonce);await connectSpeech(data.launchLink);return send(200,{ok:true});
 };
}
