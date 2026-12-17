import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizePastedTableRows,buildEditableHtmlTable,extractTableRowsFromPlainText,extractTableRowsFromHtml} from '../assets/js/ui/table-paste.js';
test('table paste normalizes whitespace and pads rows',()=>{assert.deepEqual(normalizePastedTableRows([[' a ','b'],['  '],['c']]),[['a','b'],['c','']]);assert.deepEqual(extractTableRowsFromPlainText('a\tb\r\nc\td'),[['a','b'],['c','d']]);assert.deepEqual(extractTableRowsFromPlainText('a\nb'),[]);assert.deepEqual(extractTableRowsFromHtml('<p>no table</p>'),[]);});
test('table paste escapes cell content and keeps editable trailing paragraph',()=>{const html=buildEditableHtmlTable([['<x>'],['&']],s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'));assert.ok(html.includes('<th>&lt;x&gt;</th>'));assert.ok(html.includes('<td>&amp;</td>'));assert.ok(html.endsWith('<p><br></p>'));assert.equal(buildEditableHtmlTable([],String),'');});
