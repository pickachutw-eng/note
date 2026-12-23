export function createController({
  beginImport,
  getBusy,
  getPendingCount,
  setFirebaseLibraryLoaded,
  cleanupDetail,
  els,
  extractCardId,
  extractTitle,
  parseMetaValue,
  setMetaValue,
  parseCards,
  restoreWorkspace,
  restoreLocalView,
  renderBookmarks,
  updateSyncStatus,
  escapeHtml,
}) {
  async function readFilesFromInput(fileList) {
    if (getBusy()) return;
    if (document.activeElement?.closest('.card-editor-window')) document.activeElement.blur();
    if (getPendingCount()) {
      alert('仍有未確認的儲存，請先完成儲存。');
      return;
    }
    const release = beginImport();
    try {
      const mdFiles = [...fileList].filter((file) => file.name.toLowerCase().endsWith('.md'));
      cleanupDetail();
      els.detailPanel.innerHTML = `<div class="empty">正在讀取 ${mdFiles.length} 張 Markdown 卡片……</div>`;
      if (!mdFiles.length) {
        cleanupDetail();
        els.detailPanel.innerHTML =
          '<div class="empty">沒有讀到 .md 卡片檔案。請確認選取的是包含 Markdown 卡片的資料夾。</div>';
        return;
      }
      const results = await Promise.all(
        mdFiles.map((file) =>
          readFileAsText(file).then((content) => ({
            name: file.name,
            webkitRelativePath: file.webkitRelativePath || file.name,
            content,
          })),
        ),
      );
      if (getPendingCount()) {
        alert('仍有未確認的儲存，請先完成儲存。');
        return;
      }
      const ids = new Map(),
        titles = new Map();
      for (const f of results) {
        const id = extractCardId(f.content, f.name),
          title = extractTitle(f.content, f.name);
        ids.set(id, (ids.get(id) || 0) + 1);
        titles.set(title, (titles.get(title) || 0) + 1);
      }
      const duplicates = [...ids].filter(([, count]) => count > 1);
      if (duplicates.length) {
        alert('匯入中止：發現 ' + duplicates.length + ' 組重複卡片 ID。請先修正來源資料。');
        return;
      }
      const duplicateTitles = [...titles].filter(([, count]) => count > 1).length;
      const metadataFiles = [...fileList].filter((f) => /\.(json|csv|canvas)$/i.test(f.name));
      const folder = results[0].webkitRelativePath.split('/')[0];
      const summary =
        '匯入預檢：' +
        results.length +
        ' 張 Markdown 卡片；' +
        duplicateTitles +
        ' 組重複標題；' +
        metadataFiles.length +
        ' 個可能的結構資料檔。\n此階段只讀取 Markdown，不還原白板座標或連線，也不寫入 Firebase。\n本機預覽為唯讀。編輯與匯入請使用「匯入編輯區」。是否繼續？';
      if (!confirm(summary)) return;
      if (confirm('是否將 Markdown 子資料夾轉成群組？這不代表已還原 Heptabase Section。')) {
        for (const f of results) {
          const parts = f.webkitRelativePath.split('/').slice(1, -1);
          if (parts.length && !parseMetaValue(f.content, 'groups')) {
            f.content = setMetaValue(f.content, 'groups', JSON.stringify([parts.join('/')]));
          }
        }
      }
      setFirebaseLibraryLoaded(false);
      parseCards(results, 'cardMapLayout:v1:folder:' + folder);
      restoreWorkspace();
      restoreLocalView();
      renderBookmarks();
      updateSyncStatus();
      if (!results.length) {
        cleanupDetail();
        els.detailPanel.innerHTML = '<div class="empty">沒有可載入的卡片。</div>';
      }
    } catch (error) {
      console.error('讀取卡片失敗：', error);
      cleanupDetail();
      els.detailPanel.innerHTML = `<div class="empty">讀取卡片時發生錯誤：${escapeHtml(error?.message || String(error))}</div>`;
      alert(`讀取卡片時發生錯誤：${error?.message || error}`);
    } finally {
      release();
    }
  }

  function readFileAsText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = reject;
      reader.onabort = () => reject(new Error('檔案讀取中止'));
      reader.readAsText(file, 'utf-8');
    });
  }

  return { readFilesFromInput, readFileAsText };
}
