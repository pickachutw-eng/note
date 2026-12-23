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
