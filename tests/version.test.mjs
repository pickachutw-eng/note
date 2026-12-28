import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('version badges match VERSION', () => {
  const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
  for (const file of ['index.html']) {
    const badges = read(file).match(/>[^<>]*v\d+\.\d+\.\d+</g) || [];
    assert.equal(badges.length, 2);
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
