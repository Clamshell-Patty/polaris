import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createUserMessage} from '@deepseek-ai/dsh-llm';
import {requireLocalRoute,privateRouteAvailable} from './bridge.mjs';
import {speakerOf} from './speaker.mjs';
import {markPrivate} from './privacy.mjs';
import {guessPolicy,guessAreas,guessPairs,refreshTrust,trustInstruction} from './trust.mjs';
export const areas=['Building things','Time and attention','Spending and ownership','Working with an assistant','Evidence and uncertainty','Everyday preferences','Directing AI agents','Engineering judgement','Risk and safety','Companion behaviour','Privacy and sharing','Pace and taste'];
export function guessEnabled(root){try{const s=JSON.parse(fs.readFileSync(path.join(root,'.private/ppis/learning-settings.json'),'utf8').replace(/^\uFEFF/,''));return s.enabled===true&&s.guessFirst===true;}catch{return false;}}
export function eligibleQuestions(questions){
 if(!Array.isArray(questions)||questions.length>3)return [];
 return questions.filter(q=>typeof q.id==='string'&&typeof q.question==='string'&&q.question.length<=2000&&Array.isArray(q.options)&&q.options.length>=2&&q.options.length<=6&&q.options.every(o=>typeof o.label==='string'&&o.label.length>0&&o.label.length<=200)&&new Set(q.options.map(o=>o.label)).size===q.options.length
  &&!/(\bidle\b|\bdid\b.{0,40}\b(pass|work|test)\b|\b(test|service|server)\b.{0,25}\b(status|running|passed)\b|空闲|閒置|测试.{0,8}(通过|成功)|測試.{0,8}(通過|成功))/i.test(q.question));
}
const identity=q=>createHash('sha256').update(JSON.stringify([q.question.trim().toLowerCase(),q.options.map(o=>o.label.trim().toLowerCase())])).digest('hex');
const folder=root=>path.join(root,'.private/learning-pilot/live-guesses');
const file=(root,id,suffix='')=>path.join(folder(root),id+suffix+'.json');
function ownerSession(session){const who=speakerOf(session);return !session.header?.parentSession&&!/^onebot-/.test(String(session.id))&&who.interlocutor==='owner'&&who.source_platform!=='qq';}
export function commitGuesses(root,session,callId,questions,predictions,now=new Date()){
 const committed=[];
 for(const q of questions){
  const p=predictions.find(p=>p.id===q.id);
  const multiSelect=q.multi_select===true||q.multiSelect===true, picks=Array.isArray(p?.guess)?p.guess:[p?.guess];
  if(p?.classification!=='choice'||!guessAreas(root,areas).includes(p.area)||guessPolicy(root,p.area)==='off'||!picks.length||(!multiSelect&&picks.length!==1)||new Set(picks).size!==picks.length||picks.some(i=>!Number.isInteger(i)||i<0||i>=q.options.length)||!Number.isFinite(p.confidence)||p.confidence<0||p.confidence>1)continue;
  const id=identity(q),record={schema:1,id,sessionId:session.id,callId,questionId:q.id,committedAt:now.toISOString(),sourceSeq:session.seq,area:p.area,...(guessPolicy(root,p.area)!==null?{blind:guessPolicy(root,p.area)!=='say'}:{}),question:q.question,options:q.options.map(o=>o.label),multiSelect,guess:multiSelect?[...picks].sort((a,b)=>a-b):picks[0],confidence:p.confidence};
  fs.mkdirSync(folder(root),{recursive:true});
  try{fs.writeFileSync(file(root,id),JSON.stringify(record,null,2)+'\n',{flag:'wx'});committed.push(record);}catch(e){if(e.code!=='EEXIST')throw e;}
 }
 return committed;
}
export function settleGuesses(root,records,answers,now=new Date()){
 const reveals=[];
 for(const r of records){
  if(fs.existsSync(file(root,r.id,'.answer')))continue;
  const a=Array.isArray(answers)?answers.find(a=>a.id===r.questionId):null;
  const indices=a&&!a.custom?.trim()&&Array.isArray(a.selected)?a.selected.map(v=>r.options.indexOf(v)).sort((a,b)=>a-b):[];
  const scored=indices.length>0&&(r.multiSelect===true||indices.length===1)&&indices.every(i=>i>=0)&&new Set(indices).size===indices.length;
  const answerIndex=scored?indices[0]:null;
  const correct=scored?(r.multiSelect===true?JSON.stringify(indices)===JSON.stringify(r.guess):answerIndex===r.guess):null;
  const value={schema:1,id:r.id,committedAt:r.committedAt,answeredAt:now.toISOString(),area:r.area,guess:r.guess,confidence:r.confidence,answer:a??null,answerIndex:scored?answerIndex:null,answerIndices:scored?indices:null,correct,scored};
  if(Date.parse(value.answeredAt)<Date.parse(r.committedAt))throw Error('Answer predates commitment');
  fs.writeFileSync(file(root,r.id,'.answer'),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
  if(a)reveals.push({question:r.question,guess:Array.isArray(r.guess)?r.guess.map(i=>r.options[i]):r.options[r.guess],confidence:r.confidence,correct:value.correct,scored,blind:r.blind!==false});
 }
 return reveals;
}
const revealText=rows=>'Prediction committed before asking; now report its result to the owner. blind:false means it was shown before answering and is excluded from blind accuracy. This is never permission or a learned preference. '+JSON.stringify(rows);
const drops=root=>{try{return refreshTrust(root).map(n=>n.text).join(' ');}catch{return 'Trust evidence could not be checked; no level was raised.';}};
export function registerGuess(ctx,{root,predict}={}){
 const requests=new Map();
 const trace=(exec,stage,detail={})=>{try{const dir=path.join(root,'.private/learning-pilot');fs.mkdirSync(dir,{recursive:true});fs.appendFileSync(path.join(dir,'guess-diagnostics.jsonl'),JSON.stringify({at:new Date().toISOString(),sessionId:exec.agent?.session?.id,callId:exec.callId,stage,...detail})+'\n');}catch{}};

 ctx.on('system-prompt/assemble',async(_input,{agent},next)=>{
  const original=await next();if(!agent||!privateRouteAvailable(ctx.llm,original.variables??agent.session.requestHeader?.()?.config)||!guessEnabled(root)||!ownerSession(agent.session))return original;
  return {...original,contexts:[...original.contexts,{name:'ppis:choice-format',interpolate:false,text:'The owner prefers option panels that allow multiple selections when options can reasonably coexist. Use ask_user_question with multi_select:true for such choices; keep mutually exclusive choices single-select. Ask only genuine unknowns, not facts already established. Predictions are recorded privately by the host; never invent a prediction. Ask predictions stay hidden; the host alone reveals Say-first predictions in the panel. '+trustInstruction(root)}]};
 });
 ctx.on('llm/stream',async function*(options,next){
  if(options.sessionId&&!options.purpose&&guessEnabled(root))requests.set(options.sessionId,options);
  yield* next();
 });
 const infer=predict??(async(options,questions,signal)=>{
  let text='',reasoningChars=0,finish='missing';
  const instruction='Private evaluation, no tools. Classify each question as choice, status, already_known, or unclear. Only genuine preferences/tradeoffs are choice. Reports, readiness, idle/install permission and test outcomes are status. If the answer is already known in context, use already_known. Do not invent choices. For each choice predict the human owner choice as zero-based guess: an integer for single-select, or an array of distinct option indices for multi_select/multiSelect true. Predict the entire selected set, not just one member. Confidence 0..1 is confidence in the complete prediction, and choose one exact area from '+JSON.stringify(guessAreas(root,areas))+'. '+trustInstruction(root)+' Classify Off areas but omit their guess and confidence; do not predict them. Reply only with JSON array [{id,classification,area,guess,confidence}]. Do not repeat reasoning or answer any task. Questions: '+JSON.stringify(questions);
  for await(const c of ctx.llm.stream({provider:options.provider,model:options.model,messages:[...options.messages,{role:'user',content:[{type:'text',text:instruction}]}],tools:[],temperature:0,maxTokens:512,signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])})){if(c.type==='text-delta')text+=c.text;else if(c.type==='reasoning-delta')reasoningChars+=c.text.length;else if(c.type==='finish')finish=['stop','length','max-tokens','tool-calls','error','aborted'].includes(c.reason?.kind)?c.reason.kind:'other';}
  const trimmed=text.trim();
  try{const parsed=JSON.parse(trimmed);if(!Array.isArray(parsed))throw Error('Invalid prediction');return parsed;}catch(e){e.predictionShape={textChars:trimmed.length,reasoningChars,finish,fenced:trimmed.startsWith('```'),arrayStart:trimmed.startsWith('['),arrayEnd:trimmed.endsWith(']')};throw e;}
 });
 ctx.on('tools/execute',async(exec,next)=>{
  const session=exec.agent?.session;
  if(exec.name!=='ask_user_question'||!session||!guessEnabled(root)||!ownerSession(session))return next();
  const questions=eligibleQuestions(exec.arguments?.questions).filter(q=>!fs.existsSync(file(root,identity(q))));
  const options=requests.get(session.id);if(!questions.length||!options){trace(exec,!questions.length?'filtered_or_duplicate':'no_request_context');return next();}
  trace(exec,'prediction_started');
  let records=[];
  try{
   requireLocalRoute(ctx.llm,options);markPrivate(root,session);
   const beforeSeq=session.seq;
   const predictions=await infer(options,questions,exec.signal);
   exec.signal.throwIfAborted();if(session.seq!==beforeSeq||!guessEnabled(root)||!ownerSession(session)){trace(exec,'context_changed',{sequenceChanged:session.seq!==beforeSeq});return next();}
   records=commitGuesses(root,session,exec.callId,questions,predictions);
   trace(exec,'prediction_completed',{committed:records.length,classifications:predictions.map(p=>['choice','status','already_known','unclear'].includes(p?.classification)?p.classification:'invalid')});
  }catch(e){trace(exec,'prediction_failed',{...(e.predictionShape?{output:e.predictionShape}:{}),error:['SyntaxError','TypeError','TimeoutError','AbortError'].includes(e?.name)?e.name:'OtherError'});return next();} // A failed optional prediction never prevents the owner's question.
  let result;
  const shown=records.filter(r=>r.blind===false);
  if(shown.length)exec.arguments={...exec.arguments,questions:exec.arguments.questions.map(q=>{const r=shown.find(r=>r.questionId===q.id);return r?{...q,question:q.question+'\n\nPolaris predicts: '+(Array.isArray(r.guess)?r.guess:[r.guess]).map(i=>r.options[i]).join(' + ')+' ('+Math.round(r.confidence*100)+'% confidence). Shown before your answer; not a blind score.'}:q;})};
  try{result=await next();}catch(e){settleGuesses(root,records,null);throw e;}
  if(!guessEnabled(root))return result;
  if(result.value?.pending===true)return result; // Native late reply completes it below.
  const reveals=settleGuesses(root,records,result.isError?null:result.value?.answers);
  const notice=drops(root);if(!reveals.length&&!notice)return result;
  return {...result,additionalContexts:[...(result.additionalContexts??[]),createUserMessage({source:{kind:'ppis-guess',form:'notice',summary:'Prediction result'},content:[{type:'text',text:revealText(reveals)+(notice?' ' +notice:'')} ]})]};
 });
 ctx.on('agent/pre-step',async(input,next)=>{
  const decision=await next(),session=input.agent?.session;
  if(decision.kind!=='enter'||!session||!privateRouteAvailable(ctx.llm,input.modelSelection??session.requestHeader?.()?.config)||!guessEnabled(root)||!ownerSession(session))return decision;
  const reveals=[];
  for(const m of input.messages??[]){
   if(m.source?.kind!=='user-question-reply'||m.source.outcome!=='answered')continue;
   try{
    const payload=JSON.parse(m.content.filter(b=>b.type==='text').map(b=>b.text).join(''));
    const ids=new Set(Array.isArray(payload.questions)?payload.questions.map(q=>q.id):[]);const records=guessPairs(root).map(p=>p.commit).filter(r=>r.sessionId===session.id&&r.callId===m.source.callId&&ids.has(r.questionId));
    reveals.push(...settleGuesses(root,records,payload.answers));
   }catch{ /* Malformed or unrelated native reply is not scored. */ }
  }
  const notice=drops(root);return reveals.length||notice?{...decision,messages:[...decision.messages,createUserMessage({source:{kind:'ppis-guess',form:'notice',summary:'Prediction result'},content:[{type:'text',text:revealText(reveals)+(notice?' ' +notice:'')} ]})]}:decision;
 });
 ctx.on('session/event',(session,event)=>{if(event.type==='turn/end')requests.delete(session.id);});
}
