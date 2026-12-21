import { state } from '../state.js';
import { hasPosition } from './graph-model.js';
export function createSpatialGroups({
  parseMetaValue,
  session,
  updateDetailField,
  setMetaValue,
  scheduleFirebaseCardSave,
  renderGraph,
  layoutRadius,
  saveLayout,
}) {
  // Group paths are stored in card frontmatter; legacy domains remain readable.
  const groupPathCache = new WeakMap();
  function cardGroupPaths(node) {
    const raw = node.rawContent || '';
    const legacyDomain = node.firebaseOriginal?.domain;
    const cached = groupPathCache.get(node);
    if (cached && cached.raw === raw && cached.legacyDomain === legacyDomain) return cached.paths;
    const paths = parseCardGroupPaths(node);
    groupPathCache.set(node, { raw, legacyDomain, paths });
    return paths;
  }
  function parseCardGroupPaths(node) {
    const raw = node.rawContent || '';
    const stored = parseMetaValue(raw, 'groups');
    if (stored) {
      try {
        const paths = JSON.parse(stored);
        if (Array.isArray(paths)) return paths.filter((p) => typeof p === 'string' && p.trim());
      } catch (_) {}
    }
    const legacy = parseMetaValue(raw, 'domain') || node.firebaseOriginal?.domain || '';
    return legacy && legacy !== 'firebase' && legacy !== 'root' ? [legacy] : [];
  }
  function buildGroupIndex(nodes = state.nodes) {
    const index = new Map();
    for (const node of nodes) {
      const paths = cardGroupPaths(node);
      const explicit = !!parseMetaValue(node.rawContent || '', 'groups');
      const configs = readGroupConfigs(node);
      for (const path of paths) {
        const parts = path.split('/');
        for (let i = 1; i <= parts.length; i++) {
          const key = parts.slice(0, i).join('/');
          if (!index.has(key)) index.set(key, { members: new Set(), primary: [], legacy: false, owner: null });
          const entry = index.get(key);
          entry.members.add(node);
          if (key === path && !explicit) entry.legacy = true;
          if (entry.owner === null && configs[key]) entry.owner = configs[key];
        }
      }
      if (paths[0]) index.get(paths[0]).primary.push(node);
    }
    return index;
  }
  function groupConfig(path, index = buildGroupIndex()) {
    const entry = index.get(path);
    return { color: '#6496dc', visible: path.includes('/') || !entry?.legacy, ...entry?.owner };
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
  function allGroupPaths() {
    return [...buildGroupIndex().keys()].sort();
  }
  function editSpatialGroup(path, selected = []) {
    if (session.recoveryBusy) return;
    if (!session.firebaseLibraryLoaded || session.layoutStorageKey !== session.firebaseLayoutKey)
      return alert('請先載入 Firebase 卡片庫再編輯群組。本機預覽為唯讀。');
    const dialog = document.createElement('dialog');
    dialog.className = 'recovery-dialog spatial-group-dialog';
    const heading = document.createElement('h3');
    heading.textContent = path ? '編輯群組' : '建立／加入群組';
    const form = document.createElement('form');
    form.method = 'dialog';
    const name = document.createElement('input');
    name.placeholder = '群組名稱，例如 政治學/國際關係';
    name.value = path || '';
    name.required = true;
    name.setAttribute('aria-label', '群組名稱');
    const list = document.createElement('datalist');
    list.id = 'spatial-group-names';
    for (const p of allGroupPaths()) {
      const o = document.createElement('option');
      o.value = p;
      list.append(o);
    }
    name.setAttribute('list', list.id);
    const color = document.createElement('input');
    color.type = 'color';
    color.value = path ? groupConfig(path).color : '#6496dc';
    color.setAttribute('aria-label', '群組顏色');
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
    actions.append(
      button('取消', () => dialog.close()),
      save,
    );
    if (path) {
      name.readOnly = true;
      actions.prepend(
        button('解散', () => {
          if (!confirm('移除群組歸屬，不刪除卡片？')) return;
          for (const n of state.nodes.filter((n) => cardGroupPaths(n).includes(path)))
            updateDetailField(
              n.id,
              'groups',
              cardGroupPaths(n)
                .filter((p) => p !== path)
                .join('；'),
            );
          dialog.close();
        }),
      );
    }
    form.append(name, list, color, actions);
    dialog.append(heading, form);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const p = name.value
        .split('/')
        .map((x) => x.trim())
        .filter(Boolean)
        .join('/');
      if (!p || /[；;]/.test(p)) return;
      const members = path ? [...(buildGroupIndex().get(path)?.members || [])] : selected;
      if (!members.length) return;
      for (const n of members) {
        if (!path)
          updateDetailField(n.id, 'groups', [p, ...cardGroupPaths(n).filter((x) => x !== p)].join('；'));
        const configs = readGroupConfigs(n);
        configs[p] = { color: color.value, strength: 0, visible: true };
        n.rawContent = setMetaValue(n.rawContent, 'groupConfig', JSON.stringify(configs));
        scheduleFirebaseCardSave(n);
      }
      dialog.close();
      renderGraph();
    });
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
    name.focus();
  }
  function renderSpatialGroups(nodes) {
    const buckets = new Map();
    const index = buildGroupIndex();
    const configs = new Map();
    const configFor = (key) => {
      if (!configs.has(key)) configs.set(key, groupConfig(key, index));
      return configs.get(key);
    };
    for (const n of nodes) {
      const key = cardGroupPaths(n)[0];
      if (!key || !hasPosition(n) || !configFor(key).visible) continue;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(n);
    }
    const groups = [...buckets].map(([key, members]) => {
      const x = d3.min(members, (n) => n.x - layoutRadius(n)) - 24;
      const y = d3.min(members, (n) => n.y - layoutRadius(n)) - 38;
      return {
        key,
        members,
        x,
        y,
        w: d3.max(members, (n) => n.x + layoutRadius(n)) + 24 - x,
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
          .attr('fill', 'rgba(100,150,220,0.08)')
          .attr('stroke', 'rgba(140,180,240,0.35)')
          .attr('pointer-events', 'none');
        g.append('text').attr('fill', '#a9c8ef').attr('font-size', 13).attr('pointer-events', 'none');
        return g;
      });
    sel.select('text').on('contextmenu.group', (event, d) => {
      event.preventDefault();
      event.stopPropagation();
      editSpatialGroup(d.key);
    });
    sel
      .select('rect')
      .attr('fill', (d) => configFor(d.key).color + '18')
      .attr('stroke', (d) => configFor(d.key).color + '88')
      .attr('x', (d) => d.x)
      .attr('y', (d) => d.y)
      .attr('width', (d) => d.w)
      .attr('height', (d) => d.h);
    sel
      .select('text')
      .attr('x', (d) => d.x + 12)
      .attr('y', (d) => d.y + 18)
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
          .on('drag', (event, d) => {
            for (const n of index.get(d.key)?.primary || []) {
              n.x += event.dx;
              n.y += event.dy;
            }
            state.gNodes.selectAll('g.node').attr('transform', (n) => 'translate(' + n.x + ',' + n.y + ')');
            renderSpatialGroups(nodes);
          })
          .on('end', (event, d) => {
            saveLayout(index.get(d.key)?.primary || []);
            renderGraph();
          }),
      );
  }
  return { cardGroupPaths, renderSpatialGroups };
}
