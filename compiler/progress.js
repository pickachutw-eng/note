export function progress(snapshot) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('note-compiler-v18', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('work');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('work', snapshot ? 'readwrite' : 'readonly'),
          store = tx.objectStore('work');
        const op = snapshot ? store.put(snapshot, 'latest') : store.get('latest');
        tx.oncomplete = () => {
          db.close();
          resolve(op.result);
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  });
}
export const types = ['概念卡', '資料卡', '問題卡', '判斷卡'];
export function batch(cards, group, type) {
  if (type && !types.includes(type)) throw Error('未知卡片類型');
  for (const c of cards) {
    if (group && !c.groups.includes(group)) c.groups.push(group);
    if (type) c.type = type;
  }
}
