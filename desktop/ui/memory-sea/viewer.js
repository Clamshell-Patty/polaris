/* Local owner snapshot only; no fetch, backend token, or write operation. */
const data = window.PPIS_SNAPSHOT;
const view = document.body.dataset.view;
const full = window.PPIS_CORPUS === 'full';
document.body.dataset.multipleSpaces = String((data.embedding_spaces?.length || 0) > 1);
document.querySelector('#corpusTitle').textContent = full ? 'Full database' : 'Current PPIS model memory';
document.querySelector('#corpusHint').textContent = full
    ? data.coverage.stored_records+' stored records + '+data.coverage.additional_canonical_sections+' unindexed current sections; '+data.coverage.merged_index_records+' index pairs merged. Embedding spaces are separate; distances between them have no meaning. Search and inspect neighbors using this list.'
    : "Maintained PPIS memory across scopes, not the model's active context. Drag to explore; choose a memory for details.";
const byId = new Map(data.records.map(r => [r.id,r]));
let revealed = false;
try { revealed = localStorage.getItem('ppis-poc-reveal') === 'yes'; } catch {}
const colors = {'Mission Critical':'#ff557d','First Line':'#ffc857','Second Line':'#65b7ff','Third Line':'#b993ff','Unassigned':'#a6bdcf'};
const label = r => revealed ? r.title : r.number;
const escapeLabel = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const groups = Object.entries(colors).map(([tier,color])=>({query:'tag:'+tier.replaceAll(' ','_'),color}));
const nodes = data.records.map(r=>({id:r.id,title:escapeLabel(label(r)),path:r.number,category:r.scope_type,
    tags:[r.tier.replaceAll(' ','_'),r.scope_type,r.embedded?'embedded':'no_vector'],linkCount:data.similarity_edges.filter(e=>e.from===r.id||e.to===r.id).length}));
const semNodes = data.records.filter(r=>r.embedded).map(r=>({id:r.id,label:escapeLabel(label(r)),path:r.number,
    folder:r.scope_type,tags:[r.tier.replaceAll(' ','_')],tier:r.tier,status:r.status,kind:r.kind||'current_ppis_section',embedding_space:r.embedding_space||'Current PPIS',
    x:r.x,y:r.y,z:r.z,cluster:r.cluster,degree:r.neighbors.length}));
window.KnowledgeGraphConfig = {
    accent:'#ffd166',platform:'web',
    sources:[
        {id:'similarity',label:'Similarity (derived)',settingsKey:'ppis.poc.similarity',groups,data:{nodes,edges:data.similarity_edges}},
        {id:'documents',label:'Same document',settingsKey:'ppis.poc.documents',groups,data:{nodes,edges:data.document_edges}}
    ],
    initialSource:'similarity',
    semantic:{data:{built_at:data.captured_at,model:data.model,nodes:semNodes,clusters:data.clusters,
        links:data.similarity_edges.map(e=>({source:e.from,target:e.to})),vectors:data.vectors},
        categories:[{id:'tier',label:'Priority',field:'tier',colors},{id:'scope',label:'Scope',field:'folder'},{id:'status',label:'Status',field:'status'},{id:'kind',label:'Record type',field:'kind'},{id:'embedding_space',label:'Embedding space',field:'embedding_space'}]}
};
document.querySelector('#counts').textContent = data.records.length+(full?' records · ':' memories · ')+data.positioned+' positioned · '+data.unpositioned+' without matching vectors';
document.querySelector('#snapStamp').textContent = 'Snapshot '+new Date(data.captured_at).toLocaleString();
document.querySelector('#reveal').textContent = revealed?'Hide private text':'Show private text';
document.querySelector('#reveal').onclick = () => {try {localStorage.setItem('ppis-poc-reveal',revealed?'no':'yes');location.reload();}catch{document.querySelector('#status').textContent='Browser storage unavailable. Open this folder in a normal local browser window.';}};
document.querySelector('[data-nav="'+view+'"]').setAttribute('aria-current','page');
document.querySelector('#description').textContent = view === 'semantic'
    ? (data.embedding_spaces?.length > 1 ? data.embedding_spaces.length+' embedding spaces · independently projected · no cross-space similarity' : 'PCA of existing 768D vectors · '+Math.round(data.variance_explained*100)+'% variance retained · distances approximate')
    : 'Force layout · similarity links are computed, not stored memory relationships';
document.querySelector('#status').textContent = 'Loading '+(view==='semantic'?'semantic 3D':view==='3d'?'3D graph':'2D graph')+'…';
function show(id){
    const r=byId.get(id);if(!r)return;
    document.querySelector('#selection').textContent=label(r);
    document.querySelector('#meta').textContent=[r.kind||'current_ppis_section',r.tier,r.scope_type,r.status,r.visibility,r.embedding_space||'',
        r.embedded?'Existing vector'+(r.embedded_opening_chars?' (opening '+r.embedded_opening_chars+' characters)':''):'No matching vector',
        'Participant: '+r.participant,'Record time: '+(r.revision_at?new Date(r.revision_at).toLocaleString():'unknown')].join(' · ');
    document.querySelector('#body').textContent=revealed?r.text:'Private text hidden. Use “Show private text” to read this memory locally.';
    document.querySelector('#neighbors').replaceChildren();
    for(const n of r.neighbors){const b=document.createElement('button');b.className='neighbor';b.textContent=label(byId.get(n.id))+' · cosine '+n.cosine.toFixed(3);b.onclick=()=>show(n.id);document.querySelector('#neighbors').append(b);}
    document.querySelector('#detail').hidden=false;
}
window.addEventListener('knowledgegraph:open', e=>show(e.detail.id));
const filter=document.querySelector('#filter'),scope=document.querySelector('#scope');
for(const value of [...new Set(data.records.map(r=>r.scope_type))].sort()){const o=document.createElement('option');o.value=value;o.textContent=value;scope.append(o);}
function list(){
    const q=filter.value.toLowerCase(),which=scope.value;
    const result=data.records.filter(r=>(!which||r.scope_type===which)&&(revealed?r.title+' '+r.text+' '+r.number+' '+r.kind:r.number+' '+r.tier+' '+r.scope_type+' '+r.kind).toLowerCase().includes(q));
    document.querySelector('#listCount').textContent=result.length+(full?' records in list':' memories in list');
    const list=document.querySelector('#memories');list.replaceChildren();
    for(const r of result){const b=document.createElement('button');b.className='memory';const name=document.createElement('span');name.textContent=label(r);const meta=document.createElement('small');meta.textContent=(full?r.kind+' · ':'')+r.tier+' · '+(r.embedded?'vector':'no vector');meta.style.color=colors[r.tier]||'#aab';b.append(name,meta);b.onclick=()=>show(r.id);list.append(b);}
}
filter.oninput=list;scope.onchange=list;list();
window.addEventListener('error',()=>{document.querySelector('#status').textContent='Viewer error — reload or check the browser console.';});
document.querySelector('#refresh').onclick=()=>parent.postMessage({type:'ppis-sea-refresh'},'*');
// mirror the bundle hud stat line into the footer row (bundle hud itself is hidden by the skin)
setInterval(()=>{const h=document.querySelector('#app [class*="__hud"]');const m=document.querySelector('#hudMirror');if(h&&m&&m.textContent!==h.textContent)m.textContent=h.textContent;},400);
const bundle=document.createElement('script');
bundle.src='upstream/dist/standalone/'+({semantic:'semantic-graph.js','3d':'force3d-graph.js','2d':'knowledge-graph.js'}[view]);
bundle.onload=()=>{const check=()=>{const canvas=document.querySelector('#app canvas');if(canvas){document.querySelector('#status').textContent='Read-only · offline';}else{setTimeout(check,250);}};check();};
bundle.onerror=()=>{document.querySelector('#status').textContent='Local renderer missing; keep the upstream folder beside this page.';};
document.head.append(bundle);

// Attach only after the upstream graph has built its DOM.
window.KnowledgeGraphConfig.debug=true;
if(view!=='2d'){
 const stars=document.createElement('canvas');stars.className='memory-stars';
 const paint=stars.getContext('2d');
 function frame(t){
  const fg=view==='semantic'?window.__kgSemanticGraph:window.__kg3d?.fg();
  const host=document.querySelector(view==='semantic'?'.sg':'.g3');
  const original=host?.querySelector('canvas:not(.memory-stars)');
  if(fg&&host&&original){
   if(stars.parentElement!==host)host.append(stars);
   // Black WebGL clear pixels blend out; the host supplies the visible gradient.
   fg.scene().background=null;
   fg.renderer().setClearColor(0x000000,0);
   const rect=original.getBoundingClientRect(),base=host.getBoundingClientRect();
   const ratio=Math.min(devicePixelRatio||1,2),w=Math.round(rect.width*ratio),h=Math.round(rect.height*ratio);
   if(stars.width!==w||stars.height!==h){stars.width=w;stars.height=h;}
   Object.assign(stars.style,{left:(rect.left-base.left)+'px',top:(rect.top-base.top)+'px',width:rect.width+'px',height:rect.height+'px'});
   paint.setTransform(ratio,0,0,ratio,0,0);paint.clearRect(0,0,rect.width,rect.height);
    // Deep-space dust: deterministic static field, slow shimmer; cheap backdrop for the memory stars.
    const key=rect.width+'x'+rect.height;
    if(stars.dataset.dust!==key){
      let s=42;const rnd=()=>{s|=0;s=s+0x6D2B79F5|0;let z=Math.imul(s^s>>>15,1|s);z=z+Math.imul(z^z>>>7,61|z)^z;return((z^z>>>14)>>>0)/4294967296};
      const cs=['#cfe6ff','#ffffff','#ffe9c4','#bcd2ff'],L=[];
      for(let i=0,n=Math.round(rect.width*rect.height/6000);i<n;i++)L.push({x:rnd()*rect.width,y:rnd()*rect.height,r:.4+rnd()*.9,a:.04+rnd()*.22,p:rnd()*6.283,c:cs[rnd()*cs.length|0]});
      stars.__dust=L;stars.dataset.dust=key;
    }
    for(const d of stars.__dust){paint.globalAlpha=d.a*(.7+.3*Math.sin((t||0)*.0006+d.p));paint.fillStyle=d.c;paint.fillRect(d.x,d.y,d.r,d.r);}
   const camera=fg.camera(),direction=camera.getWorldDirection(camera.position.clone());
   for(const[i,n]of fg.graphData().nodes.entries()){
    let tint='#8bd9ff',alpha=1;
    const object=n.__threeObj;
    if(object){
     object.traverse(o=>{if(o.isMesh&&o.material){for(const m of Array.isArray(o.material)?o.material:[o.material]){
      tint=m.color?.getStyle()||tint;alpha=m.opacity??1;
      m.colorWrite=false;m.depthWrite=false;
     }}});
     if(!object.visible)continue;
    }
    if(![n.x,n.y,n.z].every(Number.isFinite))continue;
    if((n.x-camera.position.x)*direction.x+(n.y-camera.position.y)*direction.y+(n.z-camera.position.z)*direction.z<=0)continue;
    const p=fg.graph2ScreenCoords(n.x,n.y,n.z);
    if(!p||p.x<0||p.y<0||p.x>rect.width||p.y>rect.height)continue;
    const tw=.88+.12*Math.sin((t||0)*.0012+i*1.7);        // subtle per-node shimmer
    const hero=tint==='rgb(255, 85, 125)';                // Mission Critical stars burn brighter
    paint.globalAlpha=alpha*tw;
    // Use shadow blur as well as a compact core for a star rather than a shaded sphere.
    paint.shadowColor=tint;paint.shadowBlur=hero?18:12;
    paint.fillStyle=tint;paint.beginPath();paint.arc(p.x,p.y,hero?2.6:2,0,Math.PI*2);paint.fill();
    paint.shadowBlur=0;paint.fillStyle='#effbff';paint.beginPath();paint.arc(p.x,p.y,hero?1.2:.9,0,Math.PI*2);paint.fill();
    if(hero){paint.globalAlpha=alpha*tw*.5;paint.strokeStyle='#dfeaff';paint.lineWidth=.6;
      paint.beginPath();paint.moveTo(p.x-10,p.y);paint.lineTo(p.x+10,p.y);paint.moveTo(p.x,p.y-10);paint.lineTo(p.x,p.y+10);paint.stroke();}
   }
   paint.globalAlpha=1;stars.dataset.rendered='true';
  }
  requestAnimationFrame(frame);
 }
 requestAnimationFrame(frame);
}
