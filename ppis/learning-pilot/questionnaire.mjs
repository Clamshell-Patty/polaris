import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {hash,privatePath} from './baseline.mjs';

export const questionSetId='polaris-fresh-decisions-20261115-v2';
export const html=fs.readFileSync(new URL('./questionnaire.html',import.meta.url),'utf8');
export const questions=JSON.parse(html.match(/<script id="question-set" type="application\/json">([\s\S]*?)<\/script>/)[1]);

export function convert(packet,file='owner-questionnaire.json'){
 if(packet.schema!==1||packet.questionSetId!==questionSetId||JSON.stringify(packet.questions)!==JSON.stringify(questions))throw Error('Questionnaire differs from the frozen source');
 if(packet.reviewed!==true)throw Error('Owner review checkbox required');
 if(!packet.answers||typeof packet.answers!=='object'||Array.isArray(packet.answers))throw Error('Invalid answers');
 const candidates=[];
 for(const [id,a]of Object.entries(packet.answers)){
  const q=questions.find(q=>q.id===id);
  if(!q||!a||typeof a.explanation!=='string'||!['option','other','unclear',null].includes(a.kind)||!Number.isFinite(Date.parse(a.updatedAt)))throw Error('Invalid answer');
  if(a.kind==='option'?(!Number.isInteger(a.choice)||a.choice<0||a.choice>=q.options.length):a.choice!==null)throw Error('Invalid choice');
  candidates.push({id:questionSetId+'-'+id,source:'owner-questionnaire',file,date:a.updatedAt,project:null,area:q.area,partition:q.partition,question:q.question,options:q.options,answerIndex:a.kind==='option'?a.choice:null,answer:a.kind==='option'?q.options[a.choice]:a.kind==='other'?'It depends / none of these fit':a.kind==='unclear'?'Question unclear / premise does not fit me':'',explanation:a.explanation,responseKind:a.kind,provenance:'Owner selected an option or supplied text in the fresh questionnaire'});
 }
 candidates.sort((a,b)=>a.id.localeCompare(b.id));
 const train=candidates.filter(d=>d.partition==='learning'),exam=candidates.filter(d=>d.partition==='validation'),scored=exam.filter(d=>d.answerIndex!==null);
 if(!scored.length)throw Error('No scoreable validation answers');
 const data={policy:'Question partitions fixed before collection: 20 learning, 40 validation; no explanations in prediction prompts',questionSetId,questionSetHash:hash(JSON.stringify(questions)),train,exam,scored};
 return {accepted:true,acceptedAt:packet.exportedAt,hash:hash(JSON.stringify(data)),data};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const [root,input,out]=process.argv.slice(2);privatePath(root,out);
  const packet=JSON.parse(fs.readFileSync(input,'utf8').replace(/^\uFEFF/,'')),frozen=convert(packet,path.resolve(input));
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out,'answers.json'),JSON.stringify(packet,null,2)+'\n',{flag:'wx'});
  fs.writeFileSync(path.join(out,'split.json'),JSON.stringify(frozen,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({learning:frozen.data.train.length,heldOut:frozen.data.exam.length,scored:frozen.data.scored.length,nonScored:frozen.data.exam.length-frozen.data.scored.length}));
 }catch{console.error('Import stopped. Use a reviewed export from this questionnaire and a new private output folder. No model or memory operation was performed.');process.exitCode=1;}
}
