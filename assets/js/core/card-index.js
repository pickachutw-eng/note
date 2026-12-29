import {list} from '../exchange/schema.js';
import { safeDecode, splitFrontmatter } from '../markdown-editor.js?v=1.3.7';

export function normalizeTitle(str = '') {
      return str.trim().replace(/\.md$/i, '').replace(/^#\s+/, '').trim();
    }

export function normalizeLinkKey(str = '') {
      return normalizeTitle(str).toLowerCase();
    }

export function markdownTarget(href) {
  const path = href.replace(/^<|>$/g, '').split('#')[0].trim();
  if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(path) || !/\.md$/i.test(path)) return '';
  const name = safeDecode(path.split('/').pop().slice(0, -3));
  return name.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i)?.[0] || name.trim();
}

function escapeLabel(label) {
  return label.replace(/[\\[\]*_`~]/g, '\\$&').replace(/[\r\n]+/g, ' ');
}

export function cardReference(id, title, anchor = '', tooltip = '') {
  const file = encodeURIComponent(id).replace(/\(/g, '%28').replace(/\)/g, '%29');
  return '[' + escapeLabel(title) + '](./' + file + '.md' + anchor + tooltip + ')';
}

// Match opaque spans first so neither indexing nor a rename touches examples,
// attachment labels, or metadata. Unclosed fences protect the rest of the body.
const referenceTokens = new RegExp([
  /^ {0,3}(?<fence>`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:^ {0,3}\k<fence>[\t ]*$|(?![\s\S])))?/,
  /^(?: {4}|\t)[^\n]*/,
  /(?<ticks>`+)[\s\S]*?\k<ticks>(?!`)/,
  /\\./,
  /!?\[\[(?<wiki>[^\]|#\n]+)(?<fragment>#[^\]|\n]*)?(?:\|(?<alias>[^\]\n]*))?\]\]/,
  /!?\[(?<label>(?:\\.|[^\\[\]\n])*)\]\((?<href><[^>\n]*>|(?:[^()\n]|\([^()\n]*\))*?)(?<tooltip>[ \t]+"[^"\n]*")?\)/,
  /!?\[(?<direct>[^\[\]\n]+?\.md)\](?!\()/,
].map((pattern) => pattern.source).join('|'), 'gim');

export const DERIVATION_MARKER = 'note:derivation';
export const isDerivationTitle = title => title === DERIVATION_MARKER || String(title || '').startsWith(DERIVATION_MARKER + ' ');
const tooltipTitle = tooltip => (tooltip || '').trim().slice(1, -1);
export function referenceKind(source) {
  let kind = 'reference';
  mapReferences(source, (token, target, label, anchor, tooltip) => {
    if (isDerivationTitle(tooltipTitle(tooltip))) kind = 'derivation';
    return token;
  });
  return kind;
}

export function setReferenceKind(source, kind) {
  return mapReferences(source, (token, target, label, anchor, tooltip) => {
    const title = tooltipTitle(tooltip);
    const derived = isDerivationTitle(title);
    if (derived === (kind === 'derivation')) return token;
    const next = derived ? title.slice(DERIVATION_MARKER.length).trimStart() : DERIVATION_MARKER + (title ? ' ' + title : '');
    return cardReference(target, label || target, anchor, next ? ' "' + next + '"' : '');
  });
}

function mapReferences(raw, visit) {
  const { meta, body } = splitFrontmatter(raw);
  const mapped = body.replace(referenceTokens, (source, ...args) => {
    const { wiki, fragment, alias, label, href, tooltip, direct } = args.at(-1);
    if (source.startsWith('!')) return source;
    if (wiki) return visit(source, normalizeTitle(wiki), alias, fragment || '', '', 'wiki');
    if (!href && !direct) return source;
    const path = (href || direct).replace(/^<|>$/g, '');
    const target = markdownTarget(path);
    if (!target) return source;
    const anchor = path.includes('#') ? path.slice(path.indexOf('#')) : '';
    return visit(source, target, label?.replace(/\\(.)/g, '$1'), anchor, tooltip || '', 'md');
  });
  return mapped === body ? raw : meta + mapped;
}

export function extractInternalLinks(content) {
  const raw = String(content || '');
  const links = new Set(list(raw, 'noteLinks'));
  mapReferences(raw, (source, target, label, anchor, tooltip) => {
    if (target && !isDerivationTitle(tooltipTitle(tooltip))) links.add(target);
    return source;
  });
  return [...links];
}

export function extractDerivationLinks(content) {
  const raw = String(content || '');
  const links = new Set(list(raw, 'noteDerivations'));
  mapReferences(raw, (source, target, label, anchor, tooltip) => {
    if (target && isDerivationTitle(tooltipTitle(tooltip))) links.add(target);
    return source;
  });
  return [...links];
}

export function renameReferences(raw, id, oldTitle, newTitle, uniqueTitle) {
  return mapReferences(raw, (source, target, label, anchor, tooltip, kind) => {
    const byId = target === id;
    if (!byId && !(uniqueTitle && target === oldTitle)) return source;
    // Custom aliases are authored text. Only refresh the automatic label.
    if (byId && label !== oldTitle) return source;
    const next = label && label !== oldTitle && label !== oldTitle + '.md' ? label : newTitle;
    if (kind === 'wiki' && !/[\]|#]/.test(id) && !/[\]]/.test(next))
      return '[[' + id + anchor + '|' + next + ']]';
    return cardReference(id, next, anchor, tooltip);
  });
}

export function buildAliasIndex(nodes) {
      const index = new Map();
      // An explicit ID must win even if an earlier card has that title.
      for (const node of nodes) index.set(normalizeLinkKey(node.id), node.id);
      for (const node of nodes) {
        const filename = (node.path || '').split('/').pop() || '';
        for (const value of [node.title,filename]) {
          const alias = normalizeLinkKey(value);
          if (alias && !index.has(alias)) index.set(alias,node.id);
        }
      }
      return index;
    }

export function dedupeLinks(links) {
      const seen = new Set();
      return links.filter(link => {
        const key = JSON.stringify([link.kind || "internal", sourceId(link), targetId(link)]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }

export function sourceId(link) {
      return typeof link.source === 'object' ? link.source.id : link.source;
    }

export function targetId(link) {
      return typeof link.target === 'object' ? link.target.id : link.target;
    }

export function createCardIndex() {
  let exact = new Map();
  let aliases = new Map();
  return {
    refresh(nodes) {
      exact = new Map(nodes.map((node) => [node.id, node]));
      aliases = buildAliasIndex(nodes);
      for (const node of nodes) {
        if (!exact.has(node.title)) exact.set(node.title, node);
      }
    },
    get aliases() { return aliases; },
    resolve(target) {
      const raw = String(target || '').trim();
      if (!raw) return null;
      const clean = raw.replace(/^\[\[|\]\]$/g, '').split('#')[0].trim();
      return clean ? exact.get(clean) || null : null;
    }
  };
}
