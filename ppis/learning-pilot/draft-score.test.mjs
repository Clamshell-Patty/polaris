import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {scoreDrafts,scoreFolder} from './draft-score.mjs';
const pair=(id,outcome,area='Synthetic area')=>{const draft={schema:1,id,area,sessionId:'synthetic',createdAt:'2026-11-16T10:00:00Z',sourceSeq:2};return {draft,outcome:outcome?{schema:1,id,sessionId:draft.sessionId,createdAt:draft.createdAt,answeredAt:'2026-11-16T11:00:00Z',sourceSeq:3,outcome}:null};};
const pairs=['used','edited','rejected',null].map((o,i)=>pair(String(i),o));
assert.deepEqual(scoreDrafts(pairs).byArea,[{area:'Synthetic area',used:1,edited:1,rejected:1,pending:1,usedUnchangedRate:1/3}]);
assert.equal(scoreDrafts([pair('x',null)]).byArea[0].usedUnchangedRate,null);assert.equal(scoreDrafts([...pairs,pair('new','used','Another area')]).byArea.length,2);
assert.throws(()=>scoreDrafts([pairs[0],pairs[0]]),/duplicate/);
for(const change of [{id:'other'},{sessionId:'other'},{createdAt:'different'},{answeredAt:'bad'},{answeredAt:'2025-01-01'},{outcome:'accepted'},{sourceSeq:1}])assert.throws(()=>scoreDrafts([{...pairs[0],outcome:{...pairs[0].outcome,...change}}]),/Invalid/);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'draft-score-'));
try{
 assert.deepEqual(scoreFolder(dir).byArea,[]);const p=pair('a'.repeat(64),'used');fs.writeFileSync(path.join(dir,p.draft.id+'.json'),JSON.stringify(p.draft));fs.writeFileSync(path.join(dir,p.draft.id+'.outcome.json'),JSON.stringify(p.outcome));assert.equal(scoreFolder(dir).byArea[0].usedUnchangedRate,1);
 fs.writeFileSync(path.join(dir,'b'.repeat(64)+'.outcome.json'),JSON.stringify(p.outcome));assert.throws(()=>scoreFolder(dir),/Orphan/);
 console.log('PASS draft per-area counts/rate, pending denominator, duplicate/corrupt/mismatched/orphan outcomes; blind score untouched.');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
