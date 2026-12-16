import test from 'node:test';
import assert from 'node:assert/strict';
import {buildInitialLinks,renameLinkEndpoints} from '../assets/js/core/link-engine.js';
import {replaceCards,changeCardId} from '../assets/js/core/card-store.js';
test('initial graph and ID change preserve references',()=>{
 const nodes=['a','b'].map(id=>({id,title:id,links:id==='a'?['b']:[],neighbors:new Set(),incoming:new Set(),outgoing:new Set(),citeCount:0}));
 const {nodeMap,links}=buildInitialLinks(nodes);
 const state={links};replaceCards(state,nodes,nodeMap);
 changeCardId(state,nodes[1],'c');renameLinkEndpoints(state,'b','c');
 assert.equal(state.nodeMap.has('b'),false);
 assert.equal(state.links[0].target,'c');
 assert.deepEqual(nodes[0].outgoing,['c']);
 assert.ok(nodes[0].neighbors.has('c'));
});
