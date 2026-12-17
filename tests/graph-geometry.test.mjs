import test from 'node:test';
import assert from 'node:assert/strict';
import { getLinkEndpoints, getArrowPoints } from '../assets/js/graph/geometry.js';
const radius=n=>n.r;
const link={source:{x:0,y:0,r:10},target:{x:100,y:0,r:20},showArrow:true};
test('link padding preserves arrow and reciprocal rules',()=>{
 assert.deepEqual(getLinkEndpoints(link,radius),{x1:12,y1:0,x2:78,y2:0});
 assert.deepEqual(getLinkEndpoints({...link,mutual:true},radius),{x1:12,y1:0,x2:77,y2:0});
 assert.equal(getArrowPoints(link,radius),'80,0 71,4.5 71,-4.5');
});
test('coincident nodes yield finite geometry',()=>{
 const d={source:{x:0,y:0,r:10},target:{x:0,y:0,r:20}};
 assert.deepEqual(getLinkEndpoints(d,radius),{x1:0,y1:0,x2:0,y2:0});
 assert.equal(getArrowPoints(d,radius),'0,0 0,0 0,0');
});
