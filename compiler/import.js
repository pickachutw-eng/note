import { card, field, sha256 } from '../assets/js/exchange/schema.js';
import { unzip, safePath } from '../assets/js/exchange/files.js';
export const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
export function idOf(v) {
  const value = v && typeof v === 'object' ? v.id ?? v.uuid ?? v.cardId : v;
  const id = typeof value === 'string' || Number.isFinite(value) ? String(value).trim() : '';
  return id.length === 36 && uuid.test(id) ? id.toLowerCase() : id;
}
export const deleted = (v) =>
  !!(v?.deletedAt || v?.deleted_at || v?.isDeleted || v?.isTrashed || v?.trashed || v?.inTrash || v?.deleted === true);
const record = v => !!v && typeof v === 'object' && !Array.isArray(v);
const rowValue = v => record(v) || typeof v === 'string' || Number.isFinite(v);
export function rows(obj, ...keys) {
  for (const key of keys) {
    const value = obj?.[key];
    if (Array.isArray(value)) return value.filter(rowValue);
    if (record(value)) return Object.entries(value)
      .filter(([,item]) => rowValue(item) || item === true)
      .map(([id,item]) => ({id, ...(record(item) ? item : {})}));
  }
  return [];
}
export function collectionProblems(obj, keys, warn) {
  for (const key of keys) {
    if (!Object.hasOwn(obj || {}, key)) continue;
    const value = obj[key];
    if (!Array.isArray(value) && !record(value)) { warn(key + ' 欄位格式不支援'); continue; }
    const invalid = Object.values(value).filter(item => !rowValue(item) && !(record(value) && item === true)).length;
    if (invalid) warn(key + ' 有 ' + invalid + ' 筆無法解析的資料');
  }
}
const cardKeys = ['cards','card','Cards','cardMap'];
const boardKeys = ['whiteboards','boards','whiteBoards'];
const trashKeys = ['trash','trashedCards','deletedCards'];
const rootKeys = [...cardKeys, ...boardKeys, ...trashKeys, 'sections','whiteboardCards','whiteboardObjects','placements','whiteboard_cards','connections','edges','links'];
const knownCardFields = new Set(['id','uuid','cardId','title','name','markdown','body','content','text','blocks','groups','type','createdAt','created_at','deletedAt','deleted_at','isDeleted','isTrashed','trashed','inTrash','deleted','links','references','whiteboards','placements']);
function fieldName(key) { return /^[a-zA-Z_][a-zA-Z0-9_-]{0,39}$/.test(key) ? key : '其他欄位'; }
function sourceCards(data, isAllData) {
  if (Array.isArray(data)) return isAllData ? data : [];
  for (const key of cardKeys) {
    const value = data?.[key];
    if (Array.isArray(value)) return value;
    if (record(value)) return Object.entries(value).map(([id, item]) => record(item) ? {id,...item} : null);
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
  const warnings = new Set();
  const warn = (path, message) => warnings.add(path + '：' + message);
  const cards = new Map(),
    trash = new Set(),
    conflicts = [],
    sources = [],
    assets = new Map(),
    docs = [];
  for (const [path, file] of files) {
    if (/\.json$/i.test(path)) {
      const isAllData = /(?:^|\/)all-data(?:\s*\(\d+\))?\.json$/i.test(path);
      let json;
      try { json = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); }
      catch { warn(path, 'JSON 語法無法解析，已略過此檔'); continue; }
      const data = json?.data ?? json;
      const entries = sourceCards(data, isAllData);
      for (const source of new Set([json, data])) {
        collectionProblems(source, rootKeys, message => warn(path, message));
        for (const t of rows(source, ...trashKeys)) {
          const id = idOf(t);
          if (id) trash.add(id); else warn(path, '垃圾桶項目缺少有效識別碼');
        }
        if (record(source)) {
          for (const key of Object.keys(source)) {
            if (!rootKeys.includes(key) && !(source === json && key === 'data'))
              warn(path, '未支援欄位 ' + fieldName(key));
          }
        }
      }
      if (!entries.length && !rootKeys.some(key => rows(data, key).length)) {
        warn(path, '未找到可解析的卡片或白板（' + describe(data) + '）');
        continue;
      }
      sources.push(data);
      for (const item of entries) {
        if (!record(item)) { warn(path, '無法解析的卡片項目'); continue; }
        const id = idOf(item.id ?? item.uuid ?? item.cardId);
        if (!id) { warn(path, 'JSON 卡片缺少識別碼'); continue; }
        if (deleted(item)) { trash.add(id); continue; }
        try {
          for (const key of Object.keys(item))
            if (!knownCardFields.has(key)) warn(path, '卡片未支援欄位 ' + fieldName(key));
          const body = item.markdown ?? item.body ?? item.content ?? item.text ?? item.blocks ?? '';
          const title = item.title ?? item.name;
          if (title != null && typeof title !== 'string') warn(path, '卡片標題欄位格式不支援');
          const c = card(plain(body), id, typeof title === 'string' ? title : undefined);
          c.id = id;
          c.original = item;
          if (item.groups != null) {
            if (Array.isArray(item.groups)) {
              c.groups = item.groups.filter(g => typeof g === 'string' && g.trim());
              if (c.groups.length !== item.groups.length) warn(path, '卡片 groups 欄位有無法解析的值');
            } else warn(path, '卡片 groups 欄位格式不支援');
          }
          if (item.type != null) {
            if (['概念卡', '資料卡', '問題卡', '判斷卡'].includes(item.type)) c.type = item.type;
            else warn(path, '卡片 type 欄位格式不支援，使用預設類型');
          }
          const createdAt = item.createdAt ?? item.created_at;
          if (createdAt != null) {
            if (typeof createdAt === 'string' || Number.isFinite(createdAt)) c.createdAt = String(createdAt);
            else warn(path, '卡片建立時間欄位格式不支援');
          }
          collectionProblems(item, ['links','references','whiteboards','placements'], message => warn(path, '卡片 ' + message));
          if (typeof body !== 'string') {
            c.issues.push('結構化正文需核對');
            if (!c.body.trim()) warn(path, '卡片結構化正文無法解析，保留其他可用欄位');
          }
          if (!c.body.trim()) c.issues.push('空白正文需核對');
          if (cards.has(id)) {
            conflicts.push(item);
            cards.get(id).issues.push('重複 UUID');
            continue;
          }
          cards.set(id, c);
        } catch {
          warn(path, '部分卡片內容無法解析，已略過');
        }
      }
    } else if (/\.md$/i.test(path)) docs.push([path, file]);
    else assets.set(path, file);
  }
  const unknown = [...warnings];
  const diagnostic = '無法辨識 ' + unknown.join('、');
  if (unknown.length && !allowPartial) throw Error(diagnostic + '。未匯入');
  if (unknown.length && !docs.length && !cards.size)
    throw Error(diagnostic + '。找不到 Markdown 或可解析的 JSON 卡片，未匯入');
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
  if (unknown.length && !cards.size) throw Error(diagnostic + '。沒有可用卡片，未匯入');
  const titles = new Map();
  for (const c of cards.values()) titles.set(c.title, (titles.get(c.title) || 0) + 1);
  for (const c of cards.values()) if (titles.get(c.title) > 1) c.issues.push('標題重複');
  return { cards: [...cards.values()], assets, sources, unknown, trash: [...trash], conflicts };
}
