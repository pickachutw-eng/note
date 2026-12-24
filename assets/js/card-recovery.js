// Firebase recovery operations: compare before writing, preserve backup before removing.
export function sameRecord(a,b){
  if(a===b)return true;
  if(a===null||b===null||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const x=Object.keys(a).sort(),y=Object.keys(b).sort();
  return x.length===y.length&&x.every((k,i)=>k===y[i]&&sameRecord(a[k],b[k]));
}
export function validKey(key){return typeof key==='string'&&key.length>0&&!/[.#$\[\]\/\u0000-\u001f\u007f]/.test(key);}
export function assertKey(key){if(!validKey(key))throw Error('無效的 Firebase 卡片鍵值');return key;}
export async function compareWrite(ref,expected,next){
  // RTDB may invoke the first transaction callback with null even after once('value').
  // Submit a null no-op to let the server resolve the actual value and retry.
  // Never write the proposed replacement until the expected record matches.
  let matched=false;
  const result=await ref.transaction(current=>{
    matched=sameRecord(current,expected);
    if(matched)return next;
    if(current===null&&expected!==null)return null;
    return undefined;
  },undefined,false);
  if(!result.committed||!matched)throw Error('資料已由其他操作變更，未寫入。請重新讀取後再試。');
  return result.snapshot.val();
}
export async function moveToTrash(db,cardsPath,trashPath,key,expected,position=null,kind){
  assertKey(key);
  const original=db.ref(cardsPath+'/'+key);
  const current=(await original.once('value')).val();
  if(current===null)throw Error('原卡已不存在，請重新載入卡片庫。');
  if(expected!==undefined&&!sameRecord(expected,current))throw Error('雲端卡片已變更，請重新載入後再刪除。');
  const backup=db.ref(trashPath).push();
  const record={originalKey:key,payload:current,deletedAt:new Date().toISOString(),state:'backup'};
  if(kind==='candidate')record.kind=kind;
  if(Array.isArray(position)&&position.length===2&&position.every(Number.isFinite))record.position=position;
  // If this fails, the original is never removed.
  await backup.set(record);
  await compareWrite(original,current,null);
  // A failed status update does not invalidate the successfully written backup.
  let marked=true;try{await compareWrite(backup,record,{...record,state:'deleted'});}catch(_){marked=false;}
  return {id:backup.key,record,marked};
}
export async function restoreTrash(db,cardsPath,trashPath,id,expected){
  assertKey(id);
  const backup=db.ref(trashPath+'/'+id),record=(await backup.once('value')).val();
  if(!record||!sameRecord(record,expected)||record.restoredAt||record.payload==null)throw Error('垃圾桶紀錄已變更，請重新整理。');
  const key=assertKey(record.originalKey),original=db.ref(cardsPath+'/'+key);
  if((await original.once('value')).val()!==null)throw Error('原卡鍵值已存在，不會覆蓋。');
  await compareWrite(original,null,record.payload);
  let marked=true;try{await compareWrite(backup,record,{...record,restoredAt:new Date().toISOString()});}catch(_){marked=false;}
  return {key,payload:record.payload,position:record.position||null,marked};
}
export function validDraft(payload){return !!payload&&typeof payload==='object'&&typeof payload.rawContent==='string'&&typeof payload.id==='string'&&payload.id.trim().length>0;}
export function readLocalDrafts(storage,activePrefix,archivePrefix){
  const result=[];
  for(let i=0;i<storage.length;i++){
    const storageKey=storage.key(i);if(!storageKey)continue;
    const archived=storageKey.startsWith(archivePrefix);
    if(!archived&&!storageKey.startsWith(activePrefix))continue;
    try{
      const serialized=storage.getItem(storageKey),data=JSON.parse(serialized);
      const key=archived?data.key:storageKey.slice(activePrefix.length),payload=archived?data.payload:data;
      result.push({storageKey,serialized,key,payload,archived,valid:validKey(key)&&validDraft(payload)});
    }catch(_){result.push({storageKey,serialized:storage.getItem(storageKey),key:storageKey,payload:null,archived,valid:false});}
  }
  return result.sort((a,b)=>String(b.payload?.updatedAt||'').localeCompare(String(a.payload?.updatedAt||'')));
}
