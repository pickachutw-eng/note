import { mountGroups } from '../assets/js/ui/group-picker.js';
import {
  mediaSummary,
  thumbnails,
  previewBody,
  mediaIssues,
  bindMedia,
  addImage,
  clearMedia,
  locate,
  typed,
} from './media.js?v=1.8.40';
import { restoreRelations, references } from './relations.js';
import { collect, compile } from './import.js';
import { bindImages } from '../assets/js/ui/attachments.js';
import { createMarkdownRenderer } from '../assets/js/ui/markdown-renderer.js';
import { normalizeTitle } from '../assets/js/core/card-index.js';
import { safeDecode } from '../assets/js/markdown-editor.js?v=1.3.7';
import { progress, types, autoProgress } from './progress.js?v=2.2.1';
import { suggest } from './suggestions.js';
import { inPool, move, poolOf, pools, undoReceipt, applyReceipt, queued, restoreLocal } from './pools.js?v=2.2.1';
import { unpack, pack } from '../assets/js/exchange/archive.js';
// The local workspace only prepares and repairs files; the cloud inbox is the review library.
const frame = window.frameElement;
let reviewing = false, localSection = 'import', initializing = true;
let candidate,
  localStatus = '';
let inputs = new Map();
let pool = 'edit',
  busy = false;
const editable = () => pool === 'edit' || pool === 'hold';
function setPool(next, c) {
  pool = next;
  $('#search').value = '';
  $('#issues').value = '';
  $('#group').value = '';
  refresh();
  select(c || visible()[0]);
  remember();
}
function transfer(cards, next) {
  if (busy || !cards.length) return;
  if (next === 'trash' && !confirm('將「' + cards[0].title + '」移至本機回收桶？不會刪除雲端資料。'))
    return;
  const current = active;
  move(cards, next);
  remember();
  refresh();
  select(visible().includes(current) ? current : visible()[0]);
  status('已將 ' + cards.length + ' 張卡片移至' + pools[next] + '。');
}
function controls() {
  const filter = $('#poolFilter');
  filter.replaceChildren();
  const trashView = localSection === 'trash';
  for (const [key, name] of Object.entries(pools)) {
    if (frame && trashView !== (key === 'trash')) continue;
    filter.add(new Option(name + ' ' + inPool(workspace.cards, key).length, key));
  }
  filter.value = pool;
  filter.hidden = $('#poolLabel').hidden = trashView && !!frame;
  $('#localPoolTitle').textContent = trashView ? '本機回收桶' : '本機整編';
  $('#sendPanel').hidden = trashView || pool === 'done';
  $('#send').disabled = !queued(workspace.cards).length || !frame?.submitCards;
  $('#scope').textContent = frame?.submitCards
    ? '只送出待送出狀態的卡片（' + queued(workspace.cards).length + ' 張），不受搜尋篩選影響。'
    : '請從卡片地圖的卡片庫開啟匯入區，並還原本機備份。';
}
function actions(c) {
  const row = $('#actions');
  row.replaceChildren();
  if (pool === 'trash') {
    row.append(button('還原至原狀態', () => {
      if (busy) return;
      const next = restoreLocal(c);
      remember();
      refresh();
      select(visible()[0]);
      status('已還原至' + pools[next]);
    }));
    const purge = button('永久刪除', () => {
      if (busy || !confirm('永久刪除這張本機卡片？此操作無法復原，不影響雲端資料。')) return;
      workspace.cards = workspace.cards.filter(card => card !== c);
      workspace.purgedIds = [...new Set([...(workspace.purgedIds || []), c.id])];
      // Do not delete source files or shared attachments.
      remember();
      refresh();
      select(visible()[0]);
      status('已永久刪除本機工作副本中的卡片。');
    });
    purge.classList.add('danger');
    row.append(purge);
    return;
  }
  for (const [next, text] of Object.entries({
    edit: '退回預檢',
    hold: '放入暫存區',
    queue: '放入待送出',
    trash: '刪除',
  })) {
    if (next === pool || pool === 'done' || (!editable() && next !== 'edit' && next !== 'trash')) continue;
    const b = button(text, () => transfer([c], next));
    b.classList.toggle('danger', next === 'trash');
    row.append(b);
  }
}
function mode(preview) {
  $('#body').hidden = preview;
  $('#preview').hidden = !preview;
  $('#mode').textContent = preview ? '編輯' : '預覽';
}
function openCard(c) {
  if (poolOf(c) !== pool) {
    if (poolOf(c) === 'trash' || localSection === 'trash') {
      localSection = poolOf(c) === 'trash' ? 'trash' : 'import';
      review?.localNav(localSection);
    }
    setPool(poolOf(c), c);
  }
  else select(c);
}

const $ = (selector) => document.querySelector(selector);
const escapeHtml = (text) =>
  String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const renderer = createMarkdownRenderer({
  normalizeTitle,
  safeDecode,
  escapeHtml,
  escapeAttr: escapeHtml,
  escapeRegExp: (s) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&'),
});
let workspace = { cards: [], assets: new Map() },
  active;
function status(text) {
  localStatus = text;
  if (!reviewing) $('footer').textContent = text;
}
function button(text, fn) {
  const b = document.createElement('button');
  b.textContent = text;
  b.onclick = fn;
  return b;
}
function visible() {
  const query = $('#search').value.trim().toLowerCase(),
    group = $('#group').value;
  const filter = $('#issues').value;
  return inPool(workspace.cards, pool).filter(
    (c) =>
      (!filter || issues(c).some((i) => filter === '有異常' || i.includes(filter))) &&
      (!group || c.groups.includes(group)) &&
      [c.title, c.body, c.id].some((v) => v.toLowerCase().includes(query)),
  );
}
function list() {
  const nav = $('nav');
  nav.replaceChildren();
  for (const c of visible()) {
    const b = button((c.importConflict ? '衝突 · ' : '') + (c.title || '未命名卡片'), () => select(c));
    b.title = c.id;
    b.classList.toggle('active', active === c);
    nav.append(b);
  }
}
function refresh() {
  controls();
  const group = $('#group'),
    old = group.value;
  group.replaceChildren(new Option('所有群組', ''));
  for (const g of new Set(inPool(workspace.cards, pool).flatMap((c) => c.groups)))
    group.add(new Option(g, g));
  group.value = old;
  if (group.selectedIndex < 0) group.selectedIndex = 0;
  list();
}
function render() {
  $('#preview').innerHTML = renderer.renderMarkdown(previewBody(active.body));
  const selected = active;
  bindMedia(
    $('#preview'),
    workspace,
    selected,
    !editable()
      ? null
      : (next) => {
          if (!editable() || busy || active !== selected) throw Error('選取的卡片已變更');
          changeBody(next);
        },
  );
  const links = $('#links');
  links.replaceChildren();
  for (const src of workspace.cards)
    if (src !== active && src.links.includes(active.id))
      links.append(button('← ' + src.title, () => openCard(src)));
  for (const id of new Set([...active.links, ...references(workspace.cards, active).matches])) {
    const target = workspace.cards.find((n) => n.id === id);
    if (target) links.append(button('→ ' + target.title, () => openCard(target)));
  }
  for (const el of $('#preview').querySelectorAll('.internal-card-link'))
    el.onclick = () => {
      const targets = workspace.cards.filter((c) => [c.title, c.id].includes(el.dataset.target));
      if (targets.length === 1) openCard(targets[0]);
      else status('無法唯一比對此引用');
    };
}
function select(c) {
  active = c;
  remember();
  list();
  $('#empty').hidden = !!c;
  $('#editor').hidden = !c;
  $('#props').replaceChildren();
  $('#links').replaceChildren();
  $('#empty h1').textContent = workspace.cards.length
    ? pools[pool] + '目前沒有符合條件的卡片'
    : '從原始資料開始整編';
  $('#empty p').textContent = workspace.cards.length
    ? '切換整編狀態或調整篩選。'
    : localSection === 'trash' ? '本機回收桶沒有卡片。' : '載入 Markdown、Heptabase JSON、ZIP、資料夾或圖片，再整編及送出。';
  if (!c && localSection === 'trash') $('#empty h1').textContent = '本機回收桶沒有卡片';
  if (!c) return;
  actions(c);
  mode(!editable());
  $('#tools').hidden = !editable();
  for (const btn of $('#tools').querySelectorAll('button')) if (!btn.hasAttribute('data-cloud')) btn.hidden = false;
  $('#title').readOnly = !editable();
  $('#body').readOnly = !editable();
  $('#title').value = c.title;
  $('#body').value = c.body;
  attributes(c);
  render();
}
function filter() {
  const results = visible();
  if (active && results.includes(active)) list();
  else select(results[0]);
}
$('#poolFilter').onchange = () => {
  if (!frame) localSection = $('#poolFilter').value === 'trash' ? 'trash' : 'import';
  setPool($('#poolFilter').value);
};
$('#search').oninput = filter;
$('#group').onchange = filter;
$('#mode').onclick = () => {
  if (reviewing) return review.preview();
  mode(!$('#body').hidden);
  render();
};
$('#title').oninput = (e) => {
  if (reviewing) return;
  if (!active || !editable()) return;
  active.title = e.target.value;
  remember();
  list();
};
async function load(e) {
  if (busy || reviewing || localSection !== 'import') return;
  await initialProgress;
  if (busy || reviewing || !scopeValid()) return;
  busy = true;
  document.body.inert = true;
  try {
    const files = Array.from(e.target.files);
    if (!files.length) return;
    $('#files').disabled = $('#folder').disabled = true;
    const next = new Map(inputs);
    for (const [path, file] of await collect(files, window.JSZip)) {
      if (next.has(path) && !confirm('來源檔案 ' + path + ' 已存在。要取代來源檔案副本嗎？已整編的卡片內文將保留。')) return;
      next.set(path, file);
    }
    if (next.has('manifest.json') && next.size !== inputs.size && inputs.size)
      throw Error('請先開啟新工作區，再載入標準 ZIP');
    const result = next.has('manifest.json')
      ? await unpack(next)
      : restoreRelations(await compile(next, { allowPartial: true }));
    if (
      result.unknown?.length &&
      !confirm(
        '無法辨識 ' +
          result.unknown.join('、') +
          '。仍可載入 ' +
          result.cards.length +
          ' 張卡片及配對圖片。白板、群組、連線、時間、座標與垃圾桶狀態可能不完整。繼續本機整編？',
      )
    ) {
      status('已取消，未取代工作區');
      return;
    }
    if (!result.cards.length) {
      inputs = next;
      workspace.assets = new Map([...workspace.assets, ...result.assets]);
      remember();
      status('已讀取檔案，請加入卡片資料');
      return;
    }
    if (workspace.cards.length || workspace.purgedIds?.length) {
      const purged = new Set(workspace.purgedIds || []);
      const oldCards = new Map(workspace.cards.map(c => [c.id, c]));
      // Add source files and refresh attachment availability without replacing edits.
      // The same source ID is never silently reset, including queued/deleted cards.
      result.cards = [...workspace.cards, ...result.cards.filter(c => !oldCards.has(c.id) && !purged.has(c.id))];
      result.purgedIds = [...purged];
      result.assets = new Map([...workspace.assets, ...result.assets]);
    }
    replaceWork(result, next);
    status(
      workspace.cards.length +
        ' 張卡片 · 排除垃圾桶 ' +
        workspace.trash.length +
        ' · 衝突 ' +
        workspace.conflicts.length +
        ' · 未解析 ' +
        workspace.unresolved.length,
    );
  } catch (error) {
    status(error.message);
  } finally {
    busy = false;
    document.body.inert = false;
    e.target.value = '';
    $('#files').disabled = $('#folder').disabled = false;
  }
  // Never submit on file selection. The user explicitly moves reviewed cards to the queue.
}
$('#files').onchange = $('#folder').onchange = load;
const history = new WeakMap();
function stack(c) {
  if (!history.has(c)) history.set(c, { undo: [], redo: [] });
  return history.get(c);
}
function changeBody(next, travel = false) {
  const card = reviewing ? candidate : active;
  if (!card || (!reviewing && !editable())) return;
  const s = stack(card);
  if (!travel) {
    s.undo.push(card.body);
    if (s.undo.length > 50) s.undo.shift();
    s.redo = [];
  }
  card.body = next;
  $('#body').value = next;
  if (reviewing) {
    if (travel) {
      mode(false);
      review.changed();
    }
    return;
  }
  remember();
  render();
  attributes(active);
  list();
}
for (const [label, key, opposite] of [
  ['復原', 'undo', 'redo'],
  ['重做', 'redo', 'undo'],
]) {
  $('#tools').append(
    button(label, () => {
      const card = reviewing ? candidate : active;
      if (!card || $('#body').disabled || $('#body').readOnly) return;
      const s = stack(card);
      if (!s[key].length) return;
      s[opposite].push(card.body);
      changeBody(s[key].pop(), true);
    }),
  );
}
$('#body').oninput = (e) => changeBody(e.target.value);
for (const event of ['paste', 'drop'])
  $('#editor').addEventListener(event, async (e) => {
    const files = [...(e.clipboardData || e.dataTransfer).files].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault();
    if (reviewing || !editable() || busy) return;
    const c = active,
      body = c.body,
      input = $('#body'),
      at = input.hidden ? body.length : input.selectionStart;
    try {
      const pieces = await Promise.all(files.map((f) => addImage(workspace, f)));
      if (busy || reviewing || !editable() || active !== c || body !== c.body)
        throw Error('正文已變更，請重新插入');
      changeBody(body.slice(0, at) + pieces.join('\n') + body.slice(at));
    } catch (e) {
      status(e.message);
    }
  });
$('#editor').ondragover = (e) => e.preventDefault();
function issues(c) {
  return [
    ...(c.importConflict ? ['ID 衝突，未覆蓋雲端卡片'] : []),
    ...c.issues,
    ...mediaIssues(workspace, c),
  ];
}
function attributes(c) {
  const props = $('#props'),
    type = document.createElement('select');
  for (const t of new Set([...types, c.type])) type.add(new Option(t, t));
  type.value = c.type;
  type.onchange = () => { c.type = type.value; remember(); };
  mountGroups($('[data-id="groups"]'), {
    read: () => c.groups,
    write: paths => { c.groups = paths; remember(); refresh(); },
    readonly: !editable(),
    catalog: () => {
      const library = frame?.groupCatalog?.() || {paths:[]};
      return {...library, get paths(){return [...library.paths,...workspace.cards.flatMap(card=>card.groups)]}};
    },
  });
  type.disabled = !editable();
  const warning = document.createElement('p');
  warning.className = 'issue';
  warning.textContent = issues(c).join(' · ');
  const summary = document.createElement('p');
  summary.textContent = mediaSummary(workspace, c);
  props.replaceChildren(
    summary,
    c.id,
    document.createElement('br'),
    c.createdAt,
    type,
    warning,
    thumbnails(workspace, c),
  );
}
$('#issues').onchange = filter;
const scope = frame?.importScope?.() || null;
const recoveryKey = () => scope ? 'candidate-recovery:' + scope : 'autosave:standalone';
const backupKey = () => 'manual:' + recoveryKey();
let initFailed = false;
const scopeValid = () => !initFailed && (!frame || !!scope && frame.importScope?.() === scope);
const snapshot = () => ({ workspace, inputs, id: active?.id, pool, localSection });
const autosave = autoProgress({
  snapshot,
  write: value => {
    if (!scopeValid()) throw Error('帳戶已變更，未保存至其他帳戶');
    return progress(value, recoveryKey());
  },
  notify: (state, error) => {
    $('#localScope').textContent = state === 'pending' ? '本機進度保存中…' :
      state === 'saved' ? '本機進度已自動保存' : '本機進度保存失敗：' + error.message;
    $('#localScope').classList.toggle('issue', state === 'error');
  },
});
function remember() { if (!initializing && !reviewing && scopeValid()) autosave.schedule(); }
function replaceWork(next, source, id, savedPool, section) {
  clearMedia();
  inputs = source;
  workspace = next;
  $('#partial').hidden = !workspace.unknown?.length;
  $('#partial').title = workspace.unknown?.join('、') || '';
  const selected = workspace.cards.find((c) => c.id === id);
  const nextPool = selected ? poolOf(selected) : savedPool || 'edit';
  localSection = section || (nextPool === 'trash' ? 'trash' : 'import');
  setPool(nextPool, selected);
  status('目前工作區 ' + workspace.cards.length + ' 張');
}
const initialProgress = (async () => {
  const controls = ['#localTab','#importTab','#folderTab','#files','#folder','#save','#resume','#reset'];
  for (const selector of controls) $(selector).disabled = true;
  try {
    if (!scopeValid()) return;
    const saved = await progress(null, recoveryKey()) || (!scope && await progress());
    if (saved) {
      // During cloud review the shared editor must not be mutated.
      if (reviewing) {
        workspace = saved.workspace;
        inputs = saved.inputs;
        active = workspace.cards.find(c => c.id === saved.id);
        localSection = saved.localSection || (saved.pool === 'trash' ? 'trash' : 'import');
        pool = saved.pool || 'edit';
      } else replaceWork(saved.workspace, saved.inputs, saved.id, saved.pool, saved.localSection);
      $('#localScope').textContent = '已恢復本機進度';
    }
  } catch (e) { initFailed = true; $('#localScope').textContent = '無法讀取本機進度，請重新載入：' + e.message; }
  finally {
    initializing = false;
    for (const selector of controls) $(selector).disabled = !scopeValid();
  }
})();
$('#save').onclick = async () => {
  if (busy || reviewing || !scopeValid()) return;
  await initialProgress;
  try {
    await progress(structuredClone(snapshot()), backupKey());
    autosave.schedule();
    await autosave.flush();
    status('已保存本機備份 ' + new Date().toLocaleTimeString());
  } catch (e) { status('本機備份保存失敗：' + e.message); }
};
$('#resume').onclick = async () => {
  if (busy || reviewing || !scopeValid()) return;
  await initialProgress;
  busy = true;
  try {
    await autosave.flush();
    // Explicitly resume the standalone workspace when there is no scoped work,
    // rather than silently exposing another session's local imports.
    let saved = await progress(null, backupKey()) || await progress(null, recoveryKey());
    if (scope && !saved?.workspace.cards.length && !saved?.inputs.size)
      saved = await progress(null, 'manual:autosave:standalone') || await progress(null, 'autosave:standalone') || await progress();
    if (!scope && !saved) saved = await progress();
    if (!saved) return status('本機尚無進度');
    if (!workspace.cards.length || confirm('以本機進度取代目前工作副本？')) {
      replaceWork(saved.workspace, saved.inputs, saved.id, saved.pool, saved.localSection);
      review?.localNav(localSection);
      remember();
    }
  } catch (e) { status(e.message); }
  finally { busy = false; }
};
$('#reset').onclick = () => {
  if (busy || reviewing || !scopeValid()) return;
  if (confirm('清空目前本機工作副本？這也會更新自動保存的進度；手動備份與雲端資料不受影響。')) {
    replaceWork({ cards: [], assets: new Map() }, new Map());
    remember();
  }
};
window.addEventListener('pagehide', () => { if (autosave.unsaved) void autosave.flush(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && autosave.unsaved) void autosave.flush(); });
window.addEventListener('beforeunload', e => {
  if (autosave.unsaved) { void autosave.flush(); e.preventDefault(); e.returnValue = ''; }
});
const analysisButton = button('分析建議', async () => {
  const c = active,
    version = JSON.stringify([c.title, c.body, c.groups, c.links, c.type]);
  try {
    status('正在本機分析…');
    const result = await suggest(workspace.cards, c, window.LanguageModel);
    const current = () =>
      !reviewing && active === c && version === JSON.stringify([c.title, c.body, c.groups, c.links, c.type]);
    if (!current()) return status('卡片已變更，請重新分析');
    const dialog = document.createElement('dialog'),
      choices = [];
    const title = (id) => workspace.cards.find((x) => x.id === id)?.title + ' · ' + id;
    dialog.append(result.mode);
    function option(label, apply) {
      const row = document.createElement('p'),
        box = document.createElement('input');
      box.type = 'checkbox';
      box.style.width = 'auto';
      row.append(box, ' ' + label);
      dialog.append(row);
      choices.push(() => {
        if (box.checked) apply();
      });
    }
    if (result.type && result.type !== c.type) option('類型 ' + result.type, () => (c.type = result.type));
    for (const group of result.groups)
      if (!c.groups.includes(group)) option('加入 ' + group, () => c.groups.push(group));
    for (const id of result.links)
      if (!c.links.includes(id)) option('連至 ' + title(id), () => c.links.push(id));
    for (const id of result.duplicates) {
      const p = document.createElement('p');
      p.textContent = '可能重複，請核對 ' + title(id);
      dialog.append(p);
    }
    if (!choices.length && !result.duplicates.length) dialog.append(' · 沒有足夠依據提出修改');
    dialog.append(
      button('取消', () => dialog.close()),
      button('套用勾選項目', () => {
        if (current()) {
          choices.forEach((fn) => fn());
          remember();
          refresh();
          select(c);
        }
        dialog.close();
      }),
    );
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    status(result.mode);
  } catch (e) {
    status('模型無法完成分析，未修改資料。' + e.message);
  }
});
analysisButton.setAttribute('data-local', '');
$('#tools').append(analysisButton);
function prepared(cards) {
  return cards.map((c) => ({ ...c, body: previewBody(c.body) }));
}
function reader(w) {
  return (path, c) => {
    const { key, issue } = locate(w.assets, c.path, path);
    if (issue) throw Error(c.title + '：' + issue + ' ' + path);
    return typed(w.assets.get(key), key);
  };
}
if (frame?.closeStudio) {
  $('#closeStudio').hidden = false;
  $('#closeStudio').onclick = () => window.frameElement.closeStudio();
}
if (window.frameElement?.submitCards) {
  window.frameElement.onBatchUndone = (batchId) => {
    undoReceipt(workspace.cards, batchId);
    if (reviewing) {
      pool = 'queue';
      active = inPool(workspace.cards, pool)[0];
    } else setPool('queue');
    autosave.schedule();
    status('已撤銷匯入，該批本機卡片已退回待送出。');
  };
}
async function sendToCandidates() {
  const cards = queued(workspace.cards);
  if (reviewing || !cards.length || busy || !frame?.submitCards || !scopeValid()) return;
  busy = true;
  document.body.inert = true;
  let complete = false;
  try {
    status('預檢 ' + cards.length + ' 張待送出卡片及圖片…');
    if (workspace.unknown?.length && !confirm('部分 All-Data.json 未解析，請確認群組、連線及垃圾桶資料。繼續送入匯入區？')) return;
    // Missing or ambiguous attachments never block unrelated valid cards.
    const valid = [], failures = [];
    for (const c of cards) {
      const errors = mediaIssues(workspace, c).filter(message => !/ https?:\/\//i.test(message));
      if (errors.length) {
        failures.push(c.title + '：' + errors.join('、'));
        continue;
      }
      valid.push(c);
    }
    if (!valid.length) return status('沒有可送出的卡片。' + failures.slice(0, 3).join('；'));
    let preparedCards = prepared(structuredClone(valid));
    let files;
    try {
      files = await pack(preparedCards, reader(workspace));
    } catch {
      // Isolate any other invalid file; preserve the original work copy.
      const good = [];
      for (const c of preparedCards) {
        try { await pack([c], reader(workspace)); good.push(c); }
        catch (e) { failures.push(c.title + '：' + e.message); }
      }
      if (!good.length) return status(failures.slice(0, 3).join('；'));
      preparedCards = good;
      files = await pack(good, reader(workspace));
    }
    // Persist the complete work copy before attempting network writes.
    autosave.schedule();
    if (!await autosave.flush()) throw Error('無法保存本機工作副本');
    const result = await frame.submitCards(files, status);
    if (!result) return status('未送出，原始卡片保留在本機。');
    const done = new Set([...result.added, ...result.duplicates]);
    applyReceipt(cards, result);
    failures.push(...result.errors);
    const message = '已送入匯入區 ' + result.added.length + ' 張，原已存在 ' + result.duplicates.length +
      ' 張，待處理 ' + (cards.length - done.size) + ' 張。' + (failures.length ? failures.slice(0, 3).join('；') : '');
    // Preserve unrelated preflight/held/trash cards and the uploaded receipt.
    complete = cards.every(c => done.has(c.id));
    setPool(complete ? 'done' : 'queue');
    autosave.schedule();
    if (!await autosave.flush()) {
      complete = false;
      throw Error('雲端已回覆，但本機進度更新未完成；請重新保存');
    }
    status(message);
  } catch (error) {
    status('未完成送出：' + error.message + '。原始卡片仍保留在本機，可再試。');
  } finally {
    busy = false;
    document.body.inert = false;
  }
  if (complete) review?.enter({ afterImport: true });
}
$('#send').onclick = sendToCandidates;
refresh();

// Both sources use #title, #body, #preview and the same undo/redo commands.
// Only the authenticated parent provides cloud operations to this frame.
const review = frame?.connectInbox?.({
  enter() {
    if (busy) return false;
    if (autosave.unsaved) void autosave.flush();
    reviewing = true;
    document.body.classList.add('reviewing');
    $('#localScope').hidden = true;
    $('#title').readOnly = $('#body').readOnly = false;
    $('#body').placeholder = '貼入 Markdown 正文。第一行的 # 標題會自動帶入標題欄。';
    $('#tools').hidden = false;
    return true;
  },
  bindImages(root, resolve) {
    bindImages(root, resolve);
  },
  reset(body) {
    candidate = { body };
    $('article').scrollTop = 0;
  },
  leave(section = 'import') {
    reviewing = false;
    localSection = section;
    candidate = null;
    document.body.classList.remove('reviewing');
    $('#localScope').hidden = false;
    $('#body').placeholder = '';
    $('#partial').hidden = !workspace.unknown?.length;
    $('#partial').title = workspace.unknown?.join('、') || '';
    $('#title').disabled = $('#body').disabled = false;
    $('#title').value = $('#body').value = '';
    $('#preview').replaceChildren();
    if (section === 'trash') setPool('trash');
    else if (pool === 'trash') setPool('edit');
    else { refresh(); select(active && poolOf(active) === pool ? active : visible()[0]); }
    status(localStatus);
  },
  flush() { if (autosave.unsaved) void autosave.flush(); },
  get unsaved() { return autosave.unsaved; },
  get active() {
    return reviewing;
  },
  get busy() {
    return busy;
  },
});
if (review) {
  document.body.classList.add('embedded');
  $('#sources').hidden = false;
  $('#cloudPools').hidden = false;
  $('#localVersion').hidden = true;
  $('#cloudTab').onclick = () => review.enter({ pool: localSection });
  $('#localTab').onclick = () => { if (!initializing && scopeValid()) review.leave({section: review.pool}); };
  // Keep click() in the user-activation handler so the picker opens directly.
  for (const [id, input] of [['importTab', 'files'], ['folderTab', 'folder']])
    $('#' + id).onclick = () => {
      if (initializing || !scopeValid()) return status('本機進度尚未就緒，請稍候。');
      if (review.leave({section: 'import'})) $('#' + input).click();
    };
  review.enter();
} else {
  $('#localScope').hidden = false;
  // Offline standalone compiler has the same status filter and local trash.

}
