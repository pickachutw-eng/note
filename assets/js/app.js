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
  const header = document.createElement('header');
  header.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:12px';
  const heading = document.createElement('h2'); heading.textContent = '群組管理';
  const close = document.createElement('button'); close.type='button'; close.className='icon-btn ghost'; close.textContent='✕'; close.setAttribute('aria-label','關閉群組管理');
  close.onclick=()=>dialog.close(); header.append(heading,close);
  const status=document.createElement('p'); status.setAttribute('role','status'); status.className='hint';
  const tree=document.createElement('div');
  const rootRow=document.createElement('div'); rootRow.style.cssText='display:flex;align-items:center;justify-content:space-between;padding:8px 0';
  const rootLabel=document.createElement('strong'); rootLabel.textContent='全部群組';
  let ready=false, busy=false;
  function plus(path, host) {
    const button=document.createElement('button'); button.type='button'; button.className='icon-btn ghost'; button.textContent='＋';
    button.title=path?'新增子群組':'新增根群組'; button.setAttribute('aria-label',button.title+(path?'：'+path:''));
    button.disabled=!ready||busy;
    button.onclick=event=>{
      event.preventDefault(); event.stopPropagation();
      dialog.querySelector('.group-inline-add')?.remove();
      const form=document.createElement('form'); form.className='group-inline-add'; form.style.cssText='display:flex;gap:8px;padding:8px 0 8px 20px';
      const name=document.createElement('input'); name.placeholder='新群組名稱'; name.required=true; name.maxLength=180; name.style.flex='1'; name.setAttribute('aria-label','新群組名稱');
      const save=document.createElement('button'); save.type='submit'; save.textContent='新增';
      const cancel=document.createElement('button'); cancel.type='button'; cancel.textContent='取消'; cancel.onclick=()=>form.remove();
      form.append(name,save,cancel); host.prepend(form); name.focus();
      form.onsubmit=async e=>{
        e.preventDefault(); if(busy)return;
        const leaf=name.value.trim(), full=path?path+'/'+leaf:leaf;
        if(!leaf||/[/／]/.test(leaf)||!newPath(leaf)||full.length>180){status.textContent='請輸入有效群組名稱（完整路徑最多 180 字）';return;}
        if(known.has(full)){status.textContent='群組已存在';return;}
        busy=true; save.disabled=true;
        try{
          await ref.transaction(current=>[...new Set([...Object.values(current||{}).filter(v=>typeof v==='string'),full])]);
          await refresh(); status.textContent='已新增 '+full;
        }catch(error){status.textContent='儲存失敗：'+error.message;}
        finally{busy=false;save.disabled=false;dialog.querySelectorAll('button[data-group-add]').forEach(b=>b.disabled=!ready);}
      };
    };
    button.dataset.groupAdd=''; return button;
  }
  rootRow.append(rootLabel); dialog.append(header,status,rootRow,tree);
  document.body.append(dialog); dialog.addEventListener('close',()=>dialog.remove(),{once:true}); dialog.showModal();
  const ref = getFirebaseDatabase().ref('groupDirectory');
  let paths = [], known = new Set();
  let dragging='';
  const parentOf=p=>p.split('/').slice(0,-1).join('/');
  const under=(p,base)=>p===base||p.startsWith(base+'/');
  function dropTarget(element,target,root=false) {
    const clear=()=>{element.style.outline='';element.style.borderTop='';element.style.borderBottom='';};
    const mode=e=>{if(root)return 'inside';const box=element.getBoundingClientRect(),y=(e.clientY-box.top)/box.height;return y<.25?'before':y>.75?'after':'inside';};
    element.addEventListener('dragover',e=>{
      if(!ready||busy||!dragging||under(target,dragging))return;
      e.preventDefault();e.stopPropagation();clear();
      const m=mode(e);if(m==='inside')element.style.outline='1px solid currentColor';else element.style[m==='before'?'borderTop':'borderBottom']='2px solid currentColor';
      e.dataTransfer.dropEffect='move';
    });
    element.addEventListener('dragleave',clear);
    element.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();clear();const source=dragging;dragging='';if(source)moveGroup(source,target,mode(e));});
  }
  dropTarget(rootRow,'',true);
  async function moveGroup(source,target,mode) {
    if(!ready||busy||!known.has(source)||under(target,source))return;
    const parent=mode==='inside'?target:parentOf(target);
    const destination=[parent,source.split('/').at(-1)].filter(Boolean).join('/');
    return changeGroup(source,destination,target,mode);
  }
  async function changeGroup(source,destination,target,mode) {
    if(!ready||busy||!known.has(source))return;
    const deleting=mode==='delete'||mode==='lift';
    const rename=p=>!under(p,source)?p:mode==='delete'||p===source&&mode==='lift'?'':mode==='lift'?[parentOf(source),p.slice(source.length+1)].filter(Boolean).join('/'):destination+p.slice(source.length);
    const changed=deleting||destination!==source;
    if(!deleting&&destination!==source&&([...known].some(p=>under(p,destination))||[...known].some(p=>under(p,source)&&rename(p).length>180))){status.textContent='目標群組已存在或路徑過長';return;}
    if(mode==='inside'&&destination===source)return;
    if(pendingCardSaves.size||session.syncBusy||session.recoveryBusy||session.syncSuspended||document.querySelector('.card-editor-window:focus-within')){status.textContent='請先完成卡片編輯與同步';return;}
    busy=true;
    try {
      const db=getFirebaseDatabase();
      const [directory,cards,candidates,trash]=await Promise.all([ref.once('value'),db.ref(FIREBASE_CARDS_PATH).once('value'),db.ref('aiCandidates').once('value'),db.ref(FIREBASE_CARDS_PATH+'_trash').once('value')]);
      const existing=Object.values(directory.val()||{}).map(cleanGroupPath).filter(Boolean);
      if(JSON.stringify(existing)!==JSON.stringify(paths))throw Error('群組目錄已變更，請重新開啟管理中心');
      const all=new Set([...known,...existing]);
      const list=v=>Array.isArray(v)?v:Object.values(v||{});
      const mapped=values=>[...new Set(values.map(p=>rename(cleanGroupPath(p))).filter(Boolean))];
      const updates={};
      let affected=0;
      function updateCard(card,key) {
        if(!card||typeof card!=='object')return;
        let groups=card.groups;
        const raw=card.rawContent||card.markdown||card.md||'';
        const stored=parseMetaValue(raw,'groups');
        if(stored){try{groups=JSON.parse(stored);}catch{groups=[stored];}}
        const old=typeof groups==='string'?[groups]:list(groups);
        old.map(cleanGroupPath).filter(Boolean).forEach(p=>{const parts=p.split('/');for(let i=1;i<=parts.length;i++)all.add(parts.slice(0,i).join('/'));});
        if(!changed||!old.some(p=>under(cleanGroupPath(p),source)))return;
        const next=mapped(old);
        updates[key+'/groups']=next.length?next:null;
        for(const field of ['rawContent','markdown','md'])if(typeof card[field]==='string'&&card[field])updates[key+'/'+field]=setMetaValue(card[field],'groups',JSON.stringify(next));
        affected++;
      }
      for(const [key,card] of Object.entries(cards.val()||{}))updateCard(card,FIREBASE_CARDS_PATH+'/'+key);
      for(const [key,card] of Object.entries(trash.val()||{})) {
        if(card?.card)updateCard(card.card,FIREBASE_CARDS_PATH+'_trash/'+key+'/card');
        else updateCard(card,FIREBASE_CARDS_PATH+'_trash/'+key);
      }
      for(const [key,row] of Object.entries(candidates.val()||{})){
        const old=list(row.suggestedGroups);
        if(changed&&old.some(p=>under(cleanGroupPath(p),source))){
          if(row.status==='promoting')throw Error('有卡片正在收錄，請稍後再試');
          const next=mapped(old);
          updates['aiCandidates/'+key+'/suggestedGroups']=next.length?next:null;
          updates['aiCandidates/'+key+'/revision']=(row.revision||0)+1;
          updates['aiCandidates/'+key+'/updatedAt']=Date.now();
          affected++;
        }
      }
      const unaffected=new Set([...all].filter(p=>!under(p,source)));
      if(changed&&[...all].filter(p=>under(p,source)).some(p=>{const next=rename(p);return next&&(unaffected.has(next)||next.length>180);}))throw Error('目標已有同名群組或路徑過長');
      let ordered=[...new Set([...existing,...all])].map(rename);
      ordered=[...new Set(ordered.filter(Boolean))];
      if(!deleting&&mode!=='rename'){
      ordered=ordered.filter(p=>p!==destination);
      const at=ordered.indexOf(target);
      ordered.splice(mode==='before'&&at>=0?at:mode==='after'&&at>=0?at+1:ordered.length,0,destination);
      }
      if(changed&&!confirm((deleting?'刪除 '+source+(mode==='lift'?'（保留並提升子群組）':'（含子群組）'):mode==='rename'?'重新命名 '+source+' 為 '+destination:'移動 '+source+' 至 '+destination)+'？將更新 '+affected+' 筆卡片資料，不會刪除卡片。請確認其他視窗沒有正在編輯。'))return;
      if(pendingCardSaves.size)throw Error('有未完成的卡片儲存');
      updates.groupDirectory=ordered;
      // Atomic multi-location update; never overwrite whole card records.
      await db.ref().update(updates);
      await loadFirebaseCards({skipList:true});
      await refresh();status.textContent='已更新群組階層';
    }catch(error){status.textContent='移動失敗：'+error.message;}
    finally{busy=false;dialog.querySelectorAll('button[data-group-add]').forEach(b=>b.disabled=!ready);}
  }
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
    const sorted=[...new Set([...paths,...[...all].sort((a,b)=>a.localeCompare(b,'zh-Hant'))])];
    known=all;
    const collapsed=new Set([...tree.querySelectorAll('details:not([open])')].map(d=>d.dataset.path));
    tree.replaceChildren(); rootRow.replaceChildren(rootLabel,plus('',tree));
    const containers = new Map([['',tree]]);
    for(const path of sorted.sort((a,b)=>a.split('/').length-b.split('/').length)) {
      const p=path.split('/').slice(0,-1).join('/');
      const details=document.createElement('details'); details.dataset.path=path; details.open=!collapsed.has(path);
      const summary=document.createElement('summary');
      const dot=document.createElement('span'); dot.textContent='● '; dot.style.color=groupColor(path);
      summary.style.cssText='padding:5px 0;cursor:pointer';
      const row=document.createElement('span'); row.style.cssText='display:inline-flex;align-items:center;gap:8px;width:calc(100% - 24px)';
      const label=document.createElement('span'); label.textContent=path.split('/').at(-1); label.style.flex='1';
      label.draggable=true; label.style.cursor='grab'; label.addEventListener('dragstart',e=>{if(!ready||busy){e.preventDefault();return;}dragging=path;e.dataTransfer.setData('text/plain',path);e.dataTransfer.effectAllowed='move';}); label.addEventListener('dragend',()=>{dragging='';}); dropTarget(summary,path);
      const count=document.createElement('span'); count.className='hint'; count.textContent=(counts.get(path)||0)+' 張';
      row.append(dot,label,count); summary.append(row);
      const children=document.createElement('div'); children.style.marginLeft='20px';
      details.append(summary,children); containers.get(p).append(details); containers.set(path,children);
      const button=plus(path,children); button.addEventListener('click',()=>{details.open=true;}); row.append(button);
      const menu=document.createElement('button');menu.type='button';menu.className='icon-btn ghost';menu.textContent='⋯';menu.title='群組操作';menu.setAttribute('aria-label','群組操作：'+path);menu.disabled=!ready;
      menu.onclick=e=>{
        e.preventDefault();e.stopPropagation();if(!ready||busy)return;
        dialog.querySelector('.group-actions')?.remove();
        const actions=document.createElement('div');actions.className='group-actions';actions.style.cssText='display:flex;flex-wrap:wrap;gap:8px;padding:6px 20px';
        const action=(label,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=()=>{actions.remove();fn();};actions.append(b);};
        action('重新命名',()=>{const input=prompt('新群組名稱',path.split('/').at(-1));if(input===null)return;const leaf=input.trim();if(!leaf||/[/／]/.test(leaf)||!newPath(leaf)){status.textContent='群組名稱無效';return;}const dest=[parentOf(path),leaf].filter(Boolean).join('/');if(dest!==path)changeGroup(path,dest,path,'rename');});
        if([...known].some(p=>p.startsWith(path+'/')))action('刪除並提升子群組',()=>changeGroup(path,'',path,'lift'));
        action('刪除群組'+([...known].some(p=>p.startsWith(path+'/'))?'及子群組':''),()=>changeGroup(path,'',path,'delete'));
        action('取消',()=>{});details.open=true;children.prepend(actions);
      };row.append(menu);
    }
  }
  async function refresh() {
    const snapshot=await ref.once('value');
    paths=Object.values(snapshot.val()||{}).map(cleanGroupPath).filter(Boolean);
    session.groupDirectory=paths; session.groupDirectoryReady=true; state.groupCatalog=null;
    ready=true; renderGraph(); refreshOpenEditors(); draw();
  }
  try { await refresh(); status.textContent='顏色由系統自動配置。'; }
  catch(error) { status.textContent='無法讀取群組目錄，請確認 Firebase 規則。'; draw(); }
});
