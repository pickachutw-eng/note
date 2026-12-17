import test from 'node:test';
import assert from 'node:assert/strict';
import {writeDraft,draftKeys,removeMatchingDraft} from '../assets/js/data/draft-store.js';
test('archive prior draft and isolate account prefixes',()=>{
 const storage={getItem(k){return this[k]??null},setItem(k,v){this[k]=v},removeItem(k){delete this[k]}};
 writeDraft(storage,'a:','archive:a:','k','{"old":1}',null);
 writeDraft(storage,'a:','archive:a:','k','{"new":1}',null);
 writeDraft(storage,'b:','archive:b:','k','other',null);
 const keys=draftKeys(storage,'a:','archive:a:');
 assert.equal(keys.length,2);
 assert.deepEqual(JSON.parse(storage[keys.find(k=>k.startsWith('archive:'))]).payload,{old:1});
 removeMatchingDraft(storage,'a:k','wrong');assert.equal(storage['a:k'],'{"new":1}');
 removeMatchingDraft(storage,'a:k','{"new":1}');assert.equal(storage['a:k'],undefined);
 assert.equal(storage['b:k'],'other');
});
