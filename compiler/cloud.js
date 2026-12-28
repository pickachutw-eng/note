import { bindImages } from '../assets/js/ui/attachments.js';
import { readImport, prepareImport } from './direct-import.js?v=2.2.5';

// The authenticated parent alone may write to Firebase. Selected files and the
// checked import package live only in memory for this operation, never IndexedDB.
const frame = window.frameElement;
const $ = selector => document.querySelector(selector);
const body = $('#body'), footer = $('footer'), tools = $('#tools');
const reportPanel = $('#importReport'), reportList = reportPanel.querySelector('ul');
let busy = false, candidate, pickerUid;
function status(message) { footer.textContent = message; }
function showIssues(issues) {
  reportList.replaceChildren(...issues.map(issue => {
    const li = document.createElement('li');
    li.textContent = issue;
    return li;
  }));
  reportPanel.querySelector('summary').textContent = '查看匯入問題（' + issues.length + '）';
  reportPanel.hidden = !issues.length || review.pool !== 'import';
  reportPanel.open = false;
}
if (frame?.connectInbox) {
  document.body.classList.add('embedded', 'reviewing');
  $('#sources').hidden = $('#cloudPools').hidden = $('#closeStudio').hidden = false;
  $('#closeStudio').onclick = () => frame.closeStudio();
}

// Retain the cloud editor's undo/redo and attachment previews.
function record(value) {
  if (!candidate || body.disabled || candidate.body === value) return;
  candidate.undo.push(candidate.body);
  if (candidate.undo.length > 50) candidate.undo.shift();
  candidate.redo = [];
  candidate.body = value;
}
const review = frame?.connectInbox?.({
  bindImages,
  record,
  reset(value) {
    candidate = {body: value, undo: [], redo: []};
    $('article').scrollTop = 0;
  },
  get busy() { return busy; },
});
if (!review) {
  status('請從卡片地圖開啟卡片庫並登入 Firebase。');
} else {
  body.oninput = () => record(body.value);
  const travel = (redo) => {
    const key = redo ? 'redo' : 'undo', opposite = redo ? 'undo' : 'redo';
    if (!candidate || body.disabled || !candidate[key].length) return;
    candidate[opposite].push(candidate.body);
    candidate.body = body.value = candidate[key].pop();
    review.historyChanged();
  };
  for (const [label, redo] of [['復原',false], ['重做',true]]) {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = () => travel(redo);
    tools.append(button);
  }
  for (const el of [body,$('[data-id="richBody"]')]) {
    el.addEventListener('keydown', e => {
      if (body.disabled || e.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'z' || key === 'y') { e.preventDefault(); travel(key === 'y' || e.shiftKey); }
    });
    el.addEventListener('beforeinput', e => {
      if (e.cancelable && ['historyUndo','historyRedo'].includes(e.inputType)) {
        e.preventDefault(); travel(e.inputType === 'historyRedo');
      }
    });
  }
  // Image paste/drop in the cloud editor is not an upload surface. Import the
  // source files in the import area instead; avoid the browser navigating away.
  $('#editor').addEventListener('drop', e => { if (e.dataTransfer.files.length) e.preventDefault(); });
  $('#editor').addEventListener('dragover', e => e.preventDefault());
  for (const [button, input] of [['#importTab','#files'], ['#folderTab','#folder']]) {
    $(button).onclick = () => {
      if (busy || !review.canImport()) return;
      pickerUid = frame.importScope();
      $(input).click();
    };
    $(input).onchange = async e => {
      const files = Array.from(e.target.files);
      e.target.value = '';
      if (!files.length || busy || !review.canImport()) return;
      const uid = pickerUid || frame.importScope();
      pickerUid = null;
      if (!uid || uid !== frame.importScope()) return status('登入帳戶已變更，請重新選取資料。');
      busy = true;
      document.body.inert = true;
      showIssues([]);
      const issues = [];
      let message = '未完成匯入，請重新選取原始檔案。';
      try {
        status('讀取選取的檔案…');
        const workspace = await readImport(files, window.JSZip);
        const partial = [];
        if (workspace.unknown?.length) {
          issues.push(...workspace.unknown.map(name => '未解析：' + name));
          partial.push('部分 JSON 欄位或檔案無法解析，將略過；群組、連線、時間、座標及垃圾桶狀態可能不完整。');
        }
        if (workspace.unresolved?.length) {
          const note = '有 ' + workspace.unresolved.length + ' 筆來源關聯無法配對。';
          issues.push(note);
          partial.push(note);
        }
        if (!workspace.cards.length) { message = '沒有可匯入的卡片，請選擇 Markdown、JSON 或完整匯出資料夾。'; return; }
        const prepared = await prepareImport(workspace, status);
        issues.push(...prepared.failures);
        if (!prepared.files) {
          message = '沒有可匯入的卡片，請查看匯入問題。'; return;
        }
        if (uid !== frame.importScope()) throw Error('登入帳戶已變更');
        const result = await frame.submitCards(prepared.files, status, {expectedUid:uid, partial:partial.join('\n')});
        if (!result) { message = '已取消匯入，原始檔案未變更。'; return; }
        issues.push(...result.errors);
        message = '已匯入雲端 ' + result.added.length + ' 張，原已存在 ' + result.duplicates.length +
          ' 張，未匯入 ' + (workspace.cards.length - result.added.length - result.duplicates.length) + ' 張。';
      } catch (error) {
        issues.push(error.message);
        message = '匯入未完整完成：' + error.message + '。可重新選取原始資料重試，既有卡片不會覆蓋。';
      } finally {
        document.body.inert = false;
        busy = false;
        await review.finishImport(message);
        showIssues(issues);
      }
    };
  }
  review.enter();
}
