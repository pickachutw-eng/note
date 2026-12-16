export function writeDraft(storage,draftPrefix,archiveDraftPrefix,key,serialized,previous) {
        const localKey=draftPrefix+key,old=storage.getItem(localKey);
        if(!previous&&old&&old!==serialized){
          const archiveKey=archiveDraftPrefix+key+':'+Date.now()+':'+Math.random().toString(36).slice(2);
          let oldPayload;try{oldPayload=JSON.parse(old);}catch(_){oldPayload={unparsed:old};}
          storage.setItem(archiveKey,JSON.stringify({key,payload:oldPayload}));
        }
        storage.setItem(localKey,serialized);

}
export function draftKeys(storage,draftPrefix,archiveDraftPrefix) {
  return Object.keys(storage).filter(key => key.startsWith(draftPrefix)||key.startsWith(archiveDraftPrefix));
}
export function removeMatchingDraft(storage,key,serialized) {
  if(storage.getItem(key)===serialized) storage.removeItem(key);
}
