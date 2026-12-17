export function renderGraphModule({state,d3,getVisibleLinks,sourceId,targetId,resolveLinksToActiveNodes,buildDisplayLinks,getLinkEndpoints,getArrowPoints,renderSpatialGroups,graphSelection,graphMoveHistory,getLayoutStorageKey,saveLayout,renderGraph,captureGlobalSnapshot,renderMinimapSnapshot,getNodeSymbolPath,getNodeRadius,nodeIsHighlighted,getNodeColor,getNodeOpacity,getNodeStrokeWidth,refreshGraphSelection,selectNode,showTooltip,hideTooltip,truncateLabel,updateMinimapViewport}) {
      const nodes = state.activeNodes;
      const links = state.activeLinks;
      const activeNodeMap = new Map(nodes.map(n => [n.id, n]));
      const visibleLinks = getVisibleLinks(links, state.nodeMap)
        .filter(l => activeNodeMap.has(sourceId(l)) && activeNodeMap.has(targetId(l)));
      const resolvedVisibleLinks = resolveLinksToActiveNodes(visibleLinks, activeNodeMap);
      const displayLinks = buildDisplayLinks(resolvedVisibleLinks, state.currentMode === 'local');
      const linkSel = state.gLinks
        .selectAll('line.link-line')
        .data(displayLinks, d => d.key || `${sourceId(d)}=>${targetId(d)}`)
        .join('line')
        .attr('class', 'link-line')
        .attr('stroke-width', d => d.mutual ? 3.4 : 1.8)
        .attr('marker-end', null);

      const arrowSel = state.gArrows
        .selectAll('polygon.arrowhead-shape')
        .data(displayLinks.filter(d => d.showArrow && !d.mutual), d => d.key || `${sourceId(d)}=>${targetId(d)}`)
        .join('polygon')
        .attr('class', 'arrowhead-shape');

      const nodeSel = state.gNodes
        .selectAll('g.node')
        .data(nodes, d => d.id)
        .join(enter => {
          const g = enter.append('g').attr('class', 'node');
          g.append('path').attr('class', 'node-shape');
          g.append('text').attr('class', 'node-label').attr('dy', 4).attr('text-anchor', 'middle');
          return g;
        });

      let dragFrame = 0;
      const movedNodes = new Set();
      const flushDrag = () => {
        dragFrame = 0;
        const incident = d => movedNodes.has(sourceId(d)) || movedNodes.has(targetId(d));
        nodeSel.filter(d => movedNodes.has(d.id)).attr('transform', d => `translate(${d.x},${d.y})`);
        linkSel.filter(incident).each(function(d) {
          const p = getLinkEndpoints(d);
          d3.select(this).attr('x1',p.x1).attr('y1',p.y1).attr('x2',p.x2).attr('y2',p.y2);
        });
        arrowSel.filter(incident).attr('points', getArrowPoints);
        renderSpatialGroups(nodes);
        movedNodes.clear();
      };
      let dragGroup = [];
      nodeSel.call(d3.drag()
        .on('start', (event,node) => {
          dragGroup=(graphSelection.has(node.id)?state.activeNodes.filter(n=>graphSelection.has(n.id)):[node]).map(n=>({node:n,x:n.x,y:n.y}));
        })
        .on('drag', (event, node) => {
          for(const item of dragGroup){item.node.x+=event.dx;item.node.y+=event.dy;movedNodes.add(item.node.id);}

          if (!dragFrame) dragFrame = requestAnimationFrame(flushDrag);
        })
        .on('end', (event,node) => {
          if (dragFrame) cancelAnimationFrame(dragFrame);
          flushDrag();
          if(dragGroup.some(p=>p.x!==p.node.x||p.y!==p.node.y)) {
            graphMoveHistory.push({key:getLayoutStorageKey(),positions:dragGroup.map(p=>[p.node.id,p.x,p.y])});
            if(graphMoveHistory.length>50)graphMoveHistory.shift();
            saveLayout(dragGroup.map(p=>p.node));renderGraph();
            if(state.minimap.visible){captureGlobalSnapshot();renderMinimapSnapshot();}
          }
        }));

      nodeSel.select('.node-shape')
        .attr('d', d => {
          const custom = getNodeSymbolPath(d);
          if (custom) return custom;
          const r = getNodeRadius(d);
          return `M ${-r},0 a ${r},${r} 0 1,0 ${r * 2},0 a ${r},${r} 0 1,0 ${-r * 2},0`;
        })
        .attr('fill', d => {
          if (state.filterMode === 'highlight' && state.searchQuery.trim() && !nodeIsHighlighted(d)) {
            return 'var(--node-dim)';
          }
          return getNodeColor(d);
        })
        .style('opacity', d => getNodeOpacity(d))
        .style('stroke-width', d => getNodeStrokeWidth(d))
        .classed('centered', d => d.id === state.centerNodeId)
        .classed('type-concept', d => d.type === 'concept')
        .classed('type-question', d => d.type === 'question')
        .classed('type-source', d => d.type === 'source')
        .classed('type-judgment', d => d.type === 'judgment')
        .on('click', (event, d) => {
          event.stopPropagation();
          if(event.shiftKey){if(graphSelection.has(d.id))graphSelection.delete(d.id);else graphSelection.add(d.id);refreshGraphSelection();return;}
          selectNode(d.id, false);
        })
        .on('mouseenter', function(event, d) {
          d3.select(this.parentNode).classed('hovering', true);
          showTooltip(event, d);
        })
        .on('mousemove', function(event, d) {
          d3.select(this.parentNode).classed('hovering', true);
        })
        .on('mouseleave', function() {
          d3.select(this.parentNode).classed('hovering', false);
          hideTooltip();
        });

      state.gLinks.raise();
      state.gArrows.raise();

      nodeSel.select('text')
        .text(d => truncateLabel(d.title, getNodeRadius(d)))
        .attr('class', d => `node-label type-${d.type}`)
        .style('opacity', d => {
          if (d.type === 'source') return 0.82;
          return getNodeRadius(d) >= 11 ? 1 : 0;
        });

      state.svg.on('click', () => {});

      function tickGraph() {
        renderSpatialGroups(nodes);
        linkSel
          .attr('x1', d => getLinkEndpoints(d).x1)
          .attr('y1', d => getLinkEndpoints(d).y1)
          .attr('x2', d => getLinkEndpoints(d).x2)
          .attr('y2', d => getLinkEndpoints(d).y2)
          .attr('stroke-opacity', d => {
            if (!state.selectedNodeId) return d.mutual ? 1 : 0.95;
            const a = sourceId(d);
            const b = targetId(d);
            return (a === state.selectedNodeId || b === state.selectedNodeId)
              ? 1
              : (d.mutual ? 0.8 : 0.72);
          });

        arrowSel
          .attr('points', d => getArrowPoints(d))
          .attr('opacity', d => {
            if (!state.selectedNodeId) return 1;
            const a = sourceId(d);
            const b = targetId(d);
            return (a === state.selectedNodeId || b === state.selectedNodeId) ? 1 : 0.8;
          });

        nodeSel.attr('transform', d => `translate(${d.x},${d.y})`);
        updateMinimapViewport();
      }

      tickGraph();
      refreshGraphSelection();
    }
