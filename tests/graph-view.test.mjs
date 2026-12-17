import test from 'node:test';
import assert from 'node:assert/strict';
import { initializeGraphView } from '../assets/js/graph/view.js';
test('graph view preserves layers, zoom filters and callbacks',()=>{
 const layers=[],handlers={},calls=[]; let filter,extent;
 const selection={selectAll(){return this},remove(){return this},append(tag){layers.push(tag);return this},attr(){return this},classed(){return this},call(){return this}};
 const zoom={filter(fn){filter=fn;return this},clickDistance(n){assert.equal(n,5);return this},scaleExtent(v){extent=v;return this},on(n,fn){handlers[n]=fn;return this}};
 const state={minimap:{visible:false}};
 initializeGraphView({d3:{select:()=>selection,zoom:()=>zoom},state,resizeGraph:()=>calls.push('resize'),showMinimap:()=>calls.push('show'),hideMinimapSoon:()=>calls.push('hide'),rememberGraphView:()=>calls.push('remember'),updateMinimapViewport:()=>calls.push('viewport')});
 assert.deepEqual(layers,['g','defs','marker','path','g','g','g','g']);assert.deepEqual(extent,[0.02,4]);
 assert.equal(filter({type:'mousedown',button:0}),false);assert.equal(filter({type:'mousedown',button:2}),true);assert.equal(filter({type:'wheel'}),true);
 handlers.start({sourceEvent:{button:2}});handlers.zoom({transform:{}});handlers.end({sourceEvent:{button:2}});
 assert.deepEqual(calls,['resize','show','viewport','hide','remember']);
});
