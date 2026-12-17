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
    const page = await browser.newPage({ serviceWorkers: 'block' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.stack));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('dialog', async (dialog) => {
      if (dialog.type() === 'alert' && !/^(已匯出 2 張|卡片已移至垃圾桶)/.test(dialog.message()))
        errors.push(dialog.message());
      await dialog.accept();
    });
    const libraries = {
      'd3@': path.resolve(path.dirname(require.resolve('d3')), '../dist/d3.min.js'),
      'markdown-it@': path.resolve(path.dirname(require.resolve('markdown-it')), 'markdown-it.min.js'),
      'jszip@': path.resolve(path.dirname(require.resolve('jszip')), '../dist/jszip.min.js'),
    };
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (
        url.hostname === 'localhost' &&
        (url.pathname === '/index.html' || url.pathname.startsWith('/assets/'))
      )
        return route.fulfill({ path: path.resolve('.' + url.pathname) });
      for (const [key, file] of Object.entries(libraries))
        if (url.pathname.includes(key)) return route.fulfill({ path: file });
      return route.fulfill({ status: 200, body: '', contentType: 'application/javascript' });
    });
    await page.addInitScript(() => {
      const records = {
        cards: { alpha: { id: 'alpha', content: '[[Beta]]' }, beta: { id: 'beta', content: 'sample' } },
        cards_trash: {},
      };
      window.writes = [];
      function ref(path) {
        const [collection, key] = path.split('/');
        const values = records[collection];
        if (!values) throw Error('Unexpected path ' + path);
        return {
          key,
          once: async () => ({ val: () => structuredClone(key ? (values[key] ?? null) : values) }),
          push: () => ref(path + '/backup'),
          set: async (value) => {
            values[key] = structuredClone(value);
          },
          update: async (value) => Object.assign(values[key], value),
          transaction: async (fn) => {
            const next = fn(values[key] ?? null);
            if (next !== undefined) {
              if (next === null) {
                if (!records.cards_trash.backup) throw Error('Missing backup');
                delete values[key];
              } else values[key] = structuredClone(next);
              window.writes.push(next);
            }
            return { committed: next !== undefined, snapshot: { val: () => next } };
          },
        };
      }
      window.firebase = {
        apps: [{}],
        auth: () => ({
          onAuthStateChanged: (fn) => fn({ uid: 'test', emailVerified: true, email: 'pickachu.tw@gmail.com' }),
        }),
        database: () => ({ ref }),
      };
    });
    await page.goto('http://localhost/index.html');
    await page.locator('#cardListResults tbody tr').first().click();
    assert.equal(await page.locator('g.node').count(), 2);
    const editor = page.locator('[data-editor-id="detailContentPreview"]').first();
    await editor.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('changed');
    await editor.blur();
    await page.waitForFunction(() => window.writes.length === 1);
    assert.match(await page.evaluate(() => window.writes[0].rawContent), /changed/);
    await page.evaluate(() => document.getElementById('openDraftsBtn').click());
    const close = page.locator('#cardRecoveryDialog[open] [data-recovery-close]');
    await close.click();
    await page.locator('[data-editor-id="deleteCardBtn"]').evaluate((el) => el.click());
    await page.waitForFunction(() => window.writes.length === 2);
    await page.evaluate(() => document.getElementById('openTrashBtn').click());
    await page.locator('[data-recovery-list] button').filter({ hasText: '已刪除' }).click();
    await page.getByText('復原原卡', { exact: true }).click();
    await page.locator('[data-recovery-status]').filter({ hasText: '已復原卡片' }).waitFor();
    await close.click();
    assert.equal(await page.evaluate(() => window.writes[2].rawContent === window.writes[0].rawContent), true);
    const download = page.waitForEvent('download');
    await page.evaluate(() => document.getElementById('exportFirebaseZipBtn').click());
    const zip = await JSZip.loadAsync(fs.readFileSync(await (await download).path()));
    assert.equal(Object.keys(zip.files).filter((name) => name.endsWith('.md')).length, 2);
    await page.locator('#folderInput').setInputFiles(fixture);
    await page.waitForFunction(() => document.querySelectorAll('g.node').length === 1);
    assert.equal(await page.evaluate(() => window.writes.length), 3);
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
