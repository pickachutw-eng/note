// Separate exact membership from ancestor membership (A/B is not A/BC).
export const pulls = [0, 0.035, 0.05, 0.09];

export function ancestors(path) {
  const parts = path.split('/');
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

export function groupIndex() {
  const exact = new Map(),
    tree = new Map();
  function addTo(map, path, node) {
    if (!map.has(path)) map.set(path, new Set());
    map.get(path).add(node);
  }
  function add(node, paths) {
    for (const path of paths) {
      addTo(exact, path, node);
      for (const key of ancestors(path)) addTo(tree, key, node);
    }
  }
  // Use the deepest matching level across all memberships. Each peer counts once.
  function closest(paths) {
    const matches = (keys) => keys.filter((k) => tree.has(k));
    let keys = paths.filter((k) => exact.has(k));
    if (keys.length) return { rank: 3, buckets: keys.map((k) => exact.get(k)) };
    keys = matches([...new Set(paths.flatMap(ancestors))]);
    const depth = keys.reduce((d, k) => Math.max(d, k.split('/').length), 0);
    return {
      rank: Math.min(depth, 2),
      buckets: keys.filter((k) => k.split('/').length === depth).map((k) => tree.get(k)),
    };
  }
  return { add, closest };
}
