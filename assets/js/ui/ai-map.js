import { groupColor } from "../graph/group-colors.js";
import { assignMissingPositions } from '../graph/structural-layout.js';
import { extractInternalLinks, buildAliasIndex, normalizeLinkKey } from '../core/card-index.js';

// Compute entirely on copies. Reviewing a suggestion must never write layout,
// start a simulation, change the viewport or create a live card.
export function previewMap(svg, state, draft, { layoutRadius, cardGroupPaths }) {
  const aliases = buildAliasIndex(state.nodes);
  const ids = new Set(
    [...draft.links, ...extractInternalLinks(draft.content)]
      .map((k) => aliases.get(normalizeLinkKey(k)))
      .filter(Boolean),
  );
  const proposed = new Set((draft.proposals || [])
    .map(k=>aliases.get(normalizeLinkKey(k))).filter(Boolean));
  const placed = state.nodes
    .filter((n) => Number.isFinite(n.x) && Number.isFinite(n.y))
    .map((n) => ({ ...n }));
  const target = placed.find((n) => n.id === draft.merge);
  const center = target || { id: 'candidate:' + draft.id, neighbors: ids, type: draft.type };
  if (!target)
    assignMissingPositions({
      nodes: [...placed, center],
      radius: layoutRadius,
      linkDistance: state.force.linkDistance,
      groupPaths: (n) => (n === center ? draft.groups : cardGroupPaths(n)),
    });
  const links = placed.filter((n) => (ids.has(n.id) || proposed.has(n.id)) && n !== target);
  const zoom = Math.min(
    1,
    ...links.map((n) => Math.min(215 / Math.abs(n.x - center.x), 95 / Math.abs(n.y - center.y))),
  );
  const x = (n) => 310 + (n.x - center.x) * zoom,
    y = (n) => 135 + (n.y - center.y) * zoom;
  const canvas = d3.select(svg);
  canvas.selectAll('*').remove();
  canvas
    .selectAll('.point')
    .data(placed.filter((n) => x(n) >= 0 && x(n) <= 620 && y(n) >= 0 && y(n) <= 270))
    .join('circle')
    .attr('cx', x)
    .attr('cy', y)
    .attr('r', 2.5)
    .attr('fill', '#536787');
  for (const node of links) {
    canvas
      .append('line')
      .attr('x1', 310)
      .attr('y1', 135)
      .attr('x2', x(node))
      .attr('y2', y(node))
      .attr('stroke', ids.has(node.id) ? '#80abe2' : '#748096')
      .attr('stroke-width', ids.has(node.id) ? 1.8 : 1)
      .attr('stroke-dasharray', ids.has(node.id) ? null : '4 4')
      .attr('data-adopted', String(ids.has(node.id)));
  }
  for (const node of [...links, center]) {
    const label = node === center && !target ? draft.title || '備選卡' : node.title;
    const color = (state.groupCatalog?.colorFor || groupColor)((node === center && !target ? draft.groups : cardGroupPaths(node))[0]);
    const group = canvas.append('g').attr('transform', 'translate(' + x(node) + ',' + y(node) + ')');
    group
      .append('circle')
      .attr('r', node === center ? 8 : 6)
      .attr('fill', color);
    group
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('fill', color)
      .attr('stroke', '#0c1323')
      .attr('stroke-width', 4)
      .attr('paint-order', 'stroke')
      .attr('y', 23)
      .text(label.length > 13 ? label.slice(0, 12) + '…' : label);
    group.append('title').text(label);
  }
}
