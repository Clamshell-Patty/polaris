// Stable hook IDs for the future event builder. Payloads exclude tool arguments/results.
export const TOOL_EVENTS=['pwsh','edit','read','read_image','other'];
export function toolEventType(name){
 const id=String(name).toLowerCase();
 if(['pwsh','powershell'].includes(id))return 'pwsh';
 if(['read_image','view_image','view_file','image_read'].includes(id))return 'read_image';
 if(['edit','edit_file','write_file','apply_patch','patch'].includes(id))return 'edit';
 if(['read','read_file','list_directory','list_dir'].includes(id))return 'read';
 return 'other';
}
export function installToolEvents(ctx,rules,playback=event=>ctx.emit('sitrep/notification',event)){
 const emit=(exec,type,phase)=>{
  for(const rule of rules.get())if(rule.enabled&&rule.type===type&&rule.phase===phase){
   try{Promise.resolve(playback({id:rule.id,type,phase,sessionId:exec.agent.session.id,callId:exec.callId,tool:exec.name,play:rule.play})).catch(()=>{});}catch{}
  }
 };
 ctx.on('tools/execute',async(exec,next)=>{
  if(!exec.agent?.session||!rules.get().some(r=>r.enabled))return next();
  const type=toolEventType(exec.name);emit(exec,type,'start');
  try{const result=await next();emit(exec,type,result?.isError?'error':'done');return result;}
  catch(error){emit(exec,type,'error');throw error;}
 });
}
