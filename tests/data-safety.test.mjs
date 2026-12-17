import test from 'node:test';
import assert from 'node:assert/strict';
import { moveToTrash, restoreTrash } from '../assets/js/card-recovery.js';
import { createController } from '../assets/js/data/markdown-import.js';
import { editorToMarkdown } from '../assets/js/markdown-editor.js';

test('failed backup never attempts to remove the original', async () => {
  const original = { id: 'a' };
  let writes = 0;
  const db = {
    ref: (path) =>
      path === 'cards/a'
        ? {
            once: async () => ({ val: () => original }),
            transaction: () => writes++,
          }
        : {
            push: () => ({
              set: async () => {
                throw Error('backup denied');
              },
            }),
          },
  };
  await assert.rejects(moveToTrash(db, 'cards', 'trash', 'a', original), /backup denied/);
  assert.equal(writes, 0);
});

test('trash restore aborts if a card appears between read and transaction', async () => {
  const backup = { originalKey: 'a', payload: { id: 'a' } };
  const db = {
    ref: (path) => ({
      once: async () => ({ val: () => (path === 'trash/b' ? backup : null) }),
      transaction: async (fn) => {
        assert.equal(fn({ id: 'new' }), undefined);
        return { committed: false };
      },
    }),
  };
  await assert.rejects(restoreTrash(db, 'cards', 'trash', 'b', backup), /未寫入/);
});

test('import excludes a second read and releases its lock if a save appears', async (t) => {
  let reader,
    busy = false,
    pending = 0,
    reads = 0;
  const alerts = [];
  globalThis.document = { activeElement: null };
  globalThis.alert = (message) => alerts.push(message);
  globalThis.FileReader = class {
    readAsText() {
      reader = this;
      reads++;
    }
  };
  t.after(() => {
    delete globalThis.FileReader;
    delete globalThis.document;
    delete globalThis.alert;
  });
  const { readFilesFromInput } = createController({
    getBusy: () => busy,
    getPendingCount: () => pending,
    beginImport() {
      busy = true;
      return () => {
        busy = false;
      };
    },
    els: { detailPanel: {} },
    cleanupDetail() {},
  });
  const files = [{ name: 'a.md' }];
  const first = readFilesFromInput(files);
  await readFilesFromInput(files);
  assert.equal(reads, 1);
  pending++;
  reader.onload();
  await first;
  assert.equal(busy, false);
  assert.match(alerts[0], /未確認/);
});

test('preserve wiki source until the editor replaces its text', () => {
  const text = { nodeType: 3, nodeValue: '[Alias]' };
  const link = {
    nodeType: 1,
    tagName: 'SPAN',
    childNodes: [text],
    dataset: { renderedText: '[Alias]' },
    get textContent() {
      return text.nodeValue;
    },
    getAttribute: (k) => (k === 'data-md-source' ? '[[A|Alias]]' : null),
    classList: { contains: (k) => k === 'internal-card-link' },
  };
  const root = { childNodes: [link] };
  assert.equal(editorToMarkdown(root), '[[A|Alias]]');
  text.nodeValue = 'changed';
  assert.equal(editorToMarkdown(root), 'changed');
});
