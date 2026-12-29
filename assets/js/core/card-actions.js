import { editDerivation } from './derivations.js';
import { parseCardTime } from './card-time.js';
import { cleanGroupPath } from '../graph/group-colors.js';
import { makeTimestampId, escapeFirebaseKey } from '../data/firebase.js';
import { state } from '../state.js';
import { createCardModel } from './card-model.js';
import { addCard, removeCard } from './card-store.js';
import { els } from '../dom.js';
import {
  rebuildLinkState as rebuildGraphLinks,
  updateOutgoingLinks as updateGraphLinks,
} from './link-engine.js';
import { renameReferences, normalizeTitle, extractInternalLinks, sourceId, targetId } from './card-index.js';
import { moveToTrash } from '../card-recovery.js?v=2.1.1';
import { FIREBASE_CARDS_PATH } from '../config.js';
import { hasPosition } from '../graph/graph-model.js';
export function createCardActions({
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
}) {
  function makeUniqueTimestampId(date = new Date()) {
    let cursor = new Date(date);
    let id = makeTimestampId(cursor);
    while (state.nodeMap.has(id)) {
      cursor = new Date(cursor.getTime() + 1000);
      id = makeTimestampId(cursor);
    }
    return id;
  }

  async function createCardAtGraphPoint(point) {
    if (session.recoveryBusy) return;
    if (!session.firebaseLibraryLoaded || session.layoutStorageKey !== session.firebaseLayoutKey)
      return alert('請先載入 Firebase 卡片庫再新增卡片。本機預覽為唯讀。');
    const id = makeUniqueTimestampId();
    const title = '未命名卡片';
    const type = 'concept';
    const rawContent =
      '---\n' +
      'id: ' +
      id +
      '\n' +
      'type: ' +
      getTypeLabelByKey(type) +
      '\n' +
      'noteCreatedAt: \n' +
      'createdAt: \n' +
      '---\n' +
      '# ' +
      title +
      '\n\n';
    const node = createCardModel({
      id,
      title,
      folder: '',
      path: title + '.md',
      firebaseKey: escapeFirebaseKey(id),
      firebaseOriginal: null,
      tags: [],
      rawContent,
      content: getBodyAfterMeta(rawContent),
      type,
      links: [],
      x: Number.isFinite(point?.x) ? point.x : state.width / 2,
      y: Number.isFinite(point?.y) ? point.y : state.height / 2,
    });
    node.group = computeGroup(node);

    addCard(state, node);
    state.selectedNodeId = node.id;
    state.centerNodeId = node.id;
    state.currentMode = 'global';
    state.localGraphRootId = null;
    if (els.graphModeSwitch) els.graphModeSwitch.checked = false;

    rebuildLinkState();
    arrangeLocalGraph(node, { isNew: true });
    updateGroups();
    applyFiltersAndRender();
    updateStats();
    updateCenterChip();
    selectNode(node.id);
    focusNode(node.id);

    scheduleFirebaseCardSave(node, 0);
  }

  function rebuildLinkState() {
    refreshExactCardIndex();
    rebuildGraphLinks(state, cardIndex.aliases);
    state.visibleLinks = getVisibleLinks(state.links, state.nodeMap);
  }

  function updateOutgoingLinks(card) {
    updateGraphLinks(state, cardIndex.aliases, card);
    state.visibleLinks = getVisibleLinks(state.links, state.nodeMap);
  }

  function renameCardTitleAndReferences(node, nextTitle) {
    if (!node) return false;
    const oldTitle = extractFirstMarkdownH1(node.rawContent || '') || node.title || node.id;
    const cleanNextTitle = normalizeTitle(nextTitle) || '未命名卡片';
    if (normalizeTitle(oldTitle) === cleanNextTitle) return false;

    const uniqueTitle = !state.nodes.some((other) =>
      other.id !== node.id && (other.title === oldTitle || other.id === oldTitle));
    node.title = cleanNextTitle;
    node.path = node.path ? node.path.replace(/[^/\\]+\.md$/i, () => cleanNextTitle + '.md') : cleanNextTitle + '.md';
    node.rawContent = setLeadingTitle(node.rawContent || '', cleanNextTitle);
    node.content = getBodyAfterMeta(node.rawContent || '');

    state.nodes.forEach((card) => {
      if (!card || card.id === node.id) return;
      const before = card.rawContent || '';
      const after = renameReferences(before, node.id, oldTitle, cleanNextTitle, uniqueTitle);
      if (after !== before) {
        card.rawContent = after;
        card.content = getBodyAfterMeta(after);
        card.links = extractInternalLinks(after);
        card.refCount = card.links.length;
        card.group = computeGroup(card);
        scheduleFirebaseCardSave(card, 120);
      }
    });

    node.links = extractInternalLinks(node.rawContent || '');
    node.refCount = node.links.length;
    rebuildLinkState();
    return true;
  }
  function updateDetailField(nodeId, field, value) {
    if (session.recoveryBusy) return;
    let node = state.nodeMap.get(nodeId);
    if (!node || node.localPreview || !session.firebaseLibraryLoaded || session.layoutStorageKey !== session.firebaseLayoutKey) return;
    if (field === 'derivation') {
      const { sourceId, targetId, remove } = value || {};
      const source = state.nodeMap.get(sourceId);
      const target = state.nodeMap.get(targetId);
      if (!source || source.localPreview || sourceId === targetId ||
          (nodeId !== sourceId && nodeId !== targetId) ||
          (!remove && (!target || target.localPreview))) return;
      const next = editDerivation(source.rawContent || '', targetId, !!remove);
      if (next === source.rawContent) return;
      source.rawContent = next;
      rebuildLinkState();
      // Do not rearrange the map here: use the existing force model and positions.
      applyFiltersAndRender();
      updateStats();
      scheduleFirebaseCardSave(source, 0);
      refreshOpenEditors();
      return;
    }
    let rawValue = String(value ?? '').trim();
    if (field === 'noteCreatedAt' && rawValue) rawValue = parseCardTime(rawValue).value;
    if (field === 'title' && rawValue === node.title) return;
    if (field === 'type' && rawValue === node.type) return;
    if (field === 'status' && rawValue === (node.done ? '已確認' : '待確認')) return;
    if (field === 'noteCreatedAt' && rawValue === (parseMetaValue(node.rawContent, field) || parseMetaValue(node.rawContent, 'createdAt') || ''))
      return;
    let shouldRerenderDetail = false;
    let shouldReapplyGraph = false;
    if (field === 'id') {
      return;
    } else if (field === 'title') {
      if (!rawValue) return;
      const changed = renameCardTitleAndReferences(node, rawValue);
      shouldRerenderDetail = changed;
      shouldReapplyGraph = changed;
    } else if (field === 'type') {
      node.type = rawValue || 'concept';
      node.rawContent = setMetaValue(node.rawContent || '', 'type', getTypeLabelByKey(node.type));
      arrangeLocalGraph(node, { reason:'type' });
    } else if (field === 'groups') {
      const paths = [...new Set((Array.isArray(value) ? value : rawValue.split(/[；;]/)).map(cleanGroupPath).filter(Boolean))];
      if (
        JSON.stringify(paths) === JSON.stringify(cardGroupPaths(node)) &&
        parseMetaValue(node.rawContent || '', 'groups')
      )
        return;
      const previous = cardGroupPaths(node);
      node.rawContent = writeGroupPaths(node, paths);
      if (paths.length !== previous.length || paths.some(path => !previous.includes(path)))
        arrangeLocalGraph(node, { reason:'groups' });
      shouldReapplyGraph = true;
    } else if (field === 'content') {
      const previousOutgoingIds = new Set(node.outgoing);
      const previousLinks = JSON.stringify(node.links || []);
      const previousTitle = node.title;
      const previousRaw = node.rawContent;
      node.rawContent = setBodyContent(node.rawContent || '', node.title, value);
      node.title = extractTitle(node.rawContent || '', node.id) || node.title || '未命名卡片';
      node.links = extractInternalLinks(node.rawContent || '');
      node.refCount = node.links.length;
      if (node.rawContent === previousRaw) return;
      if (previousLinks === JSON.stringify(node.links) && previousTitle === node.title) {
        node.content = getBodyAfterMeta(node.rawContent || '');
        if (state.searchQuery.trim()) applyFiltersAndRender();
        scheduleFirebaseCardSave(node);
        return;
      }
      if (previousTitle === node.title) updateOutgoingLinks(node);
      else rebuildLinkState();
      const outgoingIds = new Set(node.outgoing);
      const addedLinks = [...outgoingIds].filter((id) => !previousOutgoingIds.has(id));
      const removedLinks = [...previousOutgoingIds].filter((id) => !outgoingIds.has(id));
      if (addedLinks.length || removedLinks.length) {
        arrangeLocalGraph(node, { reason:'links', addedLinks, affectedLinks: [...addedLinks, ...removedLinks] });
      }
      // 內容新增/移除 [[卡片連結]] 後，必須重新套用目前模式與篩選，
      // 讓 state.activeLinks / activeVisibleLinkKeys 同步更新，連線才會立即出現在地圖上。
      shouldReapplyGraph = true;
    } else if (field === 'noteCreatedAt') {
      node.rawContent = setMetaValue(node.rawContent || '', 'noteCreatedAt', rawValue);
      node.rawContent = setMetaValue(node.rawContent || '', 'createdAt', rawValue);
    } else if (field === 'status') {
      node.done = rawValue === '已確認';
      node.rawContent = setMetaValue(node.rawContent || '', 'status', rawValue);
    }
    node.content = getBodyAfterMeta(node.rawContent || '');
    node.group = computeGroup(node);
    state.visibleLinks = getVisibleLinks(state.links, state.nodeMap);
    updateGroups();
    if (shouldReapplyGraph) {
      applyFiltersAndRender();
    } else {
      renderGraph();
    }
    updateStats();
    scheduleFirebaseCardSave(node, field === 'groups' ? 0 : undefined);
    if (field === 'groups' || field === 'noteCreatedAt') refreshOpenEditors();
    if (shouldRerenderDetail) renderDetail(node.id);
  }

  async function deleteCard(nodeId) {
    const node = state.nodeMap.get(nodeId);
    if (!node) return;
    if (session.recoveryBusy) return;
    if (!session.firebaseLibraryLoaded || session.layoutStorageKey !== session.firebaseLayoutKey) {
      alert('請先載入 Firebase 卡片庫，再執行雲端刪除。');
      return;
    }
    const confirmed = confirm(`確定將「${node.title || node.id}」移至垃圾桶？備份成功後才會移除原卡。`);
    if (!confirmed) return;

    const key = escapeFirebaseKey(node.firebaseKey || node.id);
    if (pendingCardSaves.has(key)) {
      alert('此卡片仍有未確認的儲存，請先完成儲存再刪除。');
      return;
    }

    let moved;
    try {
      if (!node.firebaseOriginal) throw Error('尚未取得已確認的雲端版本，請重新載入。');
      moved = await withRecoveryLock(() =>
        moveToTrash(
          getFirebaseDatabase(),
          FIREBASE_CARDS_PATH,
          trashPath,
          key,
          node.firebaseOriginal,
          hasPosition(node) ? [node.x, node.y] : null,
        ),
      );
    } catch (error) {
      console.error('刪除 Firebase 卡片失敗：', error);
      alert(`刪除卡片時發生錯誤：${error?.message || error}`);
      return;
    }

    removeCard(state, node.id);
    getWorkspaceController().previewCache.delete(node.id);
    refreshOpenEditors();
    saveLayout([], node);
    state.links = state.links.filter((link) => sourceId(link) !== node.id && targetId(link) !== node.id);
    state.visibleLinks = getVisibleLinks(state.links, state.nodeMap);

    if (state.selectedNodeId === node.id) state.selectedNodeId = null;
    if (state.centerNodeId === node.id) state.centerNodeId = null;
    if (state.localGraphRootId === node.id) {
      state.localGraphRootId = null;
      state.currentMode = 'global';
    }

    rebuildLinkState();
    updateGroups();
    applyFiltersAndRender();
    updateStats();
    updateCenterChip();
    hideTooltip();
    getWorkspaceController().windowManager?.close(node.id);
    for (const key of ['recent', 'edited', 'favorites', 'history'])
      getWorkspaceController().workspace[key] = getWorkspaceController().workspace[key].filter(
        (id) => id !== node.id,
      );
    getWorkspaceController().workspace.cursor = getWorkspaceController().workspace.history.length - 1;
    if (getWorkspaceController().workspace.active === node.id) getWorkspaceController().workspace.active = null;
    if (getWorkspaceController().previewId === node.id) {
      getWorkspaceController().previewId = null;
      getWorkspaceController().workspace.preview = null;
      els.detailPanel.innerHTML = '<div class="empty">卡片已移至垃圾桶。</div>';
    }
    graphSelection.delete(node.id);
    refreshGraphSelection();
    renderWorkspace();
    persistWorkspace();
    alert(
      moved.marked
        ? '卡片已移至垃圾桶，可於設定面板復原。'
        : '卡片已移除，備份仍保留；垃圾桶狀態標記更新失敗。',
    );
  }

  return { createCardAtGraphPoint, rebuildLinkState, updateDetailField, deleteCard };
}
