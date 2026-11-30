import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const make=()=>{const n={textContent:'',title:'',style:{},className:'',disabled:false};n.classList={add:key=>{n.className=[...new Set((n.className+' '+key).trim().split(/\s+/))].join(' ');},remove:key=>{n.className=n.className.split(/\s+/).filter(x=>x!==key).join(' ');},contains:key=>n.className.split(/\s+/).includes(key)};return n;};
const rows=Array.from({length:6},()=>{const first={textContent:'Version'},last=make();return {children:[first,last],firstElementChild:first,lastElementChild:last};});
const cardButtons=rows.map(()=>Array.from({length:6},make));
// One station card body per service carries the state chip, detail line, rows and buttons.
const cells=rows.map((row,i)=>{const value=make(),detail=make();return {appendChild(){},querySelector:s=>s==='.s'?detail:s==='.chip'?value:s==='.dbtns'?{appendChild(){}}:s==='.dbtns button'?cardButtons[i][0]:make(),querySelectorAll:s=>s==='.drow'?[row]:s==='.dbtns button'?cardButtons[i]:[]};});
const tiles=cells;
const pluginStatus=make(),hero=make(),checkButton=make(),messages=[];checkButton.className='btn-refresh';const extras={'dsh-restart':make(),'model-memories':make(),'buildRev':make()};
const context={Date,showPage:()=>{},window:{chrome:{webview:{postMessage:value=>messages.push(value)}}},document:{
 querySelectorAll:s=>s==='#deck .stations > .sta > .in'?cells:[],
 querySelector:()=>hero,createElement:make,getElementById:id=>id==='pluginStatus'?pluginStatus:id==='checkStatus'?checkButton:extras[id]??null
}};
vm.runInNewContext(fs.readFileSync(new URL('./overview.js',import.meta.url),'utf8'),context);
const data={available:true,sampledAt:Date.now(),versions:{polaris:'fixture-polaris',control:'fixture-control'},
 dsh:{state:'Healthy',version:'fixture-upstream'},strata:{state:'Healthy'},lmStudio:{state:'Healthy'},cmps:{state:'RDY',version:'fixture-cmps'},
 ppis:{state:'Healthy',version:'fixture-ppis',docker:'Healthy',memory:'Healthy',mongo:'Healthy',assembly:'Healthy',embeddings:'Healthy'},
 sitrep:{state:'Reachable',version:'fixture-sitrep'},datalink:{phone:'Healthy'}};
context.window.polarisOverview(data);assert.equal(tiles[0].querySelector('.chip').textContent,'RDY','healthy badge uses owner-approved compact label');
for(const [index,label]of [[0,'fixture-upstream'],[2,'fixture-cmps'],[3,'fixture-ppis'],[4,'fixture-sitrep']])assert.equal(rows[index].lastElementChild.textContent,label);
assert(pluginStatus.textContent.includes('fixture-polaris'));assert.equal(extras.buildRev.textContent,'fixture-polaris','sidebar BUILD shows the real revision');assert(pluginStatus.textContent.includes('fixture-control'));
data.dsh.state='Reachable';context.window.polarisOverview(data);assert.equal(tiles[0].querySelector('.chip').textContent,'STBY','reachable badge stays distinct from healthy');assert.equal(tiles[0].querySelector('.chip').className,'cau');assert(tiles[0].querySelector('.chip').title.includes('Reachable'));assert.equal(data.dsh.state,'Reachable','presentation does not mutate evidence');context.window.polarisOverview({...data,sampledAt:Date.now()-21000});assert.equal(tiles[0].querySelector('.chip').textContent,'Failed','unavailable/stale view clears old state');
context.window.polarisOverview({available:false});assert.equal(tiles[2].querySelector('.chip').textContent,'CAUTION','CMPS retains its separate saved-configuration vocabulary');
for(const row of rows)assert.equal(row.lastElementChild.textContent,'—');
console.log('PASS live version feed reaches desktop labels; unavailable samples clear stale labels.');

context.window.polarisBindOverview();
assert.equal(typeof checkButton.onclick,'function','square icon must be wired');
checkButton.onclick();assert.equal(messages.at(-1),'refresh-status');assert(checkButton.disabled);assert(checkButton.classList.contains('checking'));assert.equal(checkButton.textContent,'','icon-only button keeps its contents');
const count=messages.length;checkButton.onclick();assert.equal(messages.length,count,'duplicate click does not enqueue again');
context.window.polarisStatusChecked(null);assert(!checkButton.disabled);assert(!checkButton.classList.contains('checking'));assert.match(checkButton.title,/^Last check \d{2}:\d{2}$/);
cardButtons[0][2].onclick();assert(checkButton.disabled);assert.equal(messages.at(-1),'refresh-status');context.window.polarisStatusChecked('Synthetic failed check');assert(!checkButton.disabled);assert(checkButton.title.includes('Last check'));
data.dsh.state='Healthy';const manual={...data,available:true,manualStatus:true,checkedAt:Date.now()-86400000,sampledAt:Date.now()-86400000};context.window.polarisOverview(manual);assert.equal(tiles[0].querySelector('.chip').textContent,'RDY');assert(tiles[0].querySelector('.s').textContent.includes('Last check'));
context.window.polarisOverview({available:false});assert.equal(tiles[0].querySelector('.chip').textContent,'RDY','reader interruption retains labelled manual snapshot');
assert.equal(cardButtons[0][0].textContent,'Running','healthy station shows Running on its start button');assert.equal(cardButtons[0][0].className,'g');
console.log('PASS manual square/card check wiring, in-flight/duplicate/error controls, icon-only content and retained timed snapshots.');
