import test from 'node:test';
import assert from 'node:assert/strict';
import {arrangeLocalGraph} from '../assets/js/graph/layout.js';
test('local layout separates overlapping nodes within movement limits and leaves distant nodes untouched',()=>{
 const a={id:'a',x:0,y:0},b={id:'b',x:0,y:0},c={id:'c',x:1000,y:1000};
 const state={nodes:[a,b,c],nodeMap:new Map([a,b,c].map(n=>[n.id,n])),force:{linkDistance:100}};
 let saved;
 arrangeLocalGraph({state,layoutRadius:()=>20,saveLayout:n=>saved=n},a);
 assert.ok(Math.hypot(a.x-b.x,a.y-b.y)>0);
 assert.ok(Math.hypot(a.x,a.y)<=24.000001);
 assert.ok(Math.hypot(b.x,b.y)<=24.000001);
 assert.deepEqual([c.x,c.y],[1000,1000]);
 assert.ok(saved.includes(a));assert.ok(!saved.includes(c));
});
