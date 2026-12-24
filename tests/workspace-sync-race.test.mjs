import test from 'node:test';
import assert from 'node:assert/strict';
import {createMetadataSync} from '../assets/js/workspace-sync.js';

function fixture() {
  let remote={positions:{a:'[1,2]'}}, beforeTransaction=()=>{};
  const storage={getItem:()=>null,setItem:()=>{}};
  const root={once:async()=>({val:()=>remote}),child:s=>({
    once:async()=>({val:()=>remote[s]}),
    transaction:async update=>{
      await beforeTransaction();
      const next=update(remote[s]);
      if(next===undefined)return {committed:false};
      remote={...remote,[s]:next};
      return {committed:true,snapshot:{val:()=>next}};
    }
  })};
  const sync=createMetadataSync({storage,key:'test',getRef:()=>root,delay:60000});
  return {sync,remote:()=>remote,hook:fn=>{beforeTransaction=fn;},change:v=>{remote={positions:{a:JSON.stringify(v)}};}};
}

test('metadata edit during transaction rebases onto acknowledged value',async()=>{
 const f=fixture(),s=f.sync;
 s.setEnabled(true);
 try {
  await s.pull();s.stage('positions','a',[3,4]);s.commitStages();
  f.hook(()=>{s.stage('positions','a',[5,6]);s.commitStages();});
  await s.flush();
  assert.deepEqual(f.remote().positions,{a:'[3,4]'});
  assert.deepEqual(s.snapshot().positions.a,[5,6]);
  assert.deepEqual(s.exportState().pending.positions.a,{expected:'[3,4]',value:'[5,6]'});
  f.hook(()=>{});await s.flush();
  assert.equal(s.status().count,0);assert.equal(f.remote().positions.a,'[5,6]');
 } finally {s.setEnabled(false);}
});

test('transaction rejects remote change after preliminary read',async()=>{
 const f=fixture(),s=f.sync;s.setEnabled(true);
 try {
  await s.pull();s.stage('positions','a',[3,4]);s.commitStages();
  f.hook(()=>f.change([9,9]));
  await s.flush();
  assert.equal(s.status().conflict,true);assert.equal(s.status().count,1);
  assert.equal(f.remote().positions.a,'[9,9]');
  assert.deepEqual(s.snapshot().positions.a,[3,4]);
 } finally {s.setEnabled(false);}
});

test('retired bookmarks are ignored without modifying existing cloud records',async()=>{
  const f=fixture(),s=f.sync;
  f.remote().bookmarks={old:JSON.stringify({name:'old'})};
  s.setEnabled(true);
  try {
    const {data}=await s.pull();
    assert.equal('bookmarks' in data,false);
    assert.equal(s.stage('bookmarks','old',null),false);
    s.stage('positions','a',[4,5]);
    await s.flush();
    assert.equal(f.remote().bookmarks.old,JSON.stringify({name:'old'}));
  } finally {s.setEnabled(false)}
});
