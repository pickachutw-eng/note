const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  JSZip = require('jszip');
module.exports = async function (page, errors, fixture) {
  const png = Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#126756';
      ctx.fillRect(0, 0, 160, 90);
      return canvas.toDataURL().split(',')[1];
    }),
    'base64',
  );
  await page.route('https://firebasestorage.googleapis.com/**', (route) =>
    route.fulfill({ body: png, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } }),
  );
  const id = '550e8400-e29b-41d4-a716-446655440000';
  const zip = new JSZip();
  zip.file(
    'All-Data.json',
    JSON.stringify({
      cards: [
        { id, title: '圖例', createdAt: '2001-01-01' },
        { id: 'peer', title: '連線' },
        { id: 'gone', deleted: true },
      ],
      whiteboards: [
        {
          id: 'board',
          title: '筆記',
          cards: [
            { cardId: id, x: 18, y: 26 },
            { cardId: 'peer', x: 118, y: 25 },
          ],
          connections: [{ from: id, to: 'peer' }],
        },
      ],
    }),
  );
  zip.file(
    'cards/圖片 ' + id + '.md',
    '# 圖例\n\n前 ![one.png](../assets/pixel.png) 中 ![two.png](../assets/missing.png) 後',
  );
  zip.file('assets/pixel.png', png);
  const input = {
    name: 'hepta.zip',
    mimeType: 'application/zip',
    buffer: await zip.generateAsync({ type: 'nodebuffer' }),
  };
  await page.goto('http://localhost/compiler.html');
  const compressed = await page.evaluate(async () => {
    const { compressImage, compressImport } = await import('/assets/js/exchange/compress.js');
    const { pack, unpack } = await import('/assets/js/exchange/archive.js');
    const { card, sha256 } = await import('/assets/js/exchange/schema.js');
    const { plan } = await import('/assets/js/exchange/plan.js');
    const canvas = document.createElement('canvas');
    canvas.width = 2560;
    canvas.height = 1280;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 2560, 1280);
    gradient.addColorStop(0, '#126756');
    gradient.addColorStop(1, '#fff');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 2560, 1280);
    ctx.clearRect(0, 0, 100, 100);
    const encode = (type) => new Promise((resolve) => canvas.toBlob(resolve, type, 0.98));
    const png = await encode('image/png');
    const jpeg = await compressImage(await encode('image/jpeg'));
    const files = await pack([card('# Test\n\n![a.png](a.png) ![b.png](a.png)', 'photo')], async () => png);
    const w = await unpack(files);
    const savings = await compressImport(w, () => {});
    const [[key, blob]] = w.assets;
    const bitmap = await createImageBitmap(blob);
    const dimensions = [bitmap.width, bitmap.height];
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const again = await unpack(files);
    await compressImport(again, () => {});
    const apng = new Blob([png.slice(0, 33), new Uint8Array(4), 'acTL', png.slice(33)], { type: 'image/png' });
    return {
      dimensions,
      alpha: ctx.getImageData(5, 5, 1, 1).data[3],
      original: png.size,
      size: blob.size,
      ok:
        jpeg.type === 'image/webp' &&
        blob.type === 'image/webp' &&
        key === 'assets/' + (await sha256(blob)) &&
        w.assets.size === 1 &&
        w.cards[0].body.split(key).length === 3 &&
        w.cards[0].body.includes('a.webp') &&
        !!savings(new Set([key])) &&
        (await compressImage(apng)) === apng &&
        (await compressImage(blob)) === blob &&
        plan(plan(null, w.cards).after, again.cards).duplicates.length === 1,
    };
  });
  console.log('Image compression', compressed);
  assert.ok(compressed.ok && compressed.size < compressed.original);
  assert.deepEqual(compressed.dimensions, [2048, 1024]);
  assert.equal(compressed.alpha, 0);
  const path = require('node:path');
  const folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'note-folder-'));
  try {
    fs.mkdirSync(path.join(folder, 'images'));
    fs.writeFileSync(path.join(folder, 'All-Data.json'), '{"unsupported":{}}');
    fs.writeFileSync(path.join(folder, 'card.md'), '# Test\n\n![pic](images/圖 例.png)\n\n![[圖 例.PNG|240]]');
    fs.writeFileSync(path.join(folder, 'images/圖 例.PNG'), png);
    await page.locator('#folder').setInputFiles(folder);
    await page.locator('#partial').waitFor();
    const thumbs = page.locator('#props .thumbnails img');
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('#props .thumbnails img')].filter((img) => img.naturalWidth > 0)
          .length === 2,
    );
    await thumbs.first().click();
    assert.equal(await page.locator('.thumbnails button[aria-expanded=true]').count(), 1);
    const source = await page.locator('#body').inputValue();
    await page.locator('#body').fill('純文字');
    assert.equal(await page.locator('.thumbnails').count(), 0);
    await page.locator('#body').fill(source);
    assert.equal(await thumbs.count(), 2);
    await page.locator('#mode').click();
    assert.match(await page.locator('#props').innerText(), /已配對 2/);
    await page.locator('.note-image').first().click();
    await page.locator('.note-image').last().click();
    await page.waitForFunction(
      () => [...document.querySelectorAll('.image-open')].filter((img) => img.naturalWidth > 0).length === 2,
    );
    await page.locator('#reset').click();
    await page.locator('#partial').waitFor({ state: 'hidden' });
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
  await page.locator('#files').setInputFiles(input);
  await page.locator('#body').waitFor();
  assert.equal(await page.locator('#preview').isVisible(), false);
  await page.locator('#mode').click();
  await page.locator('#preview .note-image').first().waitFor();
  assert.equal(await page.locator('nav button').count(), 2);
  assert.equal(await page.locator('#links button').count(), 1);
  assert.equal(await page.locator('.thumbnails button:disabled').count(), 1);
  await page.locator('#issues').selectOption('缺少圖片');
  assert.equal(await page.locator('nav button').count(), 1);
  await page.locator('#preview .note-image.missing').click({ button: 'right' });
  const choose = page.waitForEvent('filechooser');
  await page.getByText('重新配對', { exact: true }).click();
  await (await choose).setFiles({ name: 'fixed.png', mimeType: 'image/png', buffer: png });
  await page.locator('#preview .note-image.missing').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.thumbnails img').count(), 2);
  await page.locator('#issues').selectOption('');
  await page.locator('nav button').last().click();
  assert.equal(await page.locator('.thumbnails').count(), 0);
  await page.locator('nav button').first().click();
  await page.locator('#search').fill('圖例');
  assert.equal(await page.locator('nav button').count(), 1);
  await page.locator('#search').fill('');
  assert.equal(await page.locator('#map, #export').count(), 0);
  await page.locator('#title').fill('整編圖例');
  await page.locator('#save').click();
  await page.waitForFunction(() => document.querySelector('footer').textContent.includes('已保存'));
  await page.reload();
  await page.locator('#resume').click();
  await page.waitForFunction(() => document.querySelector('#title').value === '整編圖例');
  assert.equal(await page.evaluate(() => typeof window.firebase), 'undefined');
  const version = fs.readFileSync('VERSION', 'utf8').trim();
  const loaded = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/attachments.js')) loaded.push(url.searchParams.get('v'));
  });
  await page.goto('http://localhost/index.html');
  await page.locator('#cardListResults tbody tr').first().waitFor();
  assert.deepEqual(loaded, [version, version]);
  const openStudio = async () => {
    await page.evaluate(() => document.getElementById('aiInbox').click());
    await page.frameLocator('#studioFrame').locator('[data-pool="import"]').click();
    await page.frameLocator('#studioFrame').locator('#localTab').click();
  };
  await page.locator('#closeCardListModalBtn').click();
  await openStudio();
  const studio = page.frameLocator('#studioFrame');
  const tab = (name) => {
    const option = studio.locator('#poolFilter option').filter({hasText:name});
    return {
      waitFor: async () => option.waitFor({state:'attached'}),
      click: async () => { await option.waitFor({state:'attached'}); await studio.locator('#poolFilter').selectOption(await option.getAttribute('value')); },
    };
  };
  await studio.locator('header #closeStudio').waitFor();
  assert.deepEqual(await studio.locator('#poolFilter option').allTextContents(), [
    '待預檢 0', '暫存區 0', '待送出 0', '已送匯入區 0',
  ]);
  assert.equal(await studio.locator('#cloudPools').isVisible(),true);
  const viewport = page.viewportSize();
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 820 });
    await studio.locator('header').evaluate(async (header) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
      if (
        document.documentElement.scrollWidth > innerWidth ||
        (innerWidth > 1000 && rect('main').top > 150) ||
        (innerWidth >= 375 && innerWidth <= 540 && rect('main').top > 275) ||
        rect('#cloudPools').top < header.getBoundingClientRect().bottom ||
        rect('main').top < rect('#cloudPools').bottom
      )
        throw Error('layout overflow');

    });
  }
  await page.setViewportSize(viewport);
  const action = (name) => studio.locator('#actions').getByText(name, { exact: true }).click();
  await studio.locator('#resume').click();
  await studio.locator('#body').waitFor();
  await action('放入暫存區');
  await tab('暫存區 1').click();
  await action('刪除');
  await studio.locator('[data-pool="trash"]').click();
  await studio.locator('#localTab').click();
  await studio.locator('#localPoolTitle').filter({hasText:'本機回收桶'}).waitFor();
  await action('還原至原狀態');
  await studio.locator('[data-pool="import"]').click();
  await studio.locator('#localTab').click();
  await tab('暫存區 1').click();
  await action('退回預檢');
  await tab('待預檢 2').click();
  await action('放入待送出');
  await tab('待送出 1').click();
  await action('退回預檢');
  await tab('待預檢 2').click();
  assert.equal(await studio.locator('#batch, #queueVisible').count(), 0);
  await action('放入待送出');
  await tab('待送出 1').waitFor();
  await action('放入待送出');
  await tab('待送出 2').click();
  await studio.locator('#search').fill('整編圖例');
  assert.equal(await studio.locator('nav button').count(), 1);
  await page.evaluate(() => {
    const original = window.confirm;
    window.confirm = (msg) => {
      if (msg.includes('存入雲端匯入區')) {
        window.confirm = original;
        return false;
      }
      return original(msg);
    };
  });
  await studio.locator('#send').click();
  await studio.locator('footer').filter({ hasText: '未送出' }).waitFor();
  assert.equal(await page.evaluate(() => window.uploads), 0);
  await tab('待送出 2').waitFor();
  await page.evaluate(() => {
    const storage = window.firebase.storage;
    window.firebase.storage = () => {
      window.firebase.storage = storage;
      throw Object.assign(Error('blocked'), { code: 'storage/unauthorized' });
    };
  });
  await studio.locator('#send').click();
  await studio.locator('footer').filter({ hasText: 'storage/unauthorized' }).waitFor();
  assert.equal(await page.evaluate(() => Object.keys(window.library.cards).length), 2);
  await tab('待送出 1').waitFor();
  // Restore the partially sent workspace from the automatic checkpoint.
  await studio.locator('#localScope').filter({hasText:'已自動保存'}).waitFor();
  await page.locator('#studioFrame').evaluate(frame => frame.contentWindow.location.reload());
  await studio.locator('[data-pool="import"]').click();
  await studio.locator('#localTab').click();
  await tab('待送出 1').waitFor();
  await studio.locator('#send').click();
  await studio.locator('#cloudTab').getAttribute('aria-pressed');
  await studio.locator('[data-id="source"]').waitFor();
  await studio.locator('[data-id="source"]').selectOption('檔案匯入');
  assert.equal(await page.evaluate(() => Object.keys(window.library.cards).length), 2);
  assert.equal(await page.evaluate(() => Object.values(window.library.aiCandidates).filter(r=>r.provider==='檔案匯入').length), 2);
  await studio.locator('[data-id="list"] button').filter({hasText:'整編圖例'}).click();
  await studio.locator('[data-id="preview"]').click();
  // Do not resolve the attachment yet: exercise a cold formal-card fallback below.
  await studio.locator('[data-id="rendered"] .note-image').first().waitFor();
  await studio.locator('[data-id="batchToggle"]').click();
  await studio.locator('[data-id="batchAll"]').click();
  assert.equal(await studio.locator('[data-id="batchAccept"]').isHidden(),true);
  await studio.locator('[data-id="batchStage"]').click();
  await studio.locator('footer').filter({hasText:'已移入備選 2 張'}).waitFor();
  assert.equal(await page.evaluate(() => Object.keys(window.library.cards).length),2);
  await studio.locator('[data-pool="candidate"]').click();
  await studio.locator('[data-id="list"] button').filter({hasText:'整編圖例'}).waitFor();
  await studio.locator('[data-id="batchToggle"]').click();
  await studio.locator('[data-id="batchAll"]').click();
  await studio.locator('[data-id="batchAccept"]').click();
  await page.waitForFunction(() => Object.keys(window.library.cards).length === 4);
  await studio.locator('footer').filter({hasText:'已收錄 2 張'}).waitFor();
  await studio.locator('#closeStudio').click();
  await page.waitForFunction((id) => window.library.cards[id], id);
  await page.waitForFunction(() => document.querySelectorAll('g.node').length === 4);
  assert.equal(await page.evaluate(() => window.uploads), 1);
  assert.deepEqual(await page.evaluate((id) => window.library.cards[id].noteLayout, id), [18, 26]);
  await page.evaluate(() => document.getElementById('cardListBtn').click());
  await page.locator('#cardListResults tbody tr').filter({ hasText: '整編圖例' }).click();
  const editor = page.locator('[data-editor-id="detailContentPreview"]').first(),
    images = editor.locator('.note-image');
  assert.equal(await images.count(), 2);
  await page.evaluate(() => {
    const original = window.fetch;
    const storage = window.firebase.storage;
    window.firebase.storage = () => ({
      ...storage(),
      ref: (key) => {
        const ref = storage().ref(key);
        ref.getDownloadURL = async () =>
          'https://firebasestorage.googleapis.com/v0/b/notes-97961.firebasestorage.app/o/' +
          encodeURIComponent(key) +
          '?alt=media&token=test-only';
        return ref;
      },
    });
    window.fetch = (url, options) => {
      if (String(url).startsWith('https://firebasestorage.googleapis.com/')) {
        if (options?.headers?.Authorization) return Promise.reject(new TypeError('Failed to fetch'));
        window.mediaAttempts = (window.mediaAttempts || 0) + 1;
        if (window.blockMedia) return Promise.reject(new TypeError('Failed to fetch'));
        window.fallbackUsed = String(url).endsWith('token=test-only');
      }
      return original(url, options);
    };
  });
  await page.evaluate(() => {
    window.blockMedia = true;
  });
  // Cold hover must work before any manual check, even when both fetches fail.
  await images.first().hover();
  const floating = page.locator('.attachment-float');
  await floating.locator('canvas.image-hover').waitFor();
  assert.equal(
    await floating.evaluate((layer) => {
      const r = layer.getBoundingClientRect();
      return (
        layer.matches(':popover-open') &&
        r.width >= 160 &&
        r.height >= 90 &&
        r.left >= 0 &&
        r.top >= 0 &&
        r.right <= innerWidth &&
        r.bottom <= innerHeight &&
        getComputedStyle(layer).pointerEvents === 'none'
      );
    }),
    true,
  );
  await page.mouse.move(1, 1);
  await floating.waitFor({ state: 'detached' });
  await images.first().click({ button: 'right' });
  await page.getByText('檢查圖片', { exact: true }).click();
  const report = page.locator('dialog[open] pre');
  await report.filter({ hasText: '僅預覽成功' }).waitFor();
  assert.match(await report.innerText(), /附件索引 · 符合/);
  assert.match(await report.innerText(), /Storage 檔案 · 符合/);
  assert.ok(!(await report.innerText()).includes('token'));
  await page.locator('dialog[open] button').filter({ hasText: '關閉' }).click();
  const attempts = await page.evaluate(() => window.mediaAttempts);
  await images.first().hover();
  await page.locator('canvas.image-hover').waitFor();
  assert.equal(await page.evaluate(() => window.mediaAttempts), attempts);
  await images.first().click();
  await editor.locator('canvas.image-open').waitFor();
  assert.equal(await page.evaluate(() => document.body.innerHTML.includes('token=test-only')), false);
  await images.first().click();
  await page.mouse.move(1, 1);
  assert.equal(await editor.locator('canvas.image-open').count(), 0);
  await page.evaluate(() => {
    window.blockMedia = false;
  });
  const side = page.locator('.map-preview-body .note-image');
  assert.equal(await side.count(), 2);
  await side.first().dispatchEvent('click');
  assert.equal(await side.first().getAttribute('aria-expanded'), 'true');
  await page.waitForFunction(() => document.querySelector('.map-preview-body .image-open')?.naturalWidth > 0);
  assert.equal(await page.evaluate(() => window.fallbackUsed), true);
  assert.equal(await page.evaluate(() => document.body.innerHTML.includes('token=test-only')), false);
  await side.first().dispatchEvent('click');
  assert.equal(await side.first().getAttribute('aria-expanded'), 'false');
  const graph = await page.evaluate(async () => {
    const { state } = await import('/assets/js/state.js');
    return state.links.map((l) => [l.source.id || l.source, l.target.id || l.target]);
  });
  assert.ok(graph.some(([from, to]) => from === id && to === 'peer'));
  assert.ok(!graph.some(([from, to]) => from === id && to !== 'peer'));
  await images.first().hover();
  await page.locator('.image-hover').waitFor();
  await page.mouse.move(1, 1);
  await page.locator('.image-hover').waitFor({ state: 'detached' });
  await images.first().click();
  await images.last().click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.image-open')].every((img) => img.naturalWidth > 0),
  );
  assert.equal(await editor.locator('.image-open').count(), 2);
  await images.first().click();
  assert.equal(await editor.locator('.image-open').count(), 1);
  await editor.blur();
  assert.equal(await page.evaluate(() => window.writes.length), 2);
  const exported = page.waitForEvent('download');
  await page.evaluate(() => document.getElementById('exportNote').click());
  const roundtrip = await JSZip.loadAsync(fs.readFileSync(await (await exported).path()));
  assert.equal(Object.keys(roundtrip.files).filter((k) => /^assets\/.+/.test(k)).length, 1);
  assert.equal(JSON.parse(await roundtrip.file('metadata/cards.json').async('text')).length, 4);
  // The candidate preview shares the verified attachment resolver with formal cards.
  await page.evaluate(() => document.getElementById('aiInbox').click());
  await studio.locator('[data-id="source"]').waitFor();
  await studio.locator('[data-pool="accepted"]').click();
  await studio.locator('[data-id="source"]').selectOption('檔案匯入');
  await studio.locator('[data-id="list"] button').filter({hasText:'整編圖例'}).click();
  assert.equal(await studio.locator('[data-id="preview"]').isHidden(),true);
  await studio.locator('[data-id="rendered"] .note-image').first().click();
  await studio.locator('[data-id="rendered"] img.image-open').waitFor();
  await studio.locator('#closeStudio').click();
  await page.locator('#folderInput').setInputFiles(fixture);
  await page.waitForFunction(() => document.querySelectorAll('g.node').length === 1);
  await openStudio();
  await studio.locator('#reset').click();
  await studio.locator('#files').setInputFiles([
    {name:'new.md', mimeType:'text/markdown', buffer:Buffer.from('---\nid: single\n---\n# Single\n\nbody')},
    {name:'hold.md', mimeType:'text/markdown', buffer:Buffer.from('---\nid: held\n---\n# Held\n\nnot queued')},
  ]);
  await studio.locator('nav button').filter({hasText:'Single'}).click();
  assert.equal(await studio.locator('#send').isDisabled(),true);
  await action('放入待送出');
  await studio.locator('#send').click();
  await studio.locator('[data-id="source"]').waitFor();
  assert.equal(await page.evaluate(()=>Object.values(window.library.aiCandidates).some(r=>r.title==='Held')),false);
  await studio.locator('[data-id="list"] button').filter({hasText:'Single'}).waitFor();
  assert.equal(await studio.locator('[data-pool="import"]').getAttribute('aria-pressed'), 'true');
  await studio.locator('[data-id="source"]').selectOption('檔案匯入');
  await studio.locator('[data-id="list"] button').filter({hasText:'Single'}).click();
  await studio.locator('[data-id="stage"]').click();
  await studio.locator('footer').filter({hasText:'已移入備選區'}).waitFor();
  await studio.locator('[data-pool="candidate"]').click();
  await studio.locator('[data-id="list"] button').filter({hasText:'Single'}).click();
  await studio.locator('[data-id="accept"]').click();
  await page.waitForFunction(() => window.library.cards.single);
  assert.equal(await page.evaluate(() => window.library.cards.single.title), 'Single');
  await page.waitForFunction(() => document.querySelectorAll('g.node').length === 5);
  await page.evaluate(() => document.getElementById('cardListBtn').click());
  await page.locator('#cardListResults tbody tr').filter({ hasText: 'Single' }).click();
  const singleWindow = page.locator('.card-editor-window[aria-label="Single"]');
  const singleEditor = singleWindow.locator('[data-editor-id="detailContentPreview"]');
  const singleImages = singleEditor.locator('.note-image');
  assert.equal(await singleImages.count(), 0);
  const transfer = async (kind) =>
    singleEditor.evaluate(
      (el, { kind, base64 }) => {
        el.focus();
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        const data = new DataTransfer();
        data.items.add(
          new File([Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0))], 'paste.png', {
            type: 'image/png',
          }),
        );
        const evt =
          kind === 'paste'
            ? new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
            : new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true });
        el.dispatchEvent(evt);
      },
      { kind, base64: png.toString('base64') },
    );
  await transfer('paste');
  await singleImages.first().waitFor();
  await transfer('drop');
  await singleImages.nth(1).waitFor();
  assert.equal(await page.evaluate(() => window.uploads), 1);
  await singleImages.last().click({ button: 'right' });
  await page.getByText('重新命名', { exact: true }).click();
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('.note-image')).some((el) => el.textContent === 'renamed.png'),
  );
  await singleImages.first().click({ button: 'right' });
  await page.getByText('移除引用', { exact: true }).click();
  assert.equal(await singleImages.count(), 1);
  await singleWindow.locator('[data-editor-id="bodyUndo"]').click();
  assert.equal(await singleImages.count(), 2);
  await singleWindow.locator('[data-editor-id="bodyRedo"]').click();
  assert.equal(await singleImages.count(), 1);
  await page.waitForFunction(() => window.library.cards.single.rawContent.includes('renamed.png'));
  assert.equal(await page.evaluate(() => window.library.cards.single.rawContent.includes('image-open')), false);
  assert.deepEqual(errors, []);
};
