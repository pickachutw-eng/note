import { groupColor } from "../graph/group-colors.js";
import { assignMissingPositions } from '../graph/structural-layout.js';
import { extractInternalLinks, extractDerivationLinks, buildAliasIndex, normalizeLinkKey } from '../core/card-index.js';

// Compute entirely on copies. Reviewing a suggestion must never write layout,
// start a simulation, change the viewport or create a live card.
export function previewMap(svg, state, draft, { layoutRadius, cardGroupPaths }) {
  const aliases = buildAliasIndex(state.nodes);
  const ids = new Set(
    [...draft.links, ...extractInternalLinks(draft.content)]
      .map((k) => aliases.get(normalizeLinkKey(k)))
      .filter(Boolean),
  );
  const incoming = new Set((draft.incoming || []).map(k=>aliases.get(normalizeLinkKey(k))).filter(Boolean));
  const derived = new Set(extractDerivationLinks(draft.content).map(k=>aliases.get(normalizeLinkKey(k))).filter(Boolean));
  const adopted = new Set([...ids,...incoming,...derived]);
  const proposed = new Set((draft.proposals || [])
    .map(k=>aliases.get(normalizeLinkKey(k))).filter(Boolean));
  const placed = state.nodes
    .filter((n) => Number.isFinite(n.x) && Number.isFinite(n.y))
    .map((n) => ({ ...n }));
  const target = placed.find((n) => n.id === draft.merge);
  const center = target || { id: 'candidate:' + draft.id, neighbors: adopted, type: draft.type };
  if (!target)
    assignMissingPositions({
      nodes: [...placed, center],
      radius: layoutRadius,
      linkDistance: state.force.linkDistance,
      groupPaths: (n) => (n === center ? draft.groups : cardGroupPaths(n)),
    });
  const links = placed.filter((n) => (adopted.has(n.id) || proposed.has(n.id)) && n !== target);
  const zoom = Math.min(
    1,
    ...links.map((n) => Math.min(215 / Math.abs(n.x - center.x), 95 / Math.abs(n.y - center.y))),
  );
  const x = (n) => 310 + (n.x - center.x) * zoom,
    y = (n) => 135 + (n.y - center.y) * zoom;
  const canvas = d3.select(svg);
  canvas.selectAll('*').remove();
  const markerId='preview-arrow';
  canvas.append('defs').append('marker').attr('id',markerId).attr('viewBox','0 0 10 10')
    .attr('refX',10).attr('refY',5).attr('markerWidth',5).attr('markerHeight',5).attr('orient','auto-start-reverse')
    .append('path').attr('d','M0 0L10 5L0 10Z').attr('fill','#80abe2');
  canvas
    .selectAll('.point')
    .data(placed.filter((n) => x(n) >= 0 && x(n) <= 620 && y(n) >= 0 && y(n) <= 270))
    .join('circle')
    .attr('cx', x)
    .attr('cy', y)
    .attr('r', 2.5)
    .attr('fill', '#536787');
  for (const node of links) {
    const dx=x(node)-310,dy=y(node)-135,len=Math.hypot(dx,dy)||1;
    const reference = ids.has(node.id)||incoming.has(node.id);
    const derivation = derived.has(node.id);
    const parallel = reference&&derivation;
    const draw=(kind,offset,from,to,selected)=>{
      const ox=-dy/len*offset,oy=dx/len*offset;
      canvas.append('line')
        .attr('x1',310+dx/len*9+ox).attr('y1',135+dy/len*9+oy)
        .attr('x2',x(node)-dx/len*7+ox).attr('y2',y(node)-dy/len*7+oy)
        .attr('marker-start',from?'url(#'+markerId+')':null)
        .attr('marker-end',to?'url(#'+markerId+')':null)
        .attr('data-direction',kind==='derivation'?'outgoing':kind==='reference'?(ids.has(node.id)&&incoming.has(node.id)?'both':incoming.has(node.id)?'incoming':'outgoing'):'suggestion')
        .attr('data-kind',kind)
        .attr('stroke',selected?'#80abe2':'#748096')
        .attr('stroke-width',selected?1.8:1)
        .attr('stroke-dasharray',kind==='derivation'?null:'4 4')
        .attr('data-adopted',String(selected));
    };
    if(reference) draw('reference',parallel?-3:0,ids.has(node.id),incoming.has(node.id),true);
    if(derivation) draw('derivation',parallel?3:0,false,true,true);
    if(!reference&&!derivation) draw('suggestion',0,false,false,false);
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
