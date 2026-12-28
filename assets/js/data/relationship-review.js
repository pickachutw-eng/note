// Proposals are AI-authored data. Review choices belong only to the owner.
import { cardReference } from '../core/card-index.js';

export const relationLimit = 32;
export const reasonLimit = 500;
const line = (value, max, optional = false) => {
  if (value == null && optional) return '';
  if (typeof value !== 'string' || /[\r\n]/.test(value) || value.trim().length > max ||
      (!optional && !value.trim())) throw Error('請確認關聯 ID、標題及理由長度。');
  return value.trim();
};
const records = value => value && typeof value === 'object' ? Object.values(value) : [];
const ids = value => records(value).filter(v => typeof v === 'string' && v.trim());
export const relationModes = ['none', 'link', 'body'];

export function normalizeProposals(value) {
  const entries = records(value);
  if (entries.length > relationLimit) throw Error('建議關聯最多 32 筆。');
  const result = new Map();
  for (const item of entries) {
    const id = line(item?.id, 180), reason = line(item?.reason, reasonLimit);
    result.set(id, {id, reason});
  }
  return [...result.values()];
}
export function normalizeReview(value, {requireReason = true} = {}) {
  const entries = records(value);
  if (entries.length > relationLimit) throw Error('建議關聯最多 32 筆。');
  const result = new Map();
  for (const item of entries) {
    const id = line(item?.id, 180);
    const reason = line(item?.reason, reasonLimit, true);
    const title = line(item?.title, 200, true);
    if (!relationModes.includes(item?.mode)) throw Error('未知的關聯採納方式。');
    if (requireReason && item.mode === 'body' && !reason) throw Error('納入正文的關聯需要理由：' + (title || id));
    result.set(id, {id, mode:item.mode, ...(reason ? {reason} : {}), ...(title ? {title} : {})});
  }
  return [...result.values()];
}

// Existing manual/import/reviewed links are kept; AI recommendations that the
// owner has never reviewed do not acquire links merely by moving or batch saving.
export function relationsFor(row = {}) {
  const reviewed = normalizeReview(row.relationReview, {requireReason:false});
  const proposals = normalizeProposals(row.suggestedRelations);
  const legacyMode = !row.provider || row.reviewed || row.pool === 'candidate' ||
    ['檔案匯入','手動貼入','正式卡片'].includes(row.provider) ||
    ['accepted','promoting','archived'].includes(row.status) ? 'link' : 'none';
  const result = new Map(reviewed.map(r => [r.id, r]));
  const existing = new Set(ids(row.suggestedLinks));
  for (const {id,reason} of proposals) {
    if (!result.has(id)) result.set(id, {id,reason,mode:existing.has(id) ? legacyMode : 'none'});
  }
  for (const id of existing) if (!result.has(id)) result.set(id, {id,mode:legacyMode});
  return normalizeReview([...result.values()], {requireReason:false});
}
export const adoptedLinks = rows => rows.filter(r => r.mode !== 'none').map(r => r.id);

// Treat AI rationales as plain text, not executable markup or additional links.
const plain = text => String(text).replace(/[\\`*_{}\[\]()#+.!<>~|]/g, '\\$&');
export function withRelationBody(body, rows, excludeId = '') {
  const adopted = normalizeReview(rows, {requireReason:false}).filter(r => r.mode === 'body' && r.id !== excludeId && r.reason);
  if (!adopted.length) return body;
  return body.trimEnd() + '\n\n## 關聯卡片\n\n' +
    adopted.map(r => '- ' + cardReference(r.id, r.title || r.id) + '：' + plain(r.reason)).join('\n');
}
