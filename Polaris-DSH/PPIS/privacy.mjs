import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {checkMemoryDispatch} from './bridge.mjs';
export function markPrivate(root,session){
 const folder=path.join(root,'.private/ppis/private-sessions');fs.mkdirSync(folder,{recursive:true});
 const name=createHash('sha256').update(String(session.id)).digest('hex')+'.json';
 fs.writeFileSync(path.join(folder,name),JSON.stringify({sessionId:session.id,localOnly:true}));
}
export function registerPrivacy(ctx){
 ctx.on('llm/stream',async function*(options,next){
  checkMemoryDispatch(ctx,options);
  yield* next();
 },{prepend:true});
}
