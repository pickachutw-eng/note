import test from 'node:test';
import assert from 'node:assert/strict';
import {bindEditorTitle,rankMentionCards} from '../assets/js/ui/editor-events.js';
test('title commits only changes and restores blank title',()=>{const events={};const input={value:'',addEventListener:(k,v)=>events[k]=v};const calls=[];bindEditorTitle({root:{querySelector:()=>input},state:{nodeMap:new Map([['a',{title:'Old'}]])},currentNodeId:'a',displayH1Title:'Old',updateDetailField:(...x)=>calls.push(x)});events.blur();assert.equal(input.value,'Old');input.value=' New ';events.blur();assert.deepEqual(calls,[['a','title','New']]);});
test('mention ranking excludes current card and prioritizes exact title',()=>{const nodes=[{id:'self',title:'Alpha'},{id:'b',title:'Alphabet'},{id:'a',title:'Alpha'},{id:'c',title:'Other',content:'alpha'}];assert.deepEqual(rankMentionCards(nodes,'self','alpha',()=> '').map(x=>x.id),['a','b','c']);});
