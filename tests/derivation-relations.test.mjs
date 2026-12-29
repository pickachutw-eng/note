import test from 'node:test';
import assert from 'node:assert/strict';
import { derivationIds } from '../assets/js/core/derivations.js';
import { exposeLegacyReferences } from '../assets/js/core/legacy-references.js';
import { buildAliasIndex, extractInternalLinks, setReferenceKind, referenceKind, renameReferences } from '../assets/js/core/card-index.js';
import { buildInitialLinks, rebuildLinkState, updateOutgoingLinks } from '../assets/js/core/link-engine.js';
import { buildDisplayLinks, buildLocalGraph } from '../assets/js/graph/graph-model.js';
import { getArrowPoints } from '../assets/js/graph/geometry.js';
import { list, card, markdown } from '../assets/js/exchange/schema.js';

const text = (id, body = '') => '---\nid: '+id+'\n---\n# '+id.toUpperCase()+'\n\n'+body;
const make = (id, rawContent) => ({id,title:id.toUpperCase(),rawContent,links:extractInternalLinks(rawContent)});

test('typed derivation is indexed from body, separate from citation counts and parallel references',()=>{
  const derived = setReferenceKind('[B](./b.md)', 'derivation');
  const a=make('a',text('a','[[B]] '+derived));
  const b=make('b',text('b'));
  const c=make('c',text('c'));
  const nodes=[a,b,c], {nodeMap,links}=buildInitialLinks(nodes),state={nodes,nodeMap,links};
  assert.deepEqual(derivationIds(a.rawContent),['b']);
  assert.deepEqual(derivationIds(b.rawContent),[]);
  assert.deepEqual(a.outgoing,['b']);
  assert.deepEqual(b.incoming,['a']);
  assert.deepEqual(a.derivationOutgoing,['b']);
  assert.deepEqual(b.derivationIncoming,['a']);
  assert.equal(b.citeCount,1);
  assert.equal(links.length,2);
  assert.equal(a.neighbors.size,1);
  assert.equal(setReferenceKind(derived,'derivation'),derived);
  // Editing the reference body must not remove the independent derivation.
  a.rawContent=text('a','[[C]] '+derived); a.links=extractInternalLinks(a.rawContent); updateOutgoingLinks(state,buildAliasIndex(nodes),a);
  assert.deepEqual(b.incoming,[]);
  assert.deepEqual(b.derivationIncoming,['a']);
  assert.deepEqual([...a.neighbors].sort(),['b','c']);
  assert.equal(state.links.filter(e=>e.kind==='derivation').length,1);
  assert.ok(buildLocalGraph(state,'b').nodes.includes(a));
  // Removing the typed body link removes the derived graph edge.
  a.rawContent=text('a','[[C]]');
  updateOutgoingLinks(state,buildAliasIndex(nodes),a);
  assert.deepEqual(b.derivationIncoming,[]);
  assert.deepEqual(a.outgoing,['c']);
  assert.equal(b.citeCount,0);
});
test('reference drawing is reversed without mutating stored directions; typed parallel edges stay distinct',()=>{
  const a={id:'a',x:0,y:0}, b={id:'b',x:100,y:0};
  const links=[{source:a,target:b,kind:'internal'},{source:a,target:b,kind:'derivation'}];
  const display=buildDisplayLinks(links,false);
  const ref=display.find(x=>x.kind==='internal'), derived=display.find(x=>x.kind==='derivation');
  assert.equal(ref.source,b);assert.equal(ref.target,a);
  assert.equal(derived.source,a);assert.equal(derived.target,b);
  assert.equal(links[0].source,a);
  assert.notEqual(ref.key,derived.key);
  assert.notEqual(ref.parallelOffset,-derived.parallelOffset);
  assert.ok(Number(getArrowPoints(ref,()=>10).split(',')[0])<20);
  assert.ok(Number(getArrowPoints(derived,()=>10).split(',')[0])>80);
});
test('legacy noteLinks become editable body references, avoiding duplicates and retaining unresolved IDs',()=>{
  const raw='---\nid: a\nnoteLinks: ["B","b","c","missing"]\n---\n# A\n\n[[B]]\n';
  const a=make('a',raw), b=make('b',text('b')),c=make('c',text('c'));
  const nodes=new Map([[a.id,a],[b.id,b],[c.id,c]]);
  a.firebaseOriginal={rawContent:raw};
  assert.equal(exposeLegacyReferences(a,nodes),true);
  assert.equal(a.firebaseOriginal.rawContent,raw);
  assert.deepEqual(list(a.rawContent,'noteLinks'),[]);
  assert.match(a.rawContent,/\[C\]\(\.\/c\.md\)/);
  assert.match(a.rawContent,/\[missing\]\(\.\/missing\.md\)/);
  assert.equal(a.rawContent.match(/\.\/b\.md/g),null);
  assert.equal(exposeLegacyReferences(a,nodes),false);
});
test('old hidden links remain indexed even when the old body ends in an open code fence',()=>{
  const raw='---\nid: a\nnoteLinks: ["b"]\n---\n# A\n\n```\ncode';
  const a=make('a',raw), b=make('b',text('b'));
  exposeLegacyReferences(a,new Map([[a.id,a],[b.id,b]]));
  assert.deepEqual(extractInternalLinks(a.rawContent),['b']);
  assert.ok(a.rawContent.indexOf('## 引用')<a.rawContent.indexOf('```'));
});
test('Markdown exchange preserves typed body links and not as a citation',()=>{
  const raw=text('a',setReferenceKind('[B](./b.md)','derivation'));
  const restored=markdown(card(raw,'a','A'));
  assert.deepEqual(derivationIds(restored),['b']);
  assert.deepEqual(extractInternalLinks(restored),[]);
});

test('toggle type round trip preserves label, anchor, tooltip, and rename',()=>{
  const source='[Alias](./b.md#part "original title")';
  const derived=setReferenceKind(source,'derivation');
  assert.equal(referenceKind(derived),'derivation');
  assert.equal(setReferenceKind(derived,'reference'),source);
  assert.deepEqual(extractInternalLinks(derived),[]);
  assert.deepEqual(derivationIds(derived),['b']);
  assert.equal(setReferenceKind('[[B#part|Alias]]','derivation'),'[Alias](./B.md#part "note:derivation")');
  assert.equal(renameReferences('[B](./b.md "note:derivation")','b','B','New',true),'[New](./b.md "note:derivation")');
  assert.deepEqual(derivationIds('~~example~~ `'+derived+'`'),[]);
});
test('legacy standalone derivations are exposed without conflating references',()=>{
  const raw='---\nid: a\nnoteDerivations: ["b","missing"]\n---\n# A\n\n[[B]]';
  const a=make('a',raw), b=make('b',text('b'));
  assert.ok(exposeLegacyReferences(a,new Map([[a.id,a],[b.id,b]])));
  assert.deepEqual(list(a.rawContent,'noteDerivations'),[]);
  assert.deepEqual(derivationIds(a.rawContent),['b','missing']);
  assert.deepEqual(extractInternalLinks(a.rawContent),['B']);
});
