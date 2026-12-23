import { compressImport } from './compress.js';
import { sameRecord } from '../card-recovery.js?v=1.3.7';
import { card, imageRefs } from './schema.js';
import { exportZip, unpack } from './archive.js';
import { commitPlan, plan, rollback, storedPositions } from './plan.js';
import { suspendDataControls } from '../ui/data-operation.js';
import { FIREBASE_CARDS_PATH } from '../config.js';
import { els } from '../dom.js';
import { state } from '../state.js';
function backup(key, record) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('note-import-backups', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('snapshots');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      try {
        const db = open.result,
          tx = db.transaction('snapshots', record ? 'readwrite' : 'readonly'),
          store = tx.objectStore('snapshots');
        const req = record ? store.put(record, key) : store.get(key);
        tx.oncomplete = () => {
          db.close();
          resolve(req.result);
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      } catch (error) {
        open.result.close();
        reject(error);
      }
    };
  });
}
export function bindExchange({
  session,
  cardGroupPaths,
  attachments,
  getFirebaseDatabase,
  pendingCardSaves,
  loadFirebaseCards,
  normalizeFirebaseCards,
}) {
  const studio = document.getElementById('importStudio');
  const frame = document.getElementById('studioFrame');
  document.getElementById('openCompiler').onclick = () => {
    if (!frame.hasAttribute('src')) frame.src = 'compiler.html?v=1.8.40';
    document.getElementById('closeSettingsBtn').click();
    studio.showModal();
  };
  studio.oncancel = (e) => {
    if (frame.inert) e.preventDefault();
  };
  frame.closeStudio = () => {
    if (!frame.inert) studio.close();
  };
  async function run(fn, fail = (message) => alert('資料交換未完成：' + message), importProgress) {
    if (session.syncBusy || session.syncSuspended || session.recoveryBusy)
      return fail('正在同步或復原資料，請稍後再試');
    if (!session.authController?.user?.uid) return fail('請重新登入 Firebase');
    if (document.activeElement?.closest('.card-editor-window')) document.activeElement.blur();
    const cloudView = session.firebaseLibraryLoaded && session.layoutStorageKey === session.firebaseLayoutKey;
    // Imports read a fresh authenticated snapshot, never the local map.
    if (!cloudView && !importProgress) return fail('請在設定的資料管理重新載入 Firebase 卡片庫');
    const resume = suspendDataControls(els.app);
    frame.inert = true;
    session.syncSuspended = true;
    let reload = false;
    try {
      const ref = getFirebaseDatabase().ref(FIREBASE_CARDS_PATH);
      const uid = session.authController.user.uid,
        key = session.firebaseLayoutKey;
      const guard = () => {
        if (uid !== session.authController.user?.uid || pendingCardSaves.size)
          throw Error('帳戶或儲存狀態已改變');
      };
      if (pendingCardSaves.size) {
        importProgress?.('等待卡片儲存');
        const until = Date.now() + 8000;
        while (pendingCardSaves.size) {
          if ([...pendingCardSaves.values()].some((entry) => entry.failed))
            throw Error('有卡片儲存失敗，請返回卡片地圖，開啟「備份與復原」處理本機草稿後重試。');
          if (Date.now() >= until) throw Error('仍有 ' + pendingCardSaves.size + ' 張卡片儲存中，請稍後重試。');
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      guard();
      reload = await fn(ref, key, guard, cloudView);
    } catch (e) {
      return fail(e.message || String(e), e.code);
    } finally {
      frame.inert = false;
      session.syncSuspended = false;
      resume();
    }
    if (reload) await loadFirebaseCards();
  }
  // Only the embedded same-origin editor receives this capability. Never send credentials.
  frame.submitCards = async (files, report = () => {}) => {
    if (!studio.open || frame.inert) throw Error('請從正式系統開啟匯入編輯區');
    let receipt,
      stage = '確認匯入條件';
    function progress(step) {
      stage = step;
      report(step + '…');
    }

    await run(
      async (ref, key, guard, cloudView) => {
        progress('檢查卡片與附件');
        const w = await unpack(structuredClone(files));
        const savings = await compressImport(w, (i, total) => {
          guard();
          progress('壓縮圖片 ' + i + ' / ' + total);
        });
        guard();
        progress('讀取 Firebase 卡片庫');
        const before = (await ref.once('value')).val();
        progress('比對卡片');
        const change = plan(before, w.cards);
        const required = new Set(
          change.added.flatMap((c) => imageRefs(c.body).map((m) => (m[2] || m[3]).replace(/^\.\.\//, ''))),
        );
        const summary =
          '預檢 ' +
          w.cards.length +
          ' 張，新增 ' +
          change.added.length +
          ' 張，重複 ' +
          change.duplicates.length +
          ' 張，衝突略過 ' +
          change.skipped.length +
          ' 張 ' +
          change.skipped.slice(0, 8).join('、');
        const batchId = crypto.randomUUID();
        const result = {
          batchId,
          added: change.added.map((c) => c.id),
          duplicates: change.duplicates,
          skipped: change.skipped,
        };
        if (!change.added.length) {
          receipt = result;
          alert(summary);
          return;
        }
        if (
          !confirm(
            summary +
              savings(required) +
              (cloudView ? '' : '。目前地圖未載入雲端卡片庫，成功後將切換到 Firebase 地圖。') +
              '。將在本機保存匯入前備份，並寫入 Firebase。繼續？',
          )
        )
          return;
        guard();
        progress('保存本機備份');
        const previous = await backup(key);
        const fallback = [previous, previous?.fallback].find((v) => v && sameRecord(v.after, before));
        await commitPlan(
          ref,
          change,
          (record) =>
            backup(key, {
              ...record,
              batchId,
              fallback: fallback
                ? { before: fallback.before, after: fallback.after, batchId: fallback.batchId }
                : null,
            }),
          async () => {
            let uploaded = 0;
            for (const [path, blob] of w.assets)
              if (required.has(path)) {
                guard();
                progress('上傳圖片 ' + ++uploaded + ' / ' + w.assets.size + '（Storage 與附件索引）');
                await attachments.put(blob);
              }
            guard();
            progress('寫入 Firebase 卡片庫');
          },
        );
        receipt = result;
        return true;
      },
      (message, code) => {
        const hint = stage.startsWith('上傳圖片')
          ? '請檢查 Storage 儲存桶與 attachments 索引權限，或先將含圖卡片退回編輯池。'
          : /permission.denied/i.test(code || message)
            ? '請核對卡片庫的讀取與交易權限。'
            : '';
        throw Error(stage + '失敗。' + hint + (code || message));
      },
      progress,
    );
    return receipt;
  };
  document.getElementById('restoreNote').onclick = () =>
    run(async (ref, key, guard) => {
      const record = await backup(key);
      if (!record) throw Error('沒有本機匯入備份');
      const target =
        record.fallback && sameRecord((await ref.once('value')).val(), record.fallback.after)
          ? record.fallback
          : record;
      const removed = Object.keys(target.after).filter((k) => !Object.hasOwn(target.before || {}, k));
      if (!sameRecord((await ref.once('value')).val(), target.after)) throw Error('卡片庫已變更，拒絕覆蓋');
      if (
        !confirm(
          '撤銷此批匯入將移除 ' +
            removed.length +
            ' 張新增卡片，保留附件實體。卡片 ID：' +
            removed.slice(0, 8).join('、') +
            '。確定撤銷？',
        )
      )
        return;
      guard();
      await rollback(ref, target);
      if (target.batchId) frame.onBatchUndone?.(target.batchId);
      return true;
    });
  document.getElementById('exportNote').onclick = () =>
    run(async (ref, key, guard) => {
      // Use a single fresh snapshot, including changes made by other devices.
      const files = normalizeFirebaseCards((await ref.once('value')).val());
      guard();
      if (!files.length) throw Error('Firebase 卡片庫目前沒有可備份的卡片');
      const cards = files.map((file) => {
        const c = card(file.content, file.firebaseOriginal.id || file.firebaseKey);
        c.groups = cardGroupPaths({ rawContent: file.content, firebaseOriginal: file.firebaseOriginal });
        c.positions = storedPositions(file.content);
        const node = state.nodeMap.get(c.id);
        const [x, y] = node && node.firebaseKey === file.firebaseKey && Number.isFinite(node.x) && Number.isFinite(node.y)
          ? [node.x, node.y] : (Array.isArray(file.firebaseOriginal.noteLayout) ? file.firebaseOriginal.noteLayout : []);
        if (!c.positions.length && Number.isFinite(x) && Number.isFinite(y))
          c.positions = [{ board: 'global', name: '全域', x, y }];
        return c;
      });
      await exportZip(cards, attachments.read, guard);
    });
}
