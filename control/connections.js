const stateLabel=value=>({Healthy:'RDY',Reachable:'STBY'}[value]??value);
const cards=document.getElementById('cards'),message=document.getElementById('message');let busy=false;
const actions={router:[['StartRouter','Start / check'],['StopRouter','Stop']],snowluma:[['CheckSnowLuma','Start / check SnowLuma'],['StopSnowLuma','Stop SnowLuma']],blender:[['openBlender','Open Blender'],['stopBlender','Stop Blender']],pet:[['showPet','Open / recover pet'],['restartPet','Restart pet'],['stopPet','Stop pet']],phone:[['startPhone','Enable phone access'],['stopPhone','Stop phone access'],['pairPhone','Pair phone / QR']]};
const progress={StartRouter:'Starting / checking QQ connection…',StopRouter:'Stopping QQ connection…',CheckSnowLuma:'Starting / checking QQ transport…',StopSnowLuma:'Stopping QQ transport…',startPhone:'Enabling phone access…',stopPhone:'Stopping phone access…',pairPhone:'Opening phone pairing window…'};
const completed={StartRouter:'QQ connection started / checked.',StopRouter:'QQ connection stopped.',CheckSnowLuma:'QQ transport started / checked. Delivery has not been checked.',StopSnowLuma:'QQ transport stopped.',startPhone:'Phone access enabled. Result is also in Console → Phone connection.',stopPhone:'Phone access stopped. Result is also in Console → Phone connection.',pairPhone:'Phone pairing window opened.'};
const labels={router:'QQ Router',snowluma:'SnowLuma / QQ',blender:'Blender',pet:'DSH pet',phone:'Phone helper'};
async function refresh(){const r=await fetch('/api/connections');if(!r.ok)throw Error('Connection status unavailable');const data=await r.json();cards.replaceChildren();
 const extra=data.extra||[],buttons={...actions,...Object.fromEntries(extra.map(item=>[item.id,[[item.id,item.readLabel],[item.toolsAction,item.toolsLabel]]]))};
 const titles={...labels,...Object.fromEntries(extra.map(item=>[item.id,item.label]))};
 for(const key of (location.hash==='#snowluma'?['snowluma']:Object.keys(buttons))){const s=data[key]||{state:'',detail:'Existing Launchpad controls'},section=document.createElement('section'),title=document.createElement('h2'),detail=document.createElement('p');title.textContent=titles[key]+' / '+stateLabel(s.state);title.title=s.state;detail.textContent=key==='router'?(s.state==='Healthy'?'Connected to QQ.':s.detail):key==='snowluma'&&s.state==='Reachable'?'QQ transport is running (STBY). Delivery has not been checked.':s.detail;section.append(title,detail);if(typeof s.preference==='boolean'){const choice=document.createElement('p');choice.textContent='Saved preference: '+(s.preference?'enabled':'disabled')+' (separate from current state)';section.append(choice);}
  if(s.checkedAt){const time=document.createElement('p');time.textContent='Checked '+new Date(s.checkedAt).toLocaleString();section.append(time);}
  if(s.reading?.metrics){for(const m of s.reading.metrics){const p=document.createElement('p');p.textContent=m.measurement+': '+(m.reading?.value??'unavailable')+' '+(m.unit??'')+' · '+(m.measured_at_local??m.measured_at_utc??'time unavailable')+' · age '+(m.measured_at_utc?Math.max(0,(Date.now()-Date.parse(m.measured_at_utc))/60000).toFixed(1):(m.age_minutes??'?'))+' min'+(m.averaging_seconds?' · average '+(m.averaging_seconds/3600)+' h':'');section.append(p);}}
  if(s.missing?.length){const p=document.createElement('p');p.textContent=s.missing.join(', ');section.append(p);}
  for(const [action,label]of buttons[key]){const b=document.createElement('button');b.textContent=label;b.disabled=busy||data.busy;b.onclick=()=>run(action);section.append(b);}cards.append(section);
 }
}
async function run(action){const stop=['StopRouter','StopSnowLuma','stopBlender','stopPet','restartPet','stopPhone','restartDsh'].includes(action);if(stop&&!confirm(action==='stopBlender'?'Close Blender? Unsaved work may be lost.':'Interrupt this component?'))return;busy=true;document.querySelectorAll('#cards button, #refresh').forEach(b=>b.disabled=true);message.textContent=progress[action]||'Running component action…';try{const r=await fetch('/api/connections',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,confirmInterrupt:stop})});const s=await r.json();if(!r.ok)throw Error(s.error);message.textContent=s.status==='completed'?(completed[action]||'Completed.'):s.requestId?'Request submitted. Check this component for its result.':'Completed.';}catch(e){message.textContent=e.message;}finally{busy=false;document.getElementById('refresh').disabled=false;await refresh();}}
document.getElementById('refresh').onclick=()=>refresh().catch(e=>message.textContent=e.message);refresh().catch(e=>message.textContent=e.message);

const reviewer = document.getElementById('qq-review');
const modelChoice = document.getElementById('qq-review-choice');
const serverAddress = document.getElementById('qq-owner-server');
const saveReviewer = document.getElementById('qq-review-save');
const reviewStatus = document.getElementById('qq-review-status');
reviewer.hidden = location.hash === '#snowluma';
async function loadReviewModels(){
 modelChoice.disabled = saveReviewer.disabled = true;
 reviewStatus.textContent = 'Loading DSH models…';
 try {
  const response = await fetch('/api/qq-review-model');
  if(response.status === 404) throw Error('Open these settings after the next normal start of Polaris Control.');
  const data = await response.json();
  if(!response.ok) throw Error(data.error);
  modelChoice.replaceChildren(new Option('Same as reply model', 'null'));
  for(const {provider, model, label} of data.models) modelChoice.add(new Option(label, JSON.stringify({provider,model})));
  const saved = JSON.stringify(data.override);
  if(data.override && !Array.from(modelChoice.options).some(o=>o.value===saved)){
   const missing = new Option(data.override.provider+' / '+data.override.model+' (unavailable)',saved);
   missing.disabled = true; modelChoice.add(missing);
  }
  modelChoice.value = saved;
  serverAddress.value = data.serverOrigin;
  modelChoice.disabled = saveReviewer.disabled = false;
  reviewStatus.textContent = '';
 } catch(error){reviewStatus.textContent = error.message || 'Could not load settings.';}
}
reviewer.addEventListener('toggle',()=>{if(reviewer.open)void loadReviewModels();});
saveReviewer.addEventListener('click', async ()=>{
 saveReviewer.disabled = modelChoice.disabled = true;
 try {
  const response = await fetch('/api/qq-review-model',{method:'PUT',headers:{'content-type':'application/json'},
   body:JSON.stringify({override:JSON.parse(modelChoice.value),serverOrigin:serverAddress.value.trim()})});
  const data=await response.json();
  if(!response.ok)throw Error(data.error);
  serverAddress.value=data.serverOrigin;
  reviewStatus.textContent='Saved. Applies to the next review.';
 } catch(error){reviewStatus.textContent=error.message || 'Could not save settings.';}
 finally{saveReviewer.disabled=modelChoice.disabled=false;}
});

const hoursPanel = document.getElementById('qq-hours');
const hoursFields = document.getElementById('qq-hours-fields');
const hoursRows = document.getElementById('qq-hours-rows');
const hoursSave = document.getElementById('qq-hours-save');
const hoursStatus = document.getElementById('qq-hours-status');
hoursPanel.hidden = location.hash === '#snowluma';
let hoursRevision, sharedRow, groupRows = [], hoursBusy = false;

function hoursRow(title, hours, isGroup) {
 const row = document.createElement('div');
 row.className = 'actions session';
 const label = document.createElement('strong');
 label.textContent = title;
 const select = document.createElement('select');
 select.setAttribute('aria-label', title + ' hours');
 for (const [value, text] of [['default','Default hours'],['always','Always on'],['custom','Custom']])
  select.add(new Option(text, value));
 select.value = typeof hours === 'string' ? hours : 'custom';
 const times = document.createElement('span');
 const inputs = ['start','end'].map(key => {
  const input = document.createElement('input');
  input.type = 'time';
  input.setAttribute('aria-label', title + ' ' + key);
  input.value = hours?.[key] || '';
  return input;
 });
 times.append(inputs[0], ' to ', inputs[1]);
 const hint = document.createElement('small');
 const error = document.createElement('span');
 error.setAttribute('role','alert');
 row.append(label);
 if (isGroup) row.append(select);
 row.append(times, hint, error);
 hoursRows.append(row);
 const range = () => inputs.map(input => input.value).join('-');
 const value = () => isGroup && select.value !== 'custom' ? select.value : range();
 const initial = value();
 function update() {
  const custom = !isGroup || select.value === 'custom';
  times.hidden = !custom;
  hint.textContent = custom ? '' : select.value === 'always' ? 'Answers at any time' : sharedRow.range().replace('-', ' to ');
  let message = '';
  if (custom && inputs.some(input => !input.value)) message = 'Enter both a start and an end time.';
  else if (custom && inputs[0].value === inputs[1].value) message = 'Start and end must differ.';
  error.textContent = message;
  for (const input of inputs) input.setAttribute('aria-invalid', String(Boolean(message)));
  return !message;
 }
 return {range, value, initial, update};
}

function checkHours() {
 const rows = [sharedRow, ...groupRows];
 const valid = rows.map(row => row.update()).every(Boolean);
 const dirty = rows.some(row => row.value() !== row.initial);
 hoursSave.classList.toggle('dirty', dirty);
 hoursSave.disabled = hoursBusy || !dirty;
 return valid;
}

function renderHours(data) {
 hoursRevision = data.revision;
 hoursRows.replaceChildren();
 sharedRow = hoursRow('Default hours (' + data.timeZone + ')', data.shared, false);
 groupRows = data.groups.map(group => {
  const row = hoursRow((group.name || group.id) + ' · Tier ' + group.tier, group.hours, true);
  row.id = group.id;
  row.name = group.name;
  return row;
 });
 checkHours();
}

async function loadHours() {
 hoursBusy = hoursFields.disabled = true;
 hoursStatus.textContent = 'Loading hours…';
 try {
  const response = await fetch('/api/qq-group-hours');
  if (response.status === 404) throw Error('QQ group hours will be available after Polaris Control restarts.');
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  renderHours(data);
  hoursFields.disabled = false;
  hoursStatus.textContent = '';
 } catch (error) { hoursStatus.textContent = error.message; }
 finally { hoursBusy = false; }
}
hoursPanel.addEventListener('toggle', () => {
 if (hoursPanel.open && !hoursBusy) void loadHours();
});
function hoursEdited() {
 hoursStatus.textContent = '';
 checkHours();
}
hoursFields.addEventListener('input', hoursEdited);
hoursFields.addEventListener('change', hoursEdited);
hoursSave.addEventListener('click', async () => {
 if (hoursBusy || !checkHours() || hoursSave.disabled) return;
 hoursBusy = hoursFields.disabled = true;
 const groups = Object.fromEntries(groupRows.filter(row => row.value() !== row.initial).map(row => [row.id, row.value()]));
 try {
  const response = await fetch('/api/qq-group-hours', {method:'PUT', headers:{'content-type':'application/json'},
   body:JSON.stringify({revision:hoursRevision, shared:sharedRow.value(), groups})});
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  const names = new Map(groupRows.map(row => [row.id, row.name]));
  for (const group of data.groups) group.name = names.get(group.id);
  renderHours(data);
  hoursStatus.textContent = 'Saved.';
 } catch (error) { hoursStatus.textContent = error.message; }
 finally { hoursBusy = hoursFields.disabled = false; checkHours(); }
});
