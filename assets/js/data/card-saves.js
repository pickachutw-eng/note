import { createPersistence } from './persistence.js';
import { FIREBASE_CARDS_PATH } from '../config.js';
import { state } from '../state.js';
import { sameRecord, compareWrite } from '../card-recovery.js?v=1.3.7';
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
      domain: parseMetaValue(raw, 'domain') || node.folder || '',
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
  let saveStatusButton,
    draftBackupWarning = false;
  function draftKeys() {
    try {
      return listDraftKeys(localStorage, session.draftPrefix, session.archiveDraftPrefix);
    } catch (_) {
      return [];
    }
  }
  function refreshSaveStatus() {
    if (!saveStatusButton) return;
    const entries = [...pendingCardSaves.values()];
    const failed = entries.filter((entry) => entry.failed).length;
    const drafts = draftKeys().length;
    saveStatusButton.textContent = failed
      ? '儲存失敗（' + failed + '）· 重試'
      : entries.length
        ? '儲存中（' + entries.length + '）'
        : drafts
          ? '有本機草稿（' + drafts + '）'
          : '無待儲存修改';
    if (draftBackupWarning) saveStatusButton.textContent += ' · 本機備份失敗';
    saveStatusButton.title = '開啟本機草稿管理及儲存重試';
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
      draftBackupWarning = true;
      console.warn('本機草稿備份失敗', error);
    }
    if (!entry.running) queueCardSave(key, delay);
    refreshSaveStatus();
  }
  function initSaveStatus() {
    saveStatusButton = document.createElement('button');
    saveStatusButton.type = 'button';
    saveStatusButton.setAttribute('aria-live', 'polite');
    saveStatusButton.style.cssText =
      'position:fixed;bottom:12px;right:12px;z-index:1000;padding:6px 10px;font-size:12px;';
    document.body.appendChild(saveStatusButton);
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
