import { sameRecord } from '../card-recovery.js?v=1.3.7';
import { card, imageRefs, sha256 } from './schema.js';
import { unzip } from './files.js';
import { exportZip, pack, unpack } from './archive.js';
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
async function input(file) {
  if (/\.zip$/i.test(file.name)) return unpack(await unzip(file, window.JSZip));
  if (!/\.md$/i.test(file.name)) throw Error('請選擇 MD 或標準 ZIP');
  const raw = await file.text();
  if (!raw.trim()) throw Error('空白卡片');
  const c = card(raw, 'md-' + (await sha256(raw)).slice(0, 24), file.name.slice(0, -3));
  return unpack(
    await pack([c], () => {
      throw Error('含本機附件的 Markdown 請先用整編室打包');
    }),
  );
}
export function bindExchange({
  session,
  attachments,
  getFirebaseDatabase,
  pendingCardSaves,
  loadFirebaseCards,
}) {
  async function run(fn) {
    if (session.syncBusy || session.syncSuspended || session.recoveryBusy) return;
    if (document.activeElement?.closest('.card-editor-window')) document.activeElement.blur();
    if (
      !session.firebaseLibraryLoaded ||
      session.layoutStorageKey !== session.firebaseLayoutKey ||
      pendingCardSaves.size
    )
      return alert('請先載入 Firebase 並完成卡片儲存');
    const resume = suspendDataControls(els.app);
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
      reload = await fn(ref, key, guard);
    } catch (e) {
      alert('資料交換未完成：' + e.message);
    } finally {
      session.syncSuspended = false;
      resume();
    }
    if (reload) await loadFirebaseCards();
  }
  const picker = document.getElementById('exchangeFile');
  document.getElementById('importNote').onclick = () => picker.click();
  picker.onchange = () => {
    const file = picker.files[0];
    picker.value = '';
    if (!file) return;
    run(async (ref, key, guard) => {
      const w = await input(file);
      const before = (await ref.once('value')).val(),
        change = plan(before, w.cards);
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
      if (!change.added.length) {
        alert(summary);
        return;
      }
      if (!confirm(summary + '。將在本機保存匯入前備份，並寫入 Firebase。繼續？')) return;
      guard();
      const previous = await backup(key);
      const fallback = [previous, previous?.fallback].find((v) => v && sameRecord(v.after, before));
      await commitPlan(
        ref,
        change,
        (record) =>
          backup(key, {
            ...record,
            fallback: fallback ? { before: fallback.before, after: fallback.after } : null,
          }),
        async () => {
          const required = new Set(
            change.added.flatMap((c) => imageRefs(c.body).map((m) => (m[2] || m[3]).replace(/^\.\.\//, ''))),
          );
          for (const [path, blob] of w.assets)
            if (required.has(path)) {
              guard();
              await attachments.put(blob);
            }
          guard();
        },
      );
      alert('已匯入 ' + change.added.length + ' 張卡片');
      return true;
    });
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
    run(async () => {
      const cards = state.nodes.map((n) => {
        const c = card(n.rawContent, n.id, n.title);
        c.positions = storedPositions(n.rawContent);
        if (!c.positions.length && Number.isFinite(n.x) && Number.isFinite(n.y))
          c.positions = [{ board: 'global', name: '全域', x: n.x, y: n.y }];
        return c;
      });
      await exportZip(cards, attachments.read);
    });
}
