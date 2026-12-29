import test from 'node:test';
import assert from 'node:assert/strict';
import { organizationFields, latestOrganization } from '../assets/js/data/organization-review.js';
import { editDraft, promote, targetFor } from '../assets/js/data/ai-inbox.js';
import { list, field } from '../assets/js/exchange/schema.js';
const owner={uid:'owner'};
const candidate={title:'原標題',content:'原正文',type:'資料卡',provider:'手動貼入',authorUid:'owner',status:'pending',revision:3,createdAt:1000,updatedAt:2000,suggestedGroups:['原群組'],suggestedLinks:['old']};
const proposal={baseRevision:3,baseCreatedAt:1000,updatedAt:4,provider:'ChatGPT',type:'判斷卡',groups:['原群組','新群組'],outgoing:[{id:'out',reason:'理由'}],incoming:[{id:'source',reason:'反向'}]};
test('prefill only organization fields, preserve old references, skip obsolete and invalid proposals',()=>{
  const before=structuredClone(candidate);
  const f=organizationFields(candidate,{a:proposal,b:{...proposal,baseRevision:2,updatedAt:5}});
  assert.equal(f.type,'判斷卡');
  assert.deepEqual(f.groups,['原群組','新群組']);
  assert.deepEqual(f.relations.map(r=>r.id),['old','out']);
  assert.deepEqual(f.incoming,['source']);
  assert.deepEqual(candidate,before);
  const edited=editDraft({...candidate,type:'問題卡',suggestedGroups:['原群組'],relationReview:f.relations.filter(r=>r.id!=='out'),incomingLinks:[],organizationConfirmed:true},candidate,owner);
  assert.equal(edited.type,'問題卡'); assert.equal(edited.content,candidate.content);
  assert.deepEqual(edited.suggestedLinks,['old']); assert.equal(edited.incomingLinks,undefined);
  assert.equal(latestOrganization(edited,{a:{...proposal,baseRevision:edited.revision}}),null);
  assert.equal(latestOrganization({...candidate,revision:4},{a:proposal}),null);
  assert.equal(latestOrganization({...candidate,createdAt:999},{a:proposal}),null);
  const unavailable=organizationFields(candidate,{a:proposal},{groupExists:()=>false,outgoingExists:()=>false,incomingExists:()=>false});
  assert.deepEqual(unavailable.groups,['原群組']); assert.deepEqual(unavailable.incoming,[]); assert.equal(unavailable.skipped,3);
});
function fixture() {
  const data={aiCandidates:{c:structuredClone(candidate)},cards:{s:{id:'source',title:'原卡',content:'不能改',rawContent:'---\nid: source\nnoteLinks: ["prior"]\n---\n# 原卡\n\n不能改'},z:{id:'other',content:'其他'}}};
  let failReceipt=false, failCards=false;
  const db={ref(path) {
    const parts=path.split('/'), get=()=>parts.reduce((o,k)=>o?.[k],data)??null;
    return {once:async()=>({val:()=>structuredClone(get())}),transaction:async fn=>{
      const cur=get(), next=fn(structuredClone(cur));
      if(path==='cards' && failCards) {failCards=false; return {committed:false,snapshot:{val:()=>cur}};}
      if(path==='aiCandidates/c' && next?.status==='accepted' && failReceipt) {failReceipt=false; throw Error('receipt interrupted');}
      if(next!==undefined){const obj=parts.slice(0,-1).reduce((o,k)=>o[k],data);obj[parts.at(-1)]=structuredClone(next);}
      return {committed:next!==undefined,snapshot:{val:()=>structuredClone(next)}};
    }};
  }};
  const nodes=new Map([['source',{id:'source',firebaseKey:'s',firebaseOriginal:data.cards.s,rawContent:data.cards.s.rawContent}]]);
  const f=organizationFields(candidate,{a:proposal});
  const draft=editDraft({...candidate,type:f.type,suggestedGroups:f.groups,relationReview:f.relations,incomingLinks:f.incoming,organizationConfirmed:true},candidate,owner);
  const target=targetFor(nodes,'',new Date('2026-01-01T00:00:00'),draft);
  return {data,db,nodes,draft,target,failReceipt(){failReceipt=true},failCards(){failCards=true}};
}
test('collection with incoming references is atomic and retry after receipt failure is idempotent',async()=>{
  const f=fixture(),args={...f,path:'cards',candidateId:'c',expected:f.data.aiCandidates.c};
  const before=structuredClone(f.data.cards);
  f.failCards();
  await assert.rejects(promote(args),/資料已由其他操作變更/);
  assert.deepEqual(f.data.cards,before);
  assert.equal(f.data.aiCandidates.c.status,'promoting');
  f.failReceipt();
  await assert.rejects(promote({...args,expected:f.data.aiCandidates.c}),/receipt interrupted/);
  const official=f.data.cards[f.target.key];
  assert.equal(official.content,'原正文'); assert.equal(field(official.rawContent,'type'),'判斷卡');
  assert.deepEqual(list(official.rawContent,'noteLinks'),['old','out']);
  assert.equal(f.data.cards.s.content,before.s.content);
  assert.equal(f.data.cards.s.title,before.s.title);
  assert.deepEqual(list(f.data.cards.s.rawContent,'noteLinks'),['prior',f.target.id]);
  assert.deepEqual(f.data.cards.z,before.z);
  await promote({...args,expected:f.data.aiCandidates.c});
  assert.equal(f.data.aiCandidates.c.status,'accepted');
  assert.deepEqual(list(f.data.cards.s.rawContent,'noteLinks'),['prior',f.target.id]);
});
test('missing incoming source aborts without materializing or changing another card',async()=>{
  const f=fixture(); delete f.data.cards.s;
  await assert.rejects(promote({...f,path:'cards',candidateId:'c',expected:f.data.aiCandidates.c}),/被引用來源/);
  assert.equal(f.data.cards[f.target.key],undefined); assert.equal(f.data.aiCandidates.c.status,'pending');
});

test('legacy incoming card uses only an exact loaded canonical document',async()=>{
  const f=fixture(), row=f.data.cards.s;
  const raw=row.rawContent;
  delete row.rawContent;
  f.nodes.get('source').firebaseOriginal=structuredClone(row);
  f.nodes.get('source').rawContent=raw;
  await promote({...f,path:'cards',candidateId:'c',expected:f.data.aiCandidates.c});
  assert.equal(f.data.cards.s.content,'不能改');
  assert.deepEqual(list(f.data.cards.s.rawContent,'noteLinks'),['prior',f.target.id]);
});
