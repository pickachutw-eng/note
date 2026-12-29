// Only runs against the local demo emulator. No production credentials.
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing');
const fs = require('node:fs');
const assert = require('node:assert/strict');
async function test() {
  const rules = JSON.parse(
    fs.readFileSync('rules/ai.fragment.json', 'utf8').replaceAll('REPLACE_WITH_OWNER_UID', 'owner'),
  );
  const env = await initializeTestEnvironment({
    projectId: 'demo-note-ai',
    database: { host: '127.0.0.1', port: 19000, rules: JSON.stringify({ rules }) },
  });
  try {
    const db = (uid) =>
      (uid ? env.authenticatedContext(uid, { email_verified: true }) : env.unauthenticatedContext()).database(
        'http://127.0.0.1:19000?ns=demo-note-ai',
      );
    const owner = db('owner'),
      a = db('a'),
      b = db('b'),
      path = 'aiCandidates/test';
    await env.clearDatabase();
    await owner.ref('aiClients').set({ a: 'ChatGPT', b: 'Gemini' });
    // Mock only the Auth exchange. Real REST ETags, Rules, owner transactions
    // and permission checks use this throwaway database.
    const { firebaseStore } = await import('../../ai-service/firebase.mjs');
    const { toolsFor } = await import('../../ai-service/tools.mjs');
    const { editDraft, promote, targetFor, transitionCandidate, trashCandidate, restoreSharedTrash, purgeSharedTrash } = await import('../../assets/js/data/ai-inbox.js');
    const { createMockUserToken } = require('@firebase/util');
    const client = { uid: 'a', provider: 'ChatGPT' };
    const store = firebaseStore(
      { databaseURL: 'https://demo-note-ai.firebaseio.com', ownerUid: 'owner' },
      client,
      async (url, options) => {
        if (typeof url === 'string')
          return Response.json({
            localId: 'a',
            idToken: createMockUserToken({ sub: 'a' }, 'demo-note-ai'),
            expiresIn: 3600,
          });
        const local = new URL(url.pathname + url.search, 'http://127.0.0.1:19000');
        local.searchParams.set('ns', 'demo-note-ai');
        return fetch(local, options);
      },
    );
    const tools = toolsFor({ ...client, store });
    const id = crypto.randomUUID();
    const input = { id, title: 'test', type: '概念卡', content: 'original' };
    await tools.create_candidate.execute(input);
    const old = await store.get(id);
    await tools.update_candidate.execute({ ...input, revision: 1, content: 'changed' });
    await assert.rejects(store.put(id, { ...old.data, revision: 3 }, old.etag));
    let expected = (await owner.ref('aiCandidates/' + id).once('value')).val();
    const draft = editDraft({ ...expected, content: 'accepted text' }, expected, { uid: 'owner' });
    await assert.rejects(promote({db:owner,path:'cards',candidateId:id,expected,draft,target:targetFor(new Map())}), /移入備選區/);
    await assertFails(owner.ref('aiCandidates/' + id).update({status:'promoting'}));
    await assertFails(a.ref('aiCandidates/' + id).update({pool:'candidate', revision: expected.revision + 1}));
    const staged = transitionCandidate(expected, draft, 'stage');
    await owner.ref('aiCandidates/' + id).set(staged);
    expected = (await owner.ref('aiCandidates/' + id).once('value')).val();
    const key = await promote({
      db: owner,
      path: 'cards',
      candidateId: id,
      expected,
      draft: editDraft(expected, expected, {uid:'owner'}),
      target: targetFor(new Map()),
    });
    assert.equal((await b.ref('cards/' + key + '/content').once('value')).val(), 'accepted text');
    await assertFails(
      a.ref('aiCandidates/' + id).update({ revision: 4, status: 'pending', content: 'overwrite' }),
    );
    await owner.ref('cards/1').set({ title: 'Hello' });
    const orgId='owner-organization';
    const orgRow={title:'未收錄',content:'原文',type:'資料卡',authorUid:'owner',provider:'手動貼入',status:'pending',pool:'candidate',revision:1,createdAt:1,updatedAt:1};
    await owner.ref('aiCandidates/'+orgId).set(orgRow);
    const proposal={id:orgId,baseRevision:1,type:'判斷卡',outgoing:[{id:'1',reason:'原有資料'}],incoming:[{id:'1',reason:'反向'}]};
    await tools.submit_organization.execute(proposal);
    const reviewPath='aiReviews/'+orgId+'/a';
    const review=(await owner.ref(reviewPath).once('value')).val();
    assert.equal(review.type,'判斷卡');
    assert.deepEqual((await owner.ref('aiCandidates/'+orgId).once('value')).val(),orgRow);
    await assertFails(b.ref(reviewPath).set(review));
    await assertFails(a.ref(reviewPath).update({title:'不可改'}));
    await assertFails(a.ref(reviewPath).update({baseRevision:2}));
    await assertFails(a.ref(reviewPath).update({baseCreatedAt:4}));
    await assertFails(a.ref('aiCandidates/'+orgId).update({incomingLinks:['1']}));
    await assertFails(db('other').ref('aiReviews').once('value'));
    await assertFails(db(null).ref('aiReviews').once('value'));
    await owner.ref('aiCandidates/'+orgId).update({revision:2,organizationConfirmed:true});
    await assertFails(a.ref(reviewPath).update({baseRevision:2}));
    await assert.rejects(tools.submit_organization.execute({...proposal,baseRevision:2}));

    const row = {
      title: 'test',
      type: '概念卡',
      content: 'text',
      provider: 'ChatGPT',
      authorUid: 'a',
      status: 'pending',
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      suggestedLinks: ['1'],
      suggestedRelations: [{id:'1',reason:'相關機制'}],
    };
    await a.ref(path).set(row);
    await assertFails(a.ref(path).update({revision:2,relationReview:[{id:'1',mode:'link'}]}));
    await assertFails(a.ref(path).update({revision:2,suggestedRelations:[{id:'1',reason:'x'.repeat(501)}]}));
    await assertFails(a.ref(path).update({revision:2,suggestedRelations:[{id:'1',reason:'x',mode:'body'}]}));
    await a.ref(path).update({ revision: 2, content: 'draft' });
    assert.equal((await b.ref(path).once('value')).val().content, 'draft');
    await b.ref('cards').once('value');
    for (const x of [a, b, db('other'), db(null)]) {
      await assertFails(x.ref('cards/1').set({ title: 'x' }));
      await assertFails(x.ref('aiClients').set({ a: 'other' }));
      await assertFails(x.ref(path).remove());
      await assertFails(x.ref(path).update({ revision: 3, status: 'accepted' }));
      await assertFails(x.ref('cards_trash').once('value'));
    }
    await assertFails(db(null).ref('cards').once('value'));
    await assertFails(db('other').ref('aiCandidates').once('value'));
    await assertFails(a.ref(path).update({ revision: 3, provider: 'Fake' }));
    await assertFails(b.ref(path).update({ revision: 3, authorUid: 'b', provider: 'Gemini' }));
    await assertFails(a.ref(path).update({ revision: 3, extra: 1 }));
    await assertFails(a.ref(path).update({ revision: 3, importMeta: '{}' }));
    await owner.ref(path).update({ reviewed: true, relationReview:[{id:'1',mode:'body',reason:'相關機制',title:'Hello'}] });
    assert.equal((await b.ref(path+'/relationReview/0/mode').once('value')).val(),'body');
    await assertFails(owner.ref(path).update({relationReview:[{id:'1',mode:'body'}]}));
    await owner.ref(path).update({ importMeta: '{"id":"original"}' });
    assert.equal((await b.ref(path + '/importMeta').once('value')).val(), '{"id":"original"}');
    await assertFails(b.ref(path).update({ importMeta: 'overwrite' }));
    await assertFails(a.ref(path).update({ revision: 3, content: 'overwrite' }));
    await assertFails(owner.ref(path).update({status:'accepted'}));
    const archived = transitionCandidate((await owner.ref(path).once('value')).val(), {...row,reviewed:true,importMeta:'{"id":"original"}',revision:3}, 'archive');
    await owner.ref(path).set(archived);
    const moved = await trashCandidate(owner, 'cards_trash', 'test', (await owner.ref(path).once('value')).val());
    const backupRef = owner.ref('cards_trash/'+moved.id);
    let backup = (await backupRef.once('value')).val();
    assert.equal(backup.kind,'candidate');
    assert.equal((await owner.ref(path).once('value')).val(),null);
    await assertFails(a.ref('cards_trash/'+moved.id).once('value'));
    await restoreSharedTrash(owner,'cards','cards_trash',moved.id,backup);
    assert.equal((await owner.ref(path+'/status').once('value')).val(),'archived');
    const again = await trashCandidate(owner, 'cards_trash', 'test', (await owner.ref(path).once('value')).val());
    backup = (await owner.ref('cards_trash/'+again.id).once('value')).val();
    await purgeSharedTrash(owner,'cards_trash',again.id,backup);
    assert.equal((await owner.ref('cards_trash/'+again.id).once('value')).val(),null);
    // A genuine file import is visible to authorized AI, but only the owner
    // may create its import metadata and promote it to the original card ID.
    const { importCandidates, importId, sourceDigest } = await import('../../assets/js/data/candidate-import.js');
    const { card, field } = await import('../../assets/js/exchange/schema.js');
    const imported = card('---\nid: file-original\ncustom: keep\n---\n# Imported\n\nsource text', 'file-original');
    imported.positions = [{ board: 'board', x: 18, y: 26 }];
    const args = {
      db: owner, user: { uid: 'owner' }, workspace: { cards: [imported], assets: new Map() },
      digests: new Map([[imported.id, await sourceDigest(imported)]]), guard() {}, upload() {},
    };
    assert.deepEqual((await importCandidates(args)).added, [imported.id]);
    const importedKey = await importId('owner', imported.id);
    const importedRef = owner.ref('aiCandidates/' + importedKey);
    const importedRow = (await importedRef.once('value')).val();
    assert.equal((await a.ref('aiCandidates/' + importedKey + '/provider').once('value')).val(), '檔案匯入');
    assert.equal((await owner.ref('cards/' + imported.id).once('value')).val(), null);
    await assertFails(a.ref('aiCandidates/' + importedKey).update({ importMeta: '{}', revision: 2 }));
    await assertFails(owner.ref('aiCandidates/' + importedKey).update({ importMeta: 'x'.repeat(100001) }));
    assert.deepEqual((await importCandidates(args)).duplicates, [imported.id]);
    await assert.rejects(promote({db:owner,path:'cards',candidateId:importedKey,expected:importedRow,draft:importedRow,target:targetFor(new Map(),'',new Date(),importedRow)}),/移入備選區/);
    const importedStaged = transitionCandidate(importedRow, editDraft(importedRow, importedRow, {uid:'owner'}), 'stage');
    await importedRef.set(importedStaged);
    const importedReady = (await importedRef.once('value')).val();
    await promote({
      db: owner, path: 'cards', candidateId: importedKey, expected: importedReady,
      draft: editDraft(importedReady, importedReady, { uid: 'owner' }),
      target: targetFor(new Map(), '', new Date(), importedRow),
    });
    const official = (await b.ref('cards/' + imported.id).once('value')).val();
    assert.equal(official.content, 'source text');
    assert.equal(field(official.rawContent, 'custom'), 'keep');
    assert.deepEqual(official.noteLayout, [18, 26]);
    assert.equal((await importedRef.once('value')).val().status, 'accepted');
    await owner.ref('aiClients/a').remove();
    await assertFails(a.ref('cards').once('value'));
    await assertFails(a.ref(path).once('value'));
    console.log('AI rules OK');
  } finally {
    await env.cleanup();
  }
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
