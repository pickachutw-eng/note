// Initialize SVG layers and zoom behavior; application events stay in app.js.
export function initializeGraphView({d3,state,resizeGraph,showMinimap,hideMinimapSoon,rememberGraphView,updateMinimapViewport}) {
      const svg = d3.select('#graphSvg');
      state.svg = svg;
      resizeGraph();

      svg.selectAll('*').remove();
      state.gRoot = svg.append('g');
      const defs = svg.append('defs');
      defs.append('marker')
        .attr('id', 'arrowhead')
        .attr('viewBox', '0 -5 10 10')
        .attr('refX', 8)
        .attr('refY', 0)
        .attr('markerWidth', 7)
        .attr('markerHeight', 7)
        .attr('orient', 'auto')
        .append('path')
        .attr('d', 'M0,-5L10,0L0,5')
        .attr('fill', 'rgba(180, 200, 255, 0.72)');
      state.gGroups = state.gRoot.append('g').attr('class','spatial-groups');
      state.gLinks = state.gRoot.append('g').attr('class', 'links');
      state.gNodes = state.gRoot.append('g').attr('class', 'nodes');
      state.gArrows = state.gRoot.append('g').attr('class', 'arrows');

      state.zoom = d3.zoom()
        .filter((event) => {
          if (event.type === 'wheel') return true;
          if (event.type === 'mousedown') return event.button === 2;
          return true;
        })
        .clickDistance(5)
        .scaleExtent([0.02, 4])
        .on('start', (event) => {
          if (event.sourceEvent?.button === 2) {
            svg.classed('pan-ready', false).classed('panning', true);
            showMinimap(true);
          }
        })
        .on('end', (event) => {
          svg.classed('panning', false);
          if (event.sourceEvent?.button === 2 || state.minimap.visible) {
            hideMinimapSoon();
          }
          if(event.sourceEvent)rememberGraphView();
        })
        .on('zoom', (event) => {
          state.gRoot.attr('transform', event.transform);
          updateMinimapViewport();
        });

      svg.call(state.zoom);
  return svg;
}
