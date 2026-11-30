// Shared event-sound API used by DSH playback and Polaris settings.
async function polarisSounds(action,value={}){
 const response=await fetch(location.port==='3091'?'/api/sounds':'/api/polaris/sounds',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,value}),signal:AbortSignal.timeout(15000)});
 const result=await response.json();if(!response.ok)throw Error(result.error||'Sound library unavailable.');return result;
}
async function polarisSoundData(blob){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(r.error);r.readAsDataURL(blob);});}
async function polarisSoundBuffer(ac,id){const {data}=await polarisSounds('audio',{id});const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));return ac.decodeAudioData(bytes.buffer);}
// One local owner for SitRep notification nodes only. Speech/other audio is untouched.
let polarisSoundTicket=0,polarisActiveSound;
function polarisReserveSound(){polarisSoundTicket++;polarisActiveSound?.();polarisActiveSound=null;return polarisSoundTicket;}
function polarisStopSound(){polarisReserveSound();}
async function polarisPlayToolSound(ac,play,volume,ticket=polarisReserveSound()){
 if(!play||play.kind==='none'||ticket!==polarisSoundTicket)return;
 if(!ac||ac.state!=='running')throw Error('Click in the playback window to allow sound.');
 let buffer=play.buffer,pattern=play.pattern;
 if(play.kind==='file'){
  const result=await polarisSounds('audio',{id:play.id});pattern=result.pattern;
  if(result.data){const bytes=Uint8Array.from(atob(result.data),c=>c.charCodeAt(0));buffer=await ac.decodeAudioData(bytes.buffer);}
 }
 if(ticket!==polarisSoundTicket)return;
 const t=ac.currentTime,nodes=new Set();let finish;
 const done=new Promise(resolve=>finish=resolve);
 const stop=()=>{for(const {source,gain}of nodes){source.onended=null;try{source.stop();}catch{}source.disconnect();gain.disconnect();}nodes.clear();finish();};
 polarisActiveSound=stop;
 const add=(hz,start,length,wave='sine',clip)=>{
  const offset=Math.max(0,start),seconds=Math.min(length,30-offset);if(seconds<=0||offset>=30)return;
  const source=clip?ac.createBufferSource():ac.createOscillator(),gain=ac.createGain(),at=t+offset;
  source.connect(gain);gain.connect(ac.destination);const item={source,gain};nodes.add(item);
  if(clip){source.buffer=clip;gain.gain.value=volume;}
  else{source.type=wave;source.frequency.value=hz;const fade=Math.min(.01,seconds/3);gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(volume*.2,at+fade);gain.gain.setValueAtTime(volume*.2,at+seconds-fade);gain.gain.linearRampToValueAtTime(0,at+seconds);}
  source.onended=()=>{source.disconnect();gain.disconnect();nodes.delete(item);if(!nodes.size){if(polarisActiveSound===stop)polarisActiveSound=null;finish();}};
  source.start(at);source.stop(at+seconds);
 };
 try{
  if(buffer)add(0,0,buffer.duration,'sine',buffer);
  else if(pattern){for(const n of pattern.notes)add(440*2**((n.pitch-69)/12),n.start*60/pattern.bpm,n.length*60/pattern.bpm,pattern.wave);}
  else if(play.notes){for(const [hz,start,length]of play.notes)add(hz,start,length,'square');}
  else if(play.kind==='tone')add(play.frequency,0,play.duration);
  else throw Error('Unknown SitRep sound.');
 }catch(e){stop();throw e;}
 if(!nodes.size){if(polarisActiveSound===stop)polarisActiveSound=null;finish();}
 return done;
}
