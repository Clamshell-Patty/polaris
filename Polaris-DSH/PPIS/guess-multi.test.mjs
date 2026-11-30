import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {commitGuesses,settleGuesses,eligibleQuestions,registerGuess} from './guess.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'p6-multi-'));const session={id:'fixture',seq:1,header:{},eventAt:()=>undefined};
try{
 const q={id:'x',question:'Which activities?',multi_select:true,options:[{label:'A'},{label:'B'},{label:'C'}]};assert.equal(eligibleQuestions([q]).length,1);
 for(const [n,selected,expected] of [[1,['C','A'],true],[2,['A'],false],[3,['A','B','C'],false],[4,[],null],[5,['A','A'],null]]){
  const rows=commitGuesses(root,session,'c'+n,[{...q,question:q.question+n}],[{id:'x',classification:'choice',area:'Building things',guess:[2,0],confidence:.7}]);assert.deepEqual(rows[0].guess,[0,2]);
  const reveal=settleGuesses(root,rows,[{id:'x',selected}]);assert.equal(reveal[0].correct,expected);assert.deepEqual(reveal[0].guess,['A','C']);
 }
 for(const guess of [[0,0],[-1],[3],[]])assert.equal(commitGuesses(root,session,'bad',[{...q,question:'Invalid '+JSON.stringify(guess)}],[{id:'x',classification:'choice',area:'Building things',guess,confidence:.5}]).length,0);
 const hooks={};registerGuess({llm:{registration:()=>({adapter:{current:()=>({}),modelOf:()=>({baseUrl:'http://127.0.0.1'})}})},on:(n,f)=>hooks[n]=f},{root});fs.mkdirSync(path.join(root,'.private/ppis'),{recursive:true});fs.writeFileSync(path.join(root,'.private/ppis/learning-settings.json'),JSON.stringify({enabled:true,guessFirst:true}));const original={contexts:[],variables:{provider:'fixture',model:'fixture'}};const prompt=await hooks['system-prompt/assemble']({}, {agent:{session}},async()=>original);assert(prompt.contexts[0].text.includes('multi_select:true'));fs.writeFileSync(path.join(root,'.private/ppis/learning-settings.json'),'{}');assert.equal(await hooks['system-prompt/assemble']({}, {agent:{session}},async()=>original),original);
 console.log('PASS: multi-select admission, order-independent exact sets, partial/extra misses, skipped/duplicate answers unscored, invalid guesses, preference/off behavior');
}finally{fs.rmSync(root,{recursive:true,force:true});}
