import test from 'node:test';
import assert from 'node:assert/strict';
import { collectGroupPaths, planGroupChange, commitGroupChange } from '../assets/js/data/group-directory.js';
import { list, field } from '../assets/js/exchange/schema.js';
import { splitFrontmatter } from '../assets/js/markdown-editor.js';

const row = (groups, content = 'original body') => ({id:'a', rawContent:'---\nid: a\ngroups: '+JSON.stringify(groups)+'\nnoteCreatedAt: 2020-01-01\n---\n# Title\n\n'+content, groups, content, noteLayout:{x:12,y:3}});
const draft = {status:'pending', revision:3, suggestedGroups:['A/child','Other'], content:'draft', importMeta:'source metadata'};
function fixture() {
  return {directory:['A','A/child','Other','Empty'],cards:{a:row(['A/child','Other']), b:row(['AB'])},
    candidates:{pending:{...draft}, archive:{...draft,status:'archived'}, accepted:{...draft,status:'accepted'}},
    trash:{official:{originalKey:'gone',payload:row(['A/child']),deletedAt:'2020'},
      candidate:{kind:'candidate',originalKey:'draft',payload:draft,deletedAt:'2020'},
      restored:{originalKey:'restored',restoredAt:'2021',payload:row(['A/child'])},
      legacy:{card:row(['A/child'])}}};
}
function fakeDb(data, beforeWrite = () => {}) {
  const root = structuredClone({groupDirectory:data.directory,cards:data.cards,aiCandidates:data.candidates,cards_trash:data.trash});
  const get = path => path.split('/').reduce((v,k)=>v?.[k],root) ?? null;
  return {root,ref:path=>({
    once:async()=>({val:()=>structuredClone(get(path))}),
    transaction:async fn=>{
      beforeWrite(path,root);
      const next = fn(structuredClone(get(path)));
      if(next===undefined)return {committed:false,snapshot:{val:()=>get(path)}};
      const parts=path.split('/'),key=parts.pop(),parent=parts.reduce((v,k)=>v[k],root);
      if(next===null)delete parent[key];else parent[key]=structuredClone(next);
      return {committed:true,snapshot:{val:()=>structuredClone(next)}};
    }
  })};
}
test('directory includes empty and candidate-only groups, including ancestors of live trash',()=>{
  const data=fixture();
  data.candidates.only={...draft,suggestedGroups:['Imported/Only']};
  data.trash.only={originalKey:'only',payload:row(['Trash/Only'])};
  assert.ok(collectGroupPaths(data).includes('Empty'));
  assert.ok(collectGroupPaths(data).includes('Imported'));
  assert.ok(collectGroupPaths(data).includes('Trash/Only'));
});
test('rename rewrites live card groups and recoverable payloads without altering source data, body or layout',async()=>{
  const data=fixture(), db=fakeDb(data);
  const plan=planGroupChange(data,{source:'A',destination:'Renamed',target:'A',mode:'rename',now:123});
  await commitGroupChange(db,plan);
  const r=db.root;
  assert.deepEqual(r.cards.a.groups,['Renamed/child','Other']);
  assert.deepEqual(list(r.cards.a.rawContent,'groups'),r.cards.a.groups);
  assert.equal(splitFrontmatter(r.cards.a.rawContent).body,splitFrontmatter(data.cards.a.rawContent).body);
  assert.equal(field(r.cards.a.rawContent,'noteCreatedAt'),'2020-01-01');
  assert.deepEqual(r.cards.a.noteLayout,data.cards.a.noteLayout);
  assert.deepEqual(r.cards.b,data.cards.b);
  assert.deepEqual(r.aiCandidates.pending.suggestedGroups,['Renamed/child','Other']);
  assert.equal(r.aiCandidates.pending.revision,4);
  assert.equal(r.aiCandidates.pending.reviewed,true);
  assert.equal(r.aiCandidates.pending.importMeta,draft.importMeta);
  assert.deepEqual(r.aiCandidates.archive.suggestedGroups,['Renamed/child','Other']);
  assert.deepEqual(r.aiCandidates.accepted,data.candidates.accepted);
  assert.deepEqual(r.cards_trash.official.payload.groups,['Renamed/child']);
  assert.deepEqual(r.cards_trash.candidate.payload.suggestedGroups,['Renamed/child','Other']);
  assert.deepEqual(r.cards_trash.legacy.card.groups,['Renamed/child']);
  assert.deepEqual(r.cards_trash.restored,data.trash.restored);
  assert.ok(r.groupDirectory.includes('Empty'));
  assert.ok(!r.groupDirectory.includes('A'));
});
test('delete and lift preserve cards, reject paths that would merge branches or affect an active promotion',async()=>{
  const data=fixture();
  assert.throws(()=>planGroupChange(data,{source:'A',destination:'Other',mode:'rename'}),/同名/);
  const blocked=fixture();blocked.candidates.pending.status='promoting';
  assert.throws(()=>planGroupChange(blocked,{source:'A',mode:'delete'}),/正在收錄/);
  const db=fakeDb(data);await commitGroupChange(db,planGroupChange(data,{source:'A',mode:'lift'}));
  assert.deepEqual(db.root.cards.a.groups,['child','Other']);
  assert.ok(db.root.groupDirectory.includes('child'));
  const db2=fakeDb(data);await commitGroupChange(db2,planGroupChange(data,{source:'A',mode:'delete'}));
  assert.deepEqual(db2.root.cards.a.groups,['Other']);
  assert.ok(db2.root.cards_trash.official.payload);
  assert.deepEqual(list(db2.root.cards_trash.official.payload.rawContent,'groups'),[]);
});
test('a concurrent editor wins; confirmed earlier changes are rolled back rather than overwriting text',async()=>{
  const data=fixture(), plan=planGroupChange(data,{source:'A',destination:'B',mode:'rename'});
  const db=fakeDb(data,(path,root)=>{
    if(path==='aiCandidates/pending') root.aiCandidates.pending={...root.aiCandidates.pending,content:'newer unsaved-in-plan text',revision:4};
  });
  await assert.rejects(commitGroupChange(db,plan),/群組操作未完成/);
  assert.deepEqual(db.root.cards.a,data.cards.a);
  assert.equal(db.root.aiCandidates.pending.content,'newer unsaved-in-plan text');
  assert.deepEqual(db.root.groupDirectory,data.directory);
});
test('a new old-path assignment during migration prevents directory publication',async()=>{
  const data=fixture(), plan=planGroupChange(data,{source:'A',destination:'B',mode:'rename'});
  const db=fakeDb(data,(path,root)=>{
    if(path==='cards/a') root.cards.newer=row(['A/child'],'new card from another device');
  });
  await assert.rejects(commitGroupChange(db,plan),/遷移期間/);
  assert.deepEqual(db.root.cards.a,data.cards.a);
  assert.ok(db.root.cards.newer);
  assert.deepEqual(db.root.groupDirectory,data.directory);
});
test('reordering siblings preserves membership and uses only a directory transaction',async()=>{
  const data=fixture(), plan=planGroupChange(data,{source:'Other',destination:'Other',target:'A',mode:'before'});
  assert.equal(plan.changes.length,0);
  const db=fakeDb(data);await commitGroupChange(db,plan);
  assert.equal(db.root.groupDirectory[0],'Other');
  assert.deepEqual(db.root.cards,data.cards);
});
