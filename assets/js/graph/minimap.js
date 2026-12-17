export function createMinimap({state,els,d3,getNodeRadius,getNodeColor,getNodeOpacity,sourceId,targetId}) {
function captureGlobalSnapshot() {
      const minimapNodeCount = Math.max(1, state.nodes.length);
      const minimapDensityScale = minimapNodeCount > 220 ? 0.72 : minimapNodeCount > 120 ? 0.84 : 1;
      const nodes = state.nodes
        .filter(node => Number.isFinite(node.x) && Number.isFinite(node.y))
        .map(node => ({
          id: node.id,
          x: node.x,
          y: node.y,
          r: Math.max(0.75, Math.min(1.9, getNodeRadius(node) * 0.04 * minimapDensityScale)),
          color: getNodeColor(node),
          opacity: Math.max(0.42, getNodeOpacity(node) * 0.78),
          active: state.activeNodes.some(activeNode => activeNode.id === node.id),
        }));

      const nodeIds = new Set(nodes.map(node => node.id));
      const links = (state.visibleLinks || state.links)
        .map(link => ({ source: sourceId(link), target: targetId(link) }))
        .filter(link => nodeIds.has(link.source) && nodeIds.has(link.target));

      if (!nodes.length) {
        state.minimap.snapshotNodes = [];
        state.minimap.snapshotLinks = [];
        state.minimap.world = null;
        return;
      }

      const xs = nodes.map(node => node.x);
      const ys = nodes.map(node => node.y);
      const pad = 80;
      const minX = Math.min(...xs) - pad;
      const maxX = Math.max(...xs) + pad;
      const minY = Math.min(...ys) - pad;
      const maxY = Math.max(...ys) + pad;

      state.minimap.snapshotNodes = nodes;
      state.minimap.snapshotLinks = links;
      state.minimap.world = {
        minX,
        maxX: maxX === minX ? minX + 1 : maxX,
        minY,
        maxY: maxY === minY ? minY + 1 : maxY,
      };
    }

    function minimapProject(x, y) {
      const world = state.minimap.world;
      const w = 216;
      const h = 134;
      const pad = 10;
      if (!world) return { x: w / 2, y: h / 2 };
      const worldW = world.maxX - world.minX;
      const worldH = world.maxY - world.minY;
      const scale = Math.min((w - pad * 2) / worldW, (h - pad * 2) / worldH);
      const offsetX = (w - worldW * scale) / 2;
      const offsetY = (h - worldH * scale) / 2;
      return {
        x: offsetX + (x - world.minX) * scale,
        y: offsetY + (y - world.minY) * scale,
      };
    }

    function renderMinimapSnapshot() {
      if (!els.minimapSvg || !state.minimap.world) return;
      const svg = d3.select(els.minimapSvg);
      const nodes = state.minimap.snapshotNodes;
      const nodeMap = new Map(nodes.map(node => [node.id, node]));

      svg.selectAll('*').remove();

      svg.append('g')
        .attr('class', 'minimap-links')
        .selectAll('line')
        .data(state.minimap.snapshotLinks)
        .join('line')
        .attr('class', 'minimap-link')
        .attr('x1', d => minimapProject(nodeMap.get(d.source)?.x || 0, nodeMap.get(d.source)?.y || 0).x)
        .attr('y1', d => minimapProject(nodeMap.get(d.source)?.x || 0, nodeMap.get(d.source)?.y || 0).y)
        .attr('x2', d => minimapProject(nodeMap.get(d.target)?.x || 0, nodeMap.get(d.target)?.y || 0).x)
        .attr('y2', d => minimapProject(nodeMap.get(d.target)?.x || 0, nodeMap.get(d.target)?.y || 0).y);

      svg.append('g')
        .attr('class', 'minimap-nodes')
        .selectAll('circle')
        .data(nodes)
        .join('circle')
        .attr('class', d => `minimap-node${d.active ? ' local-visible' : ''}`)
        .attr('cx', d => minimapProject(d.x, d.y).x)
        .attr('cy', d => minimapProject(d.x, d.y).y)
        .attr('r', d => d.r)
        .attr('fill', d => d.color)
        .attr('fill-opacity', d => d.active ? Math.min(0.98, d.opacity + 0.16) : d.opacity);

      svg.append('rect')
        .attr('class', 'minimap-viewport')
        .attr('id', 'minimapViewport');

      updateMinimapViewport();
    }

    function updateMinimapViewport() {
      if (!state.minimap.visible || !els.minimapSvg || !state.minimap.world || !state.svg) return;
      const transform = d3.zoomTransform(state.svg.node());
      const x0 = transform.invertX(0);
      const y0 = transform.invertY(0);
      const x1 = transform.invertX(state.width);
      const y1 = transform.invertY(state.height);
      const p0 = minimapProject(Math.min(x0, x1), Math.min(y0, y1));
      const p1 = minimapProject(Math.max(x0, x1), Math.max(y0, y1));
      const rectX = Math.max(0, Math.min(p0.x, p1.x));
      const rectY = Math.max(0, Math.min(p0.y, p1.y));
      const rectW = Math.max(4, Math.abs(p1.x - p0.x));
      const rectH = Math.max(4, Math.abs(p1.y - p0.y));
      d3.select(els.minimapSvg).select('#minimapViewport')
        .attr('x', rectX)
        .attr('y', rectY)
        .attr('width', Math.min(216 - rectX, rectW))
        .attr('height', Math.min(134 - rectY, rectH));
    }

    function showMinimap(refreshSnapshot = false) {
      if (!els.minimap) return;
      if (state.minimap.hideTimer) {
        clearTimeout(state.minimap.hideTimer);
        state.minimap.hideTimer = null;
      }
      if (refreshSnapshot || !state.minimap.world) {
        captureGlobalSnapshot();
        renderMinimapSnapshot();
      }
      if (!state.minimap.world) return;
      state.minimap.visible = true;
      els.minimap.classList.add('show');
      els.minimap.setAttribute('aria-hidden', 'false');
      updateMinimapViewport();
    }

    function hideMinimapSoon() {
      if (!els.minimap || !state.minimap.visible) return;
      if (state.minimap.hideTimer) clearTimeout(state.minimap.hideTimer);
      state.minimap.hideTimer = setTimeout(() => {
        state.minimap.visible = false;
        els.minimap.classList.remove('show');
        els.minimap.setAttribute('aria-hidden', 'true');
      }, 650);
    }

    
return {captureGlobalSnapshot,minimapProject,renderMinimapSnapshot,updateMinimapViewport,showMinimap,hideMinimapSoon};
}
