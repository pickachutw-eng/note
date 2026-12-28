// node --experimental-vm-modules tests/check-modules.mjs
// Link without evaluating DOM or Firebase initialization.
import { SourceTextModule } from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = new URL('../assets/js/', import.meta.url);
const compiler = new URL('../compiler/', import.meta.url);
const modules = new Map();
const active = new Set();
function visit(url) {
  assert.ok(
    url.href.startsWith(root.href) || url.href.startsWith(compiler.href),
    'Unexpected external dependency ' + url,
  );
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
const appCount = modules.size;
const tool = visit(new URL('main.js', compiler));
await tool.link((spec, parent) => modules.get(new URL(spec, parent.identifier).href));
const cloud = visit(new URL('cloud.js', compiler));
await cloud.link((spec, parent) => modules.get(new URL(spec, parent.identifier).href));
const files = new Set([...modules.keys()].map((url) => fileURLToPath(url)));
for (const base of [root, compiler])
  for (const file of readdirSync(base, { recursive: true })) {
    if (file.endsWith('.js'))
      assert.ok(files.has(fileURLToPath(new URL(file, base))), 'Unreachable module ' + file);
  }
console.log(
  'App modules',
  appCount,
  'Linked',
  files.size,
  'files across',
  modules.size,
  'module URLs without cycles',
);
