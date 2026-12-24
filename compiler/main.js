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
import { progress, types } from './progress.js';
import { suggest } from './suggestions.js';
import { inPool, move, poolOf, pools, undoReceipt } from './pools.js?v=2.1.1';
import { unpack, pack } from '../assets/js/exchange/archive.js';
// The local workspace only prepares and repairs files; the cloud inbox is the review library.
const frame = window.frameElement;
let reviewing = false;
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
}
function transfer(cards, next) {
  if (busy || !cards.length) return;
  if (next === 'trash' && !confirm('將「' + cards[0].title + '」移至本機已刪除區？不會刪除雲端資料。'))
    return;
  const current = active;
  move(cards, next);
  refresh();
  select(visible().includes(current) ? current : visible()[0]);
  status('已將 ' + cards.length + ' 張卡片移至' + pools[next] + '。');
}
function controls() {
  const tabs = $('#pools');
  tabs.replaceChildren();
  $('#history').replaceChildren();
  for (const [key, name] of Object.entries(pools)) {
    const count = inPool(workspace.cards, key).length;
    if (key === 'done' && !count && pool !== key) continue;
    const b = button(name + ' ' + count, () => setPool(key));
    b.classList.toggle('active', key === pool);
    b.setAttribute('aria-pressed', String(key === pool));
    (key === 'done' ? $('#history') : tabs).append(b);
  }
  $('#sendPanel').hidden = pool === 'done' || pool === 'trash';
  $('#send').disabled = !workspace.cards.some(c => ['edit','hold','queue'].includes(poolOf(c))) || !frame?.submitCards;
  $('#scope').textContent = window.frameElement?.submitCards
    ? '所有尚未送出的卡片，不受篩選影響。確認後存入雲端匯入區，不會加入大地圖。'
    : '請保存進度，由卡片地圖的「卡片庫 → 匯入區 → 匯入檔案」開啟並繼續整編。';
}
function actions(c) {
  const row = $('#actions');
  row.replaceChildren();
  for (const [next, text] of Object.entries({
    edit: '退回預檢',
    hold: '放入暫存區',
    queue: '放入待送出',
    trash: '刪除',
  })) {
    if (next === pool || (!editable() && next !== 'edit')) continue;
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
  if (poolOf(c) !== pool) setPool(poolOf(c), c);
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
  list();
  $('#empty').hidden = !!c;
  $('#editor').hidden = !c;
  $('#props').replaceChildren();
  $('#links').replaceChildren();
  $('#empty h1').textContent = workspace.cards.length
    ? pools[pool] + '目前沒有符合條件的卡片'
    : '從原始資料開始整編';
  $('#empty p').textContent = workspace.cards.length
    ? '切換分區、調整篩選，或從編輯池移入卡片。'
    : '載入 Markdown、資料夾或 ZIP，預檢後送入雲端匯入區。';
  if (!c) return;
  actions(c);
  mode(!editable());
  $('#tools').hidden = !editable();
  $('#title').readOnly = !editable();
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
$('#search').oninput = filter;
$('#group').onchange = filter;
$('#mode').onclick = () => {
  if (reviewing) return review.preview();
  mode(!$('#body').hidden);
  render();
};
$('#title').oninput = (e) => {
  if (reviewing) return;
  active.title = e.target.value;
  list();
};
async function load(e) {
  if (busy || reviewing) return;
  busy = true;
  let loaded = false;
  document.body.inert = true;
  try {
    const files = Array.from(e.target.files);
    if (!files.length) return;
    $('#files').disabled = $('#folder').disabled = true;
    const next = new Map(inputs);
    for (const [path, file] of await collect(files, window.JSZip)) {
      if (next.has(path) && !confirm('來源檔案 ' + path + ' 已存在。要取代工作區中的來源副本嗎？')) return;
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
      status('已讀取檔案，請加入卡片資料');
      return;
    }
    if (workspace.cards.length && !confirm('從原始檔重新建立工作副本？目前整編修改將被取代。')) return;
    replaceWork(result, next);
    loaded = true;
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
  if (loaded && frame?.submitCards) await sendToCandidates();
}
$('#files').onchange = $('#folder').onchange = load;
const history = new WeakMap();
function stack(c) {
  if (!history.has(c)) history.set(c, { undo: [], redo: [] });
  return history.get(c);
}
function changeBody(next, travel = false) {
  const card = reviewing ? candidate : active;
  if (!card) return;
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
      if (!card || $('#body').disabled) return;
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
    type = document.createElement('select'),
    groups = document.createElement('input');
  for (const t of new Set([...types, c.type])) type.add(new Option(t, t));
  type.value = c.type;
  type.onchange = () => (c.type = type.value);
  groups.placeholder = '群組，以逗號分隔';
  groups.value = c.groups.join(', ');
  groups.onchange = () => {
    c.groups = groups.value
      .split(/[,，]/)
      .map((x) => x.trim())
      .filter(Boolean);
    refresh();
  };
  type.disabled = groups.disabled = !editable();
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
    groups,
    warning,
    thumbnails(workspace, c),
  );
}
$('#issues').onchange = filter;
$('#save').onclick = async () => {
  if (!workspace.cards.length) return;
  try {
    const key = recoveryKey() || 'latest';
    if ((await progress(null, key)) && !confirm('覆蓋上次保存在此瀏覽器的工作副本？')) return;
    await progress({ workspace, inputs, id: active?.id, pool }, key);
    status('已保存至本機 ' + new Date().toLocaleTimeString());
  } catch (e) {
    status('保存失敗 ' + e.message);
  }
};
function replaceWork(next, source, id, savedPool) {
  clearMedia();
  inputs = source;
  workspace = next;
  $('#partial').hidden = !workspace.unknown?.length;
  $('#partial').title = workspace.unknown?.join('、') || '';
  $('#search').value = '';
  $('#issues').value = '';
  $('#group').value = '';
  const selected = workspace.cards.find((c) => c.id === id);
  setPool(selected ? poolOf(selected) : savedPool || 'edit', selected);
  status('目前工作區 ' + workspace.cards.length + ' 張');
}
$('#resume').onclick = async () => {
  if (busy || reviewing) return;
  busy = true;
  try {
    const key = recoveryKey();
    const saved = (key ? await progress(null, key) : null) || await progress();
    if (!saved) return status('本機尚無進度');
    if (!workspace.cards.length || confirm('以本機進度取代目前工作副本？'))
      replaceWork(saved.workspace, saved.inputs, saved.id, saved.pool);
  } catch (e) {
    status(e.message);
  } finally {
    busy = false;
  }
};
$('#reset').onclick = () => {
  if (confirm('清空目前工作副本？未保存的修改將會遺失。'))
    replaceWork({ cards: [], assets: new Map() }, new Map());
};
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
    status('已撤銷匯入，該批本機卡片已退回待匯入區。');
  };
}
const recoveryKey = () => frame?.importScope?.() ? 'candidate-recovery:' + frame.importScope() : null;
async function saveRecovery(key, remove = false) {
  if (!key) return;
  await progress({workspace, inputs, id: active?.id, pool}, key, remove);
}
async function sendToCandidates() {
  const cards = workspace.cards.filter(c => ['edit','hold','queue'].includes(poolOf(c)));
  if (reviewing || !cards.length || busy || !frame?.submitCards) return;
  const key = recoveryKey();
  busy = true;
  document.body.inert = true;
  let complete = false;
  try {
    status('預檢 ' + cards.length + ' 張卡片及圖片…');
    if (workspace.unknown?.length && !confirm('部分 All-Data.json 未解析，請確認群組、連線及垃圾桶資料。繼續送入備選？')) return;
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
    await saveRecovery(key);
    const result = await frame.submitCards(files, status);
    if (!result) return status('未送出，原始卡片保留在本機。');
    const done = new Set([...result.added, ...result.duplicates]);
    const skipped = new Set(result.skipped);
    for (const c of cards) {
      if (done.has(c.id)) move([c], 'done');
      else { move([c], 'edit'); if (skipped.has(c.id)) c.importConflict = true; }
    }
    failures.push(...result.errors);
    const message = '已送入匯入區 ' + result.added.length + ' 張，原已存在 ' + result.duplicates.length +
      ' 張，待處理 ' + (cards.length - done.size) + ' 張。' + (failures.length ? failures.slice(0, 3).join('；') : '');
    if (cards.every(c => done.has(c.id))) {
      await saveRecovery(key, true);
      replaceWork({cards: [], assets: new Map()}, new Map());
      complete = true;
    } else {
      setPool('edit');
      await saveRecovery(key);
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
    reviewing = true;
    document.body.classList.add('reviewing');
    $('#cloudTab').hidden = true;
    $('#cloudTab').setAttribute('aria-pressed', 'true');
    $('#importTab').setAttribute('aria-pressed', 'false');
    $('#title').readOnly = false;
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
  leave() {
    reviewing = false;
    candidate = null;
    document.body.classList.remove('reviewing');
    $('#cloudTab').hidden = false;
    $('#cloudTab').setAttribute('aria-pressed', 'false');
    $('#importTab').setAttribute('aria-pressed', 'true');
    $('#body').placeholder = '';
    $('#title').disabled = $('#body').disabled = false;
    $('#title').value = $('#body').value = '';
    $('#preview').replaceChildren();
    refresh();
    select(active);
    status(localStatus);
  },
  get active() {
    return reviewing;
  },
  get busy() {
    return busy;
  },
});
if (review) {
  $('#sources').hidden = false;
  $('#cloudPools').hidden = false;
  $('#localVersion').hidden = true;
  $('#cloudTab').onclick = () => review.enter({ pool: 'import' });
  $('#importTab').onclick = () => review.leave({ preflight: true });
  review.enter();
}
