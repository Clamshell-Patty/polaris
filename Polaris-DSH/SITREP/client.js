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
