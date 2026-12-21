import test from 'node:test';
import assert from 'node:assert/strict';
import {visibleGroupEntries,buildLocalGraph,buildDisplayLinks,hasPosition,getStableAngleFromId} from '../assets/js/graph/graph-model.js';
test('local graph preserves node order, depth and induced links',()=>{
 const nodes=[{id:'a',neighbors:new Set(['b'])},{id:'b',neighbors:new Set(['a','c'])},{id:'c',neighbors:new Set(['b'])}];
 const links=[{source:'a',target:'b'},{source:nodes[1],target:nodes[2]}];
 const state={nodes,links,nodeMap:new Map(nodes.map(n=>[n.id,n]))};
 assert.deepEqual(buildLocalGraph(state,'a',1),{nodes:nodes.slice(0,2),links:links.slice(0,1)});
 assert.deepEqual(buildLocalGraph(state,'a',2),{nodes,links});
 assert.deepEqual(buildLocalGraph(state,'missing'),{nodes,links});
});
test('reciprocal links collapse without mutating input',()=>{
 const links=[{source:'a',target:'b'},{source:'b',target:'a'}];
 const display=buildDisplayLinks(links,false);
 assert.equal(display.length,1);assert.equal(display[0].mutual,true);assert.equal(display[0].showArrow,false);assert.equal(links[0].mutual,undefined);
 assert.equal(hasPosition({x:0,y:0}),true);assert.equal(hasPosition({x:NaN,y:0}),false);
 assert.equal(getStableAngleFromId('a'),getStableAngleFromId('a'));
});

test('global frames follow only a visible preview and its exact primary path', () => {
  const preview = {id:'a', group:'A/B'}, peer = {id:'b', group:'A/B'};
  const buckets = new Map([['A',[{id:'c', group:'A'}]], ['A/B',[peer,preview]]]);
  assert.deepEqual(visibleGroupEntries(buckets,'global',preview), [['A/B',[peer,preview]]]);
  for (const hidden of [null, undefined, {id:'d',group:''}, {id:'e',group:'A/B'}]) {
    assert.deepEqual(visibleGroupEntries(buckets,'global',hidden), []);
  }
  assert.deepEqual(visibleGroupEntries(buckets,'local',null), [...buckets]);
});
