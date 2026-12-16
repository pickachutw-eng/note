import test from 'node:test';
import assert from 'node:assert/strict';
import {createPersistence} from '../assets/js/data/persistence.js';
test('successful write clears only matching draft',async()=>{
 const node={firebaseOriginal:{title:'old'}}, drafts=new Map([['p:k','draft']]);
 const p=createPersistence({getRef:()=>({once:async()=>({val:()=>({title:'old'})})}),findNode:()=>node,storage:{getItem:k=>drafts.get(k),removeItem:k=>drafts.delete(k)},getDraftPrefix:()=> 'p:',sameRecord:(a,b)=>JSON.stringify(a)===JSON.stringify(b),compareWrite:async(ref,expected,next)=>next,refreshSaveStatus:()=>{},notify:()=>{}});
 p.pendingCardSaves.set('k',{payload:{title:'new'},serialized:'draft',attempts:0});
 await p.flushCardSave('k');
 assert.equal(p.pendingCardSaves.size,0);assert.equal(drafts.size,0);assert.equal(node.firebaseOriginal.title,'new');
});
