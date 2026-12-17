// node --experimental-vm-modules tests/check-modules.mjs
// Link without evaluating DOM or Firebase initialization.
import { SourceTextModule } from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = new URL('../assets/js/', import.meta.url);
const modules = new Map();
const active = new Set();
function visit(url) {
  assert.ok(url.href.startsWith(root.href), 'Unexpected external dependency ' + url);
  assert.ok(!active.has(url.href), 'Import cycle ' + [...active, url.href].join(' -> '));
  if (modules.has(url.href)) return modules.get(url.href);
  const mod = new SourceTextModule(readFileSync(url, 'utf8'), { identifier: url.href });
  modules.set(url.href, mod);
  active.add(url.href);
  for (const spec of mod.dependencySpecifiers) visit(new URL(spec, url));
  active.delete(url.href);
  return mod;
}

const entry = visit(new URL('app.js', root));
await entry.link((spec, parent) => modules.get(new URL(spec, parent.identifier).href));
const files = new Set([...modules.keys()].map((url) => fileURLToPath(url)));
for (const file of readdirSync(root, { recursive: true })) {
  if (file.endsWith('.js'))
    assert.ok(files.has(fileURLToPath(new URL(file, root))), 'Unreachable module ' + file);
}
console.log('Linked', files.size, 'files across', modules.size, 'module URLs without cycles');
