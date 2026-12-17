import { suspendDataControls } from '../ui/data-operation.js';
import { readLocalDrafts, assertKey, compareWrite, validKey, restoreTrash } from '../card-recovery.js?v=1.3.7';
import { removeMatchingDraft } from './draft-store.js';
import { workspaceButton } from '../ui/workspace-view.js';
import { els } from '../dom.js';
import { cardFromFile } from '../core/card-model.js';
import { state } from '../state.js';
import { addCard } from '../core/card-store.js';
import { FIREBASE_CARDS_PATH } from '../config.js';
import { replaceMeta, replaceBody, editableBody } from '../markdown-editor.js?v=1.3.7';
export function createRecoveryController({
  session,
  refreshSaveStatus,
  pendingCardSaves,
  normalizeFirebaseCards,
  cardParsers,
  computeGroup,
  rebuildLinkState,
  saveLayout,
  arrangeLocalGraph,
  updateGroups,
  applyFiltersAndRender,
  updateStats,
  getWorkspaceController,
  refreshOpenEditors,
  queuePreviewRefresh,
  renderWorkspace,
  persistWorkspace,
  queueCardSave,
  getFirebaseDatabase,
  extractTitle,
  trashPath,
}) {
  function downloadRecoveryJSON(value, name) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name + '-' + Date.now() + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function getDraftEntries() {
    try {
      return readLocalDrafts(localStorage, session.draftPrefix, session.archiveDraftPrefix);
    } catch (error) {
      throw Error('無法讀取本機草稿：' + error.message);
    }
  }
  function removeDraftEntry(entry) {
    removeMatchingDraft(localStorage, entry.storageKey, entry.serialized);
    refreshSaveStatus();
  }
  function recoveryDialog() {
    return document.getElementById('cardRecoveryDialog');
  }
  function recoveryMessage(text) {
    recoveryDialog().querySelector('[data-recovery-status]').textContent = text;
  }
  function recoveryButton(label, action) {
    return workspaceButton(label, () =>
      Promise.resolve()
        .then(() => {
          if (!session.recoveryBusy) return action();
        })
        .catch((error) => recoveryMessage(error.message || String(error))),
    );
  }
  let listGeneration = 0;
  function recoveryContent() {
    listGeneration++;
    const dialog = recoveryDialog();
    dialog.querySelector('[data-recovery-list]').replaceChildren();
    dialog.querySelector('[data-recovery-detail]').replaceChildren();
    return dialog;
  }
  async function withRecoveryLock(fn) {
    if (session.recoveryBusy || session.syncBusy || session.syncSuspended)
      throw Error('另一項資料操作仍在進行。');
    // Commit the currently focused field before checking pending writes.
    if (document.activeElement?.closest('.card-editor-window')) document.activeElement.blur();
    if (pendingCardSaves.size) throw Error('仍有待儲存卡片，請先完成儲存或重試。');
    session.recoveryBusy = true;
    const dialog = recoveryDialog();
    const resumeControls = suspendDataControls(els.app);
    const close = dialog.querySelector('[data-recovery-close]');
    close.disabled = true;
    try {
      return await fn();
    } finally {
      resumeControls();
      close.disabled = false;
      session.recoveryBusy = false;
    }
  }
  function applyRecoveredCard(key, payload, position = null) {
    if (!session.firebaseLibraryLoaded || session.layoutStorageKey !== session.firebaseLayoutKey) return false;
    const file = normalizeFirebaseCards({ [key]: payload })[0];
    if (!file) return false;
    const next = cardFromFile(file, cardParsers(), { key, payload }),
      id = next.id;
    const existing = state.nodes.find((n) => n.firebaseKey === key);
    if (state.nodeMap.has(id) && state.nodeMap.get(id) !== existing)
      throw Error('雲端已復原，但目前地圖有重複卡片 ID，請重新載入。');
    if (existing && existing.id !== id) throw Error('雲端已復原，卡片 ID 已變更，請重新載入。');
    const node = existing || next;
    if (existing) Object.assign(existing, next);
    else {
      addCard(state, node);
    }
    node.group = computeGroup(node, state.groupMode);
    rebuildLinkState();
    if (!existing) {
      if (Array.isArray(position) && position.length === 2 && position.every(Number.isFinite)) {
        [node.x, node.y] = position;
        saveLayout([node]);
      } else {
        node.x = state.width / 2;
        node.y = state.height / 2;
        arrangeLocalGraph(node, { isNew: true });
        saveLayout([node]);
      }
    }
    updateGroups();
    applyFiltersAndRender();
    updateStats();
    getWorkspaceController().previewCache.delete(id);
    getWorkspaceController().windowManager?.refreshTitle(id);
    refreshOpenEditors();
    if (getWorkspaceController().previewId) queuePreviewRefresh();
    renderWorkspace();
    persistWorkspace();
    return true;
  }
  function recoveryCardSummary(container, heading, value, key) {
    const title = document.createElement('h4');
    title.textContent = heading;
    container.append(title);
    const pre = document.createElement('pre');
    pre.textContent =
      value === null
        ? '（雲端目前沒有這張卡片）'
        : typeof value?.rawContent === 'string'
          ? value.rawContent
          : JSON.stringify(value, null, 2);
    container.append(pre);
    if (value?.updatedAt) {
      const time = document.createElement('small');
      time.textContent = '更新時間：' + value.updatedAt;
      container.append(time);
    }
  }
  function renderDraftList() {
    const dialog = recoveryContent(),
      list = dialog.querySelector('[data-recovery-list]'),
      entries = getDraftEntries();
    dialog.querySelector('[data-recovery-title]').textContent = '本機草稿';
    const actions = document.createElement('div');
    actions.className = 'recovery-actions';
    actions.append(
      recoveryButton('重試待儲存', () => {
        for (const [key, entry] of pendingCardSaves)
          if (!entry.running) {
            entry.attempts = 0;
            queueCardSave(key, 0);
          }
        recoveryMessage('已要求重試待儲存資料。');
        renderDraftList();
      }),
      recoveryButton('匯出全部', () => downloadRecoveryJSON(entries, 'card-drafts')),
    );
    list.append(actions);
    if (!entries.length) {
      const e = document.createElement('p');
      e.textContent = '目前沒有本機草稿。';
      list.append(e);
    }
    for (const entry of entries) {
      const label = entry.payload?.title || entry.payload?.id || entry.key;
      list.append(
        recoveryButton(
          label +
            (entry.archived ? '（舊草稿）' : '') +
            (pendingCardSaves.has(entry.key) ? ' · 待儲存' : '') +
            (!entry.valid ? ' · 格式異常' : ''),
          () => showDraft(entry),
        ),
      );
    }
  }
  async function showDraft(entry) {
    const dialog = recoveryDialog(),
      detail = dialog.querySelector('[data-recovery-detail]');
    detail.replaceChildren();
    recoveryCardSummary(detail, '本機草稿', entry.payload, entry.key);
    const actions = document.createElement('div');
    actions.className = 'recovery-actions';
    actions.append(recoveryButton('匯出此草稿', () => downloadRecoveryJSON(entry, 'card-draft')));
    if (!pendingCardSaves.has(entry.key))
      actions.append(
        recoveryButton('捨棄本機草稿', () => {
          if (confirm('確定捨棄這份本機草稿？不會修改雲端。')) {
            removeDraftEntry(entry);
            renderDraftList();
            recoveryMessage('已捨棄本機草稿。');
          }
        }),
      );
    detail.append(actions);
    if (!entry.valid) return;
    let cloud;
    try {
      cloud = (
        await getFirebaseDatabase()
          .ref(FIREBASE_CARDS_PATH + '/' + assertKey(entry.key))
          .once('value')
      ).val();
    } catch (error) {
      recoveryMessage('無法讀取雲端版本：' + error.message);
      return;
    }
    if (!detail.contains(actions)) return; // The user switched selection while the network was busy.
    recoveryCardSummary(detail, '目前雲端版本', cloud, entry.key);
    const note = document.createElement('p');
    note.textContent =
      '建議先復原為新卡片，不會覆蓋原卡。只有明確確認後才會以草稿取代原卡；若雲端版本在比對後改變，復原將中止。';
    detail.append(note);
    const restoreActions = document.createElement('div');
    restoreActions.className = 'recovery-actions';
    restoreActions.append(
      recoveryButton('復原為新卡片', async () => {
        if (!confirm('建立新的復原卡片？原卡及其雲端內容不會改變。')) return;
        await withRecoveryLock(async () => {
          const db = getFirebaseDatabase(),
            key = db.ref(FIREBASE_CARDS_PATH).push().key;
          assertKey(key);
          const original = entry.payload.rawContent,
            title = extractTitle(original, entry.payload.title || entry.payload.id);
          const newTitle = title + '（草稿復原 ' + key.slice(-6) + '）';
          const raw = replaceMeta(replaceBody(original, newTitle, editableBody(original, title)), 'id', key);
          const payload = {
            ...entry.payload,
            id: key,
            title: newTitle,
            rawContent: raw,
            content: editableBody(raw, newTitle),
            updatedAt: new Date().toISOString(),
          };
          const result = await compareWrite(db.ref(FIREBASE_CARDS_PATH + '/' + key), null, payload);
          // Copy recovery retains the old draft until the user explicitly discards it.
          const applied = applyRecoveredCard(key, result);
          renderDraftList();
          recoveryMessage(
            applied
              ? '已復原為新卡片；原草稿保留。'
              : '已在雲端建立復原卡片，請重新載入 Firebase 卡片庫。原草稿保留。',
          );
        });
      }),
    );
    const cloudId =
      cloud === null ? entry.payload.id : String(cloud.id || cloud.cardId || cloud._id || entry.key);
    if (cloudId === entry.payload.id)
      restoreActions.append(
        recoveryButton('復原至原卡', async () => {
          if (!confirm('將以這份草稿取代剛才顯示的原卡內容。確定復原？')) return;
          await withRecoveryLock(async () => {
            if (localStorage.getItem(entry.storageKey) !== entry.serialized)
              throw Error('本機草稿已改變，請重新選取。');
            const db = getFirebaseDatabase(),
              ref = db.ref(FIREBASE_CARDS_PATH + '/' + entry.key);
            // Retain a backup of the compared cloud version before any replacement.
            if (cloud !== null) {
              const backup = db.ref(trashPath).push();
              await backup.set({
                originalKey: entry.key,
                payload: cloud,
                deletedAt: new Date().toISOString(),
                state: 'before-draft-restore',
              });
            }
            const payload = {
              ...(cloud && typeof cloud === 'object' ? cloud : {}),
              ...entry.payload,
              updatedAt: new Date().toISOString(),
            };
            const result = await compareWrite(ref, cloud, payload);
            removeDraftEntry(entry);
            const applied = applyRecoveredCard(entry.key, result);
            renderDraftList();
            recoveryMessage(applied ? '草稿已復原至原卡。' : '草稿已復原至雲端，請重新載入 Firebase 卡片庫。');
          });
        }),
      );
    detail.append(restoreActions);
  }
  async function renderTrashList() {
    const dialog = recoveryContent(),
      list = dialog.querySelector('[data-recovery-list]');
    dialog.querySelector('[data-recovery-title]').textContent = '雲端垃圾桶';
    const generation = listGeneration;
    list.textContent = '讀取垃圾桶中…';
    const db = getFirebaseDatabase(),
      data = (await db.ref(trashPath).once('value')).val() || {};
    if (generation !== listGeneration) return;
    list.replaceChildren();
    const entries = Object.entries(data)
      .filter(([id, r]) => validKey(id) && r && validKey(r.originalKey) && r.payload != null && !r.restoredAt)
      .sort((a, b) => String(b[1].deletedAt || '').localeCompare(String(a[1].deletedAt || '')));
    list.append(recoveryButton('匯出全部備份', () => downloadRecoveryJSON(data, 'card-trash')));
    if (!entries.length) {
      const e = document.createElement('p');
      e.textContent = '目前沒有待復原的備份。';
      list.append(e);
    }
    for (const [id, record] of entries) {
      const label = record.payload?.title || record.originalKey;
      list.append(
        recoveryButton(
          label +
            ' · ' +
            (record.state === 'deleted'
              ? '已刪除'
              : record.state === 'before-draft-restore'
                ? '草稿復原前備份'
                : '待確認備份'),
          () => showTrash(id, record),
        ),
      );
    }
  }
  function showTrash(id, record) {
    const detail = recoveryDialog().querySelector('[data-recovery-detail]');
    detail.replaceChildren();
    recoveryCardSummary(detail, '備份內容', record.payload, record.originalKey);
    const info = document.createElement('p');
    info.textContent = '備份時間：' + (record.deletedAt || '未知') + '。若原卡已存在，將拒絕復原，不會覆蓋。';
    detail.append(info);
    const actions = document.createElement('div');
    actions.className = 'recovery-actions';
    actions.append(
      recoveryButton('匯出備份', () => downloadRecoveryJSON(record, 'card-trash-item')),
      recoveryButton('復原原卡', async () => {
        if (!confirm('確定將這張卡片復原至原本的鍵值？不會覆蓋既有卡片。')) return;
        await withRecoveryLock(async () => {
          const result = await restoreTrash(getFirebaseDatabase(), FIREBASE_CARDS_PATH, trashPath, id, record);
          const applied = applyRecoveredCard(result.key, result.payload, result.position);
          await renderTrashList();
          recoveryMessage(
            (applied ? '已復原卡片與原有連結。' : '已復原至雲端，請重新載入 Firebase 卡片庫。') +
              (result.marked ? '' : ' 備份標記更新失敗，原備份仍保留。'),
          );
        });
      }),
    );
    detail.append(actions);
  }
  function openRecoveryDialog(mode) {
    const dialog = recoveryDialog();
    if (session.recoveryBusy || session.syncBusy || session.syncSuspended) return;
    if (!dialog.open) {
      dialog.showModal();
    }
    recoveryMessage('');
    if (mode === 'drafts') {
      try {
        renderDraftList();
      } catch (error) {
        recoveryMessage(error.message);
      }
    } else
      renderTrashList().catch((error) =>
        recoveryMessage('讀取垃圾桶失敗：' + error.message + '。請確認 Firebase 安全規則允許該路徑。'),
      );
  }
  function initRecoveryDialog() {
    const dialog = recoveryDialog();
    dialog.querySelector('[data-recovery-close]').addEventListener('click', () => {
      if (!session.recoveryBusy) dialog.close();
    });
    dialog.addEventListener('cancel', (e) => {
      if (session.recoveryBusy || session.syncBusy || session.syncSuspended) e.preventDefault();
    });
  }

  return { downloadRecoveryJSON, withRecoveryLock, openRecoveryDialog, initRecoveryDialog };
}
