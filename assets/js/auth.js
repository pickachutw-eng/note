// Authentication lifecycle; database authorization must also be enforced by Firebase rules.
export function createAuthController({auth, ownerEmail, onAuthorized, onLocked, beforeSignOut = async () => true}) {
  let generation = 0;
  let current = null;
  const isOwner = user => Boolean(user?.uid && user.emailVerified && String(user.email || '').toLowerCase() === ownerEmail.toLowerCase());
  const lock = () => { current = null; onLocked(); };
  return {
    get user() { return current; },
    start() {
      lock();
      return auth.onAuthStateChanged(async user => {
        const token = ++generation;
        lock();
        if (!isOwner(user)) return;
        current = user;
        try {
          await onAuthorized(user, () => token === generation && current?.uid === user.uid);
        } catch (error) {
          if (token === generation) lock();
          console.error('Authorization initialization failed', error);
        }
      }, () => { ++generation; lock(); });
    },
    async signIn(provider) {
      try { return await auth.signInWithPopup(provider); }
      catch (error) {
        if (['auth/popup-blocked','auth/operation-not-supported-in-this-environment'].includes(error?.code)) {
          return auth.signInWithRedirect(provider);
        }
        throw error;
      }
    },
    async signOut() {
      if (!(await beforeSignOut())) return false;
      ++generation;
      lock();
      await auth.signOut();
      return true;
    }
  };
}

// Copy only unscoped legacy drafts; never delete a source before verifying its copy.
// Existing conflicting drafts are left untouched for explicit recovery.
export function migrateLegacyDrafts(storage, legacyPrefix, uid) {
  if (!uid) throw new Error('Authenticated UID required');
  const targetPrefix = legacyPrefix + 'uid:' + uid + ':';
  const conflicts = [];
  for (const key of Object.keys(storage)) {
    if (!key.startsWith(legacyPrefix)) continue;
    const suffix = key.slice(legacyPrefix.length);
    if (!suffix || suffix.startsWith('uid:') || suffix.startsWith('signed-out:')) continue;
    const value = storage.getItem(key);
    if (value === null) continue;
    const target = targetPrefix + suffix;
    const existing = storage.getItem(target);
    if (existing !== null && existing !== value) { conflicts.push(key); continue; }
    if (existing === null) storage.setItem(target, value);
    if (storage.getItem(target) === value) storage.removeItem(key);
  }
  return conflicts;
}
