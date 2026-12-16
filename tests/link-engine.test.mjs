import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAliasIndex} from '../assets/js/core/card-index.js';
import {rebuildLinkState,updateOutgoingLinks} from '../assets/js/core/link-engine.js';
test('full and incremental link updates agree',()=>{
 const nodes=[{id:'a',title:'A',links:['B']},{id:'b',title:'B',links:['A']},{id:'c',title:'C',links:[]}];
 const state={nodes,nodeMap:new Map(nodes.map(n=>[n.id,n]))};
 const index=buildAliasIndex(nodes);
 rebuildLinkState(state,index);
 assert.deepEqual(nodes[1].incoming,['a']);
 nodes[0].links=['C'];updateOutgoingLinks(state,index,nodes[0]);
 const snapshot=()=>JSON.stringify({links:state.links.map(l=>l.source+'>'+l.target).sort(),nodes:nodes.map(n=>[n.incoming,n.outgoing,n.citeCount,[...n.neighbors].sort()])});
 const incremental=snapshot();rebuildLinkState(state,index);assert.equal(snapshot(),incremental);
});
