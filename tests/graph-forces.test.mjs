import test from 'node:test';
import assert from 'node:assert/strict';
import {applyTypeDynamics,createConceptRepelForce} from '../assets/js/graph/forces.js';
test('concept velocity is amplified and capped; other types untouched',()=>{
 const nodes=[{type:'concept',vx:10,vy:-10},{type:'concept',vx:1},{type:'source',vx:10}];
 applyTypeDynamics(nodes);
 assert.deepEqual(nodes,[{type:'concept',vx:4,vy:-4},{type:'concept',vx:1.012,vy:0},{type:'source',vx:10}]);
});
test('repulsion is symmetric and ignores nonconcept nodes',()=>{
 const d3={quadtree(points){return {visit(fn){for(const p of points)fn({data:p},p.x,p.y,p.x,p.y);}}}};
 const nodes=[{type:'concept',x:0,y:0,vx:0,vy:0},{type:'concept',x:10,y:0,vx:0,vy:0},{type:'source',x:5,y:0,vx:0,vy:0}];
 const force=createConceptRepelForce(d3,()=>20);force.initialize(nodes);force(1);
 assert.ok(nodes[0].vx<0);assert.equal(nodes[0].vx,-nodes[1].vx);assert.equal(nodes[2].vx,0);
});
