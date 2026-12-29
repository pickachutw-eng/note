import { derivationSignature } from './derivation-relations.js';
export function createWorkspaceController({state,els,createRenderCache,renderMarkdown,canSync,sharedWorkspace,extractFirstMarkdownH1,editableBody,getTypeLabelByKey,parseMetaValue,bindRenderedCardLinks,handleResize,createWindowManager,mountCardEditor,renderPreviewView,refreshPreviewGroup=()=>{},renderWorkspaceView,getLayoutStorageKey,getMetadataSync}) {
let workspace={recent:[],edited:[],favorites:[],history:[],cursor:-1,active:null,windows:[]};
let workspaceBar,workspaceMenu,workspaceToggle,windowManager;
let previewId=null,previewTimer=null,previewFrame=null,restoringWorkspace=false;
const previewCache=createRenderCache(renderMarkdown);
let previewSignature=null;
function getPreviewSignature(node){return JSON.stringify([node.rawContent,node.title,node.type,node.folder,derivationSignature(node,state),(node.incoming||[]).map(id=>[id,state.nodeMap.get(id)?.title])]);}
const editorViews=new Map();let editorRefreshFrame=null;
function refreshOpenEditors(){
  if(editorRefreshFrame!==null)return;
  editorRefreshFrame=requestAnimationFrame(()=>{editorRefreshFrame=null;for(const refresh of editorViews.values())refresh();});
}
function workspaceKey(){return 'cardMapWorkspace:v2:'+getLayoutStorageKey();}
function persistWorkspace(){
  if(restoringWorkspace)return;
  if(windowManager)workspace.windows=windowManager.snapshot();
  try{localStorage.setItem(workspaceKey(),JSON.stringify(workspace));}catch(_){}
  if(canSync()){
    // Persist the shared state immediately in the local outbox; network writes are debounced.
    getMetadataSync().stage('workspace','shared',sharedWorkspace(workspace));getMetadataSync().commitStages();
  }
}
function restoreWorkspace(override=null){
  const empty={recent:[],edited:[],favorites:[],history:[],cursor:-1,active:null,windows:[]};
  restoringWorkspace=true;
  try{
    windowManager?.closeAll();
    try{workspace={...empty,...(override||JSON.parse(localStorage.getItem(workspaceKey())||localStorage.getItem('cardMapWorkspace:v1:'+getLayoutStorageKey())||'{}'))};}catch(_){workspace=empty;}
    for(const key of ['recent','edited','favorites','history'])workspace[key]=Array.isArray(workspace[key])?workspace[key].filter(id=>state.nodeMap.has(id)):[];
    const desired=workspace.active,desiredPreview=workspace.preview||desired;
    for(const r of Array.isArray(workspace.windows)?workspace.windows:[]){if(r&&state.nodeMap.has(r.id))windowManager.open(r.id,r);}
    previewId=null;
    if(state.nodeMap.has(desired)){workspace.active=desired;state.selectedNodeId=desired;}
    if(state.nodeMap.has(desiredPreview))renderCardPreview(desiredPreview,true,false);
    else {
      refreshPreviewGroup();
      if(!state.nodeMap.has(workspace.active)){workspace.active=null;state.selectedNodeId=null;}
    }
  }finally{restoringWorkspace=false;renderWorkspace();persistWorkspace();}
}
function recordWorkspaceEdit(id){
  workspace.edited=[id,...workspace.edited.filter(x=>x!==id)].slice(0,50);
  windowManager?.refreshTitle(id);persistWorkspace();
  refreshOpenEditors();if(previewId)queuePreviewRefresh();
}
function queuePreviewRefresh(){
  if(previewFrame!==null)return;
  previewFrame=requestAnimationFrame(()=>{previewFrame=null;const node=state.nodeMap.get(previewId);if(node&&getPreviewSignature(node)!==previewSignature)renderCardPreview(previewId,true,false);});
}
function renderCardPreview(id,force=false,remember=true){
  const node=state.nodeMap.get(id);if(!node)return;
  if(remember&&previewId!==id){
    workspace.recent=[id,...workspace.recent.filter(x=>x!==id)].slice(0,50);
    workspace.history=workspace.history.slice(0,workspace.cursor+1);
    if(workspace.history.at(-1)!==id)workspace.history.push(id);
    workspace.history=workspace.history.slice(-100);workspace.cursor=workspace.history.length-1;
  }
  const same=previewId===id,scroll=els.detailPanel.scrollTop;previewId=id;workspace.preview=id;persistWorkspace();
  const raw=node.rawContent||'',title=extractFirstMarkdownH1(raw)||node.title||id;
  previewSignature=getPreviewSignature(node);
  if(!same)refreshPreviewGroup();
  renderPreviewView({els,state,node,id,raw,title,previewCache,editableBody,getTypeLabelByKey,parseMetaValue,selectNode,bindRenderedCardLinks,same,scroll});renderWorkspace();
}
function renderWorkspace(){return renderWorkspaceView({workspaceBar,workspaceMenu,workspace,state,windowManager,navigateWorkspace,setWorkspaceCollapsed,renderCardPreview});}
function navigateWorkspace(delta){
  const next=workspace.cursor+delta;if(next<0||next>=workspace.history.length)return;
  workspace.cursor=next;renderCardPreview(workspace.history[next],true,false);persistWorkspace();
}
function setWorkspaceCollapsed(collapsed){
  els.detailPanel.hidden=collapsed;workspaceBar.hidden=collapsed;workspaceMenu.hidden=true;workspaceToggle.hidden=!collapsed;
  if(els.columnResizer)els.columnResizer.hidden=collapsed;
  els.app.classList.toggle('workspace-collapsed',collapsed);handleResize();refreshPreviewGroup();
}
function initWorkspace(){
  workspaceBar=document.getElementById('mapPreviewBar');workspaceMenu=document.getElementById('mapPreviewMenu');workspaceToggle=document.getElementById('mapPreviewToggle');
  workspaceToggle.addEventListener('click',()=>setWorkspaceCollapsed(false));
  windowManager=createWindowManager({layer:document.getElementById('cardWindowLayer'),mountEditor:mountCardEditor,titleFor:id=>state.nodeMap.get(id)?.title||id,
    onActivate:id=>{state.selectedNodeId=id;workspace.active=id;},
    onChange:()=>{if(!restoringWorkspace){renderWorkspace();persistWorkspace();}}});
  window.addEventListener('resize',()=>windowManager.clampAll());
  renderWorkspace();
}
const editorContextJump=new Map();
function selectNode(nodeId,openModal=false,fromHistory=false){
  if(!state.nodeMap.has(nodeId))return;
  clearTimeout(previewTimer);previewTimer=null;workspace.active=nodeId;state.selectedNodeId=nodeId;
  if(previewId!==nodeId)renderCardPreview(nodeId);
  windowManager.open(nodeId);persistWorkspace();
}
function cleanupDetail(){
  clearTimeout(previewTimer);previewTimer=null;previewId=null;previewSignature=null;previewCache.clear();refreshPreviewGroup();
  if(previewFrame!==null){cancelAnimationFrame(previewFrame);previewFrame=null;}
  const was=restoringWorkspace;restoringWorkspace=true;
  try{windowManager?.closeAll();}finally{restoringWorkspace=was;}
  renderWorkspace();
}
function renderDetail(nodeId){if(!state.nodeMap.has(nodeId))return;windowManager?.refreshTitle(nodeId);if(previewId===nodeId)queuePreviewRefresh();}


return {getPreviewSignature,refreshOpenEditors,workspaceKey,persistWorkspace,restoreWorkspace,recordWorkspaceEdit,queuePreviewRefresh,renderCardPreview,renderWorkspace,navigateWorkspace,setWorkspaceCollapsed,initWorkspace,selectNode,cleanupDetail,renderDetail,get workspace(){return workspace;},get windowManager(){return windowManager;},get previewId(){return previewId;},get previewTimer(){return previewTimer;},get previewCache(){return previewCache;},get editorViews(){return editorViews;},get editorContextJump(){return editorContextJump;},set workspace(value){workspace=value;},set previewId(value){previewId=value;refreshPreviewGroup();},set previewTimer(value){previewTimer=value;}};
}
