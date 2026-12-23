const assert = require('node:assert/strict');
const fs = require('node:fs');
const JSZip = require('jszip');

module.exports = async function checkReliability(page, fixture) {
  await page.goto('http://localhost/index.html');
  await page.locator('#cardListResults tbody tr').first().waitFor();
  const protectedText = '[Same](https://example.org/Same.md) and `[[Same]]`';
  await page.evaluate((sample) => {
    const cards = window.library.cards;
    for (const [id, title, content] of [
      ['alpha', 'Source', 'Hello'], ['beta', 'Same', 'first entry'],
      ['gamma', 'Same', 'second entry'], ['delta', 'Other', sample],
    ]) {
      cards[id] = { id, title, content, domain: 'group',
        rawContent: '---\nid: ' + id + '\n---\n# ' + title + '\n\n' + content };
    }
    document.getElementById('loadDemoBtn').click();
  }, protectedText);
  await page.locator('#cardListResults [data-card-id=gamma]').waitFor();
  await page.locator('#cardListResults [data-card-id=alpha]').click();

  async function download(id) {
    const event = page.waitForEvent('download');
    await page.evaluate((key) => document.getElementById(key).click(), id);
    const zip = await JSZip.loadAsync(fs.readFileSync(await (await event).path()));
    return Promise.all(zip.file(/\.md$/).map((file) => file.async('text')));
  }
  const plain = await download('exportFirebaseZipBtn');
  assert.equal(plain.length, 4);
  for (const id of ['alpha','beta','gamma','delta'])
    assert.equal(plain.filter((text) => text.includes('id: ' + id + '\n')).length, 1);
  await page.evaluate(() => {
    window.library.cards.other = {id:'other', content:'Added by a second device'};
  });
  const fresh = await download('exportNote');
  assert.equal(fresh.length, 5);
  assert.ok(fresh.some((text) => text.includes('Added by a second device')));

  const editor = page.locator('[data-editor-id="detailContentPreview"]').first();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' [[Same');
  await page.locator('.card-mention-item').filter({hasText:'second entry'}).click();
  await editor.blur();
  await page.waitForFunction(() => window.library.cards.alpha.rawContent.includes('./gamma.md'));
  const outgoing = () => page.evaluate(async () =>
    (await import('/assets/js/state.js')).state.nodeMap.get('alpha').outgoing);
  assert.deepEqual(await outgoing(), ['gamma']);
  await editor.locator('.internal-card-link').click();
  await page.locator('.card-editor-window').filter({hasText:'second entry'}).waitFor();
  const title = page.locator('input.detail-h1-input').last();
  await title.fill('Revised');
  await title.press('Enter');
  await page.waitForFunction(() => window.library.cards.gamma.title === 'Revised' &&
    window.library.cards.alpha.rawContent.includes('[Revised](./gamma.md)'));
  assert.equal(await page.evaluate(() => window.library.cards.delta.content), protectedText);
  assert.deepEqual(await outgoing(), ['gamma']);
  await page.evaluate(() => document.getElementById('loadDemoBtn').click());
  await page.locator('.card-editor-window .internal-card-link').filter({hasText:'Revised'}).first().waitFor();
  assert.deepEqual(await outgoing(), ['gamma']);

  const before = await page.evaluate(() => window.writes.length);
  await page.locator('#folderInput').setInputFiles(fixture);
  await page.waitForFunction(() => document.querySelectorAll('g.node').length === 1);
  await page.evaluate(() => document.getElementById('cardListBtn').click());
  await page.locator('#cardListResults tbody tr').first().click();
  assert.equal(await editor.getAttribute('contenteditable'), 'false');
  assert.equal(await title.evaluate((el) => el.readOnly), true);
  assert.equal(await page.locator('[data-editor-id="detailContentInput"]').first().evaluate((el) => el.readOnly), true);
  await editor.click();
  await page.keyboard.type('local editing');
  await editor.blur();
  await page.waitForTimeout(650);
  assert.equal(await page.evaluate(() => window.writes.length), before);
  assert.equal(await page.evaluate(() => window.library.cards.card), undefined);
};
