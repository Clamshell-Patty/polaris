import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {Readable} from 'node:stream';
import {pairing} from './pairing.mjs';
import {loadPairingKey} from '../Polaris-DSH/pairing/secure-key.mjs';
import {proof} from '../Polaris-DSH/pairing/protocol.mjs';
import {connectSpeech,desktopLink,speechReady} from './speech.mjs';
const root=await fs.mkdtemp(path.join(os.tmpdir(),'polaris-browser-'));
const key=await loadPairingKey(path.join(root,'.private/dsh-pairing.key'),{create:true});
const handler=pairing(root),fetcher=globalThis.fetch;
const link='http://127.0.0.1:3080/?token=synthetic';let live=true;
globalThis.fetch=async url=>new URL(url).search?new Response(null,{status:303,headers:{'Set-Cookie':'dsh-auth-test=synthetic; HttpOnly; SameSite=Strict'}}):new Response('',{status:live?200:401});
async function call(url,body,extra={}){const req=Readable.from(body?[JSON.stringify(body)]:[]);req.url=url;req.method=body?'POST':'GET';req.headers={...(body?{'content-type':'application/json'}:{}),...extra};let result;await handler(req,(status,value)=>{result={status,value};});return result;}
try {
 await connectSpeech(link);
 const nonce='a'.repeat(64);
 assert.equal((await call('/challenge?nonce='+nonce)).status,200);
 assert.equal((await call('/desktop-link',{nonce,proof:'0'.repeat(64)})).status,403);
 assert.equal((await call('/desktop-link',{nonce,proof:proof(key,'desktop:'+nonce)},{origin:'https://polaris.local'})).status,403);
 const answer=await call('/desktop-link',{nonce,proof:proof(key,'desktop:'+nonce)});
 assert.equal(answer.status,200);assert.equal(answer.value.link,link);assert.equal(answer.value.proof,proof(key,'desktop:'+nonce+':'+link));
 assert.equal((await call('/desktop-link',{nonce,proof:proof(key,'desktop:'+nonce)})).status,403);
 assert.equal((await call('/challenge?nonce='+nonce,undefined,{'sec-fetch-site':'none'})).status,403);
 live=false;await assert.rejects(desktopLink(),/unavailable/);assert.equal(speechReady(),false);
 console.log('PASS signed native handoff, browser/unsigned/replay rejection, stale DSH reconnect');
} finally {globalThis.fetch=fetcher;await fs.rm(root,{recursive:true,force:true});}
