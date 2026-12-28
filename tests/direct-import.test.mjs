import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { readImport, prepareImport } from '../compiler/direct-import.js';
import { unpack, pack } from '../assets/js/exchange/archive.js';
import { card } from '../assets/js/exchange/schema.js';
import { importCandidates, sourceDigest } from '../assets/js/data/candidate-import.js';
import { candidatePool } from '../assets/js/data/ai-inbox.js';
const file = (path, text, type = 'text/markdown') => Object.assign(new Blob([text], {type}), {
  name: path.split('/').at(-1), webkitRelativePath: path
});
test('selecting a directory builds a single verified import package, preserving metadata and excluding deleted sources', async () => {
  const source = [
    file('Export/All-Data.json', JSON.stringify({
      cards: [{id:'a',title:'A',createdAt:'2001-01-01'}, {id:'b',title:'B'}, {id:'gone',deleted:true}],
      whiteboards: [{id:'board',title:'Research',cards:[{cardId:'a',x:18,y:26}],connections:[{from:'a',to:'b'}]}]
    }), 'application/json'),
    file('Export/cards/a.md', '---\nid: a\n---\n# Alpha\n\n![a](../assets/p.png)'),
    file('Export/cards/b.md', '---\nid: b\n---\n# Beta\n\nhello'),
    file('Export/assets/p.png', 'image', 'image/png'),
  ];
  const workspace = await readImport(source);
  const prepared = await prepareImport(workspace);
  assert.deepEqual(prepared.failures, []);
  const verified = await unpack(prepared.files);
  assert.deepEqual(verified.cards.map(c=>c.id), ['a','b']);
  assert.deepEqual(verified.cards[0].groups, ['Research']);
  assert.deepEqual(verified.cards[0].links, ['b']);
  assert.deepEqual(verified.cards[0].positions, [{board:'board',name:'Research',x:18,y:26}]);
  assert.equal(verified.cards[0].createdAt,'2001-01-01');
  assert.equal(verified.assets.size,1);
  const rows = new Map(), db = {ref: key=>({
    once: async()=>({val:()=>rows.get(key) ?? null}),
    transaction: async fn=>{const next=fn(rows.get(key)??null);if(next!==undefined)rows.set(key,next);return {committed:next!==undefined,snapshot:{val:()=>next}};}
  })};
  const args = {db, workspace:verified, user:{uid:'owner'}, digests:new Map(await Promise.all(verified.cards.map(async c=>[c.id,await sourceDigest(c)]))), upload:async()=>{}, guard(){}};
  assert.deepEqual((await importCandidates(args)).added, ['a','b']);
  assert.ok([...rows.keys()].every(k=>k.startsWith('aiCandidates/')));
  assert.ok([...rows.values()].every(row=>candidatePool(row)==='import'));
  assert.deepEqual((await importCandidates(args)).duplicates, ['a','b']);
});
test('failed attachments and conflicting source versions skip only the affected cards', async () => {
  const workspace = await readImport([
    file('Export/a.md','---\nid: a\n---\n# A\n\n![x](missing.png)'),
    file('Export/b.md','---\nid: b\n---\n# B\n\nhello'),
    file('Export/c.md','---\nid: c\n---\n# C\n\nfirst'),
    file('Export/dup.md','---\nid: c\n---\n# C\n\nsecond')
  ]);
  const result = await prepareImport(workspace);
  assert.deepEqual((await unpack(result.files)).cards.map(c=>c.id), ['b']);
  assert.match(result.failures.join('\n'),/缺少圖片/);
  assert.match(result.failures.join('\n'),/來源版本衝突/);
});
test('unpacked standard backup selected via a directory keeps manifest verification', async () => {
  const archive = await pack([card('# Backup\n\noriginal','x')], () => assert.fail('no media'));
  const selected = [...archive].map(([path, blob])=>Object.assign(blob,{name:path.split('/').at(-1),webkitRelativePath:'Backup/'+path}));
  const workspace = await readImport(selected);
  assert.equal(workspace.cards[0].id,'x');
  assert.equal(workspace.cards[0].body,'original');
});
test('the main library has only the direct-cloud interface and no local workspace controls', () => {
  const read = f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
  const html = read('library.html');
  assert.match(html,/compiler\/cloud\.js/);
  assert.doesNotMatch(html,/\sid="(?:localTab|cloudTab|poolFilter|send|save|resume|reset|localScope)"/);
  assert.match(read('assets/js/ui/ai-inbox.js'),/frame\.src = 'library\.html/);
  assert.doesNotMatch(read('compiler/cloud.js'),/indexedDB\.open|autoProgress\(/);
});

test('retired local workspace page and persistence modules no longer exist', () => {
  for (const file of ['compiler.html','compiler/main.js','compiler/progress.js','compiler/pools.js','compiler/suggestions.js']) {
    assert.equal(existsSync(new URL('../'+file,import.meta.url)),false,file);
  }
  const controller = readFileSync(new URL('../assets/js/exchange/controller.js',import.meta.url),'utf8');
  assert.doesNotMatch(controller,/direct = false|onBatchUndone/);
  assert.match(controller,/!expectedUid/);
});

test('JSON-only partial sources retain valid fields, boards and edges while reporting skipped data', async () => {
  const workspace = await readImport([file('Export/All-Data(4).json', JSON.stringify({
    cards: [
      {id:'a',title:'Alpha',body:'Text',type:'資料卡',groups:['Topics',null,{}],createdAt:'2001-01-01',unknownField:{private:'secret'}},
      null, {id:{invalid:true},body:'broken'}, {id:'b',title:'Beta',body:'Other',groups:42},
      {id:'gone',title:'Deleted',body:'never import'}
    ],
    trash:{gone:true},
    whiteboards:[null,{id:'board',name:'Research',sections:[null,{id:'s',name:'Section'}],
      cards:[null,{cardId:'a',sectionId:'s',x:10,y:20},{cardId:'b',position:{x:'bad'}}],
      connections:[null,{from:'a',to:'b'}]}],
    unsupportedRoot:'private'
  }), 'application/json')]);
  assert.deepEqual(workspace.cards.map(c=>c.id),['a','b']);
  assert.match(workspace.unknown.join('\n'),/unknownField/);
  assert.match(workspace.unknown.join('\n'),/unsupportedRoot/);
  assert.match(workspace.unknown.join('\n'),/groups/);
  assert.doesNotMatch(workspace.unknown.join('\n'),/secret|private/);
  const result = await prepareImport(workspace);
  assert.deepEqual(result.failures,[]);
  const {cards} = await unpack(result.files);
  assert.deepEqual(cards[0].groups,['Topics','Research/Section']);
  assert.deepEqual(cards[0].links,['b']);
  assert.equal(cards[0].createdAt,'2001-01-01');
  assert.equal(cards[0].type,'資料卡');
  assert.deepEqual(cards[0].positions,[{board:'board',name:'Research',x:10,y:20}]);
  assert.deepEqual(cards[1].groups,['Research']);
});
test('broken JSON syntax does not prevent importing valid Markdown or another JSON file', async () => {
  const w = await readImport([
    file('Export/broken.json','{"cards": [ bad', 'application/json'),
    file('Export/metadata.json',JSON.stringify({cards:[{id:'a',title:'A',body:'valid'}]}),'application/json'),
    file('Export/b.md','---\nid: b\n---\n# B\n\nvalid')
  ]);
  assert.deepEqual(w.cards.map(c=>c.id),['a','b']);
  assert.match(w.unknown.join('\n'),/broken\.json.*JSON 語法無法解析/);
  assert.deepEqual((await unpack((await prepareImport(w)).files)).cards.map(c=>c.id),['a','b']);
  await assert.rejects(readImport([file('broken.json','{bad','application/json')]),/找不到 Markdown/);
});
