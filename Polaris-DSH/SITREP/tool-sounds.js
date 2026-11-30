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
