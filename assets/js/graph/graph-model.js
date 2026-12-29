import { sourceId, targetId } from '../core/card-index.js';

// The global map follows the preview, not the selected editor or a secondary
// membership. In local mode all visible neighborhood groups remain available.
export function visibleGroupEntries(buckets, mode, preview) {
  if (mode === 'local') return [...buckets];
  const key = preview?.group;
  const members = key && buckets.get(key);
  return members && members.includes(preview) ? [[key, members]] : [];
}

export function buildLocalGraph(state, rootId, depth = 1) {
      if (!rootId || !state.nodeMap.has(rootId)) return { nodes: state.nodes, links: state.links };
      const visited = new Set([rootId]);
      const queue = [{ id: rootId, d: 0 }];
      while (queue.length) {
        const { id, d } = queue.shift();
        if (d >= depth) continue;
        const node = state.nodeMap.get(id);
        node.neighbors.forEach(nextId => {
          if (!visited.has(nextId)) {
            visited.add(nextId);
            queue.push({ id: nextId, d: d + 1 });
          }
        });
      }
      const nodes = state.nodes.filter(n => visited.has(n.id));
      const links = state.links.filter(l => visited.has(sourceId(l)) && visited.has(targetId(l)));
      return { nodes, links };
    }

// Reverse only the drawn reference arrows: a cited node supplies knowledge
// to the citing node. The stored source/target and reverse index stay unchanged.
export function buildDisplayLinks(visibleLinks, isLocalMode) {
  const display = [];
  const byDirection = new Map();
  const byPair = new Map();
  for (const link of visibleLinks) {
    const kind = link.kind === 'derivation' ? 'derivation' : 'internal';
    const source = kind === 'derivation' ? link.source : link.target;
    const target = kind === 'derivation' ? link.target : link.source;
    const s = sourceId({source}), t = targetId({target});
    const key = JSON.stringify([kind, s, t]);
    const reverseKey = JSON.stringify([kind, t, s]);
    if (byDirection.has(key)) continue;
    // Preserve the existing unarrowed mutual-reference convention.
    if (kind === 'internal' && byDirection.has(reverseKey)) {
      const prev = byDirection.get(reverseKey);
      prev.mutual = true;
      prev.showArrow = false;
      byDirection.set(key, prev);
      continue;
    }
    const item = {...link, source, target, kind, key, mutual:false, showArrow:true};
    byDirection.set(key, item);
    display.push(item);
    const pair = JSON.stringify([s,t].sort());
    if (!byPair.has(pair)) byPair.set(pair, []);
    byPair.get(pair).push(item);
  }
  // Offset parallel relation kinds (and reciprocal derivations) so neither
  // line obscures the other. Purely visual; force links remain untouched.
  for (const items of byPair.values()) {
    if (items.length < 2) continue;
    items.sort((a,b) => a.key.localeCompare(b.key));
    items.forEach((item, i) => {
      const sign = sourceId(item) < targetId(item) ? 1 : -1;
      item.parallelOffset = (i - (items.length - 1) / 2) * 8 * sign;
    });
  }
  return display;
}

export function hasPosition(node) {
  return Number.isFinite(node.x) && Number.isFinite(node.y);
}

export function getStableAngleFromId(id = '') {
      const text = String(id || '');
      let hash = 0;
      for (let i = 0; i < text.length; i += 1) {
        hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
      }
      const degrees = Math.abs(hash % 360);
      return degrees * Math.PI / 180;
    }
