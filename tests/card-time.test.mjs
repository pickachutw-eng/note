import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCardTime} from '../assets/js/core/card-time.js';

test('card dates are padded and three-digit ROC years converted', () => {
  for (const [input, expected] of [
    ['2026.1.20', '2026-01-20'],
    ['2026/1/2', '2026-01-02'],
    ['2026-1-2', '2026-01-02'],
    ['112.1.20', '2023-01-20'],
    ['115/1/2', '2026-01-02'],
    ['113-2-29', '2024-02-29'],
    [' 2026-01-20 ', '2026-01-20'],
    ['2026-01-20', '2026-01-20'],
  ]) {
    assert.equal(parseCardTime(input).value, expected);
    assert.equal(parseCardTime(input).stamp, Date.parse(expected + 'T00:00:00'));
  }
});
test('time, precision and timezone suffix are preserved', () => {
  const input = '112.1.2T15:30:45.123+08:00';
  const expected = '2023-01-02T15:30:45.123+08:00';
  assert.deepEqual(parseCardTime(input), {value:expected, stamp:Date.parse(expected)});
  assert.equal(parseCardTime('2026.1.20 09:05').value, '2026-01-20 09:05');
  assert.equal(parseCardTime('2026-01-20T00:00:00.000Z').value, '2026-01-20T00:00:00.000Z');
});
test('reject impossible dates, invalid times, missing components and mixed delimiters', () => {
  for (const input of ['2026.2.30','112-2-29','2026-13-1','2026-1-0','2026.1','112','000-1-1','2026/1.2','2026-01-20 24:00','2026-01-20T12:00+99:00','not a date','']) {
    assert.throws(() => parseCardTime(input), /卡片時間/, input);
  }
});

test('formal card save updates both time metadata fields and rejects invalid changes', async () => {
  globalThis.d3 = {scaleOrdinal:()=>()=>'',schemeTableau10:[]};
  globalThis.document = {getElementById:()=>null,querySelector:()=>null};
  globalThis.window = {};
  try {
    const {state}=await import('../assets/js/state.js');
    const {createCardFields}=await import('../assets/js/core/card-fields.js');
    const {createCardActions}=await import('../assets/js/core/card-actions.js');
    const fields=createCardFields({escapeAttr:String,escapeHtml:String});
    const node={id:'a',title:'Title',rawContent:'---\nid: a\ncreatedAt: 2000-01-01\n---\n# Title\n\nBody'};
    state.nodeMap.set(node.id,node);
    const saved=[],noop=()=>{};
    const {updateDetailField}=createCardActions({
      ...fields, session:{firebaseLibraryLoaded:true,layoutStorageKey:'live',firebaseLayoutKey:'live'},
      computeGroup:()=>'',getVisibleLinks:()=>[],updateGroups:noop,renderGraph:noop,
      updateStats:noop,refreshOpenEditors:noop,scheduleFirebaseCardSave:card=>saved.push(card.rawContent)
    });
    updateDetailField('a','noteCreatedAt','112.1.20');
    assert.equal(fields.parseMetaValue(node.rawContent,'noteCreatedAt'),'2023-01-20');
    assert.equal(fields.parseMetaValue(node.rawContent,'createdAt'),'2023-01-20');
    assert.equal(saved.length,1);
    updateDetailField('a','noteCreatedAt','2023/1/20');
    assert.equal(saved.length,1);
    assert.throws(()=>updateDetailField('a','noteCreatedAt','2023.2.29'),/卡片時間/);
    assert.equal(node.rawContent,saved[0]);
    updateDetailField('a','noteCreatedAt','');
    assert.equal(fields.parseMetaValue(node.rawContent,'noteCreatedAt'),'');
    assert.equal(fields.parseMetaValue(node.rawContent,'createdAt'),'');
    assert.equal(saved.length,2);
    assert.match(node.rawContent,/# Title\n\nBody/);
    state.nodeMap.delete(node.id);
  } finally {
    delete globalThis.d3; delete globalThis.document; delete globalThis.window;
  }
});
