import {imageRefs} from '../exchange/schema.js';
import { escapeRegExp } from './card-fields.js';
import { makeTimestampId, escapeFirebaseKey } from '../data/firebase.js';
import { state } from '../state.js';
import { createCardModel } from './card-model.js';
import { addCard, removeCard } from './card-store.js';
import { els } from '../dom.js';
import {
  rebuildLinkState as rebuildGraphLinks,
  updateOutgoingLinks as updateGraphLinks,
} from './link-engine.js';
import { normalizeTitle, extractInternalLinks, sourceId, targetId } from './card-index.js';
import { moveToTrash } from '../card-recovery.js?v=1.3.7';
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
      'domain: \n' +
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
    node.group = computeGroup(node, state.groupMode);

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

  function replaceCardTitleReferences(content,oldTitle,newTitle){
    let start=0,out='';
    for(const ref of imageRefs(content)){
      out+=renameReferences(content.slice(start,ref.index),oldTitle,newTitle)+ref[0];
      start=ref.index+ref[0].length;
    }
    return out+renameReferences(content.slice(start),oldTitle,newTitle);
  }
  function renameReferences(content, oldTitle, newTitle) {
    let text = String(content || '').replace(/\r\n?/g, '\n');
    const oldName = normalizeTitle(oldTitle);
    const nextName = normalizeTitle(newTitle);
    if (!oldName || !nextName || oldName === nextName) return text;
    const oldEsc = escapeRegExp(oldName);
    const encodedOld = encodeURIComponent(oldName);
    const encodedOldEsc = escapeRegExp(encodedOld);
    const mdOld = oldName + '.md';
    const mdNew = nextName + '.md';
    const mdOldEsc = escapeRegExp(mdOld);

    text = text.replace(
      new RegExp('\\[\\[' + oldEsc + '(#[^\\]|]+)?(\\|[^\\]]+)?\\]\\]', 'g'),
      (_, anchor = '', alias = '') => '[[' + nextName + (anchor || '') + (alias || '') + ']]',
    );

    text = text.replace(
      /\[([^\]\n]+)\]\((<?[^()\n]+?\.md(?:#[^()\n]*?)?>?)(\s+"[^"\n]*")?\)/gi,
      (match, label, href, linkTitle = '') => {
        const angle = href.startsWith('<') && href.endsWith('>');
        const cleanHref = String(href || '')
          .replace(/^<|>$/g, '')
          .replace(/\\([()])/g, '$1');
        const [pathPart, hashPart = ''] = cleanHref.split('#');
        const parts = pathPart.split('/');
        const encodedFile = parts.pop() || '';
        let fileName;
        try {
          fileName = decodeURIComponent(encodedFile);
        } catch (_) {
          fileName = encodedFile;
        }
        if (normalizeTitle(fileName) !== oldName && normalizeTitle(fileName.replace(/\.md$/i, '')) !== oldName)
          return match;
        parts.push(encodeURIComponent(mdNew));
        const nextHref = parts.join('/') + (hashPart ? '#' + hashPart : '');
        return (
          '[' +
          (normalizeTitle(label) === oldName ? nextName : label) +
          '](' +
          (angle ? '<' + nextHref + '>' : nextHref) +
          linkTitle +
          ')'
        );
      },
    );

    text = text.replace(new RegExp('\\[' + mdOldEsc + '\\]', 'gi'), '[' + mdNew + ']');
    if (encodedOld && encodedOld !== oldName) {
      text = text.replace(new RegExp(encodedOldEsc + '\\.md', 'g'), encodeURIComponent(nextName) + '.md');
    }
    return text;
  }

  function renameCardTitleAndReferences(node, nextTitle) {
    if (!node) return false;
    const oldTitle = extractFirstMarkdownH1(node.rawContent || '') || node.title || node.id;
    const cleanNextTitle = normalizeTitle(nextTitle) || '未命名卡片';
    if (normalizeTitle(oldTitle) === cleanNextTitle) return false;

    node.title = cleanNextTitle;
    node.path = node.path ? node.path.replace(/[^/\\]+\.md$/i, cleanNextTitle + '.md') : cleanNextTitle + '.md';
    node.rawContent = setLeadingTitle(node.rawContent || '', cleanNextTitle);
    node.content = getBodyAfterMeta(node.rawContent || '');

    state.nodes.forEach((card) => {
      if (!card || card.id === node.id) return;
      const before = card.rawContent || '';
      const after = replaceCardTitleReferences(before, oldTitle, cleanNextTitle);
      if (after !== before) {
        card.rawContent = after;
        card.content = getBodyAfterMeta(after);
        card.links = extractInternalLinks(after);
        card.refCount = card.links.length;
        card.group = computeGroup(card, state.groupMode);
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
    if (!node) return;
    const rawValue = String(value ?? '').trim();
    if (field === 'title' && rawValue === node.title) return;
    if (field === 'type' && rawValue === node.type) return;
    if (field === 'status' && rawValue === (node.done ? '已確認' : '待確認')) return;
    if (['domain', 'noteCreatedAt'].includes(field) && rawValue === parseMetaValue(node.rawContent, field))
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
      arrangeLocalGraph(node);
    } else if (field === 'groups') {
      const paths = [
        ...new Set(
          rawValue
            .split(/[；;]/)
            .map((p) =>
              p
                .split('/')
                .map((x) => x.trim())
                .filter(Boolean)
                .join('/'),
            )
            .filter(Boolean),
        ),
      ];
      if (
        JSON.stringify(paths) === JSON.stringify(cardGroupPaths(node)) &&
        parseMetaValue(node.rawContent || '', 'groups')
      )
        return;
      node.rawContent = setMetaValue(node.rawContent || '', 'groups', JSON.stringify(paths));
      shouldReapplyGraph = true;
    } else if (field === 'domain') {
      node.folder = rawValue || node.folder || 'root';
      node.rawContent = setMetaValue(node.rawContent || '', 'domain', rawValue);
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
        arrangeLocalGraph(node, { addedLinks, affectedLinks: [...addedLinks, ...removedLinks] });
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
    node.group = computeGroup(node, state.groupMode);
    state.visibleLinks = getVisibleLinks(state.links, state.nodeMap);
    updateGroups();
    if (shouldReapplyGraph) {
      applyFiltersAndRender();
    } else {
      renderGraph();
    }
    updateStats();
    scheduleFirebaseCardSave(node);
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
