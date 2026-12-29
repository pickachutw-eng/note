export function getLinkEndpoints(d, getNodeRadius) {
      const sx = Number(d.source.x || 0);
      const sy = Number(d.source.y || 0);
      const tx = Number(d.target.x || 0);
      const ty = Number(d.target.y || 0);
      const dx = tx - sx;
      const dy = ty - sy;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const offset = d.parallelOffset || 0;
      const px = -uy * offset, py = ux * offset;
      const boundary = node => Math.sqrt(Math.max(0, getNodeRadius(node)**2 - offset**2));
      const sourcePad = boundary(d.source) + 2;
      const targetPad = boundary(d.target) + (d.showArrow && !d.mutual ? 2 : 3);
      return {
        x1: sx + ux * sourcePad + px,
        y1: sy + uy * sourcePad + py,
        x2: tx - ux * targetPad + px,
        y2: ty - uy * targetPad + py,
      };
    }

export function getArrowPoints(d, getNodeRadius) {
      const tx = Number(d.target.x || 0);
      const ty = Number(d.target.y || 0);
      const sx = Number(d.source.x || 0);
      const sy = Number(d.source.y || 0);
      const dx = tx - sx;
      const dy = ty - sy;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const px = -uy;
      const py = ux;
      const r = getNodeRadius(d.target);
      const offset = d.parallelOffset || 0;
      const boundary = Math.sqrt(Math.max(0, r*r - offset*offset));
      const tipX = tx - ux * boundary + px * offset;
      const tipY = ty - uy * boundary + py * offset;
      const arrowLen = 9;
      const arrowWidth = 4.5;
      const baseX = tipX - ux * arrowLen;
      const baseY = tipY - uy * arrowLen;
      const leftX = baseX + px * arrowWidth;
      const leftY = baseY + py * arrowWidth;
      const rightX = baseX - px * arrowWidth;
      const rightY = baseY - py * arrowWidth;
      return `${tipX},${tipY} ${leftX},${leftY} ${rightX},${rightY}`;
    }

