import test from 'node:test';
import assert from 'node:assert/strict';
import {createCardIndex,extractInternalLinks} from '../assets/js/core/card-index.js';
test('index preserves exact lookup and first matching alias',()=>{
 const index=createCardIndex(), a={id:'a',title:'Alpha',path:'folder/Old.md'}, b={id:'b',title:'Alpha'};
 index.refresh([a,b]);
 assert.equal(index.resolve('[[Alpha#section]]'),a);
 assert.equal(index.resolve('alpha'),null);
 assert.equal(index.aliases.get('old'),'a');
 index.refresh([b]);
 assert.equal(index.resolve('Alpha'),b);
 assert.equal(index.resolve('a'),null);
 assert.equal(index.aliases.has('old'),false);
});
test('supported reference formats are deduplicated',()=>{
 assert.deepEqual(extractInternalLinks('[A](./A.md) [B.md] [[A]] [[C#section|label]]'),['A','B','C']);
});
test('external Markdown files do not create graph edges',()=>{
 assert.deepEqual(extractInternalLinks('[web](https://example.org/page.md) [card](./local.md)'),['local']);
});
