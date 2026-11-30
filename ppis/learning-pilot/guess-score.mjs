import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {projectTimeZone} from '../../Polaris-DSH/settings.mjs';
export function weekOf(value,timeZone=projectTimeZone()){
 const date=new Date(value);if(!Number.isFinite(date.getTime()))throw Error('Invalid date');
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).map(p=>[p.type,p.value]));
 const monday=new Date(Date.UTC(+parts.year,+parts.month-1,+parts.day));monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);return monday.toISOString().slice(0,10);
}
export function scorePairs(pairs,timeZone=projectTimeZone()){
 const groups=new Map();let scored=0,hits=0,unscored=0;const seen=new Set();
 for(const {commit:c,answer:a} of pairs){
  if(!c||!a||c.id!==a.id||seen.has(c.id)||a.committedAt!==c.committedAt||!Number.isFinite(Date.parse(c.committedAt))||!Number.isFinite(Date.parse(a.answeredAt))||Date.parse(a.answeredAt)<Date.parse(c.committedAt))throw Error('Invalid or duplicate commitment/answer pair');
  seen.add(c.id);
  if(c.blind===false||a.scored!==true){unscored++;continue;}
  const selected=a.answer?.selected, guesses=Array.isArray(c.guess)?c.guess:[c.guess];
  if(!Array.isArray(c.options)||!guesses.length||guesses.some(i=>!Number.isInteger(i)||i<0||i>=c.options.length)||new Set(guesses).size!==guesses.length||(!c.multiSelect&&guesses.length!==1)||!Array.isArray(selected)||!selected.length||(!c.multiSelect&&selected.length!==1)||a.answer.custom?.trim())throw Error('Invalid scored choice');
  const indices=selected.map(v=>c.options.indexOf(v)).sort((a,b)=>a-b), expected=[...guesses].sort((a,b)=>a-b);
  const correct=JSON.stringify(indices)===JSON.stringify(expected);
  if(indices.some(i=>i<0)||new Set(indices).size!==indices.length||a.correct!==correct||JSON.stringify(a.guess)!==JSON.stringify(c.guess)||a.area!==c.area||(c.multiSelect?JSON.stringify(a.answerIndices)!==JSON.stringify(indices):a.answerIndex!==indices[0]))throw Error('Score does not match committed prediction');
  const week=weekOf(c.committedAt,timeZone),key=JSON.stringify([c.area,week]);const row=groups.get(key)??{area:c.area,week,scored:0,hits:0};row.scored++;row.hits+=Number(a.correct);groups.set(key,row);scored++;hits+=Number(a.correct);
 }
 return {scored,hits,unscored,byAreaWeek:[...groups.values()].sort((a,b)=>a.week.localeCompare(b.week)||a.area.localeCompare(b.area))};
}
export function scoreFolder(folder,timeZone=projectTimeZone()){
 if(!fs.existsSync(folder))return {...scorePairs([],timeZone),pending:0};
 const read=name=>JSON.parse(fs.readFileSync(path.join(folder,name),'utf8').replace(/^\uFEFF/,''));
 const files=fs.readdirSync(folder),answers=files.filter(n=>/^[a-f0-9]{64}\.answer\.json$/.test(n));
 const pairs=answers.map(name=>({commit:read(name.replace('.answer.json','.json')),answer:read(name)}));
 return {...scorePairs(pairs,timeZone),pending:files.filter(n=>/^[a-f0-9]{64}\.json$/.test(n)).length-answers.length};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const root=path.resolve(process.argv[2]??'.');console.log(JSON.stringify(scoreFolder(path.join(root,'.private/learning-pilot/live-guesses'),projectTimeZone(root)),null,2));}catch{console.error('Scoring refused: invalid private record pair. No records changed.');process.exitCode=1;}
}
