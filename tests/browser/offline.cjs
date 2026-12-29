// Run from the repository root. All browser requests are fulfilled locally.
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
const JSZip = require('jszip');

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'note-import-'));
  try {
    fs.mkdirSync(path.join(fixture, 'sub'));
    fs.writeFileSync(path.join(fixture, 'sub', 'card.md'), '# Local');
    const page = await browser.newPage({ serviceWorkers: 'block', ...(process.argv.includes('--groups') ? {hasTouch:true,isMobile:true,viewport:{width:360,height:580}} : {}) });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.stack));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('dialog', async (dialog) => {
      if (dialog.type() === 'alert' && !/^(已匯出 (?:2|4) 張|卡片已移至垃圾桶|已匯入|預檢)/.test(dialog.message()))
        errors.push(dialog.message());
      await dialog.accept(dialog.type() === 'prompt' ? 'renamed.png' : undefined);
    });
    const markdownDir = path.dirname(require.resolve('markdown-it'));
    const markdownFile = [path.resolve(markdownDir, 'markdown-it.min.js'),path.resolve(markdownDir, 'browser/markdown-it.min.js')].find(p=>fs.existsSync(p));
    assert.ok(markdownFile, 'Install a markdown-it build containing the browser bundle');
    const libraries = {
      'd3@': path.resolve(path.dirname(require.resolve('d3')), '../dist/d3.min.js'),
      'markdown-it@': markdownFile,
      'jszip@': path.resolve(path.dirname(require.resolve('jszip')), '../dist/jszip.min.js'),
    };
    await page.context().route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (
        url.hostname === 'localhost' &&
        (url.pathname === '/index.html' ||
          url.pathname === '/library.html' ||
          url.pathname.startsWith('/compiler/') ||
          url.pathname.startsWith('/assets/'))
      )
        return route.fulfill({ path: path.resolve('.' + url.pathname) });
      for (const [key, file] of Object.entries(libraries))
        if (url.pathname.includes(key)) return route.fulfill({ path: file });
      return route.fulfill({ status: 200, body: '', contentType: 'application/javascript' });
    });
    await page.addInitScript((fixtureGroups) => {
      if (location.pathname !== '/index.html') return;
      const records = {
        cards: {
          alpha: { id: 'alpha', content: '[[Beta]]' },
          beta: {
            id: 'beta',
            content:
              '網址：https://example.org/a?q=1&b=2。 [File](https://example.org/file.md) `https://example.org/code`',
          },
        },
        cards_trash: {},
        aiCandidates: {idea:{title:"知識與工具",content:"範例正文。", type:"判斷卡",provider:"Gemini",authorUid:"b",revision:1,status:"pending",createdAt:1234567890000,updatedAt:1234567890000,suggestedLinks:["alpha","beta"],suggestedRelations:[{id:"alpha",reason:"概念上的支持"},{id:"beta",reason:"提供另一種方法"}],suggestedGroups:["理論/技術哲學"]}},
        aiReviews: {},
        attachments: {},
        groupDirectory: fixtureGroups,
      };
      window.writes = [];
      let nextKey = 0;
      function ref(path) {
        const [collection, ...parts] = path.split('/');
        const key = parts.join('/');
        const values = records[collection];
        if (!values) throw Error('Unexpected path ' + path);
        return {
          key,
          once: async () => ({ val: () => structuredClone(key ? (values[key] ?? null) : values) }),
          push: () => ref(path + '/backup' + (++nextKey === 1 ? '' : '-' + nextKey)),
          set: async (value) => {
            values[key] = structuredClone(value);
          },
          update: async (value) => Object.assign(values[key], value),
          transaction: async (fn) => {
            if (!key) {
              const result = fn(structuredClone(values));
              if (result !== undefined) records[collection] = structuredClone(result);
              return { committed: result !== undefined, snapshot: { val: () => result } };
            }
            const next = fn(values[key] ?? null);
            if (next !== undefined) {
              if (next === null) {
                if (collection !== 'cards_trash' && !Object.values(records.cards_trash).some(r => r.originalKey === key)) throw Error('Missing backup');
                delete values[key];
              } else values[key] = structuredClone(next);
              if (collection === 'cards') window.writes.push(next);
            }
            return { committed: next !== undefined, snapshot: { val: () => next } };
          },
        };
      }
      const objects = new Map();
      window.uploads = 0;
      window.library = records;
      window.firebase = {
        storage: () => ({
          ref: (path) => ({
            getMetadata: async () => {
              if (objects.has(path)) return objects.get(path);
              throw { code: 'storage/object-not-found' };
            },
            put: async (blob, options) => {
              const metadata = { ...options, size: blob.size };
              objects.set(path, metadata);
              window.uploads++;
              return { metadata };
            },
          }),
        }),
        apps: [{}],
        auth: () => ({
          onAuthStateChanged: (fn) =>
            fn({
              uid: 'test',
              emailVerified: true,
              getIdToken: async () => 'offline',
              email: 'pickachu.tw@gmail.com',
            }),
        }),
        database: () => ({ ref }),
      };
    }, process.argv.includes('--ai') ? ['本地/測試','測試/備選'] : process.argv.includes('--organization') ? ['研究/方法'] : []);
    if (process.argv.includes('--derivations')) {
      await require('./derivations.cjs')(page);
      assert.deepEqual(errors,[]);
      console.log('Derivation integration passed');
      return;
    }
    if (process.argv.includes('--organization')) {
      await require('./organization.cjs')(page);
      assert.deepEqual(errors,[]);
      console.log('AI organization integration passed');
      return;
    }
    if (process.argv.includes('--group-center')) {
      await require('./group-center.cjs')(page);
      assert.deepEqual(errors, []);
      console.log('Group center migration passed');
      return;
    }
    if (process.argv.includes('--groups')) {
      await require('./groups.cjs')(page);
      assert.deepEqual(errors, []);
      console.log('Mobile group picker passed');
      return;
    }
    if (process.argv.includes("--ai")) {
      await require("./ai.cjs")(page);
      assert.deepEqual(errors, []);
      console.log("AI inbox integration passed");
      return;
    }
    if (process.argv.includes('--colors')) {
      await require('./colors.cjs')(page);
      assert.deepEqual(errors, []);
      console.log('Hierarchical color regression passed');
      return;
    }
    if (process.argv.includes('--reliability')) {
      await require('./reliability.cjs')(page, fixture);
      assert.deepEqual(errors, []);
      console.log('Reliability regression passed');
      return;
    }
    if (process.argv.includes('--v18')) {
      await require('./v18.cjs')(page, errors, fixture);
      assert.deepEqual(errors, []);
      console.log('v1.8 integration passed');
      return;
    }
    await page.goto('http://localhost/index.html');
    await page.locator('#cardListResults tbody tr').last().click();
    const beta = page.locator('[data-editor-id="detailContentPreview"]').first();
    const warning = page.locator('#cardSaveStatus');
    assert.equal(await warning.isHidden(), true);
    const tab = page.locator('#cardWindowDock .card-window-dock-item');
    await tab.waitFor();
    const search = page.locator('#topbarSearchBtn');
    const input = page.locator('#topbarSearchInput');
    for (const width of [1280, 768, 375, 320]) {
      await page.setViewportSize({ width, height: 720 });
      const dock = await page.locator('footer.topbar').boundingBox();
      assert.ok(dock.height <= 40 && dock.y + dock.height === 720);
      const items = [tab, page.locator('#aiInbox'), search, page.locator('#openSettingsBtn')];
      let edge = 0;
      for (const item of items) {
        const box = await item.boundingBox();
        assert.ok(box.width > 0 && box.x >= edge && box.y >= dock.y && box.y + box.height <= 720 && box.x + box.width <= width);
        edge = box.x + box.width;
      }
      assert.ok((await page.locator('#graphSvg').boundingBox()).y < 20);
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await tab.click();
    await beta.waitFor({ state: 'hidden' });
    await tab.click();
    await beta.waitFor();
    assert.equal(await input.isHidden(), true);
    await search.click();
    assert.ok(await input.evaluate(el => document.activeElement === el));
    await input.press('Escape');
    assert.equal(await input.isHidden(), true);
    await search.click();
    await input.fill('example.org');
    await input.press('Enter');
    await page.locator('#searchModalResults .search-result-item').waitFor();
    await page.locator('#closeSearchModalBtn').click();
    await search.click();
    await page.locator('#mapSearchForm [type=reset]').click();
    assert.equal(await input.inputValue(), '');
    assert.equal(await input.isHidden(), true);
    const links = beta.locator('a');
    assert.equal(await links.count(), 2);
    assert.equal(await links.last().getAttribute('href'), 'https://example.org/file.md');
    const opened = page.waitForEvent('popup');
    await links.first().click();
    const popup = await opened;
    await popup.waitForLoadState();
    assert.equal(popup.url(), 'https://example.org/a?q=1&b=2');
    assert.equal(await popup.evaluate(() => window.opener), null);
    await popup.close();
    await page.getByRole('button', { name: '關閉卡片', exact: true }).click();
    await page.evaluate(() => document.getElementById('cardListBtn').click());
    await page.locator('#cardListResults tbody tr').first().click();
    assert.equal(await page.locator('g.node').count(), 2);
    const editor = page.locator('[data-editor-id="detailContentPreview"]').first();
    await editor.click();
    await page.keyboard.press('Control+a');
    await page.evaluate(() => {
      window.saveWarnings = [];
      const status = document.getElementById('cardSaveStatus');
      new MutationObserver(() => {
        if (!status.hidden) window.saveWarnings.push(status.textContent);
      }).observe(status, { attributes: true, childList: true });
    });
    await page.keyboard.type('changed');
    await page.keyboard.type(' https://example.org/test_a ');
    assert.equal(await editor.locator('a').getAttribute('href'), 'https://example.org/test_a');
    await page.keyboard.insertText('參考：https://example.org/second。');
    assert.equal(await editor.locator('a').last().getAttribute('href'), 'https://example.org/second');
    await editor.blur();
    await page.waitForFunction(() => window.writes.length === 1);
    assert.match(
      await page.evaluate(() => window.writes[0].rawContent),
      /changed https:\/\/example.org\/test_a/,
    );
    assert.deepEqual(await page.evaluate(() => window.saveWarnings), []);
    await page.locator('#openSettingsBtn').click();
    await page.locator('[data-settings-tab="recovery"]').click();
    await page.locator('#openDraftsBtn').click();
    const close = page.locator('#cardRecoveryDialog[open] [data-recovery-close]');
    await close.click();
    await page.locator('#closeSettingsBtn').click();
    await page.locator('[data-editor-id="deleteCardBtn"]').evaluate((el) => el.click());
    await page.waitForFunction(() => window.writes.length === 2);
    await page.evaluate(() => document.getElementById('openTrashBtn').click());
    const trashStudio = page.frameLocator('#studioFrame');
    await trashStudio.locator('[data-pool="trash"][aria-pressed="true"]').waitFor();
    await trashStudio.locator('[data-id="list"] button').filter({hasText:'正式卡片'}).click();
    await trashStudio.locator('[data-id="restore"]').click();
    await trashStudio.locator('footer').filter({hasText:'已還原'}).waitFor();
    await trashStudio.locator('#closeStudio').click();
    assert.equal(await page.evaluate(() => window.writes[2].rawContent === window.writes[0].rawContent), true);
    const download = page.waitForEvent('download');
    await page.evaluate(() => document.getElementById('exportFirebaseZipBtn').click());
    const zip = await JSZip.loadAsync(fs.readFileSync(await (await download).path()));
    assert.equal(Object.keys(zip.files).filter((name) => name.endsWith('.md')).length, 2);
    await page.locator('#folderInput').setInputFiles(fixture);
    await page.waitForFunction(() => document.querySelectorAll('g.node').length === 1);
    assert.equal(await page.evaluate(() => window.writes.length), 3);
    await page.evaluate(async () => {
      const { FIREBASE_CONFIG, FIREBASE_CARDS_PATH } = await import('/assets/js/config.js');
      const prefix = 'cardMapDraft:v1:' + FIREBASE_CONFIG.databaseURL + '/' + FIREBASE_CARDS_PATH + ':uid:';
      localStorage.setItem(prefix + 'test:alpha', JSON.stringify(window.writes[0]));
      localStorage.setItem(prefix + 'other:beta', JSON.stringify({id: 'beta'}));
    });
    await page.reload();
    await page.locator('#closeCardListModalBtn').click();
    assert.equal(await warning.innerText(), '本機草稿待確認（1）');
    await warning.click();
    await page.locator('#cardRecoveryDialog[open] [data-recovery-title]').waitFor();
    await close.click();
    assert.deepEqual(errors, []);
    console.log('Offline Chromium integration passed', browser.version());
  } finally {
    await browser.close();
    fs.rmSync(fixture, { recursive: true, force: true });
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
