import { imageRefs, imageMarkdown, sha256 } from '../assets/js/exchange/schema.js';
import { safeDecode } from '../assets/js/markdown-editor.js?v=1.3.7';
import { filename, menu, bindImages } from '../assets/js/ui/attachments.js?v=1.8.27';
import { uuid } from './import.js';
import { validateImage } from '../assets/js/data/attachments.js';
// Preserve source offsets for repair and removal, even for nonstandard exports.
const extra =
  /!\[\[([^\]\n|]+?\.(?:jpe?g|png|webp|gif))(?:\|[^\]\n]*)?\]\]|!\[([^\]\n]*)\]\(\s*((?:[^<>()\n]|\([^()\n]*\))*?\.(?:jpe?g|png|webp|gif))\s*\)/gi;
function refs(body) {
  const standard = imageRefs(body);
  const others = imageRefs(body, extra).filter(
    (m) => !standard.some((n) => m.index < n.index + n[0].length && n.index < m.index + m[0].length),
  );
  for (const m of others) {
    const path = m[1] || m[3];
    m[1] = m[2] || '';
    m[2] = path;
    m.extra = true;
  }
  return [...standard, ...others].sort((a, b) => a.index - b.index);
}
export function previewBody(body) {
  let output = '',
    start = 0;
  for (const m of refs(body)) {
    if (!m.extra) continue;
    output += body.slice(start, m.index) + imageMarkdown(m[1], m[2]);
    start = m.index + m[0].length;
  }
  return output + body.slice(start);
}
export function mediaSummary(w, c) {
  const links = refs(c.body);
  const matched = links.filter((m) => !locate(w.assets, c.path, m[2] || m[3]).issue).length;
  return (
    '圖片引用 ' +
    links.length +
    ' · 已配對 ' +
    matched +
    ' · 未配對 ' +
    (links.length - matched) +
    (matched ? '。按「預覽」後點擊檔名展開。' : '')
  );
}
const cache = new Map();
export function clearMedia() {
  for (const url of cache.values()) URL.revokeObjectURL(url);
  cache.clear();
}
function normalize(path) {
  const parts = [];
  for (const part of safeDecode(path).replaceAll('\\', '/').split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part.normalize('NFC'));
  }
  return parts.join('/');
}
export function locate(assets, source, path) {
  if (/^data:image\/(png|jpeg|webp|gif);base64,/i.test(path)) return { url: path };
  path = path.split(/[?#]/)[0];
  const joined = normalize((source || '').split('/').slice(0, -1).concat(path).join('/'));
  if (assets.has(joined)) return { key: joined };
  const clean = normalize(path);
  if (assets.has(clean)) return { key: clean };
  const names = [...assets.keys()];
  const matches = names.filter((k) => normalize(k).endsWith('/' + clean));
  const candidates = matches.length
    ? matches
    : names.filter((k) => normalize(k).split('/').pop() === clean.split('/').pop());
  if (!candidates.length) {
    const lower = clean.toLowerCase();
    const suffix = names.filter((k) => ('/' + normalize(k).toLowerCase()).endsWith('/' + lower));
    candidates.push(
      ...(suffix.length
        ? suffix
        : names.filter((k) => normalize(k).split('/').pop().toLowerCase() === lower.split('/').pop())),
    );
  }
  const id = clean.split('/').pop().match(uuid)?.[0].toLowerCase();
  if (!candidates.length && id)
    candidates.push(...names.filter((name) => name.split('/').pop().toLowerCase().includes(id)));
  return candidates.length === 1
    ? { key: candidates[0] }
    : { issue: candidates.length ? '配對衝突' : '缺少圖片' };
}
export function mediaIssues(w, c) {
  return refs(c.body).flatMap((m) => {
    const path = m[2] || m[3],
      result = locate(w.assets, c.path, path);
    return result.issue ? [result.issue + ' ' + path] : [];
  });
}
export function typed(blob, name) {
  const ext = name.split('.').pop().toLowerCase();
  if (blob.type && blob.type !== 'application/octet-stream') return blob;
  return blob.slice(0, blob.size, 'image/' + (ext === 'jpg' ? 'jpeg' : ext));
}
export async function addImage(w, file) {
  validateImage(file);
  const key = 'assets/' + (await sha256(file));
  w.assets.set(key, file);
  return imageMarkdown(file.name, '../' + key);
}
function localUrl(w, c, path) {
  const result = locate(w.assets, c.path, path);
  if (result.url) return result.url;
  if (result.issue) throw Error(result.issue);
  const file = w.assets.get(result.key);
  validateImage(typed(file, result.key));
  if (!cache.has(file)) cache.set(file, URL.createObjectURL(typed(file, result.key)));
  return cache.get(file);
}
export function thumbnails(w, c) {
  const links = refs(c.body);
  const gallery = document.createElement('div');
  if (!links.length) return document.createDocumentFragment();
  gallery.className = 'thumbnails';
  gallery.setAttribute('role', 'group');
  gallery.setAttribute('aria-label', '圖片預覽');
  for (const m of links) {
    const path = m[2] || m[3];
    const label = filename(path, m[1]);
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.setAttribute('aria-expanded', 'false');
    const caption = document.createElement('span');
    caption.textContent = label;
    tile.title = label;
    tile.append(caption);
    const fail = (message) => {
      tile.disabled = true;
      tile.classList.add('issue');
      tile.textContent = label + ' · ' + message;
    };
    try {
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.onerror = () => fail('圖片無法顯示');
      img.src = localUrl(w, c, path);
      tile.prepend(img);
      tile.onclick = () =>
        tile.setAttribute('aria-expanded', String(tile.getAttribute('aria-expanded') !== 'true'));
    } catch (error) {
      fail(error.message);
    }
    gallery.append(tile);
  }
  return gallery;
}
export function bindMedia(root, w, c, change) {
  const resolve = (path) => localUrl(w, c, path);
  const elements = [...root.querySelectorAll('.note-image')];
  for (const el of elements) {
    const problem = locate(w.assets, c.path, el.dataset.path).issue;
    if (problem) {
      el.classList.add('missing');
      el.title = problem + (change ? '，右鍵重新配對' : '，退回編輯池以重新配對');
    }
  }
  bindImages(root, resolve, (el) => {
    if (!change) return menu(el, resolve);
    const body = c.body,
      matches = refs(body),
      m = matches[elements.indexOf(el)];
    const replace = (next) => {
      if (!m || body !== c.body || matches.length !== elements.length)
        throw Error('請在 Markdown 原始碼中確認圖片位置');
      change(body.slice(0, m.index) + next + body.slice(m.index + m[0].length));
    };
    menu(
      el,
      resolve,
      (name, path) => replace(name ? imageMarkdown(name, path) : ''),
      () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.onchange = async () => {
          try {
            if (input.files[0]) replace(await addImage(w, input.files[0]));
          } catch (e) {
            alert(e.message);
          }
        };
        input.click();
      },
    );
  });
}
