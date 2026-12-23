import test from 'node:test';
import assert from 'node:assert/strict';
import { createController as codec } from '../assets/js/data/firebase-codec.js';
import { uniqueMarkdownPaths } from '../assets/js/data/zip-export.js';
import {
  cardReference, createCardIndex, extractInternalLinks, normalizeTitle, renameReferences,
} from '../assets/js/core/card-index.js';
import { buildInitialLinks, rebuildLinkState, updateOutgoingLinks } from '../assets/js/core/link-engine.js';

test('sparse Firebase snapshots retain the actual keys, including after a null slot', () => {
  const c = codec({});
  const values = [{ id: 'a' }, null, { id: 'c' }];
  values[6] = { id: 'g' };
  assert.deepEqual(c.normalizeFirebaseDataToList({ cards: values }).map((v) => v.key), ['0','2','6']);
});

test('rawContent keeps its first H1, preamble and later sections through reload', () => {
  const c = codec({
    normalizeTitle,
    extractFirstMarkdownH1: (s) => s.match(/^# (.+)$/m)?.[1] || '',
    pickFirstValue: (record, keys, fallback) => keys.map(k => record[k]).find(Boolean) || fallback,
  });
  const content = '前言\n\n# 章名\n\n內文';
  for (const extra of ['', 'notePositions: []\n']) {
    const rawContent = '---\nid: a\n' + extra + '---\n# 正題\n\n' + content;
    assert.equal(c.buildMarkdownFromFirebaseCard({title:'正題', rawContent, content}, 'a'), rawContent);
  }
});

test('Markdown export disambiguates names even after sanitizing, Unicode folding and suffix collisions', () => {
  const paths = uniqueMarkdownPaths(['A.md', 'a (b).md', 'a.md', 'x?.md', 'x*.md', 'é.md', 'e\u0301.md']
    .map((name, i) => ({webkitRelativePath: 'folder/' + name, firebaseKey: i === 2 ? 'b' : 'id' + i})));
  assert.equal(new Set(paths.map((path) => path.normalize().toLowerCase())).size, 7);
  assert.equal(paths[0], 'folder/A.md');
  assert.equal(paths[2], 'folder/a (b-2).md');
});

test('ID targets beat same titles and filename aliases throughout graph updates', () => {
  const nodes = [['a','gamma'],['beta','Same'],['gamma','Same']].map(([id,title]) => ({
    id, title, links:[], incoming:new Set(), outgoing:new Set(), neighbors:new Set(), citeCount:0,
  }));
  const index = createCardIndex();
  index.refresh(nodes);
  assert.equal(index.resolve('gamma'), nodes[2]);
  nodes[0].links = extractInternalLinks(cardReference('gamma', 'Same'));
  const state = {nodes, ...buildInitialLinks(nodes)};
  for (const run of [() => {}, () => rebuildLinkState(state, index.aliases),
    () => updateOutgoingLinks(state, index.aliases, nodes[0])]) {
    run();
    assert.deepEqual(nodes[0].outgoing, ['gamma']);
    assert.deepEqual(nodes[2].incoming, ['a']);
    assert.deepEqual(nodes[1].incoming, []);
  }
});

test('rename and indexing protect code, front matter, images, aliases and external Markdown URLs', () => {
  const examples = [
    '---', 'custom: [[Same]]', '---', '# Other',
    '[Same](https://example.org/Same.md)', '[Same](//example.org/Same.md)',
    '![Same](Same.md)', '![[Same]]', 'https://example.org/Same.md',
    '`[[Same]]`', '``[Same](./Same.md)``', '    [[Same]]',
    '```md', '[[Same]]', '```', '~~~', '[Same.md]', '~~~', '\\[[Same]]',
  ].join('\n');
  assert.equal(renameReferences(examples, 'gamma', 'Same', 'New', true), examples);
  assert.deepEqual(extractInternalLinks(examples), []);
  const source = '[[Same#part|自訂]] [Same](<./Same.md#part> "提示") [Same.md] [自訂](./gamma.md)';
  const edited = renameReferences(source, 'gamma', 'Same', 'New', true);
  assert.equal(edited, '[[gamma#part|自訂]] [New](./gamma.md#part "提示") [New](./gamma.md) [自訂](./gamma.md)');
  assert.deepEqual(extractInternalLinks(edited), ['gamma']);
});

test('duplicate title rename updates only explicit ID references', () => {
  const text = '[[Same]] [Same](./beta.md) [Same](./gamma.md) [[gamma|Same]]';
  assert.equal(renameReferences(text, 'gamma', 'Same', 'Revised', false),
    '[[Same]] [Same](./beta.md) [Revised](./gamma.md) [[gamma|Revised]]');
  assert.deepEqual(extractInternalLinks(cardReference('資料 (2)', 'A [B] *C*')), ['資料 (2)']);
});
