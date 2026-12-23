import { FIREBASE_CONFIG } from '../config.js';
import { createAuthController, migrateLegacyDrafts } from '../auth.js';
export function createAuthGate({ session, pendingCardSaves, initMetadataSync, startInbox, loadFirebaseCards }) {
  const OWNER_EMAIL = 'pickachu.tw@gmail.com';
  const legacyKeys = {
    layout: session.firebaseLayoutKey,
    draft: session.draftPrefix,
    archive: session.archiveDraftPrefix,
    sync: session.syncStorageKey,
  };
  function initIntegratedAuth() {
    const gate = document.getElementById('authGate'),
      status = document.getElementById('authStatus'),
      signIn = document.getElementById('googleSignInBtn'),
      bar = document.getElementById('authUserBar');
    const roots = [...document.body.children].filter((el) => el !== gate && el.tagName !== 'SCRIPT');
    let authorizedOnce = false;
    function locked() {
      if (authorizedOnce) {
        location.reload();
      }
      gate.hidden = false;
      document.body.classList.add('auth-locked');
      bar.hidden = true;
      roots.forEach((el) => (el.inert = true));
      signIn.disabled = false;
      status.textContent = '請使用 owner 帳號登入';
    }
    locked();
    try {
      if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
      const auth = firebase.auth();
      session.authController = createAuthController({
        auth,
        ownerEmail: OWNER_EMAIL,
        onLocked: locked,
        beforeSignOut: async () => {
          if (session.syncBusy || session.syncSuspended || session.recoveryBusy || pendingCardSaves.size) {
            alert('請先完成儲存及同步再登出');
            return false;
          }
          return true;
        },
        onAuthorized: async (user, isCurrent) => {
          const uid = user.uid,
            suffix = ':uid:' + uid;
          session.firebaseLayoutKey = legacyKeys.layout + suffix;
          session.layoutStorageKey = session.firebaseLayoutKey;
          session.draftPrefix = legacyKeys.draft + 'uid:' + uid + ':';
          session.archiveDraftPrefix = legacyKeys.archive + 'uid:' + uid + ':';
          session.syncStorageKey = legacyKeys.sync + suffix;
          for (const [oldKey, newKey] of [
            [legacyKeys.layout, session.firebaseLayoutKey],
            [legacyKeys.layout + ':view', session.firebaseLayoutKey + ':view'],
            [legacyKeys.layout + ':bookmarks', session.firebaseLayoutKey + ':bookmarks'],
            ['cardMapWorkspace:v1:' + legacyKeys.layout, 'cardMapWorkspace:v1:' + session.firebaseLayoutKey],
            ['cardMapWorkspace:v2:' + legacyKeys.layout, 'cardMapWorkspace:v2:' + session.firebaseLayoutKey],
            [legacyKeys.sync, session.syncStorageKey],
            [legacyKeys.sync + ':backup', session.syncStorageKey + ':backup'],
          ]) {
            const value = localStorage.getItem(oldKey);
            if (value !== null && localStorage.getItem(newKey) === null) localStorage.setItem(newKey, value);
          }
          const conflicts = [
            ...migrateLegacyDrafts(localStorage, legacyKeys.draft, uid),
            ...migrateLegacyDrafts(localStorage, legacyKeys.archive, uid),
          ];
          if (conflicts.length) alert('有舊版草稿衝突，原始草稿已保留。');
          if (!isCurrent()) return;
          authorizedOnce = true;
          initMetadataSync();
          roots.forEach((el) => (el.inert = false));
          gate.hidden = true;
          document.body.classList.remove('auth-locked');
          bar.hidden = false;
          document.getElementById('authUserEmail').textContent = user.email;
          document.getElementById('authUserUid').textContent = user.uid;
          await loadFirebaseCards();
          if (isCurrent()) startInbox?.();
          if (!isCurrent()) location.reload();
        },
      });
      signIn.onclick = async () => {
        signIn.disabled = true;
        try {
          await session.authController.signIn(new firebase.auth.GoogleAuthProvider());
        } catch (e) {
          status.textContent = e.message;
          signIn.disabled = false;
        }
      };
      document.getElementById('signOutBtn').onclick = async () => {
        try {
          if (await session.authController.signOut()) location.reload();
        } catch (e) {
          status.textContent = e.message;
        }
      };
      document.getElementById('authGateSignOutBtn').hidden = false;
      document.getElementById('authGateSignOutBtn').onclick = async () => {
        if (pendingCardSaves.size || session.syncBusy || session.syncSuspended || session.recoveryBusy) {
          alert('請先完成儲存及同步再登出');
          return;
        }
        await auth.signOut();
        location.reload();
      };
      document.getElementById('copyUidBtn').onclick = () =>
        navigator.clipboard.writeText(session.authController.user.uid);
      session.authController.start();
    } catch (e) {
      status.textContent = e.message;
      signIn.disabled = true;
    }
  }
  return { initIntegratedAuth };
}
