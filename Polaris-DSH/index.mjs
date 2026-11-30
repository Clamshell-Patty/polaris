import path from 'node:path';
import {DEFAULT_POLARIS_ROOT,versions} from './versions.mjs';
import {installDesktop} from './desktop.mjs';
import {installSounds} from './SITREP/sounds.mjs';
import {installPiano} from './Piano.mjs';
import {loadPairingKey} from './pairing/secure-key.mjs';
import {connectPet,pairingOrigins} from './pairing/protocol.mjs';
export const name='Polaris-DSH';
export const VERSION=versions.polaris;
export function apply(ctx){
 ctx.inject(['connection','pluginManager','configEditor','tools','agents'],scope=>{installDesktop(scope);installSounds(scope.connection,()=>[...scope.tools.schemas(),...scope.agents.list().flatMap(agent=>scope.tools.schemas(agent))].map(t=>t.name));installPiano(scope);return scope.effect(()=>{
  const abort=new AbortController();let timer,key,pairedOrigin;
  async function attempt(){
   try{key??=await loadPairingKey(path.join(DEFAULT_POLARIS_ROOT,'.private/dsh-pairing.key'),{create:true});
    const {dshOrigin,petOrigin}=await pairingOrigins();
    await connectPet({key,petOrigin,refresh:pairedOrigin!==petOrigin,launchLink:()=>scope.connection.authenticatedUrl(dshOrigin),signal:abort.signal});
    pairedOrigin=petOrigin;
   }catch{/* Retry without logging credential-bearing URLs. */}
   if(!abort.signal.aborted)timer=setTimeout(attempt,5000);
  }
  void attempt();return()=>{abort.abort();clearTimeout(timer);};
 });});
}
