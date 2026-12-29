import { mountGroups } from './group-picker.js';
import { groupPaths } from '../data/group-directory.js';
import { ancestors } from '../graph/group-affinity.js';
import { previewMap } from './ai-map.js';
import { editDraft, candidateTime, promote, targetFor, types, values, pools, candidatePool, homePool, transitionCandidate, sharedTrashEntries, trashCandidate, restoreSharedTrash, purgeSharedTrash } from '../data/ai-inbox.js';
import { compareWrite } from '../card-recovery.js?v=2.2.1';
import { importMeta } from '../data/candidate-source.js';
import { editableBody, editorToMarkdown } from '../markdown-editor.js?v=1.3.7';
import { snapshot } from './attachments.js';
import { normalizeLinkKey } from '../core/card-index.js';
import { field as metaField, list as metaList } from '../exchange/schema.js';
import { organizationFields, latestOrganization } from '../data/organization-review.js';
import { relationsFor } from '../data/relationship-review.js';
import { candidateBody, advisoryRelations, bodyTargets } from '../data/candidate-relations.js';
import { mountBodyCardLinks } from './body-card-links.js';

export function bindInbox({
  layoutRadius,
  cardGroupPaths,
  session,
  state,
  pendingCardSaves,
  getFirebaseDatabase,
  loadFirebaseCards,
  path,
  trashPath,
  applyRecoveredCard,
  downloadRecoveryJSON,
  renderMarkdown,
  resolveAttachment,
  focusNode,
  selectNode,
}) {
  const button = document.getElementById('aiInbox');
  const panel = document.getElementById('aiReview');
  const frame = document.getElementById('studioFrame');
  const waiting = (r) => ['pending', 'promoting'].includes(r.status);
  let review, desiredPool = 'ai', quickNew = false;
  document.getElementById('mobileNew')?.addEventListener('click',()=>{quickNew=true;button.openPool('candidate');});
  let candidateGroups = [];
  frame.groupCatalog = () => {
    const catalog = state.groupCatalog || {paths:[]};
    return {...catalog, paths: [...new Set([...catalog.paths, ...(session.groupDirectory || []), ...candidateGroups])]};
  };
  frame.importScope = () => session.authController?.user?.uid;
  function receive(snap) {
    const rows = Object.fromEntries(Object.entries(snap.val() || {}).filter(([, v]) => v));
    candidateGroups = [...new Set(Object.values(rows).filter(r=>r.status === 'pending' || r.status === 'archived' || r.status === 'promoting')
      .flatMap(r=>groupPaths(r.suggestedGroups)).flatMap(ancestors))];
    const count = Object.values(rows).filter(waiting).length;
    button.querySelector('span').textContent = count;
    review?.receive(rows, count);
  }
  button.openPool = (pool = desiredPool) => {
    desiredPool = pool;
    if (!panel.open) panel.showModal();
    if (!frame.hasAttribute('src')) frame.src = 'library.html?v=2.4.0-mobile2';
    else review?.enter({ pool });
  };
  button.onclick = () => button.openPool();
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
    let draftGroups = [], draftRelations = [], draftIncoming = [], org = null, relationReadonly = false, alreadyMaterialized = false;
    let sourceMode = false, composing = false, lastRich = '', loadedCardTime = '';
    const ui = Object.fromEntries([...doc.querySelectorAll('[data-id]')].map((x) => [x.dataset.id, x]));
    ui.editor = doc.getElementById('editor');
    const tabs = [...doc.querySelectorAll('#cloudPools [data-pool]')];
    let pool = desiredPool, trashRows = {}, reviews = {}, reviewEnabled = false;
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
    const error = (e) => tell(/permission/i.test(e.message || e.code || '') ?
      '無法存取卡片庫，請確認 Firebase 的 aiCandidates／垃圾桶規則已更新。' : e.message);
    const liveOfficial = (r, candidateId) => {
      const node = state.nodeMap.get(r.promotion?.id);
      return node && node.firebaseKey === r.promotion?.key &&
        metaList(node.rawContent || '', 'noteCandidates').includes(candidateId) ? node : null;
    };
    function views() {
      if (pool === 'trash') return Object.fromEntries(sharedTrashEntries(trashRows).map(([id, record]) => {
        const v = record.payload;
        const title = v.title || String(v.rawContent || '').match(/^#\s+(.+)$/m)?.[1] || record.originalKey;
        return [id, { ...v, title, content: v.rawContent ? editableBody(v.rawContent, title) : v.content || '',
          cardTime: record.kind === 'candidate' ? undefined : metaField(v.rawContent || '', 'noteCreatedAt') || metaField(v.rawContent || '', 'createdAt') || v.noteCreatedAt || v.createdAt || '',
          type: v.type || '', provider: record.kind === 'candidate' ? v.provider : '正式卡片',
          updatedAt: Date.parse(record.deletedAt) || 0, record }];
      }));
      return Object.fromEntries(Object.entries(rows).filter(([id, r]) => candidatePool(r) === pool &&
        (pool !== 'accepted' || liveOfficial(r, id))).map(([id, r]) => {
        if (pool !== 'accepted') return [id, r];
        const n = liveOfficial(r, id);
        return [id, { ...r, title: n.title, content: editableBody(n.rawContent, n.title),
          cardTime: metaField(n.rawContent || '', 'noteCreatedAt') || metaField(n.rawContent || '', 'createdAt') || n.firebaseOriginal?.noteCreatedAt || n.firebaseOriginal?.createdAt || '',
          type: state.typeConfig[n.type]?.label || n.type || r.type,
          suggestedGroups: cardGroupPaths(n), suggestedLinks: n.links, suggestedRelations: undefined, relationReview: undefined,
          incomingLinks: n.incoming || [] }];
      }));
    }
    function updateTabs() {
      for (const tab of tabs) {
        const name = tab.dataset.pool;
        tab.setAttribute('aria-pressed', String(name === pool));
        const count = tab.querySelector('span');
        if (count) count.textContent = Object.values(rows).filter(r => candidatePool(r) === name).length;
      }
      ui.poolTitle.textContent = pools[pool];
      ui.new.hidden = pool !== 'candidate';
      ui.exportTrash.hidden = pool !== 'trash';
      doc.getElementById('importTab').hidden = doc.getElementById('folderTab').hidden = pool !== 'import';
      const report = doc.getElementById('importReport');
      report.hidden = pool !== 'import' || !report.querySelector('li');
    }
    function actionsFor(r) {
      if (!r) return [];
      if (pool === 'trash') return ['restore','purge'];
      if (pool === 'archived') return ['restore','delete'];
      if (pool === 'accepted') return [];
      if (r.status === 'promoting') return ['accept'];
      return pool === 'candidate' ? ['accept','archive','delete'] : ['stage','archive','delete'];
    }
    function switchPool(next) {
      if (!Object.hasOwn(pools, next) || !discard()) return false;
      doc.body.classList.remove('mobile-library-edit');
      pool = desiredPool = next;
      batch.clear(); batchMode = false;
      selected = current = null; dirty = false;
      ui.query.value = ui.source.value = ui.kind.value = '';
      updateTabs();
      return true;
    }
    for (const tab of tabs) tab.onclick = () => {
      enter({pool:tab.dataset.pool});
    };
    const viewCard = (id) => {
      dirty = false;
      panel.close();
      focusNode(id);
      selectNode(id);
    };
    function resolveRelation(id) {
      const node = state.nodeMap.get(id);
      const pending = Object.entries(rows).find(([,r]) => {
        try { return waiting(r) && importMeta(r)?.id === id; } catch { return false; }
      });
      return {node, pending:pending?.[1]};
    }
    function fieldsFor(id,row) {
      return organizationFields(row,reviews[id],{
        groupExists:path=>frame.groupCatalog().paths.flatMap(ancestors).includes(path),
        outgoingExists:id=>!!(resolveRelation(id).node || resolveRelation(id).pending),
        incomingExists:id=>!!state.nodeMap.get(id)?.firebaseKey,
        suggestionsOnly:true,
      });
    }

    function aiStatus() {
      ui.aiType.hidden = !org?.aiType || ui.type.value !== org.type;
      ui.aiGroups.hidden = !org?.aiGroups.some(p=>draftGroups.includes(p));
      ui.aiNotice.hidden = !org?.review;
      ui.aiNotice.textContent = org?.review ? 'AI · ' + org.review.provider + '（欄位可直接修改）' + (org.skipped ? ' · ' + org.skipped + ' 項已失效或超過上限' : '') : '';
    }
    function availableCards() {
      const result = new Map(state.nodes.filter(n=>n.firebaseKey).map(n=>[n.id,n]));
      for (const r of Object.values(rows)) {
        if (!waiting(r)) continue;
        try {
          const id=importMeta(r)?.id;
          if(id&&!result.has(id)) result.set(id,{id,title:r.title,content:r.content,type:r.type});
        } catch {}
      }
      return result;
    }
    function suggestions() {
      if (alreadyMaterialized || pool==='trash') return [];
      // Keep prior AI suggestions visible for consultation after saving the
      // draft, without using stale proposals to prefill or create relations.
      const previous=Object.values(reviews[selected]||{}).filter(p=>p?.baseRevision<=current?.revision)
        .sort((a,b)=>b.updatedAt-a.updatedAt)[0];
      return [...new Set([
        ...(!current?.provider || ["手動貼入","檔案匯入","正式卡片"].includes(current.provider) ? [] : draftRelations.map(r=>r.id)),
        ...Object.values(current?.suggestedRelations||{}).map(p=>p?.id),
        ...Object.values(org?.review?.outgoing||previous?.outgoing||{}).map(p=>p?.id),
        ...Object.values(org?.review?.incoming||previous?.incoming||{}).map(p=>p?.id),
      ].filter(Boolean))];
    }
    function renderIncoming() {
      ui.incoming.replaceChildren();
      // Preserve explicitly stored legacy reverse links; no new hidden
      // reverse connections are created from the advisory sidebar.
      for (const id of draftIncoming) {
        const node=state.nodeMap.get(id);
        const item=doc.createElement('div');item.className='relation-top relation-compact';item.dataset.incomingId=id;
        const chip=doc.createElement('button');chip.className='relation-card';chip.textContent=node?.title||id;
        chip.disabled=!node;chip.onclick=()=>openRelated(id);item.append(chip);
        if(!relationReadonly){
          const remove=doc.createElement('button');remove.className='relation-remove';remove.textContent='×';
          remove.setAttribute('aria-label','移除既有被引用 '+chip.textContent);
          remove.onclick=()=>{draftIncoming=draftIncoming.filter(x=>x!==id);renderIncoming();changed();};
          item.append(remove);
        }
        ui.incoming.append(item);
      }
      ui.incomingSection.hidden=!draftIncoming.length;
    }
    function currentRelations() {
      // Retain the old advisory metadata/reasons, never use it as a second
      // writable source of outgoing edges once they have moved into the body.
      return advisoryRelations(draftRelations);
    }
    function relations() {
      ui.relations.replaceChildren();ui.related.hidden=true;
      renderIncoming();
      const ids=suggestions();
      ui.relationHeading.hidden=!ids.length;
      for (const id of ids) {
        const {node,pending}=resolveRelation(id);
        const saved=draftRelations.find(r=>r.id===id);
        const item=doc.createElement('div');item.className='relation-item relation-compact';item.dataset.relationId=id;
        const chip=doc.createElement('button');chip.className='relation-card';
        chip.textContent=node?.title||pending?.title||saved?.title||id;
        chip.disabled=!node&&!pending;chip.onclick=()=>openRelated(id);
        item.append(chip);ui.relations.append(item);
      }
    }
    function openRelated(key) {
      const cards=availableCards(), exact=cards.get(key);
      const same=[...cards.values()].filter(n=>normalizeLinkKey(n.title)===normalizeLinkKey(key));
      const {node,pending}=resolveRelation(exact?.id||(same.length===1?same[0].id:key));
      if(!node&&!pending)return;
      ui.related.hidden=false;ui.related.open=true;
      ui.related.querySelector('summary').textContent=node?.title||pending?.title;
      const body=ui.related.querySelector('div');body.className='related-body';
      body.innerHTML=renderMarkdown(node?(node.rawContent?editableBody(node.rawContent,node.title):node.content||''):pending?.content||'');
      bindPreviewLinks(body);
      ui.related.scrollIntoView({block:'nearest'});
    }
    function duplicates() {
      const name = normalizeLinkKey(ui.title.value);
      const found = state.nodes.filter((n) => normalizeLinkKey(n.title) === name);
      ui.duplicates.textContent =
        name && found.length ? '同名正式卡片 · ' + found.map((n) => n.id).join('、') + '（可選擇合併）' : '';
    }
    const batchActive = () => pool === 'candidate' || batchMode;
    function filteredItems(view = views()) {
      const q = ui.query.value.trim().toLowerCase();
      return Object.entries(view)
        .filter(
          ([, r]) =>
            (!ui.source.value || ui.source.value === r.provider) &&
            (!ui.kind.value || ui.kind.value === r.type) &&
            (r.title + ' ' + r.content + ' ' + (r.importMeta || '')).toLowerCase().includes(q),
        )
        .sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    }
    function list() {
      ui.list.replaceChildren();
      const items = filteredItems();
      for (const [id, r] of items) {
        const item = doc.createElement('button');
        item.textContent = r.title;
        item.setAttribute('aria-pressed', String(id === selected));
        const info = doc.createElement('small');
        const suggestion = latestOrganization(r,reviews[id]);
        info.textContent = [suggestion ? 'AI 建議' : '', r.provider, r.type, new Date(r.updatedAt).toLocaleDateString('zh-TW')].filter(Boolean).join(
          ' · ',
        );
        item.append(info);
        item.onclick = () => {
          if (discard()) {show(id);doc.body.classList.add('mobile-library-edit');}
        };
        if (batchActive() && actionsFor(r).length) {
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
      if (!items.length) ui.list.textContent = '沒有符合的卡片';
      batchControls();
      return items;
    }
    const batchActions = { stage: 'batchStage', accept: 'batchAccept', archive: 'batchArchive', delete: 'batchDelete', restore: 'batchRestore', purge: 'batchPurge' };
    const batchLabels = {stage:'移入備選',accept:'收錄',archive:'封存',delete:'刪除',restore:'還原',purge:'永久刪除'};
    function batchControls() {
      const candidate = pool === 'candidate', selecting = batchActive(), view = views();
      const selectable = filteredItems(view).filter(([,row]) => actionsFor(row).length);
      const allSelected = selectable.length > 0 && selectable.every(([id]) => batch.has(id));
      ui.batchToggle.hidden = pool === 'accepted' || (candidate && !batch.size);
      ui.batchToggle.textContent = candidate ? '清除選取' : batchMode ? '取消多選' : '多選';
      ui.batchToggle.disabled = busy;
      ui.batchAll.hidden = !selecting;
      ui.batchAll.disabled = busy || !selectable.length;
      ui.batchAll.textContent = allSelected ? '取消全選' : '全選目前列表';
      ui.batchAll.setAttribute('aria-pressed', String(allSelected));
      // The main action is always visible in the candidate pool, including
      // before a selection is made. No separate "multi-select" mode is needed.
      const allowed = Object.values(view).flatMap(actionsFor);
      for (const [action, key] of Object.entries(batchActions)) {
        const mainAction = candidate && action === 'accept';
        ui[key].hidden = !mainAction && (!selecting || !allowed.includes(action) || (candidate && !batch.size));
        ui[key].textContent = mainAction ? '批次放入地圖' + (batch.size ? '（' + batch.size + ' 張）' : '') : batchLabels[action] + ' ' + batch.size;
        ui[key].disabled = !batch.size || busy || [...batch].some(id => !actionsFor(view[id]).includes(action));
      }
    }
    ui.batchToggle.onclick = () => {
      if (busy || pool === 'accepted') return;
      if (pool !== 'candidate') batchMode = !batchMode;
      batch.clear();
      list();
    };
    ui.batchAll.onclick = () => {
      if (busy) return;
      const items = filteredItems().filter(([,row]) => actionsFor(row).length);
      const allSelected = items.length > 0 && items.every(([id]) => batch.has(id));
      for (const [id] of items) {
        if (allSelected) batch.delete(id); else batch.add(id);
      }
      list();
    };
    function show(id) {
      bodyLinks.close();
      selected = id;
      const shown = id && views()[id];
      current = pool === 'trash' ? shown || null : id && rows[id] || null;
      dirty = false;
      tell('');
      list();
      editor.reset(shown?.content || '');
      ui.properties.hidden = id === null;
      ui.empty.hidden = id !== null;
      ui.editor.hidden = id === null;
      if (id === null) return;
      const r = shown || {},
        locked = r.status === 'promoting',
        done = r.status === 'accepted',
        archived = pool === 'archived', deleted = pool === 'trash', readonly = done || locked || archived || deleted;
      ui.byline.textContent = current
        ? [
            r.provider,
            r.model,
            deleted ? pools[r.record.kind === 'candidate' ? candidatePool(r.record.payload) : 'accepted'] + ' · ' + new Date(r.updatedAt).toLocaleString('zh-TW') : new Date(r.createdAt).toLocaleString('zh-TW'),
            r.revision ? '第 ' + r.revision + ' 版' : '',
            r.reviewed ? '已人工編修' : '',
            r.conversationUrl,
          ]
            .filter(Boolean)
            .join(' · ')
        : '新增手動備選';
      org = null;
      let source;
      try { source = importMeta(r); } catch { tell('匯入屬性異常，請勿收錄。'); }
      ui.importInfo.hidden = !source;
      ui.importInfo.textContent = source ? '原始 ID：' + source.id : '';
      try { loadedCardTime = r.cardTime ?? candidateTime(r); } catch { loadedCardTime = ''; }
      for (const [key, v] of Object.entries({
        title: r.title,
        body: r.content,
        model: r.model,
        type: r.type || types[0],
        cardTime: loadedCardTime,

        merge: '',
      })) {
        ui[key].value = v || '';
        ui[key].disabled = readonly;
      }
      draftGroups = values(r.suggestedGroups);
      relationReadonly = readonly;
      alreadyMaterialized = done || (deleted && r.record?.kind !== 'candidate');
      // The accepted pool reads the live official card, not a second generated copy.
      try {
        org = readonly ? null : fieldsFor(id,r);
        draftRelations = org ? org.relations : relationsFor(alreadyMaterialized
          ? {...r, provider:'正式卡片', suggestedRelations:undefined, relationReview:undefined}
          : r);
        draftIncoming = org ? org.incoming : values(r.incomingLinks);
        if(!alreadyMaterialized) {
          ui.body.value=candidateBody(r,availableCards(),draftRelations);
          editor.reset(ui.body.value);
        }

        if (org?.review) { ui.type.value=org.type || r.type || types[0]; draftGroups=org.groups; }
      } catch (e) {
        // Never silently discard malformed review metadata on save.
        draftRelations = []; draftIncoming = [];
        relationReadonly = true;
        tell('關聯資料無法解析，請重新整理或修復後再儲存：' + e.message);
      }
      mountGroups(ui.groups, {
        catalog: frame.groupCatalog, readonly,
        read: () => draftGroups,
        write: paths => { draftGroups = paths; changed(); },
        aiPaths: org?.aiGroups || [],
      });
      sourceMode = false;
      composing = false;
      ui.mapView.hidden = true;
      ui.map.textContent = '關聯預覽';
      ui.richBody.contentEditable = readonly ? 'false' : 'true';
      ui.preview.hidden = ui.map.hidden = readonly;
      for (const button of doc.querySelectorAll('#tools > button')) {
        if (button !== ui.map && button !== ui.preview) button.hidden = readonly;
      }
      ui.controls.hidden = done;
      showBodyMode();
      loadRich();
      ui.open.hidden = !done;
      ui.open.onclick = () => liveOfficial(r, id) ? viewCard(r.promotion.id) : tell('正式卡片已不存在。');
      const actions = actionsFor(current);
      ui.stage.hidden = !actions.includes('stage');
      ui.delete.hidden = !actions.includes('delete');
      ui.archive.hidden = !actions.includes('archive');
      ui.save.hidden = readonly;
      ui.restore.hidden = !actions.includes('restore');
      ui.restore.textContent = archived ? '解除封存' : '還原至原區';
      ui.purge.hidden = !actions.includes('purge');
      ui.exportItem.hidden = !deleted;
      ui.merge.hidden = locked || readonly || !current || pool !== 'candidate';
      ui.accept.hidden = !actions.includes('accept') || pool !== 'candidate';
      ui.accept.textContent = locked ? '繼續收錄' : '收錄至大地圖';
      relations(); aiStatus();
      if (readonly) ui.duplicates.textContent = ''; else duplicates();
    }
    function refreshList() {
      const prev = ui.source.value;
      ui.source.replaceChildren(new Option('所有來源', ''));
      for (const v of new Set(Object.values(views()).map((x) => x.provider).filter(Boolean))) ui.source.add(new Option(v, v));
      ui.source.value = prev;
      if (ui.source.selectedIndex < 0) ui.source.value = '';

      list();
    }
    function update(next, count) {
      rows = next;
      for (const id of batch) if (!views()[id] || !actionsFor(views()[id]).length) batch.delete(id);
      updateTabs();
      if (!panel.open || !active()) return;
      refreshList();
      if (!busy && !editor.busy && !dirty && selected !== '')
        show(selected && Object.hasOwn(views(), selected) ? selected : (list()[0]?.[0] ?? null));
    }
    function updateReviews(next) {
      reviews = next || {}; reviewEnabled=true;
      if (!panel.open || !active()) return;
      refreshList();
      // Live proposals may arrive while the owner is typing. Never reset a
      // dirty editor; the next explicit reload/open gets the new revision.
      if (!busy && !editor.busy && !dirty && selected && Object.hasOwn(views(),selected)) show(selected);
    }
    function filter() {
      if (!dirty && !busy) show(list()[0]?.[0] ?? null);
      else list();
    }
    let request = 0;
    async function refresh() {
      if (!discard()) return;
      const ticket = ++request;
      rows = {}; trashRows = {}; reviews = {}; reviewEnabled=false;
      show(null);
      ui.new.disabled = true;
      if (!active()) return tell('卡片庫需要 Firebase 卡片庫，請重新登入並載入雲端卡片庫。');
      tell('讀取卡片中…');
      try {
        const db = getFirebaseDatabase();
        const snap = await db.ref('aiCandidates').once('value');
        const proposals = await readReviews(db);
        const trash = pool === 'trash' ? (await db.ref(trashPath).once('value')).val() || {} : {};
        if (ticket === request) {
          trashRows = trash; reviews=proposals.rows; reviewEnabled=proposals.enabled;
          receive(snap);
        }
      } catch (e) {
        if (ticket === request) error(e);
      } finally {
        if (ticket === request) {ui.new.disabled = false;if(quickNew&&pool==='candidate'&&active()&&panel.open){quickNew=false;ui.new.click();}}
      }
    }
    function enter({ afterImport = false, pool: next = desiredPool } = {}) {
      if (!panel.open || frame.inert || editor.busy) return;
      if (afterImport) next = 'import';
      if (!switchPool(next)) return;
      updateTabs();
      doc.getElementById('ai-targets').replaceChildren(...state.nodes.map((n) => new Option(n.title, n.id)));
      refresh();
    }
    function leave() {
      quickNew=false;
      if (editor.busy || frame.inert || !discard()) return false;
      ++request;
      bodyLinks.close();
      dirty = false;
      batch.clear();
      batchMode = false;
      selected = current = null;
      return true;
    }
    function canImport() {
      if (pool !== 'import' || !panel.open || busy || editor.busy || frame.inert) return false;
      if (!session.authController?.user?.uid) { tell('請先登入 Firebase。'); return false; }
      if (dirty) { tell('請先儲存目前的卡片修改，再匯入檔案。'); return false; }
      return true;
    }
    async function finishImport(message) {
      try {
        if (panel.open && pool === 'import' && active()) {
          ui.query.value = ui.source.value = ui.kind.value = '';
          batch.clear();
          batchMode = false;
          await readRows();
          show(list()[0]?.[0] ?? null);
        }
      } catch (e) {
        message += ' 雲端清單更新失敗，請重新整理。';
      }
      tell(message);
    }
    doc.getElementById('mobileLibraryBack')?.addEventListener('click',()=>{if(discard()){show(null);doc.body.classList.remove('mobile-library-edit');}});
    ui.refresh.onclick = refresh;
    ui.exportTrash.onclick = () => downloadRecoveryJSON(trashRows, 'card-trash');
    ui.exportItem.onclick = () => current?.record && downloadRecoveryJSON(current.record, 'card-trash-item');
    ui.new.onclick = () => {
      if (pool === 'candidate' && discard()) {
        show('');
        doc.body.classList.add('mobile-library-edit');
        ui.title.focus();
      }
    };
    ui.query.oninput = filter;
    ui.kind.onchange = ui.source.onchange = filter;
    const changed = () => {
      if (ui.body.disabled) return;
      dirty = true; aiStatus();
      tell('尚未儲存備選修改');
      if (!ui.mapView.hidden) drawMap();
    };
    ui.editor.addEventListener('input', event => {
      if (event.target === ui.richBody || ui.richBody.contains(event.target)) {
        if (!syncRich()) return;
      }
      changed();
    });
    ui.properties.addEventListener('input', changed);
    ui.title.addEventListener('input', () => {
      duplicates();
    });
    ui.merge.oninput = () => { ui.accept.textContent = ui.merge.value.trim() ? '合併至正式卡' : '收錄至大地圖'; };
    const pasteNewCard = (e) => {
      if (ui.body.disabled) return;
      const md = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
      const m = md.match(/^#\s+([^\n]+)\n+([\s\S]*)$/);
      if (!m || ui.title.value || ui.body.value) return false;
      e.preventDefault();
      ui.title.value = m[1];
      ui.body.value = m[2];
      editor.reset(m[2]);
      if (!sourceMode) loadRich();
      changed();
      duplicates();
      return true;
    };
    ui.body.onpaste = pasteNewCard;
    ui.richBody.onpaste = e => {
      if (ui.body.disabled) return;
      if (pasteNewCard(e)) return;
      // Paste text, not arbitrary untrusted HTML, into the cloud editor.
      e.preventDefault();
      const text = e.clipboardData?.getData('text/plain') || '';
      if (text) doc.execCommand('insertText', false, text);
    };
    ui.richBody.addEventListener('compositionstart', () => { composing = true; });
    ui.richBody.addEventListener('compositionend', () => { composing = false; if (syncRich()) changed(); });
    ui.richBody.addEventListener('blur', () => { if (syncRich()) changed(); });
    function drawMap() {
      previewMap(
        ui.mapView.querySelector('svg'),
        state,
        {
          id: selected,
          title: ui.title.value,
          links: [],
          incoming: draftIncoming,
          proposals: suggestions(),
          groups: draftGroups,
          content: ui.body.value,
          merge: ui.merge.value.trim(),
          type: Object.keys(state.typeConfig).find((k) => state.typeConfig[k].label === ui.type.value),
        },
        { layoutRadius, cardGroupPaths },
      );
    }
    function bindPreviewLinks(root) {
      editor.bindImages?.(root, resolveAttachment);
      for (const link of root.querySelectorAll('.internal-card-link')) {
        // Preserve the actual reference markup in rich editing. Link labels
        // can be opened without being accidentally rewritten as body text.
        link.setAttribute('contenteditable','false');
        link.onclick = () => openRelated(link.dataset.target);
        link.onkeydown = event=>{ if (event.key === 'Enter') { event.preventDefault(); openRelated(link.dataset.target); } };
      }
      for (const a of root.querySelectorAll('a')) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
    }
    function loadRich() {
      bodyLinks.close();
      ui.richBody.innerHTML = renderMarkdown(ui.body.value) || '<p></p>';
      bindPreviewLinks(ui.richBody);
      lastRich = snapshot(ui.richBody);
    }
    function syncRich() {
      if (ui.body.disabled || sourceMode || composing || ui.rendered.hidden) return false;
      const next = snapshot(ui.richBody);
      if (next === lastRich) return false;
      lastRich = next;
      const markdown = editorToMarkdown(ui.richBody);
      if (markdown === ui.body.value) return false;
      ui.body.value = markdown;
      editor.record(markdown);
      return true;
    }
    const bodyLinks=mountBodyCardLinks(ui.richBody,{
      cards:()=>[...availableCards().values()],
      currentId:()=>{try{return importMeta(current)?.id;}catch{return null;}},
      parseMetaValue:metaField,
      canEdit:()=>panel.open&&!frame.inert&&!ui.body.disabled&&!relationReadonly&&!sourceMode&&!composing&&!ui.rendered.hidden,
      onInserted:()=>bindPreviewLinks(ui.richBody),
      onChange:()=>{if(syncRich())changed();},
    });
    function showBodyMode() {
      bodyLinks.close();
      const map = !ui.mapView.hidden;
      ui.body.hidden = map || !sourceMode;
      ui.rendered.hidden = map || sourceMode;
      ui.preview.textContent = sourceMode ? '渲染' : '原檔';
      ui.richTools.hidden = map || sourceMode || ui.body.disabled;
    }
    ui.map.onclick = () => {
      if (syncRich()) changed();
      ui.mapView.hidden = !ui.mapView.hidden;
      ui.map.textContent = ui.mapView.hidden ? '關聯預覽' : '返回正文';
      showBodyMode();
      if (!ui.mapView.hidden) drawMap();
      else if (!sourceMode) loadRich();
    };
    ui.preview.onclick = () => {
      if (ui.body.disabled || composing) return;
      if (syncRich()) changed();
      sourceMode = !sourceMode;
      ui.mapView.hidden = true;
      ui.map.textContent = '關聯預覽';
      showBodyMode();
      if (sourceMode) ui.body.focus();
      else { loadRich(); ui.richBody.focus(); }
    };
    for (const button of ui.richTools.querySelectorAll('[data-format]')) {
      button.onmousedown = e => e.preventDefault();
      button.onclick = () => {
        if (ui.richTools.hidden || composing) return;
        ui.richBody.focus();
        doc.execCommand(button.dataset.format, false, button.dataset.value || null);
        if (syncRich()) changed();
      };
    }
    function historyChanged() {
      if (!sourceMode) loadRich();
      changed();
    }
    const ready = () => panel.open && !busy && !frame.inert && active() &&
      !session.syncBusy && !session.syncSuspended && !session.recoveryBusy && !pendingCardSaves.size;
    function edit(input, previous, user) {
      return editDraft(input, previous, user);
    }
    function editorDraft(user) {
      if (relationReadonly) throw Error('關聯資料無法安全儲存。');
      if (syncRich()) dirty = true;
      return edit({
        ...(ui.cardTime.value !== loadedCardTime ? {cardTime:ui.cardTime.value} : {}),
        title: ui.title.value.trim(), content: ui.body.value, type: ui.type.value,
        model: ui.model.value, conversationUrl: current?.conversationUrl,
        suggestedGroups: draftGroups, relationReview: currentRelations(), incomingLinks: draftIncoming, bodyRelations:true,
        organizationConfirmed: !!org?.review,
      }, current, user);
    }
    function batchDraft(id,expected,user) {
      const f=fieldsFor(id,expected);
      return edit({...expected,content:candidateBody(expected,availableCards(),f.relations),type:f.type,suggestedGroups:f.groups,relationReview:advisoryRelations(f.relations),incomingLinks:f.incoming,bodyRelations:true,
        organizationConfirmed:!!f.review},expected,user);
    }
    async function changeRow(db, id, expected, action, user, draft) {
      if (session.authController?.user?.uid !== user.uid) throw Error('帳戶已變更');
      if (!actionsFor(expected).includes(action)) throw Error('此分區不支援該操作。');
      if (pool === 'trash') {
        const record = expected.record;
        if (action === 'purge') return purgeSharedTrash(db, trashPath, id, record);
        const result = await restoreSharedTrash(db, path, trashPath, id, record);
        if (record.kind !== 'candidate') {
          if (!applyRecoveredCard(result.key, result.payload, result.position)) await loadFirebaseCards({skipList:true});
        }
        return result;
      }
      if (action === 'delete') return trashCandidate(db, trashPath, id, expected);
      if (action === 'restore') action = 'unarchive';
      const next = transitionCandidate(expected, draft || (action === 'unarchive' ? expected : batchDraft(id,expected,user)), action);
      return compareWrite(db.ref('aiCandidates/' + id), expected, next);
    }
    async function submit(action) {
      if (!ready()) return tell('請先完成正式卡片儲存並確認雲端已載入。');
      const isNew = selected === '';
      if (action === 'save' ? (isNew ? pool !== 'candidate' : current?.status !== 'pending') : !actionsFor(current).includes(action)) return;
      if (['delete','purge','restore'].includes(action) && dirty) return tell('請先儲存或放棄目前編修。');
      if (action === 'delete' && !confirm('將這張卡片移至共用回收桶？')) return;
      if (action === 'purge' && !confirm('永久刪除這份回收桶紀錄？無法復原。共用圖片不會刪除。')) return;
      if (action === 'restore' && pool === 'trash' && !confirm('將卡片還原至原本的分區？不覆蓋既有資料。')) return;
      const db = getFirebaseDatabase(), user = session.authController.user;
      busy = true; frame.inert = true; tell('處理中…');
      try {
        const locked = current?.status === 'promoting';
        if (action === 'accept') {
          if (pool !== 'candidate' || candidatePool(current) !== 'candidate') throw Error('請先移入備選區。');
          const draft = locked ? current : editorDraft(user);
          const p = current.promotion;
          const target = locked && (!p.merge || !state.nodeMap.has(p.id)) ? { key:p.key, id:p.id, before:null } :
            targetFor(state.nodeMap, locked ? p.id : ui.merge.value.trim(), new Date(), draft);
          if (!locked) {
            const missing = bodyTargets(draft.content,availableCards()).filter(id => !state.nodeMap.has(id));
            const legacySelected = new Set(relationsFor(current).filter(r=>r.mode!=='none').map(r=>r.id));
            if (missing.some(id=>legacySelected.has(id)&&!resolveRelation(id).pending) && !importMeta(draft)) throw Error('請修正不存在的舊連結 ' + missing.join('、'));
            const prompt = target.before ?
              '將正文附加到「' + state.nodeMap.get(target.id).title + '」，保留原卡標題與類型？' :
              '將「' + draft.title + '」收錄為正式卡片？';
            if (!confirm((ui.duplicates.textContent && !target.before ? '已有同名卡片。' : '') + prompt +
              (missing.length ? ' 尚未解析的正文連結會保留原文，待目標存在時再建立連線。' : '') +
              (values(draft.incomingLinks).length ? ' 將同時在 '+values(draft.incomingLinks).length+' 張正式卡片建立反向引用（不改正文）。' : ''))) { tell(''); return; }
          }
          if ((await db.ref(path + '/cards').once('value')).val() != null) throw Error('舊版巢狀卡片庫不支援直接收錄。');
          const id = await promote({db,path,candidateId:selected,expected:current,draft,target,nodes:state.nodeMap});
          dirty = false;
          await loadFirebaseCards({skipList:true}); await readRows();
          if (session.firebaseLibraryLoaded && state.nodeMap.has(id)) viewCard(id);
          else { show(null); tell('已收錄，請重新載入正式卡片庫。'); }
          return;
        }
        if (action === 'save') {
          const ref = selected ? db.ref('aiCandidates/' + selected) : db.ref('aiCandidates').push();
          await compareWrite(ref, current, editorDraft(user));
          dirty = false;
          await readRows(); show(ref.key); tell('已儲存，尚未加入大地圖。');
        } else {
          const draft = ['stage','archive'].includes(action) ? editorDraft(user) : undefined;
          const result = await changeRow(db, selected, current, action, user, draft);
          dirty = false;
          await readRows(); show(list()[0]?.[0] ?? null);
          tell({stage:'已移入備選區。',archive:'已封存。',delete:'已移至回收桶。',restore:'已還原。',purge:'已永久刪除紀錄。'}[action] + (result?.marked === false ? ' 備份標記更新失敗，原備份仍保留。' : ''));
        }
      } catch (e) { error(e); if (action === 'accept') tell(ui.message.textContent + ' 可重新整理查看收錄狀態。'); }
      finally {busy=false; frame.inert=false; batchControls();}
    }
    async function batchAction(action) {
      if (!ready() || !batch.size) return;
      if (dirty) return tell('請先儲存或放棄目前編修，再進行批次操作。');
      const view = views();
      const chosen = [...batch].map(id => [id, view[id]]).filter(([,r]) => r);
      if (!chosen.length || chosen.some(([,r]) => !actionsFor(r).includes(action))) return tell('所選分區不支援該操作。');
      const prompt = action === 'accept' ? '確定收錄？將收錄正文中的連結與已確認的欄位；AI 關聯建議不會自動建立連線。同 ID 衝突或未解析的既有採納關聯將保留備選；未解析的正文文字保持不變。' :
        action === 'purge' ? '永久刪除後無法復原，共用圖片不會刪除。確定？' : '確定進行批次操作？移入備選或封存會儲存正文及有效 AI 類型、群組建議。';
      const displayed = new Set(filteredItems(view).map(([id]) => id));
      const hiddenCount = chosen.filter(([id]) => !displayed.has(id)).length;
      if (!confirm((action === 'accept' ? '批次放入地圖' : batchLabels[action]) + ' ' + chosen.length + ' 張。' +
        (hiddenCount ? '其中 ' + hiddenCount + ' 張不在目前篩選結果。' : '') + prompt)) return;
      const db = getFirebaseDatabase(), user = session.authController.user, nodes = new Map(state.nodeMap);
      let done = 0, unmarked = 0;
      const failed = [];
      busy=true; frame.inert=true;
      try {
        if (action === 'accept' && (await db.ref(path + '/cards').once('value')).val() != null) throw Error('舊版巢狀卡片庫不支援直接收錄。');
        for (const [id, expected] of chosen) {
          if (session.authController?.user?.uid !== user.uid) throw Error('帳戶已變更');
          tell('正在' + batchLabels[action] + ' ' + (done + failed.length + 1) + ' / ' + chosen.length + '…');
          try {
            if (action === 'accept') {
              if (pool !== 'candidate' || candidatePool(expected) !== 'candidate') throw Error('請先移入備選區。');
              const locked = expected.status === 'promoting', draft = locked ? expected : batchDraft(id,expected,user);
              const p = expected.promotion;
              if (locked && p.merge) throw Error('合併中的卡片請單張繼續');
              const target = locked ? {key:p.key,id:p.id,before:null} : targetFor(nodes,'',new Date(),draft);
              if (!locked && !importMeta(draft)) {
                const legacySelected = new Set(relationsFor(expected).filter(r=>r.mode!=='none').map(r=>r.id));
                if(bodyTargets(draft.content,availableCards()).some(k=>legacySelected.has(k)&&!nodes.has(k)&&!resolveRelation(k).pending)) throw Error('包含未解析的舊連結');
              }
              const official = await promote({db,path,candidateId:id,expected,draft,target,nodes});
              nodes.set(official,{id:official,firebaseKey:target.key});
            } else {
              const result = await changeRow(db,id,expected,action,user);
              if (result?.marked === false) unmarked++;
            }
            batch.delete(id); done++;
          } catch(e) { failed.push(expected.title + '：' + e.message); }
        }
        if (action === 'accept' && done) await loadFirebaseCards({skipList:true});
        await readRows(); show(list()[0]?.[0] ?? null);
        tell('已' + batchLabels[action] + ' ' + done + ' 張，未完成 ' + failed.length + ' 張。' + failed.slice(0,3).join('；') + (unmarked ? ' 有 ' + unmarked + ' 份備份標記更新失敗，仍保留。' : ''));
      } catch(e) { error(e); } finally {busy=false; frame.inert=false; batchControls();}
    }
    async function readReviews(db) {
      // Old Firebase deployments still support ordinary card use.
      try { return {rows:(await db.ref('aiReviews').once('value')).val() || {},enabled:true}; }
      catch { return {rows:{},enabled:false}; }
    }
    async function readRows() {
      const db = getFirebaseDatabase();
      if (pool === 'trash') trashRows = (await db.ref(trashPath).once('value')).val() || {};
      const proposal=await readReviews(db); reviews=proposal.rows; reviewEnabled=proposal.enabled;
      receive(await db.ref('aiCandidates').once('value'));
    }
    for (const action of ['save','stage','archive','accept','delete','restore','purge']) ui[action].onclick = () => submit(action);
    for (const [action,key] of Object.entries(batchActions)) ui[key].onclick = () => batchAction(action);
    review = { enter, leave, canImport, finishImport, get pool() { return pool; }, receive: update, receiveReviews:updateReviews, historyChanged, changed, unsaved: () => busy || dirty || editor.busy };
    return review;
  };
  return function start() {
    try {
      const ref = getFirebaseDatabase().ref('aiCandidates');
      ref.on?.('value', receive, () => (button.querySelector('span').textContent = '—'));
      try {
        getFirebaseDatabase().ref('aiReviews').on?.('value',snap=>review?.receiveReviews(snap.val()),()=>{});
      } catch { /* Existing deployments may not include organization rules yet. */ }
    } catch {
      button.querySelector('span').textContent = '—';
    }
  };
}
