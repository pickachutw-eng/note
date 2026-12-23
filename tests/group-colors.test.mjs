import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanGroupPath, groupColor, ungroupedColor } from '../assets/js/graph/group-colors.js';

test('group palette is stable across order, whitespace and fullwidth separators', () => {
  const keys = ['思想與知識', '政治與社會', '科學與技術', '自我與生活', '其他/第二層'];
  const colors = keys.map((p) => groupColor(p));
  assert.deepEqual(colors.slice(0,4), ['#7e9fc1','#c9a36b','#8eb39a','#c58b83']);
  assert.deepEqual(keys.reverse().map((p) => groupColor(p)).reverse(), colors);
  assert.equal(cleanGroupPath(' 思想與知識 ／ / 知識論 /'), '思想與知識/知識論');
  assert.equal(groupColor(' / '), ungroupedColor);
});

test('second level varies and all descendants inherit it by default', () => {
  const base = groupColor('研究');
  const branch = groupColor('研究/學術');
  assert.notEqual(base, branch);
  assert.notEqual(branch, groupColor('研究/專書'));
  assert.equal(groupColor('研究/學術/AI/生成'), branch);
  assert.equal(groupColor('思想與知識/知識論/證成'), '#6689af');
});

test('closest manual override wins and reset previews inherited color', () => {
  const palette = new Map([['思想與知識','#11aa88'],['思想與知識/知識論','#D79B62'],['思想與知識/知識論/證成','#794997']]);
  assert.equal(groupColor('思想與知識', palette), '#11aa88');
  assert.equal(groupColor('思想與知識/知識論/證成/例證', palette), '#794997');
  assert.equal(groupColor('思想與知識/知識論/證成', palette, true), '#d79b62');
  assert.notEqual(groupColor('思想與知識/知識論', palette, true), '#6689af');
  assert.equal(groupColor('思想與知識', new Map([['思想與知識','bad']])), '#7e9fc1');
});
