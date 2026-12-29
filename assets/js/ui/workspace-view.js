import { renderDerivationRelations } from './derivation-relations.js';
export function workspaceButton(label,action,title=label){
  const b=document.createElement('button');b.type='button';b.textContent=label;b.title=title;b.addEventListener('click',action);return b;
}
export function renderPreviewView({els,state,node,id,raw,title,previewCache,editableBody,getTypeLabelByKey,parseMetaValue,selectNode,bindRenderedCardLinks,same,scroll}) {
  els.detailPanel.replaceChildren();
  const heading=document.createElement('h2');heading.className='map-preview-title';heading.textContent=title;
  const meta=document.createElement('div');meta.className='map-preview-meta';meta.textContent=[getTypeLabelByKey(node.type),node.group || '未分群',parseMetaValue(raw,'status')].filter(Boolean).join(' · ');
  const body=document.createElement('div');body.className='content-box map-preview-body detail-body';body.innerHTML=previewCache.get(id,editableBody(raw,title))||'<div class="empty">目前沒有卡片內容。</div>';
  const refs=document.createElement('div');refs.className='map-preview-refs';
  const label=document.createElement('h4');label.textContent='被引用';refs.append(label);
  for(const rid of node.incoming||[]){const related=state.nodeMap.get(rid);if(related)refs.append(workspaceButton(related.title,()=>selectNode(rid),'開啟卡片'));}
  if(refs.children.length===1){const e=document.createElement('div');e.className='empty';e.textContent='目前沒有其他卡片引用。';refs.append(e);}
  const derivations=document.createElement('section');derivations.className='detail-card derivation-section';
  renderDerivationRelations(derivations,node,state,{selectNode});
  els.detailPanel.append(heading,meta,body,derivations,refs);bindRenderedCardLinks(body);els.detailPanel.scrollTop=same?scroll:0;

}
export function renderWorkspaceView({workspaceBar,workspaceMenu,workspace,state,windowManager,navigateWorkspace,setWorkspaceCollapsed,renderCardPreview}){
  if(!workspaceBar)return;
  workspaceBar.replaceChildren();
  const title=document.createElement('strong');title.textContent='即時卡片預覽';
  const controls=document.createElement('div');controls.className='workspace-controls';
  const back=workspaceButton('<',()=>navigateWorkspace(-1),'上一張預覽');
  const next=workspaceButton('>',()=>navigateWorkspace(1),'下一張預覽');
  back.disabled=workspace.cursor<=0;next.disabled=workspace.cursor>=workspace.history.length-1;
  controls.append(back,next,workspaceButton('最近',()=>{workspaceMenu.hidden=!workspaceMenu.hidden;}),workspaceButton('收合',()=>setWorkspaceCollapsed(true)));
  workspaceBar.append(title,controls);
  workspaceMenu.replaceChildren();
  for(const [label,ids] of [['最近閱讀',workspace.recent],['最近編輯',workspace.edited]]){
    const heading=document.createElement('strong');heading.textContent=label;workspaceMenu.append(heading);
    for(const id of ids.slice(0,15)){const n=state.nodeMap.get(id);if(n)workspaceMenu.append(workspaceButton(n.title,()=>{workspaceMenu.hidden=true;renderCardPreview(id,true);}));}
  }
  const dock=document.getElementById('cardWindowDock');if(!dock)return;dock.replaceChildren();
  const list=[...(windowManager?.windows.values()||[])];
  const mobile=window.matchMedia('(max-width: 600px)').matches;
  if(!mobile&&list.length>1)dock.append(workspaceButton('平鋪',()=>windowManager.tile()));
  for(const w of list){
    const n=state.nodeMap.get(w.id);if(!n)continue;
    const item=workspaceButton(n.title,()=>mobile?windowManager.activate(w.id):windowManager.toggle(w.id),(w.el.hidden?'展開：':'收合：')+n.title);
    item.className='card-window-dock-item'+(w.el.hidden?' is-minimized':' is-visible');
    item.setAttribute('aria-pressed',String(mobile?w.el.classList.contains('active'):!w.el.hidden));dock.append(item);
  }
}
