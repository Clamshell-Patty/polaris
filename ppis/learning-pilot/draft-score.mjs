import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
export function scoreDrafts(pairs){
 const groups=new Map(),seen=new Set();
 for(const {draft:d,outcome:o} of pairs){
  if(!d||d.schema!==1||typeof d.area!=='string'||!d.area||!Number.isFinite(Date.parse(d.createdAt))||seen.has(d.id))throw Error('Invalid or duplicate draft');
  seen.add(d.id);
  const row=groups.get(d.area)??{area:d.area,used:0,edited:0,rejected:0,pending:0};
  if(!o)row.pending++;
  else{
   if(o.schema!==1||o.id!==d.id||o.sessionId!==d.sessionId||o.createdAt!==d.createdAt||!['used','edited','rejected'].includes(o.outcome)||!Number.isFinite(Date.parse(o.answeredAt))||Date.parse(o.answeredAt)<Date.parse(d.createdAt)||!Number.isSafeInteger(o.sourceSeq)||o.sourceSeq<d.sourceSeq)throw Error('Invalid draft outcome');
   row[o.outcome]++;
  }
  groups.set(d.area,row);
 }
 return {metric:'Owner-reported draft acceptance; separate from blind prediction accuracy',byArea:[...groups.values()].sort((a,b)=>a.area.localeCompare(b.area)).map(r=>({...r,usedUnchangedRate:r.used+r.edited+r.rejected?r.used/(r.used+r.edited+r.rejected):null}))};
}
export function scoreFolder(folder){
 if(!fs.existsSync(folder))return scoreDrafts([]);
 const names=fs.readdirSync(folder),read=n=>JSON.parse(fs.readFileSync(path.join(folder,n),'utf8'));
 const drafts=names.filter(n=>/^[a-f0-9]{64}\.json$/.test(n));
 for(const n of names.filter(n=>/^[a-f0-9]{64}\.outcome\.json$/.test(n)))if(!drafts.includes(n.replace('.outcome.json','.json')))throw Error('Orphan draft outcome');
 return scoreDrafts(drafts.map(n=>{const draft=read(n);if(draft.id!==n.slice(0,-5))throw Error('Draft filename mismatch');const out=n.replace('.json','.outcome.json');return {draft,outcome:names.includes(out)?read(out):null};}));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{console.log(JSON.stringify(scoreFolder(path.join(path.resolve(process.argv[2]??'.'),'.private/learning-pilot/drafts')),null,2));}
 catch{console.error('Scoring refused: invalid private draft records. Nothing changed.');process.exitCode=1;}
}
