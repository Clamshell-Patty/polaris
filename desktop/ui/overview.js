(()=>{
 // One station card per service; the card body is both the old tile (state, detail) and the old detail cell (rows, buttons).
 const tiles=[...document.querySelectorAll('#deck .stations > .sta > .in')],cells=tiles;
 const keys=['dsh','strata','cmps','ppis','sitrep','datalink'];
 let checking=false,lastCheck=0,lastManual=null;const statusButtons=[];
 const checkLabel=()=>lastCheck?'Last check '+new Date(lastCheck).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false}):'Check status';
 function checkControls(value){checking=value;for(const b of [document.getElementById('checkStatus'),...statusButtons])if(b){b.disabled=value;if(value)b.classList.add('checking');else b.classList.remove('checking');}}
 window.polarisCheckingStatus=()=>checkControls(true);
 window.polarisStatusChecked=error=>{checkControls(false);if(!error)lastCheck=Date.now();for(const b of [document.getElementById('checkStatus'),...statusButtons])if(b)b.title=checkLabel()+(error?'; check failed: '+error:'');};
 function requestStatusCheck(){if(checking)return;checkControls(true);window.chrome.webview.postMessage('refresh-status');}
 const stateLabel=value=>({Healthy:'RDY',Reachable:'STBY'}[value]??value);
 const color={Healthy:'rdy',Off:'off',Starting:'cau',Reachable:'cau',Failed:'err',RDY:'rdy',CAUTION:'cau',ERROR:'err'};
 function indicator(node,value,title){if(!node)return;node.textContent=stateLabel(value);node.className=(node.dataset?.base?node.dataset.base+' ':'')+(color[value]||'cau');node.title=(value?value+' — ':'')+(title||'');node.style.color=(value==='Healthy'||value==='RDY')?'#3ddc84':value==='Off'?'white':(value==='Failed'||value==='ERROR')?'#ef5350':'#e5c547';}
 function rows(index){return [...cells[index].querySelectorAll('.drow')];}
 function row(index,name,value,tip){const r=rows(index).find(x=>x.firstElementChild?.textContent.trim().toLowerCase()===name.toLowerCase());if(!r)return;const v=r.lastElementChild;if(v===r.firstElementChild)return;v.textContent=value??'—';v.title=tip||'';if(Object.hasOwn(color,value))indicator(v,value,tip);}
 const notes=cells.map(cell=>{const box=document.createElement('div');box.style.cssText='margin-top:12px;padding:10px;border:1px solid #665a30;background:#14120b;color:#d9c775;font:12px/1.55 system-ui;white-space:pre-line;overflow-wrap:anywhere';cell.appendChild(box);return box;});
 function explain(data,valid){
  const messages=keys.map(()=>[]);
  if(!valid)for(const values of messages)values.push('Failed — no recent overview sample from Control. Check the Console.');
  else{
   for(const [index,key]of [[0,'dsh'],[1,'strata'],[3,'ppis'],[4,'sitrep'],[5,'datalink']])if(!['Healthy','Off'].includes(data[key]?.state))messages[index].push(stateLabel(data[key]?.state||'Failed')+' — '+(data[key]?.detail||'Observation unavailable.'));
   if(data.cmps.state!=='RDY')messages[2].push(data.cmps.detail);
   for(const [label,key]of [['Docker','docker'],['MongoDB','mongo'],['Memory','memory'],['Assembly','assembly'],['Embeddings','embeddings']])if(!['Healthy','Off'].includes(data.ppis[key]))messages[3].push(label+': '+stateLabel(data.ppis[key])+' — inspect its existing Console.');
   messages[1].push('Current provider: '+(data.provider||'Strata')+'. Saved next-start choice: '+(data.preferences?.backend||'unavailable')+'.');
   messages[4].push(data.sitrep.ttsDetail||'Speech capability observation unavailable; activation/playback is not proven.');
   for(const key of [...(data.datalink.extra??[]).map(row=>row.id),'router','snowluma','blender','pet']){const item=data.datalink[key];if(item&&!['Healthy','Off'].includes(item.state))messages[5].push(key+': '+stateLabel(item.state)+' — '+item.detail);}
   messages[5].push('Saved phone preference: '+(data.preferences?.phone===true?'enabled':data.preferences?.phone===false?'disabled':'unavailable')+'. This does not prove a running connection.');
  }
  messages.forEach((items,index)=>{notes[index].hidden=!items.length;notes[index].style.borderColor=valid&&data[keys[index]]?.state==='Failed'?'#914444':'#665a30';notes[index].textContent=items.join('\n\n');});
 }
 window.polarisOverview=data=>{
  if(data.available&&data.manualStatus&&data.checkedAt)lastManual=data;else if(lastManual&&(!data.available||data.manualStatus&&!data.checkedAt))data=lastManual;
  const valid=data.available&&(data.manualStatus||Date.now()-data.sampledAt<20000);
  if(valid&&data.manualStatus&&data.checkedAt){lastCheck=data.checkedAt;if(!checking){const b=document.getElementById('checkStatus');if(b)b.title=checkLabel();}}
  explain(data,valid);
  for(let i=0;i<keys.length;i++){
   const item=valid?data[keys[i]]:null;
   indicator(tiles[i].querySelector('.chip'),item?.state||(i===2?'CAUTION':'Failed'),item?.detail||'Status unavailable');
   tiles[i].parentElement?.classList?.toggle('fail',!!valid&&item?.state==='Failed');
   tiles[i].querySelector('.s').textContent=(valid&&data.manualStatus?checkLabel()+' · ':'')+(item?.detail||'Status unavailable');
   for(const r of rows(i)){if(r.children.length>1&&r.firstElementChild.textContent.trim()!=='PORT')r.lastElementChild.textContent='—';}
   const action=cells[i].querySelector('.dbtns button');if(action){const up=item?.state==='Healthy';action.textContent=up?'Running':'Start';action.className=up?'g':'y';}
  }
  const plugins=document.getElementById('pluginStatus');if(plugins)plugins.textContent=valid?['Polaris: '+(data.versions?.polaris??'—'),'Control: '+(data.versions?.control??'—'),'CMPS: '+data.cmps.state,'Role: '+(data.cmps.role||'—'),'Persona: '+(data.cmps.persona||'—'),'Roles: '+(data.cmps.roles??'—')+' / Personas: '+(data.cmps.personas??'—'),'PPIS: '+stateLabel(data.ppis.state),'SITREP: '+stateLabel(data.sitrep.state),'TTS: '+stateLabel(data.sitrep.tts||'—')].join('\n'):'Component status unavailable.';
  if(plugins)plugins.style.whiteSpace='pre-line';
  // Sidebar BUILD line shows the real Polaris revision.
  const build=document.getElementById('buildRev');if(build)build.textContent=valid&&data.versions?.polaris?data.versions.polaris:'—';
  if(valid){
   row(0,'Version',data.dsh.version);row(0,'DSH Service',data.dsh.state,data.dsh.detail);
   row(1,'LM Studio Server',data.lmStudio?.state,data.lmStudio?.detail);
   row(1,'Model',data.strata.detail);const providerLabel=rows(1).find(r=>/^(STRATA|LM Studio) Service$/i.test(r.firstElementChild.textContent.trim()));if(providerLabel)providerLabel.firstElementChild.textContent=(data.provider||'Strata')+' Service';row(1,(data.provider||'Strata')+' Service',data.strata.state);const providerTile=tiles[1].querySelector('.t');if(providerTile)providerTile.textContent=data.provider||'Strata';
   const c=data.cmps;tiles[2].querySelector('.s').textContent=c.roles===undefined?c.detail:`Roles: ${c.roles} · Personas: ${c.personas}`;
   row(2,'Version',c.version);row(2,'CMPS PROFILE',c.state,'Saved configuration; per-session overrides may differ');row(2,'Mission',c.role);row(2,'Persona',c.persona);row(2,'Persona Length',c.level);
   row(3,'Version',data.ppis.version);
   for(const [name,key] of [['Docker','docker'],['MongoDB','mongo'],['PPIS Assembler','assembly'],['PPIS Memory','memory'],['PPIS Embedding','embeddings']])row(3,name,data.ppis[key],key==='assembly'?data.ppis.assemblyDetail:key==='mongo'?'Verified by Memory database health':'');
   document.querySelector('.hero .meta p').textContent=c.role?`Saved persona ${c.persona}. Role ${c.role}. Level ${c.level}. Session overrides may differ.`:'Saved CMPS configuration unavailable.';
  }else document.querySelector('.hero .meta p').textContent='Saved CMPS configuration unavailable.';
  // Unwired capabilities remain explicitly unknown, never decorative ready/off signals.
  for(const r of [...cells[4].querySelectorAll('.srow'),...cells[5].querySelectorAll('.srow')])indicator(r.lastElementChild,'Failed','Observation not connected');
  if(valid){row(4,'SITREP Service',data.sitrep.state,data.sitrep.detail);row(4,'Version',data.sitrep.version);row(4,'Language',data.sitrep.language);const tts=[...cells[4].querySelectorAll('.srow')].find(r=>r.firstElementChild.textContent.trim()==='TTS');if(tts)indicator(tts.lastElementChild,data.sitrep.tts||'Failed',data.sitrep.ttsDetail);}
  for(const r of cells[5].querySelectorAll('[data-extra-connection]'))r.remove();
  if(valid){
   const anchor=cells[5].querySelector('.srow');
   for(const item of data.datalink.extra??[]){
    const line=document.createElement('div'),label=document.createElement('span'),value=document.createElement('i');
    line.className='row drow srow';line.dataset.extraConnection=item.id;label.textContent=item.label;line.append(label,value);
    anchor?.before(line);const observation=data.datalink[item.id];indicator(value,observation?.state||'Failed',observation?.detail);
   }
  }
  if(valid)for(const r of cells[5].querySelectorAll('.srow')){const k={'QQ Router':'router','SnowLuma':'snowluma','Blender':'blender'}[r.firstElementChild.textContent.trim()];if(k){const s=data.datalink[k];indicator(r.lastElementChild,s?.state||'Failed',s?.detail);}}
  const phone=[...cells[5].querySelectorAll('.srow')].find(r=>r.firstElementChild.textContent.trim().toUpperCase()==='PHONE PAIRING');
  if(phone)indicator(phone.lastElementChild,valid?data.datalink.phone||'Failed':'Failed',valid?data.datalink.phoneDetail:'Status unavailable');
 };
 window.polarisOverview({available:false});
 window.polarisBindOverview=()=>{
  const checkButton=document.getElementById('checkStatus');if(checkButton)checkButton.onclick=requestStatusCheck;
  const group=cells[0].querySelector('.dbtns');
  if(!document.getElementById('dsh-restart'))for(const [id,label,command]of [['dsh-restart','Restart DSH','restart-dsh'],['model-memories','Model memories','model-memories']]){const b=document.createElement('button');b.id=id;b.textContent=label;group.appendChild(b);}
  for(const [id,command]of [['dsh-restart','restart-dsh'],['model-memories','model-memories']]){const b=document.getElementById(id);b.disabled=false;b.onclick=()=>window.chrome.webview.postMessage(command);}

  for(const [i,page]of [[4,'sitrep'],[5,'connections']]){const b=cells[i].querySelector('.btn-open');b.disabled=false;b.onclick=()=>showPage(page);}
  document.querySelectorAll('.btn-settings').forEach(b=>{b.disabled=false;b.title='Saved launch choices';b.onclick=()=>window.chrome.webview.postMessage('launch-config');});
  for(const [index,commands] of [[0,['start-dsh','stop-dsh','refresh-status',null]],[1,['start-strata','stop-strata','refresh-status',null]],[3,['start-ppis','stop-ppis','refresh-status','open-ppis',null,'restart-embeddings']]]){
   const buttons=cells[index].querySelectorAll('.dbtns button');
   commands.forEach((command,i)=>{const b=buttons[i];if(!command)return;b.disabled=false;b.title='Use existing component controls';if(command==='refresh-status'){if(!statusButtons.includes(b))statusButtons.push(b);b.onclick=requestStatusCheck;}else b.onclick=()=>window.chrome.webview.postMessage(command);});
  }

  // Console buttons on the DSH and Strata cards open the right-panel console.
  for(const i of [0,1]){const b=cells[i].querySelectorAll('.dbtns button')[3];if(b){b.disabled=false;b.title='Show the console';b.onclick=()=>{if(typeof switchPane==='function')switchPane('console');};}}

  for(const [i,command] of [[0,'open-dsh'],[1,'open-strata'],[2,'open-cmps'],[3,'open-ppis']]){
   const b=cells[i].querySelector('.btn-open');b.disabled=false;b.title='Open live controls';b.onclick=()=>window.chrome.webview.postMessage(command);
  }
 };
})();
