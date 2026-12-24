import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { poolOf, inPool, move, applyReceipt, undoReceipt } from '../compiler/pools.js';

test('legacy workspaces and partial import receipts preserve unrelated pools', () => {
  const cards = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id }));
  assert.equal(inPool(cards, 'edit').length, 6);
  move(cards.slice(0, 3), 'queue');
  move([cards[3]], 'hold');
  move([cards[4]], 'trash');
  applyReceipt(cards, { added: ['a'], duplicates: ['b'], skipped: ['c'], batchId: 'batch' });
  assert.deepEqual(cards.map(poolOf), ['done', 'done', 'queue', 'hold', 'trash', 'edit']);
  assert.equal(cards[2].importConflict, true);
  undoReceipt(cards, 'other');
  assert.equal(poolOf(cards[0]), 'done');
  undoReceipt(cards, 'batch');
  assert.deepEqual(cards.map(poolOf), ['queue', 'done', 'queue', 'hold', 'trash', 'edit']);
  move([cards[2]], 'edit');
  assert.equal(cards[2].importConflict, undefined);
});
test('version badges match VERSION', () => {
  const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
  for (const file of ['index.html', 'compiler.html']) {
    const badges = read(file).match(/>[^<>]*v\d+\.\d+\.\d+</g) || [];
    assert.equal(badges.length, file === 'index.html' ? 2 : 1);
    for (const badge of badges) assert.ok(badge.endsWith('v' + read('VERSION').trim() + '<'));
  }
});
test('map attachment modules use the same version as the page', () => {
  const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
  const version = read('VERSION').trim();
  const { imports } = JSON.parse(read('index.html').match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
  for (const path of ['./assets/js/data/attachments.js', './assets/js/ui/attachments.js', './assets/js/exchange/controller.js'])
    assert.equal(imports[path], path + '?v=' + version);
});

test('only explicitly queued cards may be submitted; local trash restores original state', async () => {
  const { queued, restoreLocal } = await import('../compiler/pools.js');
  const cards = ['preflight','hold','queue','trash'].map(id=>({id}));
  move([cards[1]],'hold');
  move([cards[2]],'queue');
  move([cards[3]],'hold');
  move([cards[3]],'trash');
  assert.deepEqual(queued(cards).map(c=>c.id),['queue']);
  assert.equal(restoreLocal(cards[3]),'hold');
  assert.deepEqual(cards.map(poolOf),['edit','hold','queue','hold']);
  applyReceipt(queued(cards),{added:['queue'],duplicates:[],skipped:[]});
  assert.deepEqual(cards.map(poolOf),['edit','hold','done','hold']);
});

test('autosave captures immutable snapshots and writes in order, including retry', async () => {
  const {autoProgress} = await import('../compiler/progress.js');
  const values = [], notifications = [];
  let state = {workspace:{cards:[{title:'first'}]},inputs:new Map([['a',new Blob(['image'])]])};
  let fail = false;
  const auto = autoProgress({snapshot:()=>state, write:async v=>{
    if (fail) throw Error('quota');
    values.push(v);
  },notify:(s)=>notifications.push(s),delay:1000});
  auto.schedule();
  const first = auto.flush();
  state.workspace.cards[0].title = 'second';
  auto.schedule();
  const second = auto.flush();
  assert.equal(await first,true);
  assert.equal(await second,true);
  assert.deepEqual(values.map(v=>v.workspace.cards[0].title),['first','second']);
  assert.equal(values[0].inputs.get('a').size,5);
  fail=true; auto.schedule();
  assert.equal(await auto.flush(),false);
  assert.equal(auto.unsaved,true);
  assert.equal(notifications.at(-1),'error');
  fail=false;
  assert.equal(await auto.flush(),true);
  assert.equal(auto.unsaved,false);
});
