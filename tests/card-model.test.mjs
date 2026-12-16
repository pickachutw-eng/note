import test from 'node:test';
import assert from 'node:assert/strict';
import {cardFromFile,createCardModel} from '../assets/js/core/card-model.js';
test('import and recovery share card fields but preserve key and collection conventions',()=>{
 const parsers={extractTitle:()=> 'Title',extractCardId:(raw,key)=>key,extractTags:()=>[],extractInternalLinks:()=>['Other'],getBodyAfterMeta:x=>x,parseCardType:()=> 'concept',parseMetaValue:()=>''};
 const file={name:'a.md',webkitRelativePath:'folder/a.md',content:'body'};
 const a=cardFromFile(file,parsers),b=cardFromFile(file,parsers,{key:'remote',payload:{id:'remote'}});
 assert.equal(a.id,'a.md');assert.equal(b.id,'remote');assert.equal(a.folder,b.folder);assert.equal(a.refCount,1);assert.ok(a.incoming instanceof Set);assert.deepEqual(b.incoming,[]);
 assert.notEqual(a.neighbors,b.neighbors);assert.equal(createCardModel({links:[]}).refCount,0);
});
