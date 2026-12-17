import { splitFrontmatter, replaceMeta, editableBody } from '../markdown-editor.js?v=1.3.7';
export const format = 'note/1.8';
export const images =
  /!\[((?:\\.|[^\]\\\n])*)\]\(\s*(?:<([^>\n]+)>|((?:[^()\s]|\([^()]*\))+))(?:\s+"[^"]*")?\s*\)/g;
// Skip Markdown code examples and escaped image syntax without changing source offsets.
export function imageRefs(body, pattern = images) {
  const tokens = /(^`{3,}[^\n]*\n[\s\S]*?^`{3,}\s*$|^~{3,}[^\n]*\n[\s\S]*?^~{3,}\s*$|`[^`\n]*`)/gm;
  const masked = body.replace(tokens, (m) => ' '.repeat(m.length));
  return [...masked.matchAll(pattern)]
    .filter((m) => !m.index || body[m.index - 1] !== '\\')
    .map((m) => {
      const original = body.slice(m.index, m.index + m[0].length);
      const actual = [...original.matchAll(pattern)][0];
      if (actual) actual.index = m.index;
      return actual || m;
    });
}
export function imageMarkdown(name, path) {
  return (
    '![' + name.replace(/[\\[\]]/g, '\\$&').replace(/[\r\n]/g, ' ') + '](<' + path.replace(/>/g, '%3E') + '>)'
  );
}
export async function sha256(data) {
  const bytes =
    typeof data === 'string'
      ? new TextEncoder().encode(data)
      : data instanceof Blob
        ? await data.arrayBuffer()
        : data;
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
export function field(raw, key) {
  const line = splitFrontmatter(raw)
    .meta.split('\n')
    .find((l) => l.startsWith(key + ':'));
  const value = line?.slice(key.length + 1).trim() || '';
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value);
    } catch {}
  }
  return value.replace(/^'|'$/g, '');
}
export function list(raw, key) {
  const value = field(raw, key);
  try {
    const a = JSON.parse(value);
    if (Array.isArray(a)) return a.filter((x) => typeof x === 'string');
  } catch {}
  return value ? [value] : [];
}
export function card(raw, id, title) {
  const body = splitFrontmatter(raw).body;
  const heading = body.match(/^(?:[ \t]*\n)*#[ \t]+([^\n]+)/)?.[1].trim();
  id = String(field(raw, 'id') || id || '').trim();
  if (!id || /[\r\n]/.test(id)) throw Error('缺少有效卡片 ID');
  return {
    id,
    title: heading || title || id,
    body: heading ? editableBody(raw, heading) : body,
    raw,
    type: field(raw, 'type') || '概念卡',
    createdAt: field(raw, 'noteCreatedAt') || field(raw, 'createdAt'),
    groups: field(raw, 'groups') ? list(raw, 'groups') : list(raw, 'domain'),
    links: list(raw, 'noteLinks'),
    positions: [],
    issues: [],
  };
}
export function markdown(c) {
  let raw = splitFrontmatter(c.raw || '').meta + '# ' + c.title.replace(/[\r\n]/g, ' ') + '\n\n' + c.body;
  for (const [k, v] of Object.entries({
    id: JSON.stringify(c.id),
    type: JSON.stringify(c.type),
    groups: JSON.stringify(c.groups),
    noteLinks: JSON.stringify(c.links),
    notePositions: JSON.stringify(c.positions),
    noteCreatedAt: c.createdAt ? JSON.stringify(c.createdAt) : undefined,
  }))
    if (v) raw = replaceMeta(raw, k, v);
  return raw;
}
