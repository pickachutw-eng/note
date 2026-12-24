const assert = require('node:assert/strict');

module.exports = async function colors(page) {
  await page.goto('http://localhost/index.html');
  await page.locator('#cardListResults tbody tr').first().waitFor();
  const root = '思想與知識', branch = root + '/知識論', leaf = branch + '/證成';
  await page.evaluate(({root, branch, leaf}) => {
    const cards = {};
    function add(id, title, type, paths, x, y, refs = '') {
      const rawContent = ['---','id: ' + id,'type: ' + type, 'domain: 舊領域',
        ...(paths ? ['groups: ' + JSON.stringify(paths)] : []),'---','# ' + title,'',refs].join('\n');
      cards[id] = {id, rawContent, domain:'舊領域', noteLayout: [x,y]};
    }
    add('one','信念','概念卡',[root],120,98,'[[two]]');
    add('two','何謂知識','問題卡',[branch,'第二歸屬'],320,98,'[[three]] [[four]]');
    add('three','證據','資料卡',[leaf],530,98);
    add('four','推論','判斷卡',[root+'/清代經學'],125,275);
    add('five','新卡','概念卡',null,320,275);
    add('six','模型','概念卡',['科學與技術/人工智慧'],530,275);
    window.library.cards = cards;
    document.getElementById('loadDemoBtn').click();
  }, { root, branch, leaf });
  const closeList = async () => {
    await page.locator('#cardListResults [data-card-id=six]').waitFor();
    await page.locator('#closeCardListModalBtn').click();
  };
  await closeList();
  const nodes = () => page.evaluate(() => Object.fromEntries(
    [...document.querySelectorAll('g.node path')].map((el) => [el.__data__.id,
      {color:d3.color(getComputedStyle(el).fill).formatHex(), xy:[el.__data__.x,el.__data__.y]}])));
  const original = await nodes();
  assert.equal(original.one.color, '#7e9fc1');
  assert.equal(original.two.color, '#6689af');
  assert.equal(original.three.color, original.two.color);
  assert.equal(original.four.color, '#94b2d0');
  assert.equal(original.five.color, '#939393');
  assert.equal(original.six.color, '#719d80');
  assert.equal(await page.evaluate(() => window.writes.length), 0);
  const frames = () => page.locator('g.spatial-group text').allTextContents();
  const hover = async (title, ...expected) => {
    await page.locator('g.node').filter({hasText:title}).locator('.node-shape').hover();
    await page.waitForFunction(t => document.querySelector('.map-preview-title')?.textContent === t, title);
    assert.deepEqual(await frames(), expected);
  };
  assert.deepEqual(await frames(), []);
  await hover('信念', root);
  await hover('何謂知識', branch);
  await hover('新卡');
  await hover('證據', leaf);
  const bar = page.locator('#mapPreviewBar');
  await bar.getByTitle('上一張預覽').click();
  assert.deepEqual(await frames(), []);
  await bar.getByTitle('下一張預覽').click();
  assert.deepEqual(await frames(), [leaf]);
  await bar.getByTitle('收合').click();
  assert.deepEqual(await frames(), []);
  await page.locator('#mapPreviewToggle').click();
  assert.deepEqual(await frames(), [leaf]);
  assert.deepEqual(await nodes(), original);
  const dialog = page.locator('dialog.spatial-group-dialog');
  async function change(scope, color) {
    const label = page.locator('.spatial-group text').filter({hasText:'證成'});
    await label.dblclick();
    await dialog.locator('select').selectOption(scope);
    if (color) await dialog.locator('[type=color]').fill(color);
    else await dialog.getByText('恢復自動').click();
    await dialog.getByText('儲存').click();
    await page.waitForFunction(() => !Object.keys(localStorage).some(key => key.startsWith('cardMapDraft:v1:')));
  }
  const groupRect = page.locator('g.spatial-group').filter({hasText:'證成'}).locator('rect');
  assert.equal(await groupRect.getAttribute('fill'), original.three.color + '18');
  await change(branch, '#b172cc');
  const custom = await nodes();
  assert.equal(custom.two.color, '#b172cc');
  assert.equal(custom.three.color, '#b172cc');
  assert.equal(custom.four.color, original.four.color);
  assert.equal(await groupRect.getAttribute('stroke'), '#b172cc88');
  await change(root, '#199972');
  assert.equal((await nodes()).one.color, '#199972');
  assert.equal((await nodes()).two.color, '#b172cc');
  const recolored = await nodes();
  for (const [id, row] of Object.entries(recolored)) assert.deepEqual(row.xy, original[id].xy);
  await page.evaluate(() => {
    window.library.cards = Object.fromEntries(Object.entries(window.library.cards).reverse());
    document.getElementById('loadDemoBtn').click();
  });
  await closeList();
  assert.deepEqual(await nodes(), recolored);
  assert.deepEqual(await frames(), [leaf]);
  await change(branch);
  assert.notEqual((await nodes()).two.color, '#b172cc');
  await change(root);
  assert.deepEqual(await nodes(), original);

  const area = await page.locator('#graphSvg').boundingBox();
  const mode = page.locator('.graph-mode-toggle');
  const toggle = await mode.boundingBox();
  assert.ok(toggle.x < area.x + 20 && toggle.y < area.y + 20);
  const blankY = toggle.y + toggle.height + 12;
  await page.mouse.move(area.x + 35, blankY);
  await page.mouse.down({button:'right'});
  await page.mouse.move(area.x + 55, blankY + 10);
  const mini = await page.evaluate(() => Object.fromEntries(
    [...document.querySelectorAll('.minimap-node')].map((e) => [e.__data__.id,e.getAttribute('fill')])));
  await page.mouse.up({button:'right'});
  for (const [id, row] of Object.entries(original)) assert.equal(mini[id], row.color);

  await page.locator('g.node .type-question.node-shape').click();
  await mode.locator('label').click();
  await page.waitForFunction(async () => (await import('/assets/js/state.js')).state.currentMode === 'local');
  assert.ok((await frames()).length > 1);
  assert.equal((await nodes()).two.color, original.two.color);
  await mode.locator('label').click();
  assert.deepEqual(await frames(), [branch]);
  const add = page.locator(".group-add");
  await add.click();
  const search = page.locator(".group-search");
  await search.fill("科學與技術／人工智慧");
  await search.press("Enter");
  const beforeOrder = (await nodes()).two.xy;
  await page.locator(".group-grip").last().dragTo(page.locator(".group-grip").first());
  assert.deepEqual((await nodes()).two.xy, beforeOrder);
  await page.waitForFunction(() => window.library.cards.two.groups?.[0] === '科學與技術/人工智慧');
  assert.equal(await page.locator('.group-tag').first().evaluate(e => e.style.getPropertyValue('--group-color')),original.six.color);
  assert.deepEqual(await frames(), ['科學與技術/人工智慧']);
  assert.deepEqual(await page.locator('g.spatial-group').evaluate(g => g.__data__.members.map(n => n.id).sort()), ['six','two']);
  assert.equal((await nodes()).two.color, original.six.color);
  while(await page.locator('.group-remove').count()) await page.locator('.group-remove').first().click();
  assert.deepEqual(await frames(), []);
  assert.equal((await nodes()).two.color, original.five.color);
  await page.waitForFunction(() => window.library.cards.two.rawContent.includes('groups: []'));
  assert.equal(await page.evaluate(() => window.library.cards.two.domain), '舊領域');

  await page.locator('#cardWindowDock .card-window-dock-item').first().click();
  await page.mouse.click(area.x + 35, blankY, {button:'right'});
  await page.locator('#newCardFromMapBtn').click();
  const editor = page.locator('.card-editor-window').filter({has:page.locator('.group-add')}).last();
  await editor.locator('.group-add').click();
  await editor.locator('.group-search').fill('新組 / 新卡');
  await editor.locator('.group-search').press('Enter');
  await page.waitForFunction(() => Object.values(window.library.cards).some(c => c.groups?.[0] === '新組/新卡'));
  const created = await page.evaluate(() => Object.values(window.library.cards).find(c => c.groups?.[0] === '新組/新卡'));
  assert.doesNotMatch(created.rawContent, /^domain:/m);
  assert.equal(created.domain, undefined);
  const saved = (await nodes())[created.id];
  await page.evaluate(() => document.getElementById('loadDemoBtn').click());
  await page.locator('.group-tag[data-path="新組/新卡"]').waitFor();
  assert.deepEqual((await nodes())[created.id], saved);
  assert.equal(await page.locator('.group-tag[data-path="新組/新卡"]').count(),1);

  // A second same-origin window completes a save. Read the actual DB record,
  // ignoring any other contents in the storage notification.
  await page.evaluate(async id => {
    const {FIREBASE_CONFIG,FIREBASE_CARDS_PATH} = await import('/assets/js/config.js');
    const remote = window.library.cards[id];
    remote.groups = ['另一視窗'];
    remote.rawContent = remote.rawContent.replace(/^groups:.*$/m,'groups: ["另一視窗"]');
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const other = frame.contentWindow.localStorage;
    const key = 'cardMapDraft:v1:'+FIREBASE_CONFIG.databaseURL+'/'+FIREBASE_CARDS_PATH+':uid:test:'+id;
    other.setItem(key, JSON.stringify({id,groups:['通知內容']}));
    other.removeItem(key);
  },created.id);
  await page.locator('.group-tag[data-path="另一視窗"]').waitFor();
  assert.deepEqual((await nodes())[created.id].xy,saved.xy);
};
