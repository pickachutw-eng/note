import {images} from '../exchange/schema.js';
import {attachmentHTML} from './attachments.js';
import {linkWebText} from './web-links.js';
export function createMarkdownRenderer({normalizeTitle,safeDecode,escapeHtml,escapeAttr,escapeRegExp}) {
    let markdownItRenderer = null;

    function getMarkdownItRenderer() {
      if (markdownItRenderer) return markdownItRenderer;
      if (typeof window === 'undefined' || typeof window.markdownit !== 'function') return null;

      const md = window.markdownit({
        html: false,
        linkify: true,
        breaks: true,
        typographer: false
      });
      md.inline.ruler.before('emphasis','card_underline',(s,silent)=>{
        const start=s.pos;if(s.src.slice(start,start+2)!=='++')return false;
        const end=s.src.indexOf('++',start+2);if(end<0||end>=s.posMax||!s.src.slice(start+2,end).trim())return false;
        if(!silent){
          s.push('u_open','u',1).markup='++';
          const inner=[];md.inline.parse(s.src.slice(start+2,end),md,s.env,inner);
          for(const t of inner)s.tokens.push(t);
          s.push('u_close','u',-1).markup='++';
        }
        s.pos=end+2;return true;
      });
      md.renderer.rules.image = (tokens,i) => {const t=tokens[i];return attachmentHTML(t.attrGet("src"),t.content,escapeHtml)};
      md.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
        const token = tokens[index];
        if (token.markup === 'linkify' && /^https?:/i.test(token.attrGet('href'))) token.attrSet('data-bare-url', '');
        return renderer.renderToken(tokens, index, options);
      };
      md.renderer.rules.table_open = () => '<div class="md-table-wrap"><table class="md-table">';
      md.renderer.rules.table_close = () => '</table></div>';
      markdownItRenderer = md;
      return markdownItRenderer;
    }

    function renderMarkdown(content = '') {
      const normalized = String(content || '').replace(/\r\n?/g, '\n');
      const md = getMarkdownItRenderer();
      if (md) {
        try {
          return enhanceRenderedMarkdownLinks(md.render(normalized));
        } catch (error) {
          console.warn('markdown-it 渲染失敗，改用內建簡易渲染器：', error);
        }
      }
      return enhanceRenderedMarkdownLinks(renderMarkdownFallback(normalized));
    }

    function extractMarkdownTables(content = '') {
      const lines = String(content || '').split('\n');
      const out = [];
      const tables = [];
      let i = 0;

      while (i < lines.length) {
        if (isMarkdownTable(lines, i)) {
          const tableLines = [lines[i], lines[i + 1]];
          i += 2;
          while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
            tableLines.push(lines[i]);
            i += 1;
          }
          const token = `CARDTABLETOKEN${tables.length}`;
          tables.push({ token, html: renderMarkdownTable(tableLines) });
          if (out.length && out[out.length - 1] !== '') out.push('');
          out.push(token, '');
          continue;
        }
        out.push(lines[i]);
        i += 1;
      }

      return { content: out.join('\n'), tables };
    }

    function restoreMarkdownTables(html = '', tables = []) {
      return tables.reduce((nextHtml, table) => {
        const tokenPattern = escapeRegExp(table.token);
        return nextHtml
          .replace(new RegExp(`<p>\\s*${tokenPattern}\\s*</p>`, 'g'), table.html)
          .replace(new RegExp(tokenPattern, 'g'), table.html);
      }, html);
    }

    function getMarkdownCardTargetFromHref(href = '') {
      const cleanHref = String(href || '').replace(/\\([()])/g, '$1').split('#')[0].trim();
      if (/^(?:https?:)?\/\//i.test(cleanHref) || !cleanHref || !/\.md$/i.test(cleanHref)) return '';
      const uuid=cleanHref.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      if(uuid)return uuid[0];
      const fileName = cleanHref.split('/').pop() || '';
      if (!fileName) return '';
      try {
        return normalizeTitle(safeDecode(fileName));
      } catch (_) {
        return normalizeTitle(fileName);
      }
    }

    function buildInternalCardLinkElement(target, label = target, source = '') {
      const span = document.createElement('span');
      span.setAttribute('role', 'button');
      span.setAttribute('tabindex', '0');
      span.className = 'internal-card-link';
      span.dataset.target = target;
      if(source)span.dataset.mdSource=source;
      span.textContent = `[${String(label || target).trim()}]`;
      span.dataset.renderedText = span.textContent;
      return span;
    }

    function replaceWikiLinksInTextNode(textNode) {
      const text = textNode.nodeValue || '';
      const wikiLinkPattern = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g;
      if (!wikiLinkPattern.test(text)) return;
      wikiLinkPattern.lastIndex = 0;

      const fragment = document.createDocumentFragment();
      let lastIndex = 0;
      let match;
      while ((match = wikiLinkPattern.exec(text))) {
        if (match.index > lastIndex) fragment.append(document.createTextNode(text.slice(lastIndex, match.index)));
        const target = normalizeTitle(String(match[1] || '').trim());
        if (target) fragment.append(buildInternalCardLinkElement(target, match[2] || target, match[0]));
        lastIndex = match.index + match[0].length;
      }
      if (lastIndex < text.length) fragment.append(document.createTextNode(text.slice(lastIndex)));
      textNode.replaceWith(fragment);
    }

    function enhanceRenderedMarkdownLinks(html = '') {
      if (typeof document === 'undefined') return html;
      const template = document.createElement('template');
      template.innerHTML = html;

      template.content.querySelectorAll('a[href]').forEach(anchor => {
        if (anchor.hasAttribute('data-bare-url') && anchor.childNodes.length === 1 &&
            anchor.firstChild.nodeType === Node.TEXT_NODE && /^(https?:\/\/|www\.)/i.test(anchor.textContent)) {
          linkWebText(anchor.firstChild);
          return;
        }
        anchor.removeAttribute('data-bare-url');
        const target = getMarkdownCardTargetFromHref(anchor.getAttribute('href') || '');
        if (target) {
          const href=anchor.getAttribute('href')||'',label=anchor.textContent||target;
          const source='['+label.replace(/[\[\]]/g,'\\$&')+'](<'+href.replace(/>/g,'%3E')+'>)';
          anchor.replaceWith(buildInternalCardLinkElement(target,label,source));
          return;
        }
        anchor.classList.add('external-link');
        anchor.setAttribute('target', '_blank');
        anchor.setAttribute('rel', 'noopener noreferrer');
      });

      const linkedTextNodes = [];
      const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!/\[\[[^\]]+\]\]/.test(node.nodeValue || '')) return NodeFilter.FILTER_REJECT;
          const parent = node.parentElement;
          if (parent?.closest('a, code, pre, .internal-card-link')) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      while (walker.nextNode()) linkedTextNodes.push(walker.currentNode);
      linkedTextNodes.forEach(replaceWikiLinksInTextNode);

      // Also handle URLs next to CJK text and the built-in fallback renderer.
      const urls = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (urls.nextNode()) {
        const node = urls.currentNode;
        if (/https?:\/\/|www\./i.test(node.data) && !node.parentElement?.closest('a')) nodes.push(node);
      }
      nodes.forEach(node => linkWebText(node));
      return template.innerHTML;
    }

    function renderMarkdownFallback(content = '') {
      const normalized = String(content || '').replace(/\r\n?/g, '\n');
      const lines = normalized.split('\n');
      const blocks = [];
      let i = 0;

      while (i < lines.length) {
        const line = lines[i];

        if (!line.trim()) {
          i += 1;
          continue;
        }

        if (/^\s*---\s*$/.test(line)) {
          blocks.push('<hr class="md-hr">');
          i += 1;
          continue;
        }

        if (/^```/.test(line.trim())) {
          const lang = line.trim().slice(3).trim();
          const codeLines = [];
          i += 1;
          while (i < lines.length && !/^```/.test(lines[i].trim())) {
            codeLines.push(lines[i]);
            i += 1;
          }
          if (i < lines.length) i += 1;
          blocks.push(`<pre><code class="lang-${escapeAttr(lang)}">${escapeHtml(codeLines.join('\n'))}</code></pre>`);
          continue;
        }

        if (isMarkdownTable(lines, i)) {
          const tableLines = [];
          tableLines.push(lines[i], lines[i + 1]);
          i += 2;
          while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
            tableLines.push(lines[i]);
            i += 1;
          }
          blocks.push(renderMarkdownTable(tableLines));
          continue;
        }

        const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
        if (headingMatch) {
          const level = headingMatch[1].length;
          blocks.push(`<h${level}>${renderInlineMarkdown(headingMatch[2].trim())}</h${level}>`);
          i += 1;
          continue;
        }

        if (/^\s*[-*]\s+/.test(line)) {
          const items = [];
          while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
            items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
            i += 1;
          }
          blocks.push(`<ul>${items.map(item => `<li>${renderInlineMarkdown(item)}</li>`).join('')}</ul>`);
          continue;
        }

        if (/^\s*\d+\.\s+/.test(line)) {
          const items = [];
          while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
            items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
            i += 1;
          }
          blocks.push(`<ol>${items.map(item => `<li>${renderInlineMarkdown(item)}</li>`).join('')}</ol>`);
          continue;
        }

        if (/^>\s?/.test(line)) {
          const quote = [];
          while (i < lines.length && /^>\s?/.test(lines[i])) {
            quote.push(lines[i].replace(/^>\s?/, ''));
            i += 1;
          }
          blocks.push(`<blockquote>${quote.map(q => renderInlineMarkdown(q)).join('<br>')}</blockquote>`);
          continue;
        }

        const para = [];
        while (
          i < lines.length &&
          lines[i].trim() &&
          !/^(#{1,4})\s+/.test(lines[i]) &&
          !/^\s*[-*]\s+/.test(lines[i]) &&
          !/^\s*\d+\.\s+/.test(lines[i]) &&
          !/^>\s?/.test(lines[i]) &&
          !/^```/.test(lines[i].trim()) &&
          !isMarkdownTable(lines, i)
        ) {
          para.push(lines[i]);
          i += 1;
        }
        blocks.push(`<p>${renderInlineMarkdown(para.join('\n'))}</p>`);
      }

      return blocks.join('');
    }

    function isMarkdownTable(lines, index) {
      if (index + 1 >= lines.length) return false;
      const header = lines[index];
      const separator = lines[index + 1];
      return /^\s*\|.*\|\s*$/.test(header) && /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*$/.test(separator);
    }

    function renderMarkdownTable(tableLines) {
      const rows = tableLines.map(parseMarkdownTableRow);
      const headers = rows[0] || [];
      const bodyRows = rows.slice(2);
      return `
        <div class="md-table-wrap">
          <table class="md-table">
            <thead><tr>${headers.map(cell => `<th>${renderInlineMarkdown(cell)}</th>`).join('')}</tr></thead>
            <tbody>
              ${bodyRows.map(row => `<tr>${row.map(cell => `<td>${renderInlineMarkdown(cell)}</td>`).join('')}</tr>`).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    function parseMarkdownTableRow(line) {
      return line
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map(cell => cell.trim());
    }

    function renderInlineMarkdown(text = '') {
      const chunks=String(text).split(/(`[^`]*`)/g);
      if(chunks.length>1)return chunks.map((part,i)=>i%2?'<code>'+escapeHtml(part.slice(1,-1))+'</code>':renderInlineMarkdown(part)).join('');
      const match=String(text).matchAll(images).next().value;
      if(match)return renderInlineMarkdown(text.slice(0,match.index))+attachmentHTML(match[2]||match[3],match[1],escapeHtml,match[0])+renderInlineMarkdown(text.slice(match.index+match[0].length));
      let out = escapeHtml(String(text));
      out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
      out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
      out = out.replace(/\[([^\[\]\n]+)\]\((.+?\.md(?:#.+?)?)\)/gi, (_, label, href) => {
        if (/^https?:\/\//i.test(href)) return `<a href="${href.replace(/"/g, '&quot;')}">${label}</a>`;
        const cleanHref = String(href || '').replace(/\\([()])/g, '$1').split('#')[0].trim();
        const fileName = cleanHref.split('/').pop() || '';
        const target = normalizeTitle(safeDecode(fileName));
        const cleanLabel = normalizeTitle(String(label || target));
        return `<span role="button" tabindex="0" class="internal-card-link" data-target="${escapeHtml(target)}">[${escapeHtml(cleanLabel)}]</span>`;
      });
      out = out.replace(/\[([^\[\]\n]+?\.md)\](?!\()/gi, (_, fileLabel) => {
        const fileName = String(fileLabel || '').split('/').pop() || '';
        const target = normalizeTitle(safeDecode(fileName));
        const cleanLabel = normalizeTitle(fileName);
        return `<span role="button" tabindex="0" class="internal-card-link" data-target="${escapeHtml(target)}">[${escapeHtml(cleanLabel)}]</span>`;
      });
      out = out.replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_, target, alias) => {
        const label = alias || target;
        const cleanLabel = normalizeTitle(String(label || target));
        return `<span role="button" tabindex="0" class="internal-card-link" data-target="${escapeHtml(target)}">[${escapeHtml(cleanLabel)}]</span>`;
      });
      return out;
    }




return {getMarkdownItRenderer,renderMarkdown,extractMarkdownTables,restoreMarkdownTables,getMarkdownCardTargetFromHref,buildInternalCardLinkElement,replaceWikiLinksInTextNode,enhanceRenderedMarkdownLinks,renderMarkdownFallback,isMarkdownTable,renderMarkdownTable,parseMarkdownTableRow,renderInlineMarkdown};
}
