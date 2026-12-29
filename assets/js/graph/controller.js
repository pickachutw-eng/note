import { mountGroups } from '../ui/group-picker.js';
import { ungroupedColor } from './group-colors.js';
import { initializeGraphView } from './view.js';
import { state } from '../state.js';
import { els } from '../dom.js';
import { setupGraphContextMenuNativeListenersModule } from './gestures.js';
import { sourceId, targetId, createCardIndex } from '../core/card-index.js';
import { createConceptRepelForce as makeConceptRepelForce, applyTypeDynamics } from './forces.js';
import {
  hasPosition,
  buildLocalGraph as selectLocalGraph,
  buildDisplayLinks,
} from './graph-model.js';
import { arrangeWholeGraph as runWholeLayout, arrangeLocalGraph as runLocalLayout } from './layout.js';
import { getLinkEndpoints as linkEndpoints, getArrowPoints as arrowPoints } from './geometry.js';
import { renderGraphModule } from './render.js';
import { assignMissingPositions, createLayoutUndo } from './structural-layout.js';
import { createMinimap } from './minimap.js';
export function createGraphController({
  rememberGraphView,
  createCardAtGraphPoint,
  session,
  updateDetailField,
  cardGroupPaths,
  parseMetaValue,
  scheduleDetailContentHeightAdjust,
  canSync,
  prepareGroups,
  selectNode,
  getWorkspaceController,
  renderCardPreview,
}) {
  function initGraph() {
    initializeGraphView({
      d3,
      state,
      resizeGraph,
      showMinimap,
      hideMinimapSoon,
      rememberGraphView,
      updateMinimapViewport,
    });
    setupGraphContextMenuNativeListeners();
    document.getElementById('undoLayoutBtn')?.addEventListener('click', undoLayout);
    document.addEventListener('pointerdown', handleGlobalPointerDownForGraphMenu);
    document.addEventListener('contextmenu', handleGlobalContextMenuForGraphMenu, true);
    document.addEventListener('keydown', handleGlobalKeydownForGraphMenu);
    els.newCardFromMapBtn?.addEventListener('click', async () => {
      const point = state.rightClickMenu.point;
      hideGraphContextMenu();
      if (point) await createCardAtGraphPoint(point);
    });
    window.addEventListener('resize', handleResize);
  }

  function setupGraphContextMenuNativeListeners() {
    return setupGraphContextMenuNativeListenersModule({
      state,
      d3,
      graphSelection,
      refreshGraphSelection,
      hideTooltip,
      hideGraphContextMenu,
      getGraphPointFromClient,
      showGraphContextMenu,
    });
  }

  function getGraphPointFromClient(event) {
    const svgNode = state.svg?.node?.();
    if (!svgNode) return { x: state.width / 2, y: state.height / 2 };
    const rect = svgNode.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    return screenToGraphPoint(x, y);
  }

  function screenToGraphPoint(x, y) {
    const transform = d3.zoomTransform(state.svg.node());
    const [gx, gy] = transform.invert([x, y]);
    return { x: gx, y: gy };
  }

  function showGraphContextMenu(event, graphPoint) {
    if (!els.graphContextMenu || !els.newCardFromMapBtn) return;
    const wrap = document.getElementById('graphWrap');
    const rect = wrap.getBoundingClientRect();
    const menu = els.graphContextMenu;
    menu.querySelector('[data-create-group]')?.remove();
    if (graphSelection.size && !session.recoveryBusy) {
      const host = document.createElement('div');
      host.dataset.createGroup = '1';
      menu.append(host);
      const button=document.createElement('button');
      button.type='button';button.textContent='加入群組';
      host.append(button);
      button.onclick=()=>{
        const selected=[...graphSelection].map(id=>state.nodeMap.get(id)).filter(Boolean);
        hideGraphContextMenu();
        if(!selected.length)return;
        const dialog=document.createElement('dialog');
        dialog.className='recovery-dialog graph-group-dialog';
        dialog.style.cssText='box-sizing:border-box;width:min(420px,calc(100vw - 32px));max-height:80vh;overflow:auto';
        const header=document.createElement('header');
        header.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:12px';
        const title=document.createElement('h2');title.textContent='加入群組';
        const close=document.createElement('button');close.type='button';close.textContent='✕';close.setAttribute('aria-label','關閉');close.onclick=()=>dialog.close();
        header.append(title,close);
        const hint=document.createElement('p');hint.textContent='將群組加入 '+selected.length+' 張卡片';
        const picker=document.createElement('div');
        const footer=document.createElement('div');footer.style.cssText='display:flex;justify-content:flex-end;gap:8px;margin-top:16px';
        const apply=document.createElement('button');apply.type='button';apply.textContent='確認加入';apply.disabled=true;
        let paths=[];
        footer.append(apply);dialog.append(header,hint,picker,footer);
        document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});
        mountGroups(picker,{
          read:()=>paths,
          catalog:()=>state.groupCatalog||{paths:[]},
          write:next=>{paths=next;apply.disabled=!paths.length;}
        });
        apply.onclick=()=>{
          if(session.recoveryBusy||!paths.length)return;
          for(const n of selected)if(state.nodeMap.get(n.id)===n)
            updateDetailField(n.id,'groups',[...paths,...cardGroupPaths(n).filter(p=>!paths.includes(p))]);
          dialog.close();
        };
        dialog.showModal();
        picker.querySelector('.group-add')?.click();
      };
    }
    menu.classList.remove('hidden');
    menu.setAttribute('aria-hidden', 'false');
    const menuW = menu.offsetWidth || 132;
    const menuH = menu.offsetHeight || 46;
    const left = Math.min(Math.max(event.clientX - rect.left, 8), Math.max(8, rect.width - menuW - 8));
    const top = Math.min(Math.max(event.clientY - rect.top, 8), Math.max(8, rect.height - menuH - 8));
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    state.rightClickMenu.point = graphPoint;
  }

  function hideGraphContextMenu() {
    if (!els.graphContextMenu) return;
    els.graphContextMenu.querySelector('[data-create-group]')?.remove();
    els.graphContextMenu.classList.add('hidden');
    els.graphContextMenu.setAttribute('aria-hidden', 'true');
  }

  function handleGlobalPointerDownForGraphMenu(event) {
    if (!els.graphContextMenu || els.graphContextMenu.classList.contains('hidden')) return;
    if (els.graphContextMenu.contains(event.target)) return;
    hideGraphContextMenu();
  }

  function handleGlobalContextMenuForGraphMenu(event) {
    if (!els.graphContextMenu || els.graphContextMenu.classList.contains('hidden')) return;
    if (els.graphContextMenu.contains(event.target)) return;
    if (document.getElementById('graphWrap')?.contains(event.target)) return;
    hideGraphContextMenu();
  }

  function handleGlobalKeydownForGraphMenu(event) {
    if (event.key === 'Escape') hideGraphContextMenu();
  }

  function handleResize() {
    resizeGraph();
    scheduleDetailContentHeightAdjust();
  }

  function resizeGraph() {
    const wrap = document.getElementById('graphWrap');
    state.width = wrap.clientWidth;
    state.height = wrap.clientHeight;
    state.svg.attr('viewBox', `0 0 ${state.width} ${state.height}`);
  }

  function getVisibleLinks(links, nodeMap) {
    // 只有問題卡隱藏連線；其他卡片照常顯示由 [[其他卡片]] 建立的連線
    return links.filter((link) => {
      const s = nodeMap.get(sourceId(link));
      const t = nodeMap.get(targetId(link));
      return link.kind === 'derivation' || (s?.type !== 'question' && t?.type !== 'question');
    });
  }

  function getAllNeighborCount(node) {
    return node.neighbors && node.neighbors.size
      ? node.neighbors.size
      : (node.refCount || 0) + (node.citeCount || 0);
  }

  function getNodeRadiusByType(node) {
    const degree = getAllNeighborCount(node);

    if (node.type === 'judgment') {
      // 用明確級距拉開差異，避免多連線判斷卡仍然看起來差不多大
      if (degree >= 12) return 42;
      if (degree >= 9) return 36;
      if (degree >= 6) return 30;
      if (degree >= 4) return 24;
      if (degree >= 2) return 18;
      return 14;
    }

    switch (node.type) {
      case 'concept':
        return 20 + Math.min(16, degree * 1.4);
      case 'question':
        return 15 + Math.min(12, degree * 1.1);
      case 'source':
        // 資料卡維持較輕的視覺權重，但放大到足以穩定顯示標題。
        if (degree >= 12) return 28;
        if (degree >= 9) return 25;
        if (degree >= 6) return 22;
        if (degree >= 4) return 19;
        if (degree >= 2) return 16;
        return 14;
      default:
        return 12 + Math.min(14, degree * 1.2);
    }
  }

  function getNodeStrokeWidth(node) {
    if (node.type === 'judgment') return 3.2;
    if (node.type === 'question') return 2.2;
    if (node.type === 'source') return 1;
    return 1.4;
  }

  function getNodeOpacity(node) {
    if (node.type === 'source') return 0.58;
    return 1;
  }

  function getNodeSymbolPath(node) {
    const r = getNodeRadiusByType(node);
    if (node.type === 'question') {
      return `M 0 ${-r} L ${r} 0 L 0 ${r} L ${-r} 0 Z`;
    }
    if (node.type === 'judgment') {
      return `M ${-r} ${-r} L ${r} ${-r} L ${r} ${r} L ${-r} ${r} Z`;
    }
    return null;
  }

  function createConceptRepelForce() {
    return makeConceptRepelForce(d3, getNodeRadiusByType);
  }

  const layoutUndo = createLayoutUndo();
  function refreshUndoButton() {
    const button = document.getElementById('undoLayoutBtn');
    if (button) button.disabled = !layoutUndo.available(session.layoutStorageKey);
  }
  function undoLayout() {
    if (session.recoveryBusy || session.syncBusy || session.syncSuspended) return;
    // Finish an in-flight drag before restoring the latest completed action.
    renderGraph();
    const changed = layoutUndo.restore(session.layoutStorageKey,state.nodeMap);
    refreshUndoButton();
    if (changed.length) { saveLayout(changed, null, { recordUndo:false }); renderGraph(); }
  }
  let layoutCacheKey = null,
    layoutCacheRaw = null,
    layoutCache = null;
  function readLayout() {
    if (!session.layoutStorageKey) return new Map();
    try {
      const raw = localStorage.getItem(session.layoutStorageKey) || '{}';
      if (layoutCacheKey !== session.layoutStorageKey || layoutCacheRaw !== raw || !layoutCache) {
        layoutCache = new Map(Object.entries(JSON.parse(raw)));
        layoutCacheKey = session.layoutStorageKey;
        layoutCacheRaw = raw;
      }
      return layoutCache;
    } catch (error) {
      return new Map();
    }
  }

  function layoutId(node) {
    return session.layoutStorageKey === session.firebaseLayoutKey ? node.firebaseKey : node.id;
  }

  function saveLayout(nodes, removedNode = null, { recordUndo = true } = {}) {
    if (!session.layoutStorageKey) return;
    try {
      const positions = readLayout();
      if (session.syncApplying) { layoutUndo.clear(); refreshUndoButton(); }
      if (recordUndo && !session.syncApplying && !removedNode) {
        layoutUndo.capture(session.layoutStorageKey,nodes,node=>positions.get(layoutId(node)) ?? node.firebaseOriginal?.noteLayout);
        refreshUndoButton();
      }
      if (removedNode) positions.delete(layoutId(removedNode));
      for (const node of nodes) {
        if (hasPosition(node)) positions.set(layoutId(node), [node.x, node.y]);
      }
      const raw = JSON.stringify(Object.fromEntries(positions));
      localStorage.setItem(session.layoutStorageKey, raw);
      layoutCacheKey = session.layoutStorageKey;
      layoutCacheRaw = raw;
      layoutCache = positions;
    } catch (error) {
      console.warn('無法儲存卡片地圖位置', error);
    }
    if (canSync()) {
      if (removedNode) session.metadataSync.stage('positions', String(layoutId(removedNode)), null);
      for (const node of nodes)
        if (hasPosition(node))
          session.metadataSync.stage('positions', String(layoutId(node)), [node.x, node.y]);
      session.metadataSync.commitStages();
    }
  }

  function layoutRadius(node) {
    const scale = node.type === 'concept' ? state.force.collisionScale * 1.25 : state.force.collisionScale;
    return getNodeRadius(node) * scale;
  }

  function arrangeWholeGraph() {
    return runWholeLayout({
      state,
      d3,
      resolveLinksToActiveNodes,
      layoutRadius,
      createConceptRepelForce,
      applyTypeDynamics,
      saveLayout,
    });
  }

  function arrangeLocalGraph(node, options) {
    return runLocalLayout({ state, layoutRadius, saveLayout, groupPaths:cardGroupPaths }, node, options);
  }

  function restoreGraphLayout() {
    layoutUndo.clear(); refreshUndoButton();
    const saved = readLayout();
    for (const node of state.nodes) {
      const position = saved.get(layoutId(node)) ?? node.firebaseOriginal?.noteLayout;
      if (Array.isArray(position) && position.length === 2 && position.every(Number.isFinite)) [node.x,node.y] = position;
    }
    assignMissingPositions({ nodes:state.nodes, radius:layoutRadius, groupPaths:cardGroupPaths, linkDistance:state.force.linkDistance });
    // Store initial baselines including imported coordinates; never create an undo entry on load.
    saveLayout(state.nodes, null, { recordUndo:false });
  }

  function updateGraphGeometry() {
    state.gNodes.selectAll('g.node').attr('transform',n=>`translate(${n.x},${n.y})`);
    state.gLinks.selectAll('line.link-line').each(function(d){
      const p=getLinkEndpoints(d);
      d3.select(this).attr('x1',p.x1).attr('y1',p.y1).attr('x2',p.x2).attr('y2',p.y2);
    });
    state.gArrows.selectAll('polygon.arrowhead-shape').attr('points',getArrowPoints);
    updateMinimapViewport();
  }

  function computeGroup(node) {
    return cardGroupPaths(node)[0] || '';
  }

  function updateGroups() {
    state.nodes.forEach((node) => {
      node.group = computeGroup(node);
    });
  }

  function updateStats() {
    const groups = new Set(state.nodes.flatMap(cardGroupPaths));
    els.statNodes.textContent = String(state.nodes.length);
    els.statLinks.textContent = String((state.visibleLinks || state.links).length);
    els.statGroups.textContent = String(groups.size);
  }

  function getNodeRadius(node) {
    return getNodeRadiusByType(node);
  }

  let colorFor = () => ungroupedColor;
  function getNodeColor(node) {
    if (state.groupMode === 'none') return 'var(--node)';
    if (state.groupMode === 'tag') return node.tags?.[0] ? state.colorScale(node.tags[0]) : ungroupedColor;
    return colorFor(node.group);
  }

  function buildLocalGraph(rootId, depth = 1) {
    return selectLocalGraph(state, rootId, depth);
  }

  const cardIndex = createCardIndex();
  function refreshExactCardIndex() {
    cardIndex.refresh(state.nodes);
  }
  function resolveInternalCardTarget(target) {
    return cardIndex.resolve(target);
  }

  function getLinkEndpoints(d) {
    return linkEndpoints(d, getNodeRadius);
  }
  function getArrowPoints(d) {
    return arrowPoints(d, getNodeRadius);
  }

  function applyFiltersAndRender() {
    updateGroups();
    let baseNodes = state.nodes;
    let baseLinks = state.links;

    if (state.currentMode === 'local' && state.localGraphRootId) {
      const depth = Number(els.localDepth.value);
      const local = buildLocalGraph(state.localGraphRootId, depth);
      baseNodes = local.nodes;
      baseLinks = local.links;
    }

    const q = state.searchQuery.trim().toLowerCase();
    let finalNodes = baseNodes;
    let finalLinks = baseLinks;
    let finalVisibleLinks = getVisibleLinks(baseLinks, state.nodeMap);

    if (q && state.filterMode === 'filter') {
      const matchedIds = new Set();
      baseNodes.forEach((node) => {
        if (matchesQuery(node, q)) {
          matchedIds.add(node.id);
          node.neighbors.forEach((n) => matchedIds.add(n));
        }
      });
      finalNodes = baseNodes.filter((n) => matchedIds.has(n.id));
      finalLinks = baseLinks.filter((l) => matchedIds.has(sourceId(l)) && matchedIds.has(targetId(l)));
      finalVisibleLinks = getVisibleLinks(finalLinks, state.nodeMap);
    }

    // 保留原始 node 物件，讓全域圖計算出的 x/y 座標可被鄰近網路沿用。
    state.activeNodes = finalNodes;
    state.activeLinks = finalLinks;
    state.activeVisibleLinkKeys = new Set(finalVisibleLinks.map((l) => JSON.stringify([l.kind || "internal", sourceId(l), targetId(l)])));

    renderGraph();
    updateModeChip();
    updateCenterChip();
  }

  const searchCache = new WeakMap();
  function matchesQuery(node, q) {
    const tags = (node.tags || []).join(' ');
    let cached = searchCache.get(node);
    if (
      !cached ||
      cached.title !== node.title ||
      cached.content !== node.content ||
      cached.folder !== node.folder ||
      cached.tags !== tags
    ) {
      cached = {
        title: node.title,
        content: node.content,
        folder: node.folder,
        tags,
        text: [node.title, node.content, node.folder, tags].join(' ').toLowerCase(),
      };
      searchCache.set(node, cached);
    }
    return cached.text.includes(q) || cardGroupPaths(node).some((p) => p.toLowerCase().includes(q));
  }

  function nodeIsHighlighted(node) {
    if (!state.searchQuery.trim()) return true;
    return matchesQuery(node, state.searchQuery.trim().toLowerCase());
  }

  function resolveLinksToActiveNodes(links, activeNodeMap) {
    return links
      .map((link) => {
        const s = activeNodeMap.get(sourceId(link));
        const t = activeNodeMap.get(targetId(link));
        if (!s || !t) return null;
        return { ...link, source: s, target: t };
      })
      .filter(Boolean);
  }

  const graphSelection = new Set();

  function refreshGraphSelection() {
    state.gNodes.selectAll('g.node').classed('multi-selected', (d) => graphSelection.has(d.id));
  }
  function initGraphTools() {
    refreshGraphSelection();
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        graphSelection.clear();
        refreshGraphSelection();
      }
    });
  }

  function renderGraph() {
    const view = prepareGroups();
    colorFor = view.colorFor;
    renderGraphModule({
      state,
      d3,
      getVisibleLinks,
      sourceId,
      targetId,
      resolveLinksToActiveNodes,
      buildDisplayLinks,
      getLinkEndpoints,
      getArrowPoints,
      renderSpatialGroups: view.draw,
      graphSelection,
      saveLayout,
      renderGraph,
      layoutRadius,
      groupPaths:cardGroupPaths,
      getNodeSymbolPath,
      getNodeRadius,
      nodeIsHighlighted,
      getNodeColor,
      getNodeOpacity,
      getNodeStrokeWidth,
      refreshGraphSelection,
      selectNode,
      showTooltip,
      hideTooltip,
      truncateLabel,
      updateMinimapViewport,
    });
    if (state.minimap.visible) {
      captureGlobalSnapshot();
      renderMinimapSnapshot();
    }
  }

  const { captureGlobalSnapshot, renderMinimapSnapshot, updateMinimapViewport, showMinimap, hideMinimapSoon } =
    createMinimap({ state, els, d3, getNodeRadius, getNodeColor, getNodeOpacity, sourceId, targetId });

  function truncateLabel(text, radius) {
    const max = radius > 18 ? 12 : radius > 12 ? 8 : 5;
    return text.length > max ? text.slice(0, max) + '…' : text;
  }

  function focusNode(nodeId) {
    const node = state.activeNodes.find((n) => n.id === nodeId);
    if (!node || !Number.isFinite(node.x) || !Number.isFinite(node.y)) return;
    const t = d3.zoomTransform(state.svg.node());
    const scale = Math.max(0.7, t.k);
    const x = state.width / 2 - node.x * scale;
    const y = state.height / 2 - node.y * scale;
    state.svg
      .transition()
      .duration(420)
      .call(state.zoom.transform, d3.zoomIdentity.translate(x, y).scale(scale))
      .on('end.syncView', () => rememberGraphView());
  }

  function updateCenterChip() {
    if (!els.centerChip) return;
    els.centerChip.textContent = `區域中心：${state.centerNodeId || '未設定'}`;
  }

  function updateModeChip() {
    const isLocal = state.currentMode === 'local';
    const root = state.localGraphRootId ? state.nodeMap.get(state.localGraphRootId) : null;
    const label = isLocal
      ? `目前：鄰近網路（${root?.title || state.localGraphRootId || '-'}）`
      : '目前：全域圖';
    if (els.modeChipText) {
      els.modeChipText.textContent = label;
    } else if (els.modeChip) {
      els.modeChip.textContent = label;
    }
    if (els.graphModeSwitch) {
      els.graphModeSwitch.checked = isLocal;
    }
  }

  function setGraphMode(mode, rootId = state.selectedNodeId) {
    if (mode === 'local') {
      const nextRootId = rootId || state.selectedNodeId || state.localGraphRootId;
      if (!nextRootId || !state.nodeMap.has(nextRootId)) {
        if (els.graphModeSwitch) els.graphModeSwitch.checked = false;
        return;
      }
      state.currentMode = 'local';
      state.localGraphRootId = nextRootId;
    } else {
      state.currentMode = 'global';
      state.localGraphRootId = null;
    }
    applyFiltersAndRender();
    rememberGraphView();
  }

  function showTooltip(event, d) {
    clearTimeout(getWorkspaceController().previewTimer);
    if (!d || getWorkspaceController().previewId === d.id) return;
    const id = d.id;
    getWorkspaceController().previewTimer = setTimeout(() => {
      getWorkspaceController().previewTimer = null;
      renderCardPreview(id);
    }, 200);
  }
  function hideTooltip() {
    clearTimeout(getWorkspaceController().previewTimer);
    getWorkspaceController().previewTimer = null;
    els.tooltip?.classList.remove('show');
  }
  function syncLocalDepthInputs(fromRange = true) {
    const value = fromRange ? els.localDepth.value : els.localDepthValue.value;
    els.localDepth.value = value;
    els.localDepthValue.value = value;
  }

  function applyForceSettings() {
    state.force.charge = Number(els.chargeRange.value);
    state.force.linkDistance = Number(els.linkDistanceRange.value);
    state.force.centerStrength = Number(els.centerForceRange.value);
    state.force.collisionScale = Number(els.collisionRange.value);
    arrangeWholeGraph();
    applyFiltersAndRender();
  }

  function resetForceSettings() {
    state.force = { charge: -180, linkDistance: 90, centerStrength: 0.08, collisionScale: 1.6 };
    els.chargeRange.value = state.force.charge;
    els.linkDistanceRange.value = state.force.linkDistance;
    els.centerForceRange.value = state.force.centerStrength;
    els.collisionRange.value = state.force.collisionScale;
    arrangeWholeGraph();
    applyFiltersAndRender();
  }

  return {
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
  };
}
