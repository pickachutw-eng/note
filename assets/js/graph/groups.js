import { createElasticDrag } from './elastic-layout.js';
import { cleanGroupPath, customColor, groupColor } from './group-colors.js';
import { state } from '../state.js';
import { hasPosition, visibleGroupEntries } from './graph-model.js';
export function createSpatialGroups({
  getVisiblePreviewId,
  parseMetaValue,
  session,
  updateDetailField,
  setMetaValue,
  scheduleFirebaseCardSave,
  renderGraph,
  refreshOpenEditors,
  layoutRadius,
  updateGraphGeometry,
  saveLayout,
}) {
  // Domain and folder are legacy metadata, never implicit group assignments.
  const groupPathCache = new WeakMap();
  function cardGroupPaths(node) {
    const raw = node.rawContent || '';
    const fallback = node.firebaseOriginal?.groups;
    const cached = groupPathCache.get(node);
    if (cached && cached.raw === raw && cached.fallback === fallback) return cached.paths;
    const stored = parseMetaValue(raw, 'groups');
    let values = fallback;
    if (stored) {
      try { values = JSON.parse(stored); } catch { values = stored; }
    }
    const list = Array.isArray(values) ? values : [values];
    const paths = [...new Set(list.map(cleanGroupPath).filter(Boolean))];
    groupPathCache.set(node, { raw, fallback, paths });
    return paths;
  }
  function buildGroupIndex(nodes = state.nodes) {
    const index = new Map();
    for (const node of nodes) {
      const paths = cardGroupPaths(node);
      const configs = readGroupConfigs(node);
      for (const path of paths) {
        const parts = path.split('/');
        for (let i = 1; i <= parts.length; i++) {
          const key = parts.slice(0, i).join('/');
          if (!index.has(key)) index.set(key, { members: new Set(), primary: [], owner: null, ownerId: null });
          const entry = index.get(key);
          entry.members.add(node);
          const config = Object.hasOwn(configs, key) && configs[key];
          if (!config || typeof config !== 'object') continue;
          // A legacy visibility-only entry must not hide another member's color.
          const chosen = !!customColor(entry.owner?.color);
          const candidate = !!customColor(config.color);
          if (entry.ownerId === null || (candidate !== chosen ? candidate : node.id < entry.ownerId)) {
            entry.owner = config;
            entry.ownerId = node.id;
          }
        }
      }
      if (paths[0]) index.get(paths[0]).primary.push(node);
    }
    return index;
  }
  function palette(index) {
    const overrides = new Map();
    for (const [key, entry] of index) {
      const color = customColor(entry.owner?.color);
      if (color) overrides.set(key, color);
    }
    return overrides;
  }

  // Build once per graph render, including off-screen nodes. The map, local
  // view, group outlines and minimap all use this same set of colors.
  let activeOverrides = new Map();
  let drawCurrentGroups;
  function refreshPreviewGroup() {
    if (!state.activeNodes.length) {
      drawCurrentGroups = null;
      state.gGroups?.selectAll('g.spatial-group').remove();
      return;
    }
    if (state.currentMode === 'global') drawCurrentGroups?.();
  }
  // Filters and zoom only change visible buckets. Invalidate the catalog on
  // membership, palette or recovered-card changes. A load replaces state.nodes.
  function libraryCatalog() {
    const previous = state.groupCatalog;
    if (previous?.nodes === state.nodes && previous.size === state.nodes.length) return previous;
    const index = buildGroupIndex();
    const overrides = palette(index);
    activeOverrides = overrides;
    const colors = new Map();
    function colorFor(key) {
      if (!colors.has(key)) colors.set(key, groupColor(key, overrides));
      return colors.get(key);
    }
    state.groupCatalog = {
      nodes: state.nodes, size: state.nodes.length, index,
      paths: [...index.keys()], colorFor, overrides,
    };
    return state.groupCatalog;
  }
  function prepareGroups() {
    finishGroupDrag();
    const { index, colorFor } = libraryCatalog();
    // Keep visible members indexed while hovering. Switching previews only
    // updates the group layer, without laying out or rebinding the graph.
    const buckets = new Map();
    for (const node of state.activeNodes) {
      const key = cardGroupPaths(node)[0];
      if (!key || !hasPosition(node) || index.get(key)?.owner?.visible === false) continue;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(node);
    }
    function draw() {
      const entries = visibleGroupEntries(buckets, state.currentMode, state.nodeMap.get(getVisiblePreviewId()));
      renderSpatialGroups(entries, index, colorFor, draw);
    }
    drawCurrentGroups = draw;
    return { colorFor, draw };
  }

  const groupConfigCache = new WeakMap();
  function readGroupConfigs(node) {
    const raw = node.rawContent || '';
    const cached = groupConfigCache.get(node);
    if (cached && cached.raw === raw) return { ...cached.config };
    let config = {};
    try {
      config = JSON.parse(parseMetaValue(raw, 'groupConfig')) || {};
    } catch (_) {}
    groupConfigCache.set(node, { raw, config });
    return { ...config };
  }
  // Carry current overrides onto a new member so it keeps the group color
  // even if the original members leave later. Automatic shades stay derived.
  function writeGroupPaths(node, paths) {
    state.groupCatalog = null;
    let raw = setMetaValue(node.rawContent || '', 'groups', JSON.stringify(paths));
    const configs = new Map(Object.entries(readGroupConfigs(node)));
    let changed = false;
    for (const path of paths) {
      const parts = path.split('/');
      for (let i = 1; i <= parts.length; i++) {
        const key = parts.slice(0, i).join('/');
        const color = activeOverrides.get(key);
        if (!color || configs.get(key)?.color === color) continue;
        configs.set(key, { ...configs.get(key), color });
        changed = true;
      }
    }
    if (changed) raw = setMetaValue(raw, 'groupConfig', JSON.stringify(Object.fromEntries(configs)));
    return raw;
  }

  function editSpatialGroup(path) {
    if (session.recoveryBusy) return;
    if (!session.firebaseLibraryLoaded || session.layoutStorageKey !== session.firebaseLayoutKey)
      return alert('請先載入 Firebase 卡片庫再編輯群組。本機預覽為唯讀。');
    const dialog = document.createElement('dialog');
    dialog.className = 'recovery-dialog spatial-group-dialog';
    const heading = document.createElement('h3');
    heading.textContent = '群組配色';
    const form = document.createElement('form');
    const { index, overrides } = libraryCatalog();
    const scope = document.createElement('select');
    scope.setAttribute('aria-label', '套用群組');
    const parts = path.split('/');
    for (let i = parts.length; i > 0; i--) {
      const key = parts.slice(0, i).join('/');
      scope.add(new Option(key, key));
    }
    const color = document.createElement('input');
    color.type = 'color';
    color.setAttribute('aria-label', '群組顏色');
    const help = document.createElement('div');
    help.className = 'hint';
    let automatic;
    function describe() {
      const count = index.get(scope.value)?.members.size || 0;
      help.textContent = (automatic ? '自動配色' : '自訂配色') + ' · ' + count +
        ' 張成員卡。下層沿用此色系，已自訂顏色的子群組會保留原色。';
    }
    function preview(reset = false) {
      automatic = reset || !overrides.has(scope.value);
      color.value = groupColor(scope.value, overrides, reset);
      describe();
    }
    scope.onchange = () => preview();
    color.oninput = color.onchange = () => { automatic = false; describe(); };
    preview();
    const actions = document.createElement('div');
    actions.className = 'spatial-group-actions';
    const button = (label, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.onclick = fn;
      return b;
    };
    const save = document.createElement('button');
    save.type = 'submit';
    save.textContent = '儲存';
    const dissolve = button('解散', () => {
      if (scope.value !== path || !confirm('移除群組歸屬，不刪除卡片？')) return;
      for (const n of state.nodes.filter((n) => cardGroupPaths(n).includes(path)))
        updateDetailField(n.id, 'groups', cardGroupPaths(n).filter((p) => p !== path));
      dialog.close();
    });
    scope.addEventListener('change', () => { dissolve.hidden = scope.value !== path; });
    actions.append(dissolve, button('恢復自動', () => preview(true)), button('取消', () => dialog.close()), save);
    form.append(scope, color, help, actions);
    dialog.append(heading, form);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const key = scope.value;
      if (session.recoveryBusy || !session.firebaseLibraryLoaded || session.layoutStorageKey !== session.firebaseLayoutKey) return;
      for (const n of index.get(key).members) {
        if (state.nodeMap.get(n.id) !== n) continue;
        const configs = readGroupConfigs(n);
        const existing = Object.hasOwn(configs, key) ? configs[key] : null;
        if (automatic ? !existing?.color : existing?.color === color.value) continue;
        const next = { ...existing };
        if (automatic) delete next.color;
        else next.color = color.value;
        const updated = { ...configs, [key]: next };
        if (!Object.keys(next).length) delete updated[key];
        n.rawContent = setMetaValue(n.rawContent, 'groupConfig', JSON.stringify(updated));
        scheduleFirebaseCardSave(n);
      }
      dialog.close();
      state.groupCatalog = null;
      renderGraph();
      refreshOpenEditors();
    });
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
    scope.focus();
  }
  let measure;
  function titleWidth(key) {
    if (!measure) {
      measure = document.createElement('canvas').getContext('2d');
      measure.font = '13px ' + getComputedStyle(document.body).fontFamily;
    }
    return Math.ceil(measure.measureText(key).width) + 26;
  }

  let groupDrag = null, groupFrame = 0;
  function finishGroupDrag() {
    if (groupFrame) cancelAnimationFrame(groupFrame);
    groupFrame=0;
    if (!groupDrag) return;
    const changed=groupDrag.changed().filter(n=>state.nodeMap.get(n.id)===n);
    groupDrag=null;
    if(changed.length)saveLayout(changed);
  }
  function renderSpatialGroups(entries, index, colorFor, draw) {
    const groups = entries.map(([key, members]) => {
      const x = d3.min(members, (n) => n.x - layoutRadius(n)) - 24;
      const y = d3.min(members, (n) => n.y - layoutRadius(n)) - 38;
      return {
        key,
        members,
        x,
        y,
        w: Math.max(titleWidth(key), d3.max(members, (n) => n.x + layoutRadius(n)) + 24 - x),
        h: d3.max(members, (n) => n.y + layoutRadius(n)) + 24 - y,
      };
    });
    const sel = state.gGroups
      .selectAll('g.spatial-group')
      .data(groups, (d) => d.key)
      .join((enter) => {
        const g = enter.append('g').attr('class', 'spatial-group');
        g.append('rect')
          .attr('rx', 18)
          .attr('pointer-events', 'none');
        g.append('text').attr('font-size', 13).attr('pointer-events', 'none');
        return g;
      });
    sel.select('text').on('contextmenu.group', (event, d) => {
      event.preventDefault();
      event.stopPropagation();
      editSpatialGroup(d.key);
    });
    sel
      .select('rect')
      .attr('fill', (d) => colorFor(d.key) + '18')
      .attr('stroke', (d) => colorFor(d.key) + '88')
      .attr('x', (d) => d.x)
      .attr('y', (d) => d.y)
      .attr('width', (d) => d.w)
      .attr('height', (d) => d.h);
    sel
      .select('text')
      .attr('x', (d) => d.x + 12)
      .attr('y', (d) => d.y + 18)
      .attr('fill', (d) => d3.interpolateRgb(colorFor(d.key), '#ffffff')(0.45))
      .text((d) => d.key)
      .attr('pointer-events', 'all')
      .style('cursor', 'move')
      .on('dblclick.group', (event, d) => {
        event.stopPropagation();
        editSpatialGroup(d.key);
      })
      .call(
        d3
          .drag()
          .on('start', (event,d) => {
            finishGroupDrag();
            const roots = (index.get(d.key)?.primary || []).filter(hasPosition);
            const nodes = [...new Set([...state.activeNodes,...roots])];
            groupDrag = createElasticDrag({ nodes, roots, radius:layoutRadius, groupPaths:cardGroupPaths });
          })
          .on('drag', (event) => {
            if(!groupDrag)return;
            groupDrag.translate(event.dx,event.dy);
            groupDrag.step();
            updateGraphGeometry();
            draw();
          })
          .on('end', () => {
            if(!groupDrag)return;
            if(!groupDrag.moved){finishGroupDrag();return;}
            let remaining=groupDrag.settleFrames;
            const settle=()=>{
              groupFrame=0;
              if(!groupDrag)return;
              groupDrag.step();updateGraphGeometry();draw();
              if(--remaining>0)groupFrame=requestAnimationFrame(settle);
              else {finishGroupDrag();renderGraph();}
            };
            groupFrame=requestAnimationFrame(settle);
          }),
      );
  }
  return { cardGroupPaths, writeGroupPaths, prepareGroups, refreshPreviewGroup };
}
