import { compareWrite } from '../card-recovery.js?v=2.1.1';
import { splitFrontmatter } from '../markdown-editor.js?v=1.3.7';
import { field, imageRefs, sha256 } from '../exchange/schema.js';
import { layout } from '../exchange/layout.js';
import { assertSourceId, importMeta } from './candidate-source.js';
import { editDraft } from './ai-inbox.js';

export const importProvider = '檔案匯入';
export async function sourceDigest(c) {
  return sha256(JSON.stringify([c.id, c.title, c.body, c.type, c.createdAt, c.groups, c.links, c.positions, splitFrontmatter(c.raw).meta]));
}
export async function importId(uid, id) {
  return 'import-' + await sha256(uid + '\0' + assertSourceId(id).toLowerCase());
}
export function importedDraft(c, user, digest, position) {
  if (!/^[a-f0-9]{64}$/.test(digest || '')) throw Error('未驗證來源內容');
  const meta = JSON.stringify({
    id: assertSourceId(c.id),
    meta: splitFrontmatter(c.raw).meta,
    createdAt: c.createdAt || '',
    positions: c.positions || [],
    layout: c.positions?.length ? position : null,
    digest,
  });
  if (meta.length > 100000) throw Error('原始屬性過大，請縮小後再匯入');
  return {
    ...editDraft({
      title: c.title,
      content: c.body || '\n',
      type: c.type,
      domain: field(c.raw, 'domain'),
      suggestedGroups: c.groups,
      suggestedLinks: c.links,
    }, { importMeta: meta }, user),
    provider: importProvider,
  };
}
// At most one candidate per owner and source ID. A repeated import never edits
// a reviewed, archived or accepted candidate, even from another device.
export async function importCandidates({db, workspace, user, digests, upload, guard, trashPath, report = () => {}}) {
  const result = { added: [], duplicates: [], skipped: [], errors: [] };
  const positions = layout(workspace.cards);
  const recycled = new Set(trashPath ? Object.values((await db.ref(trashPath).once('value')).val() || {})
    .filter(r => r?.kind === 'candidate' && !r.restoredAt).map(r => r.originalKey) : []);
  guard();
  const prepared = [];
  for (const c of workspace.cards) {
    try {
      const digest = digests.get(c.id);
      const key = await importId(user.uid, c.id);
      if (recycled.has(key)) throw Error('原始卡片在回收桶，請先還原或永久刪除。');
      const draft = importedDraft(c, user, digest, positions.get(c.id));
      const ref = db.ref('aiCandidates/' + key);
      prepared.push({c, ref, draft});
    } catch (e) {
      result.skipped.push(c.id);
      result.errors.push(c.title + '：' + (e.code || e.message));
    }
  }
  const uploaded = new Set();
  for (let i = 0; i < prepared.length; i++) {
    const {c, ref, draft} = prepared[i];
    guard();
    report('同步匯入區 ' + (i + 1) + ' / ' + prepared.length + '…');
    try {
      const old = (await ref.once('value')).val();
      if (old) {
        if (importMeta(old)?.digest === importMeta(draft).digest) result.duplicates.push(c.id);
        else throw Error('此原始 ID 已有備選卡片，未覆蓋');
        continue;
      }
      for (const m of imageRefs(c.body)) {
        const path = (m[2] || m[3]).replace(/^\.\.\//, '');
        if (/^https?:\/\//i.test(path) || uploaded.has(path)) continue;
        guard();
        const blob = workspace.assets.get(path);
        if (!blob) throw Error('缺少附件');
        await upload(blob);
        uploaded.add(path);
      }
      guard();
      await compareWrite(ref, null, draft);
      result.added.push(c.id);
    } catch (e) {
      guard();
      // A simultaneous identical upload is also an idempotent success.
      let latest;
      try { latest = (await ref.once('value')).val(); } catch {}
      let duplicate = false;
      try { duplicate = latest && importMeta(latest)?.digest === importMeta(draft).digest; } catch {}
      if (duplicate) result.duplicates.push(c.id);
      else {
        result.skipped.push(c.id);
        result.errors.push(c.title + '：' + (e.code || e.message));
      }
    }
  }
  return result;
}
