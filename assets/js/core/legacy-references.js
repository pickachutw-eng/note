import { list } from '../exchange/schema.js';
import { splitFrontmatter, editableBody, replaceBody, replaceMeta } from '../markdown-editor.js?v=1.3.7';
import { extractInternalLinks, extractDerivationLinks, setReferenceKind, buildAliasIndex, normalizeLinkKey, cardReference } from './card-index.js';

// Expose old metadata-only references as editable Markdown, without writing
// Firebase on load. The existing conditional save persists this on next edit.
export function exposeLegacyReferences(node, nodes, aliases = buildAliasIndex([...nodes.values()])) {
  const raw = node.rawContent || '';
  const hidden = list(raw, 'noteLinks');
  const derived = list(raw, 'noteDerivations');
  if (!hidden.length && !derived.length) return false;
  const body = editableBody(raw, node.title);
  const resolve = value => nodes.has(value) ? value : (aliases.get(normalizeLinkKey(value)) || value);
  const seen = new Set(extractInternalLinks(splitFrontmatter(raw).body).map(resolve));
  const extra = [];
  for (const value of hidden) {
    const id = resolve(value);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    extra.push(cardReference(id, nodes.get(id)?.title || value));
  }
  const derivationSeen = new Set(extractDerivationLinks(splitFrontmatter(raw).body).map(resolve));
  for (const value of derived) {
    const id = resolve(value);
    if (!id || derivationSeen.has(id)) continue;
    derivationSeen.add(id);
    extra.push(setReferenceKind(cardReference(id, nodes.get(id)?.title || value), 'derivation'));
  }
  let next = raw;
  if (hidden.length) next = replaceMeta(next, 'noteLinks', '[]');
  if (derived.length) next = replaceMeta(next, 'noteDerivations', '[]');
  const cleared = next;
  if (extra.length) {
    const section = '## 引用\n\n' + extra.map(ref => '- ' + ref).join('\n');
    next = replaceBody(next, node.title, body.trimEnd() + (body.trim() ? '\n\n' : '') + section);
    // If the document ends in an unclosed code fence, append would hide
    // links inside code. In that case put them before the unchanged body.
    const indexed = new Set(extractInternalLinks(next).map(resolve));
    const indexedDerivations = new Set(extractDerivationLinks(next).map(resolve));
    if (hidden.some(value => !indexed.has(resolve(value))) || derived.some(value => !indexedDerivations.has(resolve(value)))) {
      next = replaceBody(cleared, node.title, section + '\n\n' + body);
    }
  }
  node.rawContent = next;
  node.links = extractInternalLinks(next);
  node.refCount = node.links.length;
  node.content = splitFrontmatter(next).body;
  return true;
}
