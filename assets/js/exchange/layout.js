// Keep each board's local frame. A global map can display only one instance per ID.
export function layout(cards, board) {
  const result = new Map(),
    offsets = new Map();
  let left = 0;
  for (const c of cards)
    for (const p of c.positions) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      const bounds = offsets.get(p.board) || { min: p.x, max: p.x };
      bounds.min = Math.min(bounds.min, p.x);
      bounds.max = Math.max(bounds.max, p.x);
      offsets.set(p.board, bounds);
    }
  for (const bounds of offsets.values()) {
    bounds.dx = offsets.size === 1 || board ? 0 : left - bounds.min;
    left += bounds.max - bounds.min + 320;
  }
  let missing = 0;
  for (const c of cards) {
    const p = c.positions.find(
      (p) => (!board || p.board === board) && Number.isFinite(p.x) && Number.isFinite(p.y),
    );
    if (p) result.set(c.id, [p.x + offsets.get(p.board).dx, p.y]);
    else if (!board) {
      result.set(c.id, [left + (missing % 5) * 230, Math.floor(missing / 5) * 100]);
      missing++;
    }
  }
  return result;
}
