import { card, field, sha256 } from '../assets/js/exchange/schema.js';
import { unzip, safePath } from '../assets/js/exchange/files.js';
export const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
export function idOf(v) {
  const id = String(v?.id ?? v?.uuid ?? v?.cardId ?? v ?? '').trim();
  return id.length === 36 && uuid.test(id) ? id.toLowerCase() : id;
}
export const deleted = (v) =>
  !!(v.deletedAt || v.deleted_at || v.isDeleted || v.isTrashed || v.trashed || v.inTrash || v.deleted === true);
export function rows(obj, ...keys) {
  for (const key of keys) {
    const value = obj?.[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') return Object.entries(value).map(([id, item]) => ({ id, ...item }));
  }
  return [];
}
function plain(node) {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(plain).join('');
  if (node?.type === 'image' && node.attrs?.src)
    return '![' + (node.attrs.alt || '') + '](<' + node.attrs.src + '>)';
  const children = node?.content ?? node?.children ?? [];
  if (typeof node?.text === 'string') return node.text;
  if (!Array.isArray(children)) return plain(children);
  return children.map(plain).join(node?.type === 'doc' ? '\n\n' : '');
}
export async function collect(files, Zip) {
  const result = new Map();
  for (const f of files) {
    const entries = /\.zip$/i.test(f.name)
      ? await unzip(f, Zip)
      : [[safePath(f.webkitRelativePath || f.name), f]];
    for (const [path, blob] of entries) {
      if (result.has(path) && (await sha256(result.get(path))) !== (await sha256(blob))) {
        if (/all-data\.json$/i.test(path)) throw Error('重複路徑 ' + path);
        result.set('conflict-' + result.size + '/' + path, blob);
        continue;
      }
      result.set(path, blob);
    }
  }
  return result;
}
function describe(value) {
  if (Array.isArray(value)) return '陣列(' + value.length + ')';
  if (!value || typeof value !== 'object') return typeof value;
  const keys = Object.keys(value);
  return (
    keys
      .slice(0, 12)
      .map((k) => (/^[a-zA-Z_][a-zA-Z_-]{0,39}$/.test(k) ? k : '…'))
      .join(', ') || '空物件'
  );
}
export async function compile(files, { allowPartial = false } = {}) {
  const unknown = [];
  const cards = new Map(),
    trash = new Set(),
    conflicts = [],
    sources = [],
    assets = new Map(),
    docs = [];
  for (const [path, file] of files) {
    if (/(?:^|\/)all-data\.json$/i.test(path)) {
      const json = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
      const data = json?.data ?? json;
      const entries = Array.isArray(data) ? data : rows(data, 'cards', 'card', 'Cards', 'cardMap');
      for (const source of new Set([json, data]))
        for (const t of rows(source, 'trash', 'trashedCards', 'deletedCards')) trash.add(idOf(t));
      if (!entries.length && !rows(data, 'whiteboards').length) {
        unknown.push('All-Data.json 欄位（' + describe(data) + '）');
        continue;
      }
      sources.push(data);
      for (const item of entries) {
        const id = idOf(item.id ?? item.uuid ?? item.cardId);
        if (!id) throw Error('JSON 卡片缺少識別碼');
        if (deleted(item)) {
          trash.add(id);
          continue;
        }
        const body = item.markdown ?? item.body ?? item.content ?? item.text ?? item.blocks ?? '';
        const c = card(plain(body), id, item.title || item.name);
        c.id = id;
        c.original = item;
        if (Array.isArray(item.groups)) c.groups = item.groups.filter((g) => typeof g === 'string');
        if (typeof item.type === 'string' && ['概念卡', '資料卡', '問題卡', '判斷卡'].includes(item.type))
          c.type = item.type;
        c.createdAt = String(item.createdAt ?? item.created_at ?? c.createdAt);
        if (typeof body !== 'string') c.issues.push('結構化正文需核對');
        if (!c.body.trim()) c.issues.push('空白正文需核對');
        if (cards.has(id)) {
          conflicts.push(item);
          cards.get(id).issues.push('重複 UUID');
          continue;
        }
        cards.set(id, c);
      }
    } else if (/\.md$/i.test(path)) docs.push([path, file]);
    else assets.set(path, file);
  }
  const diagnostic = '無法辨識 ' + unknown.join('、');
  if (unknown.length && (!allowPartial || !docs.length))
    throw Error(
      diagnostic +
        '。' +
        (!docs.length ? '找不到 Markdown，請選含 .md 與圖片的匯出資料夾。' : '') +
        '未取代工作區',
    );
  const paired = new Set();
  for (const [path, file] of docs) {
    const raw = await file.text(),
      name = path.split('/').pop().slice(0, -3);
    const id = idOf(
      field(raw, 'uuid') ||
        name.match(uuid)?.[0] ||
        field(raw, 'id') ||
        'md-' + (await sha256(path)).slice(0, 24),
    );
    if (/(^|\/)(trash|垃圾桶)\//i.test(path)) {
      trash.add(id);
      continue;
    }
    const old = cards.get(id),
      c = card(raw, id, old?.title || name);
    c.id = id;
    c.path = path;
    if (field(raw, 'id') && idOf(field(raw, 'id')) !== id) c.issues.push('檔名 UUID 與 id 不同，採用 UUID');
    if (paired.has(id)) {
      if (old.raw !== raw) {
        conflicts.push({ path, raw });
        old.issues.push('Markdown 版本衝突');
      }
      continue;
    }
    if (old) {
      c.original = old.original;
      if (!field(raw, 'type')) c.type = old.type;
      c.groups = [...new Set([...c.groups, ...old.groups])];
      c.createdAt = old.createdAt || c.createdAt;
      c.issues.push(...old.issues);
      if (!c.body.trim() && old.body.trim()) c.body = old.body;
      if (c.body.trim()) c.issues = c.issues.filter((i) => i !== '空白正文需核對');
      if (old.body.trim() && c.body.trim() !== old.body.trim())
        c.issues.push('JSON 與 Markdown 正文不同，採用 Markdown');
    }
    cards.set(id, c);
    paired.add(id);
  }
  for (const id of trash) cards.delete(id);
  if (unknown.length && !cards.size) throw Error(diagnostic + '。沒有可用卡片，未取代工作區');
  const titles = new Map();
  for (const c of cards.values()) titles.set(c.title, (titles.get(c.title) || 0) + 1);
  for (const c of cards.values()) if (titles.get(c.title) > 1) c.issues.push('標題重複');
  return { cards: [...cards.values()], assets, sources, unknown, trash: [...trash], conflicts };
}
