import { suspendDataControls } from '../ui/data-operation.js';
import { FIREBASE_CARDS_PATH } from '../config.js';
import { state } from '../state.js';
import {
  captureView,
  validView,
  viewTransform,
  validPosition,
  createMetadataSync,
} from '../workspace-sync.js?v=2.0.3';
import { els } from '../dom.js';
import { hasPosition } from '../graph/graph-model.js';
export function createMetadataController({
  session,
  applyFiltersAndRender,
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
  function updateSyncStatus(s = session.metadataSync?.status()) {
    const status = document.getElementById('cloudSyncStatus');
    if (!status || !s) return;
    const msg = !s.enabled
      ? '等待雲端連線。'
      : s.conflict
        ? '同步衝突：已保留本機待同步資料，可備份後重新同步。'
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
    const retry=document.getElementById('retryCloudSyncBtn');if(retry)retry.disabled=!ready||s.running;
  }
  function backupLocalMetadata() {
    const backup = {
      positions: Object.fromEntries(readLayout()),
      view: getJSON(localViewKey(), null),
      workspace: getJSON(workspaceKey(), getWorkspaceController().workspace),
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

    } finally {
      session.syncApplying = previous;
    }
  }
  function seedCloudMetadata() {
    for (const n of state.nodes)
      if (hasPosition(n)) session.metadataSync.stage('positions', String(n.firebaseKey), [n.x, n.y]);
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
        if (!confirm('已找到雲端配置。將使用雲端座標（視角與工作區保留於本機），並先備份本機配置。是否啟用？'))
          return;
        backupLocalMetadata();
        applyCloudMetadata(pulled.data);
        session.metadataSync.setEnabled(true);
        session.metadataSync.schedule();
      } else {
        if (!confirm('雲端尚無配置。是否使用目前的本機座標（視角與工作區保留於本機）建立同步資料？')) return;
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
            : '下載並套用雲端卡片座標？',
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
      positionsOnly: true,
      autoEnable: true,
      key: session.syncStorageKey,
      getRef: () => getFirebaseDatabase().ref(syncPath),
      onStatus: updateSyncStatus,
    });
    let refreshing=false;
    async function refreshPositions(){
      if(refreshing||!canSync()||session.syncBusy||session.recoveryBusy||pendingCardSaves.size)return;
      const s=session.metadataSync.status();
      if(s.running||s.conflict)return;
      refreshing=true;
      try{
        if(s.ready&&s.count){await session.metadataSync.flush();return;}
        const p=await session.metadataSync.pull();
        if(canSync())applyCloudMetadata(p.data);
        session.metadataSync.schedule();
      }catch(e){console.warn('座標自動同步等待重試',e);}
      finally{refreshing=false;}
    }
    document.getElementById('retryCloudSyncBtn').addEventListener('click',()=>{
      if(session.metadataSync.status().conflict)pullMetadata();else refreshPositions();
    });
    // Periodic reconciliation also works after reconnect without a permanent Firebase listener.
    setInterval(()=>{if(document.visibilityState==='visible')refreshPositions();},10000);
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refreshPositions();});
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
          sync: session.metadataSync.exportState(),
        };
        downloadRecoveryJSON({ previousBackup: backup, current }, 'card-workspace-backup');
      } catch (e) {
        alert(e.message);
      }
    });
    window.addEventListener('online', () => {
      refreshPositions();
    });
    updateSyncStatus();
  }

  return {
    canSync,
    rememberGraphView,
    restoreLocalView,
    updateSyncStatus,
    applyCloudMetadata,
    initMetadataSync,
  };
}
