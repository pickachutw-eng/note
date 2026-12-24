import test from 'node:test';
import assert from 'node:assert/strict';
import { candidatePool, transitionCandidate, editDraft, trashCandidate, restoreSharedTrash, purgeSharedTrash, sharedTrashEntries } from '../assets/js/data/ai-inbox.js';
import { moveToTrash } from '../assets/js/card-recovery.js';
const user={uid:'owner'};
const row={title:'AI',content:'source',type:'概念卡',provider:'ChatGPT',authorUid:'ai',revision:1,status:'pending',createdAt:1,updatedAt:1};
test('legacy cards are classified without writes and only an explicit move stages AI/import drafts', () => {
  assert.equal(candidatePool(row),'ai');
  assert.equal(candidatePool(editDraft(row,row,user)), 'ai');
  const imported={...row,provider:'檔案匯入',importMeta:'{}'};
  assert.equal(candidatePool(imported),'import');
  assert.equal(candidatePool({...row,provider:'手動貼入'}),'candidate');
  const staged=transitionCandidate(row,editDraft(row,row,user),'stage');
  assert.equal(candidatePool(staged),'candidate');
  assert.equal(staged.provider,row.provider);
  assert.equal(staged.authorUid,row.authorUid);
  assert.equal(staged.reviewed,true);
  assert.throws(()=>transitionCandidate(staged,staged,'stage'));
  const archived=transitionCandidate(staged,editDraft(staged,staged,user),'archive');
  assert.equal(candidatePool(archived),'archived');
  assert.equal(candidatePool(transitionCandidate(archived,archived,'unarchive')),'candidate');
  const a=transitionCandidate(imported,imported,'archive');
  assert.equal(candidatePool(transitionCandidate(a,a,'unarchive')),'import');
  assert.equal(candidatePool({...row,status:'promoting'}),'candidate');
});
test('shared trash preserves original collection and refuses concurrent restore or purge', async () => {
  const data=new Map([['aiCandidates/a',row],['cards/a',{id:'a',title:'Official'}]]);
  let serial=0;
  const db={ref(path){return {
    once:async()=>({val:()=>structuredClone(data.get(path)??null)}),
    push:()=>({...db.ref(path+'/'+ ++serial),key:String(serial)}),
    set:async value=>data.set(path,structuredClone(value)),
    transaction:async fn=>{const next=fn(structuredClone(data.get(path)??null));if(next===null)data.delete(path);else if(next!==undefined)data.set(path,structuredClone(next));return {committed:next!==undefined,snapshot:{val:()=>structuredClone(next)}}}
  }}};
  const candidate=await trashCandidate(db,'trash','a',row);
  const official=await moveToTrash(db,'cards','trash','a',data.get('cards/a'),[10,20]);
  assert.equal(data.has('aiCandidates/a'),false);assert.equal(data.has('cards/a'),false);
  const c=data.get('trash/'+candidate.id), f=data.get('trash/'+official.id);
  assert.equal(c.kind,'candidate');assert.equal(sharedTrashEntries({[candidate.id]:c,[official.id]:f}).length,2);
  await restoreSharedTrash(db,'cards','trash',candidate.id,c);
  assert.deepEqual(data.get('aiCandidates/a'),row);assert.equal(data.has('cards/a'),false);
  await assert.rejects(purgeSharedTrash(db,'trash',candidate.id,c),/變更/);
  await restoreSharedTrash(db,'cards','trash',official.id,f);
  assert.equal(data.get('cards/a').title,'Official');
  const next=await trashCandidate(db,'trash','a',row), record=data.get('trash/'+next.id);
  await purgeSharedTrash(db,'trash',next.id,record);
  assert.equal(data.has('trash/'+next.id),false);assert.equal(data.has('aiCandidates/a'),false);
});
