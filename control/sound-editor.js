const el=id=>document.getElementById(id),id=new URLSearchParams(location.search).get('id');let state,ac,saved='';
function pattern(){
 const p={bpm:Number(el('bpm').value),wave:el('wave').value,notes:el('roll').sequence.map(n=>({pitch:n.n,start:n.t/4,length:n.g/4}))};
 if(!Number.isFinite(p.bpm)||p.bpm<30||p.bpm>300)throw Error('Tempo must be 30–300 BPM.');
 if(p.notes.length>512||p.notes.some(n=>!Number.isInteger(n.pitch)||n.pitch<36||n.pitch>95||!Number.isFinite(n.start)||n.start<0||!Number.isFinite(n.length)||n.length<=0||n.start+n.length>32))throw Error('Keep every note within C2–B6 and beats 0–32.');
 return p;
}
async function run(fn){try{await fn();}catch(e){el('status').textContent=e.message;}}
async function load(){
 const next=await polarisSounds('state'),file=next.files.find(f=>f.id===id&&f.format==='preset');if(!file)throw Error('Editable sound preset not found.');
 polarisStopSound();state=next;el('title').textContent='Edit: '+file.name;el('bpm').value=file.pattern.bpm;el('wave').value=file.pattern.wave;
 el('roll').sequence=file.pattern.notes.map(n=>({n:n.pitch,t:n.start*4,g:n.length*4}));el('roll').redraw();saved=JSON.stringify(pattern());el('save').disabled=el('play').disabled=false;el('status').textContent='Loaded. Save keeps your changes in the sound library.';
}
el('save').onclick=()=>void run(async()=>{const p=pattern();state=await polarisSounds('savePreset',{id,revision:state.revision,pattern:p});saved=JSON.stringify(p);el('status').textContent='Saved.';});
el('reload').onclick=()=>void run(async()=>{if(saved&&JSON.stringify(pattern())!==saved&&!confirm('Discard unsaved changes?'))return;await load();});
el('play').onclick=()=>{ac??=new AudioContext();const ready=ac.resume();void run(async()=>{await ready;el('status').textContent='Playing (maximum 30 seconds).';await polarisPlayToolSound(ac,{pattern:pattern()},state.preferences.volume);el('status').textContent='Playback stopped.';});};
el('stop').onclick=()=>{polarisStopSound();el('status').textContent='Stopped.';};
window.addEventListener('beforeunload',e=>{if(saved){let changed;try{changed=JSON.stringify(pattern())!==saved;}catch{changed=true;}if(changed){e.preventDefault();e.returnValue='';}}polarisStopSound();});
void run(load);
