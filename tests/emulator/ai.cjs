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
    const { editDraft, promote, targetFor } = await import('../../assets/js/data/ai-inbox.js');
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
    const expected = (await owner.ref('aiCandidates/' + id).once('value')).val();
    const draft = editDraft({ ...expected, content: 'accepted text' }, expected, { uid: 'owner' });
    const key = await promote({
      db: owner,
      path: 'cards',
      candidateId: id,
      expected,
      draft,
      target: targetFor(new Map()),
    });
    assert.equal((await b.ref('cards/' + key + '/content').once('value')).val(), 'accepted text');
    await assertFails(
      a.ref('aiCandidates/' + id).update({ revision: 4, status: 'pending', content: 'overwrite' }),
    );
    await owner.ref('cards/1').set({ title: 'Hello' });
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
    };
    await a.ref(path).set(row);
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
    await owner.ref(path).update({ reviewed: true });
    await assertFails(a.ref(path).update({ revision: 3, content: 'overwrite' }));
    await owner.ref(path).update({ status: 'accepted', promotion: { id: '1' } });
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
