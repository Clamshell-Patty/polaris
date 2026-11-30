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

// SITREP browser event audio. Native status subscriptions; no model or polling loop.
let sitrepReact,sitrepDuckUntil=0;
const sitrepSoundKey='polaris.sitrep.sounds';
function sitrepLocalPreferences(){try{return {enabled:true,volume:0.5,backgroundOnly:false,...JSON.parse(localStorage.getItem(sitrepSoundKey)||'{}')};}catch{return {enabled:true,volume:0.5,backgroundOnly:false};}}
function sitrepDatabase(){return new Promise((resolve,reject)=>{const r=indexedDB.open('polaris-sitrep-audio',1);r.onupgradeneeded=()=>r.result.createObjectStore('files',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function sitrepLocalFiles(operation,value){const db=await sitrepDatabase();try{return await new Promise((resolve,reject)=>{const tx=db.transaction('files',operation==='list'?'readonly':'readwrite'),s=tx.objectStore('files');let result;const req=operation==='list'?s.getAll():operation==='put'?s.put(value):s.delete(value);req.onsuccess=()=>result=req.result;tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Audio storage failed'));});}finally{db.close();}}
let sitrepSharedPreferences=sitrepLocalPreferences(),sitrepMigration;
function sitrepSoundPreferences(){return sitrepSharedPreferences;}
async function sitrepEnsureLibrary(){
 return sitrepMigration??=(async()=>{
  for(const f of await sitrepLocalFiles('list'))await polarisSounds('import',{id:f.id,kind:f.kind,name:f.name,data:await polarisSoundData(f.blob)});
  for(const kind of ['attention','done']){const old=JSON.parse(localStorage.getItem('dshNotifyMe.sound.'+kind)||'null');if(!old?.data?.startsWith('data:audio/'))continue;const blob=await(await fetch(old.data)).blob();const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await new Blob([kind,blob]).arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');await polarisSounds('import',{id:'legacy-'+digest,kind,name:old.name||'notification.wav',data:await polarisSoundData(blob)});}
  const s=await polarisSounds('importPreferences',sitrepLocalPreferences());sitrepSharedPreferences=s.preferences;
 })().catch(e=>{sitrepMigration=null;throw e;});
}
async function sitrepFiles(operation,value){await sitrepEnsureLibrary();if(operation==='list'){const s=await polarisSounds('state');sitrepSharedPreferences=s.preferences;return s.files;}if(operation==='put')return polarisSounds('put',{kind:value.kind,name:value.name,data:await polarisSoundData(value.blob)});const s=await polarisSounds('state');return polarisSounds('remove',{id:value,revision:s.revision});}
const sitrepLastFile={};
function sitrepChoose(files,kind){const pool=files.filter(f=>f.kind===kind),choices=pool.length>1?pool.filter(f=>f.id!==sitrepLastFile[kind]):pool;const chosen=choices[Math.floor(Math.random()*choices.length)];if(chosen)sitrepLastFile[kind]=chosen.id;return chosen;}
let sitrepPreview=()=>Promise.reject(Error('Audio is not ready. Click in the DSH window.'));
function SitrepSounds(){
 const R=sitrepReact,h=R.createElement,[prefs,setPrefs]=R.useState(sitrepSoundPreferences),[files,setFiles]=R.useState([]),[error,setError]=R.useState('');
 R.useEffect(()=>{sitrepFiles('list').then(files=>{setFiles(files);setPrefs(sitrepSoundPreferences());}).catch(e=>setError(e.message));},[]);
 const save=async patch=>{try{const s=await polarisSounds('state'),next=await polarisSounds('settings',{revision:s.revision,preferences:{...prefs,...patch}});sitrepSharedPreferences=next.preferences;setPrefs(next.preferences);}catch(e){setError(e.message);}};
 async function add(kind,selected){try{const all=await sitrepFiles('list');if(all.length+selected.length>20)throw Error('Maximum 20 sound files.');for(const file of selected){if(file.size>5*1024*1024)throw Error('Maximum 5 MiB per file.');if(!/\.(wav|mp3|ogg|m4a|flac|aac)$/i.test(file.name))throw Error('Choose an audio file.');const item={id:crypto.randomUUID(),kind,name:file.name,blob:file};await sitrepFiles('put',item);}setFiles(await sitrepFiles('list'));setError('');}catch(e){setFiles(await sitrepFiles('list').catch(()=>[]));setError(e.message);}}
 async function importOld(){try{await sitrepEnsureLibrary();setFiles(await sitrepFiles('list'));setPrefs(sitrepSoundPreferences());setError('');}catch(e){setError(e.message);}}
 return h('section',null,h('h3',null,'Event sounds'),h('p',null,'Approval / questions and reply completion use local files or electronic chirps. No TTS is generated for these events.'),
  h('label',null,h('input',{type:'checkbox',checked:prefs.enabled,onChange:e=>save({enabled:e.target.checked})}),' Enable event sounds'),
  h('label',null,' Volume ',h('input',{type:'range',min:0,max:1,step:0.05,value:prefs.volume,onChange:e=>save({volume:Number(e.target.value)})})),
  h('label',null,h('input',{type:'checkbox',checked:prefs.backgroundOnly,onChange:e=>save({backgroundOnly:e.target.checked})}),' Only while DSH is in the background'),
  ...[['attention','Needs approval / input'],['done','Reply finished']].map(([kind,label])=>h('div',{key:kind},h('h4',null,label),h('input',{type:'file',accept:'audio/*',multiple:true,onChange:e=>{void add(kind,Array.from(e.target.files));e.target.value='';}}),h('button',{onClick:()=>void sitrepPreview(kind).catch(e=>setError(e.message))},'Preview'),
   h('p',null,'Random selection without immediate repeats; an empty pool uses the built-in chirp.'),...files.filter(f=>f.kind===kind).map(f=>h('div',{key:f.id},f.name,' ',h('button',{onClick:async()=>{await sitrepFiles('delete',f.id);setFiles(await sitrepFiles('list'));}},'Remove'))))),
  h('button',{onClick:()=>void importOld()},'Import existing Notify Me audio'),error&&h('p',{role:'alert'},error));
}
function sitrepAlerts(ctx,voice){
 let disposed=false,previous=new Map();const doneAt=new Map();
 const ready=()=>{if(sitrepSoundPreferences().enabled)void voice.ready().catch(()=>{});};
 async function cue(kind,preview=false){
  const ticket=polarisReserveSound();
  if(!(await polarisDesktop("state")).enabled)return;
  await sitrepEnsureLibrary();const shared=await polarisSounds('state');sitrepSharedPreferences=shared.preferences;const prefs=sitrepSoundPreferences();if(!polarisIntegrationEnabled||disposed||!prefs.enabled||ctx.configForms.get('SITREP').getSnapshot().value?.enabled===false||(!preview&&!voice.outputHere()))return;
  if(!preview&&prefs.backgroundOnly&&document.visibilityState==='visible'&&document.hasFocus())return;
  if(preview)await voice.ready();const ac=voice.context();if(!ac||ac.state!=='running')throw Error('Sound blocked. Click in this window and preview again.');
  let buffer;try{const chosen=sitrepChoose(shared.files,kind);if(chosen)buffer=await polarisSoundBuffer(ac,chosen.id);}catch(e){console.warn('SITREP custom cue unavailable; using chirp.',e.message);}
  if(disposed||!sitrepSoundPreferences().enabled||(!preview&&!voice.outputHere()))return;
  await polarisPlayToolSound(ac,buffer?{buffer}:{notes:kind==='attention'?[[900,0,.11],[1400,.15,.11],[900,.3,.11],[1700,.45,.16]]:[[1300,0,.12],[800,.17,.2]]},prefs.volume,ticket);
 }
 sitrepPreview=kind=>cue(kind,true);
 function update(){
  const snapshot=ctx.uiSession.sessionStatus.getSnapshot(),next=new Map();
  const rows=ctx.get('sessions')?.list?.getSnapshot()?.byId||{};
  snapshot.forEach((value,id)=>{
   const old=previous.get(id),pending=value.pendingInteraction,key=pending?.key??pending?.id??(pending?pending.kind:null);
   next.set(id,{running:value.running,pending:key,unread:value.completionUnread});
   if(rows[id]?.origin==='subagent')return;
   if(key&&key!==old?.pending)void cue('attention').catch(e=>console.warn('SITREP: '+e.message));
   else if(old&&!pending&&((old.running&&!value.running)||(value.completionUnread&&!old.unread))){const now=Date.now();if(now-(doneAt.get(id)||0)>3000){doneAt.set(id,now);void cue('done').catch(e=>console.warn('SITREP: '+e.message));}}
  });previous=next;
 }
 ctx.effect(()=>{void sitrepEnsureLibrary().catch(e=>console.warn('SITREP sound import: '+e.message));document.addEventListener('pointerdown',ready);document.addEventListener('keydown',ready);const off=ctx.uiSession.sessionStatus.subscribe(update);update();return()=>{disposed=true;off();document.removeEventListener('pointerdown',ready);document.removeEventListener('keydown',ready);sitrepPreview=()=>Promise.reject(Error('SITREP is disabled.'));};});
}

// Observe only fresh appended events in already-open native Session bindings.
// Replacing/prepending history never plays a cue; this does not open other chats.
function sitrepWatchToolSounds(sessions,status,play,now=Date.now){
 const watched=new Map();let disposed=false;
 function sync(){
  const rows=sessions.list.getSnapshot().byId;
  for(const [id,old]of watched)if(!rows[id]||sessions.binding(id)!==old.binding){old.off();watched.delete(id);}
  for(const id of Object.keys(rows)){
   if(watched.has(id)||rows[id].origin==='subagent')continue;
   const binding=sessions.binding(id);if(!binding)continue;
   const source=binding.eventSource;let revision=source.getSnapshot().revision,high=0;
   for(const entry of source.getSnapshot().entries)high=Math.max(high,entry.event.seq);
   const off=source.subscribe(()=>{
    const s=source.getSnapshot();if(s.revision===revision)return;revision=s.revision;
    const entries=s.change.entries||[];
    for(const entry of entries){const e=entry.event,old=high;high=Math.max(high,e.seq);
     if(s.change.kind!=='append'||entry.type!=='event'||e.seq<=old||e.type!=='plugin:polaris/tool-sound'||now()-e.time>10000||e.time>now()+1000)continue;
     if(!disposed)play(e.data,e.time);
    }
   });watched.set(id,{binding,off});
  }
 }
 const offList=sessions.list.subscribe(sync),offStatus=status.subscribe(sync);sync();
 return()=>{disposed=true;offList();offStatus();for(const w of watched.values())w.off();watched.clear();};
}
function sitrepToolSounds(ctx,voice){
 ctx.effect(()=>{
  let disposed=false;
  const off=sitrepWatchToolSounds(ctx.sessions,ctx.uiSession.sessionStatus,(data,time)=>{
   // Only the designated audio tab admits fresh notification sounds.
   if(!voice.outputHere())return;
   const ticket=polarisReserveSound();
   void(async()=>{
    if(disposed||Date.now()-time>10000||!voice.outputHere())return;
    const [integration,shared]=await Promise.all([polarisDesktop('state'),polarisSounds('state')]),p=shared.preferences;
    if(disposed||!integration.enabled||!p.enabled||ctx.configForms.get('SITREP').getSnapshot().value?.enabled===false||!voice.outputHere()||p.backgroundOnly&&document.visibilityState==='visible'&&document.hasFocus())return;
    await polarisPlayToolSound(voice.context(),data.play,p.volume,ticket);
   })().catch(e=>console.warn('SITREP tool audio: '+e.message));
  });
  return()=>{disposed=true;off();polarisStopSound();};
 });
}

// Notification audio without the optional speech module: every open DSH window may play sounds.
function sitrepVoice(){
  let audioContext=null;
  async function prepare(){
    audioContext??=new AudioContext();
    try{await Promise.race([audioContext.resume(),new Promise(resolve=>setTimeout(resolve,400))]);}catch{}
    return audioContext.state==='running';
  }
  function gesture(event){if(event.isTrusted&&!event.repeat)void prepare().catch(()=>{});}
  function apply(ctx){
    ctx.effect(()=>{
      document.addEventListener('pointerdown',gesture);document.addEventListener('keydown',gesture);
      return()=>{document.removeEventListener('pointerdown',gesture);document.removeEventListener('keydown',gesture);void audioContext?.close();audioContext=null;};
    });
  }
  return {apply,outputHere:()=>true,enabled:()=>false,context:()=>audioContext,ready:async()=>{await prepare();},duck:()=>{}};
}

let polarisIntegrationEnabled=false;
async function polarisDesktop(action,value={}){const r=await fetch('/api/polaris/desktop',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,value})});const result=await r.json();if(!r.ok)throw Error(result.error||'Polaris unavailable.');if(typeof result.enabled==='boolean')polarisIntegrationEnabled=result.enabled;return result;}
window.__ModuleLoader__.load({id:'polaris-dsh',factory:require=>{
 const {createElement:h,useEffect,useState}=require('react');sitrepReact=require('react');
 return {inject:['slots','configForms','uiConversation','uiSession','sessions'],apply(ctx){
 ctx.effect(()=>{void polarisDesktop('state').catch(()=>{});const publish=async()=>{if(location.hostname!=='127.0.0.1')return;try{const devices=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audiooutput'&&d.deviceId!=='default').map(d=>({deviceId:d.deviceId,label:d.label||'Unnamed DSH output'}));await polarisDesktop('devices',devices);}catch{}};void publish();navigator.mediaDevices?.addEventListener('devicechange',publish);return()=>navigator.mediaDevices?.removeEventListener('devicechange',publish);});
 const voice=sitrepVoice(require);voice.apply(ctx);sitrepAlerts(ctx,voice);sitrepToolSounds(ctx,voice);
  ctx.uiConversation.events.register({kind:'polaris-sitrep',target:'chat',
   match:{'plugin:polaris/sitrep':e=>typeof e.data?.text==='string'?{id:String(e.seq),role:'start'}:null},
   start:(_c,m)=>({seq:m.event.seq,...m.event.data}),update:(c)=>c.state,
   buildViewNode:c=>c.state?{key:c.key,id:c.id,kind:'polaris-sitrep',target:'chat',
    anchorSeq:c.state.sourceSeq,location:c.start?.location??{kind:'unresolved'},
    visibility:'visible',groupTree:'turn',data:c.state}:null});
  ctx.slots.inject('conversation.chat.node',()=>ctx.slots.register({name:'conversation.chat.node',key:'polaris-sitrep'},
   ({node})=>h('div',{'aria-live':'polite',style:{whiteSpace:'pre-wrap',margin:'8px 0',borderLeft:'3px solid #38bdf8',paddingLeft:10}},
    h('span',{style:{display:'inline-block',background:'#0c4a6e',color:'#ffffff',borderRadius:12,padding:'2px 8px',fontSize:11,fontWeight:700,marginRight:8}},'SITREP'),
    h('span',null,node.data.text.replace(/^\s*SITREP:\s*/i,'')))));
  ctx.uiConversation.events.register({kind:'polaris-identity',target:'chat',
   match:{'plugin:polaris/identity':e=>typeof e.data?.badge?.label==='string'?{id:String(e.seq),role:'start'}:null},
   start:(_c,m)=>({seq:m.event.seq,...m.event.data}),update:c=>c.state,
   buildViewNode:c=>c.state?{key:c.key,id:c.id,kind:'polaris-identity',target:'chat',anchorSeq:c.state.sourceSeq,location:c.start?.location??{kind:'unresolved'},visibility:'visible',groupTree:'turn',data:c.state}:null});
  ctx.slots.inject('conversation.chat.node',()=>ctx.slots.register({name:'conversation.chat.node',key:'polaris-identity'},({node})=>{
   const d=node.data,b=d.badge,color=v=>/^#[0-9a-f]{6}$/i.test(v)?v:undefined;
   return h('div',{style:{margin:'8px 0'},title:d.personaName+' · '+d.roleName+' · '+d.level},
    h('span',{style:{display:'inline-block',background:color(b.background),color:color(b.foreground),borderRadius:12,padding:'2px 9px',fontSize:11,fontWeight:700}},b.label),
    h('span',{style:{marginLeft:8,fontSize:12,opacity:0.7}},d.personaName+' · '+d.level));
  }));
  ctx.uiConversation.events.register({kind:'polaris-role-transition',target:'chat',
   match:{'plugin:polaris/role-transition':e=>e.data?.to?.badge?{id:String(e.seq),role:'start'}:null},
   start:(_c,m)=>({seq:m.event.seq,...m.event.data}),update:c=>c.state,
   buildViewNode:c=>c.state?{key:c.key,id:c.id,kind:'polaris-role-transition',target:'chat',anchorSeq:c.state.seq,location:c.start?.location??c.matches?.[0]?.location??{kind:'unresolved'},visibility:'visible',groupTree:'turn',data:c.state}:null});
  ctx.slots.inject('conversation.chat.node',()=>ctx.slots.register({name:'conversation.chat.node',key:'polaris-role-transition'},({node})=>{
   const d=node.data,b=d.to.badge,color=v=>/^#[0-9a-f]{6}$/i.test(v)?v:undefined;
   return h('div',{'aria-live':'polite',style:{margin:'10px 0',border:'1px solid #8b949e',borderRadius:10,padding:10}},
    h('strong',null,'ROLE SWITCH  '+d.from+' → '),h('span',{style:{background:color(b.background),color:color(b.foreground),borderRadius:12,padding:'3px 9px',fontWeight:700}},b.label),
    h('span',null,' · '+d.to.level+' persona · next model request'));
  }));
  function PolarisSettings(){
   const [state,setState]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
   useEffect(()=>{let alive=true;polarisDesktop('state').then(s=>{if(alive)setState(s);}).catch(e=>{if(alive)setError(e.message);});return()=>{alive=false;};},[]);
   async function action(name,value){setBusy(true);setError('');try{const result=await polarisDesktop(name,value);if(name==='enabled')setState(result);}catch(e){setError(e.message);}finally{setBusy(false);}}
   return h('section',null,h('h2',null,'Polaris'),
    h('button',{disabled:busy,onClick:()=>action('open')},'Open / focus Polaris'),
    h('p',null,h('label',null,h('input',{type:'checkbox',checked:state?.enabled??false,disabled:busy||!state,onChange:e=>action('enabled',{enabled:e.target.checked})}),' Enable Polaris plugin')),
    state?.partial&&h('p',{role:'alert'},'Some components are still active. Toggle off again to finish disabling.'),
    error&&h('p',{role:'alert'},error));
  }
  ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'polaris',order:80,label:'Polaris'},PolarisSettings));
 }};
}});
