import test from 'node:test';
import assert from 'node:assert/strict';
import {replaceCards,addCard,removeCard} from '../assets/js/core/card-store.js';
test('card collections and ID map stay aligned',()=>{
 const state={}, a={id:'a'}, b={id:'b'}, c={id:'c'};
 replaceCards(state,[a]);addCard(state,b);
 assert.deepEqual(state.nodes,[a,b]);assert.equal(state.rawCards,state.nodes);
 removeCard(state,'a');addCard(state,c);
 assert.deepEqual(state.nodes,[b,c]);assert.deepEqual(state.rawCards,[b,c]);
 assert.deepEqual([...state.nodeMap.keys()],['b','c']);
});
