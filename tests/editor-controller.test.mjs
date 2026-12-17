import test from 'node:test';
import assert from 'node:assert/strict';
import {mountCardEditor} from '../assets/js/ui/editor-controller.js';
test('missing card mounts safe fallback and disposable lifecycle',()=>{const root={};const dispose=mountCardEditor('missing',root,{state:{nodeMap:new Map()}});assert.equal(root.textContent,'找不到卡片。');assert.equal(typeof dispose,'function');assert.doesNotThrow(dispose);});
