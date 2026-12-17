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

function fixture({remote={title:'old'},write,serialized='draft'}={}) {
 const node={firebaseOriginal:{title:'old'}}, drafts=new Map([['p:k',serialized]]), timers=[], notices=[];
 let current=remote;
 const p=createPersistence({getRef:()=>({once:async()=>({val:()=>current})}),findNode:()=>node,
 storage:{getItem:k=>drafts.get(k),removeItem:k=>drafts.delete(k)},getDraftPrefix:()=> 'p:',
 sameRecord:(a,b)=>JSON.stringify(a)===JSON.stringify(b),
 compareWrite:async(ref,expected,next)=>{if(write)await write(next);current=next;return next;},
 refreshSaveStatus:()=>{},notify:m=>notices.push(m),setTimer:(fn,delay)=>{timers.push({fn,delay});return timers.length;},clearTimer:()=>{}});
 const entry={payload:{title:'new'},serialized:'draft',attempts:0};
 p.pendingCardSaves.set('k',entry);
 return {p,node,drafts,timers,notices,entry};
}
test('remote conflict retains draft and does not overwrite',async()=>{
 let writes=0;const f=fixture({remote:{title:'remote'},write:()=>{writes++;}});
 await f.p.flushCardSave('k');
 assert.equal(writes,0);assert.equal(f.drafts.get('p:k'),'draft');
 assert.equal(f.p.pendingCardSaves.size,0);assert.equal(f.notices.length,1);assert.equal(f.timers.length,0);
});
test('conflict without matching backup retains pending entry',async()=>{
 const f=fixture({remote:{title:'remote'},serialized:'different'});
 await f.p.flushCardSave('k');
 assert.equal(f.p.pendingCardSaves.get('k'),f.entry);assert.equal(f.entry.conflict,true);
 assert.equal(f.timers.length,0);
});
test('transient write failures retry at bounded intervals',async()=>{
 const f=fixture({write:()=>{throw Error('offline');}});
 for(let i=0;i<4;i++)await f.p.flushCardSave('k');
 assert.deepEqual(f.timers.map(t=>t.delay),[2000,4000,8000]);
 assert.equal(f.entry.attempts,4);assert.equal(f.drafts.get('p:k'),'draft');
});
test('edit during write preserves newer draft and schedules next write',async()=>{
 let release,started;const gate=new Promise(r=>release=r), entered=new Promise(r=>started=r);
 const f=fixture({write:async()=>{started();await gate;}});
 const first=f.p.flushCardSave('k');await entered;
 const newer={payload:{title:'newer'},serialized:'newer',running:true,attempts:0};
 f.p.pendingCardSaves.set('k',newer);f.drafts.set('p:k','newer');release();await first;
 assert.equal(f.p.pendingCardSaves.get('k'),newer);assert.equal(newer.running,false);
 assert.equal(f.drafts.get('p:k'),'newer');assert.equal(f.node.firebaseOriginal.title,'new');
 assert.equal(f.timers.at(-1).delay,0);
 await f.p.flushCardSave('k');assert.equal(f.node.firebaseOriginal.title,'newer');assert.equal(f.drafts.size,0);
});
