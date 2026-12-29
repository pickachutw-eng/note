import test from 'node:test';
import assert from 'node:assert/strict';
import {bindEditorTitle,rankMentionCards} from '../assets/js/ui/editor-events.js';
test('title commits only changes and restores blank title',()=>{const events={};const input={value:'',addEventListener:(k,v)=>events[k]=v};const calls=[];bindEditorTitle({root:{querySelector:()=>input},state:{nodeMap:new Map([['a',{title:'Old'}]])},currentNodeId:'a',displayH1Title:'Old',updateDetailField:(...x)=>calls.push(x)});events.blur();assert.equal(input.value,'Old');input.value=' New ';events.blur();assert.deepEqual(calls,[['a','title','New']]);});
test('mention ranking excludes current card and prioritizes exact title',()=>{const nodes=[{id:'self',title:'Alpha'},{id:'b',title:'Alphabet'},{id:'a',title:'Alpha'},{id:'c',title:'Other',content:'alpha'}];assert.deepEqual(rankMentionCards(nodes,'self','alpha',()=> '').map(x=>x.id),['a','b','c']);});

test('card time commits on change or blur, reflects normalized value, and rejects invalid input', async ()=>{
  const {bindCardTimeInput}=await import('../assets/js/ui/editor-events.js');
  const events={}, writes=[];
  let saved='2026-01-01', reports=0;
  const input={value:saved, validationMessage:'', addEventListener:(k,v)=>events[k]=v,
    setCustomValidity(message){this.validationMessage=message;}, reportValidity(){reports++;}, blur(){events.blur();}};
  bindCardTimeInput(input,{read:()=>saved,write:value=>{writes.push(value);saved=value;}});
  input.value='112.'; events.input(); assert.deepEqual(writes,[]);
  input.value='112.1.20'; events.input(); events.change(); events.blur();
  assert.equal(input.value,'2023-01-20'); assert.deepEqual(writes,['2023-01-20']);
  input.value='112.2.30'; events.input(); events.change(); events.blur();
  assert.equal(reports,1); assert.match(input.validationMessage,/卡片時間/); assert.equal(saved,'2023-01-20');
  input.value='2026/2/3'; events.input(); events.keydown({key:'Enter',preventDefault(){}});
  assert.equal(input.value,'2026-02-03'); assert.equal(input.validationMessage,'');
  input.value=''; events.input(); events.blur(); assert.equal(saved,'');
  saved='legacy value'; input.value=saved; events.blur(); assert.equal(reports,1);
});
