// Self-contained integration test of the real cloud library and exchange
// controllers, using an in-memory database instead of production Firebase.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');
(async () => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH});
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(),'note-direct-'));
  try {
    const page = await browser.newPage({viewport:{width:1200,height:800}});
    const errors = [];
    page.on('pageerror', e=>errors.push(e.stack));
    const dialogs = [];
    let cancelDialog = false;
    page.on('dialog', d=>{dialogs.push(d.message()); return cancelDialog ? d.dismiss() : d.accept();});
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'localhost') return route.fulfill({body:'',contentType:'application/javascript'});
      if (url.pathname === '/test.html') return route.fulfill({contentType:'text/html',body:
        '<button id="aiInbox">Library <span></span></button><button id="exportNote"></button><button id="restoreNote"></button><dialog id="aiReview"><iframe id="studioFrame" style="width:1100px;height:700px;border:0"></iframe></dialog><script>window.d3={scaleOrdinal:()=>()=>"#123",schemeTableau10:[]}</script><script type="module" src="/test-harness.js"></script>'});
      if (url.pathname === '/test-harness.js') return route.fulfill({contentType:'application/javascript',body:`
        import {bindInbox} from '/assets/js/ui/ai-inbox.js';
        import {bindExchange} from '/assets/js/exchange/controller.js';
        import {state} from '/assets/js/state.js';
        const records = window.records = {cards:{},aiCandidates:{},cards_trash:{}};
        let seq=0;
        const db = {ref(p) {
          const [area,key] = p.split('/');
          const table=records[area];
          return {key, once:async()=>({val:()=>structuredClone(key ? table[key] ?? null : table)}),
            push:()=>db.ref(area+'/'+(++seq)),
            transaction:async fn=>{const next=fn(structuredClone(table[key]??null)); if(next!==undefined) {if(next===null) delete table[key];else table[key]=structuredClone(next);} return {committed: next!==undefined,snapshot:{val:()=>next}};},
            on:()=>{} };
        }};
        const session={authController:{user:{uid:'owner',emailVerified:true}},firebaseLibraryLoaded:true,layoutStorageKey:'owner',firebaseLayoutKey:'owner'};
        window.session = session;
        const opts={session,state,path:'cards',trashPath:'cards_trash',pendingCardSaves:new Map(),getFirebaseDatabase:()=>db,loadFirebaseCards:async()=>{},cardGroupPaths:()=>[],renderMarkdown:s=>s,resolveAttachment:async()=>'',focusNode(){},selectNode(){},downloadRecoveryJSON(){},applyRecoveredCard(){},layoutRadius:()=>10};
        bindInbox(opts)();
        bindExchange({...opts,attachments:{put:async()=>{if(window.failUpload) throw Error('simulated storage failure');window.uploads=(window.uploads||0)+1;}},normalizeFirebaseCards:()=>[]});
        document.getElementById('aiInbox').openPool('import');
      `});
      const file = path.resolve('.'+url.pathname);
      return route.fulfill({path:file});
    });
    fs.writeFileSync(path.join(fixture,'a.md'),'---\nid: a\n---\n# Alpha\n\nbody');
    fs.writeFileSync(path.join(fixture,'b.md'),'---\nid: b\n---\n# Beta\n\n![image](p.png)');
    fs.writeFileSync(path.join(fixture,'p.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOnsAAAAASUVORK5CYII=','base64'));
    fs.writeFileSync(path.join(fixture,'broken.json'),'{"cards": [ bad');
    fs.writeFileSync(path.join(fixture,'All-Data.json'),JSON.stringify({cards:[{id:'a',title:'Alpha',unknownField:'ignored'},null]}));
    await page.goto('http://localhost/test.html');
    // Large gradient PNG exercises an existing compression warning in the same dialog.
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width=2560; c.height=1280;
      const ctx=c.getContext('2d'), g=ctx.createLinearGradient(0,0,c.width,c.height);
      g.addColorStop(0,'#aabbcc'); g.addColorStop(.4,'#112233');g.addColorStop(1,'#ffeecc');
      ctx.fillStyle=g;ctx.fillRect(0,0,c.width,c.height);
      return c.toDataURL('image/png').split(',')[1];
    });
    fs.writeFileSync(path.join(fixture,'p.png'),Buffer.from(png,'base64'));

    const studio = page.frameLocator('#studioFrame');
    await studio.locator('#folderTab').waitFor();
    assert.equal(await studio.locator('#localTab,#save,#resume,#reset,#send,#poolFilter').count(),0);
    cancelDialog = true;
    const canceled = page.waitForEvent('filechooser');
    await studio.locator('#folderTab').click();
    await (await canceled).setFiles(fixture);
    await studio.locator('footer').filter({hasText:'已取消匯入'}).waitFor();
    assert.equal(dialogs.length,1);
    assert.match(dialogs[0],/JSON/);
    assert.match(dialogs[0],/WebP/);
    assert.equal(await page.evaluate(()=>Object.keys(records.aiCandidates).length),0);
    assert.equal(await page.evaluate(()=>window.uploads||0),0);
    cancelDialog = false;
    await page.evaluate(()=>window.failUpload=true);
    const chooser = page.waitForEvent('filechooser');
    await studio.locator('#folderTab').click();
    await (await chooser).setFiles(fixture);
    await studio.locator('footer').filter({hasText:'已匯入雲端 1 張，原已存在 0 張，未匯入 1 張'}).waitFor();
    assert.equal(dialogs.length,2);
    await studio.locator('#importReport summary').click();
    assert.match(await studio.locator('#importReport ul').innerText(),/unknownField/);
    assert.match(await studio.locator('#importReport ul').innerText(),/simulated storage failure/);
    assert.equal(await page.evaluate(()=>Object.keys(records.cards).length),0);
    assert.equal(await page.evaluate(()=>Object.keys(records.aiCandidates).length),1);
    await page.evaluate(()=>window.failUpload=false);
    const retry = page.waitForEvent('filechooser');
    await studio.locator('#folderTab').click();
    await (await retry).setFiles(fixture);
    await studio.locator('footer').filter({hasText:'已匯入雲端 1 張，原已存在 1 張，未匯入 0 張'}).waitFor();
    assert.equal(await page.evaluate(()=>Object.keys(records.aiCandidates).length),2);
    assert.equal(await page.evaluate(()=>window.uploads),1);
    assert.equal(dialogs.length,3);
    assert.ok(dialogs.every(message=>message.includes('JSON')&&message.includes('WebP')));
    await studio.locator('[data-id=list] button').filter({hasText:'Alpha'}).click();
    const preview = studio.locator('[data-id=preview]');
    const rendered = studio.locator('[data-id=rendered]');
    const rich = studio.locator('[data-id=richBody]');
    assert.equal(await rendered.isVisible(),true);
    assert.equal(await rich.textContent(),'body');
    assert.equal(await studio.locator('#body').isHidden(),true);
    assert.equal(await preview.textContent(),'原檔');
    await rich.fill('updated body');
    assert.equal(await studio.locator('#body').inputValue(),'updated body');
    await studio.locator('#tools button').filter({hasText:'復原'}).click();
    assert.equal(await rendered.isVisible(),true);
    assert.equal(await rich.textContent(),'body');
    await studio.locator('#tools button').filter({hasText:'重做'}).click();
    assert.equal(await rich.textContent(),'updated body');
    await preview.click();
    assert.equal(await studio.locator('#body').isVisible(),true);
    assert.equal(await studio.locator('#body').inputValue(),'updated body');
    await preview.click();
    await studio.locator('[data-id=cardTime]').fill('2000-02-29');
    await studio.locator('[data-id=save]').click();
    await studio.locator('footer').filter({hasText:'已儲存'}).waitFor();
    assert.ok(await page.evaluate(()=>Object.values(records.aiCandidates).some(r=>r.title==='Alpha'&&r.content==='updated body'&&JSON.parse(r.importMeta).createdAt==='2000-02-29')));
    await studio.locator('[data-id=stage]').click();
    await studio.locator('footer').filter({hasText:'已移入備選區'}).waitFor();
    await studio.locator('[data-id=list] button').filter({hasText:'Beta'}).click();
    await studio.locator('[data-id=stage]').click();
    await studio.locator('footer').filter({hasText:'已移入備選區'}).waitFor();
    await studio.locator('[data-pool=candidate]').click();
    await studio.locator('[data-id=list] button').filter({hasText:'Alpha'}).waitFor();
    assert.equal(await studio.locator('#folderTab').isHidden(),true);
    const place = studio.locator('[data-id=batchAccept]');
    const checkboxes = studio.locator('[data-id=list] input[type=checkbox]');
    assert.equal(await place.isVisible(),true);
    assert.equal(await place.isDisabled(),true);
    assert.equal(await checkboxes.count(),2);
    await checkboxes.first().check();
    assert.match(await place.innerText(),/1 張/);
    await studio.locator('[data-id=batchToggle]').click();
    assert.equal(await place.isDisabled(),true);
    await studio.locator('[data-id=batchAll]').click();
    assert.match(await place.innerText(),/2 張/);
    cancelDialog = true;
    await place.click();
    assert.equal(await page.evaluate(()=>Object.keys(records.cards).length),0);
    cancelDialog = false;
    await place.click();
    await studio.locator('footer').filter({hasText:'已收錄 2 張，未完成 0 張'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>Object.values(records.cards).map(c=>c.id).sort()),['a','b']);
    assert.equal(await page.evaluate(()=>records.cards.a.noteCreatedAt),'2000-02-29');
    assert.ok(await page.evaluate(()=>Object.values(records.aiCandidates).every(r=>r.status==='accepted')));
    await studio.locator('[data-pool=trash]').click();
    assert.equal(await studio.locator('#localTab').count(),0);
    assert.deepEqual(await page.evaluate(async()=>await indexedDB.databases()),[]);
    for (const width of [390,320]) {
      await studio.locator('html').evaluate((html,w)=>html.ownerDocument.defaultView.frameElement.style.width=w+'px',width);
      assert.ok(await studio.locator('html').evaluate(html=>html.scrollWidth<=html.clientWidth),'horizontal overflow');
    }
    assert.deepEqual(errors,[]);
    console.log('Direct folder import, combined JSON/compression confirmation, cancel/retry, preview, undo/redo, edit, batch map placement, and no IndexedDB: passed');
  } finally {
    fs.rmSync(fixture,{recursive:true,force:true});
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1});
