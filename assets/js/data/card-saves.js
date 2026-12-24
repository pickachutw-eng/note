import { createPersistence } from './persistence.js';
import { FIREBASE_CARDS_PATH } from '../config.js';
import { state } from '../state.js';
import { sameRecord, compareWrite } from '../card-recovery.js?v=2.1.1';
import { draftKeys as listDraftKeys, writeDraft } from './draft-store.js';
import { escapeFirebaseKey } from './firebase.js';
export function createCardSaves({
  extractTitle,
  refreshExactCardIndex,
  getTypeLabelByKey,
  parseMetaValue,
  cardGroupPaths,
  stripLeadingTitleHeading,
  getBodyAfterMeta,
  getFirebaseDatabase,
  session,
  recordWorkspaceEdit,
  applySavedCard,
  openRecoveryDialog,
}) {
  function buildFirebasePayload(node) {
    const raw = node.rawContent || '';
    const h1Title = extractTitle(raw, node.id);
    if (node.title !== h1Title) {
      node.title = h1Title;
      refreshExactCardIndex();
    }
    return {
      id: node.id,
      title: h1Title,
      type: getTypeLabelByKey(node.type),
      typeKey: node.type || 'concept',
      groups: cardGroupPaths(node),
      noteCreatedAt: parseMetaValue(raw, 'noteCreatedAt') || parseMetaValue(raw, 'createdAt') || '',
      createdAt: parseMetaValue(raw, 'noteCreatedAt') || parseMetaValue(raw, 'createdAt') || '',
      ...(parseMetaValue(raw, 'status') || node.firebaseOriginal?.status
        ? { status: parseMetaValue(raw, 'status') || node.firebaseOriginal.status }
        : {}),
      rawContent: raw,
      content: stripLeadingTitleHeading(getBodyAfterMeta(raw), h1Title || ''),
      updatedAt: new Date().toISOString(),
    };
  }

  const { pendingCardSaves, queueCardSave } = createPersistence({
    getRef: (key) => getFirebaseDatabase().ref(FIREBASE_CARDS_PATH + '/' + key),
    findNode: (key) => state.nodes.find((n) => n.firebaseKey === key),
    storage: { getItem: (key) => localStorage.getItem(key), removeItem: (key) => localStorage.removeItem(key) },
    getDraftPrefix: () => session.draftPrefix,
    sameRecord,
    compareWrite,
    refreshSaveStatus,
    notify: (message) => alert(message),
  });
  let saveStatusButton;
  function refreshSaveStatus() {
    if (!saveStatusButton || !session.authController?.user) return;
    const entries = [...pendingCardSaves.values()];
    const failed = entries.filter((entry) => entry.failed).length;
    const warnings = [];
    if (failed) warnings.push('儲存失敗（' + failed + '）· 重試');
    try {
      const { draftPrefix, archiveDraftPrefix } = session;
      // A matching copy is the safety backup of an edit still in the save queue.
      const drafts = listDraftKeys(localStorage, draftPrefix, archiveDraftPrefix).filter((key) => {
        if (key.startsWith(archiveDraftPrefix)) return true;
        const pending = pendingCardSaves.get(key.slice(draftPrefix.length));
        return !pending || pending.serialized !== localStorage.getItem(key);
      });
      if (drafts.length) warnings.push('本機草稿待確認（' + drafts.length + '）');
    } catch (_) {
      warnings.push('無法讀取本機草稿');
    }
    if (entries.some((entry) => entry.backupFailed)) warnings.push('本機備份失敗');
    saveStatusButton.hidden = !warnings.length;
    saveStatusButton.textContent = warnings.join(' · ');
  }
  function scheduleFirebaseCardSave(node, delay = 420) {
    if (!node || node.localPreview || !session.authController?.user ||
        !session.firebaseLibraryLoaded || session.layoutStorageKey !== session.firebaseLayoutKey ||
        state.nodeMap.get(node.id) !== node) return;
    const key = escapeFirebaseKey(node.firebaseKey || node.id);
    node.firebaseKey = key;
    recordWorkspaceEdit(node.id);
    const payload = buildFirebasePayload(node);
    const serialized = JSON.stringify(payload);
    const previous = pendingCardSaves.get(key);
    const entry = { payload, serialized, running: !!previous?.running, failed: false, attempts: 0 };
    pendingCardSaves.set(key, entry);
    try {
      writeDraft(localStorage, session.draftPrefix, session.archiveDraftPrefix, key, serialized, previous);
    } catch (error) {
      entry.backupFailed = true;
      console.warn('本機草稿備份失敗', error);
    }
    if (!entry.running) queueCardSave(key, delay);
    refreshSaveStatus();
  }
  // A successful save removes the account-scoped draft. Treat other tabs'
  // storage events only as hints and always verify the card through Firebase.
  async function refreshRemoteGroups(event) {
    const prefix = session.draftPrefix;
    if (event.storageArea !== localStorage || !event.key?.startsWith(prefix) ||
        event.newValue !== null || !event.oldValue) return;
    const key = event.key.slice(prefix.length);
    const ready = () => session.authController?.user && session.firebaseLibraryLoaded &&
      session.layoutStorageKey === session.firebaseLayoutKey && session.draftPrefix === prefix &&
      !session.syncBusy && !session.recoveryBusy && !session.syncSuspended &&
      !pendingCardSaves.has(key) && !localStorage.getItem(event.key);
    try {
      if (!ready()) return;
      const hint = JSON.parse(event.oldValue);
      const node = state.nodeMap.get(hint.id);
      if (!node || node.firebaseKey !== key || node.localPreview ||
          !Array.isArray(hint.groups) || sameRecord(hint.groups, cardGroupPaths(node))) return;
      const previous = node.firebaseOriginal;
      const saved = (await getFirebaseDatabase().ref(FIREBASE_CARDS_PATH + '/' + key).once('value')).val();
      if (ready() && state.nodeMap.get(node.id) === node && node.firebaseOriginal === previous &&
          saved?.id === node.id && !sameRecord(previous, saved)) applySavedCard(key, saved);
    } catch (error) {
      console.warn('無法同步其他視窗的群組修改', error);
    }
  }
  function initSaveStatus() {
    window.addEventListener('storage', refreshRemoteGroups);
    saveStatusButton = document.getElementById('cardSaveStatus');
    saveStatusButton.addEventListener('click', () => openRecoveryDialog('drafts'));
    document.getElementById('openDraftsBtn')?.addEventListener('click', () => openRecoveryDialog('drafts'));
    document.getElementById('openTrashBtn')?.addEventListener('click', () => openRecoveryDialog('trash'));
    window.addEventListener('online', () => {
      for (const [key, entry] of pendingCardSaves) {
        if (!entry.running) {
          entry.attempts = 0;
          queueCardSave(key, 0);
        }
      }
    });
    window.addEventListener('beforeunload', (event) => {
      if (!pendingCardSaves.size && !session.recoveryBusy) return;
      event.preventDefault();
      event.returnValue = '';
    });
    refreshSaveStatus();
  }

  return { pendingCardSaves, queueCardSave, refreshSaveStatus, scheduleFirebaseCardSave, initSaveStatus };
}
