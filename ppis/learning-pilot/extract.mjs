import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {zstdDecompressSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const normalize=value=>String(value).trim().replace(/\s*\(recommended\)\s*$/i,'').toLowerCase();
const text=content=>typeof content==='string'?content:Array.isArray(content)?content.filter(b=>['text','input_text','output_text'].includes(b.type)).map(b=>b.text??'').join('\n'):'';
const parse=value=>{try{return typeof value==='string'?JSON.parse(value):value;}catch{return null;}};
export function questionIntent(question){
 // Exact option matching establishes answer format, not whether the user chose anything.
 const ask=(question.match(/[^.!?。！？]*[?？]\s*$/)?.[0]??question).trim();
 if(/\b(?:may|can|shall)\s+(?:I|we)\b|\b(?:do you|would you)\s+(?:want|prefer|like|approve|allow)\b|\bshould\s+(?:I|we)\b|是否允许|要不要|你希望|你想|你更喜欢/i.test(ask))return 'decision';
 if(/^which\b.*\b(?:phone|browser|device|version|operating system)\b.*\b(?:use|using|have|running)\b|\b(?:please|can you|could you)\s+(?:repeat|test|check|verify|try|open)\b|\b(?:did|does|have you|has it|can you see|were you|was it)\b|\bdo\b.*\b(?:work|pass|match)\b|\b(?:is|are)\b.*\b(?:idle|busy|working|running|correct|captured|visible|available|ready)\b|测试.*(?:通过|正常)|是否正常|能否看到/i.test(ask))return 'report';
 if(/^which\b|\b(?:choose|select|pick|prefer|approve)\b|^(?:keep|remove|enable|disable|continue)\b|选择|选哪个/i.test(ask))return 'decision';
 return 'uncertain';
}
export function decision({source,file,session,project,date,anchor,question,answer,options=[]}){
 if(typeof question!=='string'||typeof answer!=='string'||!question.trim()||!answer.trim())return null;
 const choices=options.map(o=>typeof o==='string'?o:o.label).filter(o=>typeof o==='string');
 const matches=choices.map((o,i)=>normalize(o)===normalize(answer)?i:-1).filter(i=>i>=0);
 const intent=questionIntent(question);
 const clear=intent==='decision'&&question.length<=2400&&choices.length>=2&&new Set(choices.map(normalize)).size===choices.length&&matches.length===1;
 return {id:digest(JSON.stringify([source,session,anchor,question,answer])),source,session,project,date,file,anchor,question:question.slice(0,2400),questionTruncated:question.length>2400,answer,options:choices,intent,kind:intent==='report'?'report':clear?'clear-cut':'open',answerIndex:clear?matches[0]:null};
}
export function extract(records,{source,file}){
 const result=[],calls=new Map();let session=file,project='',lastQuestion=null;
 const add=value=>{const d=decision({source,file,session,project,...value});if(d)result.push(d);};
 for(let index=0;index<records.length;index++){
  const r=records[index];const date=r.timestamp??'';
  if(source==='codex'){
   const p=r.payload??{};
   if(r.type==='session_meta'){session=p.id??p.session_id??session;project=p.cwd??project;}
   if(r.type!=='response_item')continue;
   if(p.type==='function_call'&&/request_user_input(?:_async)?$/.test(p.name??'')){
    const args=parse(p.arguments);if(Array.isArray(args?.questions))calls.set(p.call_id,args.questions);continue;
   }
   if(p.type==='function_call_output'){
    const questions=calls.get(p.call_id),output=parse(p.output);
    if(questions&&output?.answers)for(const q of questions){const answers=output.answers[q.id]?.answers;if(Array.isArray(answers)&&answers.length===1)add({date,anchor:p.call_id+':'+q.id,question:q.question??q.title,answer:answers[0],options:q.options});}
    continue;
   }
   if(p.type!=='message')continue;
   const body=text(p.content);
   if(p.role==='assistant'){lastQuestion=/[?？]\s*$/.test(body)?{question:body,anchor:index}:null;continue;}
   if(p.role!=='user')continue;
   const match=body.match(/<send_user_message_question_reply>\s*([\s\S]*?)\s*<\/send_user_message_question_reply>/);
   if(match){
    const replies=parse(match[1]);if(Array.isArray(replies))for(const a of replies){const key=parse(a.questionItemId),q=Array.isArray(key)?calls.get(key[1])?.[key[2]]:null;add({date,anchor:a.questionItemId,question:q?.question??q?.title??a.question,answer:a.answer,options:q?.options??[]});}
   }else if(lastQuestion&&!/^\s*<(?:environment_context|INSTRUCTIONS|system)/.test(body)){add({...lastQuestion,date,answer:body});}
   lastQuestion=null;
  }else if(source==='claude'){
   session=r.sessionId??session;project=r.cwd??project;
   if(r.isSidechain)continue;
   const m=r.message??{},blocks=Array.isArray(m.content)?m.content:[];
   for(const b of blocks)if(b.type==='tool_use'&&b.name==='AskUserQuestion'&&Array.isArray(b.input?.questions))calls.set(b.id,b.input.questions);
   if(r.toolUseResult?.answers&&Array.isArray(r.toolUseResult.questions)){
    for(const q of r.toolUseResult.questions){const answer=r.toolUseResult.answers[q.question];add({date,anchor:r.uuid+':'+q.header,question:q.question,answer,options:q.multiSelect?[]:q.options});}
    lastQuestion=null;continue;
   }
   const body=text(m.content);
   if(m.role==='assistant'&&body)lastQuestion=/[?？]\s*$/.test(body)?{question:body,anchor:r.uuid??index}:null;
   else if(m.role==='user'&&body&&lastQuestion){add({...lastQuestion,date,answer:body});lastQuestion=null;}
  }
 }
 return result;
}
export function filesUnder(root){if(!fs.existsSync(root))return [];return fs.readdirSync(root,{withFileTypes:true}).flatMap(e=>e.isSymbolicLink()?[]:e.isDirectory()?filesUnder(path.join(root,e.name)):[path.join(root,e.name)]);}
export function readRecords(file){const bytes=fs.readFileSync(file),data=file.endsWith('.zst')?zstdDecompressSync(bytes):bytes;return data.toString('utf8').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));}
export function collect(sources){
 const unique=new Map(),coverage={};
 for(const [source,root]of Object.entries(sources)){
  const files=filesUnder(root),stats=coverage[source]={files:0,parsed:0,unsupported:0,errors:0};
  for(const file of files){
   if(source==='antigravity'){if(file.endsWith('.db')||file.endsWith('.pb')){stats.files++;stats.unsupported++;}continue;}
   if(!/\.jsonl(?:\.zst)?$/.test(file))continue;stats.files++;
   try{for(const row of extract(readRecords(file),{source,file})){
    const old=unique.get(row.id);if(!old||row.options.length>old.options.length)unique.set(row.id,row);
   }stats.parsed++;}catch{stats.errors++;}
  }
 }
 const decisions=[...unique.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
 const counts={};for(const d of decisions){const key=d.source+':'+(/^\d{4}-\d{2}/.test(d.date)?d.date.slice(0,7):'unknown')+':'+d.kind;counts[key]=(counts[key]??0)+1;}
 return {decisions,summary:{coverage,counts,total:decisions.length,clearCut:decisions.filter(d=>d.kind==='clear-cut').length}};
}
export function saveReview(out,result,privateRoot=fileURLToPath(new URL('../../.private/',import.meta.url))){
 const parent=fs.realpathSync(path.dirname(path.resolve(out))),base=fs.realpathSync(privateRoot);
 const relative=path.relative(base,parent);
 if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('Output must stay in private storage');
 // Exclusive output keeps a review set fixed and prevents accidental replacement.
 fs.mkdirSync(out,{recursive:false});
 fs.writeFileSync(path.join(out,'decisions.jsonl'),result.decisions.map(d=>JSON.stringify(d)).join('\n')+'\n',{flag:'wx'});
 fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(result.summary,null,2)+'\n',{flag:'wx'});
 const clear=result.decisions.filter(d=>d.kind==='clear-cut');
 const review=clear.length>=10?Array.from({length:10},(_,i)=>clear[Math.floor(i*(clear.length-1)/9)]):clear;
 const md=['# Local extraction review','Private: do not paste contents into cloud chat. Check these ten entries against their source pointers. Confirm question/choices and verbatim reply; report only how many are correct. No scoring until this check passes.'];
 for(const [i,d]of review.entries())md.push(`## ${i+1}. ${d.id}\n\nSource: ${d.source}\nDate: ${d.date}\nFile: ${d.file}\nAnchor: ${d.anchor}\n\nQuestion:\n${d.question}\n\nOptions:\n${d.options.map((o,j)=>`${j+1}. ${o}`).join('\n')}\n\nVerbatim answer:\n${d.answer}`);
 fs.writeFileSync(path.join(out,'review.md'),md.join('\n\n')+'\n',{flag:'wx'});
 fs.writeFileSync(path.join(out,'review-manifest.json'),JSON.stringify({ids:review.map(d=>d.id),decisionsHash:digest(fs.readFileSync(path.join(out,'decisions.jsonl'))),accepted:false},null,2)+'\n',{flag:'wx'});
 return review.length;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const [configFile,out]=process.argv.slice(2);if(!configFile||!out)throw Error('arguments');
  const config=JSON.parse(fs.readFileSync(configFile,'utf8').replace(/^\uFEFF/,''));
  const result=collect(config.sources);const reviewCount=saveReview(out,result);
  console.log(JSON.stringify({...result.summary,reviewCount}));
 }catch{console.error('Pilot failed; inspect local configuration/output without exporting session text.');process.exitCode=1;}
}
