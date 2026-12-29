import test from 'node:test';
import assert from 'node:assert/strict';
import { importCandidates, sourceDigest, importId } from '../assets/js/data/candidate-import.js';
import { transitionCandidate, editDraft, promote, targetFor, candidateTime } from '../assets/js/data/ai-inbox.js';
import { importMeta } from '../assets/js/data/candidate-source.js';
import { card, field, list } from '../assets/js/exchange/schema.js';

test('30 imported cards: duplicate protection, review, interrupted batch receipt and retry without data loss',async()=>{
  const cards=Array.from({length:30},(_,i)=>({...card('# Title '+i+'\n\nOriginal body '+i, 'source-'+i),type:'資料卡',
    createdAt:'2020-01-02',groups:['Research/History'],links:i?['source-0']:[],positions:[{board:'board',name:'Research',x:i*20,y:i*10}]}));
  const rows=new Map(), user={uid:'test-owner'};
  const db={ref:path=>({
    once:async()=>({val:()=>structuredClone(rows.get(path)??null)}),
    transaction:async fn=>{
      const next=fn(structuredClone(rows.get(path)??null));
      if(next!==undefined)rows.set(path,structuredClone(next));
      return {committed:next!==undefined,snapshot:{val:()=>structuredClone(next)}};
    }
  })};
  const args={db,workspace:{cards,assets:new Map()},user,digests:new Map(await Promise.all(cards.map(async c=>[c.id,await sourceDigest(c)]))),upload:async()=>assert.fail('no attachments'),guard(){}};
  assert.equal((await importCandidates(args)).added.length,30);
  assert.equal((await importCandidates(args)).duplicates.length,30);
  const nodes=new Map();
  for(const c of cards){
    const id=await importId(user.uid,c.id),path='aiCandidates/'+id,expected=rows.get(path);
    const draft=transitionCandidate(expected,editDraft({...expected,cardTime:candidateTime(expected)},expected,user),'stage');
    rows.set(path,draft);
    const target=targetFor(nodes,'',new Date(),draft);
    // Simulate failure after official card write by intercepting the second
    // candidate transaction. The persisted receipt must make retry safe.
    if(c.id==='source-15'){
      const ref=db.ref;
      let calls=0;
      db.ref=p=>{
        const r=ref(p);
        if(p===path){const txn=r.transaction;r.transaction=async fn=>{if(++calls===2)throw Error('interrupted after official write');return txn(fn);};}
        return r;
      };
      await assert.rejects(promote({db,path:'cards',candidateId:id,expected:draft,draft,target}),/interrupted/);
      db.ref=ref;
      assert.equal(rows.get(path).status,'promoting');
      assert.ok(rows.get('cards/'+c.id));
      const locked=rows.get(path);
      await promote({db,path:'cards',candidateId:id,expected:locked,draft:locked,target});
    } else await promote({db,path:'cards',candidateId:id,expected:draft,draft,target});
    const saved=rows.get('cards/'+c.id);
    assert.equal(rows.get(path).status,'accepted');
    assert.equal(field(saved.rawContent,'noteCreatedAt'),'2020-01-02');
    assert.deepEqual(saved.groups,['Research/History']);
    assert.deepEqual(list(saved.rawContent,'noteLinks'),c.links);
    assert.deepEqual(list(saved.rawContent,'noteCandidates'),[id]);
    assert.equal(saved.content,c.body);
    assert.equal(importMeta(rows.get(path)).id,c.id);
    nodes.set(c.id,{id:c.id,firebaseKey:c.id});
  }
  assert.equal([...rows.keys()].filter(k=>k.startsWith('cards/')).length,30);
  assert.equal((await importCandidates(args)).duplicates.length,30);
});
