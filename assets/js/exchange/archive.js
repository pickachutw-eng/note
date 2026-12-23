import { field, card, markdown, imageRefs, format, sha256, imageMarkdown } from './schema.js';
import { extractInternalLinks } from '../core/card-index.js';
import { safePath } from './files.js';
import { managed, validateImage } from '../data/attachments.js';
export function embedded(path) {
  const data = path.match(/^data:(image\/(?:png|jpeg|gif|webp));base64,(.+)$/i);
  if (data) return new Blob([Uint8Array.from(atob(data[2]), (c) => c.charCodeAt(0))], { type: data[1] });
}
export async function pack(cards, read) {
  const files = new Map(),
    records = [],
    assets = new Map(),
    ids = new Set();
  for (const c of cards) {
    if (ids.has(c.id) || !c.title.trim()) throw Error('重複 ID 或空白標題 ' + c.id);
    ids.add(c.id);
    let body = '',
      start = 0;
    for (const m of imageRefs(c.body)) {
      const path = m[2] || m[3];
      if (/^https?:\/\//i.test(path)) continue;
      const file = embedded(path) || (await read(path, c));
      if (!file) throw Error('缺少附件 ' + c.title + ' / ' + path);
      validateImage(file);
      const hash = await sha256(file),
        key = 'assets/' + hash;
      if (managed.test(path) && managed.exec(path)[1] !== hash) throw Error('附件雜湊不符');
      files.set(key, file);
      if (!assets.has(key)) assets.set(key, { path: key, type: file.type, names: [] });
      const name =
        m[1].replace(/\\([\\[\]])/g, '$1') ||
        (path.startsWith('data:') ? 'image.' + file.type.split('/')[1] : path.split('/').pop().slice(0, 100));
      const names = assets.get(key).names;
      if (!names.includes(name)) names.push(name);
      body += c.body.slice(start, m.index) + imageMarkdown(name, '../' + key);
      start = m.index + m[0].length;
    }
    body += c.body.slice(start);
    const file = 'cards/' + (await sha256(c.id)) + '.md';
    files.set(file, new Blob([markdown({ ...c, body })]));
    records.push({
      id: c.id,
      file,
      groups: c.groups,
      links: c.links,
      references: extractInternalLinks(body),
      positions: c.positions,
    });
  }
  files.set('metadata/cards.json', new Blob([JSON.stringify(records)]));
  files.set('metadata/attachments.json', new Blob([JSON.stringify([...assets.values()])]));
  const entries = [];
  for (const [path, file] of files) entries.push({ path, bytes: file.size, sha256: await sha256(file) });
  files.set('manifest.json', new Blob([JSON.stringify({ format, entries }, null, 2)]));
  return files;
}
export async function unpack(files) {
  async function json(path) {
    return JSON.parse(await files.get(path).text());
  }
  const manifest = await json('manifest.json');
  if (manifest.format !== format || manifest.entries.length !== files.size - 1) throw Error('版本或檔案數不符');
  const checked = new Set(['manifest.json']);
  for (const entry of manifest.entries) {
    const path = safePath(entry.path),
      blob = files.get(path);
    if (checked.has(path) || !blob || blob.size !== entry.bytes || (await sha256(blob)) !== entry.sha256)
      throw Error('完整性檢查失敗 ' + path);
    checked.add(path);
  }
  const cards = [],
    ids = new Set(),
    assets = new Map();
  for (const item of await json('metadata/attachments.json')) {
    const hash = managed.exec(item.path)?.[1],
      file = files.get(item.path);
    if (!hash || !file || hash !== (await sha256(file)) || assets.has(item.path)) throw Error('附件索引無效');
    const blob = file.slice(0, file.size, item.type);
    validateImage(blob);
    assets.set(item.path, blob);
  }
  for (const r of await json('metadata/cards.json')) {
    if (
      !r.id ||
      typeof r.id !== 'string' ||
      ids.has(r.id) ||
      r.file !== 'cards/' + (await sha256(r.id)) + '.md'
    )
      throw Error('卡片 ID 錯誤或重複');
    const c = card(await files.get(r.file).text());
    if (
      JSON.stringify(JSON.parse(field(c.raw, 'notePositions') || '[]')) !== JSON.stringify(r.positions) ||
      c.id !== r.id ||
      JSON.stringify(r.groups) !== JSON.stringify(c.groups) ||
      JSON.stringify(r.links) !== JSON.stringify(c.links)
    )
      throw Error('卡片與索引不符 ' + r.id);
    if (
      !Array.isArray(r.positions) ||
      r.positions.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || typeof p.board !== 'string')
    )
      throw Error('無效座標');
    for (const m of imageRefs(c.body)) {
      const path = m[2] || m[3];
      if (!/^https?:\/\//i.test(path) && !assets.has(path.replace(/^\.\.\//, '')))
        throw Error('附件未列於索引');
    }
    c.path = r.file;
    c.positions = r.positions;
    ids.add(c.id);
    cards.push(c);
  }
  if (!cards.length || files.size !== cards.length + assets.size + 3) throw Error('資料包項目不完整');
  return { cards, assets, trash: [], conflicts: [], unresolved: [] };
}
export async function exportZip(cards, read, guard = () => {}) {
  const cache = new Map();
  const files = await pack(cards, (path, c) => {
    if (!managed.test(path)) return read(path, c);
    if (!cache.has(path)) cache.set(path, read(path, c));
    return cache.get(path);
  });
  await unpack(files);
  const zip = new window.JSZip();
  for (const [path, file] of files) zip.file(path, await file.arrayBuffer());
  const blob = await zip.generateAsync({ type: 'blob' });
  guard();
  download(blob, 'note-1.8-' + Date.now() + '.zip');
}
export function download(blob, name) {
  const a = document.createElement('a');
  a.download = name;
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
