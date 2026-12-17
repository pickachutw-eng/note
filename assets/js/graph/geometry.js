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
      const sourcePad = getNodeRadius(d.source) + 2;
      const targetPad = getNodeRadius(d.target) + (d.showArrow && !d.mutual ? 2 : 3);
      return {
        x1: sx + ux * sourcePad,
        y1: sy + uy * sourcePad,
        x2: tx - ux * targetPad,
        y2: ty - uy * targetPad,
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
      const tipX = tx - ux * r;
      const tipY = ty - uy * r;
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

