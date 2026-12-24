// Fixed families for familiar names. Other roots use the same eight muted
// hues, assigned by name so a filtered view or a different load order is stable.
export const ungroupedColor = '#939393';
const families = ['#7e9fc1', '#c9a36b', '#8eb39a', '#c58b83', '#a294c4', '#68abae', '#a5ae78', '#c58fac'];
const roots = new Map([
  ['思想與知識', 0], ['政治與社會', 1], ['科學與技術', 2], ['自我與生活', 3],
  ['理論', 0], ['事件', 1], ['未來', 2], ['自我', 3], ['宇宙', 4],
]);
const shades = new Map([
  ['思想與知識/知識論', '#6689af'], ['思想與知識/清代經學', '#94b2d0'],
  ['思想與知識/技術哲學', '#52779c'], ['政治與社會/國際政治', '#d8b981'],
  ['政治與社會/社會理論', '#b58b50'], ['科學與技術/人工智慧', '#719d80'],
  ['科學與技術/宇宙與物理', '#a4c5ae'], ['自我與生活/自我探索', '#b57670'],
  ['自我與生活/身體與健康', '#d5a39c'],
]);

export function cleanGroupPath(value) {
  return typeof value === 'string'
    ? value.split(/[\/／]/).map((s) => s.trim()).filter(Boolean).join('/')
    : '';
}

function hash(text) {
  let h = 2166136261;
  for (const c of text.normalize('NFC')) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return (h ^ (h >>> 16)) >>> 0;
}

export function customColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : '';
}

function shade(hex, path) {
  const n = hash(path);
  const amount = 0.085 + (n % 140) / 1000;
  const towards = (n & 256) ? 255 : 0;
  return '#' + hex.slice(1).match(/../g).map((part) => {
    const v = parseInt(part, 16);
    return Math.round(v + (towards - v) * amount).toString(16).padStart(2, '0');
  }).join('');
}

// Only explicit overrides may start a new color below the second level.
// Ignoring the leaf's own override previews the result of restoring automatic color.
export function groupColor(path, overrides = new Map(), ignoreSelf = false) {
  path = cleanGroupPath(path);
  if (!path) return ungroupedColor;
  const parts = path.split('/');
  const root = parts[0];
  const override = (key) => ignoreSelf && key === path ? '' : customColor(overrides.get(key));
  const manualRoot = override(root);
  const base = manualRoot || families[roots.get(root) ?? hash(root) % families.length];
  if (parts.length === 1) return base;
  for (let i = parts.length; i >= 2; i--) {
    const chosen = override(parts.slice(0, i).join('/'));
    if (chosen) return chosen;
  }
  const branch = root + '/' + parts[1];
  return (!manualRoot && shades.get(branch)) || shade(base, branch);
}

export function newPath(value) {
  if (/[;；\r\n]/.test(value) || value.split(/[/／]/).some(s=>!s.trim() || /^\.{1,2}$/.test(s.trim()))) return '';
  return cleanGroupPath(value);
}
