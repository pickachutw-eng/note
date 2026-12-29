// Each connector signs in as its own non-owner Firebase Auth user.
// All reads/writes, including ETag conditional writes, pass through RTDB Rules.
export function firebaseStore(config, client, request = fetch) {
  let token,
    expires = 0;
  const database = new URL(config.databaseURL);
  if (
    database.protocol !== 'https:' ||
    !/(\.firebasedatabase\.app|\.firebaseio\.com)$/.test(database.hostname) ||
    database.pathname !== '/'
  )
    throw Error('Invalid databaseURL');
  async function call(path, options = {}) {
    if (Date.now() >= expires) {
      const res = await request(
        'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' +
          encodeURIComponent(config.apiKey),
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: client.email, password: client.password, returnSecureToken: true }),
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!res.ok) throw Error('Firebase sign-in failed');
      const auth = await res.json();
      if (!auth.idToken || auth.localId !== client.uid || auth.localId === config.ownerUid)
        throw Error('Unexpected user');
      token = auth.idToken;
      expires = Date.now() + (Number(auth.expiresIn) - 120) * 1000;
    }
    const url = new URL('/' + path + '.json', database);
    url.searchParams.set('auth', token);
    const res = await request(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      if (res.status === 401) expires = 0;
      throw Error('Firebase request rejected');
    }
    return { data: await res.json(), etag: res.headers.get('etag') };
  }
  return {
    read: async (name) => (await call(name)).data,
    getReview: (id) => call('aiReviews/' + id + '/' + client.uid, { headers: { 'X-Firebase-ETag': 'true' } }),
    putReview: async (id, row, etag) => {
      if (!etag) throw Error('Missing ETag');
      await call('aiReviews/' + id + '/' + client.uid, {
        method: 'PUT', headers: { 'If-Match': etag, 'Content-Type': 'application/json' }, body: JSON.stringify(row),
      });
    },
    get: (id) => call('aiCandidates/' + id, { headers: { 'X-Firebase-ETag': 'true' } }),
    put: async (id, row, etag) => {
      if (!etag) throw Error('Missing ETag');
      await call('aiCandidates/' + id, {
        method: 'PUT',
        headers: { 'If-Match': etag, 'Content-Type': 'application/json' },
        body: JSON.stringify(row),
      });
    },
  };
}
