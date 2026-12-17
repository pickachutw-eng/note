import test from 'node:test';
import assert from 'node:assert/strict';
import {createController as codec} from '../assets/js/data/firebase-codec.js';
import {createController as zip} from '../assets/js/data/zip-export.js';
import {createController as importer} from '../assets/js/data/markdown-import.js';
test('Firebase codec handles nested and empty collections',()=>{const c=codec({});assert.deepEqual(c.normalizeFirebaseDataToList(null),[]);assert.deepEqual(c.normalizeFirebaseDataToList({cards:{a:{title:'A'}}}),[{key:'a',value:{title:'A'}}]);assert.equal(c.normalizeCardTypeForMarkdown('source'),'資料卡');});
test('export timestamp retains format',()=>assert.equal(zip({}).formatExportDate(new Date(2026,11,17,13,2,3)),'20261217-130203'));
test('busy import exits before touching DOM',async()=>{await importer({getBusy:()=>true}).readFilesFromInput([]);});
