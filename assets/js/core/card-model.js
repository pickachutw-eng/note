// Shared in-memory card shape; preserve import and recovery identity conventions.
export function createCardModel(fields, {initialSets=false}={}) {
  return {citeCount:0,refCount:fields.links.length,neighbors:new Set(),
    incoming:initialSets?new Set():[],outgoing:initialSets?new Set():[],derivationIncoming:[],derivationOutgoing:[],...fields};
}
export function cardFromFile(file, parsers, recovery=null) {
  const {extractTitle,extractCardId,extractTags,extractInternalLinks,getBodyAfterMeta,parseCardType,parseMetaValue}=parsers;
  const path=file.webkitRelativePath||file.name, rawContent=file.content;
  const id=extractCardId(rawContent,recovery?recovery.key:file.name);
  return createCardModel({id,title:extractTitle(rawContent,file.name),
    folder:path.includes('/')?path.split('/').slice(0,-1).join('/')||'root':'root',path,
    firebaseKey:recovery?recovery.key:file.firebaseKey||id,
    firebaseOriginal:recovery?recovery.payload:file.firebaseOriginal||null,
    done:parseMetaValue(rawContent,'status')==='已確認',tags:extractTags(rawContent),
    rawContent,content:getBodyAfterMeta(rawContent),type:parseCardType(rawContent),links:extractInternalLinks(rawContent)
  },{initialSets:!recovery});
}
