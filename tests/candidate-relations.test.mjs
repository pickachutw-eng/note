import test from 'node:test';
import assert from 'node:assert/strict';
import {candidateBody,advisoryRelations,bodyTargets} from '../assets/js/data/candidate-relations.js';
import {organizationFields} from '../assets/js/data/organization-review.js';
import {editDraft,materialize} from '../assets/js/data/ai-inbox.js';
import {extractInternalLinks,extractDerivationLinks,setReferenceKind} from '../assets/js/core/card-index.js';
import {list} from '../assets/js/exchange/schema.js';
const owner={uid:'owner'}, nodes=new Map([['b',{id:'b',title:'Beta'}],['c',{id:'c',title:'Gamma'}]]);
const row={title:'Draft',content:'Original',type:'概念卡',provider:'手動貼入',status:'pending',revision:1,createdAt:1000};
test('AI suggestions remain advisory; type and groups still prefill',()=>{
 const f=organizationFields(row,{p:{baseRevision:1,baseCreatedAt:1000,updatedAt:2000,type:'判斷卡',groups:['A'],outgoing:[{id:'b',reason:'背景'}],incoming:[{id:'c',reason:'來源'}]}},{suggestionsOnly:true});
 assert.equal(f.type,'判斷卡');assert.deepEqual(f.groups,['A']);assert.deepEqual(f.relations,[]);assert.deepEqual(f.incoming,[]);
 assert.deepEqual(f.aiOutgoing,['b']);assert.deepEqual(f.aiIncoming,['c']);
 assert.equal(candidateBody(row,nodes,f.relations),'Original');
});
test('legacy adopted references/reasons move into body only once and no metadata-only edges reappear',()=>{
 const prior={...row,suggestedLinks:['b','c'],relationReview:[{id:'b',mode:'link'},{id:'c',mode:'body',reason:'舊理由'}],content:'Original [[Beta]]'};
 const body=candidateBody(prior,nodes);
 assert.deepEqual(bodyTargets(body,nodes),['b','c']);
 assert.match(body,/舊理由/);assert.equal(body.match(/\.\/b\.md/g),null);
 const edited=editDraft({...prior,content:body,relationReview:advisoryRelations(prior.relationReview),bodyRelations:true},prior,owner);
 assert.equal(edited.suggestedLinks,undefined);
 assert.equal(candidateBody(edited,nodes),body);
 const saved=materialize(edited,'candidate',{id:'a',before:null});
 assert.deepEqual(list(saved.rawContent,'noteLinks'),[]);
 assert.deepEqual(bodyTargets(saved.rawContent,nodes),['b','c']);
});
test('typed links survive promotion and deletion of a migrated import derivation',()=>{
 const source={id:'source-a',meta:'---\nnoteDerivations: ["b"]\n---\n',createdAt:'2025-01-01',positions:[],digest:'a'.repeat(64)};
 const prior={...row,provider:'檔案匯入',importMeta:JSON.stringify(source)};
 const body=candidateBody(prior,nodes);
 assert.deepEqual(extractDerivationLinks(body),['b']);
 const next=editDraft({...prior,content:setReferenceKind('[Gamma](./c.md)','derivation'),relationReview:[],bodyRelations:true},prior,owner);
 assert.deepEqual(list(JSON.parse(next.importMeta).meta,'noteDerivations'),[]);
 assert.deepEqual(extractDerivationLinks(candidateBody(next,nodes)),['c']);
 const saved=materialize(next,'candidate',{id:'source-a',before:null});
 assert.deepEqual(extractDerivationLinks(saved.rawContent),['c']);
 assert.deepEqual(extractInternalLinks(saved.rawContent),[]);
});
