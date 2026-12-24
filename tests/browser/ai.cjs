const assert = require('node:assert/strict');
module.exports = async (page) => {
  await page.goto('http://localhost/index.html');
  await page.waitForFunction(() => document.querySelectorAll('g.node').length === 2);
  await page.click('#closeCardListModalBtn');
  const studio = page.frameLocator('#studioFrame');
  const pool = (name) => studio.locator('[data-pool="' + name + '"]');
  const item = (name) => studio.locator('[data-id="' + name + '"]');
  assert.equal(await page.locator('#bookmarkMenu,#openCompiler,.topbar #authUserBar').count(), 0);
  await page.click('#openSettingsBtn');
  await page.locator('[data-settings-page="overview"] #signOutBtn').waitFor();
  assert.equal(await page.locator('#authUserUid').textContent(), 'test');
  assert.ok(await page.locator('#authUserEmail').isVisible());
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.copiedUID = text;
        },
      },
    });
  });
  await page.click('#copyUidBtn');
  assert.equal(await page.evaluate(() => window.copiedUID), 'test');
  await page.click('#closeSettingsBtn');
  await page.click('#aiInbox');
  await item('body').waitFor();
  assert.equal(await pool('ai').getAttribute('aria-pressed'),'true');
  assert.equal(await item('accept').isHidden(),true);
  assert.equal(await studio.locator('#cloudPools button').count(),6);
  await pool('import').click();
  await studio.locator('#importTab').click();
  await page.evaluate(() => {
    const original = window.confirm;
    window.confirm = message => message.includes('存入雲端匯入區') ? (window.confirm = original, false) : original(message);
  });
  await studio
    .locator('#files')
    .setInputFiles({
      name: 'local.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# Local draft\n\nLocal content'),
    });
  await studio.locator('footer').filter({hasText:'未送出'}).waitFor();
  await studio.locator('#title').waitFor();
  await studio.locator('#body').fill('local work');
  await studio.locator('#cloudTab').click();
  await pool('ai').click();
  await item('body').waitFor();
  assert.notEqual(await item('body').inputValue(), 'local work');
  await pool('import').click();
  await studio.locator('#importTab').click();
  assert.equal(await studio.locator('#body').inputValue(), 'local work');
  await studio.locator('#cloudTab').click();
  await pool('ai').click();
  await item('body').waitFor();
  assert.equal(await item('type').inputValue(), '判斷卡');
  await item('body').fill('**人工修訂**');
  await page.evaluate(() => {
    const confirm = window.confirm;
    window.confirm = () => {
      window.confirm = confirm;
      return false;
    };
  });
  await pool('import').click();
  assert.equal(await item('body').inputValue(), '**人工修訂**');
  assert.equal(await pool('ai').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => window.library.aiCandidates.idea.content), '範例正文。');
  await studio.locator('#tools').getByText('復原', { exact: true }).click();
  assert.equal(await item('body').inputValue(), '範例正文。');
  await studio.locator('#tools').getByText('重做', { exact: true }).click();
  await item('preview').click();
  assert.equal(await item('rendered').locator('strong').textContent(), '人工修訂');
  await item('map').click();
  assert.equal(await item('mapView').locator('line').count(), 1);
  assert.equal(await page.locator('g.node').count(), 2);
  await item('relations').locator('button').click();
  await item('related').waitFor();
  if (process.env.NOTE_SCREENSHOT) await page.screenshot({ path: process.env.NOTE_SCREENSHOT });
  await item('save').click();
  await page.waitForFunction(() => window.library.aiCandidates.idea.reviewed);
  assert.equal(await page.locator('g.node').count(), 2);
  assert.equal(await item('accept').isHidden(),true);
  await item('stage').click();
  await page.waitForFunction(() => window.library.aiCandidates.idea.pool === 'candidate');
  assert.equal(await page.locator('g.node').count(),2);
  await pool('candidate').click();
  await item('list').getByText('知識與工具').click();
  await item('accept').click();
  await page.waitForFunction(() => document.querySelectorAll('g.node').length === 3);
  await page.waitForSelector('#aiReview', { state: 'hidden' });
  const data = await page.evaluate(() => window.library);
  const row = data.aiCandidates.idea;
  assert.equal(row.status, 'accepted');
  const official = data.cards[row.promotion.key];
  assert.equal(official.content, '**人工修訂**');
  assert.deepEqual(official.groups, ['理論/技術哲學']);
  assert.match(official.rawContent, /noteLinks: \["alpha"\]/);
  await page.click('#aiInbox');
  await pool('accepted').click();
  await item('list').getByText('知識與工具').click();
  assert.equal(await item('body').isDisabled(),true);
  assert.equal(await item('body').inputValue(),official.content);
  await pool('candidate').click();
  await item('new').click();
  await item('title').fill('追加段落');
  await item('body').fill('補充論點');
  await item('save').click();
  await item('archive').click();
  await pool('archived').click();
  await item('list').getByText('追加段落').click();
  assert.equal(await item('accept').isHidden(),true);
  await item('restore').click();
  await pool('candidate').click();
  await item('list').getByText('追加段落').click();
  await item('merge').fill('alpha');
  await item('accept').click();
  await page.waitForSelector('#aiReview', { state: 'hidden' });
  const cards = await page.evaluate(() => window.library.cards);
  assert.equal(Object.keys(cards).length, 3);
  assert.match(cards.alpha.rawContent, /\[\[Beta\]\][\s\S]+補充論點/);
  // A draft can be put in the same trash collection as formal cards, restored and purged.
  await page.click('#aiInbox');
  await pool('candidate').click();
  await item('new').click();
  await item('title').fill('回收測試');
  await item('body').fill('待保留內容');
  await item('save').click();
  await item('delete').click();
  await pool('trash').click();
  await item('list').getByText('回收測試').click();
  await item('restore').click();
  await pool('candidate').click();
  await item('list').getByText('回收測試').click();
  await item('delete').click();
  await pool('trash').click();
  await item('list').getByText('回收測試').click();
  await item('purge').click();
  await studio.locator('footer').filter({hasText:'已永久刪除'}).waitFor();
  assert.equal(await item('list').getByText('回收測試').count(),0);
};
