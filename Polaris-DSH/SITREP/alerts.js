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
