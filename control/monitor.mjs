const number=n=>typeof n==='number'&&Number.isFinite(n)?n:null;
const divide=(a,b)=>number(a)!==null&&number(b)!==null&&b>0?a/b:null;
const percent=(a,b)=>{const n=divide(a,b);return n===null?null:100*n;};
const sum=(a,b)=>number(a)!==null&&number(b)!==null?a+b:null;
// Follow Strata serve/web/app.js: idle throughput/context refer to the last request.
export function monitorValues(raw){
 const live=raw.live??{},engine=raw.engine??{},hw=raw.hardware??{},last=raw.requests?.[0]??{};
 const idle=live.state==='idle',generating=live.state==='generating';
 const speed=number(generating?live.tok_s:last.decode_tok_s);
 const fresh=number(last.prompt_tokens)===null?null:Math.max(0,last.prompt_tokens-(number(last.reused)??0));
 const prefill=idle?divide(fresh,number(last.prompt_ms)===null?null:last.prompt_ms/1000):number(live.prefill_tok_s_mean);
 const used=idle?sum(last.prompt_tokens,last.output_tokens):sum(live.prompt_tokens,live.generated);
 const hit=number(last.hit_rate);
 return {available:true,sampledAt:number(raw.time)===null?Date.now():raw.time*1000,
  state:typeof live.state==='string'?live.state:'unknown',model:typeof engine.model==='string'?engine.model:null,
  gpu:typeof raw.hardware_static?.gpu_name==='string'?raw.hardware_static.gpu_name:null,
  throughputSource:generating?'Current request':'Last completed request',contextSource:idle?'Last completed request':'Current request',
  values:{spd:speed,dec:speed,pre:prefill,hit:hit===null?null:hit*100,reu:percent(last.reused,last.prompt_tokens),
   ctx:percent(used,engine.max_context),exp:divide(engine.expert_cache_mib,1024),gpu:number(hw.gpu_util),
   vram:divide(hw.gpu_mem_used,1024**3),tmp:number(hw.gpu_temp),pwr:number(hw.gpu_power),pci:number(hw.gpu_pcie_rx_mb),
   cpu:number(hw.cpu),ram:percent(hw.ram_used,hw.ram_total),drd:number(hw.disk_read_mb)},
  limits:{vram:divide(hw.gpu_mem_total,1024**3),pwr:number(hw.gpu_power_limit)},queue:number(live.queued)};
}
export async function monitor(){
 try{
  const response=await fetch('http://127.0.0.1:8080/metrics',{signal:AbortSignal.timeout(2000)});
  if(!response.ok)throw Error('Strata metrics HTTP '+response.status);
  const raw=await response.json();
  if(!raw.live||!raw.engine)throw Error('Strata metrics format unavailable');
  return monitorValues(raw);
 }catch(error){return {available:false,error:error.message,sampledAt:Date.now(),values:{},limits:{}};}
}
