import { imageRefs, imageMarkdown } from '../assets/js/exchange/schema.js';
import { safeDecode } from '../assets/js/markdown-editor.js?v=1.3.7';
import { uuid } from './import.js?v=2.2.5';
// Preserve source offsets when normalizing nonstandard image references.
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
export function typed(blob, name) {
  const ext = name.split('.').pop().toLowerCase();
  if (blob.type && blob.type !== 'application/octet-stream') return blob;
  return blob.slice(0, blob.size, 'image/' + (ext === 'jpg' ? 'jpeg' : ext));
}
