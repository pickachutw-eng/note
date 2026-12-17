import test from 'node:test';
import assert from 'node:assert/strict';
import {createShellController} from '../assets/js/ui/shell-controller.js';
test('detail width clamps to available app space and minimum',()=>{const els={app:{clientWidth:800}};const c=createShellController({els});assert.equal(c.clampDetailWidth(900),560);assert.equal(c.clampDetailWidth(100),280);els.app.clientWidth=1200;assert.equal(c.clampDetailWidth(900),720);});
