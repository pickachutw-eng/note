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

// Capture each snapshot before queuing its write. Serial writes ensure a slow
// transaction cannot overwrite a newer edit, including after a mode change.
export function autoProgress({snapshot, write, notify, delay = 250}) {
  let timer, chain = Promise.resolve(), revision = 0, saved = 0, pending = 0;
  const flush = () => {
    clearTimeout(timer);
    if (revision === saved && !pending) return Promise.resolve(true);
    const target = revision;
    let value;
    try { value = structuredClone(snapshot()); }
    catch (error) { notify('error', error); return Promise.resolve(false); }
    pending++;
    chain = chain.then(async () => {
      try {
        await write(value);
        saved = Math.max(saved, target);
        if (revision === saved) notify('saved');
        return true;
      } catch (error) {
        notify('error', error);
        return false;
      } finally { pending--; }
    });
    return chain;
  };
  return {
    schedule() { revision++; notify('pending'); clearTimeout(timer); timer = setTimeout(flush, delay); },
    flush,
    get unsaved() { return revision !== saved || pending > 0; },
  };
}
