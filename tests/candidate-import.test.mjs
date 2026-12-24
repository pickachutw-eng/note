import test from 'node:test';
import assert from 'node:assert/strict';
import { card, field, list, sha256 } from '../assets/js/exchange/schema.js';
import { importCandidates, importId, sourceDigest, importedDraft } from '../assets/js/data/candidate-import.js';
import { importMeta } from '../assets/js/data/candidate-source.js';
import { editDraft, targetFor, materialize, promote, transitionCandidate, candidatePool } from '../assets/js/data/ai-inbox.js';
const user = { uid: 'owner' };
function fixture() {
  const records = new Map();
  const db = { ref: path => ({
    once: async () => ({ val: () => structuredClone(records.get(path) ?? null) }),
    transaction: async fn => {
      const next = fn(structuredClone(records.get(path) ?? null));
      if (next !== undefined) records.set(path, structuredClone(next));
      return { committed: next !== undefined, snapshot: { val: () => structuredClone(next) } };
    },
  }) };
  return { records, db };
}
function original() {
  const c = card('---\nid: original\nnoteCreatedAt: 2001-01-01\ndomain: 歷史\ncustom: preserve\n---\n# 原稿\n\n內文', 'original');
  c.positions = [{board:'board', name:'白板', x:18,y:26}];
  c.groups = ['理論/研究'];
  c.links = ['peer'];
  return c;
}
test('file imports share the candidate path; promotion preserves original ID, layout, links and metadata', async () => {
  const {db, records} = fixture(), c = original();
  const args = {db, user, workspace:{cards:[c],assets:new Map()}, digests:new Map([[c.id,await sourceDigest(c)]]), upload:async () => assert.fail('no attachments'), guard(){}};
  assert.deepEqual((await importCandidates(args)).added, ['original']);
  const id = await importId(user.uid,c.id), key = 'aiCandidates/'+id, row = records.get(key);
  assert.equal(records.size,1);
  assert.equal(row.provider,'檔案匯入');
  assert.equal(row.reviewed,true);
  assert.equal(importMeta(row).id,'original');
  const draft = editDraft({...row, content:'編修完成', suggestedGroups:['新群組']},row,user);
  const target = targetFor(new Map(),'',new Date(),draft);
  assert.equal(target.id,'original');
  assert.throws(() => targetFor(new Map([['ORIGINAL',{id:'ORIGINAL'}]]),'',new Date(),draft));
  assert.equal(candidatePool(row), 'import');
  await assert.rejects(promote({db,path:'cards',candidateId:id,expected:row,draft,target}), /移入備選區/);
  assert.equal(records.size, 1);
  const staged = transitionCandidate(row, draft, 'stage');
  records.set(key, staged);
  assert.equal(await promote({db,path:'cards',candidateId:id,expected:staged,draft:editDraft(staged, staged, user),target}), 'original');
  const official = records.get('cards/original');
  assert.equal(official.content,'編修完成');
  assert.equal(official.noteCreatedAt,'2001-01-01');
  assert.equal(field(official.rawContent,'custom'),'preserve');
  assert.equal(field(official.rawContent,'domain'),'歷史');
  assert.deepEqual(official.groups,['新群組']);
  assert.deepEqual(list(official.rawContent,'noteLinks'),['peer']);
  assert.deepEqual(official.noteLayout,[18,26]);
  assert.equal(records.get(key).status,'accepted');
  assert.deepEqual((await importCandidates(args)).duplicates,['original']);
  assert.equal(records.get(key).content,'編修完成');
  c.body = 'different';
  args.digests.set(c.id,await sourceDigest(c));
  assert.deepEqual((await importCandidates(args)).skipped,['original']);
  assert.equal(records.get(key).content,'編修完成');
});
test('one failed attachment or invalid card does not write formal data or block other imports', async () => {
  const {db,records} = fixture(), c = original(), asset = new Blob(['image'],{type:'image/png'});
  const hash=await sha256(asset);
  c.body='![圖](../assets/'+hash+')';
  const blank = card('# 空白','blank'), bad = card('# '+('a'.repeat(201))+'\n\nbody','bad');
  const cards=[c,blank,bad];
  const digests=new Map(await Promise.all(cards.map(async c=>[c.id,await sourceDigest(c)])));
  const args={db,user,workspace:{cards,assets:new Map([['assets/'+hash,asset]])},digests,guard(){},upload:async()=>{throw Error('blocked')}};
  const result=await importCandidates(args);
  assert.deepEqual(result.added,['blank']);
  assert.deepEqual(new Set(result.skipped),new Set(['original','bad']));
  assert.equal(records.size,1);
  const blankRow=[...records.values()][0];
  assert.equal(blankRow.content,'\n');
  assert.equal(editDraft({...blankRow,content:''},blankRow,user).content,'\n');
  args.upload=async()=>{};
  assert.deepEqual((await importCandidates(args)).added,['original']);
  assert.ok([...records.keys()].every(k=>k.startsWith('aiCandidates/')));
});
