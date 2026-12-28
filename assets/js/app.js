import { cleanGroupPath, newPath, groupColor } from './graph/group-colors.js';
import { bindInbox } from './ui/ai-inbox.js';
import { bindExchange } from './exchange/controller.js';
import { createAttachments } from './data/attachments.js';
import { bindImages, menu } from './ui/attachments.js';
import { createCardFields, escapeRegExp } from './core/card-fields.js';
import { createGraphController } from './graph/controller.js';
import { createSpatialGroups } from './graph/groups.js';
import { createCardSaves } from './data/card-saves.js';
import { createRecoveryController } from './data/recovery-controller.js';
import { createCardActions } from './core/card-actions.js';
import { createMetadataController } from './data/metadata-controller.js';
import { createLibraryController } from './data/library-controller.js';
import { createAuthGate } from './ui/auth-controller.js';
import { createWorkspaceController } from './ui/workspace-controller.js';
import { state } from './state.js';
import { els } from './dom.js';
import { createRenderCache, editableBody, editorToMarkdown, safeDecode } from './markdown-editor.js?v=1.3.7';
import { sharedWorkspace } from './workspace-sync.js?v=2.0.1';
import { createWindowManager } from './window-manager.js?v=1.4.4.1';
import { renderPreviewView, renderWorkspaceView, workspaceButton } from './ui/workspace-view.js';
import { bindRenderedCardLinks as bindCardLinks } from './ui/card-links.js';
import {
  buildEditableHtmlTable as buildPastedTable,
  extractTableRowsFromHtml,
  extractTableRowsFromPlainText,
} from './ui/table-paste.js';
import { mountCardEditor as mountEditorController } from './ui/editor-controller.js';
import { normalizeLinkKey, extractInternalLinks, normalizeTitle } from './core/card-index.js';
import { createCardDialogs } from './ui/card-dialogs.js';
import { createMarkdownRenderer } from './ui/markdown-renderer.js';
import { getFirebaseDatabase as openFirebaseDatabase } from './data/firebase.js';
import { FIREBASE_CONFIG, FIREBASE_CARDS_PATH } from './config.js';
import { createShellController } from './ui/shell-controller.js';
const firebaseLayoutKey =
  'cardMapLayout:v1:firebase:' + FIREBASE_CONFIG.databaseURL + '/' + FIREBASE_CARDS_PATH;
const draftPrefix = 'cardMapDraft:v1:' + FIREBASE_CONFIG.databaseURL + '/' + FIREBASE_CARDS_PATH + ':';
const archiveDraftPrefix =
  'cardMapDraftArchive:v1:' + FIREBASE_CONFIG.databaseURL + '/' + FIREBASE_CARDS_PATH + ':';
const trashPath = String(FIREBASE_CARDS_PATH).replace(/\/+$/, '') + '_trash';
const session = {
  firebaseLayoutKey,
  layoutStorageKey: firebaseLayoutKey,
  draftPrefix,
  archiveDraftPrefix,
  syncStorageKey: 'cardMapSync:v1:' + firebaseLayoutKey,
  authController: null,
  metadataSync: null,
  syncApplying: false,
  syncBusy: false,
  syncSuspended: false,
  recoveryBusy: false,
  firebaseLibraryLoaded: false,
};
// Forward callbacks are invoked by events only after every controller is wired.
const {
  extractFirstMarkdownH1,
  extractTitle,
  extractCardId,
  getBodyAfterMeta,
  stripLeadingTitleHeading,
  parseMetaValue,
  cardParsers,
  pickFirstValue,
  DETAIL_TYPE_OPTIONS,
  getTypeLabelByKey,
  getTypeKeyByLabel,
  buildOptions,
  setMetaValue,
  setLeadingTitle,
  setBodyContent,
} = createCardFields({ escapeAttr, escapeHtml });
const {
  initGraph,
  handleResize,
  getVisibleLinks,
  getAllNeighborCount,
  readLayout,
  saveLayout,
  layoutRadius,
  updateGraphGeometry,
  arrangeLocalGraph,
  restoreGraphLayout,
  computeGroup,
  updateGroups,
  updateStats,
  cardIndex,
  refreshExactCardIndex,
  resolveInternalCardTarget,
  applyFiltersAndRender,
  matchesQuery,
  graphSelection,
  refreshGraphSelection,
  initGraphTools,
  renderGraph,
  focusNode,
  updateCenterChip,
  updateModeChip,
  setGraphMode,
  showTooltip,
  hideTooltip,
  syncLocalDepthInputs,
  applyForceSettings,
  resetForceSettings,
} = createGraphController({
  rememberGraphView: (...args) => rememberGraphView(...args),
  createCardAtGraphPoint: (...args) => createCardAtGraphPoint(...args),
  session,
  updateDetailField: (...args) => updateDetailField(...args),
  cardGroupPaths: (...args) => cardGroupPaths(...args),
  parseMetaValue,
  scheduleDetailContentHeightAdjust,
  canSync: (...args) => canSync(...args),
  prepareGroups: (...args) => prepareGroups(...args),
  selectNode,
  getWorkspaceController,
  renderCardPreview,
});
const { cardGroupPaths, writeGroupPaths, prepareGroups, refreshPreviewGroup } = createSpatialGroups({
  getVisiblePreviewId: () => els.detailPanel.hidden ? null : getWorkspaceController().previewId,
  parseMetaValue,
  session,
  updateDetailField: (...args) => updateDetailField(...args),
  setMetaValue,
  scheduleFirebaseCardSave: (...args) => scheduleFirebaseCardSave(...args),
  renderGraph,
  layoutRadius,
  updateGraphGeometry,
  refreshOpenEditors,
  saveLayout,
});
const { pendingCardSaves, queueCardSave, refreshSaveStatus, scheduleFirebaseCardSave, initSaveStatus } =
  createCardSaves({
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
    applySavedCard: (...args) => applyRecoveredCard(...args),
    openRecoveryDialog: (mode) => openRecoveryDialog(mode),
  });
const { downloadRecoveryJSON, withRecoveryLock, openRecoveryDialog, initRecoveryDialog, applyRecoveredCard } =
  createRecoveryController({
    session,
    refreshSaveStatus,
    pendingCardSaves,
    normalizeFirebaseCards: (...args) => normalizeFirebaseCards(...args),
    cardParsers,
    computeGroup,
    rebuildLinkState: (...args) => rebuildLinkState(...args),
    saveLayout,
    layoutRadius, cardGroupPaths,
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
  });
const { createCardAtGraphPoint, rebuildLinkState, updateDetailField, deleteCard } = createCardActions({
  session,
  getTypeLabelByKey,
  getBodyAfterMeta,
  computeGroup,
  arrangeLocalGraph,
  updateGroups,
  applyFiltersAndRender,
  updateStats,
  updateCenterChip,
  selectNode,
  focusNode,
  scheduleFirebaseCardSave,
  refreshExactCardIndex,
  cardIndex,
  getVisibleLinks,
  extractFirstMarkdownH1,
  setLeadingTitle,
  parseMetaValue,
  setMetaValue,
  cardGroupPaths,
  writeGroupPaths,
  setBodyContent,
  extractTitle,
  renderGraph,
  renderDetail,
  pendingCardSaves,
  withRecoveryLock,
  getFirebaseDatabase,
  trashPath,
  getWorkspaceController,
  refreshOpenEditors,
  saveLayout,
  hideTooltip,
  graphSelection,
  refreshGraphSelection,
  renderWorkspace,
  persistWorkspace,
});
const {
  canSync,
  rememberGraphView,
  restoreLocalView,
  updateSyncStatus,
  applyCloudMetadata,
  initMetadataSync,
} = createMetadataController({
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
});
const { clearAll, readFilesFromInput, normalizeFirebaseCards, loadFirebaseCards, exportFirebaseCardsZip } =
  createLibraryController({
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
  });
const startInbox = bindInbox({
  layoutRadius, cardGroupPaths, session, state, pendingCardSaves,
  getFirebaseDatabase, loadFirebaseCards, path: FIREBASE_CARDS_PATH, trashPath, applyRecoveredCard, downloadRecoveryJSON,
  renderMarkdown: text => renderMarkdown(text), resolveAttachment: (...args) => attachments.resolve(...args), focusNode, selectNode,
});
const { initIntegratedAuth } = createAuthGate({
  startInbox,
  session,
  pendingCardSaves,
  refreshSaveStatus,
  initMetadataSync,
  loadFirebaseCards,
});

let workspaceControllerInstance;
function getWorkspaceController() {
  return (workspaceControllerInstance ??= createWorkspaceController({
    state,
    els,
    createRenderCache,
    renderMarkdown,
    canSync,
    sharedWorkspace,
    extractFirstMarkdownH1,
    editableBody,
    getTypeLabelByKey,
    parseMetaValue,
    bindRenderedCardLinks,
    handleResize,
    createWindowManager,
    mountCardEditor,
    renderPreviewView,
    refreshPreviewGroup,
    renderWorkspaceView,
    getLayoutStorageKey: () => session.layoutStorageKey,
    getMetadataSync: () => session.metadataSync,
  }));
}
function refreshOpenEditors(...args) {
  return getWorkspaceController().refreshOpenEditors(...args);
}
function workspaceKey(...args) {
  return getWorkspaceController().workspaceKey(...args);
}
function persistWorkspace(...args) {
  return getWorkspaceController().persistWorkspace(...args);
}
function restoreWorkspace(...args) {
  return getWorkspaceController().restoreWorkspace(...args);
}
function recordWorkspaceEdit(...args) {
  return getWorkspaceController().recordWorkspaceEdit(...args);
}
function queuePreviewRefresh(...args) {
  return getWorkspaceController().queuePreviewRefresh(...args);
}
function renderCardPreview(...args) {
  return getWorkspaceController().renderCardPreview(...args);
}
function renderWorkspace(...args) {
  return getWorkspaceController().renderWorkspace(...args);
}
function initWorkspace(...args) {
  return getWorkspaceController().initWorkspace(...args);
}
function selectNode(...args) {
  return getWorkspaceController().selectNode(...args);
}
function cleanupDetail(...args) {
  return getWorkspaceController().cleanupDetail(...args);
}
function renderDetail(...args) {
  return getWorkspaceController().renderDetail(...args);
}

const attachments = createAttachments({
  canEdit: () =>
    session.firebaseLibraryLoaded &&
    !session.syncSuspended &&
    !session.syncBusy &&
    !session.recoveryBusy &&
    session.layoutStorageKey === session.firebaseLayoutKey,
  account: () => session.authController?.user,
  db: getFirebaseDatabase,
  storage: () => window.firebase.storage(),
  bucket: FIREBASE_CONFIG.storageBucket,
});
function bindRenderedCardLinks(root) {
  if (root.matches('.map-preview-body'))
    bindImages(root, attachments.resolve, (el) => menu(el, attachments.resolve, undefined, undefined, attachments.diagnose));
  return bindCardLinks(root, { resolveInternalCardTarget, selectNode, els, showTooltip, hideTooltip });
}

function scheduleDetailContentHeightAdjust() {
  getWorkspaceController().windowManager?.clampAll();
}

function runWysiwygCommand(command, value = null) {
  document.execCommand(command, false, value);
}
function buildEditableHtmlTable(rows) {
  return buildPastedTable(rows, escapeHtml);
}
function insertHtmlAtCurrentSelection(html) {
  if (!html) return;
  document.execCommand('insertHTML', false, html);
}
function mountCardEditor(nodeId, root) {
  return mountEditorController(nodeId, root, {
    attachments,
    state,
    getTypeKeyByLabel,
    parseMetaValue,
    cardGroupPaths,
    extractFirstMarkdownH1,
    renderMarkdown,
    editableBody,
    escapeHtml,
    escapeAttr,
    buildOptions,
    DETAIL_TYPE_OPTIONS,
    updateDetailField,
    editorToMarkdown,
    bindRenderedCardLinks,
    runWysiwygCommand,
    extractTableRowsFromHtml,
    extractTableRowsFromPlainText,
    insertHtmlAtCurrentSelection,
    buildEditableHtmlTable,
    getTypeLabelByKey,
    deleteCard,
    selectNode,
    showTooltip,
    hideTooltip,
    normalizeLinkKey,
    extractInternalLinks,
    workspaceButton,
    editorContextJump: getWorkspaceController().editorContextJump,
    editorViews: getWorkspaceController().editorViews,
  });
}

const {
  performTopbarSearch,
  closeSearchModal,
  closeCardListModal,
  openLinkStatsModal,
  closeLinkStatsModal,
  openCardListModal: showCardList,
} = createCardDialogs({
  els,
  state,
  matchesQuery,
  getAllNeighborCount,
  applyFiltersAndRender,
  stripLeadingTitleHeading,
  getBodyAfterMeta,
  escapeHtml,
  selectNode,
});

function openCardListModal(...args) {
  return showCardList(...args);
}
const { renderMarkdown } = createMarkdownRenderer({
  normalizeTitle,
  safeDecode,
  escapeHtml,
  escapeAttr,
  escapeRegExp,
});
function getFirebaseDatabase() {
  return openFirebaseDatabase(window.firebase, FIREBASE_CONFIG, session.authController?.user);
}

function escapeHtml(str = '') {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(str = '') {
  return escapeHtml(str);
}

const {
  restoreDetailWidth,
  initColumnResizer,
  bindEvents,
} = createShellController({
  els,
  state,
  handleResize,
  scheduleDetailContentHeightAdjust,
  readFilesFromInput,
  performTopbarSearch,
  closeSearchModal,
  openCardListModal,
  closeCardListModal,
  openLinkStatsModal,
  closeLinkStatsModal,
  setGraphMode,
  loadFirebaseCards,
  exportFirebaseCardsZip,
  clearAll,
  applyFiltersAndRender,
  updateStats,
  renderDetail,
  syncLocalDepthInputs,
  rememberGraphView,
  applyForceSettings,
  resetForceSettings,
  getFirebaseLibraryLoaded: () => session.firebaseLibraryLoaded,
});
initGraph();
bindEvents();
bindExchange({ session, cardGroupPaths, attachments, getFirebaseDatabase, pendingCardSaves, loadFirebaseCards, normalizeFirebaseCards });
initSaveStatus();
initRecoveryDialog();
initWorkspace();
initGraphTools();
initColumnResizer();
restoreDetailWidth();
updateCenterChip();
updateModeChip();
initIntegratedAuth();


document.getElementById('openGroupCenterBtn').addEventListener('click', async () => {
  if (!session.firebaseLibraryLoaded || session.layoutStorageKey !== session.firebaseLayoutKey) {
    alert('請先載入 Firebase 卡片庫'); return;
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'recovery-dialog';
  dialog.style.cssText = 'width:min(680px,90vw);max-height:80vh;overflow:auto';
  const heading = document.createElement('h2'); heading.textContent = '群組管理';
  const status = document.createElement('p'); status.setAttribute('role','status');
  const tree = document.createElement('div');
  const form = document.createElement('form');
  const parent = document.createElement('select'); parent.setAttribute('aria-label','上層群組');
  const name = document.createElement('input'); name.placeholder = '新群組名稱'; name.required = true;
  const add = document.createElement('button'); add.textContent = '新增群組';
  const close = document.createElement('button'); close.type = 'button'; close.textContent = '關閉';
  close.onclick = () => dialog.close();
  form.append(parent,name,add); dialog.append(heading,status,tree,form,close);
  document.body.append(dialog); dialog.addEventListener('close',()=>dialog.remove(),{once:true}); dialog.showModal();
  const ref = getFirebaseDatabase().ref('groupDirectory');
  let paths = [];
  function draw() {
    const counts = new Map();
    for (const node of state.nodes) {
      const memberships = new Set();
      for (const path of cardGroupPaths(node)) {
        const parts = path.split('/');
        for(let i=1;i<=parts.length;i++) memberships.add(parts.slice(0,i).join('/'));
      }
      for(const path of memberships) counts.set(path,(counts.get(path)||0)+1);
    }
    const all = new Set([...paths,...counts.keys()]);
    for(const path of [...all]) {
      const parts=path.split('/');
      for(let i=1;i<=parts.length;i++) all.add(parts.slice(0,i).join('/'));
    }
    const sorted=[...all].sort((a,b)=>a.localeCompare(b,'zh-Hant'));
    tree.replaceChildren(); parent.replaceChildren(new Option('根群組',''));
    const containers = new Map([['',tree]]);
    for(const path of sorted.sort((a,b)=>a.split('/').length-b.split('/').length)) {
      const p=path.split('/').slice(0,-1).join('/');
      const details=document.createElement('details'); details.open=true;
      const summary=document.createElement('summary');
      const dot=document.createElement('span'); dot.textContent='● '; dot.style.color=groupColor(path);
      summary.append(dot,document.createTextNode(path.split('/').at(-1)+' · '+(counts.get(path)||0)+' 張'));
      const children=document.createElement('div'); children.style.marginLeft='20px';
      details.append(summary,children); containers.get(p).append(details); containers.set(path,children);
      parent.add(new Option(path,path));
    }
  }
  async function refresh() {
    const snapshot=await ref.once('value');
    paths=Object.values(snapshot.val()||{}).map(cleanGroupPath).filter(Boolean);
    session.groupDirectory=paths; session.groupDirectoryReady=true; state.groupCatalog=null;
    renderGraph(); refreshOpenEditors(); draw();
  }
  add.disabled=true;
  try { await refresh(); add.disabled=false; status.textContent='顏色由系統自動配置。'; }
  catch(error) { status.textContent='無法讀取群組目錄，請確認 Firebase 規則。'; draw(); }
  form.onsubmit=async event=>{
    event.preventDefault();
    const leaf=name.value.trim();
    if (!leaf || /[/／]/.test(leaf) || !newPath(leaf)) {status.textContent='請輸入單一有效群組名稱';return;}
    const path=parent.value ? parent.value+'/'+leaf : leaf;
    add.disabled=true;
    try {
      await ref.transaction(current=>{
        const values=Object.values(current||{}).filter(v=>typeof v==='string');
        return [...new Set([...values,path])];
      });
      await refresh(); name.value=''; status.textContent='已新增 '+path;
    } catch(error) {status.textContent='儲存失敗：'+error.message;}
    finally {add.disabled=false;}
  };
});
