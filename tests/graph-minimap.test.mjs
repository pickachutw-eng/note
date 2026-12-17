import test from 'node:test';
import assert from 'node:assert/strict';
import {createMinimap} from '../assets/js/graph/minimap.js';
test('minimap snapshots exclude invalid coordinates and links',()=>{
 const n={id:'a',x:10,y:20};const state={nodes:[n,{id:'b',x:NaN,y:0}],activeNodes:[n],links:[{source:'a',target:'b'}],minimap:{}};
 const m=createMinimap({state,getNodeRadius:()=>20,getNodeColor:()=> 'red',getNodeOpacity:()=>1,sourceId:l=>l.source,targetId:l=>l.target});
 m.captureGlobalSnapshot();assert.equal(state.minimap.snapshotNodes.length,1);assert.deepEqual(state.minimap.snapshotLinks,[]);assert.deepEqual(m.minimapProject(10,20),{x:108,y:67});
 state.nodes=[];m.captureGlobalSnapshot();assert.equal(state.minimap.world,null);assert.deepEqual(m.minimapProject(0,0),{x:108,y:67});
});
