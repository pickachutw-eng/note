import {field} from '../exchange/schema.js';
import { normalizeTitle, extractInternalLinks } from './card-index.js';
import { splitFrontmatter, editableBody, replaceMeta, replaceBody } from '../markdown-editor.js?v=1.3.7';
import { state } from '../state.js';
export function escapeRegExp(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
export function createCardFields({ escapeAttr, escapeHtml }) {
  function extractFirstMarkdownH1(content) {
    const normalized = String(content || '').replace(/\r\n?/g, '\n');
    if (!normalized.trim()) return '';
    const body = splitFrontmatter(normalized).body;
    const first = body.match(/^#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/m);
    return first ? normalizeTitle(first[1]) : '';
  }

  function extractTitle(content, fallbackName) {
    // 地圖節點標題一律以 Markdown 內容中的第一個 H1（# 標題）為準；
    // 不讀取 YAML / Firebase 的 title、name、cardTitle 欄位。
    return extractFirstMarkdownH1(content) || normalizeTitle(fallbackName);
  }

  function extractCardId(content, fallbackId) {
    const id=field(content,'id');
    if(id)return id;
    const fmId = content.match(/^---[\s\S]*?\bid:\s*(.+?)\s*$/m);
    if (fmId) {
      return fmId[1].replace(/^['"]|['"]$/g, '').trim();
    }
    return normalizeTitle(fallbackId);
  }

  function extractTags(content) {
    const frontmatterTags = content.match(/^---[\s\S]*?\btags:\s*([^\n]+)$/m);
    const tags = new Set();
    if (frontmatterTags) {
      frontmatterTags[1]
        .replace(/[\[\]]/g, '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .forEach((t) => tags.add(t.replace(/^#/, '')));
    }
    const inline = content.match(/(^|\s)#([\p{L}0-9_\-\/]+)/gu) || [];
    inline.forEach((m) => tags.add(m.trim().replace(/^#/, '')));
    return [...tags];
  }

  function getBodyAfterMeta(content) {
    return splitFrontmatter(content).body.trim();
  }
  function stripLeadingTitleHeading(content, title) {
    return editableBody(String(content || '').trim(), title).trim();
  }

  function parseMetaValue(content, key) {
    const { meta } = splitFrontmatter(content);
    if (!meta) return '';
    const line = meta
      .split('\n')
      .find((line) => new RegExp('^' + escapeRegExp(key) + '[ \t]*:', 'i').test(line));
    return line
      ? line
          .slice(line.indexOf(':') + 1)
          .trim()
          .replace(/^['"]|['"]$/g, '')
      : '';
  }

  function parseCardType(content) {
    const normalized = String(content || '').replace(/\r\n?/g, '\n');

    // 你的卡片格式不是 YAML frontmatter，而是：
    // 標題
    //
    // type: 資料卡
    // ...
    // ---
    // 正文
    // 所以這裡直接讀取第一個 --- 之前的 metadata 區塊
    const metaBlock = normalized.includes('\n---')
      ? normalized.split('\n---')[0]
      : normalized.split(/\n#{1,6}\s+/).slice(0, 1)[0] || normalized;

    const typeLine = metaBlock
      .split('\n')
      .map((line) => line.trim())
      .find((line) => /^type\s*:/i.test(line));

    if (!typeLine) return 'concept';

    const raw = typeLine
      .replace(/^type\s*:/i, '')
      .trim()
      .replace(/^['"]|['"]$/g, '');

    if (raw === '概念卡') return 'concept';
    if (raw === '資料卡') return 'source';
    if (raw === '問題卡') return 'question';
    if (raw === '判斷卡') return 'judgment';

    return 'concept';
  }

  function cardParsers() {
    return {
      extractTitle,
      extractCardId,
      extractTags,
      extractInternalLinks,
      getBodyAfterMeta,
      parseCardType,
      parseMetaValue,
    };
  }
  function pickFirstValue(obj, keys, fallback = '') {
    for (const key of keys) {
      if (obj && obj[key] !== undefined && obj[key] !== null && String(obj[key]).trim() !== '') {
        return obj[key];
      }
    }
    return fallback;
  }

  const DETAIL_TYPE_OPTIONS = [
    { value: 'concept', label: '概念卡' },
    { value: 'question', label: '問題卡' },
    { value: 'source', label: '資料卡' },
    { value: 'judgment', label: '判斷卡' },
  ];
  function getTypeLabelByKey(typeKey = '') {
    return (
      state.typeConfig[typeKey]?.label ||
      DETAIL_TYPE_OPTIONS.find((item) => item.value === typeKey)?.label ||
      typeKey ||
      '概念卡'
    );
  }

  function getTypeKeyByLabel(label = '') {
    const raw = String(label || '').trim();
    const found = DETAIL_TYPE_OPTIONS.find((item) => item.value === raw || item.label === raw);
    return found?.value || 'concept';
  }

  function buildOptions(options, currentValue) {
    const values = new Set(options.map((option) => (typeof option === 'string' ? option : option.value)));
    const normalizedOptions = [...options];
    if (currentValue && !values.has(currentValue)) normalizedOptions.unshift(currentValue);
    return normalizedOptions
      .map((option) => {
        const value = typeof option === 'string' ? option : option.value;
        const label = typeof option === 'string' ? option : option.label;
        return `<option value="${escapeAttr(value)}" ${value === currentValue ? 'selected' : ''}>${escapeHtml(label)}</option>`;
      })
      .join('');
  }

  function setMetaValue(content, key, value) {
    return replaceMeta(content, key, value);
  }

  function setLeadingTitle(content, title) {
    const { meta, body } = splitFrontmatter(content);
    const safeTitle = String(title || '').trim() || '未命名卡片';
    const heading = /^#[ \t]+.+$/m;
    // Use a callback so titles containing dollar signs are taken literally.
    return meta + (heading.test(body)
      ? body.replace(heading, () => '# ' + safeTitle)
      : '# ' + safeTitle + '\n\n' + body);
  }

  function setBodyContent(content, title, body) {
    return replaceBody(content, title, body);
  }

  return {
    extractFirstMarkdownH1,
    extractTitle,
    extractCardId,
    getBodyAfterMeta,
    stripLeadingTitleHeading,
    parseMetaValue,
    cardParsers,
    pickFirstValue,
    DETAIL_TYPE_OPTIONS,
    getTypeLabelByKey,
    getTypeKeyByLabel,
    buildOptions,
    setMetaValue,
    setLeadingTitle,
    setBodyContent,
  };
}
