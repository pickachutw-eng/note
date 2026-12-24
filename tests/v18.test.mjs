import test from 'node:test';
import assert from 'node:assert/strict';
import { card, markdown, sha256 } from '../assets/js/exchange/schema.js';
import { extractInternalLinks } from '../assets/js/core/card-index.js';
test('legacy metadata survives and images do not add graph links', async () => {
  const c = card('---\nid: old\ndomain: A\nstatus: OK\n---\n# Name\n\n![file.md](file.md) [[B]]');
  c.links = ['uuid'];
  const text = markdown(c);
  assert.deepEqual(card(text).groups, []);
  assert.match(text, /domain: A/);
  assert.match(text, /status: OK/);
  assert.deepEqual(extractInternalLinks(text), ['uuid', 'B']);
  assert.equal((await sha256('abc')).slice(0, 8), 'ba7816bf');
});
import { attachmentHTML } from '../assets/js/ui/attachments.js';
test('image markup defers media and escapes names', () => {
  const html = attachmentHTML('data:image/png;base64,YQ==', '<a>', (s) => s.replaceAll('<', '&lt;'));
  assert.ok(!html.includes('<img') && !html.includes('<a>'));
  assert.match(html, /aria-expanded="false"/);
});
import { createAttachments } from '../assets/js/data/attachments.js';
test('storage coalesces concurrent uploads and denies signed out users', async () => {
  let writes = 0,
    user = { uid: 'one', emailVerified: true },
    index,
    stored;
  const repo = createAttachments({
    account: () => user,
    db: () => ({
      ref: () => ({
        once: async () => ({ val: () => index }),
        transaction: async (fn) => {
          index = fn(index);
          return { committed: true };
        },
      }),
    }),
    storage: () => ({
      ref: () => ({
        getMetadata: async () => {
          if (stored) return stored;
          throw { code: 'storage/object-not-found' };
        },
        put: async (file, m) => {
          writes++;
          return { metadata: (stored = { ...m, size: file.size }) };
        },
      }),
    }),
  });
  const f = new Blob(['abc'], { type: 'image/png' });
  await Promise.all([repo.put(f), repo.put(f)]);
  assert.equal(writes, 1);
  assert.equal(index.hash, await sha256(f));
  user = null;
  await assert.rejects(repo.put(f), /登入/);
});
import { compile } from '../compiler/import.js';
test('UUID pairs Markdown and JSON without conflating titles or restoring trash', async () => {
  const id = crypto.randomUUID(),
    files = new Map([
      [
        'All-Data.json',
        new Blob([
          JSON.stringify({
            cards: [
              { id, title: 'Same' },
              { id: 'other', title: 'Same' },
              { id: 'gone', deletedAt: 1 },
              { id: 'other' },
            ],
          }),
        ]),
      ],
      ['Same ' + id + '.md', new Blob(['# Same\n\nBody'])],
    ]);
  const result = await compile(files);
  assert.equal(result.cards.length, 2);
  assert.equal(result.cards[0].body, 'Body');
  assert.equal(result.conflicts.length, 1);
  assert.deepEqual(result.trash, ['gone']);
  assert.ok(result.cards[0].issues.includes('標題重複'));
});
import { restoreRelations } from '../compiler/relations.js';
test('board membership and reversed object edges use stable IDs', () => {
  const w = restoreRelations({
    cards: [card('', 'a'), card('', 'b')],
    sources: [
      {
        whiteboards: [
          {
            id: 'w',
            name: 'X',
            sections: [{ id: 's', title: 'S' }],
            cards: [{ id: 'one', cardId: 'a', sectionId: 's' }, 'b'],
            arrows: [{ from: 'one', to: 'b', direction: 'reverse' }],
          },
          { id: 'y', cards: ['a'] },
        ],
      },
    ],
  });
  assert.deepEqual(w.cards[0].groups, ['X/S', 'y']);
  assert.deepEqual(w.cards[1].links, ['a']);
});
import { layout } from '../assets/js/exchange/layout.js';
test('preserve relative coordinates across multiple boards', () => {
  const cards = [
    {
      id: 'a',
      positions: [
        { board: 'A', x: -10, y: 3 },
        { board: 'B', x: 10, y: 15 },
      ],
    },
    { id: 'b', positions: [{ board: 'A', x: 90, y: 8 }] },
  ];
  const all = layout(cards);
  assert.equal(all.get('b')[0] - all.get('a')[0], 100);
  assert.deepEqual(layout(cards, 'B').get('a'), [10, 15]);
});
import { locate } from '../compiler/media.js';
test('prefer exact relative image path and never guess ambiguous names', () => {
  const files = new Map([
    ['x/a b.png', 1],
    ['y/a b.png', 2],
  ]);
  assert.equal(locate(files, 'x/card.md', 'a%20b.png').key, 'x/a b.png');
  assert.equal(locate(files, 'card.md', 'a%20b.png').issue, '配對衝突');
  assert.equal(locate(files, 'card.md', 'missing.jpg').issue, '缺少圖片');
});
import { suggest } from '../compiler/suggestions.js';
test('recommendations do not mutate inputs or trust invented IDs', async () => {
  const a = card('abc', 'a'),
    b = card('abc', 'b'),
    old = JSON.stringify(a);
  const result = await suggest([a, b], a, {
    availability: async () => 'available',
    create: async () => ({ prompt: async () => '{"links":["not-found"],"type":"資料卡"}', destroy() {} }),
  });
  assert.deepEqual(result.duplicates, ['b']);
  assert.deepEqual(result.links, []);
  assert.equal(JSON.stringify(a), old);
});
import { pack, unpack } from '../assets/js/exchange/archive.js';
test('archive round trip verifies hashes, positions and deduplicates embedded files', async () => {
  const data =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const c = card('![a](' + data + ') ![b](' + data + ')', 'a');
  c.positions = [{ board: 'W', x: 1, y: -2 }];
  const files = await pack([c]);
  const restored = await unpack(files);
  assert.equal(restored.assets.size, 1);
  assert.deepEqual(restored.cards[0].positions, c.positions);
  files.set('metadata/cards.json', new Blob(['[]']));
  await assert.rejects(unpack(files), /完整性/);
});
import { commitPlan, plan, rollback } from '../assets/js/exchange/plan.js';
test('backup precedes uploads, failure leaves library intact and rollback refuses drift', async () => {
  const before = { a: { id: 'a' } },
    change = plan(before, [card('old', 'a'), card('new', 'b')]);
  assert.deepEqual(change.skipped, ['a']);
  const events = [];
  let data = before;
  const ref = {
    once: async () => ({ val: () => data }),
    transaction: async (fn) => {
      const next = fn(data);
      if (next !== undefined) data = next;
      return { committed: next !== undefined, snapshot: { val: () => data } };
    },
  };
  await assert.rejects(
    commitPlan(
      ref,
      change,
      async () => events.push('backup'),
      async () => {
        events.push('upload');
        throw Error('denied');
      },
    ),
    /denied/,
  );
  assert.deepEqual(events, ['backup', 'upload']);
  assert.equal(data, before);
  await commitPlan(
    ref,
    change,
    async () => {},
    async () => {},
  );
  assert.equal(data.b.id, 'b');
  await rollback(ref, change);
  assert.deepEqual(data, before);
  data = { ...change.after, other: { id: 'x' } };
  await assert.rejects(rollback(ref, change), /拒絕/);
});
import { imageRefs } from '../assets/js/exchange/schema.js';
import { safePath } from '../assets/js/exchange/files.js';
test('ignore inline and fenced image examples, even when a real image follows', () => {
  const body = ['`![a](inline.png)`', '~~~', '![b](sample.png)', '~~~', '![c](real.png)'].join('\n');
  const refs = imageRefs(body);
  assert.equal(refs.length, 1);
  assert.equal(refs[0].index, body.indexOf('![c]'));
});
test('reject archive path traversal and untrusted coordinate metadata', async () => {
  for (const name of ['../a', 'a/../b', 'a\\c', '/absolute', 'C:/x']) assert.throws(() => safePath(name));
  const c = card('body', 'bad');
  c.positions = [{ board: 'A', x: '1', y: 0 }];
  await assert.rejects(unpack(await pack([c])), /座標/);
});
test('racing writes abort append and failed backup blocks upload', async () => {
  const change = plan(null, [card('body', 'id')]);
  const ref = {
    transaction: async (fn) => {
      assert.equal(fn({ newer: { id: 'newer' } }), undefined);
      return { committed: false };
    },
  };
  await assert.rejects(
    commitPlan(
      ref,
      change,
      async () => {},
      async () => {},
    ),
    /未寫入/,
  );
  await assert.rejects(
    commitPlan(
      ref,
      change,
      async () => {
        throw Error('quota');
      },
      async () => assert.fail(),
    ),
    /quota/,
  );
});
test('preserve raw timestamps, custom fields and multiple board coordinates on reimport', async () => {
  const a = card('---\nid: stable\ncustom: preserve\n---\n# Title\n\nbody');
  a.createdAt = '2026-01-01';
  a.positions = [{ board: 'w', x: 11, y: 4 }];
  const { cards } = await unpack(await pack([a]));
  const change = plan(null, cards);
  assert.match(change.after.stable.rawContent, /custom: preserve/);
  assert.deepEqual(plan(change.after, cards).duplicates, ['stable']);
});
test('unknown All-Data requires explicit partial mode and usable Markdown', async () => {
  const files = new Map([['top/All-Data.json', new Blob(['{"data":{"unknown":"private"},"trash":["gone"]}'])]]);
  await assert.rejects(compile(files, { allowPartial: true }), /找不到 Markdown/);
  files.set('top/cards/gone.md', new Blob(['---\nid: gone\n---\n# gone']));
  await assert.rejects(compile(files, { allowPartial: true }), /沒有可用卡片/);
  files.set('top/cards/book.md', new Blob(['# Book\n![pic](../images/a.png)']));
  files.set('top/images/a.png', new Blob());
  await assert.rejects(compile(files), /未取代工作區/);
  const w = await compile(files, { allowPartial: true });
  assert.equal(w.cards.length, 1);
  assert.equal(locate(w.assets, w.cards[0].path, '../images/a.png').key, 'top/images/a.png');
  assert.doesNotMatch(w.unknown[0], /private/);
});
import { previewBody, mediaSummary } from '../compiler/media.js';
test('image aliases and spaced paths resolve without rewriting original or code samples', async () => {
  const body = '![圖](images/圖 例 (1).png) ![[圖 例 (1).PNG|123]] `![[code.png]]`';
  const assets = new Map([['root/images/圖 例 (1).PNG', new Blob(['test'], { type: 'image/png' })]]);
  const c = card('# Test\n\n' + body, 'test');
  assert.match(mediaSummary({ assets }, c), /已配對 2/);
  const converted = previewBody(c.body);
  assert.equal(imageRefs(converted).length, 2);
  assert.ok(converted.includes('`![[code.png]]`'));
  const files = await pack([{ ...c, body: converted }], (path) => assets.get(locate(assets, '', path).key));
  assert.equal((await unpack(files)).assets.size, 1);
  assert.equal(c.body, body);
  assets.set('second/圖 例 (1).png', new Blob());
  assert.equal(locate(assets, '', '圖 例 (1).Png').issue, '配對衝突');
});
test('numeric Firebase snapshots preserve sparse keys through import and rollback', async () => {
  const before = [{ id: 'a' }, null, { id: 'c' }];
  const change = plan(before, [card('text', 'new'), card('duplicate', 'a')]);
  assert.deepEqual(change.skipped, ['a']);
  assert.deepEqual(Object.keys(change.after), ['0', '2', 'new']);
  let value = before;
  const ref = {
    once: async () => ({ val: () => value }),
    transaction: async (fn) => {
      const next = fn(value);
      if (next !== undefined) value = next;
      return { committed: next !== undefined, snapshot: { val: () => value } };
    },
  };
  await commitPlan(
    ref,
    change,
    async () => {},
    async () => {},
  );
  assert.equal(value[2].id, 'c');
  await rollback(ref, change);
  assert.deepEqual(value, before);
});
test('attachment downloads respect explicit denials and validate fallback bytes', async (t) => {
  const file = new Blob(['original'], { type: 'image/png' });
  const path = '../assets/' + (await sha256(file));
  let sdkCalls = 0;
  const repo = createAttachments({
    bucket: 'example',
    account: () => ({ uid: 'a', emailVerified: true, getIdToken: async () => 'mock' }),
    storage: () => ({
      ref: (key) => ({
        getDownloadURL: async () => {
          sdkCalls++;
          return (
            'https://firebasestorage.googleapis.com/v0/b/example/o/' +
            encodeURIComponent(key) +
            '?alt=media&token=test'
          );
        },
      }),
    }),
  });
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 403 }));
  await assert.rejects(repo.read(path), /403/);
  assert.equal(sdkCalls, 0);
  request.mock.mockImplementation(async (url, opts) => {
    if (opts.headers) throw new TypeError('Failed to fetch');
    assert.equal(opts.cache, 'no-store');
    return new Response(new Blob(['other'], { type: 'image/png' }));
  });
  await assert.rejects(repo.read(path), /完整性/);
  assert.equal(sdkCalls, 1);
});
