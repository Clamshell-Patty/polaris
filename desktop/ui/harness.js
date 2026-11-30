(() => {
 const host=document.getElementById('dshBrowserHost'), status=document.getElementById('dshBrowserStatus');
 let previous='';
 function bounds(){
  const r=host.getBoundingClientRect();
  // Leave room for the monitor island even when its dock is collapsed.
  const value=JSON.stringify({visible:!!host.getClientRects().length,x:r.x,y:r.y,width:Math.max(0,r.width-44),height:r.height,viewport:innerWidth});
  if(value!==previous){previous=value;polarisCommand('dsh-bounds:'+value);}
 }
 window.polarisDshStatus=text=>{status.textContent=text;};
 document.getElementById('dshRefresh').onclick=()=>polarisCommand('dsh-refresh');
 new ResizeObserver(bounds).observe(host);
 new MutationObserver(bounds).observe(document.querySelector('main'),{subtree:true,attributes:true,attributeFilter:['class']});
 new MutationObserver(bounds).observe(document.body,{attributes:true,attributeFilter:['class']});
 addEventListener('resize',bounds);document.querySelector('main').addEventListener('scroll',bounds);document.addEventListener('transitionend',bounds);
 bounds();
})();
