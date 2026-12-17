export function applyTypeDynamics(nodes) {
  for (const node of nodes) {
    if (node.type === 'concept') {
      node.vx = Math.max(-4, Math.min(4, (node.vx || 0) * 1.012));
      node.vy = Math.max(-4, Math.min(4, (node.vy || 0) * 1.012));
    }
  }
}

export function createConceptRepelForce(d3, getNodeRadiusByType) {
  let nodes = [];
  function force(alpha) {
    const points = nodes.filter(n => n.type === 'concept').map((node, index) => ({
      node, index, x: node.x || 0, y: node.y || 0, radius: getNodeRadiusByType(node)
    }));
    const maxRadius = points.reduce((max,p) => Math.max(max,p.radius),0);
    const tree = d3.quadtree(points, p => p.x, p => p.y);
    for (const a of points) {
      const reach = a.radius + maxRadius + 70;
      tree.visit((quad,x0,y0,x1,y1) => {
        if (x0 > a.x+reach || x1 < a.x-reach || y0 > a.y+reach || y1 < a.y-reach) return true;
        if (!quad.length) {
          for (let leaf = quad; leaf; leaf = leaf.next) {
            const b = leaf.data;
            if (b.index <= a.index) continue;
            let dx = b.x-a.x, dy = b.y-a.y;
            if (!dx && !dy) { dx = 0.005; dy = 0.005; }
            const target = a.radius+b.radius+70;
            const dist2 = dx*dx+dy*dy;
            if (dist2 >= target*target) continue;
            const dist = Math.sqrt(dist2);
            const strength = (target-dist)/target*0.22*alpha;
            const vx = dx/dist*strength, vy = dy/dist*strength;
            b.node.vx += vx; b.node.vy += vy;
            a.node.vx -= vx; a.node.vy -= vy;
          }
        }
        return false;
      });
    }
  }
  force.initialize = _ => { nodes = _ || []; };
  return force;
}
