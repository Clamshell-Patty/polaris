let state;
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;};
const levels=[['off','Off'],['ask','Ask'],['say','Say first'],['act_tell','Act + tell'],['act_quiet','Quietly']];
const levelName=v=>(levels.find(l=>l[0]===v)||[v,v])[1];
async function load(){try{const res=await fetch('/api/trust');if(!res.ok)throw Error((await res.json()).error);state=await res.json();render();$('status').textContent='Loaded';}catch(e){$('status').textContent=e.message;}}
async function save(value,button){button.disabled=true;try{const res=await fetch('/api/trust',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...value,revision:state.revision})});const result=await res.json();if(!res.ok)throw Error(result.error);state=result;render();$('status').textContent='Saved';}catch(e){$('status').textContent=e.message;button.disabled=false;}}
function statusChip(row){
 if(row.locked)return el('span','Locked off','chip err');
 if(row.level==='off')return el('span','Off','chip off');
 if(row.eligible)return el('span','Eligible','chip rdy');
 return el('span',levelName(row.level),'chip cau');}
function why(row){
 const p=el('div',undefined,'why');
 if(row.locked){p.textContent='Locked. Unlocking is a deliberate edit of the private settings file.';return p;}
 if(row.level==='off'){p.textContent='Off stays off until you raise it.';return p;}
 if(row.eligible){p.append(el('b','Eligible'),' · '+row.last20Hits+'/20 · you may raise it to Say first.');return p;}
 p.textContent=row.blindScored<20?(20-row.blindScored)+' more blind guesses before it can be eligible.':row.last20Hits+' of the last 20 right · needs 17.';
 return p;}
function card(row,i){
 const box=el('div',undefined,'sta'),inn=el('div',undefined,'in');box.append(inn);box.dataset.area=row.area;
 const k=el('div',undefined,'k');k.append(el('span','Area '+(i+1)),statusChip(row));inn.append(k,el('div',row.area,'t'));
 inn.append(el('div','Level','lab'));
 const seg=el('div',undefined,'seg');seg.setAttribute('role','group');seg.setAttribute('aria-label',row.area+' level');
 const button=el('button','Save');button.disabled=true;let pick=row.level;
 for(const [value,label] of levels){
  const b=el('button',label,value===row.level?'on':'');b.type='button';
  b.disabled=!state.enabled||row.locked||value.startsWith('act_')||value==='say'&&!row.eligible&&row.level!=='say';
  if(value.startsWith('act_'))b.title='Not built';
  b.addEventListener('click',()=>{pick=value;seg.querySelectorAll('button').forEach(x=>x.classList.remove('pend'));
   const changed=value!==row.level;if(changed)b.classList.add('pend');button.disabled=!changed;button.classList.toggle('dirty',changed);});
  seg.append(b);}
 inn.append(seg);
 const r1=el('div',undefined,'drow');r1.append(el('span','Blind hits / scored'),el('i',row.blindHits+' / '+row.blindScored));
 const r2=el('div',undefined,'drow');r2.append(el('span','Last 20 blind'),el('i',row.blindScored>=20?row.last20Hits+' / 20':'—'));
 const m=el('div',undefined,'meter'+(row.eligible?' g':''));const fill=el('i');fill.style.width=Math.min(100,(row.blindScored>=20?row.last20Hits:row.blindScored)/20*100)+'%';m.append(fill,el('u'));
 const r3=el('div',undefined,'drow');r3.append(el('span','Shown before answering'),el('i',row.visibleHits+' / '+row.visibleScored));
 inn.append(r1,r2,m,r3);
 const d=row.drafts,total=d.used+d.edited+d.rejected+d.pending;
 const r4=el('div',undefined,'drow');r4.append(el('span','Draft answers'),el('i',d.usedUnchangedRate===null?'—':Math.round(d.usedUnchangedRate*100)+'% used as is'));inn.append(r4);
 if(total){const s=el('div',undefined,'stack');for(const [c,n] of [['u',d.used],['e',d.edited],['r',d.rejected],['p',d.pending]])if(n){const x=el('i',undefined,c);x.style.flex=n;s.append(x);}
  const lg=el('div',undefined,'legend');for(const [n,l] of [[d.used,'used'],[d.edited,'edited'],[d.rejected,'rejected'],[d.pending,'pending']]){const sp=el('span');sp.append(el('b',String(n)),' '+l);lg.append(sp);}
  inn.append(s,lg);}
 inn.append(why(row));
 button.addEventListener('click',()=>save({action:'level',area:row.area,level:pick},button));
 const sr=el('div',undefined,'saverow');sr.append(button);inn.append(sr);
 return box;}
function render(){
 $('enabled').textContent=state.enabled?'Trust controls enabled. Locked areas can only be unlocked by deliberately editing private settings.':'Trust controls are disabled in private settings. Existing prediction behavior is unchanged.';
 $('notices').replaceChildren(...state.notices.map(n=>{const p=el('div',undefined,'notice');p.append(el('span','Notice','chip cau'),el('span',n.text));return p;}));
 $('areas').replaceChildren(...state.areas.map(card));
 const recs=$('records');recs.replaceChildren();
 if(!state.records.length)recs.append(el('div','No question records yet.','empty'));
 for(const row of state.records){
  const div=el('div',undefined,'record'),q=el('div',row.question,'q');q.append(el('small',row.at+' · '+(row.blind?'Blind':'Shown before answer')));
  const res=el('div');res.append(el('span',row.scored?(row.correct?'Hit':'Miss'):'Unscored',row.scored?(row.correct?'chip rdy':'chip err'):'chip off'));
  const select=el('select');select.setAttribute('aria-label','Area for '+row.question);
  if(!row.assigned){const o=el('option','Unassigned: '+row.originalArea);o.value='';o.disabled=true;o.selected=true;select.append(o);}
  for(const area of state.areas){const o=el('option',area.area);o.value=area.area;select.append(o);}if(row.assigned)select.value=row.area;
  select.disabled=!state.enabled;
  const button=el('button','Save area');button.disabled=true;
  select.addEventListener('change',()=>{const changed=select.value&&(!row.assigned||select.value!==row.area);button.disabled=!changed||!state.enabled;button.classList.toggle('dirty',!!changed);});
  button.addEventListener('click',()=>save({action:'area',id:row.id,area:select.value},button));
  div.append(q,res,select,button);recs.append(div);}
 $('recCount').textContent=state.records.filter(r=>!r.assigned).length+' unassigned';}
$('reload').addEventListener('click',load);load();
