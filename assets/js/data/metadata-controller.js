import { suspendDataControls } from '../ui/data-operation.js';
import { FIREBASE_CARDS_PATH } from '../config.js';
import { state } from '../state.js';
import {
  captureView,
  validView,
  viewTransform,
  validPosition,
  mergeWorkspace,
  sharedWorkspace,
  createMetadataSync,
} from '../workspace-sync.js?v=1.4.4.1';
import { els } from '../dom.js';
import { validKey } from '../card-recovery.js?v=1.3.7';
import { workspaceButton } from '../ui/workspace-view.js';
import { hasPosition } from '../graph/graph-model.js';
export function createMetadataController({
  session,
  applyFiltersAndRender,
  closeSidebar,
  readLayout,
  workspaceKey,
  getWorkspaceController,
  saveLayout,
  restoreWorkspace,
  pendingCardSaves,
  getFirebaseDatabase,
  downloadRecoveryJSON,
}) {
  const syncPath = String(FIREBASE_CARDS_PATH).replace(/\/+$/, '') + '_sync/v1';
  const localViewKey = () => session.layoutStorageKey + ':view';
  const bookmarkKey = () => session.layoutStorageKey + ':bookmarks';
  function canSync() {
    return (
      session.firebaseLibraryLoaded &&
      session.layoutStorageKey === session.firebaseLayoutKey &&
      !session.syncApplying &&
      !session.syncSuspended &&
      session.metadataSync?.status().enabled
    );
  }
  function getJSON(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback;
    } catch (_) {
      return fallback;
    }
  }
  function putJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }
  function currentGraphView() {
    if (!state.svg?.node() || !state.width || !state.height) return null;
    return captureView(
      d3.zoomTransform(state.svg.node()),
      state.width,
      state.height,
      state.currentMode,
      state.localGraphRootId,
      els.localDepth.value,
    );
  }
  function rememberGraphView() {
    if (session.syncApplying || session.syncSuspended || !state.nodes.length) return;
    const view = currentGraphView();
    if (!view) return;
    putJSON(localViewKey(), view);
    if (canSync()) {
      session.metadataSync.stage('view', 'shared', view);
      session.metadataSync.commitStages();
    }
  }
  function applyGraphView(view) {
    if (!validView(view)) return false;
    const prev = session.syncApplying;
    session.syncApplying = true;
    try {
      const depth = Math.max(1, Math.min(4, Number(view.depth) || 1));
      els.localDepth.value = depth;
      els.localDepthValue.value = depth;
      state.currentMode = view.mode === 'local' && state.nodeMap.has(view.root) ? 'local' : 'global';
      state.localGraphRootId = state.currentMode === 'local' ? view.root : null;
      applyFiltersAndRender();
      const t = viewTransform(view, state.width, state.height);
      state.svg.interrupt().call(state.zoom.transform, d3.zoomIdentity.translate(t.x, t.y).scale(t.k));
      putJSON(localViewKey(), currentGraphView());
      return true;
    } finally {
      session.syncApplying = prev;
    }
  }
  function restoreLocalView() {
    if (!applyGraphView(getJSON(localViewKey(), null)))
      state.svg.interrupt().call(state.zoom.transform, d3.zoomIdentity);
  }
  function localBookmarks() {
    const raw = getJSON(bookmarkKey(), {}),
      out = {};
    for (const [id, b] of Object.entries(raw || {}))
      if (validKey(id) && b && typeof b.name === 'string' && validView(b.view)) out[id] = b;
    return out;
  }
  function renderBookmarks() {
    const box = document.getElementById('viewBookmarks');
    if (!box) return;
    box.replaceChildren();
    const entries = Object.entries(localBookmarks()).sort((a, b) =>
      String(b[1].createdAt || '').localeCompare(String(a[1].createdAt || '')),
    );
    if (!entries.length) {
      const e = document.createElement('span');
      e.className = 'hint';
      e.textContent = '尚未儲存視角。';
      box.append(e);
    }
    for (const [id, b] of entries) {
      const row = document.createElement('div');
      row.className = 'bookmark-row';
      row.append(
        workspaceButton(
          b.name,
          () => {
            if (applyGraphView(b.view)) {
              rememberGraphView();
              closeSidebar();
            }
          },
          '跳至 ' + b.name,
        ),
        workspaceButton(
          '×',
          () => {
            if (!confirm('刪除視角書籤「' + b.name + '」？')) return;
            const all = localBookmarks();
            delete all[id];
            if (!putJSON(bookmarkKey(), all)) {
              alert('無法儲存本機書籤。');
              return;
            }
            if (canSync()) {
              session.metadataSync.stage('bookmarks', id, null);
              session.metadataSync.commitStages();
            }
            renderBookmarks();
          },
          '刪除書籤',
        ),
      );
      box.append(row);
    }
  }
  function addViewBookmark() {
    if (session.syncSuspended || session.syncBusy) return;
    if (!state.nodes.length) return alert('請先載入卡片庫。');
    const view = currentGraphView();
    if (!view) return;
    const name = prompt(
      '請輸入視角書籤名稱：',
      state.nodeMap.get(state.localGraphRootId)?.title || '知識地圖視角',
    )?.trim();
    if (!name) return;
    const id = 'b_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10),
      all = localBookmarks();
    const b = { name: name.slice(0, 120), view, createdAt: new Date().toISOString() };
    all[id] = b;
    if (!putJSON(bookmarkKey(), all)) {
      alert('無法儲存本機書籤。');
      return;
    }
    if (canSync()) {
      session.metadataSync.stage('bookmarks', id, b);
      session.metadataSync.commitStages();
    }
    renderBookmarks();
  }
  function updateSyncStatus(s = session.metadataSync?.status()) {
    const status = document.getElementById('cloudSyncStatus'),
      toggle = document.getElementById('enableCloudSyncBtn');
    if (!status || !s) return;
    toggle.textContent = s.enabled ? '停用雲端同步' : '啟用雲端同步';
    const msg = !s.enabled
      ? '未啟用；使用本機記憶。'
      : s.conflict
        ? '同步衝突：已保留本機待同步資料，請備份後下載雲端。'
        : s.running
          ? '同步寫入中…'
          : s.error
            ? '同步失敗：' + s.error
            : s.count
              ? '有 ' + s.count + ' 筆待同步資料'
              : s.ready
                ? '已連接雲端配置'
                : '尚未連接雲端配置';
    status.textContent = msg + (s.storageFailed ? '（本機佇列保存失敗）' : '');
    const summary = document.getElementById('settingsSyncSummary');
    if (summary) summary.textContent = status.textContent;
    const ready =
      session.firebaseLibraryLoaded &&
      session.layoutStorageKey === session.firebaseLayoutKey &&
      !session.syncBusy &&
      !session.syncSuspended;
    toggle.disabled = !ready || s.running;
    document.getElementById('pullCloudSyncBtn').disabled = !ready || !s.enabled || s.running;
    document.getElementById('flushCloudSyncBtn').disabled = !ready || !s.enabled || s.running;
  }
  function backupLocalMetadata() {
    const backup = {
      positions: Object.fromEntries(readLayout()),
      view: getJSON(localViewKey(), null),
      workspace: getJSON(workspaceKey(), getWorkspaceController().workspace),
      bookmarks: localBookmarks(),
      sync: session.metadataSync.exportState(),
      createdAt: new Date().toISOString(),
    };
    const backupKey = session.syncStorageKey + ':backup';
    if (!putJSON(backupKey, backup)) throw Error('無法建立本機配置備份，為避免遺失資料已中止。');
    return backup;
  }
  function applyCloudMetadata(data) {
    const previous = session.syncApplying;
    session.syncApplying = true;
    try {
      // Only valid, existing Firebase keys are applied. Missing cloud coordinates stay local.
      for (const node of state.nodes) {
        const p = data.positions?.[node.firebaseKey];
        if (validPosition(p)) [node.x, node.y] = p;
      }
      saveLayout(state.nodes);
      applyFiltersAndRender();
      if (data.workspace?.shared) {
        const local = {
          ...getWorkspaceController().workspace,
          windows: getWorkspaceController().windowManager.snapshot(),
        };
        restoreWorkspace(
          mergeWorkspace(local, data.workspace.shared, (id) => typeof id === 'string' && state.nodeMap.has(id)),
        );
      }
      if (data.view?.shared) applyGraphView(data.view.shared);
      const books = {};
      for (const [id, b] of Object.entries(data.bookmarks || {}))
        if (validKey(id) && b && typeof b.name === 'string' && validView(b.view)) books[id] = b;
      putJSON(bookmarkKey(), books);
      renderBookmarks();
    } finally {
      session.syncApplying = previous;
    }
  }
  function seedCloudMetadata() {
    for (const n of state.nodes)
      if (hasPosition(n)) session.metadataSync.stage('positions', String(n.firebaseKey), [n.x, n.y]);
    const view = currentGraphView();
    if (view) session.metadataSync.stage('view', 'shared', view);
    session.metadataSync.stage(
      'workspace',
      'shared',
      sharedWorkspace({
        ...getWorkspaceController().workspace,
        windows: getWorkspaceController().windowManager.snapshot(),
      }),
    );
    for (const [id, b] of Object.entries(localBookmarks())) session.metadataSync.stage('bookmarks', id, b);
    session.metadataSync.commitStages();
  }
  async function runSyncAction(action) {
    if (
      session.syncBusy ||
      session.syncSuspended ||
      session.recoveryBusy ||
      !session.firebaseLibraryLoaded ||
      session.layoutStorageKey !== session.firebaseLayoutKey
    )
      return;
    if (document.activeElement?.closest('.card-editor-window')) document.activeElement.blur();
    if (pendingCardSaves.size) {
      alert('請先完成卡片儲存，再同步工作區。');
      return;
    }
    session.syncBusy = true;
    const resumeControls = suspendDataControls(els.app);
    try {
      updateSyncStatus();
      await action();
    } catch (error) {
      alert('同步操作未完成：' + (error.message || error));
    } finally {
      resumeControls();
      session.syncBusy = false;
      updateSyncStatus();
    }
  }
  async function toggleMetadataSync() {
    if (session.metadataSync.status().enabled) {
      if (session.metadataSync.status().running) return;
      session.metadataSync.setEnabled(false);
      return;
    }
    await runSyncAction(async () => {
      const pulled = await session.metadataSync.pull();
      if (pulled.exists) {
        if (!confirm('已找到雲端配置。將使用雲端座標、視角、工作區與書籤，並先備份本機配置。是否啟用？'))
          return;
        backupLocalMetadata();
        applyCloudMetadata(pulled.data);
        session.metadataSync.setEnabled(true);
        session.metadataSync.schedule();
      } else {
        if (!confirm('雲端尚無配置。是否使用目前的本機座標、視角、工作區及書籤建立同步資料？')) return;
        backupLocalMetadata();
        session.metadataSync.setEnabled(true);
        seedCloudMetadata();
      }
    });
  }
  async function pullMetadata() {
    await runSyncAction(async () => {
      const s = session.metadataSync.status();
      if (
        !confirm(
          s.count
            ? '將備份本機配置及待同步資料後，以雲端版本取代本機配置。確定繼續？'
            : '下載雲端配置並套用至目前工作區？',
        )
      )
        return;
      backupLocalMetadata();
      const pulled = await session.metadataSync.pull({ discardPending: true });
      applyCloudMetadata(pulled.data);
    });
  }
  async function flushMetadata() {
    await runSyncAction(async () => {
      if (session.metadataSync.status().conflict) throw Error('同步衝突尚未處理。請先匯出備份，再下載雲端。');
      if (!session.metadataSync.status().ready) {
        const p = await session.metadataSync.pull();
        applyCloudMetadata(p.data);
      }
      await session.metadataSync.flush();
      const s = session.metadataSync.status();
      if (s.conflict || s.error) throw Error(s.conflict ? '雲端配置已改變，未覆蓋。' : s.error);
    });
  }
  function initMetadataSync() {
    session.metadataSync = createMetadataSync({
      storage: localStorage,
      key: session.syncStorageKey,
      getRef: () => getFirebaseDatabase().ref(syncPath),
      onStatus: updateSyncStatus,
    });
    document.getElementById('enableCloudSyncBtn').addEventListener('click', toggleMetadataSync);
    document.getElementById('pullCloudSyncBtn').addEventListener('click', pullMetadata);
    document.getElementById('flushCloudSyncBtn').addEventListener('click', flushMetadata);
    document.getElementById('exportSyncBackupBtn').addEventListener('click', () => {
      try {
        const backup = getJSON(session.syncStorageKey + ':backup', null);
        const current = {
          positions: Object.fromEntries(readLayout()),
          view: getJSON(localViewKey(), null),
          workspace: {
            ...getWorkspaceController().workspace,
            windows: getWorkspaceController().windowManager.snapshot(),
          },
          bookmarks: localBookmarks(),
          sync: session.metadataSync.exportState(),
        };
        downloadRecoveryJSON({ previousBackup: backup, current }, 'card-workspace-backup');
      } catch (e) {
        alert(e.message);
      }
    });
    document.getElementById('addViewBookmarkBtn').addEventListener('click', addViewBookmark);
    window.addEventListener('online', () => {
      if (canSync() && session.metadataSync.status().ready) session.metadataSync.schedule();
    });
    updateSyncStatus();
    renderBookmarks();
  }

  return {
    canSync,
    rememberGraphView,
    restoreLocalView,
    renderBookmarks,
    updateSyncStatus,
    applyCloudMetadata,
    initMetadataSync,
  };
}
