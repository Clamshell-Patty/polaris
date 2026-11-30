import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
import {html,questions,questionSetId,convert} from './questionnaire.mjs';
import {prompt,hash} from './baseline.mjs';
assert.equal(questions.length,60);assert.equal(questions.filter(q=>q.partition==='learning').length,20);assert.equal(new Set(questions.map(q=>q.area)).size,12);assert.deepEqual(questions.map(q=>q.id),Array.from({length:60},(_,i)=>'q'+String(i+1).padStart(2,'0')));
const answer=(kind,choice,explanation='verbatim\ncontext')=>({kind,choice,explanation,updatedAt:'2026-11-14T12:00:00Z'});
const packet={schema:1,questionSetId,questions,reviewed:true,exportedAt:'2026-11-14T12:00:00Z',answers:{q01:answer('option',0),q02:answer('option',2),q03:answer('other',null),q05:answer('unclear',null),q06:answer(null,null)}};
const frozen=convert(packet);assert.equal(frozen.data.train.length,1);assert.equal(frozen.data.exam.length,4);assert.equal(frozen.data.scored.length,1);assert.equal(frozen.data.scored[0].answerIndex,2);assert.equal(frozen.data.scored[0].explanation,'verbatim\ncontext');assert.equal(frozen.hash,hash(JSON.stringify(frozen.data)));assert.ok(!JSON.stringify(prompt(frozen.data.scored[0])).includes('verbatim'));
assert.throws(()=>convert({...packet,reviewed:false}));assert.throws(()=>convert({...packet,questions:questions.slice(1)}));assert.throws(()=>convert({...packet,answers:{q02:answer('option',9)}}));assert.throws(()=>convert({...packet,answers:{q99:answer('option',0)}}));assert.throws(()=>convert({...packet,answers:{q02:answer('other',null)}}));
// Exercise the actual page script offline; this is not a visual/browser check.
class Element{
 constructor(tag){this.tag=tag;this.children=[];this.listeners={};this.value='';this.checked=false;this.files=[];}
 append(...items){this.children.push(...items);for(const item of items)if(item.id)elements.set(item.id,item);}
 replaceChildren(){this.children=[];}
 addEventListener(name,fn){this.listeners[name]=fn;}
 click(){if(this.tag==='a')downloadName=this.download;else this.onclick?.();}
}
const elements=new Map();for(const id of ['question-set','jump','count','progress','card','prev','clear','next','reviewed','save','restore','status'])elements.set(id,new Element('div'));
elements.get('question-set').textContent=JSON.stringify(questions);
let blob,downloadName;const storage=new Map();
const context=vm.createContext({document:{getElementById:id=>elements.get(id),createElement:tag=>new Element(tag)},localStorage:{setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k)},Blob,URL:{createObjectURL:b=>(blob=b,'blob:synthetic'),revokeObjectURL:()=>{}},setTimeout:fn=>fn()});
vm.runInContext(html.match(/<script>\s*([\s\S]*?)<\/script>/)[1],context);
const radio=i=>elements.get('card').children[1].children[i+1].children[0];
radio(1).listeners.change();elements.get('explanation').value='Line one\n第二行';elements.get('explanation').listeners.input();assert.equal(elements.get('count').textContent,'1 / 60 answered');
elements.get('next').onclick();radio(2).listeners.change();elements.get('next').onclick();radio(4).listeners.change();elements.get('next').onclick();radio(5).listeners.change();elements.get('reviewed').checked=true;elements.get('save').onclick();
const exported=JSON.parse(await blob.text());assert.equal(downloadName,'polaris-questionnaire-answers.json');assert.equal(exported.answers.q01.explanation,'Line one\n第二行');assert.equal(exported.answers.q03.kind,'other');assert.equal(exported.answers.q04.kind,'unclear');assert.equal(convert(exported).data.scored.length,1);
elements.get('clear').onclick();assert.equal(elements.get('reviewed').checked,false);assert.equal(elements.get('count').textContent,'3 / 60 answered');
elements.get('restore').files=[{text:async()=>JSON.stringify(exported)}];await elements.get('restore').onchange();assert.equal(elements.get('count').textContent,'4 / 60 answered');assert.equal(elements.get('reviewed').checked,true);
// Answers saved from the earlier 30-question page carry over; they are never accepted as a finished 60-question export.
const earlier={schema:1,questionSetId:'polaris-fresh-decisions-20261114-v1',questions:questions.slice(0,30),reviewed:true,exportedAt:'2026-11-14T12:00:00Z',answers:{q01:answer('option',1),q07:answer('other',null)}};
elements.get('restore').files=[{text:async()=>JSON.stringify(earlier)}];await elements.get('restore').onchange();assert.equal(elements.get('count').textContent,'2 / 60 answered');assert.equal(elements.get('reviewed').checked,false);
elements.get('save').onclick();const carried=JSON.parse(await blob.text());assert.equal(carried.questionSetId,questionSetId);assert.equal(carried.questions.length,60);assert.equal(carried.answers.q01.choice,1);assert.throws(()=>convert(earlier));assert.throws(()=>convert(carried));
console.log('PASS: fixed split, exact choices, verbatim explanations, bad-input refusal; actual page script selection, navigation, draft, JSON export/import and clearing. Browser appearance unverified.');

const temp=fs.mkdtempSync(path.join(os.tmpdir(),'polaris-questionnaire-test-'));
try{
 fs.mkdirSync(path.join(temp,'.private'));const input=path.join(temp,'synthetic.json'),out=path.join(temp,'.private','result');fs.writeFileSync(input,JSON.stringify(packet));
 const run=destination=>spawnSync(process.execPath,[fileURLToPath(new URL('./questionnaire.mjs',import.meta.url)),temp,input,destination],{encoding:'utf8'});
 assert.equal(run(out).status,0);assert.equal(JSON.parse(fs.readFileSync(path.join(out,'split.json'),'utf8')).data.scored.length,1);assert.equal(run(out).status,1);assert.equal(run(path.join(temp,'outside')).status,1);assert.ok(!fs.existsSync(path.join(temp,'outside')));
 console.log('PASS: CLI private import, existing-output refusal and outside-private refusal.');
}finally{if(path.dirname(temp)!==fs.realpathSync(os.tmpdir())||!path.basename(temp).startsWith('polaris-questionnaire-test-'))throw Error('Unexpected cleanup target');fs.rmSync(temp,{recursive:true});}
