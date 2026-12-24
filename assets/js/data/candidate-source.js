import { validKey } from '../card-recovery.js?v=2.1.1';
export function assertSourceId(id) {
  if (!validKey(id) || ['cards', '__proto__', 'constructor', 'prototype'].includes(id.toLowerCase()) ||
      new TextEncoder().encode(id).length > 768)
    throw Error('無效的原始卡片 ID');
  return id;
}
export function importMeta(draft) {
  if (!draft?.importMeta) return null;
  const m = JSON.parse(draft.importMeta);
  assertSourceId(m.id);
  if (typeof m.meta !== 'string' || typeof m.createdAt !== 'string' ||
      !Array.isArray(m.positions) || !/^[a-f0-9]{64}$/.test(m.digest) ||
      m.positions.some(p => typeof p.board !== 'string' || !Number.isFinite(p.x) || !Number.isFinite(p.y)) ||
      (m.layout != null && (!Array.isArray(m.layout) || m.layout.length !== 2 || !m.layout.every(Number.isFinite))))
    throw Error('匯入卡片資料不完整');
  return m;
}
