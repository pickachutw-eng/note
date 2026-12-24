import { groupIndex, pulls } from './group-affinity.js';
// Event-driven, bounded elastic layout. No simulation runs while idle.
export const ELASTIC_DEFAULTS = Object.freeze({
  maxRelated: 64, maxCollision: 24, depth: 2,
  directPull: 0.44, indirectPull: 0.12,
  stiffness: 0.24, damping: 0.58, settleFrames: 16,
  directLimit: 120, indirectLimit: 48, collisionLimit: 32,
  groupPull: pulls[3], parentPull: pulls[2], rootPull: pulls[1], groupLimit: 28, parentLimit: 18, rootLimit: 12, maxAffinity: 20,
});

export function cardMass(node) {
  const base = { concept: 1.5, judgment: 1.3, question: 1.1, source: 0.7 }[node.type] || 1;
  const count = node.incoming?.size ?? node.incoming?.length ?? node.citeCount ?? 0;
  return Math.min(3, base * (1 + Math.log1p(Math.max(0, count)) * 0.18));
}

const clampVector = (x, y, max) => {
  const scale = Math.min(1, max / (Math.hypot(x, y) || 1));
  return [x * scale, y * scale];
};

export function createElasticDrag({ nodes, roots, radius, groupPaths = () => [], config = {} }) {
  const cfg = { ...ELASTIC_DEFAULTS, ...config };
  const byId = new Map(nodes.filter(n => Number.isFinite(n.x) && Number.isFinite(n.y)).map(n => [n.id, n]));
  const rootIds = new Set(roots.map(n => n.id).filter(id => byId.has(id)));
  const points = new Map();
  const add = (node, depth) => {
    const p = { node, depth, x: node.x, y: node.y, vx: 0, vy: 0, radius: radius(node), mass: cardMass(node) };
    points.set(node.id, p);
    return p;
  };
  for (const id of rootIds) add(byId.get(id), 0);
  let frontier = [...rootIds];
  for (let depth = 1; depth <= cfg.depth && frontier.length; depth++) {
    const next = [];
    for (const id of frontier) {
      for (const neighborId of byId.get(id)?.neighbors || []) {
        if (points.size - rootIds.size >= cfg.maxRelated) break;
        const neighbor = byId.get(neighborId);
        if (!neighbor || points.has(neighborId)) continue;
        add(neighbor, depth);
        next.push(neighborId);
      }
    }
    frontier = next;
  }
  // Affinity is weaker than even second-degree citation. Choose nearby
  // members only, not an entire topic scattered across the map.
  const rootList = [...rootIds].map(id=>byId.get(id));
  const groups = new Set(rootList.flatMap(groupPaths));
  if (groups.size) {
    const index = groupIndex();
    index.add(null, groups);
    const eligible = [];
    for (const n of byId.values()) {
      if (points.has(n.id)) continue;
      const {rank} = index.closest(groupPaths(n));
      const depth = rank && 7 - rank;
      if (!depth) continue;
      const distance = rootList.reduce((best,r)=>Math.min(best,Math.hypot(n.x-r.x,n.y-r.y)),Infinity);
      if (distance<=600) eligible.push({n,depth,distance});
    }
    eligible.sort((a,b)=>a.depth-b.depth||a.distance-b.distance);
    for(const p of eligible.slice(0,cfg.maxAffinity)) add(p.n,p.depth);
  }
  const radii = new Map([...byId].map(([id, node]) => [id, radius(node)]));
  const cellSize = 2*[...radii.values()].reduce((m,r)=>Math.max(m,r),1)+96;
  // Index stationary nodes once per gesture. Only moved nodes can change cells.
  const grid = new Map(), cells = new Map();
  function track(n) {
    const key = Math.floor(n.x/cellSize)+','+Math.floor(n.y/cellSize);
    const previous = cells.get(n);
    if (previous === key) return;
    if (previous !== undefined) {
      const bucket = grid.get(previous);
      bucket.delete(n);
      if (!bucket.size) grid.delete(previous);
    }
    if (!grid.has(key)) grid.set(key,new Set());
    grid.get(key).add(n);
    cells.set(n,key);
  }
  for (const n of byId.values()) track(n);
  let dx = 0, dy = 0, collisionCount = 0, moved = false;
  const limit = p => p.depth === 1 ? cfg.directLimit : p.depth === 2 ? cfg.indirectLimit : p.depth === 4 ? cfg.groupLimit : p.depth === 5 ? cfg.parentLimit : p.depth === 6 ? cfg.rootLimit : cfg.collisionLimit;
  const setBounded = (p, x, y) => {
    const [a,b] = clampVector(x - p.x, y - p.y, limit(p));
    p.node.x = p.x + a; p.node.y = p.y + b; track(p.node);
  };
  const translate = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || (!x && !y)) return;
    dx += x; dy += y; moved = true;
    for (const id of rootIds) {
      const p = points.get(id);
      p.node.x = p.x + dx; p.node.y = p.y + dy; track(p.node);
    }
  };
  const step = () => {
    if (!moved) return [];
    const dirty = new Set(rootIds);
    for (const p of points.values()) {
      if (p.depth === 0) continue;
      const pull = (p.depth === 1 ? cfg.directPull : p.depth === 2 ? cfg.indirectPull : p.depth === 4 ? cfg.groupPull : p.depth === 5 ? cfg.parentPull : p.depth === 6 ? cfg.rootPull : 0) / Math.sqrt(p.mass);
      const [tx,ty] = clampVector(dx * pull, dy * pull, limit(p));
      p.vx = (p.vx + (p.x + tx - p.node.x) * cfg.stiffness) * cfg.damping;
      p.vy = (p.vy + (p.y + ty - p.node.y) * cfg.stiffness) * cfg.damping;
      setBounded(p, p.node.x + p.vx, p.node.y + p.vy);
      dirty.add(p.node.id);
    }

    // Only nearby actual overlaps may recruit unrelated cards. Bound the number
    // of recruits, and keep hidden/filtered-out cards out of this drag session.
    for (const p of [...points.values()]) {
      if (p.depth === 3) continue;
      const cx=Math.floor(p.node.x/cellSize),cy=Math.floor(p.node.y/cellSize),near=[];
      for(let x=-1;x<=1;x++)for(let y=-1;y<=1;y++)near.push(...(grid.get((cx+x)+','+(cy+y))||[]));
      for (const other of near) {
        if (p.node === other || rootIds.has(other.id)) continue;
        let q = points.get(other.id);
        if (q && p.depth !== 0 && q.depth !== 3 && String(p.node.id) > String(q.node.id)) continue;
        const r = q?.radius ?? radii.get(other.id);
        let x = other.x - p.node.x, y = other.y - p.node.y;
        let distance = Math.hypot(x,y);
        const overlap = p.radius + r - distance;
        if (overlap <= 0) continue;
        if (!q) {
          if (collisionCount >= cfg.maxCollision) continue;
          q = add(other, 3); collisionCount++;
        }
        if (distance < 0.00001) { x = 1; y = 0; distance = 1; }
        const amount = Math.min(24, overlap);
        const share = p.depth === 0 ? 1 : p.mass / (p.mass + q.mass);
        setBounded(q, other.x + x / distance * amount * share, other.y + y / distance * amount * share);
        dirty.add(other.id);
        if (p.depth !== 0) {
          setBounded(p, p.node.x - x / distance * amount * (1-share), p.node.y - y / distance * amount * (1-share));
          dirty.add(p.node.id);
        }
      }
    }
    return [...dirty];
  };
  const changed = () => [...points.values()].filter(p => Math.hypot(p.node.x-p.x,p.node.y-p.y) > 0.001).map(p => p.node);
  return { translate, step, changed, get moved() { return moved; }, settleFrames: cfg.settleFrames };
}
