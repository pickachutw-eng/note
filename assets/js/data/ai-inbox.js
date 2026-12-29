import { parseCardTime } from '../core/card-time.js';
import { assertKey, compareWrite, sameRecord, moveToTrash, restoreTrash, validKey } from '../card-recovery.js?v=2.1.1';
import { makeTimestampId } from './firebase.js';
import { importMeta } from './candidate-source.js';
import { field, list, sha256, markdown } from '../exchange/schema.js';
import { replaceMeta, editableBody } from '../markdown-editor.js?v=1.3.7';
import { cleanGroupPath } from '../graph/group-colors.js';
import { normalizeTitle } from '../core/card-index.js';
import { relationsFor, normalizeReview, adoptedLinks, withRelationBody } from './relationship-review.js';

export const types = ['概念卡', '資料卡', '問題卡', '判斷卡'];
export const values = (v) => Object.values(v || {}).filter((x) => typeof x === 'string' && x.trim());
const unique = (xs) => [...new Set(xs.filter(Boolean))];
const bounded = (v, n) => typeof v === 'string' && v.length <= n && !/[\r\n]/.test(v);

export const pools = { ai: 'AI 建議', import: '匯入區', candidate: '備選區', accepted: '已收錄區', archived: '封存區', trash: '回收桶' };
export const homePool = row => row?.pool === 'candidate' || row?.provider === '手動貼入' ? 'candidate' :
  row?.importMeta || row?.provider === '檔案匯入' ? 'import' : 'ai';
// Legacy rows need no bulk rewrite: infer their original pool from provenance.
export function candidatePool(row) {
  if (!row) return null;
  if (row.status === 'accepted') return 'accepted';
  if (row.status === 'archived') return 'archived';
  if (row.status === 'promoting') return 'candidate'; // resume pre-upgrade reservations
  return row.status === 'pending' ? homePool(row) : null;
}
export function transitionCandidate(expected, draft, action) {
  if (!expected || !['pending', 'archived'].includes(expected.status)) throw Error('此卡片目前不可移動。');
  const from = candidatePool(expected);
  if (action === 'stage' && ['ai', 'import'].includes(from))
    return { ...draft, pool: 'candidate', status: 'pending', reviewed: true };
  if (action === 'archive' && expected.status === 'pending')
    return { ...draft, status: 'archived', reviewed: true };
  if (action === 'unarchive' && expected.status === 'archived')
    return { ...expected, status: 'pending', reviewed: true, revision: expected.revision + 1, updatedAt: Date.now() };
  throw Error('此分區不支援該操作。');
}
export function sharedTrashEntries(data) {
  return Object.entries(data || {}).filter(([id, record]) =>
    validKey(id) && record && validKey(record.originalKey) && record.payload != null && !record.restoredAt
  ).sort((a,b) => String(b[1].deletedAt || '').localeCompare(String(a[1].deletedAt || '')));
}
export function trashCandidate(db, trashPath, id, expected) {
  if (!expected || !['pending', 'archived'].includes(expected.status)) throw Error('此卡片目前不可刪除。');
  return moveToTrash(db, 'aiCandidates', trashPath, id, expected, null, 'candidate');
}
export function restoreSharedTrash(db, cardsPath, trashPath, id, expected) {
  return restoreTrash(db, expected.kind === 'candidate' ? 'aiCandidates' : cardsPath, trashPath, id, expected);
}
export async function purgeSharedTrash(db, trashPath, id, expected) {
  if (!expected || expected.restoredAt || expected.payload == null) throw Error('垃圾桶紀錄已變更。');
  await compareWrite(db.ref(trashPath + '/' + assertKey(id)), expected, null);
}


// Use the existing owner-editable timestamp fields: imported source time is
// distinct from the time the candidate reached Firebase.
export function candidateTime(row, now = Date.now()) {
  const source = importMeta(row);
  if (source?.createdAt) return source.createdAt;
  const value = Number.isFinite(row?.createdAt) ? row.createdAt : now;
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '';
  return new Date(value - d.getTimezoneOffset() * 60000).toISOString().slice(0,19).replace('T',' ');
}

export function editDraft(input, previous, user) {
  const { title, content, type, domain = '', model = '', conversationUrl = '' } = input;
  const relations = input.relationReview !== undefined
    ? normalizeReview(input.relationReview)
    : normalizeReview(relationsFor({...previous, ...input}));
  const suggestedLinks = adoptedLinks(relations);
  // Avoid new metadata on legacy imports/manual drafts that only retain links.
  const storeReview = !!previous?.relationReview || !!previous?.suggestedRelations ||
    relations.some(r => r.mode !== 'link' || r.reason);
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
    ...(domain ? {domain} : {}),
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
  if (input.cardTime !== undefined && input.cardTime !== candidateTime(previous, now)) {
    const time = parseCardTime(input.cardTime);
    const source = importMeta(previous);
    if (source) {
      // Keep the original ID, raw metadata, layout and source digest unchanged.
      row.importMeta = JSON.stringify({...source, createdAt:time.value});
    } else row.createdAt = time.stamp;
  }
  // The candidate editor has moved legacy outgoing relations into the body.
  // Clear only their source metadata, otherwise a removed derivation could
  // reappear when the import is materialized. Preserve original digest/layout.
  if (input.bodyRelations && row.importMeta) {
    const source = importMeta(row);
    const meta = list(source.meta,'noteDerivations').length
      ? replaceMeta(source.meta,'noteDerivations','[]') : source.meta;
    if (meta !== source.meta) row.importMeta=JSON.stringify({...source,meta});
  }
  // RTDB removes empty arrays. Keep expected records identical across retries.
  delete row.suggestedLinks;
  delete row.suggestedGroups;
  delete row.relationReview;
  if (storeReview && relations.length) row.relationReview = relations;
  if (suggestedLinks.length) row.suggestedLinks = suggestedLinks;
  if (suggestedGroups.length) row.suggestedGroups = suggestedGroups;
  if (input.incomingLinks !== undefined) {
    const incoming = unique(values(input.incomingLinks));
    if (incoming.length > 32 || incoming.some(v=>!bounded(v,180))) throw Error('被引用最多 32 筆。');
    delete row.incomingLinks;
    if (incoming.length) row.incomingLinks = incoming;
  }
  if (input.organizationConfirmed) row.organizationConfirmed = true;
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
  const relations = normalizeReview(relationsFor(draft));
  const selected = adoptedLinks(relations);
  const content = withRelationBody(draft.content, relations, id);
  let raw;
  if (before) {
    raw = target.raw.trimEnd() + '\n\n## ' + draft.title + '\n\n' + content;
  } else if (source) {
    raw = markdown({id, title: draft.title, body: content, type: draft.type, raw: source.meta,
      createdAt: stamp, groups, links: selected, positions: source.positions});
  } else {
    raw = '# ' + draft.title + '\n\n' + content;
    for (const [k, v] of Object.entries({
      id,
      type: draft.type,
      noteCreatedAt: stamp,
      createdAt: stamp,
    }))
      if (v) raw = replaceMeta(raw, k, v);
  }
  const combined = unique([
    ...(field(raw, 'groups') ? list(raw, 'groups') : values(before?.groups)),
    ...groups,
  ]);
  const links = unique([...list(raw, 'noteLinks'), ...selected]).filter((v) => v !== id);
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
export function incomingTargets(draft, nodes, targetId) {
  return values(draft.incomingLinks).filter(id=>id!==targetId).map(id=>{
    const node = nodes.get(id);
    if (!node?.firebaseKey) throw Error('找不到被引用來源：' + id);
    return {id,key:assertKey(node.firebaseKey)};
  });
}

// A reverse reference belongs to the existing source card's noteLinks. When
// reverse references are selected, commit them together with the new/merged
// card in one cards-subtree CAS. No other card's title or body is changed.
export function withIncoming(snapshot, locked, candidateId, target, nodes = new Map()) {
  const root = snapshot || {};
  const current = root[target.key] || null;
  if (!sameRecord(current,target.before)) throw Error('正式卡片有變動，請重新讀取。');
  const result = {...root, [target.key]:materialize(locked,candidateId,target)};
  for (const {id,key} of Object.values(locked.promotion.incoming || {})) {
    if (key === target.key) continue;
    const row = root[key];
    const source = nodes.get(id);
    // Use the existing reader's canonical document for legacy rows only when
    // that exact Firebase record is still current. No guessed reconstruction.
    const raw = typeof row?.rawContent === 'string' && field(row.rawContent,'id') && /^#[ \t]+/m.test(row.rawContent)
      ? row.rawContent : source && sameRecord(row,source.firebaseOriginal) ? source.rawContent : null;
    if (typeof raw !== 'string' || (field(raw,'id') || row.id || key) !== id)
      throw Error('被引用來源已移除或變更 ID：' + id);
    const links = list(raw,'noteLinks');
    if (!links.includes(target.id))
      result[key] = {...row,rawContent:replaceMeta(raw,'noteLinks',JSON.stringify([...links,target.id])),
        updatedAt:new Date().toISOString()};
  }
  return result;
}
export async function promote({ db, path, candidateId, expected, draft, target, nodes = new Map() }) {
  const ref = db.ref('aiCandidates/' + assertKey(candidateId));
  let locked = expected;
  if (expected.status === 'pending') {
    if (candidatePool(expected) !== 'candidate') throw Error('請先將卡片移入備選區，再正式收錄。');
    if (candidatePool(draft) !== 'candidate') throw Error('備選狀態已變更。');
    const incoming = incomingTargets(draft,nodes,target.id);
    const promotion = {
      ...(incoming.length ? {incoming} : {}),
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
      await compareWrite(ref, locked, { ...pending, status: 'pending', pool: 'candidate' });
      throw Error('正式卡片有變動，已保留備選內容。請重載卡片庫再試。');
    }
    if (Object.values(locked.promotion.incoming || {}).length) {
      const allRef = db.ref(path);
      const all = (await allRef.once('value')).val();
      let next;
      try { next = withIncoming(all,locked,candidateId,target,nodes); }
      catch(e) {
        const {promotion,...pending} = locked;
        await compareWrite(ref,locked,{...pending,status:'pending',pool:'candidate'});
        throw e;
      }
      await compareWrite(allRef,all,next);
    } else await compareWrite(official, current, materialize(locked, candidateId, target));
  }
  await compareWrite(ref, locked, { ...locked, status: 'accepted', updatedAt: Date.now() });
  return id;
}
