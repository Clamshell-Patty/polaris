const by=id=>document.getElementById(id),languages={ja:'Japanese',en:'English',zh:'Chinese'},emotions=['neutral','shy','request','dissatisfied','surprised'];
let outputDevices=[];let current=null,catalog=[],dirty=false,busy=false,online=false;
async function request(action,value){const r=await fetch('/api/speech',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,value})});const s=await r.json();if(!r.ok)throw Error(s.error||'Speech request failed.');return s;}
function option(select,value,label){const o=document.createElement('option');o.value=value;o.textContent=label;select.append(o);}
function setDirty(value){dirty=value;by('dirty').textContent=value?'Unsaved changes':'Saved';controls();}
function controls(){by('save').disabled=busy||!online;by('reload').disabled=busy||!online;document.querySelectorAll('[data-action]').forEach(b=>{b.disabled=busy||!online||(b.dataset.action==='audition'&&(dirty||!current?.enabled));});}
function mappings(language,profile){
 const voice=catalog.find(v=>v.id===profile.voice);
 for(const emotion of emotions){const select=by(language+'-'+emotion);select.replaceChildren();if(emotion!=='neutral')option(select,'','Use Neutral');for(const sample of voice?.samples??[])option(select,sample.id,sample.label);select.value=profile.emotions[emotion]||'';}
}
function profiles(settings){
 by('profiles').replaceChildren();
 for(const [language,label] of Object.entries(languages)){
  const group=document.createElement('fieldset'),legend=document.createElement('legend');legend.textContent=label;group.append(legend);
  const voice=document.createElement('select');voice.id=language+'-voice';for(const v of catalog)option(voice,v.id,v.label);voice.value=settings.profiles[language].voice;
  const field=document.createElement('label');field.append('Voice ',voice);group.append(field);
  for(const emotion of emotions){const label=document.createElement('label'),select=document.createElement('select');select.id=language+'-'+emotion;label.append(emotion+' ',select);group.append(label);const button=document.createElement('button');button.type='button';button.textContent='Audition '+emotion;button.dataset.action='audition';button.dataset.language=language;button.dataset.emotion=emotion;group.append(button);}
  by('profiles').append(group);mappings(language,settings.profiles[language]);
  voice.onchange=()=>{const next=catalog.find(v=>v.id===voice.value);mappings(language,{voice:voice.value,emotions:{neutral:next.samples[0].id}});setDirty(true);};
 }
}
function renderSettings(s){
 current=s.settings;catalog=s.catalog;
 for(const k of ['enabled','muted'])by(k).checked=current[k];
 for(const k of ['language','volume','idleMinutes','threads','progressInstructions'])by(k).value=current[k];
 by('exportFolders').value=current.exportFolders.join('\n');const output=by('outputDevice');output.replaceChildren();option(output,'','System default');for(const d of outputDevices)option(output,d.deviceId,d.label);if(current.outputDevice&&!outputDevices.some(d=>d.deviceId===current.outputDevice))option(output,current.outputDevice,'Saved DSH browser output');output.value=current.outputDevice;
 profiles(current);by('settings').hidden=false;setDirty(false);
}
function renderRuntime(s){
 by('runtime').hidden=false;by('engine').textContent='Engine: '+s.runtime.phase+'. '+(s.runtime.detail||'')+' Pending audio: '+((s.storageBytes||0)/1048576).toFixed(1)+' MiB.'+(s.paused?' Queue paused.':'');
 const jobs=by('jobs');jobs.replaceChildren();if(!s.jobs?.length){jobs.textContent='No speech jobs.';return;}
 for(const job of [...s.jobs].reverse()){
  const row=document.createElement('article');row.className='job';const title=document.createElement('div');title.textContent=[job.kind,job.binding?.language,job.binding?.emotion,job.phase].filter(Boolean).join(' · ');row.append(title);
  for(const value of [job.detail,job.savedPath])if(value){const p=document.createElement('p');p.textContent=value;row.append(p);}
  for(const [action,label] of [['cancel','Cancel'],['replay','Replay once']])if(action==='cancel'?!['completed','cancelled','failed'].includes(job.phase):job.phase==='uncertain'){const b=document.createElement('button');b.type='button';b.textContent=label;b.dataset.action=action;b.dataset.id=job.id;row.append(b);}
  jobs.append(row);
 }
}
function draft(){const value=structuredClone(current);for(const k of ['enabled','muted'])value[k]=by(k).checked;for(const k of ['language','outputDevice','progressInstructions'])value[k]=by(k).value;for(const k of ['volume','idleMinutes','threads'])value[k]=Number(by(k).value);value.exportFolders=by('exportFolders').value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);for(const language of Object.keys(languages))value.profiles[language]={voice:by(language+'-voice').value,emotions:Object.fromEntries(emotions.map(e=>[e,by(language+'-'+e).value]))};return value;}
async function run(fn){if(busy)return;busy=true;controls();try{await fn();}catch(e){by('status').textContent=e.message;}finally{busy=false;controls();}}
by('settings').addEventListener('input',()=>setDirty(true));by('settings').addEventListener('change',()=>setDirty(true));
by('settings').onsubmit=e=>{e.preventDefault();void run(async()=>{if(!dirty){by('status').textContent='No changes to save.';return;}const s=await request('settings',draft());renderSettings(s);renderRuntime(s);by('status').textContent='Saved through DSH.';});};
by('reload').onclick=()=>{if(dirty&&!confirm('Discard unsaved speech settings and reload?'))return;void run(async()=>{const s=await request('state');renderSettings(s);renderRuntime(s);by('status').textContent='Saved settings reloaded.';});};
document.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(!b||b.disabled)return;void run(async()=>{const action=b.dataset.action;await request(action,action==='audition'?{language:b.dataset.language,emotion:b.dataset.emotion}:{id:b.dataset.id});const s=await request('state');renderRuntime(s);by('status').textContent=action==='audition'?'Audition queued for the DSH playback browser.':'Speech action completed.';});});
async function refresh(){try{if(!busy){const s=await request('state');online=true;if(!current||(!dirty&&current.revision!==s.settings.revision))renderSettings(s);renderRuntime(s);if(dirty&&current.revision!==s.settings.revision)by('status').textContent='Settings changed in DSH. Reload saved settings before saving your draft.';else if(!dirty)by('status').textContent='Connected automatically to DSH.';controls();}}catch(e){online=false;by('status').textContent=e.message;controls();}setTimeout(refresh,3000);}refresh();

async function integrationRequest(action,value){const r=await fetch('/api/integration',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,value})});const s=await r.json();if(!r.ok)throw Error(s.error);return s;}
async function reportLoad(){try{const s=await integrationRequest('state');outputDevices=s.devices||[];if(current&&!dirty)renderSettings({settings:current,catalog});if(s.report){by('reports').hidden=false;by('reportEnabled').checked=s.report.enabled??true;by('reportMode').value=s.report.mode??'auto';by('reportLength').value=s.report.maxCharacters??120;}}catch(e){by('reportStatus').textContent=e.message;}}
by('reports').onsubmit=async e=>{e.preventDefault();try{await integrationRequest('report',{enabled:by('reportEnabled').checked,mode:by('reportMode').value,maxCharacters:Number(by('reportLength').value)});by('reportStatus').textContent='Report settings saved.';}catch(e){by('reportStatus').textContent=e.message;}};
by('reload').addEventListener('click',reportLoad);void reportLoad();
