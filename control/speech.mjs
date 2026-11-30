let cookie='',launchLink='';
export async function desktopLink(){
 if(!cookie||!launchLink)throw Error('Waiting for DSH automatic connection.');
 try{const r=await fetch('http://127.0.0.1:3080/',{headers:{Cookie:cookie},redirect:'manual',signal:AbortSignal.timeout(4000)});await r.body?.cancel();if(r.status!==200)throw Error();}
 catch{cookie='';launchLink='';throw Error('DSH unavailable; reconnecting automatically.');}
 return launchLink;
}
export const speechReady=()=>!!cookie;
export async function connectSpeech(link){
 const url=new URL(link);
 if(url.origin!=='http://127.0.0.1:3080'||url.username||url.password||url.pathname!=='/'||url.hash||!url.searchParams.get('token')||[...url.searchParams.keys()].length!==1)throw Error('Invalid local DSH link.');
 const response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(5000)});
 const header=response.headers.getSetCookie().find(v=>v.startsWith('dsh-auth-'));
 if(response.status!==303||!header)throw Error('DSH pairing was not accepted.');
 cookie=header.split(';')[0];launchLink=url.href;
}
export async function speech(action,value={}){
 if(!['state','settings','unload','resume','cancel','replay','audition'].includes(action))throw Error('Unsupported speech action.');
 if(!cookie)throw Error('Waiting for DSH automatic connection.');
 return dshControl('/api/native-tts/control',action,value);
}
export async function sounds(action,value={}){if(!['state','settings','put','remove','audio','toolSettings','removeTool','deleteTool','refreshTools','newPreset','duplicate','rename','savePreset'].includes(action))throw Error('Unsupported sound action.');return dshControl('/api/polaris/sounds',action,value);}
export async function integration(action,value={}){if(!['state','report'].includes(action))throw Error('Unsupported integration action.');return dshControl('/api/polaris/desktop',action,value);}
async function dshControl(route,action,value){
 if(!cookie)throw Error('Waiting for DSH automatic connection.');
 let response;
 try{response=await fetch('http://127.0.0.1:3080'+route,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Origin:'http://127.0.0.1:3080',Cookie:cookie},body:JSON.stringify({action,value}),signal:AbortSignal.timeout(12000)});}
 catch{cookie='';throw Error('DSH unavailable; reconnecting automatically.');}
 if(response.status===401||response.status===403){cookie='';throw Error('Reconnecting to DSH automatically.');}
 const result=await response.json();if(!response.ok)throw Error(result.error||'Speech request failed.');
 if(route!=='/api/native-tts/control')return result;
 return {settings:result.settings,catalog:result.catalog,runtime:result.runtime,paused:result.paused,jobs:result.jobs,storageBytes:result.storageBytes};
}
