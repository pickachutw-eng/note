// Hierarchy operations use the same canonical paths as the graph and card picker.
// Plan from fresh snapshots; compare complete affected records before saving so
// a concurrent editor cannot lose text, timestamps, revisions or attachments.
import { cleanGroupPath, newPath } from '../graph/group-colors.js';
import { ancestors } from '../graph/group-affinity.js';
import { replaceMeta, splitFrontmatter } from '../markdown-editor.js?v=1.3.7';
import { assertKey, compareWrite, sameRecord } from '../card-recovery.js?v=2.1.1';

const unique = values => [...new Set(values)];
export const groupPaths = values => unique((typeof values === 'string' ? [values] : Object.values(values || {}))
  .map(cleanGroupPath).filter(Boolean));
export const parentOf = path => path.split('/').slice(0, -1).join('/');
const under = (path, source) => path === source || path.startsWith(source + '/');
function formalPaths(card) {
  const raw = card?.rawContent || card?.markdown || card?.md || '';
  const line = splitFrontmatter(raw).meta.split('\n').find(line=>/^groups[ \t]*:/i.test(line));
  if (!line) return groupPaths(card?.groups);
  const value = line.slice(line.indexOf(':')+1).trim();
  try {
    const parsed = JSON.parse(value);
    if (typeof parsed === 'string') {
      try { return groupPaths(JSON.parse(parsed)); } catch { return groupPaths(parsed); }
    }
    return groupPaths(parsed);
  } catch { return groupPaths(value.replace(/^['"]|['"]$/g,'')); }
}
function activeCandidate(row) { return row && ['pending', 'archived', 'promoting'].includes(row.status); }
function rows(data, cardsPath, trashPath) {
  if (data.cards?.cards && typeof data.cards.cards === 'object')
    throw Error('舊版巢狀卡片庫不支援階層遷移，請先完成資料移轉。');
  const items = [];
  for (const [key, row] of Object.entries(data.cards || {}))
    if (row && typeof row === 'object') items.push({path: cardsPath + '/' + assertKey(key), row, kind: 'formal'});
  for (const [key, row] of Object.entries(data.candidates || {}))
    if (activeCandidate(row)) items.push({path: 'aiCandidates/' + assertKey(key), row, kind: 'candidate'});
  for (const [key, record] of Object.entries(data.trash || {})) {
    // A restored receipt is history; a live backup must follow the hierarchy
    // so restoring it cannot resurrect a renamed/deleted group.
    if (!record || record.restoredAt) continue;
    const path = trashPath + '/' + assertKey(key);
    if (record.payload && typeof record.payload === 'object') {
      items.push({path, row: record.payload, kind: record.kind === 'candidate' ? 'candidate' : 'formal', wrap: 'payload', record});
    } else if (record.card && typeof record.card === 'object') {
      items.push({path, row: record.card, kind: 'formal', wrap: 'card', record});
    } else if (typeof record === 'object') items.push({path, row: record, kind: 'formal'});
  }
  return items;
}
const itemPaths = item => item.kind === 'candidate' ? groupPaths(item.row.suggestedGroups) : formalPaths(item.row);
export function collectGroupPaths(data, cardsPath = 'cards', trashPath = cardsPath + '_trash') {
  return unique([...groupPaths(data.directory), ...rows(data, cardsPath, trashPath).flatMap(itemPaths)].flatMap(ancestors));
}
export async function readGroupData(db, cardsPath, trashPath) {
  const [directory, cards, candidates, trash] = await Promise.all(
    ['groupDirectory', cardsPath, 'aiCandidates', trashPath].map(async path => (await db.ref(path).once('value')).val()));
  return {directory, cards, candidates, trash};
}

export function planGroupChange(data, {source, destination = '', target = '', mode, cardsPath = 'cards', trashPath = cardsPath + '_trash', now = Date.now()}) {
  const known = collectGroupPaths(data, cardsPath, trashPath);
  if (!known.includes(source)) throw Error('群組已變更，請重新開啟管理中心。');
  const deleting = mode === 'delete' || mode === 'lift';
  const changed = deleting || source !== destination;
  if (!deleting && (!destination || newPath(destination) !== destination || (changed && under(destination, source))))
    throw Error('目標群組無效。');
  const rename = path => !under(path, source) ? path :
    mode === 'delete' || (mode === 'lift' && path === source) ? '' :
    mode === 'lift' ? [parentOf(source), path.slice(source.length + 1)].filter(Boolean).join('/') :
    destination + path.slice(source.length);
  if (changed) {
    const unaffected = new Set(known.filter(path => !under(path, source)));
    for (const p of known.filter(path => under(path, source))) {
      const next = rename(p);
      if (next && (next.length > 180 || unaffected.has(next))) throw Error('目標已有同名群組或路徑過長。');
    }
  }
  const changes = [];
  for (const item of rows(data, cardsPath, trashPath)) {
    const old = itemPaths(item);
    if (!changed || !old.some(p => under(p, source))) continue;
    if (item.kind === 'candidate' && item.row.status === 'promoting')
      throw Error('有卡片正在收錄，請完成收錄後再試。');
    const paths = unique(old.map(rename).filter(Boolean));
    const row = {...item.row};
    if (item.kind === 'candidate') {
      if (paths.length) row.suggestedGroups = paths; else delete row.suggestedGroups;
      // Owner modifications must not be superseded by an AI's stale draft.
      row.revision = (row.revision || 0) + 1;
      row.updatedAt = now;
      row.reviewed = true;
    } else {
      if (paths.length) row.groups = paths; else delete row.groups;
      for (const key of ['rawContent', 'markdown', 'md']) {
        if (typeof row[key] === 'string' && row[key])
          row[key] = replaceMeta(row[key], 'groups', JSON.stringify(paths));
      }
    }
    changes.push({path: item.path, before: item.record || item.row,
      after: item.wrap ? {...item.record, [item.wrap]: row} : row});
  }
  const ordered = unique(known.map(rename).filter(Boolean));
  if (!deleting && ['before','after','inside'].includes(mode)) {
    const i = ordered.indexOf(destination);
    if (i >= 0) ordered.splice(i, 1);
    const at = ordered.indexOf(target);
    ordered.splice(mode === 'before' && at >= 0 ? at : mode === 'after' && at >= 0 ? at + 1 : ordered.length, 0, destination);
  }
  return {changes, directory: {path: 'groupDirectory', before: data.directory, after: ordered.length ? ordered : null},
    source, changed, cardsPath, trashPath};
}

// Firebase provides no owner-only transaction spanning these independent
// protected roots. Use per-record CAS and publish the directory last. If a
// conflict interrupts the operation, restore confirmed writes conditionally;
// explicitly report any record that cannot be restored rather than overwriting
// new work or claiming success. A new assignment during migration is detected
// by a fresh scan before publishing the directory (not a global lock).
export async function commitGroupChange(db, plan, {guard = () => {}, report = () => {}} = {}) {
  const completed = [];
  let attempted;
  try {
    for (const change of plan.changes) {
      guard();
      attempted = change;
      const saved = await compareWrite(db.ref(change.path), change.before, change.after);
      completed.push({...change, saved});
      attempted = null;
      report(completed.length, plan.changes.length);
    }
    guard();
    if (plan.changed) {
      const latest = await readGroupData(db, plan.cardsPath, plan.trashPath);
      if (!sameRecord(latest.directory, plan.directory.before) ||
          rows(latest, plan.cardsPath, plan.trashPath).some(item => itemPaths(item).some(p => under(p, plan.source))))
        throw Error('群組或卡片在遷移期間又有變更，請重新整理後再試。');
    }
    guard();
    attempted = plan.directory;
    await compareWrite(db.ref(plan.directory.path), plan.directory.before, plan.directory.after);
    attempted = null;
  } catch (error) {
    // A network rejection can leave the last write's outcome unknown. Never
    // reverse a value from another editor unless it exactly matches our write.
    const unresolved = [];
    if (attempted) {
      try {
        guard();
        const current = (await db.ref(attempted.path).once('value')).val();
        if (sameRecord(current, attempted.after)) completed.push({...attempted, saved: current});
        else if (!sameRecord(current, attempted.before)) unresolved.push(attempted.path);
      } catch { unresolved.push(attempted.path); }
    }
    for (const change of completed.reverse()) {
      try { guard(); await compareWrite(db.ref(change.path), change.saved, change.before); }
      catch { unresolved.push(change.path); }
    }
    if (unresolved.length)
      throw Error('群組操作未完成，未覆寫其他操作的變更。請核對下列紀錄再重試：' + unique(unresolved).join('、'), {cause:error});
    throw Error('群組操作未完成，已撤回本次確認的修改：' + error.message, {cause:error});
  }
}
