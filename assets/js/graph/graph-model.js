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

export function buildDisplayLinks(visibleLinks, isLocalMode) {
      const pairMap = new Map();
      const display = [];

      visibleLinks.forEach(link => {
        const s = sourceId(link);
        const t = targetId(link);
        const key = `${s}=>${t}`;
        const reverseKey = `${t}=>${s}`;

        if (pairMap.has(reverseKey)) {
          const prev = pairMap.get(reverseKey);
          prev.mutual = true;
          prev.showArrow = false;
          pairMap.delete(reverseKey);
          return;
        }

        const item = { ...link, mutual: false, showArrow: true, key };
        pairMap.set(key, item);
        display.push(item);
      });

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
