import { settleStructure } from './structural-layout.js';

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

export function arrangeLocalGraph({state,layoutRadius,saveLayout,groupPaths,domainFor}, node, options = {}) {
  const changed = settleStructure({
    nodes: state.nodes, root: node, radius: layoutRadius,
    groupPaths, domainFor, linkDistance: state.force.linkDistance, ...options,
  });
  if (changed.length) saveLayout(changed);
  return changed;
}
