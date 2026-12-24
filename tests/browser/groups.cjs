const assert = require('node:assert/strict');

module.exports = async (page) => {
  await page.goto('http://localhost/compiler.html');
  await page.evaluate(async () => {
    const { mountGroups } = await import('/assets/js/ui/group-picker.js');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;bottom:2px;right:2px;max-width:95vw;z-index:9999;background:#242833';
    document.body.append(host);
    window.paths = [];
    mountGroups(host, {
      read: () => window.paths,
      write: (paths) => (window.paths = paths),
      catalog: () => ({ paths: ['政治學/國際關係/談判', '研究/方法'] }),
    });
  });
  const add = page.locator('.group-add'),
    input = page.locator('.group-search'),
    tags = page.locator('.group-grip');
  await add.tap();
  await input.press('ArrowRight');
  await input.press('ArrowDown');
  await input.press('Enter');
  assert.equal(await tags.textContent(), '政治學 / 國際關係');
  await add.tap();
  await input.fill('國際');
  assert.equal(await page.locator('.group-pick[aria-pressed=true]').count(), 1);
  await input.press('Enter');
  assert.equal(await tags.count(), 1);
  await page.getByRole('button', { name: '新增子群組 政治學/國際關係', exact: true }).tap();
  await input.dispatchEvent('compositionstart');
  await input.fill('政治學/國際關係/外交');
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  assert.equal(await tags.count(), 1);
  await input.dispatchEvent('compositionend');
  const box = await page.locator('.group-menu').boundingBox();
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 360 && box.y + box.height <= 580);
  await page.locator('.group-pick').tap();
  await tags.last().tap();
  assert.deepEqual(await page.evaluate(() => window.paths), ['政治學/國際關係/外交', '政治學/國際關係']);
  await add.tap();
  await input.fill('不合法//路徑');
  await input.press('Enter');
  await input.press('Escape');
  assert.ok(await input.isHidden());
  assert.equal(await tags.count(), 2);
  await page.locator('.group-remove').last().tap();
  assert.equal(await tags.count(), 1);
};
