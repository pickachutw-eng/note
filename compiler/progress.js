export function progress(snapshot, key = 'latest', remove = false) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('note-compiler-v18', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('work');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('work', snapshot || remove ? 'readwrite' : 'readonly'),
          store = tx.objectStore('work');
        const op = remove ? store.delete(key) : snapshot ? store.put(snapshot, key) : store.get(key);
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
