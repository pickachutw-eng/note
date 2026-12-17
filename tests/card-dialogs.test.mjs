import test from 'node:test';
import assert from 'node:assert/strict';
import {createCardDialogs} from '../assets/js/ui/card-dialogs.js';
const element=()=>({value:'',classList:{add(){},remove(){}},querySelectorAll:()=>[]});
test('empty search and link statistics preserve messages',()=>{
 const els=Object.fromEntries(['topbarSearchInput','searchModalSummary','searchModalResults','searchModal','linkStatsSummary','linkStatsResults','linkStatsModal'].map(k=>[k,element()]));
 const ui=createCardDialogs({els,state:{nodes:[],typeConfig:{}}});ui.performTopbarSearch();assert.match(els.searchModalSummary.textContent,/請先輸入/);ui.openLinkStatsModal();assert.match(els.linkStatsSummary.textContent,/尚未讀取/);
 assert.equal(ui.getCardTotalLinkCount({outgoing:['a'],incoming:['b','c']}),3);assert.equal(ui.getCardTotalLinkCount({refCount:2,citeCount:3}),5);
});
