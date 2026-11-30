const el=id=>document.getElementById(id),drafts=new Map();let state,ac;
const defaults=name=>({name,enabled:true,text:'',showFileName:true,audio:{kind:'none'}});
async function run(fn){document.querySelectorAll('button').forEach(b=>b.disabled=true);try{await fn();}catch(e){el('status').textContent=e.message;}finally{document.querySelectorAll('button').forEach(b=>b.disabled=false);}}
function node(tag,text){const n=document.createElement(tag);if(text)n.textContent=text;return n;}
function render(){
 renderLibrary();
 el('rows').replaceChildren();el('count').textContent=state.catalog.length+' tool rows';
 for(const item of state.catalog){
  const row=drafts.get(item.name)||structuredClone(state.tools.find(t=>t.name===item.name)||defaults(item.name));
  const box=node('details'),title=node('summary',item.label+' · '+item.name);box.dataset.search=(item.name+' '+item.label).toLowerCase();box.append(title);
  const saved=node('span',drafts.has(item.name)?'Unsaved':'Saved');const mark=()=>{drafts.set(item.name,row);saved.textContent='Unsaved';};
  box.append(node('p',item.observed?'Observed in DSH.':'Inventoried or manually added; may depend on the selected preset.'));
  const enabled=node('input');enabled.type='checkbox';enabled.checked=row.enabled!==false;enabled.onchange=()=>{row.enabled=enabled.checked;mark();};const en=node('label');en.append(enabled,' Enable SitRep reporting for this tool (text, speech and tool sound)');box.append(en);
  const text=node('input');text.type='text';text.maxLength=300;text.value=row.text;text.placeholder='Automatic report';text.oninput=()=>{row.text=text.value;mark();};const label=node('label','Report text ');label.append(text);box.append(label);
  const filename=node('input');filename.type='checkbox';filename.checked=row.showFileName;filename.onchange=()=>{row.showFileName=filename.checked;mark();};const fl=node('label');fl.append(filename,' Include recognized filename');box.append(fl);
  const kind=node('select');for(const [v,t]of [['none','None'],['tone','Tone'],['file','Saved sound / preset']]){const opt=node('option',t);opt.value=v;kind.append(opt);}kind.value=row.audio.kind;
  const kl=node('label','Sound ');kl.append(kind);box.append(kl);
  const tone=node('div'),freq=node('input'),duration=node('input');freq.type=duration.type='number';freq.min=200;freq.max=2000;freq.step=10;freq.value=row.audio.frequency||880;duration.min=.05;duration.max=2;duration.step=.05;duration.value=row.audio.duration||.2;
  const hz=node('label','Frequency (Hz) '),seconds=node('label','Duration (seconds) ');hz.append(freq);seconds.append(duration);tone.append(hz,seconds);box.append(tone);
  const files=node('div'),select=node('select'),none=node('option','Choose an uploaded file');none.value='';select.append(none);for(const f of state.files.filter(f=>f.kind==='tool')){const opt=node('option',f.name);opt.value=f.id;select.append(opt);}select.value=row.audio.id||'';
  const fileLabel=node('label','Saved sound ');fileLabel.append(select);const upload=node('input');upload.type='file';upload.accept='.wav,.mp3,.ogg,.m4a,.flac,.aac';const up=node('label','Upload audio file ');up.append(upload);files.append(fileLabel,up);box.append(files);
  const audio=()=>{row.audio=kind.value==='tone'?{kind:'tone',frequency:Number(freq.value),duration:Number(duration.value)}:kind.value==='file'?{kind:'file',id:select.value}:{kind:'none'};tone.hidden=kind.value!=='tone';files.hidden=kind.value!=='file';};audio();
  for(const input of [kind,freq,duration,select])input.onchange=()=>{audio();mark();};
  upload.onchange=()=>void run(async()=>{const file=upload.files[0];if(!file)return;if(file.size>5*1024*1024)throw Error('Maximum 5 MiB per file.');const old=new Set(state.files.map(f=>f.id));state=await polarisSounds('put',{kind:'tool',name:file.name,data:await polarisSoundData(file)});const entry=state.files.find(f=>!old.has(f.id));row.audio={kind:'file',id:entry.id};mark();render();el('status').textContent='File stored. Save the tool row to assign it.';});
  const save=node('button','Save row');save.type='button';save.onclick=()=>void run(async()=>{state=await polarisSounds('toolSettings',{revision:state.revision,tool:row});drafts.delete(item.name);saved.textContent='Saved';el('status').textContent=item.name+' saved.';});
  const preview=node('button','Preview sound');preview.type='button';preview.onclick=()=>{ac??=new AudioContext();const ready=ac.resume();void run(async()=>{await ready;await polarisPlayToolSound(ac,row.audio,state.preferences.volume);el('status').textContent=row.audio.kind==='none'?'This tool is silent.':'Preview finished; Save row stores these settings.';});};
  const reset=node('button','Reset row');reset.type='button';reset.onclick=()=>void run(async()=>{state=await polarisSounds('removeTool',{revision:state.revision,name:item.name});drafts.delete(item.name);render();el('status').textContent=item.name+' reset to defaults.';});
  const remove=node('button','Delete tool row');remove.type='button';remove.onclick=()=>void run(async()=>{if(!confirm('Remove '+item.name+' from SitRep and discard its custom settings? Manual tool detection can restore the row. The DSH tool stays available.'))return;state=await polarisSounds('deleteTool',{revision:state.revision,name:item.name});drafts.delete(item.name);render();el('status').textContent=item.name+' removed from SitRep.';});
  box.append(save,preview,reset,remove,saved);el('rows').append(box);
 }filter();
}
function filter(){const q=el('search').value.toLowerCase();for(const box of el('rows').children)box.hidden=!box.dataset.search.includes(q);}
el('search').oninput=filter;
el('detect').onclick=()=>void run(async()=>{if(drafts.size&&!confirm('Discard unsaved row edits and detect available tools?'))return;state=await polarisSounds('refreshTools',{revision:state.revision});drafts.clear();render();el('status').textContent='Detected '+state.catalog.filter(t=>t.observed).length+' tools from loaded DSH scopes. Available deleted rows were restored with default settings.';});
el('reload').onclick=()=>void run(async()=>{if(drafts.size&&!confirm('Discard unsaved row edits and reload?'))return;state=await polarisSounds('state');drafts.clear();render();el('status').textContent='Loaded saved tool settings.';});
el('add').onsubmit=e=>{e.preventDefault();void run(async()=>{const name=el('newName').value.trim();if(state.catalog.some(t=>t.name===name))throw Error('This tool already has a row. Use Find tool.');state=await polarisSounds('toolSettings',{revision:state.revision,tool:defaults(name)});el('newName').value='';el('search').value=name;render();el('status').textContent='New silent row saved.';});};
window.addEventListener('beforeunload',e=>{if(drafts.size){e.preventDefault();e.returnValue='';}});
el('reload').click();
function renderLibrary(){
 el('library').replaceChildren();
 for(const file of state.files.filter(f=>f.kind==='tool')){
  const row=node('p',file.name+(file.format==='preset'?' · Web preset ':' · Audio file '));
  if(file.format==='preset'){const edit=node('a','Edit');edit.href='/sound-editor?id='+encodeURIComponent(file.id);edit.target='_blank';edit.rel='noopener';row.append(edit,' ');}
  for(const [action,title]of [['rename','Rename'],['duplicate','Duplicate'],['remove','Delete']]){const button=node('button',title);button.type='button';button.onclick=()=>void run(async()=>{
   const value={id:file.id,revision:state.revision};
   if(action==='remove'){if(!confirm('Delete '+file.name+' from the sound library?'))return;}
   else{value.name=prompt(title+' sound',file.name+(action==='duplicate'?' copy':''));if(value.name===null)return;}
   state=await polarisSounds(action,value);render();el('status').textContent=title+' saved.';
  });row.append(button);}
  const preview=node('button','Preview');preview.type='button';preview.onclick=()=>{ac??=new AudioContext();const ready=ac.resume();void run(async()=>{await ready;await polarisPlayToolSound(ac,{kind:'file',id:file.id},state.preferences.volume);el('status').textContent='Preview finished.';});};row.append(preview);el('library').append(row);
 }
}
el('newSound').onclick=()=>void run(async()=>{const name=prompt('New sound name','New sound');if(name===null)return;state=await polarisSounds('newPreset',{revision:state.revision,name});render();el('status').textContent='Default pattern copied. Click Edit to change it.';});
