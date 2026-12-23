import { previewMap } from './ai-map.js';
import { editDraft, promote, targetFor, types, values } from '../data/ai-inbox.js';
import { compareWrite } from '../card-recovery.js?v=1.3.7';
import { normalizeLinkKey } from '../core/card-index.js';

const markup = `
<header><strong>AI 備選卡片</strong><button data-id="new">＋ 貼入草稿</button><button data-id="refresh">重新整理</button><button data-id="close" aria-label="關閉備選庫">✕</button></header>
<div class="ai-grid">
<aside>
<input data-id="query" placeholder="搜尋標題或正文" aria-label="搜尋備選">
<select data-id="status" aria-label="狀態"><option value="pending">待審閱</option><option value="accepted">已收錄</option><option value="archived">已封存</option></select>
<select data-id="source" aria-label="來源"></select>
<select data-id="kind" aria-label="篩選類型"></select>
<nav data-id="list"></nav>
</aside>
<section>
<div data-id="empty">尚無待審閱的卡片。可從聊天室複製 Markdown，點「貼入草稿」。</div>
<fieldset data-id="editor" hidden>
<small data-id="byline"></small>
<input data-id="title" placeholder="卡片標題" aria-label="卡片標題" maxlength="200">
<div class="ai-row"><select data-id="type" aria-label="卡片類型"></select><input data-id="domain" maxlength="80" placeholder="領域" aria-label="領域"><input data-id="model" maxlength="100" placeholder="來源模型" aria-label="來源模型"></div>
<div class="ai-row"><input data-id="groups" placeholder="群組，以逗號分隔，階層用 /" aria-label="群組"><button data-id="map">關聯預覽</button><button data-id="preview">預覽</button></div>
<div data-id="mapView" hidden><svg viewBox="0 0 620 270" role="img" aria-label="備選卡與大地圖的建議連線"></svg><small>依目前座標估算。金色為備選位置或合併目標，藍色為建議連結。</small></div>
<textarea data-id="body" maxlength="40000" placeholder="貼入 Markdown 正文，第一行的 # 標題會自動帶入標題欄。" aria-label="備選正文"></textarea>
<article class="markdown-body" data-id="rendered" hidden></article>
<input data-id="links" placeholder="建議連結，填入正式卡片 ID，以逗號分隔" aria-label="建議連結">
<div data-id="relations"></div>
<details data-id="related" hidden><summary></summary><article></article></details>
<small data-id="duplicates"></small>
<div class="ai-row" data-id="controls">
<button data-id="archive">封存</button><button data-id="save">儲存備選</button>
<input data-id="merge" list="ai-targets" aria-label="合併目標" placeholder="合併至既有卡片（選填）">
<datalist id="ai-targets"></datalist>
<button data-id="accept" class="primary">收錄至大地圖</button>
</div>
<button data-id="open" hidden>在大地圖開啟</button>
</fieldset>
</section></div>
<footer role="status" data-id="message"></footer>`;
const split = (s) =>
  s
    .split(/[,，\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
export function bindInbox({
  layoutRadius,
  cardGroupPaths,
  layoutDomain,
  session,
  state,
  pendingCardSaves,
  getFirebaseDatabase,
  loadFirebaseCards,
  path,
  renderMarkdown,
  focusNode,
  selectNode,
}) {
  const button = document.getElementById('aiInbox');
  const panel = document.createElement('dialog');
  panel.id = 'aiReview';
  panel.setAttribute('aria-label', 'AI 備選卡片庫');
  panel.innerHTML = markup;
  document.body.append(panel);
  const ui = Object.fromEntries([...panel.querySelectorAll('[data-id]')].map((x) => [x.dataset.id, x]));
  ui.kind.add(new Option('全部類型', ''));
  for (const name of types) {
    ui.kind.add(new Option(name, name));
    ui.type.add(new Option(name, name));
  }
  let rows = {},
    selected = null,
    current = null,
    dirty = false,
    busy = false;
  const tell = (s) => (ui.message.textContent = s);
  const discard = () => !busy && (!dirty || confirm('放棄尚未儲存的備選修改？'));
  const active = () =>
    session.authController?.user &&
    session.firebaseLibraryLoaded &&
    session.layoutStorageKey === session.firebaseLayoutKey;
  const waiting = (r) => ['pending', 'promoting'].includes(r.status);
  const error = (e) =>
    tell(
      /permission/i.test(e.message) ? '無法存取備選庫，請確認 Firebase 的 aiCandidates 規則。' : e.message,
    );
  const viewCard = (id) => {
    panel.close();
    focusNode(id);
    selectNode(id);
  };
  function relations() {
    ui.relations.replaceChildren();
    ui.related.hidden = true;
    for (const id of new Set(split(ui.links.value).slice(0, 32))) {
      const node = state.nodeMap.get(id);
      const chip = document.createElement('button');
      chip.textContent = '↗ ' + (node?.title || '找不到 ' + id);
      chip.disabled = !node;
      chip.title = id;
      chip.onclick = () => {
        ui.related.hidden = false;
        ui.related.open = true;
        ui.related.querySelector('summary').textContent = node.title;
        ui.related.querySelector('article').textContent = node.content;
      };
      ui.relations.append(chip);
    }
  }
  function duplicates() {
    const name = normalizeLinkKey(ui.title.value);
    const found = state.nodes.filter((n) => normalizeLinkKey(n.title) === name);
    ui.duplicates.textContent =
      name && found.length ? '同名正式卡片 · ' + found.map((n) => n.id).join('、') + '（可選擇合併）' : '';
  }
  function list() {
    ui.list.replaceChildren();
    const q = ui.query.value.trim().toLowerCase();
    const items = Object.entries(rows)
      .filter(
        ([, r]) =>
          (ui.status.value === 'pending' ? waiting(r) : r.status === ui.status.value) &&
          (!ui.source.value || ui.source.value === r.provider) &&
          (!ui.kind.value || ui.kind.value === r.type) &&
          (r.title + ' ' + r.content).toLowerCase().includes(q),
      )
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    for (const [id, r] of items) {
      const item = document.createElement('button');
      item.textContent = r.title;
      item.setAttribute('aria-pressed', String(id === selected));
      const info = document.createElement('small');
      info.textContent = [r.provider, r.type, new Date(r.updatedAt).toLocaleDateString('zh-TW')].join(' · ');
      item.append(info);
      item.onclick = () => {
        if (discard()) show(id);
      };
      ui.list.append(item);
    }
    if (!items.length) ui.list.textContent = '沒有符合的備選卡片';
    return items;
  }
  function show(id) {
    selected = id;
    current = id && Object.hasOwn(rows, id) ? rows[id] : null;
    dirty = false;
    tell('');
    list();
    panel.querySelector('section').scrollTop = 0;
    ui.empty.hidden = id !== null;
    ui.editor.hidden = id === null;
    if (id === null) return;
    const r = current || {},
      locked = r.status === 'promoting',
      done = r.status === 'accepted',
      archived = r.status === 'archived';
    ui.byline.textContent = current
      ? [
          r.provider,
          r.model,
          new Date(r.createdAt).toLocaleString('zh-TW'),
          '第 ' + r.revision + ' 版',
          r.reviewed ? '已人工編修' : '',
          r.conversationUrl,
        ]
          .filter(Boolean)
          .join(' · ')
      : '新增手動備選';
    for (const [key, v] of Object.entries({
      title: r.title,
      body: r.content,
      domain: r.domain,
      model: r.model,
      type: r.type || types[0],
      links: values(r.suggestedLinks).join(', '),
      groups: values(r.suggestedGroups).join(', '),
      merge: '',
    })) {
      ui[key].value = v || '';
      ui[key].disabled = done || locked || archived;
    }
    ui.mapView.hidden = true;
    ui.map.textContent = '關聯預覽';
    ui.rendered.hidden = true;
    ui.body.hidden = false;
    ui.preview.textContent = '預覽';
    ui.controls.hidden = done;
    ui.open.hidden = !done;
    ui.open.onclick = () =>
      state.nodeMap.has(r.promotion?.id)
        ? viewCard(r.promotion.id)
        : tell('找不到這張正式卡，請確認是否已移至垃圾桶。');
    ui.archive.hidden = !current || locked;
    ui.archive.textContent = archived ? '移回待審閱' : '封存';
    ui.save.hidden = locked || archived;
    ui.merge.hidden = locked || archived || !current;
    ui.accept.hidden = !current || archived;
    ui.accept.textContent = locked ? '繼續收錄' : '收錄至大地圖';
    relations();
    duplicates();
  }
  function refreshList() {
    const prev = ui.source.value;
    ui.source.replaceChildren(new Option('所有來源', ''));
    for (const v of new Set(Object.values(rows).map((x) => x.provider))) ui.source.add(new Option(v, v));
    ui.source.value = prev;
    if (ui.source.selectedIndex < 0) ui.source.value = '';
    button.querySelector('span').textContent = Object.values(rows).filter(waiting).length;
    list();
  }
  function receive(snap) {
    rows = Object.fromEntries(Object.entries(snap.val() || {}).filter(([, v]) => v));
    refreshList();
    if (panel.open && !busy && !dirty && selected !== '')
      show(selected && Object.hasOwn(rows, selected) ? selected : (list()[0]?.[0] ?? null));
  }
  function filter() {
    if (!dirty && !busy) show(list()[0]?.[0] ?? null);
    else list();
  }
  async function refresh() {
    if (!discard()) return;
    dirty = false;
    selected = null;
    show(null);
    ui.new.disabled = true;
    try {
      receive(await getFirebaseDatabase().ref('aiCandidates').once('value'));
    } catch (e) {
      error(e);
    } finally {
      ui.new.disabled = false;
    }
  }
  button.onclick = () => {
    if (!active()) return alert('請先載入 Firebase 卡片庫。');
    panel.querySelector('datalist').replaceChildren(...state.nodes.map((n) => new Option(n.title, n.id)));
    panel.showModal();
    refresh();
  };
  ui.refresh.onclick = refresh;
  ui.close.onclick = () => {
    if (discard()) panel.close();
  };
  panel.oncancel = (e) => {
    if (!discard()) e.preventDefault();
  };
  panel.onclose = () => {
    dirty = false;
    selected = null;
    current = null;
  };
  panel.addEventListener('keydown', (e) => e.stopPropagation());
  ui.new.onclick = () => {
    if (discard()) {
      show('');
      ui.body.focus();
    }
  };
  ui.query.oninput = filter;
  ui.status.onchange = ui.kind.onchange = ui.source.onchange = filter;
  ui.editor.oninput = () => {
    dirty = true;
    if (!ui.mapView.hidden) ui.map.click();
  };
  ui.links.oninput = relations;
  ui.title.oninput = duplicates;
  ui.merge.oninput = () => (ui.accept.textContent = ui.merge.value.trim() ? '合併至正式卡' : '收錄至大地圖');
  ui.body.onpaste = (e) => {
    const md = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    const m = md.match(/^#\s+([^\n]+)\n+([\s\S]*)$/);
    if (!m || ui.title.value || ui.body.value) return;
    e.preventDefault();
    ui.title.value = m[1];
    ui.body.value = m[2];
    dirty = true;
    duplicates();
  };
  ui.map.onclick = () => {
    ui.mapView.hidden = !ui.mapView.hidden;
    ui.map.textContent = ui.mapView.hidden ? '關聯預覽' : '返回正文';
    if (!ui.mapView.hidden) {
      previewMap(
        ui.mapView.querySelector('svg'),
        state,
        {
          id: selected,
          title: ui.title.value,
          links: split(ui.links.value),
          groups: split(ui.groups.value),
          content: ui.body.value,
          merge: ui.merge.value.trim(),
          domain: ui.domain.value,
          type: Object.keys(state.typeConfig).find((k) => state.typeConfig[k].label === ui.type.value),
        },
        { layoutRadius, cardGroupPaths, layoutDomain },
      );
    }
    ui.body.hidden = !ui.mapView.hidden;
    ui.rendered.hidden = true;
    ui.preview.textContent = '預覽';
  };
  ui.preview.onclick = () => {
    if (!ui.mapView.hidden) ui.map.click();
    ui.body.hidden = !ui.body.hidden;
    ui.rendered.hidden = !ui.body.hidden;
    ui.preview.textContent = ui.body.hidden ? '編輯' : '預覽';
    if (ui.body.hidden) {
      ui.rendered.innerHTML = renderMarkdown(ui.body.value);
      for (const a of ui.rendered.querySelectorAll('a')) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
    }
  };
  window.addEventListener('beforeunload', (e) => {
    if (panel.open && (busy || dirty)) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  async function submit(action) {
    if (busy) return;
    if (
      !active() ||
      session.syncBusy ||
      session.syncSuspended ||
      session.recoveryBusy ||
      pendingCardSaves.size
    )
      return tell('請先完成正式卡片儲存並確認雲端已載入。');
    const db = getFirebaseDatabase(),
      user = session.authController.user;
    const ref = selected ? db.ref('aiCandidates/' + selected) : db.ref('aiCandidates').push();
    busy = true;
    panel.inert = true;
    tell('儲存中…');
    try {
      const locked = current?.status === 'promoting';
      const draft = locked
        ? current
        : editDraft(
            {
              title: ui.title.value.trim(),
              content: ui.body.value,
              type: ui.type.value,
              domain: ui.domain.value.trim(),
              model: ui.model.value,
              conversationUrl: current?.conversationUrl,
              suggestedGroups: split(ui.groups.value),
              suggestedLinks: split(ui.links.value),
            },
            current,
            user,
          );
      if (action === 'accept') {
        const p = current.promotion;
        const target =
          locked && (!p.merge || !state.nodeMap.has(p.id))
            ? { key: p.key, id: p.id, before: null }
            : targetFor(state.nodeMap, locked ? p.id : ui.merge.value.trim());
        if (!locked) {
          const missing = values(draft.suggestedLinks).filter((id) => !state.nodeMap.has(id));
          if (missing.length) throw Error('請修正不存在的連結 ' + missing.join('、'));
          const prompt = target.before
            ? '將正文附加到「' + state.nodeMap.get(target.id).title + '」，保留原卡標題與類型？'
            : '將「' + draft.title + '」收錄為正式卡片？';
          if (!confirm((ui.duplicates.textContent && !target.before ? '已有同名卡片。' : '') + prompt)) {
            tell('');
            return;
          }
        }
        const snapshot = await db.ref(path + '/cards').once('value');
        if (snapshot.val() != null) throw Error('舊版巢狀卡片庫不支援直接收錄。');
        const id = await promote({ db, path, candidateId: selected, expected: current, draft, target });
        dirty = false;
        await loadFirebaseCards({ skipList: true });
        await readRows();
        if (!session.firebaseLibraryLoaded || !state.nodeMap.has(id)) {
          show(null);
          tell('已收錄，請重新載入正式卡片庫。');
          return;
        }
        viewCard(id);
        return;
      }
      if (action === 'archive' && current.status !== 'archived') draft.status = 'archived';
      await compareWrite(ref, current, draft);
      dirty = false;
      await readRows();
      if (action === 'save') {
        ui.query.value = ui.source.value = ui.kind.value = '';
        ui.status.value = 'pending';
        show(ref.key);
        tell('已儲存備選，尚未加入大地圖。');
      } else show(list()[0]?.[0] ?? null);
    } catch (e) {
      error(e);
      if (action === 'accept') tell(ui.message.textContent + ' 可重新整理備選庫查看收錄狀態。');
    } finally {
      busy = false;
      panel.inert = false;
    }
  }
  async function readRows() {
    receive(await getFirebaseDatabase().ref('aiCandidates').once('value'));
  }
  for (const a of ['save', 'archive', 'accept']) ui[a].onclick = () => submit(a);
  return function start() {
    try {
      const ref = getFirebaseDatabase().ref('aiCandidates');
      ref.on?.('value', receive, () => (button.querySelector('span').textContent = '—'));
    } catch {
      button.querySelector('span').textContent = '—';
    }
  };
}
