// Use with firebase emulators:exec in a demo project only.
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
async function run() {
  const projectId = 'demo-note-attachments';
  const env = await initializeTestEnvironment({
    projectId,
    database: { host: '127.0.0.1', port: 19000 },
    storage: { host: '127.0.0.1', port: 19199 },
  });
  try {
    const owner = env.authenticatedContext('owner', { email_verified: true });
    const others = [
      env.authenticatedContext('other', { email_verified: true }),
      env.authenticatedContext('owner', { email_verified: false }),
      env.unauthenticatedContext(),
    ];
    const bytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    );
    const hash = createHash('sha256').update(bytes).digest('hex'),
      path = 'attachments/owner/' + hash;
    const info = { contentType: 'image/png', customMetadata: { sha256: hash } };
    const index = { name: 'pixel.png', size: bytes.length, hash, type: info.contentType };
    const object = (c) => c.storage('gs://demo-note-attachments.appspot.com').ref(path);
    const ref = (c) => c.database('http://127.0.0.1:19000?ns=demo-note-attachments-default-rtdb').ref(path);
    for (const ctx of others) {
      await assertFails(ref(ctx).set(index));
      await assertFails(object(ctx).put(bytes, info));
    }
    await assertFails(object(owner).put(bytes, { ...info, contentType: 'text/plain' }));
    await assertFails(ref(owner).set({ ...index, hash: 'different' }));
    const { createAttachments } = await import(
      require('node:url').pathToFileURL(process.env.NOTE_REPO + '/assets/js/data/attachments.js')
    );
    const repo = createAttachments({
      account: () => ({ uid: 'owner', emailVerified: true }),
      db: () => owner.database('http://127.0.0.1:19000?ns=demo-note-attachments-default-rtdb'),
      storage: () => owner.storage('gs://demo-note-attachments.appspot.com'),
    });
    const file = new File([bytes], 'pixel.png', { type: info.contentType });
    assert.equal(await repo.put(file), '../assets/' + hash);
    assert.equal(await repo.put(file), '../assets/' + hash);
    assert.equal((await ref(owner).once('value')).val().hash, hash);
    await assertSucceeds(object(owner).getMetadata());
    for (const ctx of others) {
      await assertFails(ref(ctx).once('value'));
      await assertFails(object(ctx).getMetadata());
    }
    await assertFails(object(owner).put(bytes, info));
    await assertFails(object(owner).delete());
    await assertFails(ref(owner).remove());
    const moduleUrl = (name) =>
      require('node:url').pathToFileURL(process.env.NOTE_REPO + '/assets/js/exchange/' + name + '.js');
    const { plan, commitPlan, rollback } = await import(moduleUrl('plan'));
    const { card } = await import(moduleUrl('schema'));
    const cards = owner.database('http://127.0.0.1:19000?ns=demo-note-attachments-default-rtdb').ref('cards');
    await cards.set({ 0: { id: 'a' }, 2: { id: 'c' } });
    const before = (await cards.once('value')).val();
    assert.ok(Array.isArray(before));
    const change = plan(before, [card('# Test\n\n![image](../assets/' + hash + ')', 'new')]);
    let saved;
    await commitPlan(
      cards,
      change,
      async (data) => {
        saved = data;
      },
      () => repo.put(file),
    );
    assert.equal((await cards.child('new/id').once('value')).val(), 'new');
    await rollback(cards, saved);
    assert.deepEqual((await cards.once('value')).val(), before);
    console.log('Import and rollback verified on localhost');
    console.log('Attachment rules verified on localhost');
  } finally {
    await env.cleanup();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
