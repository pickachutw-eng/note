import {images,list} from '../exchange/schema.js';
import { safeDecode } from '../markdown-editor.js?v=1.3.7';

export function normalizeTitle(str = '') {
      return str.trim().replace(/\.md$/i, '').replace(/^#\s+/, '').trim();
    }

export function normalizeLinkKey(str = '') {
      return normalizeTitle(str).toLowerCase();
    }

export function extractInternalLinks(content) {
      // 支援三種格式：
      // 1. [卡片名稱](./卡片名稱.md)
      // 2. [卡片名稱.md]
      // 3. 舊格式 [[卡片名稱]]
      const text = String(content || '').replace(images, '');
      const links = list(text,'noteLinks');

      const markdownLinkMatches = [...text.matchAll(/\[([^\[\]\n]+)\]\((<?[^()\n]+?\.md(?:#[^()\n]*?)?>?)(?:\s+"[^"\n]*")?\)/gi)];
      markdownLinkMatches.forEach(m => {
        const href = String(m[2] || '').replace(/^<|>$/g,'').replace(/\\([()])/g, '$1').split('#')[0].trim();
        if (/^(?:https?:)?\/\//i.test(href)) return;
        const uuid=href.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
        if(uuid){links.push(uuid[0]);return}
        const fileName = href.split('/').pop() || '';
        const value = normalizeTitle(safeDecode(fileName));
        if (value) links.push(value);
      });

      const directMdMatches = [...text.matchAll(/\[([^\[\]\n]+?\.md)\](?!\()/gi)];
      directMdMatches.forEach(m => {
        const fileName = String(m[1] || '').split('/').pop() || '';
        const value = normalizeTitle(safeDecode(fileName));
        if (value) links.push(value);
      });

      const legacyMatches = [...text.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g)];
      legacyMatches.forEach(m => {
        const value = normalizeTitle(m[1]);
        if (value) links.push(value);
      });

      return [...new Set(links.filter(Boolean))];
    }

export function buildAliasIndex(nodes) {
      const index = new Map();
      for (const node of nodes) {
        const filename = (node.path || '').split('/').pop() || '';
        for (const value of [node.title,node.id,filename,filename.replace(/\.md$/i,'')]) {
          const alias = normalizeLinkKey(value);
          if (alias && !index.has(alias)) index.set(alias,node.id);
        }
      }
      return index;
    }

export function dedupeLinks(links) {
      const seen = new Set();
      return links.filter(link => {
        const key = `${link.source}=>${link.target}`;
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
      exact = new Map();
      aliases = buildAliasIndex(nodes);
      for (const node of nodes) {
        for (const key of [node.id, node.title]) if (!exact.has(key)) exact.set(key, node);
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
