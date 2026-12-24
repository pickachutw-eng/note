export const pools = { edit: '待預檢', hold: '暫存區', queue: '待送出', done: '已送匯入區', trash: '本機回收桶' };
export const poolOf = (c) => c.pool || 'edit';
export const inPool = (cards, pool) => cards.filter((c) => poolOf(c) === pool);
export const queued = (cards) => inPool(cards, 'queue');
export function restoreLocal(card) {
  const next = ['edit', 'hold', 'queue'].includes(card.trashFrom) ? card.trashFrom : 'edit';
  move([card], next);
  return next;
}
export function move(cards, pool) {
  for (const c of cards) {
    if (pool === 'trash' && poolOf(c) !== 'trash') c.trashFrom = poolOf(c);
    else if (pool !== 'trash') delete c.trashFrom;
    c.pool = pool;
    delete c.importBatch;
    delete c.importConflict;
  }
}
export function applyReceipt(cards, { added, duplicates, skipped, batchId }) {
  const created = new Set(added),
    existing = new Set(duplicates),
    conflicts = new Set(skipped);
  for (const c of inPool(cards, 'queue')) {
    if (created.has(c.id) || existing.has(c.id)) {
      move([c], 'done');
      if (created.has(c.id)) c.importBatch = batchId;
    } else if (conflicts.has(c.id)) c.importConflict = true;
  }
}
export function undoReceipt(cards, batchId) {
  if (!batchId) return;
  move(
    inPool(cards, 'done').filter((c) => c.importBatch === batchId),
    'queue',
  );
}
