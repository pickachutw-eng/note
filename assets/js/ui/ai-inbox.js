import { previewMap } from './ai-map.js';
import { editDraft, promote, targetFor, types, values } from '../data/ai-inbox.js';
import { compareWrite } from '../card-recovery.js?v=1.3.7';
import { importMeta } from '../data/candidate-source.js';
import { normalizeLinkKey } from '../core/card-index.js';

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
  resolveAttachment,
  focusNode,
  selectNode,
}) {
  const button = document.getElementById('aiInbox');
  const panel = document.getElementById('aiReview');
  const frame = document.getElementById('studioFrame');
  const waiting = (r) => ['pending', 'promoting'].includes(r.status);
  let review;
  frame.importScope = () => session.authController?.user?.uid;
  function receive(snap) {
    const rows = Object.fromEntries(Object.entries(snap.val() || {}).filter(([, v]) => v));
    const count = Object.values(rows).filter(waiting).length;
    button.querySelector('span').textContent = count;
    review?.receive(rows, count);
  }
  button.onclick = () => {
    panel.showModal();
    if (!frame.hasAttribute('src')) frame.src = 'compiler.html?v=2.1.0';
    else review?.enter();
  };
  const canClose = () => !frame.inert && (!review || review.leave());
  frame.closeStudio = () => {
    if (canClose()) panel.close();
  };
  panel.oncancel = (event) => {
    if (!canClose()) event.preventDefault();
  };
  window.addEventListener('beforeunload', (e) => {
    if (panel.open && review?.unsaved()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  frame.connectInbox = (editor) => {
    const doc = frame.contentDocument;
    const ui = Object.fromEntries([...doc.querySelectorAll('[data-id]')].map((x) => [x.dataset.id, x]));
    ui.editor = doc.getElementById('editor');
    const cloudCount = doc.querySelector('#cloudTab span');
    cloudCount.textContent = button.querySelector('span').textContent;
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
    const batch = new Set();
    let batchMode = false;
    const tell = (s) => (ui.message.textContent = s);
    const discard = () => !busy && (!dirty || confirm('放棄尚未儲存的備選修改？'));
    const active = () =>
      session.authController?.user &&
      session.firebaseLibraryLoaded &&
      session.layoutStorageKey === session.firebaseLayoutKey;
    const error = (e) =>
      tell(
        /permission/i.test(e.message) ? '無法存取備選庫，請確認 Firebase 的 aiCandidates 規則。' : e.message,
      );
    const viewCard = (id) => {
      dirty = false;
      editor.leave();
      panel.close();
      focusNode(id);
      selectNode(id);
    };
    function relations() {
      ui.relations.replaceChildren();
      ui.related.hidden = true;
      for (const id of new Set(split(ui.links.value).slice(0, 32))) {
        const node = state.nodeMap.get(id);
        const pending = Object.entries(rows).find(([,r]) => {
          try { return waiting(r) && importMeta(r)?.id === id; } catch { return false; }
        });
        const chip = doc.createElement('button');
        chip.textContent = '↗ ' + (node?.title || (pending ? pending[1].title + '（備選）' : '找不到 ' + id));
        chip.disabled = !node && !pending;
        chip.title = id;
        chip.onclick = () => {
          ui.related.hidden = false;
          ui.related.open = true;
          ui.related.querySelector('summary').textContent = node?.title || pending[1].title;
          ui.related.querySelector('div').textContent = node?.content ?? pending[1].content;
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
            (r.title + ' ' + r.content + ' ' + (r.importMeta || '')).toLowerCase().includes(q),
        )
        .sort((a, b) => b[1].updatedAt - a[1].updatedAt);
      for (const [id, r] of items) {
        const item = doc.createElement('button');
        item.textContent = r.title;
        item.setAttribute('aria-pressed', String(id === selected));
        const info = doc.createElement('small');
        info.textContent = [r.provider, r.type, new Date(r.updatedAt).toLocaleDateString('zh-TW')].join(
          ' · ',
        );
        item.append(info);
        item.onclick = () => {
          if (discard()) show(id);
        };
        if (batchMode && waiting(r)) {
          const row = doc.createElement('div');
          row.className = 'candidate-batch-row';
          const check = doc.createElement('input');
          check.type = 'checkbox';
          check.checked = batch.has(id);
          check.setAttribute('aria-label', '勾選 ' + r.title);
          check.onchange = () => {
            if (check.checked) batch.add(id); else batch.delete(id);
            batchControls();
          };
          row.append(check, item);
          ui.list.append(row);
        } else ui.list.append(item);
      }
      if (!items.length) ui.list.textContent = '沒有符合的備選卡片';
      batchControls();
      return items;
    }
    function batchControls() {
      ui.batchToggle.textContent = batchMode ? '取消批次' : '批次';
      ui.batchAll.hidden = ui.batchAccept.hidden = !batchMode;
      ui.batchAccept.textContent = '收錄所選 ' + batch.size;
      ui.batchAccept.disabled = !batch.size || busy;
    }
    ui.batchToggle.onclick = () => {
      if (busy) return;
      batchMode = !batchMode;
      batch.clear();
      list();
    };
    ui.batchAll.onclick = () => {
      for (const [id, row] of list()) if (waiting(row)) batch.add(id);
      list();
    };
    function show(id) {
      selected = id;
      current = id && Object.hasOwn(rows, id) ? rows[id] : null;
      dirty = false;
      tell('');
      list();
      editor.reset(current?.content || '');
      ui.properties.hidden = id === null;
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
      let source;
      try { source = importMeta(r); } catch { tell('匯入屬性異常，請勿收錄。'); }
      ui.importInfo.hidden = !source;
      ui.importInfo.textContent = source ? '原始 ID：' + source.id + (source.createdAt ? ' · ' + source.createdAt : '') : '';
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

      list();
    }
    function update(next, count) {
      rows = next;
      for (const id of batch) if (!rows[id] || !waiting(rows[id])) batch.delete(id);
      cloudCount.textContent = count;
      if (!panel.open || !editor.active || !active()) return;
      refreshList();
      if (!busy && !dirty && selected !== '')
        show(selected && Object.hasOwn(rows, selected) ? selected : (list()[0]?.[0] ?? null));
    }
    function filter() {
      if (!dirty && !busy) show(list()[0]?.[0] ?? null);
      else list();
    }
    let request = 0;
    async function refresh() {
      if (!discard()) return;
      const ticket = ++request;
      rows = {};
      show(null);
      ui.new.disabled = true;
      if (!active()) return tell('備選庫需要 Firebase 卡片庫。未登入時可在匯入檔案頁離線預檢。');
      tell('讀取備選卡片中…');
      try {
        const snap = await getFirebaseDatabase().ref('aiCandidates').once('value');
        if (ticket === request) receive(snap);
      } catch (e) {
        if (ticket === request) error(e);
      } finally {
        if (ticket === request) ui.new.disabled = false;
      }
    }
    function enter({ afterImport = false } = {}) {
      if (!panel.open || editor.active || frame.inert || !editor.enter()) return;
      if (afterImport) {
        ui.status.value = 'pending';
        ui.query.value = ui.kind.value = ui.source.value = '';
      }
      doc.getElementById('ai-targets').replaceChildren(...state.nodes.map((n) => new Option(n.title, n.id)));
      refresh();
    }
    function leave() {
      if (editor.busy || frame.inert) return false;
      if (!editor.active) return true;
      if (!discard()) return false;
      ++request;
      dirty = false;
      batch.clear();
      batchMode = false;
      selected = current = null;
      editor.leave();
      return true;
    }
    ui.refresh.onclick = refresh;
    ui.new.onclick = () => {
      if (discard()) {
        show('');
        ui.body.focus();
      }
    };
    ui.query.oninput = filter;
    ui.status.onchange = ui.kind.onchange = ui.source.onchange = filter;
    const changed = () => {
      if (!editor.active) return;
      dirty = true;
      tell('尚未儲存備選修改');
      if (!ui.mapView.hidden) ui.map.click();
    };
    ui.editor.addEventListener('input', changed);
    ui.properties.addEventListener('input', changed);
    ui.links.oninput = relations;
    ui.title.addEventListener('input', () => {
      if (editor.active) duplicates();
    });
    ui.merge.oninput = () =>
      (ui.accept.textContent = ui.merge.value.trim() ? '合併至正式卡' : '收錄至大地圖');
    ui.body.onpaste = (e) => {
      if (!editor.active) return;
      const md = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
      const m = md.match(/^#\s+([^\n]+)\n+([\s\S]*)$/);
      if (!m || ui.title.value || ui.body.value) return;
      e.preventDefault();
      ui.title.value = m[1];
      ui.body.value = m[2];
      editor.reset(m[2]);
      changed();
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
    const preview = () => {
      if (!ui.mapView.hidden) ui.map.click();
      ui.body.hidden = !ui.body.hidden;
      ui.rendered.hidden = !ui.body.hidden;
      ui.preview.textContent = ui.body.hidden ? '編輯' : '預覽';
      if (ui.body.hidden) {
        ui.rendered.innerHTML = renderMarkdown(ui.body.value);
        editor.bindImages?.(ui.rendered, resolveAttachment);
        for (const a of ui.rendered.querySelectorAll('a')) {
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
        }
      }
    };
    async function submit(action) {
      if (!editor.active || !panel.open || busy || frame.inert) return;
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
      frame.inert = true;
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
              : targetFor(state.nodeMap, locked ? p.id : ui.merge.value.trim(), new Date(), draft);
          if (!locked) {
            const missing = values(draft.suggestedLinks).filter((id) => !state.nodeMap.has(id));
            if (missing.length && !importMeta(draft)) throw Error('請修正不存在的連結 ' + missing.join('、'));
            const prompt = target.before
              ? '將正文附加到「' + state.nodeMap.get(target.id).title + '」，保留原卡標題與類型？'
              : '將「' + draft.title + '」收錄為正式卡片？';
            if (!confirm((ui.duplicates.textContent && !target.before ? '已有同名卡片。' : '') + prompt +
              (missing.length ? ' 尚未收錄的來源連結會保留原始 ID。' : ''))) {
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
        frame.inert = false;
      }
    }

    ui.batchAccept.onclick = async () => {
      if (!editor.active || !panel.open || busy || frame.inert || !batch.size) return;
      if (dirty) return tell('請先儲存或放棄目前編修，再批次收錄。');
      if (!active() || session.syncBusy || session.syncSuspended || session.recoveryBusy || pendingCardSaves.size)
        return tell('請先完成正式卡片儲存並確認雲端已載入。');
      const chosen = [...batch].map(id => [id, rows[id]]).filter(([,r]) => r && waiting(r));
      if (!chosen.length || !confirm('確定收錄勾選的 ' + chosen.length + ' 張備選卡？同 ID 衝突及未解析的 AI 連結將略過，已匯入的原始連結會保留；不會自動合併。')) return;
      const db = getFirebaseDatabase(), user = session.authController.user;
      const nodes = new Map(state.nodeMap);
      const failed = [];
      let done = 0;
      busy = true;
      frame.inert = true;
      try {
        if ((await db.ref(path + '/cards').once('value')).val() != null) throw Error('舊版巢狀卡片庫不支援直接收錄。');
        for (const [id, expected] of chosen) {
          if (session.authController?.user?.uid !== user.uid) throw Error('帳戶已變更');
          tell('正在收錄 ' + (done + failed.length + 1) + ' / ' + chosen.length + '…');
          try {
            const locked = expected.status === 'promoting';
            const draft = locked ? expected : editDraft(expected, expected, user);
            const p = expected.promotion;
            if (locked && p.merge) throw Error('合併中的卡片請單張繼續');
            const target = locked ? {key:p.key, id:p.id, before:null} : targetFor(nodes, '', new Date(), draft);
            if (!importMeta(draft) && values(draft.suggestedLinks).some(k => !nodes.has(k)))
              throw Error('包含未解析連結');
            const official = await promote({db, path, candidateId:id, expected, draft, target});
            nodes.set(official, {id:official, firebaseKey:target.key});
            batch.delete(id);
            done++;
          } catch(e) { failed.push(expected.title + '：' + e.message); }
        }
        if (done) await loadFirebaseCards({skipList:true});
        await readRows();
        ui.status.value = 'pending';
        show(list()[0]?.[0] ?? null);
        tell('已收錄 ' + done + ' 張，未完成 ' + failed.length + ' 張。' + failed.slice(0, 3).join('；'));
      } catch(e) { error(e); }
      finally { busy = false; frame.inert = false; batchControls(); }
    };
    async function readRows() {
      receive(await getFirebaseDatabase().ref('aiCandidates').once('value'));
    }
    for (const a of ['save', 'archive', 'accept']) ui[a].onclick = () => submit(a);
    review = { enter, leave, receive: update, preview, changed, unsaved: () => busy || dirty || editor.busy };
    return review;
  };
  return function start() {
    try {
      const ref = getFirebaseDatabase().ref('aiCandidates');
      ref.on?.('value', receive, () => (button.querySelector('span').textContent = '—'));
    } catch {
      button.querySelector('span').textContent = '—';
    }
  };
}
