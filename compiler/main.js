import { mediaIssues, bindMedia, addImage, clearMedia, locate, typed } from './media.js';
import { showMap } from './map.js';
import { restoreRelations, references } from './relations.js';
import { collect, compile } from './import.js';
import { createMarkdownRenderer } from '../assets/js/ui/markdown-renderer.js';
import { normalizeTitle } from '../assets/js/core/card-index.js';
import { safeDecode } from '../assets/js/markdown-editor.js?v=1.3.7';
import { progress, types, batch } from './progress.js';
import { suggest } from './suggestions.js';
import { exportZip, unpack } from '../assets/js/exchange/archive.js';
let inputs = new Map();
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
  $('footer').textContent = text;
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
  return workspace.cards.filter(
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
    const b = button(c.title, () => select(c));
    b.title = c.id;
    b.classList.toggle('active', active === c);
    nav.append(b);
  }
}
function refresh() {
  const group = $('#group'),
    old = group.value;
  group.replaceChildren(new Option('所有群組', ''));
  for (const g of new Set(workspace.cards.flatMap((c) => c.groups))) group.add(new Option(g, g));
  group.value = old;
  list();
}
function render() {
  $('#preview').innerHTML = renderer.renderMarkdown(active.body);
  const selected = active;
  bindMedia($('#preview'), workspace, selected, (next) => {
    if (active !== selected) throw Error('選取的卡片已變更');
    changeBody(next);
  });
  const links = $('#links');
  links.replaceChildren();
  for (const src of workspace.cards)
    if (src !== active && src.links.includes(active.id))
      links.append(button('← ' + src.title, () => select(src)));
  for (const id of new Set([...active.links, ...references(workspace.cards, active).matches])) {
    const target = workspace.cards.find((n) => n.id === id);
    if (target) links.append(button('→ ' + target.title, () => select(target)));
  }
  for (const el of $('#preview').querySelectorAll('.internal-card-link'))
    el.onclick = () => {
      const targets = workspace.cards.filter((c) => [c.title, c.id].includes(el.dataset.target));
      if (targets.length === 1) select(targets[0]);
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
  if (!c) return;
  $('#title').value = c.title;
  $('#body').value = c.body;
  attributes(c);
  render();
}
$('#search').oninput = list;
$('#group').onchange = list;
$('#mode').onclick = () => {
  const body = $('#body');
  body.hidden = !body.hidden;
  $('#preview').hidden = !body.hidden;
  $('#mode').textContent = body.hidden ? '編輯 Markdown' : '預覽';
  render();
};
$('#title').oninput = (e) => {
  active.title = e.target.value;
  list();
};
async function load(e) {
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
    const result = next.has('manifest.json') ? await unpack(next) : restoreRelations(await compile(next));
    if (!result.cards.length) {
      inputs = next;
      status('已讀取檔案，請加入卡片資料');
      return;
    }
    if (active && !confirm('從原始檔重新建立工作副本？目前整編修改將被取代。')) return;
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
    e.target.value = '';
    $('#files').disabled = $('#folder').disabled = false;
  }
}
$('#files').onchange = $('#folder').onchange = load;
$('#map').onclick = () => showMap(visible(), select);
const history = new WeakMap();
function stack(c) {
  if (!history.has(c)) history.set(c, { undo: [], redo: [] });
  return history.get(c);
}
function changeBody(next, travel = false) {
  const s = stack(active);
  if (!travel) {
    s.undo.push(active.body);
    if (s.undo.length > 50) s.undo.shift();
    s.redo = [];
  }
  active.body = next;
  $('#body').value = next;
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
      const s = stack(active);
      if (!s[key].length) return;
      s[opposite].push(active.body);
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
    const c = active,
      body = c.body,
      input = $('#body'),
      at = input.hidden ? body.length : input.selectionStart;
    try {
      const pieces = await Promise.all(files.map((f) => addImage(workspace, f)));
      if (active !== c || body !== c.body) throw Error('正文已變更，請重新插入');
      changeBody(body.slice(0, at) + pieces.join('\n') + body.slice(at));
    } catch (e) {
      status(e.message);
    }
  });
$('#editor').ondragover = (e) => e.preventDefault();
function issues(c) {
  return [...c.issues, ...mediaIssues(workspace, c)];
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
  const warning = document.createElement('p');
  warning.className = 'issue';
  warning.textContent = issues(c).join(' · ');
  props.replaceChildren(c.id, document.createElement('br'), c.createdAt, type, groups, warning);
}
$('#issues').onchange = list;
$('#batch').onclick = () => {
  const cards = visible();
  if (!cards.length) return;
  const group = prompt('新增群組（留空保留原群組）');
  if (group === null) return;
  const type = prompt(types.join('、') + '（留空保留原類型）');
  if (type === null) return;
  if (confirm('套用到 ' + cards.length + ' 張卡片？')) {
    try {
      batch(cards, group.trim(), type.trim());
      refresh();
      select(active);
    } catch (e) {
      status(e.message);
    }
  }
};
$('#save').onclick = async () => {
  if (!workspace.cards.length) return;
  try {
    if ((await progress()) && !confirm('覆蓋上次保存在此瀏覽器的工作副本？')) return;
    await progress({ workspace, inputs, id: active?.id });
    status('已保存至本機 ' + new Date().toLocaleTimeString());
  } catch (e) {
    status('保存失敗 ' + e.message);
  }
};
function replaceWork(next, source, id) {
  clearMedia();
  inputs = source;
  workspace = next;
  $('#search').value = '';
  $('#issues').value = '';
  $('#group').value = '';
  refresh();
  select(workspace.cards.find((c) => c.id === id) || workspace.cards[0]);
  status('目前工作區 ' + workspace.cards.length + ' 張');
}
$('#resume').onclick = async () => {
  try {
    const saved = await progress();
    if (!saved) return status('本機尚無進度');
    if (!active || confirm('以本機進度取代目前工作副本？'))
      replaceWork(saved.workspace, saved.inputs, saved.id);
  } catch (e) {
    status(e.message);
  }
};
$('#reset').onclick = () => {
  if (confirm('清空目前工作副本？未保存的修改將會遺失。'))
    replaceWork({ cards: [], assets: new Map() }, new Map());
};
$('#tools').append(
  button('分析建議', async () => {
    const c = active,
      version = JSON.stringify([c.title, c.body, c.groups, c.links, c.type]);
    try {
      status('正在本機分析…');
      const result = await suggest(workspace.cards, c, window.LanguageModel);
      const current = () =>
        active === c && version === JSON.stringify([c.title, c.body, c.groups, c.links, c.type]);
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
  }),
);
$('#export').onclick = async () => {
  if (!active) return;
  if (workspace.conflicts.length || workspace.unresolved.length) {
    if (!confirm('仍有重複版本或未配對連線。只匯出目前工作卡片，請保留原始檔。繼續？')) return;
  }
  const problems = workspace.cards.filter((c) => issues(c).length);
  if (problems.length && !confirm(problems.length + ' 張卡片仍有異常。請保留來源並核對，繼續匯出？')) return;
  const w = structuredClone(workspace);
  try {
    await exportZip(w.cards, (path, c) => {
      const { key, issue } = locate(w.assets, c.path, path);
      if (issue) throw Error(issue + ' ' + path);
      return typed(w.assets.get(key), key);
    });
    status('已產生標準 ZIP');
  } catch (error) {
    status(error.message);
  }
};
