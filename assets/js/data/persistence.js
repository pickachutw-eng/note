// Queue execution is independent of UI and account-specific storage keys.
export function createPersistence({getRef,findNode,storage,getDraftPrefix,sameRecord,compareWrite,refreshSaveStatus,notify,setTimer=setTimeout,clearTimer=clearTimeout}) {
    const pendingCardSaves = new Map();
    const firebaseSaveTimers = new Map();
    function queueCardSave(key, delay) {
      if (firebaseSaveTimers.has(key)) clearTimer(firebaseSaveTimers.get(key));
      firebaseSaveTimers.set(key, setTimer(() => {
        firebaseSaveTimers.delete(key);
        flushCardSave(key);
      }, delay));
    }
    async function flushCardSave(key) {
      const entry = pendingCardSaves.get(key);
      if (!entry || entry.running) return;
      entry.running = true;
      entry.failed = false;
      refreshSaveStatus();
      try {
        const ref = getRef(key);
        const node = findNode(key);
        if(!node) throw Error('找不到待儲存卡片');
        const expected = node.firebaseOriginal ?? null;
        const current = (await ref.once('value')).val();
        if (!sameRecord(current, expected)) {
          entry.conflict = true;
          throw Error('雲端卡片已變更，已保留本機草稿。');
        }
        let saved;
        try { saved = await compareWrite(ref, expected, {...(current || {}), ...entry.payload}); }
        catch (error) {
          if (!sameRecord((await ref.once('value')).val(), expected)) entry.conflict = true;
          throw error;
        }
        const savedNode=findNode(key);
        if(savedNode)savedNode.firebaseOriginal=saved;
        if (pendingCardSaves.get(key) === entry) {
          pendingCardSaves.delete(key);
          try {
            if (storage.getItem(getDraftPrefix() + key) === entry.serialized)
              storage.removeItem(getDraftPrefix() + key);
          } catch (_) {}
        }
      } catch (error) {
        console.error('Firebase 即時儲存失敗：', error);
        entry.failed = true;
        entry.attempts++;
      } finally {
        entry.running = false;
        const latest = pendingCardSaves.get(key);
        if (latest && entry.conflict) {
          latest.running = false;
          latest.failed = true;
          latest.conflict = true;
          try {
            if (storage.getItem(getDraftPrefix() + key) === latest.serialized) {
              pendingCardSaves.delete(key);
              notify('雲端卡片已變更或刪除，未覆蓋雲端。請由本機草稿比較或復原，並重新載入卡片庫。');
            }
          } catch (_) {}
        } else if (latest && latest !== entry) {
          latest.running = false;
          queueCardSave(key, 0);
        } else if (latest && latest.failed && latest.attempts < 4) {
          queueCardSave(key, Math.min(30000, 1000 * 2 ** latest.attempts));
        }
        refreshSaveStatus();
      }
    }

    return {pendingCardSaves,queueCardSave,flushCardSave};
}
