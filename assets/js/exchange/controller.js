import { compressImport } from './compress.js';
import { sameRecord } from '../card-recovery.js?v=2.1.1';
import { card } from './schema.js';
import { exportZip, unpack } from './archive.js';
import { rollback, storedPositions } from './plan.js';
import { importCandidates, sourceDigest } from '../data/candidate-import.js';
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
  const studio = document.getElementById('aiReview');
  const frame = document.getElementById('studioFrame');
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
  frame.submitCards = async (files, report = () => {}, {expectedUid, partial = ''} = {}) => {
    if (!studio.open || frame.inert) throw Error('請從卡片庫開啟匯入區');
    if (!expectedUid || expectedUid !== session.authController?.user?.uid) throw Error('登入帳戶已變更');
    let receipt, stage = '驗證匯入資料';
    await run(
      async (_ref, _key, guard, cloudView) => {
        const user = session.authController.user;
        const w = await unpack(structuredClone(files));
        const digests = new Map();
        for (const c of w.cards) {
          guard();
          digests.set(c.id, await sourceDigest(c));
        }
        stage = '圖片處理';
        const savings = await compressImport(w, (i, total) => {
          guard();
          report('壓縮圖片 ' + i + ' / ' + total + '…');
        });
        guard();
        const saved = savings(new Set(w.assets.keys()));
        // Ordinary file selection is the explicit import action. Ask only when
        // parsing was partial or the compression policy would convert original images.
        // Combine both warnings into a single confirmation before any cloud write.
        if ((partial || saved) && !confirm('將 ' + w.cards.length + ' 張卡片存入雲端匯入區？已授權的 AI 可讀取其文字；圖片仍由本人帳戶管理。相同來源 ID 不會覆蓋既有備選卡。' + (partial ? '\n' + partial : '') + saved))
          return;
        stage = '寫入雲端匯入區';
        receipt = await importCandidates({
          db: getFirebaseDatabase(), workspace: w, user, digests, guard, report,
          trashPath: String(FIREBASE_CARDS_PATH).replace(/\/+$/, '') + '_trash',
          upload: (blob) => attachments.put(blob),
        });
        // Reload the authenticated map only if currently showing a local map. Never write a formal card here.
        return !cloudView && !!(receipt.added.length || receipt.duplicates.length);
      },
      (message, code) => { throw Error(stage + '失敗：' + (code || message)); },
      report,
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
