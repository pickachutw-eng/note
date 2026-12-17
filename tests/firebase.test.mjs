import test from 'node:test';
import assert from 'node:assert/strict';
import {getFirebaseDatabase,escapeFirebaseKey} from '../assets/js/data/firebase.js';
test('database requires authorization and configuration',()=>{
 let initialized=0;const db={};const sdk={apps:[],initializeApp(){initialized++;this.apps.push({});},database:()=>db};
 const config={databaseURL:'url',apiKey:'key',projectId:'project'};
 assert.throws(()=>getFirebaseDatabase(sdk,config,null));
 assert.throws(()=>getFirebaseDatabase(sdk,{},{}));
 assert.equal(initialized,0);
 assert.equal(getFirebaseDatabase(sdk,config,{}),db);
 assert.equal(getFirebaseDatabase(sdk,config,{}),db);
 assert.equal(initialized,1);
 assert.equal(escapeFirebaseKey('a/b.c'),'a_b_c');
});
