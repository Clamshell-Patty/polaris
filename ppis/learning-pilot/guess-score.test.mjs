import assert from 'node:assert/strict';import {scorePairs,weekOf} from './guess-score.mjs';
const pair=(id,area,at,guess=0,choice=0)=>{const commit={id,area,committedAt:at,options:['A','B'],guess};return {commit,answer:{id,area,committedAt:at,answeredAt:at,guess,answer:{selected:[commit.options[choice]]},answerIndex:choice,correct:guess===choice,scored:true}};};
const rows=[pair('a','Building things','2026-11-15T23:00:00Z'),pair('b','Building things','2026-11-15T23:01:00Z',0,1),pair('c','Pace and taste','2026-11-16T12:00:00Z')];
assert.equal(weekOf(rows[0].commit.committedAt,'UTC'),'2026-11-09');assert.equal(weekOf(rows[2].commit.committedAt,'UTC'),'2026-11-16');assert.equal(weekOf('2026-11-15T23:00:00Z','Asia/Tokyo'),'2026-11-16');
assert.deepEqual(scorePairs(rows,'UTC'),{scored:3,hits:2,unscored:0,byAreaWeek:[{area:'Building things',week:'2026-11-09',scored:2,hits:1},{area:'Pace and taste',week:'2026-11-16',scored:1,hits:1}]});
assert.throws(()=>scorePairs([rows[0],rows[0]]));assert.throws(()=>scorePairs([{...rows[0],answer:{...rows[0].answer,answeredAt:'2025-01-01'}}]));assert.throws(()=>scorePairs([{...rows[0],answer:{...rows[0].answer,correct:false}}]));
assert.equal(scorePairs([{...rows[0],answer:{...rows[0].answer,scored:false,answer:{custom:'neither'},correct:null}}]).unscored,1);
console.log('PASS: exact score, area/week grouping in the configured time zone, free text exclusion, duplicate/order/tamper refusal');
const multi={commit:{id:'multi',area:'Building things',committedAt:'2026-11-16T14:00:00Z',options:['A','B','C'],multiSelect:true,guess:[0,2]},answer:{id:'multi',area:'Building things',committedAt:'2026-11-16T14:00:00Z',answeredAt:'2026-11-16T14:01:00Z',guess:[0,2],answer:{selected:['C','A']},answerIndices:[0,2],correct:true,scored:true}};
assert.equal(scorePairs([multi]).hits,1);assert.throws(()=>scorePairs([{...multi,answer:{...multi.answer,answerIndices:[0]}}]));
assert.equal(scorePairs([{...multi,answer:{...multi.answer,answer:{selected:['A']},answerIndices:[0],correct:false}}]).hits,0);
console.log('PASS: multi-select scorer exact sets and legacy single-select compatibility');

assert.equal(scorePairs([{commit:{id:'shown',committedAt:'2026-11-16',blind:false},answer:{id:'shown',committedAt:'2026-11-16',answeredAt:'2026-11-16',scored:true}}]).scored,0,'shown-before-answer is not a blind score');
