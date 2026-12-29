import { suspendDataControls } from '../ui/data-operation.js';
import { cardFromFile } from '../core/card-model.js';
import { buildInitialLinks } from '../core/link-engine.js';
import { state } from '../state.js';
import { replaceCards } from '../core/card-store.js';
import { els } from '../dom.js';
import { createController as createMarkdownImport } from './markdown-import.js';
import { createController as createFirebaseCodec } from './firebase-codec.js';
import { exposeLegacyReferences } from '../core/legacy-references.js';
import { buildAliasIndex } from '../core/card-index.js';
import { normalizeTitle } from '../core/card-index.js';
import { FIREBASE_CARDS_PATH } from '../config.js';
import { createController as createZipExport } from './zip-export.js';
export function createLibraryController({
  session,
  graphSelection,
  cardParsers,
  computeGroup,
  getVisibleLinks,
  refreshExactCardIndex,
  restoreGraphLayout,
  applyFiltersAndRender,
  updateStats,
  renderDetail,
  pendingCardSaves,
  cleanupDetail,
  updateCenterChip,
  updateModeChip,
  getWorkspaceController,
  renderWorkspace,
  extractCardId,
  extractTitle,
  parseMetaValue,
  setMetaValue,
  restoreWorkspace,
  restoreLocalView,
  updateSyncStatus,
  escapeHtml,
  pickFirstValue,
  extractFirstMarkdownH1,
  getFirebaseDatabase,
  applyCloudMetadata,
  openCardListModal,
}) {
  function parseCards(files, storageKey) {
    session.layoutStorageKey = storageKey;
    graphSelection.clear();
    const rawCards = files.map((file) => {
      const node = cardFromFile(file, cardParsers());
      node.localPreview = storageKey !== session.firebaseLayoutKey;
      return node;
    });

    const byId = new Map(rawCards.map(card => [card.id, card]));
    const aliases = buildAliasIndex(rawCards);
    rawCards.forEach(card => exposeLegacyReferences(card, byId, aliases));
    const { nodeMap, links } = buildInitialLinks(rawCards);
    rawCards.forEach((card) => {
      card.group = computeGroup(card);
    });

    replaceCards(state, rawCards, nodeMap);
    state.links = links;
    state.visibleLinks = getVisibleLinks(state.links, nodeMap);
    refreshExactCardIndex();
    state.selectedNodeId = null;
    state.centerNodeId = null;
    state.localGraphRootId = null;
    state.currentMode = 'global';

    restoreGraphLayout();
    applyFiltersAndRender();
    updateStats();
    if (state.selectedNodeId) renderDetail(state.selectedNodeId);
  }

  function clearAll(internal = false) {
    if (session.recoveryBusy || session.syncBusy || (session.syncSuspended && internal !== true)) return;
    if (pendingCardSaves.size) {
      alert('仍有未確認的儲存，請先完成儲存。');
      return;
    }
    cleanupDetail();
    session.firebaseLibraryLoaded = false;
    session.layoutStorageKey = session.firebaseLayoutKey;
    state.rawCards = [];
    state.nodes = [];
    state.groupCatalog = null;
    state.links = [];
    state.visibleLinks = [];
    state.activeNodes = [];
    state.activeLinks = [];
    state.activeVisibleLinkKeys = new Set();
    state.nodeMap = new Map();
    refreshExactCardIndex();
    state.selectedNodeId = null;
    state.centerNodeId = null;
    state.localGraphRootId = null;
    state.currentMode = 'global';
    state.minimap.snapshotNodes = [];
    state.minimap.snapshotLinks = [];
    state.minimap.world = null;
    state.minimap.visible = false;
    if (els.minimap) {
      els.minimap.classList.remove('show');
      els.minimap.setAttribute('aria-hidden', 'true');
    }
    if (els.minimapSvg) d3.select(els.minimapSvg).selectAll('*').remove();
    updateStats();
    updateCenterChip();
    updateModeChip();
    cleanupDetail();
    els.detailPanel.innerHTML =
      '<div class="empty">尚未選取卡片。匯入資料後，點擊圖上的節點即可在右欄查看內容。</div>';
    state.gLinks.selectAll('*').remove();
    state.gNodes.selectAll('*').remove();
    state.gArrows.selectAll('*').remove();
    getWorkspaceController().workspace = {
      recent: [],
      edited: [],
      favorites: [],
      history: [],
      cursor: -1,
      active: null,
      windows: [],
    };
    renderWorkspace();
  }

  const { readFilesFromInput } = createMarkdownImport({
    getBusy: () => session.recoveryBusy || session.syncBusy || session.syncSuspended,
    getPendingCount: () => pendingCardSaves.size,
    beginImport: () => {
      const resumeControls = suspendDataControls(els.app);
      session.syncSuspended = true;
      return () => {
        session.syncSuspended = false;
        resumeControls();
        updateSyncStatus();
      };
    },
    setFirebaseLibraryLoaded: (value) => {
      session.firebaseLibraryLoaded = value;
    },
    cleanupDetail,
    els,
    extractCardId,
    extractTitle,
    parseMetaValue,
    setMetaValue,
    parseCards,
    restoreWorkspace,
    restoreLocalView,
    updateSyncStatus,
    escapeHtml,
  });
  const { normalizeFirebaseCards } = createFirebaseCodec({
    pickFirstValue,
    normalizeTitle,
    extractFirstMarkdownH1,
    extractTitle,
  });

  async function loadFirebaseCards({ skipList = false } = {}) {
    if (session.recoveryBusy || session.syncBusy || session.syncSuspended) return;
    if (document.activeElement?.closest('.card-editor-window')) document.activeElement.blur();
    if (pendingCardSaves.size) {
      alert('仍有未確認的儲存，請先完成儲存。');
      return;
    }
    const btn = els.loadDemoBtn;
    const oldText = btn.textContent;
    const resumeControls = suspendDataControls(els.app);
    try {
      session.syncSuspended = true;
      session.firebaseLibraryLoaded = false;
      updateSyncStatus();
      btn.disabled = true;
      btn.textContent = '讀取 Firebase 中…';
      cleanupDetail();
      els.detailPanel.innerHTML = '<div class="empty">正在讀取 Firebase Realtime Database 卡片庫……</div>';

      const db = getFirebaseDatabase();
      const snapshot = await db.ref(FIREBASE_CARDS_PATH).once('value');
      if (pendingCardSaves.size) throw Error('仍有未確認的儲存，請先完成儲存。');
      session.groupDirectory = [];
      session.groupDirectoryReady = false;
      try {
        const directory = await db.ref('groupDirectory').once('value');
        session.groupDirectory = Object.values(directory.val() || {}).filter(p => typeof p === 'string');
        session.groupDirectoryReady = true;
      } catch (error) { console.warn('群組目錄尚未啟用', error); }
      state.groupCatalog = null;
      const data = snapshot.val();
      const files = normalizeFirebaseCards(data);

      if (!files.length) {
        clearAll(true);
        session.firebaseLibraryLoaded = true;
        cleanupDetail();
        els.detailPanel.innerHTML = `<div class="empty">Firebase 路徑 /${escapeHtml(FIREBASE_CARDS_PATH)} 沒有讀到卡片資料。</div>`;
        return;
      }

      parseCards(files, session.firebaseLayoutKey);
      session.firebaseLibraryLoaded = true;
      cleanupDetail();
      els.detailPanel.innerHTML = `<div class="empty">已從 Firebase Realtime Database 載入 ${files.length} 張卡片。點擊圖上的節點即可在右欄查看內容。</div>`;
      restoreWorkspace();
      restoreLocalView();
      if (session.metadataSync?.status().enabled) {
        try {
          const pulled = await session.metadataSync.pull();
          applyCloudMetadata(pulled.data);
          // Cloud coordinates win; seed only cards without a valid cloud position.
          for(const n of state.nodes){const p=pulled.data.positions?.[n.firebaseKey];if(!(Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))&&Number.isFinite(n.x)&&Number.isFinite(n.y)&&n.firebaseKey)session.metadataSync.stage('positions',String(n.firebaseKey),[n.x,n.y]);}
          session.metadataSync.commitStages();
        } catch (error) {
          console.warn('雲端工作區讀取失敗，使用本機資料', error);
        }
      }
      if (!skipList && !getWorkspaceController().workspace.active) openCardListModal();
    } catch (error) {
      console.error('讀取 Firebase 卡片庫失敗：', error);
      const message = error?.message || String(error);
      cleanupDetail();
      els.detailPanel.innerHTML = `<div class="empty">讀取 Firebase 卡片庫時發生錯誤：${escapeHtml(message)}</div>`;
      alert(`讀取 Firebase 卡片庫時發生錯誤：${message}`);
    } finally {
      resumeControls();
      session.syncSuspended = false;
      session.metadataSync?.schedule();
      updateSyncStatus();
      btn.disabled = false;
      btn.textContent = oldText;
    }
  }

  const { exportFirebaseCardsZip } = createZipExport({
    els,
    getFirebaseDatabase,
    FIREBASE_CARDS_PATH,
    normalizeFirebaseCards,
  });
  return { clearAll, readFilesFromInput, normalizeFirebaseCards, loadFirebaseCards, exportFirebaseCardsZip };
}
