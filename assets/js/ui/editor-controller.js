import { renderDerivationRelations } from './derivation-relations.js';
import { mountGroups } from './group-picker.js';
import {editImages,bindImages as bindPreviewImages,snapshot,attachmentHTML} from './attachments.js';
import { cardReference, referenceKind, setReferenceKind } from '../core/card-index.js';
import {bindEditorWebLinks} from './web-links.js';
import {renderEditorMarkup} from './editor-markup.js';
import {bindCardTimeInput,bindEditorTitle,rankMentionCards} from './editor-events.js';
export function mountCardEditor(nodeId,root,{attachments,state,getTypeKeyByLabel,parseMetaValue,cardGroupPaths,extractFirstMarkdownH1,renderMarkdown,editableBody,escapeHtml,escapeAttr,buildOptions,DETAIL_TYPE_OPTIONS,updateDetailField,editorToMarkdown,bindRenderedCardLinks,runWysiwygCommand,extractTableRowsFromHtml,extractTableRowsFromPlainText,insertHtmlAtCurrentSelection,buildEditableHtmlTable,getTypeLabelByKey,deleteCard,selectNode,showTooltip,hideTooltip,normalizeLinkKey,extractInternalLinks,workspaceButton,editorContextJump,editorViews}) {
  const lifecycle = new AbortController();
  const signal = lifecycle.signal;
  const node = state.nodeMap.get(nodeId);
  if (!node) {
    root.textContent='找不到卡片。';
    return ()=>lifecycle.abort();
  }

  const {raw,displayH1Title} = renderEditorMarkup(node,root,{state,getTypeKeyByLabel,parseMetaValue,cardGroupPaths,extractFirstMarkdownH1,renderMarkdown,editableBody,escapeHtml,escapeAttr,buildOptions,DETAIL_TYPE_OPTIONS});

  const currentNodeId = node.id;
  const refreshGroups = mountGroups(root.querySelector('[data-editor-id="groups"]'), {
    read: () => cardGroupPaths(state.nodeMap.get(node.id) || node),
    write: paths => updateDetailField(node.id, 'groups', paths),
    catalog: () => state.groupCatalog || {paths:[]},
    readonly: node.localPreview,
  });

  const h1TitleInput = bindEditorTitle({root,state,currentNodeId,displayH1Title,updateDetailField});

  const contentInput = root.querySelector('[data-editor-id="detailContentInput"]');
  const contentPreview = root.querySelector('[data-editor-id="detailContentPreview"]');
  if (node.localPreview) {
    const notice = document.createElement('small');
    notice.textContent = '本機唯讀預覽 · 如需修改，請使用備選中的「匯入整編」';
    root.prepend(notice);
    h1TitleInput.readOnly = true;
    h1TitleInput.title = '本機唯讀預覽';
    contentInput.readOnly = true;
    root.querySelectorAll('.detail-field-input').forEach((el) => { el.disabled = true; });
    root.querySelectorAll('[data-editor-id="detailDangerZone"], [data-editor-id="bodyUndo"], [data-editor-id="bodyRedo"]')
      .forEach((el) => { el.hidden = true; });
  }
  const contentEditorPanel = root.querySelector('[data-editor-id="detailContentEditorPanel"]');
  let lastEditorHtml=snapshot(contentPreview);
  let savedBody=editableBody(raw,displayH1Title),sourceMode=false,composing=false;
  contentInput.value=savedBody;
  const undoStack=[],redoStack=[];
  const undoBtn=root.querySelector('[data-editor-id="bodyUndo"]'),redoBtn=root.querySelector('[data-editor-id="bodyRedo"]');
  let lastHistoryAt=0,lastHistoryKind='';
  function refreshHistory(){undoBtn.disabled=!undoStack.length;redoBtn.disabled=!redoStack.length;}
  function rememberBody(kind){
    const now=Date.now();
    if(kind!=='typing'||lastHistoryKind!==kind||now-lastHistoryAt>700||!undoStack.length){
      undoStack.push(savedBody);if(undoStack.length>50)undoStack.shift();
    }
    lastHistoryAt=now;lastHistoryKind=kind;redoStack.length=0;refreshHistory();
  }
  function resetHistory(){undoStack.length=redoStack.length=0;lastHistoryKind='';refreshHistory();}
  function travelHistory(redo){
    if(composing||signal.aborted)return;
    sourceMode?saveSource():syncWysiwygToMarkdown();
    const from=redo?redoStack:undoStack,to=redo?undoStack:redoStack;
    if(!from.length)return;
    to.push(savedBody);if(to.length>50)to.shift();
    savedBody=from.pop();contentInput.value=savedBody;
    lastHistoryKind='';hideFloatingToolbar();hideMentionPopover();savedWysiwygRange=null;
    if(!sourceMode)loadRich();
    updateDetailField(currentNodeId,'content',savedBody);
    refreshHistory();
    const editor=sourceMode?contentInput:contentPreview;editor.focus();
    if(sourceMode)contentInput.setSelectionRange(savedBody.length,savedBody.length);
    else {const range=document.createRange();range.selectNodeContents(editor);range.collapse(false);const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);}
  }
  undoBtn.addEventListener('click',()=>travelHistory(false));
  redoBtn.addEventListener('click',()=>travelHistory(true));

  const syncWysiwygToMarkdown = (kind='edit') => {
    if(node.localPreview||signal.aborted||sourceMode||composing)return;
    if(!contentInput||!contentPreview||snapshot(contentPreview)===lastEditorHtml)return;
    lastEditorHtml=snapshot(contentPreview);
    const markdown=editorToMarkdown(contentPreview);
    if(markdown===savedBody)return;
    rememberBody(kind);savedBody=markdown;contentInput.value=markdown;
    updateDetailField(currentNodeId,'content',markdown);
    
  };
  // The context menu belongs to the rendered body link, not a separate edge.
  let relationMenu = null;
  const closeRelationMenu = () => { relationMenu?.remove(); relationMenu = null; };
  if (!node.localPreview) {
    contentPreview.addEventListener('contextmenu', event => {
      const link = event.target.closest?.('.internal-card-link');
      if (!link || !contentPreview.contains(link) || sourceMode || composing) return;
      event.preventDefault();
      event.stopPropagation();
      closeRelationMenu();
      hideTooltip();
      hideFloatingToolbar();
      const source = link.dataset.mdSource || '[['+link.dataset.target+']]';
      const currentKind = referenceKind(source);
      const menu = document.createElement('div');
      menu.className = 'graph-context-menu relation-context-menu';
      menu.setAttribute('role','menu');
      menu.setAttribute('aria-label','卡片連結類型');
      for (const [kind,label] of [['reference','參照'],['derivation','推導']]) {
        const item = document.createElement('button');
        item.type = 'button';
        item.textContent = label;
        item.dataset.relationChoice = kind;
        item.setAttribute('role','menuitemradio');
        item.setAttribute('aria-checked',String(kind === currentKind));
        item.addEventListener('mousedown', event => event.preventDefault());
        item.addEventListener('click', () => {
          closeRelationMenu();
          if (!contentPreview.contains(link) || kind === currentKind) return;
          const next = setReferenceKind(source,kind);
          if (next === source) return;
          link.dataset.mdSource = next;
          link.dataset.relation = kind;
          syncWysiwygToMarkdown('relation');
        });
        menu.append(item);
      }
      relationMenu = menu;
      document.body.append(menu);
      menu.style.left = Math.max(4,Math.min(event.clientX,innerWidth-menu.offsetWidth-4))+'px';
      menu.style.top = Math.max(4,Math.min(event.clientY,innerHeight-menu.offsetHeight-4))+'px';
      menu.querySelector('[aria-checked="true"]')?.focus({preventScroll:true});
    }, {signal});
    document.addEventListener('pointerdown', event => {
      if (relationMenu && !relationMenu.contains(event.target)) closeRelationMenu();
    }, {signal,capture:true});
    document.addEventListener('keydown', event => {
      if (relationMenu && event.key === 'Escape') { event.preventDefault(); closeRelationMenu(); }
    }, {signal});
    signal.addEventListener('abort',closeRelationMenu,{once:true});
  }
  let savedWysiwygRange = null;
  const ensureFloatingToolbarLayer = () => {
    if (!contentEditorPanel) return;
    // 放到 body 最上層，避免被右欄/卡片容器的 overflow、transform、z-index 裁切。
    if (contentEditorPanel.parentElement !== document.body) document.body.appendChild(contentEditorPanel);
  };
  const hideFloatingToolbar = () => {
    if (!contentEditorPanel) return;
    contentEditorPanel.classList.remove('show');
    contentEditorPanel.setAttribute('aria-hidden', 'true');
  };
  const selectionInsidePreview = () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !contentPreview) return false;
    const range=sel.getRangeAt(0);
    return contentPreview.contains(range.startContainer)&&contentPreview.contains(range.endContainer);
  };
  const getSelectionRect = (range) => {
    const rects = Array.from(range.getClientRects()).filter(r => r.width || r.height);
    if (rects.length) return rects[0];
    const rect = range.getBoundingClientRect();
    if (rect && (rect.width || rect.height)) return rect;
    return null;
  };
  const showFloatingToolbarForSelection = () => {
    if (signal.aborted) return;
    if (!contentEditorPanel || !contentPreview || contentPreview.getAttribute('contenteditable') !== 'true') return;
    const sel = window.getSelection();
    if (sourceMode||contentPreview.closest('.card-editor-window')?.hidden||!sel || sel.rangeCount === 0 || sel.isCollapsed || !selectionInsidePreview()) { hideFloatingToolbar(); return; }
    const range = sel.getRangeAt(0);
    const rect = getSelectionRect(range);
    if (!rect) { hideFloatingToolbar(); return; }
    savedWysiwygRange = range.cloneRange();
    ensureFloatingToolbarLayer();
    contentEditorPanel.classList.add('show');
    contentEditorPanel.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => {
      if (signal.aborted || !contentEditorPanel.classList.contains('show')) return;
      const toolbarRect = contentEditorPanel.getBoundingClientRect();
      const maxLeft = Math.max(8, window.innerWidth - toolbarRect.width - 8);
      const left = Math.min(Math.max(8, rect.left + rect.width / 2 - toolbarRect.width / 2), maxLeft);
      let top = rect.top - toolbarRect.height - 10;
      if (top < 8) top = rect.bottom + 10;
      contentEditorPanel.style.left = `${left}px`;
      contentEditorPanel.style.top = `${Math.max(8, top)}px`;
    });
  };
  const restoreWysiwygSelection = () => {
    if (!savedWysiwygRange) return;
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(savedWysiwygRange);
  };
  // Local previews allow reading attachments without mounting upload or editing actions.
  const bindImages = node.localPreview
    ? () => bindPreviewImages(contentPreview, attachments.resolve)
    : editImages(contentPreview,attachments,escapeHtml,()=>syncWysiwygToMarkdown('image'));
  if (contentPreview) {
    if (contentPreview.querySelector('.empty')) contentPreview.innerHTML = '<p></p>';
    contentPreview.setAttribute('contenteditable', node.localPreview ? 'false' : 'true');
    if (node.localPreview) bindImages();
    contentPreview.classList.add('wysiwyg-editing');
    bindRenderedCardLinks(contentPreview);
    bindEditorWebLinks(contentPreview);
    lastEditorHtml=snapshot(contentPreview);
  }
  const modeBtn=root.querySelector('[data-editor-id="markdownMode"]');
  function saveSource(kind='edit'){
    if(node.localPreview||!sourceMode||signal.aborted||composing||contentInput.value===savedBody)return;
    rememberBody(kind);savedBody=contentInput.value;updateDetailField(currentNodeId,'content',savedBody);
  }
  function loadRich(){
    contentPreview.innerHTML=renderMarkdown(savedBody)||'<p></p>';
    bindImages();bindRenderedCardLinks(contentPreview);lastEditorHtml=snapshot(contentPreview);
  }
  modeBtn.addEventListener('click',()=>{
    if(sourceMode){saveSource();sourceMode=false;contentInput.hidden=true;contentPreview.hidden=false;loadRich();modeBtn.textContent='Markdown 原始碼';}
    else{syncWysiwygToMarkdown();sourceMode=true;hideFloatingToolbar();hideMentionPopover();contentInput.value=savedBody;contentPreview.hidden=true;contentInput.hidden=false;modeBtn.textContent='返回富文字';contentInput.focus();}
  });
  for(const editor of [contentPreview,contentInput]){
    editor.addEventListener('keydown',e=>{
      if(composing||e.isComposing||!(e.ctrlKey||e.metaKey)||e.altKey)return;
      const key=e.key.toLowerCase();
      if(key==='z'||key==='y'){e.preventDefault();e.stopPropagation();travelHistory(key==='y'||e.shiftKey);}
    });
    editor.addEventListener('beforeinput',e=>{
      if(e.inputType==='historyUndo'||e.inputType==='historyRedo'){if(e.cancelable){e.preventDefault();travelHistory(e.inputType==='historyRedo');}}
    });
    editor.addEventListener('compositionstart',()=>{composing=true;lastHistoryKind='';});
    editor.addEventListener('compositionend',()=>{composing=false;sourceMode?saveSource():syncWysiwygToMarkdown();});
  }
  contentInput.addEventListener('input',e=>saveSource(e.inputType==='insertText'||e.inputType==='deleteContentBackward'?'typing':'edit'));
  contentInput.addEventListener('blur',saveSource);
  contentPreview?.addEventListener('input', e => { syncWysiwygToMarkdown(e.inputType==='insertText'||e.inputType==='deleteContentBackward'?'typing':'edit'); showFloatingToolbarForSelection(); });
  contentPreview?.addEventListener('blur', () => { syncWysiwygToMarkdown(); hideFloatingToolbar(); });
  const editorCommands = [
    ['段落','formatBlock','P'],['標題 H2','formatBlock','H2'],['標題 H3','formatBlock','H3'],
    ['項目清單','insertUnorderedList'],['編號清單','insertOrderedList'],['引用','formatBlock','BLOCKQUOTE'],
    ['程式碼區塊','formatBlock','PRE'],['分隔線','insertHorizontalRule'],
    ['粗體','bold'],['斜體','italic'],['刪除線','strikeThrough']
  ];
  function openEditorCommands() {
    const sel=window.getSelection();
    if(!sel?.rangeCount || !contentPreview.contains(sel.anchorNode))return;
    const range=sel.getRangeAt(0).cloneRange();
    const dialog=document.createElement('dialog');
    dialog.setAttribute('aria-label','編輯指令');
    const input=document.createElement('input');input.placeholder='搜尋編輯指令';input.setAttribute('aria-label','搜尋編輯指令');
    const list=document.createElement('div');
    dialog.append(input,list);
    const close=()=>{dialog.close();};
    dialog.addEventListener('close',()=>{dialog.remove();contentPreview.focus();sel.removeAllRanges();sel.addRange(range);},{once:true});
    const draw=()=>{
      list.replaceChildren();
      for(const [label,cmd,value] of editorCommands.filter(c=>c[0].includes(input.value)||c[1].toLowerCase().includes(input.value.toLowerCase()))){
        const btn=document.createElement('button');btn.type='button';btn.textContent=label;btn.style.display='block';
        btn.onclick=()=>{close();contentPreview.focus();sel.removeAllRanges();sel.addRange(range);runWysiwygCommand(cmd,value||null);syncWysiwygToMarkdown();};
        list.append(btn);
      }
    };
    input.oninput=draw;input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();list.querySelector('button')?.click();}};
    document.body.append(dialog);draw();dialog.showModal();input.focus();
  }
  contentPreview.addEventListener('keydown',e=>{
    if(node.localPreview||e.isComposing||composing)return;
    const sel=window.getSelection();
    if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==='p'){
      e.preventDefault();e.stopPropagation();openEditorCommands();
    }else if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&sel?.isCollapsed&&sel.anchorOffset===0){
      e.preventDefault();openEditorCommands();
    }
  });
  contentPreview?.addEventListener('paste', e => {
    if (!contentPreview || contentPreview.getAttribute('contenteditable') !== 'true') return;
    const data = e.clipboardData;
    if (!data) return;
    const html = data.getData('text/html');
    const text = data.getData('text/plain');
    const rows = extractTableRowsFromHtml(html);
    const tableRows = rows.length ? rows : extractTableRowsFromPlainText(text);
    if (!tableRows.length && !html) return;
    e.preventDefault();
    if(tableRows.length) insertHtmlAtCurrentSelection(buildEditableHtmlTable(tableRows));
    else {
      const doc=new DOMParser().parseFromString(html,'text/html');
      const allowed=new Set(['P','DIV','BR','B','STRONG','I','EM','U','S','DEL','H1','H2','H3','H4','H5','H6','UL','OL','LI','BLOCKQUOTE','PRE','CODE','HR','A','IMG','SPAN']);
      for(const el of [...doc.body.querySelectorAll('*')]){
        if(['SCRIPT','STYLE','IFRAME','OBJECT','SVG','FORM'].includes(el.tagName)){el.remove();continue;}
        if(!allowed.has(el.tagName)){el.replaceWith(...el.childNodes);continue;}
        for(const attr of [...el.attributes]){
          const key=attr.name.toLowerCase(),v=attr.value.trim();
          const safe=(el.tagName==='A'&&key==='href'&&/^(https?:|mailto:|#)/i.test(v))||(el.tagName==='IMG'&&key==='src'&&/^(https?:|data:image\/(png|jpeg|gif|webp);base64,)/i.test(v))||(['alt','title'].includes(key));
          if(!safe)el.removeAttribute(attr.name);
        }
      }
      for(const img of doc.querySelectorAll('img[src]')){
        const src=img.getAttribute('src');
        img.outerHTML=attachmentHTML(src,img.alt,escapeHtml);
      }
      insertHtmlAtCurrentSelection(doc.body.innerHTML);bindImages();
    }
    syncWysiwygToMarkdown();
    hideFloatingToolbar();
    setTimeout(updateMentionPopover, 0);
  });
  contentPreview?.addEventListener('mouseup', () => setTimeout(showFloatingToolbarForSelection, 0));
  contentPreview?.addEventListener('pointerup', () => setTimeout(showFloatingToolbarForSelection, 0));
  contentPreview?.addEventListener('touchend', () => setTimeout(showFloatingToolbarForSelection, 80));
  contentPreview?.addEventListener('keyup', () => setTimeout(showFloatingToolbarForSelection, 0));
  contentEditorPanel?.addEventListener('mousedown', e => e.preventDefault());
  contentEditorPanel?.addEventListener('pointerdown', e => e.preventDefault());
  document.addEventListener('selectionchange', () => {
    if (!contentPreview || contentPreview.getAttribute('contenteditable') !== 'true') return;
    setTimeout(showFloatingToolbarForSelection, 0);
  }, { signal });
  document.addEventListener('mousedown', e => {
    if (!contentEditorPanel || !contentPreview) return;
    if (contentEditorPanel.contains(e.target) || contentPreview.contains(e.target)) return;
    hideFloatingToolbar();
  }, { signal });
  window.addEventListener('scroll', hideFloatingToolbar, { capture: true, signal });
  window.addEventListener('resize', hideFloatingToolbar, { signal });
  contentEditorPanel?.querySelectorAll('[data-wysiwyg]').forEach(btn=>btn.addEventListener('click',()=>{restoreWysiwygSelection();contentPreview?.focus();runWysiwygCommand(btn.dataset.wysiwyg,btn.dataset.value||null);syncWysiwygToMarkdown();setTimeout(showFloatingToolbarForSelection,0);}));


  let mentionRange = null;
  let mentionActiveIndex = 0;
  let mentionMatches = [];
  const mentionPopover = document.createElement('div');
  mentionPopover.className = 'card-mention-popover';
  mentionPopover.setAttribute('aria-hidden', 'true');
  document.body.appendChild(mentionPopover);
  signal.addEventListener('abort', () => {
    hideFloatingToolbar();
    savedWysiwygRange = null;
    contentEditorPanel?.remove();
    mentionPopover.remove();
  }, { once: true });

  const getTextOffsetRange = (root, start, end) => {
    const range = document.createRange();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    let node;
    let count = 0;
    let startSet = false;
    while ((node = walker.nextNode())) {
      const next = count + node.nodeValue.length;
      if (!startSet && start >= count && start <= next) {
        range.setStart(node, start - count);
        startSet = true;
      }
      if (startSet && end >= count && end <= next) {
        range.setEnd(node, end - count);
        return range;
      }
      count = next;
    }
    if (!startSet) range.selectNodeContents(root);
    range.collapse(false);
    return range;
  };

  const getCaretMentionInfo = () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed || !contentPreview || contentPreview.getAttribute('contenteditable') !== 'true') return null;
    const caretRange = sel.getRangeAt(0);
    if (!contentPreview.contains(caretRange.commonAncestorContainer)) return null;
    const beforeRange = document.createRange();
    beforeRange.selectNodeContents(contentPreview);
    beforeRange.setEnd(caretRange.endContainer, caretRange.endOffset);
    const beforeText = beforeRange.toString();
    const triggerIndex = beforeText.lastIndexOf('[[');
    if (triggerIndex < 0) return null;
    const query = beforeText.slice(triggerIndex + 2);
    if (/[\r\n\t\[\]]/.test(query) || query.length > 60) return null;
    return { query, triggerIndex, caretIndex: beforeText.length, range: getTextOffsetRange(contentPreview, triggerIndex, beforeText.length) };
  };

  const hideMentionPopover = () => {
    mentionPopover.classList.remove('show');
    mentionPopover.setAttribute('aria-hidden', 'true');
    mentionRange = null;
    mentionMatches = [];
    mentionActiveIndex = 0;
  };

  const positionMentionPopover = (range) => {
    let rect = null;
    const rects = Array.from(range.getClientRects()).filter(r => r.width || r.height);
    if (rects.length) rect = rects[rects.length - 1];
    if (!rect) rect = range.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) rect = contentPreview.getBoundingClientRect();
    requestAnimationFrame(() => {
      if(signal.aborted||!mentionPopover.classList.contains('show'))return;
      const popRect = mentionPopover.getBoundingClientRect();
      const maxLeft = Math.max(8, window.innerWidth - popRect.width - 8);
      const left = Math.min(Math.max(8, rect.left), maxLeft);
      let top = rect.bottom + 8;
      if (top + popRect.height > window.innerHeight - 8) top = Math.max(8, rect.top - popRect.height - 8);
      mentionPopover.style.left = `${left}px`;
      mentionPopover.style.top = `${top}px`;
    });
  };

  const renderMentionPopover = () => {
    const itemsHtml = mentionMatches.length
      ? mentionMatches.map((card, index) => `
        <button type="button" class="card-mention-item ${index === mentionActiveIndex ? 'active' : ''}" data-index="${index}">
          <svg class="card-mention-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"></path><path d="M14 2v4a2 2 0 0 0 2 2h4"></path><path d="M10 9H8"></path><path d="M16 13H8"></path><path d="M16 17H8"></path></svg>
          <span style="min-width:0;display:block;text-align:left"><strong>${escapeHtml(card.title || card.id)}</strong><small style="display:block;opacity:.7;white-space:normal;overflow-wrap:anywhere">${escapeHtml(getTypeLabelByKey(card.type))} · ${escapeHtml(String(card.content||"").replace(/\s+/g," ").slice(0,90))}</small></span>
        </button>`).join('')
      : '<div class="card-mention-empty">找不到相符卡片</div>';
    mentionPopover.innerHTML = `<div class="card-mention-hint">Cards</div>${itemsHtml}`;
    mentionPopover.querySelectorAll('.card-mention-item').forEach(btn => {
      btn.addEventListener('mousedown', e => e.preventDefault());
      btn.addEventListener('click', () => selectMentionCard(Number(btn.dataset.index || 0)));
    });
  };

  const updateMentionPopover = () => {
    if (signal.aborted||sourceMode||composing||contentPreview.closest('.card-editor-window')?.hidden) return;
    const info = getCaretMentionInfo();
    if (!info) { hideMentionPopover(); return; }
    const q = info.query.trim().toLowerCase();
    mentionRange = info.range.cloneRange();
    mentionMatches = rankMentionCards(state.nodes,currentNodeId,q,parseMetaValue);
    mentionActiveIndex = Math.min(mentionActiveIndex, Math.max(mentionMatches.length - 1, 0));
    renderMentionPopover();
    mentionPopover.classList.add('show');
    mentionPopover.setAttribute('aria-hidden', 'false');
    positionMentionPopover(info.range);
  };

  function selectMentionCard(index = mentionActiveIndex) {
    const card = mentionMatches[index];
    if (!card || !mentionRange || !contentPreview) return;
    const title = (card.title || card.id || '').trim();
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(mentionRange);
    mentionRange.deleteContents();
    const link = document.createElement('span');
    link.className = 'internal-card-link';
    link.setAttribute('role', 'button');
    link.setAttribute('tabindex', '0');
    link.setAttribute('data-target', card.id);
    link.dataset.mdSource = cardReference(card.id, title);
    link.dataset.relation = 'reference';
    link.setAttribute('contenteditable', 'false');
    link.textContent = `[${title}]`;
    link.dataset.renderedText = link.textContent;
    const space = document.createTextNode('\u00a0');
    mentionRange.insertNode(space);
    mentionRange.insertNode(link);
    const after = document.createRange();
    after.setStartAfter(space);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
    hideMentionPopover();
    bindRenderedCardLinks(contentPreview);syncWysiwygToMarkdown();
    contentPreview.focus();
  }

  contentPreview?.addEventListener('input', () => setTimeout(updateMentionPopover, 0));
  contentPreview?.addEventListener('keyup', () => setTimeout(updateMentionPopover, 0));
  contentPreview?.addEventListener('keydown', e => {
    if (!mentionPopover.classList.contains('show')) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); mentionActiveIndex = Math.min(mentionActiveIndex + 1, Math.max(mentionMatches.length - 1, 0)); renderMentionPopover(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mentionActiveIndex = Math.max(mentionActiveIndex - 1, 0); renderMentionPopover(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { if (mentionMatches.length) { e.preventDefault(); selectMentionCard(); } }
    else if (e.key === 'Escape') { e.preventDefault(); hideMentionPopover(); }
  });
  contentPreview?.addEventListener('blur', () => setTimeout(() => { if (!mentionPopover.matches(':hover')) hideMentionPopover(); }, 150));

  const yamlToggleBtn = root.querySelector('[data-editor-id="yamlToggleBtn"]');
  const yamlMetaSection = root.querySelector('[data-editor-id="yamlMetaSection"]');
  yamlToggleBtn?.addEventListener('click', () => {
    const collapsed = !yamlMetaSection?.classList.contains('collapsed');
    yamlMetaSection?.classList.toggle('collapsed', collapsed);
    yamlToggleBtn.classList.toggle('collapsed', collapsed);
    yamlToggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    
  });

  const readCardTime = () => {
    const raw = state.nodeMap.get(currentNodeId)?.rawContent || '';
    return parseMetaValue(raw, 'noteCreatedAt') || parseMetaValue(raw, 'createdAt') || '';
  };
  root.querySelectorAll('.detail-field-input').forEach(input => {
    const field = input.getAttribute('data-field');
    if (field === 'noteCreatedAt') {
      bindCardTimeInput(input, {read:readCardTime, write:value => updateDetailField(currentNodeId, field, value)});
      return;
    }
    const handler = () => updateDetailField(currentNodeId, field, input.value);
    input.addEventListener('change', handler);
    input.addEventListener('blur', handler);
    input.addEventListener('input', handler);
  });

  root.querySelector('[data-editor-id="deleteCardBtn"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = '刪除中…';
    await deleteCard(currentNodeId);
    if (document.body.contains(btn)) {
      btn.disabled = false;
      btn.textContent = '刪除卡片';
    }
  });

  bindRenderedCardLinks(root);

  root.querySelectorAll('.incoming-card-link').forEach(el => {
    const getMatchedNode = () => {
      const targetId = el.getAttribute('data-target-id') || '';
      if (!targetId || !state.nodeMap.has(targetId)) return null;
      return state.nodeMap.get(targetId);
    };
    const openLink = () => {
      const matched = getMatchedNode();
      if (!matched) return;
      selectNode(matched.id, false);
    };
    const showPreview = (event) => {
      const matched = getMatchedNode();
      if (!matched) return;
      showTooltip(event, matched);
    };
    el.addEventListener('mouseenter', showPreview);
    el.addEventListener('focus', showPreview);
    el.addEventListener('mouseleave', hideTooltip);
    el.addEventListener('blur', hideTooltip);
    el.addEventListener('click', openLink);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openLink();
      }
    });
  });
  const refresh=()=>{
    if(signal.aborted||composing)return;
    const current=state.nodeMap.get(currentNodeId);if(!current)return;
    refreshGroups?.();
    const next=editableBody(current.rawContent,current.title);
    if(next!==savedBody){
      resetHistory();savedBody=next;contentInput.value=next;hideFloatingToolbar();hideMentionPopover();savedWysiwygRange=null;
      if(!sourceMode)loadRich();
    }
    if(document.activeElement!==h1TitleInput)h1TitleInput.value=current.title;
    for(const input of root.querySelectorAll('.detail-field-input')){
      if(input===document.activeElement)continue;
      const field=input.dataset.field,value=field==='type'?current.type:field==='noteCreatedAt'?readCardTime():parseMetaValue(current.rawContent,field)||'';
      if (field === 'noteCreatedAt' && input.value !== value) input.setCustomValidity('');
      if(input.tagName==='SELECT'&&![...input.options].some(o=>o.value===value))input.add(new Option(value,value));
      input.value=value;
    }
    const derivations = root.querySelector('[data-editor-id="derivationsCard"]');
    if (derivations) renderDerivationRelations(derivations,current,state,{
      selectNode,showTooltip,hideTooltip,
    });
    const box=root.querySelector('[data-editor-id="incomingLinksCard"] .detail-content');
    const refs=(current.incoming||[]).map(id=>state.nodeMap.get(id)).filter(Boolean);
    const contexts=refs.map(ref=>{
      const keys=new Set([current.id,current.title,current.path?.split('/').pop()].filter(Boolean).map(normalizeLinkKey));
      const lines=editableBody(ref.rawContent||'',ref.title).split('\n');
      return {ref,lines:lines.map((line,index)=>({line,index})).filter(({line})=>extractInternalLinks(line).some(target=>keys.has(normalizeLinkKey(target)))).slice(0,5)};
    });
    const sig=JSON.stringify(contexts.map(({ref,lines})=>[ref.id,ref.title,lines]));
    if(box&&box.dataset.signature!==sig){
      box.dataset.signature=sig;box.replaceChildren();
      for(const {ref,lines} of contexts){
        const section=document.createElement('div');section.style.cssText='margin:8px 0;padding:6px 0;border-bottom:1px solid rgba(255,255,255,.1)';
        const link=workspaceButton('['+ref.title+']',()=>selectNode(ref.id));link.className='incoming-card-link';section.append(link);
        for(const {line,index} of lines){
          const snippet=workspaceButton(line.trim().slice(0,240),()=>{selectNode(ref.id);editorContextJump.get(ref.id)?.(index,line);});
          snippet.style.cssText='display:block;width:100%;text-align:left;white-space:normal;overflow-wrap:anywhere;margin:4px 0;font-size:12px;opacity:.85';
          section.append(snippet);
        }
        box.append(section);
      }
      if(!refs.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='目前沒有其他卡片引用。';box.append(empty);}
    }
  };
  editorContextJump.set(currentNodeId,(index,line)=>{
    if(composing)return;
    if(!sourceMode)modeBtn.click();
    const lines=contentInput.value.split('\n');
    if(lines[index]!==line)index=lines.indexOf(line);
    if(index<0)return;
    const start=lines.slice(0,index).reduce((n,value)=>n+value.length+1,0);
    contentInput.focus();contentInput.setSelectionRange(start,start+line.length);
    const height=parseFloat(getComputedStyle(contentInput).lineHeight)||20;
    contentInput.scrollTop=Math.max(0,index*height-contentInput.clientHeight/3);
  });
  editorViews.set(root,refresh);
  refresh();
  return ()=>{composing=false;sourceMode?saveSource():syncWysiwygToMarkdown();editorViews.delete(root);editorContextJump.delete(currentNodeId);lifecycle.abort();};
}
