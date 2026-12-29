import test from 'node:test';
import assert from 'node:assert/strict';
import {createMarkdownRenderer} from '../assets/js/ui/markdown-renderer.js';
const escapeHtml=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const renderer=createMarkdownRenderer({normalizeTitle:s=>s.replace(/\.md$/i,''),safeDecode:decodeURIComponent,escapeHtml,escapeAttr:escapeHtml,escapeRegExp:s=>s});
test('fallback renders headings, tables and escaped HTML',()=>{
 const html=renderer.renderMarkdown('# Title\n\n| A | B |\n| --- | --- |\n| x | y |\n\n<script>');
 assert.match(html,/<h1>Title<\/h1>/);assert.match(html,/<td>x<\/td>/);assert.match(html,/&lt;script&gt;/);
});
test('internal links retain aliases and decoded targets',()=>{
 assert.match(renderer.renderMarkdown('[[Card|Alias]]'),/data-target="Card"[^>]*>\[Alias\]/);
 assert.equal(renderer.getMarkdownCardTargetFromHref('folder/A%20B.md#heading'),'A B');
});
test('web URLs ending in .md are external while relative paths remain card links',()=>{
 assert.equal(renderer.getMarkdownCardTargetFromHref('https://example.org/a.md#section'),'');
 assert.equal(renderer.getMarkdownCardTargetFromHref('./a.md#section'),'a');
});

test('fallback carries derivation marker through internal Markdown links',()=>{
 assert.match(renderer.renderMarkdown('[B](./b.md "note:derivation")'),/href="\.\/b\.md" title="note:derivation">B/);
 assert.doesNotMatch(renderer.renderMarkdown('[B](javascript:example.md)'),/<a href="javascript:/);
});
