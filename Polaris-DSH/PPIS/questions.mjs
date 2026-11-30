import fs from 'node:fs';import path from 'node:path';import {randomUUID,createHash} from 'node:crypto';
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const base=root=>path.join(root,'.private/learning-pilot');
export function questionsEnabled(root){try{return read(path.join(root,'.private/ppis/learning-settings.json')).waitingQuestions===true;}catch{return false;}}
export const draftsInSession=(rows,id)=>rows.flatMap(r=>r.sessions?.[id]?[{...r,...r.sessions[id]}]:r.sessionId===id?[r]:[]);
function enabled(root){if(!questionsEnabled(root))throw Error('Waiting questions are off');}
function paths(root,id){if(!/^[a-f0-9-]{36}$/.test(id))throw Error('Invalid question ID');const draftId=createHash('sha256').update('queued:'+id).digest('hex');return {q:path.join(base(root),'questions',id+'.json'),lock:path.join(base(root),'questions',id+'.lock'),draft:path.join(base(root),'drafts',draftId+'.json'),outcome:path.join(base(root),'drafts',draftId+'.outcome.json'),answer:path.join(base(root),'outgoing',id+'.txt'),draftId};}
function write(f,v){fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f+'.tmp',JSON.stringify(v)+'\n');fs.renameSync(f+'.tmp',f);}
export function submitQuestion(root,question){enabled(root);if(typeof question!=='string'||!question.trim())throw Error('Question text is required');const id=randomUUID(),p=paths(root,id);write(p.q,{id,question:question.trim(),createdAt:new Date().toISOString()});return {id,status:'waiting'};}
export function questionResult(root,id){enabled(root);const p=paths(root,id);if(!fs.existsSync(p.q))throw Error('Question not found');if(!fs.existsSync(p.outcome))return {id,status:'waiting'};const o=read(p.outcome);if(o.outcome==='rejected')return {id,status:'rejected'};if(!['used','edited'].includes(o.outcome)||!fs.existsSync(p.answer))throw Error('Question release incomplete; inspect before retrying');return {id,status:'answered',answer:fs.readFileSync(p.answer,'utf8')};}
export function waitingQuestions(root){enabled(root);const dir=path.join(base(root),'questions');if(!fs.existsSync(dir))return [];return fs.readdirSync(dir).filter(n=>n.endsWith('.json')).map(n=>n.slice(0,-5)).filter(id=>!fs.existsSync(paths(root,id).outcome));}
export function openQuestion(root,id){enabled(root);const p=paths(root,id);if(questionResult(root,id).status!=='waiting')throw Error('Question is settled');return {...read(p.q),...(fs.existsSync(p.draft)?{draft:read(p.draft).currentDraft,version:read(p.draft).version}:{})};}
async function locked(root,id,fn){const p=paths(root,id);let lock;try{lock=fs.openSync(p.lock,'wx');}catch(e){if(e.code==='EEXIST')throw Error('Question is being edited or approved; finish that operation first');throw e;}try{return await fn(p);}finally{fs.closeSync(lock);fs.unlinkSync(p.lock);}}
export async function saveQuestionDraft(root,id,args,session){
 enabled(root);return locked(root,id,p=>{
  const q=openQuestion(root,id);if(args.question!==q.question)throw Error('Draft must use the exact queued question');
  const answer=args.answer.trim(),prior=fs.existsSync(p.draft)?read(p.draft):null;
  const folder=path.dirname(p.draft),ordinal=()=>fs.existsSync(folder)?1+Math.max(0,...draftsInSession(fs.readdirSync(folder).filter(n=>/^[a-f0-9]{64}\.json$/.test(n)).map(n=>read(path.join(folder,n))),session.id).map(r=>r.ordinal)):1;
  const d=prior??{schema:1,id:p.draftId,questionId:id,sessionId:session.id,sourceSeq:session.seq,ordinal:ordinal(),createdAt:new Date().toISOString(),question:q.question,draft:answer};
  write(p.draft,{...d,sessions:{...d.sessions,[session.id]:{ordinal:ordinal(),sourceSeq:session.seq}},area:args.area,currentDraft:answer,version:(d.version??0)+1});return {id,version:(d.version??0)+1};
 });
}
export async function approveQuestion(root,id,version,exec,approval,areaAllowed){
 enabled(root);return locked(root,id,async p=>{
  openQuestion(root,id);if(!fs.existsSync(p.draft))throw Error('Draft this question first');const d=read(p.draft);
  if(d.version!==version)throw Error('Draft changed; read it again before approval');
  if(!areaAllowed(d.area))throw Error('This trust area is Off');
  if(!approval?.request||approval.effectivePolicy?.(exec.agent.session)!=='ask')return {id,status:'waiting',notice:'Manual approval is unavailable or disabled; nothing counted'};
  const answer=d.currentDraft;
  const result=await approval.request({agent:exec.agent,toolName:'ppis_question',callId:exec.callId,signal:exec.signal,reason:'Release this exact answer for question '+id+'? Asking for edits keeps it open; Reject closes the question.\n\n'+answer});
  if(!['allowed-once','rejected'].includes(result)||exec.signal.aborted||approval.effectivePolicy(exec.agent.session)!=='ask')return {id,status:'waiting'};
  enabled(root);if(!areaAllowed(d.area))return {id,status:'waiting'};
  const outcome={schema:1,id:d.id,sessionId:d.sessionId,createdAt:d.createdAt,sourceSeq:Math.max(d.sourceSeq,exec.agent.session.seq),answeredAt:new Date().toISOString(),outcome:result==='rejected'?'rejected':answer===d.draft?'used':'edited',questionId:id};
  if(result==='allowed-once'){fs.mkdirSync(path.dirname(p.answer),{recursive:true});fs.writeFileSync(p.answer+'.tmp',answer);fs.renameSync(p.answer+'.tmp',p.answer);}
  fs.writeFileSync(p.outcome,JSON.stringify(outcome)+'\n',{flag:'wx'});
  return {id,status:result==='allowed-once'?'answered':'rejected',outcome:outcome.outcome};
 });
}
