import test from 'node:test';
import assert from 'node:assert/strict';
import {card,markdown,sha256,images} from '../assets/js/exchange/schema.js';
import {extractInternalLinks} from '../assets/js/core/card-index.js';
test('legacy metadata survives and images do not add graph links',async()=>{
 const c=card('---\nid: old\ndomain: A\nstatus: OK\n---\n# Name\n\n![file.md](file.md) [[B]]');
 c.links=['uuid'];const text=markdown(c);
 assert.deepEqual(card(text).groups,['A']);assert.match(text,/status: OK/);
 assert.deepEqual(extractInternalLinks(text),['uuid','B']);
 assert.equal((await sha256('abc')).slice(0,8),'ba7816bf');
});
import {attachmentHTML} from '../assets/js/ui/attachments.js';
test('image markup defers media and escapes names',()=>{
 const html=attachmentHTML('data:image/png;base64,YQ==','<a>',s=>s.replaceAll('<','&lt;'));
 assert.ok(!html.includes('<img')&&!html.includes('<a>'));assert.match(html,/aria-expanded="false"/);
});
