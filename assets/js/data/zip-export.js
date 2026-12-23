// Compare paths as they would appear after extraction on a case-insensitive disk.
export function uniqueMarkdownPaths(files) {
  const used = new Set();
  const key = (s) => s.normalize('NFC').toLowerCase();
  return files.map((file) => {
    const parts = String(file.webkitRelativePath || file.name || 'untitled.md')
      .split(/[\\/]+/).map((p) => p.replace(/[<>:"|?*\x00-\x1f]/g, '_').trim().replace(/[. ]+$/, ''))
      .filter(Boolean);
    const name = (parts.pop() || 'untitled').replace(/\.md$/i, '') || 'untitled';
    const base = [...parts, name].join('/');
    let path = base + '.md';
    if (used.has(key(path))) {
      const id = String(file.firebaseKey || 'card').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
      path = base + ' (' + id + ').md';
      for (let i = 2; used.has(key(path)); i++) path = base + ' (' + id + '-' + i + ').md';
    }
    used.add(key(path));
    return path;
  });
}

export function createController({els,getFirebaseDatabase,FIREBASE_CARDS_PATH,normalizeFirebaseCards}){
    function formatExportDate(now = new Date()) {
      const pad = (num) => String(num).padStart(2, '0');
      return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    }

    async function exportFirebaseCardsZip() {
      const btn = els.exportFirebaseZipBtn;
      if (!btn) return;
      const oldText = btn.textContent;

      try {
        if (!window.JSZip) throw new Error('JSZip 尚未載入，請重新整理頁面後再試。');
        btn.disabled = true;
        btn.textContent = '匯出中…';

        const db = getFirebaseDatabase();
        const snapshot = await db.ref(FIREBASE_CARDS_PATH).once('value');
        const data = snapshot.val();
        const files = normalizeFirebaseCards(data);
        if (!files.length) {
          alert(`Firebase 路徑 /${FIREBASE_CARDS_PATH} 沒有可匯出的卡片資料。`);
          return;
        }

        const zip = new window.JSZip();
        const paths = uniqueMarkdownPaths(files);
        files.forEach((file, i) => zip.file(paths[i], String(file.content || ''), { binary: false }));
        if (Object.values(zip.files).filter((file) => !file.dir).length !== files.length)
          throw Error('匯出檔案數與卡片數不符，已取消下載');

        const blob = await zip.generateAsync({ type: 'blob' });
        const timestamp = formatExportDate();
        const fileName = `firebase-cards-${timestamp}.zip`;
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = fileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);

        alert(`已匯出 ${files.length} 張卡片為 ${fileName}`);
      } catch (error) {
        console.error('匯出 Firebase 卡片 ZIP 失敗：', error);
        alert(`匯出 Firebase 卡片 ZIP 失敗：${error?.message || error}`);
      } finally {
        btn.disabled = false;
        btn.textContent = oldText;
      }
    }


return {formatExportDate,exportFirebaseCardsZip};
}
