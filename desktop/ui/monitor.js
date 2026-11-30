(()=>{
 const ids=['spd','pre','dec','hit','reu','ctx','exp','gpu','vram','tmp','pwr','pci','cpu','ram','drd'];
 const units={spd:'t/s',pre:'t/s',dec:'t/s',hit:'%',reu:'%',ctx:'%',exp:'GB',gpu:'%',vram:'GB',tmp:'C',pwr:'W',pci:'MB/s',cpu:'%',ram:'%',drd:'MB/s'};
 const history={};let lastSample=0;
 const element=id=>document.getElementById(id);
 const finite=n=>typeof n==='number'&&Number.isFinite(n);
 function clear(){
  for(const key of ids){element(key+'N').textContent='—';history[key]=[];for(const shape of element(key+'S').children)shape.setAttribute('points','');}
 }
 window.polarisMetrics=data=>{
  const fresh=data.available&&finite(data.sampledAt)&&Math.abs(Date.now()-data.sampledAt)<10000;
  element('paneTitle').textContent=fresh?'MACHINE STATE · LIVE':'MACHINE STATE · UNAVAILABLE';
  element('stN').textContent=fresh?String(data.state).toUpperCase():'UNAVAILABLE';
  element('stN').style.color=!fresh?'#e5c547':data.state==='generating'?'#3ddc84':'#8b8f96';
  element('stN').previousElementSibling.textContent='Model state · '+(fresh&&data.model?data.model:'—');
  element('gpuN').previousElementSibling.textContent='GPU load'+(fresh&&data.gpu?' · '+data.gpu:'');
  element('cpuN').previousElementSibling.textContent='CPU';
  element('qN').textContent=fresh&&finite(data.queue)?String(data.queue):'—';
  const endpoints=document.querySelectorAll('#pane-sys .ep .up');
  if(endpoints[0]){endpoints[0].textContent=fresh?'UP':'—';endpoints[0].title='Strata metrics availability';}
  if(endpoints[1]){endpoints[1].textContent='—';endpoints[1].title='Harness readiness not measured here';}
  if(!fresh){clear();return;}
  const newSample=data.sampledAt!==lastSample;lastSample=data.sampledAt;
  // Like Strata's own monitor, throughput lines drop to 0 when not generating; the label keeps the last value.
  const generating=data.state==='generating';
  for(const key of ids){
   const n=data.values?.[key],label=element(key+'N'),svg=element(key+'S');
   const idleRate=!generating&&['spd','dec','pre'].includes(key);
   label.textContent=finite(n)?(idleRate?'LAST ':'')+n.toFixed(['gpu','tmp','pwr','pre'].includes(key)?0:1)+' '+units[key]:'—';
   if(key==='vram'&&finite(n)&&finite(data.limits?.vram))label.textContent=n.toFixed(1)+' / '+data.limits.vram.toFixed(1)+' GB';
   label.title=['spd','dec'].includes(key)?data.throughputSource:key==='ctx'?data.contextSource:['hit','reu'].includes(key)?'Last completed request':key==='pre'?(data.state==='idle'?'Last completed request':'Current request'):'Strata /metrics';
   if(!finite(n)){history[key]=[];for(const shape of svg.children)shape.setAttribute('points','');continue;}
   const points=history[key]??=[];if(newSample){points.push(idleRate?0:n);if(points.length>40)points.shift();}
   const max=['gpu','cpu','ram','ctx','hit','reu'].includes(key)?100:key==='vram'?data.limits.vram:key==='pwr'?data.limits.pwr:Math.max(1,...points);
   const ceiling=finite(max)&&max>0?max:Math.max(1,...points);
   const coords=points.map((v,i)=>`${300*(40-points.length+i)/39},${33-Math.min(1,Math.max(0,v/ceiling))*32}`).join(' ');
   svg.querySelector('polyline').setAttribute('points',coords);
   svg.querySelector('polygon').setAttribute('points',points.length>1?`${300*(40-points.length)/39},34 ${coords} 300,34`:'');
  }
 };
 window.polarisMetrics({available:false});
})();
