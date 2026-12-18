import { validKey, sameRecord, compareWrite } from '../card-recovery.js?v=1.3.7';
import { card, markdown, field } from './schema.js';
import { layout } from './layout.js';
export function storedPositions(raw) {
  try {
    const a = JSON.parse(field(raw, 'notePositions'));
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}
export function plan(before, cards) {
  if (before !== null && (typeof before !== 'object' || before.cards))
    throw Error('舊版巢狀卡片庫不支援直接寫入');
  const ids = new Map(),
    added = [],
    skipped = [],
    duplicates = [],
    // Preserve numeric keys without inserting null placeholders from array snapshots.
    after = Object.fromEntries(Object.entries(before || {}).filter(([, value]) => value != null)),
    positions = layout(cards);
  for (const [key, value] of Object.entries(after)) {
    const id = field(value?.rawContent || '', 'id') || value?.id || key;
    ids.set(String(id).toLowerCase(), value);
  }
  for (const c of cards) {
    const key = c.id,
      lower = key.toLowerCase();
    if (
      !c.title.trim() ||
      !validKey(key) ||
      ['cards', '__proto__', 'prototype', 'constructor'].includes(key) ||
      new TextEncoder().encode(key).length > 768
    )
      throw Error('卡片 ID 或標題無效 ' + key);
    const existing = ids.get(lower);
    if (ids.has(lower) || Object.hasOwn(after, key)) {
      const old = existing?.rawContent;
      if (old && markdown({ ...card(old, key), positions: storedPositions(old) }) === markdown(c))
        duplicates.push(key);
      else skipped.push(key);
      continue;
    }
    const rawContent = markdown(c);
    const value = {
      id: key,
      title: c.title,
      type: c.type,
      rawContent,
      content: c.body,
      noteCreatedAt: c.createdAt || '',
      createdAt: c.createdAt || '',
    };
    if (c.positions.length) value.noteLayout = positions.get(key);
    after[key] = value;
    ids.set(lower, value);
    added.push(c);
  }
  return { before, after, added, skipped, duplicates };
}
export async function commitPlan(ref, change, backup, upload) {
  if (!change.added.length) return;
  await backup({ before: change.before, after: change.after });
  await upload();
  return compareWrite(ref, change.before, change.after);
}
export async function rollback(ref, record) {
  if (!record || !sameRecord((await ref.once('value')).val(), record.after))
    throw Error('卡片庫已變更或未提交，拒絕覆蓋');
  for (const [key, value] of Object.entries(record.before || {})) {
    if (value != null && !sameRecord(record.after[key], value)) throw Error('備份不是純新增交易，拒絕復原');
  }
  return compareWrite(ref, record.after, record.before);
}
