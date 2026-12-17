import { hasPosition, getStableAngleFromId } from './graph-model.js';

export function arrangeWholeGraph({state,d3,resolveLinksToActiveNodes,layoutRadius,createConceptRepelForce,applyTypeDynamics,saveLayout}) {
  const nodes = state.nodes;
  if (!nodes.length) return;

  const idMap = new Map(nodes.map(node => [node.id, node]));
  const links = resolveLinksToActiveNodes(state.links, idMap);
  for (const node of nodes) {
    node.vx = 0;
    node.vy = 0;
  }

  const simulation = d3.forceSimulation(nodes).stop()
    .velocityDecay(0.24)
    .force('link', d3.forceLink(links).id(d => d.id).distance(state.force.linkDistance).strength(0.32))
    .force('charge', d3.forceManyBody().strength(node => {
      if (node.type === 'concept') return state.force.charge * 1.35;
      if (node.type === 'source') return state.force.charge * 0.55;
      return state.force.charge;
    }))
    .force('center', d3.forceCenter(state.width / 2, state.height / 2).strength(state.force.centerStrength))
    .force('collision', d3.forceCollide().radius(layoutRadius))
    .force('conceptRepel', createConceptRepelForce())
    ;

  simulation.alphaDecay(1 - Math.pow(simulation.alphaMin(), 1 / 100));
  for (let tick = 0; tick < 100; tick += 1) {
    simulation.tick();
    applyTypeDynamics(nodes);
  }
  saveLayout(nodes);
}

export function arrangeLocalGraph({state,layoutRadius,saveLayout}, node, { isNew = false, addedLinks = [], affectedLinks = [] } = {}) {
  const origin = { x: node.x, y: node.y };
  const nearby = [node];
  const fixed = [];
  const localRadius = Math.max(180, layoutRadius(node) + 100);
  const affectedIds = new Set(affectedLinks);
  for (const other of state.nodes) {
    if (other === node || !hasPosition(other)) continue;
    const distance = Math.hypot(other.x - origin.x, other.y - origin.y);
    if (distance <= localRadius && (distance <= 120 || affectedIds.has(other.id))) {
      nearby.push(other);
    } else if (distance <= localRadius + layoutRadius(other) + 160) {
      fixed.push(other);
    }
  }

  const points = nearby.map(card => ({
    card, x: card.x, y: card.y, startX: card.x, startY: card.y,
    radius: layoutRadius(card), limit: isNew && card === node ? 96 : 24,
  }));
  const obstacles = fixed.map(card => ({ card, x: card.x, y: card.y, radius: layoutRadius(card) }));
  const move = (point, dx, dy) => {
    const x = point.x + dx - point.startX;
    const y = point.y + dy - point.startY;
    const scale = Math.min(1, point.limit / (Math.hypot(x, y) || 1));
    point.x = point.startX + x * scale;
    point.y = point.startY + y * scale;
  };

  const related = addedLinks.map(id => state.nodeMap.get(id)).filter(card => card && hasPosition(card));
  if (related.length) {
    const dx = related.reduce((sum, card) => sum + card.x - origin.x, 0) / related.length;
    const dy = related.reduce((sum, card) => sum + card.y - origin.y, 0) / related.length;
    const distance = Math.hypot(dx, dy);
    if (distance > state.force.linkDistance) {
      const step = Math.min(12, distance - state.force.linkDistance) / distance;
      move(points[0], dx * step, dy * step);
    }
  }

  for (let pass = 0; pass < 8; pass += 1) {
    points.forEach((point, index) => {
      const separate = (other, movable) => {
        let dx = point.x - other.x;
        let dy = point.y - other.y;
        const distance = Math.hypot(dx, dy);
        const overlap = point.radius + other.radius - distance;
        if (overlap <= 0) return;
        if (distance === 0) {
          const angle = getStableAngleFromId(point.card.id + ':' + other.card.id);
          dx = Math.cos(angle);
          dy = Math.sin(angle);
        }
        const share = movable ? 0.5 : 1;
        const step = overlap * share / (distance || 1);
        move(point, dx * step, dy * step);
        if (movable) move(other, -dx * step, -dy * step);
      };
      for (let next = index + 1; next < points.length; next += 1) separate(points[next], true);
      for (const obstacle of obstacles) separate(obstacle, false);
    });
  }

  const changed = [];
  for (const point of points) {
    if (point.card === node || Math.hypot(point.x - point.startX, point.y - point.startY) > 0.001) {
      point.card.x = point.x;
      point.card.y = point.y;
      changed.push(point.card);
    }
  }
  saveLayout(changed);
}

