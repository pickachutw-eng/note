import { assertKey, compareWrite, sameRecord } from '../card-recovery.js?v=1.3.7';
import { makeTimestampId } from './firebase.js';
import { importMeta } from './candidate-source.js';
import { field, list, sha256, markdown } from '../exchange/schema.js';
import { replaceMeta, editableBody } from '../markdown-editor.js?v=1.3.7';
import { cleanGroupPath } from '../graph/group-colors.js';
import { normalizeTitle } from '../core/card-index.js';

export const types = ['概念卡', '資料卡', '問題卡', '判斷卡'];
export const values = (v) => Object.values(v || {}).filter((x) => typeof x === 'string' && x.trim());
const unique = (xs) => [...new Set(xs.filter(Boolean))];
const bounded = (v, n) => typeof v === 'string' && v.length <= n && !/[\r\n]/.test(v);

export function editDraft(input, previous, user) {
  const { title, content, type, domain = '', model = '', conversationUrl = '' } = input;
  const suggestedLinks = unique(values(input.suggestedLinks).map((v) => v.trim()));
  const suggestedGroups = unique(values(input.suggestedGroups).map(cleanGroupPath));
  if (
    !bounded(title, 200) ||
    !normalizeTitle(title) ||
    typeof content !== 'string' ||
    (!content.trim() && !previous?.importMeta) ||
    content.length > 40000 ||
    !types.includes(type) ||
    !bounded(domain, 80) ||
    !bounded(model, 100) ||
    !bounded(conversationUrl, 1000) ||
    [suggestedLinks, suggestedGroups].some((xs) => xs.length > 32 || xs.some((v) => !bounded(v, 180)))
  )
    throw Error('請確認標題、內文、類型及欄位長度。連結和群組各限 32 筆。');
  const now = Date.now();
  const row = {
    ...previous,
    title: normalizeTitle(title),
    content: content || '\n',
    type,
    domain,
    model,
    conversationUrl,
    authorUid: previous?.authorUid || user.uid,
    provider: previous?.provider || '手動貼入',
    createdAt: Number.isFinite(new Date(previous?.createdAt).getTime()) ? previous.createdAt : now,
    updatedAt: now,
    revision: (previous?.revision || 0) + 1,
    reviewed: true,
    status: 'pending',
  };
  // RTDB removes empty arrays. Keep expected records identical across retries.
  delete row.suggestedLinks;
  delete row.suggestedGroups;
  if (suggestedLinks.length) row.suggestedLinks = suggestedLinks;
  if (suggestedGroups.length) row.suggestedGroups = suggestedGroups;
  return row;
}

export function targetFor(nodes, mergeId, date = new Date(), draft) {
  if (mergeId) {
    const node = nodes.get(mergeId);
    if (!node?.firebaseKey || !node.firebaseOriginal) throw Error('找不到要合併的正式卡片。');
    return {
      id: node.id,
      key: assertKey(node.firebaseKey),
      before: node.firebaseOriginal,
      raw: node.rawContent,
    };
  }
  const source = importMeta(draft);
  if (source) {
    const id = source.id;
    const colliding = [...nodes.values()].some(n => [n.id, n.firebaseKey].some(k => String(k || '').toLowerCase() === id.toLowerCase()));
    if (colliding) throw Error('原始 ID 已有正式卡片，請選擇合併或保留備選。');
    return { id, key: id, before: null };
  }
  const keys = new Set([...nodes.values()].map((n) => n.firebaseKey));
  let id = makeTimestampId(date);
  while (nodes.has(id) || keys.has(id)) {
    date = new Date(+date + 1000);
    id = makeTimestampId(date);
  }
  return { id, key: id, before: null };
}

export function materialize(draft, candidateId, target) {
  const { before, id } = target;
  const groups = values(draft.suggestedGroups);
  const source = importMeta(draft);
  const stamp = source?.createdAt || new Date(draft.createdAt).toISOString();
  let raw;
  if (before) {
    raw = target.raw.trimEnd() + '\n\n## ' + draft.title + '\n\n' + draft.content;
  } else if (source) {
    raw = markdown({id, title: draft.title, body: draft.content, type: draft.type, raw: source.meta,
      createdAt: stamp, groups, links: values(draft.suggestedLinks), positions: source.positions});
    raw = replaceMeta(raw, 'domain', JSON.stringify(draft.domain || ''));
  } else {
    raw = '# ' + draft.title + '\n\n' + draft.content;
    for (const [k, v] of Object.entries({
      id,
      type: draft.type,
      domain: draft.domain,
      noteCreatedAt: stamp,
      createdAt: stamp,
    }))
      if (v) raw = replaceMeta(raw, k, v);
  }
  const combined = unique([
    ...(field(raw, 'groups') ? list(raw, 'groups') : values(before?.groups)),
    ...groups,
  ]);
  const links = unique([...list(raw, 'noteLinks'), ...values(draft.suggestedLinks)]).filter((v) => v !== id);
  const sources = unique([...(source && !before ? [] : list(raw, 'noteCandidates')), candidateId]);
  for (const [k, v] of Object.entries({ groups: combined, noteLinks: links, noteCandidates: sources }))
    raw = replaceMeta(raw, k, JSON.stringify(v));
  const title = raw.match(/^#[ \t]+(.+)$/m)?.[1] || before?.title || draft.title;
  return {
    ...(before || { id, title, type: draft.type, noteCreatedAt: stamp, createdAt: stamp }),
    rawContent: raw,
    content: editableBody(raw, title),
    updatedAt: new Date().toISOString(),
    groups: combined,
    ...(!before && source?.layout ? { noteLayout: source.layout } : {}),
  };
}

// No read or transaction at the database root. Reserve one revision, CAS one
// official card and keep its receipt in Markdown, so interrupted commits resume.
export async function promote({ db, path, candidateId, expected, draft, target }) {
  const ref = db.ref('aiCandidates/' + assertKey(candidateId));
  let locked = expected;
  if (expected.status === 'pending') {
    const promotion = {
      key: target.key,
      id: target.id,
      merge: !!target.before,
      base: await sha256(JSON.stringify(target.before)),
    };
    locked = await compareWrite(ref, expected, { ...draft, status: 'promoting', promotion });
  } else if (expected.status !== 'promoting') throw Error('此備選卡已處理。');
  const { key, id, base } = locked.promotion;
  const official = db.ref(path + '/' + assertKey(key));
  const current = (await official.once('value')).val();
  if (!list(current?.rawContent || '', 'noteCandidates').includes(candidateId)) {
    if (
      target.key !== key ||
      target.id !== id ||
      !sameRecord(current, target.before) ||
      (await sha256(JSON.stringify(target.before))) !== base
    ) {
      // The target changed before our write. Never overwrite the newer version.
      const { promotion, ...pending } = locked;
      await compareWrite(ref, locked, { ...pending, status: 'pending' });
      throw Error('正式卡片有變動，已保留備選內容。請重載卡片庫再試。');
    }
    await compareWrite(official, current, materialize(locked, candidateId, target));
  }
  await compareWrite(ref, locked, { ...locked, status: 'accepted', updatedAt: Date.now() });
  return id;
}
