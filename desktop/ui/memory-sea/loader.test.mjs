import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

function viewer(saved = new Map()) {
  const handlers={}, elements={}, appended=[], sent=[];
  const element=id=>elements[id]??=( {textContent:'',disabled:false} );
  const parent={postMessage:(...args)=>sent.push(args)};
  let reloads=0;
  const context={parent,location:{origin:'https://polaris.local',reload(){reloads++;}},
    localStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)},
    requestAnimationFrame(){},
    document:{body:{dataset:{}},getElementById:element,querySelector:s=>element(s.slice(1)),
      createElement:()=>({}),head:{append:s=>appended.push(s)}},
    window:{addEventListener:(n,h)=>handlers[n]=h}};
  vm.runInNewContext(readFileSync(new URL('./loader.js',import.meta.url),'utf8'),context);
  const deliver=(data,source=parent,origin=context.location.origin)=>handlers.message({data,source,origin});
  return {context,element,sent,appended,deliver,get reloads(){return reloads;}};
}
const capture={type:'ppis-snapshot',snapshot:'window.PPIS_SNAPSHOT={"records":[]};\n'};

test('off boot never loads renderer, even with a persisted prototype on flag; Start and Stop use the parent',()=>{
  const v=viewer(new Map([['ppis-vis','on']]));
  assert.equal(v.context.document.body.dataset.vis,'off');
  assert.equal(v.appended.length,0);
  v.deliver(capture);assert.equal(v.appended.length,0);
  v.element('visStart').onclick();assert.equal(v.sent.at(-1)[0].type,'ppis-sea-start');
  assert.equal(v.sent.at(-1)[1],'https://polaris.local');
  v.deliver({type:'ppis-sea-state',running:true});v.deliver(capture);
  assert.equal(v.context.document.body.dataset.vis,'on');
  assert.equal(v.appended[0].src,'viewer.js');
  v.element('visKill').onclick();
  assert.equal(v.context.document.body.dataset.vis,'off');
  assert.equal(v.sent.at(-1)[0].type,'ppis-sea-stop');
  v.deliver(capture);assert.equal(v.reloads,0);
});

test('private capture accepts only the local parent and parses JSON without executing it',()=>{
  const v=viewer();
  v.deliver({type:'ppis-sea-state',running:true},{},'https://polaris.local');
  assert.equal(v.context.document.body.dataset.vis,'off');
  v.deliver({type:'ppis-sea-state',running:true});
  v.deliver(capture,{});v.deliver(capture,v.context.parent,'https://outside.invalid');
  assert.equal(v.appended.length,0);
  v.deliver({type:'ppis-snapshot',snapshot:'window.PPIS_SNAPSHOT={"records":[]};globalThis.stolen=true;'});
  assert.equal(v.appended.length,0);assert.equal(v.context.stolen,undefined);
  v.deliver(capture);assert.equal(v.appended[0].src,'viewer.js');
  v.deliver({type:'ppis-snapshot',error:'Refresh unavailable'});
  assert.equal(v.element('status').textContent,'Refresh unavailable');assert.equal(v.reloads,0);
  v.deliver(capture);assert.equal(v.reloads,1);
});

function host(){
  const commands=[],posted=[],handlers={};let replacements=0;
  const makeFrame=()=>({contentWindow:{location:{href:'https://polaris.local/memory-sea/3d.html'},postMessage:(...a)=>posted.push(a)},
    cloneNode:()=>makeFrame(),replaceWith:next=>{frame=next;replacements++;}});
  let frame=makeFrame();
  const context={location:{origin:'https://polaris.local'},document:{getElementById:()=>frame},
    polarisCommand:c=>commands.push(c),window:{addEventListener:(n,h)=>handlers[n]=h}};
  vm.runInNewContext(readFileSync(new URL('../memory-sea.js',import.meta.url),'utf8'),context);
  return {context,commands,posted,get frame(){return frame;},get replacements(){return replacements;},
    send(type,source=frame.contentWindow,origin=context.location.origin){handlers.message({data:{type},source,origin});}};
}

test('host defaults off, resumes active child navigations, destroys frame on Stop and rejects stale messages',()=>{
  const h=host();h.send('ppis-sea-ready');h.send('ppis-sea-refresh');
  assert.equal(h.commands.length,0);assert.equal(h.posted.at(-1)[0].running,false);
  h.send('ppis-sea-start',{});h.send('ppis-sea-start',h.frame.contentWindow,'http://localhost');
  assert.equal(h.commands.length,0);
  h.send('ppis-sea-start');h.send('ppis-sea-start');
  assert.deepEqual(h.commands,['memory-sea:load']);
  h.send('ppis-sea-ready');h.send('ppis-sea-refresh');
  assert.deepEqual(h.commands,['memory-sea:load','memory-sea:load','memory-sea:refresh']);
  h.context.window.polarisMemorySeaResult('private capture',null);
  assert.equal(h.posted.at(-1)[0].snapshot,'private capture');
  assert.equal(h.posted.at(-1)[1],'https://polaris.local');
  const old=h.frame.contentWindow;h.send('ppis-sea-stop');
  assert.equal(h.replacements,1);assert.notEqual(h.frame.contentWindow,old);
  assert.equal(h.frame.src,'https://polaris.local/memory-sea/3d.html');
  const count=h.posted.length;h.context.window.polarisMemorySeaResult('late capture',null);
  assert.equal(h.posted.length,count);
  h.send('ppis-sea-start',old);assert.equal(h.commands.length,3);
  h.send('ppis-sea-ready');assert.equal(h.posted.at(-1)[0].running,false);
  h.send('ppis-sea-start');assert.equal(h.commands.length,4);
  const fresh=host();fresh.send('ppis-sea-ready');assert.equal(fresh.commands.length,0);
});

test('dataset and Details choices persist without persisting the running state',()=>{
  const saved=new Map([['ppis-visualization-corpus','full'],['ppis-details','no']]);
  const v=viewer(saved);
  assert.equal(v.context.document.body.dataset.details,'no');
  v.element('detailsToggle').onclick();assert.equal(saved.get('ppis-details'),'yes');
  const data={views:{current:{records:[{id:'current'}]},full:{records:[{id:'full1'},{id:'full2'}]}}};
  v.deliver({type:'ppis-sea-state',running:true});
  v.deliver({type:'ppis-snapshot',snapshot:'window.PPIS_SNAPSHOT='+JSON.stringify(data)+';'});
  assert.equal(v.context.window.PPIS_CORPUS,'full');
  assert.equal(v.context.window.PPIS_SNAPSHOT.records.length,2);
  v.element('corpus').value='current';v.element('corpus').onchange();
  assert.equal(saved.get('ppis-visualization-corpus'),'current');assert.equal(v.reloads,1);
  assert.equal(saved.has('ppis-vis'),false);
});
