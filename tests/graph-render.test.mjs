import test from 'node:test';
import assert from 'node:assert/strict';
import {renderGraphModule} from '../assets/js/graph/render.js';
import {setupGraphContextMenuNativeListenersModule} from '../assets/js/graph/gestures.js';
test('empty graph renders and refreshes selection',()=>{
 const calls=[];const sel={selectAll(){return this},data(v){assert.deepEqual(v,[]);return this},join(){return this},attr(){return this},call(){return this},select(){return this},style(){return this},classed(){return this},on(){return this},raise(){return this},text(){return this}};
 const drag={on(){return this}};const state={activeNodes:[],activeLinks:[],gLinks:sel,gArrows:sel,gNodes:sel,svg:sel};
 renderGraphModule({state,d3:{drag:()=>drag},getVisibleLinks:x=>x,resolveLinksToActiveNodes:x=>x,buildDisplayLinks:x=>x,renderSpatialGroups:()=>calls.push('groups'),updateMinimapViewport:()=>calls.push('viewport'),refreshGraphSelection:()=>calls.push('selection')});
 assert.deepEqual(calls,['groups','viewport','selection']);
});
test('native gesture initialization is idempotent',()=>{
 const old=globalThis.document;globalThis.document={getElementById:()=>({dataset:{contextMenuReady:'1'}})};
 try{assert.doesNotThrow(()=>setupGraphContextMenuNativeListenersModule({}));}finally{if(old===undefined)delete globalThis.document;else globalThis.document=old;}
});
