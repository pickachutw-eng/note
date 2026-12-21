export function renderEditorMarkup(node,root,{state,getTypeKeyByLabel,parseMetaValue,cardGroupPaths,extractFirstMarkdownH1,renderMarkdown,editableBody,escapeHtml,escapeAttr,buildOptions,DETAIL_TYPE_OPTIONS}) {
  const raw = node.rawContent || '';
  const typeKey = node.type || getTypeKeyByLabel(parseMetaValue(raw, 'type'));
  const domainRaw = cardGroupPaths(node).join('；');
  const timeRaw = parseMetaValue(raw, 'noteCreatedAt') || parseMetaValue(raw, 'createdAt') || '';
  const displayH1Title = extractFirstMarkdownH1(raw) || node.title || node.id;
  const bodyHtml = renderMarkdown(editableBody(raw,displayH1Title));
  const incomingNodes = (node.incoming || []).map(id => state.nodeMap.get(id)).filter(Boolean);
  const incomingHtml = incomingNodes.length
    ? incomingNodes.map(refNode => `<span role="button" tabindex="0" class="incoming-card-link" data-target-id="${escapeHtml(refNode.id)}">[${escapeHtml(refNode.title)}]</span>`).join(' ')
    : '<div class="empty">目前沒有其他卡片引用。</div>';

  root.innerHTML = `
    <div class="detail-title detail-controls">
      <div class="detail-h1-title">
        <input data-editor-id="detailH1TitleInput" class="detail-h1-input" value="${escapeAttr(displayH1Title)}" title="修改 H1 標題；失焦或按 Enter 後同步更新地圖與引用連結" spellcheck="false">
      </div>
    </div>

    <div data-editor-id="detailContentCard" class="detail-card" style="margin-top:0;">
      <div data-editor-id="detailContentEditorPanel" class="wysiwyg-toolbar floating" aria-hidden="true">
        <button type="button" class="wysiwyg-btn" data-wysiwyg="formatBlock" data-value="P">段落</button>
        <button type="button" class="wysiwyg-btn" data-wysiwyg="formatBlock" data-value="H2">H2</button>
        <button type="button" class="wysiwyg-btn" data-wysiwyg="formatBlock" data-value="H3">H3</button>
        <span class="wysiwyg-divider"></span>
        <button type="button" class="wysiwyg-btn" data-wysiwyg="bold">B</button>
        <button type="button" class="wysiwyg-btn" data-wysiwyg="italic"><i>I</i></button>
        <button type="button" class="wysiwyg-btn" data-wysiwyg="underline"><u>U</u></button>
        <button type="button" class="wysiwyg-btn" data-wysiwyg="insertUnorderedList">• List</button>
      </div>
      <div data-editor-id="detailContentPreview" class="content-box wysiwyg-editing" style="margin-top:0;" contenteditable="true" spellcheck="false">${bodyHtml || '<p></p>'}</div>
      <textarea data-editor-id="detailContentInput" class="card-markdown-source" hidden spellcheck="false" aria-label="Markdown 原始碼"></textarea>
      <button type="button" data-editor-id="bodyUndo" class="card-markdown-mode" title="Ctrl/Cmd+Z" disabled>復原</button>
      <button type="button" data-editor-id="bodyRedo" class="card-markdown-mode" title="Ctrl/Cmd+Shift+Z" disabled>重做</button>
      <button type="button" data-editor-id="markdownMode" class="card-markdown-mode">Markdown 原始碼</button>
    </div>

    <div data-editor-id="incomingLinksCard" class="detail-card" style="margin-top:14px;">
      <h4>被以下卡片引用</h4>
      <div class="detail-content">${incomingHtml}</div>
    </div>

    <div class="yaml-toggle-row">
      <button data-editor-id="yamlToggleBtn" type="button" class="yaml-toggle-btn collapsed" aria-expanded="false" title="隱藏／顯示欄位">
        <span class="yaml-toggle-arrow">▾</span>
      </button>
    </div>

    <div data-editor-id="yamlMetaSection" class="meta-grid yaml-meta-grid collapsed" style="grid-template-columns:repeat(2, minmax(0,1fr)); gap:8px; margin-top:8px;">
      <div class="meta-box" style="padding:8px 10px;"><div class="k" style="font-size:10px; margin-bottom:2px;">ID</div><input value="${escapeAttr(node.id)}" readonly title="ID 固定，不可修改" style="width:100%; border:0; border-bottom:1px solid rgba(255,255,255,0.08); background:transparent; color:var(--muted); font-size:12px; outline:none; padding:2px 0; cursor:default;"></div>
      <div class="meta-box" style="padding:8px 10px;"><div class="k" style="font-size:10px; margin-bottom:2px;">卡片時間</div><input class="detail-field-input" data-field="noteCreatedAt" value="${escapeAttr(timeRaw)}" placeholder="自行填寫" style="width:100%; border:0; border-bottom:1px solid rgba(255,255,255,0.14); background:transparent; color:var(--text); font-size:12px; outline:none; padding:2px 0;"></div>
      <div class="meta-box" style="padding:8px 10px;"><div class="k" style="font-size:10px; margin-bottom:2px;">群組（第一個決定配色）</div><input class="detail-field-input" data-field="groups" value="${escapeAttr(domainRaw)}" placeholder="例如 政治學/國際關係" title="斜線分層，分號分隔群組。第一個群組決定卡片顏色。" style="width:100%;color:var(--text);background:transparent;border:0;border-bottom:1px solid rgba(255,255,255,0.14);font-size:12px;"></div>
      <div class="meta-box" style="padding:8px 10px;"><div class="k" style="font-size:10px; margin-bottom:2px;">類型</div><select class="detail-field-input" data-field="type" style="width:100%; border:0; border-bottom:1px solid rgba(255,255,255,0.14); background:rgba(20,24,36,0.96); color:var(--text); font-size:12px; outline:none; padding:2px 0;">${buildOptions(DETAIL_TYPE_OPTIONS, typeKey)}</select></div>
    </div>

    <div data-editor-id="detailDangerZone" class="detail-card detail-danger-zone">
      <button data-editor-id="deleteCardBtn" type="button" class="danger">刪除卡片</button>
    </div>
  `;
return {raw,typeKey,domainRaw,timeRaw,displayH1Title,bodyHtml,incomingNodes,incomingHtml};
}
