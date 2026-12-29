import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createApp } from './server.mjs';
import { firebaseStore } from './firebase.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const clients = ['ChatGPT', 'Gemini', 'Muse'].map((provider, i) => ({
  provider,
  uid: String(i),
  email: provider + '@example.invalid',
  password: 'mock',
  tokenHash: createHash('sha256').update(provider).digest('hex'),
  readOnly: i === 2,
}));
const config = { clients, ownerUid: 'owner', databaseURL: 'https://demo.firebaseio.com', apiKey: 'mock' };
test('REST and stateless MCP use the same authenticated, bounded actions', async (t) => {
  const events = [],
    drafts = new Map(), reviews = new Map();
  const store = {
    read: async (name) =>
      name === 'cards'
        ? {
            a: { rawContent: '---\nid: a\ntype: 概念卡\ngroups: ["理論"]\n---\n# Alpha\n\n[[Beta]]' },
            b: { id: 'b', title: 'Beta', content: '內文' },
          }
        : name === 'groupDirectory' ? {0:'理論/空群組',2:'空根群組'} : name === 'aiReviews' ? Object.fromEntries([...reviews].map(([id,r])=>[id,{a:r}])) : name.startsWith('aiReviews/') ? (reviews.has(name.split('/')[1])?{a:reviews.get(name.split('/')[1])}:null) : Object.fromEntries(drafts),
    get: async (id) => ({ data: drafts.get(id), etag: 'mock' }),
    put: async (id, row) => drafts.set(id, row),
    getReview: async id=>({data:reviews.get(id),etag:'mock'}),
    putReview: async (id,row)=>reviews.set(id,row),
  };
  const server = createApp(
    config,
    () => store,
    (e) => events.push(e),
  ).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  t.after(() => server.close());
  const call = (name, args = {}, who = 'ChatGPT', extra = {}) =>
    fetch(url + '/v1/' + name, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + who, 'content-type': 'application/json', ...extra },
      body: JSON.stringify(args),
    });
  assert.equal((await call('search_cards', {}, 'unknown')).status, 401);
  assert.equal((await call('search_cards', {}, 'ChatGPT', { origin: 'https://other.invalid' })).status, 403);
  assert.equal((await call('edit_card')).status, 404);
  assert.equal(
    (await call('get_related_cards', { id: 'b' }).then((r) => r.json())).incoming.items[0].id,
    'a',
  );
  assert.deepEqual(await call('get_groups').then((r) => r.json()), ['理論','理論/空群組','空根群組'].sort());
  const id = randomUUID(),
    draft = { id, title: '測試', content: '草稿', type: '問題卡', domain:'舊', suggestedGroups:['研究／方法', '研究 / 方法'], suggestedRelations:[{id:'b',reason:'方法上的比較'}] };
  assert.equal((await call('create_candidate', draft, 'Muse')).status, 404);
  assert.equal((await call('create_candidate', { ...draft, authorUid: 'owner' })).status, 409);
  assert.equal((await call('get_candidate', { id: '../cards' })).status, 409);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url + '/mcp'), {
      requestInit: { headers: { Authorization: 'Bearer ChatGPT' } },
    }),
  );
  const { tools } = await client.listTools();
  assert.equal(tools.length, 9);
  assert.ok(!tools.some(t => t.name === 'get_domains'));
  assert.ok(tools.find(t=>t.name==='create_candidate').inputSchema.properties.suggestedRelations);
  assert.ok(tools.find(t=>t.name==='update_candidate').inputSchema.properties.suggestedRelations);
  assert.equal(tools.filter((x) => x.annotations.readOnlyHint).length, 6);
  const result = await client.callTool({ name: 'create_candidate', arguments: draft });
  assert.equal(JSON.parse(result.content[0].text).id, id);
  assert.deepEqual(drafts.get(id).suggestedGroups, ['研究/方法']);
  assert.deepEqual(drafts.get(id).suggestedLinks,['b']);
  assert.deepEqual(drafts.get(id).suggestedRelations,draft.suggestedRelations);
  assert.equal((await call('create_candidate',{...draft,id:randomUUID(),relationReview:[{id:'b',mode:'body'}]})).status,409);
  assert.equal((await call('create_candidate',{...draft,id:randomUUID(),suggestedRelations:[{id:'b',reason:''}]})).status,409);
  assert.equal((await call('create_candidate', draft)).status, 409);
  const fetched=await call('get_candidate',{id},'Gemini').then(r=>r.json());
  assert.equal(fetched.content,'草稿');
  assert.deepEqual(fetched.suggestedRelations,draft.suggestedRelations);
  const update = { ...draft, revision: 1, content: '第二稿' };
  assert.equal((await call('update_candidate', update, 'Gemini')).status, 409);
  assert.equal((await call('update_candidate', update)).status, 200);
  assert.equal((await call('update_candidate', update)).status, 409);
  drafts.get(id).pool = 'candidate';
  assert.equal((await call('update_candidate', { ...update, revision: 2 })).status, 409);
  delete drafts.get(id).pool;
  drafts.get(id).reviewed = true;
  assert.equal((await call('update_candidate', { ...update, revision: 2 })).status, 409);
  const imported='import-test';
  drafts.set(imported,{title:'Owner card',content:'unchanged',type:'概念卡',authorUid:'owner',provider:'檔案匯入',status:'pending',pool:'candidate',revision:4,createdAt:1,updatedAt:1});
  const before=structuredClone(drafts.get(imported));
  const proposal={id:imported,baseRevision:4,type:'判斷卡',groups:['理論/空群組'],outgoing:[{id:'a',reason:'reference'}],incoming:[{id:'b',reason:'backlink'}]};
  assert.equal((await call('submit_organization',proposal,'Muse')).status,404);
  assert.equal((await call('submit_organization',{...proposal,content:'tamper'})).status,409);
  assert.equal((await call('submit_organization',{...proposal,baseRevision:3})).status,409);
  assert.equal((await call('submit_organization',{...proposal,groups:['unknown']})).status,409);
  assert.equal((await call('submit_organization',{...proposal,incoming:[{id:'missing',reason:'reference'}]})).status,409);
  assert.equal((await call('submit_organization',proposal)).status,200);
  assert.equal(reviews.get(imported).baseRevision,4);
  assert.deepEqual(reviews.get(imported).incoming,proposal.incoming);
  assert.deepEqual(drafts.get(imported),before);
  assert.equal((await call('get_candidate',{id:imported}).then(r=>r.json())).organizationState,'proposed');
  assert.equal((await call('search_candidates',{organizationState:'proposed'}).then(r=>r.json())).items[0].id,imported);
  assert.equal((await call('update_candidate',{...draft,id:imported,revision:4})).status,409);
  drafts.get(imported).organizationConfirmed=true;
  assert.equal((await call('submit_organization',proposal)).status,409);
  assert.ok(!JSON.stringify(events).includes('第二稿'));
  await client.close();
});
test('firebase limits connector identity and requires If-Match', async () => {
  let calls = 0;
  const store = firebaseStore(config, clients[0], async (url, options) => {
    calls++;
    if (calls === 1) return Response.json({ idToken: 'token', expiresIn: 3600, localId: '0' });
    assert.equal(url.pathname, '/aiCandidates/abc.json');
    if (calls === 2) {
      assert.equal(options.headers['X-Firebase-ETag'], 'true');
      return Response.json(null, { headers: { etag: '"null_etag"' } });
    }
    assert.equal(options.headers['If-Match'], '"null_etag"');
    return new Response(null, { status: 412 });
  });
  const { etag } = await store.get('abc');
  await assert.rejects(store.put('abc', {}, etag));
  assert.equal(calls, 3);
  await assert.rejects(
    firebaseStore(config, clients[1], async () => Response.json({ idToken: 'token', localId: 'owner' })).read(
      'cards',
    ),
  );
});

test('OAuth discovery is public, unknown tokens and owner identities are refused', async (t) => {
  assert.throws(() => createApp({ ...config, ownerUid: '0' }));
  const oauth = {
    resource: 'https://note.example/mcp',
    issuer: 'https://login.example',
    jwks: 'https://login.example/jwks',
  };
  const server = createApp({ ...config, oauth }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const doc = await fetch(url + '/.well-known/oauth-protected-resource/mcp').then((r) => r.json());
  assert.equal(doc.resource, oauth.resource);
  const res = await fetch(url + '/mcp', { method: 'POST', headers: { Authorization: 'Bearer bad' } });
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate'), /oauth-protected-resource/);
});
