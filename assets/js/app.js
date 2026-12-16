import { createAuthController, migrateLegacyDrafts } from './auth.js';
import { FIREBASE_CONFIG, FIREBASE_CARDS_PATH } from './config.js';
import { els } from './dom.js';
import { state } from './state.js';
import { createWindowManager } from './window-manager.js?v=1.4.4.1';
import {createMetadataSync,validPosition,validView,captureView,viewTransform,sharedWorkspace,mergeWorkspace} from './workspace-sync.js?v=1.4.4.1';
import {sameRecord,validKey,assertKey,compareWrite,moveToTrash,restoreTrash,validDraft,readLocalDrafts} from './card-recovery.js?v=1.3.7';
import {editorToMarkdown,splitFrontmatter,editableBody,replaceBody,createRenderCache,replaceMeta,safeDecode} from './markdown-editor.js?v=1.3.7';

// Group paths are stored in card frontmatter; legacy domains remain readable.
const groupPathCache = new WeakMap();
function cardGroupPaths(node) {
  const raw = node.rawContent || '';
  const legacyDomain = node.firebaseOriginal?.domain;
  const cached = groupPathCache.get(node);
  if (cached && cached.raw === raw && cached.legacyDomain === legacyDomain) return cached.paths;
  const paths = parseCardGroupPaths(node);
  groupPathCache.set(node, {raw, legacyDomain, paths});
  return paths;
}
function parseCardGroupPaths(node) {
  const raw = node.rawContent || '';
  const stored = parseMetaValue(raw, 'groups');
  if (stored) {
    try { const paths = JSON.parse(stored); if (Array.isArray(paths)) return paths.filter(p => typeof p === 'string' && p.trim()); } catch (_) {}
  }
  const legacy = parseMetaValue(raw, 'domain') || node.firebaseOriginal?.domain || '';
  return legacy && legacy !== 'firebase' && legacy !== 'root' ? [legacy] : [];
}
function buildGroupIndex(nodes = state.nodes) {
  const index = new Map();
  for (const node of nodes) {
    const paths = cardGroupPaths(node);
    const explicit = !!parseMetaValue(node.rawContent || '', 'groups');
    const configs = readGroupConfigs(node);
    for (const path of paths) {
      const parts = path.split('/');
      for (let i = 1; i <= parts.length; i++) {
        const key = parts.slice(0,i).join('/');
        if (!index.has(key)) index.set(key,{members:new Set(),primary:[],legacy:false,owner:null});
        const entry = index.get(key);
        entry.members.add(node);
        if (key === path && !explicit) entry.legacy = true;
        if (entry.owner === null && configs[key]) entry.owner = configs[key];
      }
    }
    if (paths[0]) index.get(paths[0]).primary.push(node);
  }
  return index;
}
function groupConfig(path, index = buildGroupIndex()) {
  const entry = index.get(path);
  return {color:'#6496dc',visible:path.includes('/') || !entry?.legacy,...entry?.owner};
}
const groupConfigCache = new WeakMap();
function readGroupConfigs(node) {
  const raw = node.rawContent || '';
  const cached = groupConfigCache.get(node);
  if (cached && cached.raw === raw) return {...cached.config};
  let config = {};
  try { config = JSON.parse(parseMetaValue(raw,'groupConfig')) || {}; } catch (_) {}
  groupConfigCache.set(node, {raw, config});
  return {...config};
}
function allGroupPaths(){
  return [...buildGroupIndex().keys()].sort();
}
function belongsToGroup(n,path){return cardGroupPaths(n).some(p=>p===path||p.startsWith(path+'/'));}
function editSpatialGroup(path, selected = []) {
  if(recoveryBusy)return;
  const dialog=document.createElement('dialog');
  dialog.className='recovery-dialog spatial-group-dialog';
  const heading=document.createElement('h3');heading.textContent=path?'編輯群組':'建立／加入群組';
  const form=document.createElement('form');form.method='dialog';
  const name=document.createElement('input');name.placeholder='群組名稱，例如 政治學/國際關係';name.value=path||'';name.required=true;name.setAttribute('aria-label','群組名稱');
  const list=document.createElement('datalist');list.id='spatial-group-names';for(const p of allGroupPaths()){const o=document.createElement('option');o.value=p;list.append(o);}name.setAttribute('list',list.id);
  const color=document.createElement('input');color.type='color';color.value=path?groupConfig(path).color:'#6496dc';color.setAttribute('aria-label','群組顏色');
  const actions=document.createElement('div');actions.className='spatial-group-actions';
  const button=(label,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;return b;};
  const save=document.createElement('button');save.type='submit';save.textContent='儲存';
  actions.append(button('取消',()=>dialog.close()),save);
  if(path){name.readOnly=true;actions.prepend(button('解散',()=>{if(!confirm('移除群組歸屬，不刪除卡片？'))return;for(const n of state.nodes.filter(n=>cardGroupPaths(n).includes(path)))updateDetailField(n.id,'groups',cardGroupPaths(n).filter(p=>p!==path).join('；'));dialog.close();}));}
  form.append(name,list,color,actions);dialog.append(heading,form);
  form.addEventListener('submit',event=>{
    event.preventDefault();const p=name.value.split('/').map(x=>x.trim()).filter(Boolean).join('/');
    if(!p||/[；;]/.test(p))return;
    const members=path?[...(buildGroupIndex().get(path)?.members || [])]:selected;
    if(!members.length)return;
    for(const n of members){
      if(!path)updateDetailField(n.id,'groups',[p,...cardGroupPaths(n).filter(x=>x!==p)].join('；'));
      const configs=readGroupConfigs(n);configs[p]={color:color.value,strength:0,visible:true};
      n.rawContent=setMetaValue(n.rawContent,'groupConfig',JSON.stringify(configs));scheduleFirebaseCardSave(n);
    }
    dialog.close();renderGraph();
  });
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();name.focus();
}
function renderSpatialGroups(nodes) {
  const buckets = new Map();
  const index = buildGroupIndex();
  const configs = new Map();
  const configFor = key => { if (!configs.has(key)) configs.set(key, groupConfig(key,index)); return configs.get(key); };
  for (const n of nodes) {
    const key = cardGroupPaths(n)[0];
    if (!key || !hasPosition(n) || !configFor(key).visible) continue;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(n);
  }
  const groups = [...buckets].map(([key,members]) => {
    const x = d3.min(members,n=>n.x-layoutRadius(n))-24;
    const y = d3.min(members,n=>n.y-layoutRadius(n))-38;
    return {key,members,x,y,w:d3.max(members,n=>n.x+layoutRadius(n))+24-x,h:d3.max(members,n=>n.y+layoutRadius(n))+24-y};
  });
  const sel = state.gGroups.selectAll('g.spatial-group').data(groups,d=>d.key).join(enter=>{
    const g=enter.append('g').attr('class','spatial-group');
    g.append('rect').attr('rx',18).attr('fill','rgba(100,150,220,0.08)').attr('stroke','rgba(140,180,240,0.35)').attr('pointer-events','none');
    g.append('text').attr('fill','#a9c8ef').attr('font-size',13).attr('pointer-events','none');
    return g;
  });
  sel.select('text').on('contextmenu.group',(event,d)=>{event.preventDefault();event.stopPropagation();editSpatialGroup(d.key);});
  sel.select('rect').attr('fill',d=>configFor(d.key).color+'18').attr('stroke',d=>configFor(d.key).color+'88').attr('x',d=>d.x).attr('y',d=>d.y).attr('width',d=>d.w).attr('height',d=>d.h);
  sel.select('text').attr('x',d=>d.x+12).attr('y',d=>d.y+18).text(d=>d.key).attr('pointer-events','all').style('cursor','move').on('dblclick.group', (event,d)=>{event.stopPropagation();editSpatialGroup(d.key);}).call(d3.drag()
    .on('drag',(event,d)=>{for(const n of (index.get(d.key)?.primary || [])){n.x+=event.dx;n.y+=event.dy;}state.gNodes.selectAll('g.node').attr('transform',n=>'translate('+n.x+','+n.y+')');renderSpatialGroups(nodes);})
    .on('end',(event,d)=>{saveLayout(index.get(d.key)?.primary || []);renderGraph();}));
}
function initGraph() {
      const svg = d3.select('#graphSvg');
      state.svg = svg;
      resizeGraph();

      svg.selectAll('*').remove();
      state.gRoot = svg.append('g');
      const defs = svg.append('defs');
      defs.append('marker')
        .attr('id', 'arrowhead')
        .attr('viewBox', '0 -5 10 10')
        .attr('refX', 8)
        .attr('refY', 0)
        .attr('markerWidth', 7)
        .attr('markerHeight', 7)
        .attr('orient', 'auto')
        .append('path')
        .attr('d', 'M0,-5L10,0L0,5')
        .attr('fill', 'rgba(180, 200, 255, 0.72)');
      state.gGroups = state.gRoot.append('g').attr('class','spatial-groups');
      state.gLinks = state.gRoot.append('g').attr('class', 'links');
      state.gNodes = state.gRoot.append('g').attr('class', 'nodes');
      state.gArrows = state.gRoot.append('g').attr('class', 'arrows');

      state.zoom = d3.zoom()
        .filter((event) => {
          if (event.type === 'wheel') return true;
          if (event.type === 'mousedown') return event.button === 2;
          return true;
        })
        .clickDistance(5)
        .scaleExtent([0.02, 4])
        .on('start', (event) => {
          if (event.sourceEvent?.button === 2) {
            svg.classed('pan-ready', false).classed('panning', true);
            showMinimap(true);
          }
        })
        .on('end', (event) => {
          svg.classed('panning', false);
          if (event.sourceEvent?.button === 2 || state.minimap.visible) {
            hideMinimapSoon();
          }
          if(event.sourceEvent)rememberGraphView();
        })
        .on('zoom', (event) => {
          state.gRoot.attr('transform', event.transform);
          updateMinimapViewport();
        });

      svg.call(state.zoom);
      setupGraphContextMenuNativeListeners();
      document.addEventListener('pointerdown', handleGlobalPointerDownForGraphMenu);
      document.addEventListener('contextmenu', handleGlobalContextMenuForGraphMenu, true);
      document.addEventListener('keydown', handleGlobalKeydownForGraphMenu);
      els.newCardFromMapBtn?.addEventListener('click', async () => {
        const point = state.rightClickMenu.point;
        hideGraphContextMenu();
        if (point) await createCardAtGraphPoint(point);
      });
      window.addEventListener('resize', handleResize);
    }

    function setupGraphContextMenuNativeListeners() {
      const wrap = document.getElementById('graphWrap');
      if (!wrap || wrap.dataset.contextMenuReady === '1') return;
      wrap.dataset.contextMenuReady = '1';

      const svg=state.svg.node();
      let gesture=null, suppressClick=false;
      const bounds=(start,end)=>[Math.min(start[0],end[0]),Math.min(start[1],end[1]),Math.max(start[0],end[0]),Math.max(start[1],end[1])];
      const move=event=>{
        if(!gesture||event.pointerId!==gesture.id)return;
        const p=d3.pointer(event,svg);
        if(!gesture.moved&&Math.hypot(event.clientX-gesture.clientX,event.clientY-gesture.clientY)>6){
          gesture.moved=true;
          gesture.rect=state.svg.append('rect').attr('class','graph-selection-box');
          hideTooltip();
        }
        if(gesture.moved){
          const [x,y,r,b]=bounds(gesture.start,p);
          gesture.rect.attr('x',x).attr('y',y).attr('width',r-x).attr('height',b-y);
        }
      };
      const finish=event=>{
        if(!gesture||event.pointerId!==gesture.id)return;
        if(event.type==='pointerup')move(event);
        const g=gesture;gesture=null;g.rect?.remove();
        window.removeEventListener('pointermove',move,true);
        window.removeEventListener('pointerup',finish,true);
        window.removeEventListener('pointercancel',finish,true);
        window.removeEventListener('blur',cancel);
        if(event.type==='pointercancel')return;
        if(g.moved){
          const [l,t,r,b]=bounds(g.start,d3.pointer(event,svg)),transform=d3.zoomTransform(svg);
          graphSelection.clear();
          for(const n of state.activeNodes){const [x,y]=transform.apply([n.x,n.y]);if(x>=l&&x<=r&&y>=t&&y<=b)graphSelection.add(n.id);}
          refreshGraphSelection();
          suppressClick=true;
        }else {graphSelection.clear();refreshGraphSelection();}
      };
      const cancel=()=>{if(gesture)finish({type:'pointercancel',pointerId:gesture.id});};
      svg.addEventListener('pointerdown',event=>{
        suppressClick=false;
        if(event.button!==0||event.target.closest('g.node, g.spatial-group')||gesture)return;
        event.preventDefault();event.stopPropagation();hideGraphContextMenu();
        gesture={id:event.pointerId,start:d3.pointer(event,svg),clientX:event.clientX,clientY:event.clientY,point:getGraphPointFromClient(event),moved:false,rect:null};
        window.addEventListener('pointermove',move,true);
        window.addEventListener('pointerup',finish,true);
        window.addEventListener('pointercancel',finish,true);
        window.addEventListener('blur',cancel);
      },true);
      let rightStart=null;
      svg.addEventListener('pointerdown',event=>{if(event.button===2&&!event.target.closest('g.spatial-group'))rightStart={id:event.pointerId,x:event.clientX,y:event.clientY,point:getGraphPointFromClient(event),moved:false};},true);
      window.addEventListener('pointermove',event=>{if(rightStart&&event.pointerId===rightStart.id&&Math.hypot(event.clientX-rightStart.x,event.clientY-rightStart.y)>6)rightStart.moved=true;},true);
      window.addEventListener('pointerup',event=>{if(!rightStart||event.pointerId!==rightStart.id||event.button!==2)return;const g=rightStart;rightStart=null;if(!g.moved&&Math.hypot(event.clientX-g.x,event.clientY-g.y)<=6&&svg.contains(event.target))showGraphContextMenu(event,g.point);},true);
      window.addEventListener('pointercancel',event=>{if(rightStart?.id===event.pointerId)rightStart=null;},true);
      window.addEventListener('blur',()=>{rightStart=null;});
      svg.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();});
      svg.addEventListener('click',event=>{
        if(suppressClick){suppressClick=false;event.preventDefault();event.stopImmediatePropagation();return;}
        if(event.button===0&&!event.target.closest('g.node, g.spatial-group')){graphSelection.clear();refreshGraphSelection();}
      },true);
    }

    function getGraphPointFromClient(event) {
      const svgNode = state.svg?.node?.();
      if (!svgNode) return { x: state.width / 2, y: state.height / 2 };
      const rect = svgNode.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      return screenToGraphPoint(x, y);
    }

    function screenToGraphPoint(x, y) {
      const transform = d3.zoomTransform(state.svg.node());
      const [gx, gy] = transform.invert([x, y]);
      return { x: gx, y: gy };
    }

    function showGraphContextMenu(event, graphPoint) {
      if (!els.graphContextMenu || !els.newCardFromMapBtn) return;
      const wrap = document.getElementById('graphWrap');
      const rect = wrap.getBoundingClientRect();
      const menu = els.graphContextMenu;
      let groupButton = menu.querySelector('[data-create-group]');
      if (!groupButton) {
        groupButton = document.createElement('button');
        groupButton.type = 'button';
        groupButton.dataset.createGroup = '1';
        groupButton.textContent = '建立／加入群組';
        groupButton.addEventListener('click', () => {
          hideGraphContextMenu();
          if (recoveryBusy || !graphSelection.size) return;
          const name = prompt('群組路徑（例如 政治學/國際關係）');
          if (!name) return;
          const path = name.split('/').map(x=>x.trim()).filter(Boolean).join('/');
          if (!path || /[；;]/.test(path)) return;
          const selected = [...graphSelection].map(id=>state.nodeMap.get(id)).filter(Boolean);
          for (const n of selected) updateDetailField(n.id,'groups',[path,...cardGroupPaths(n).filter(p=>p!==path)].join('；'));
        });
        menu.append(groupButton);
      }
      groupButton.hidden = !graphSelection.size;
      menu.classList.remove('hidden');
      menu.setAttribute('aria-hidden', 'false');
      const menuW = menu.offsetWidth || 132;
      const menuH = menu.offsetHeight || 46;
      const left = Math.min(Math.max(event.clientX - rect.left, 8), Math.max(8, rect.width - menuW - 8));
      const top = Math.min(Math.max(event.clientY - rect.top, 8), Math.max(8, rect.height - menuH - 8));
      menu.style.left = left + 'px';
      menu.style.top = top + 'px';
      state.rightClickMenu.point = graphPoint;
    }

    function hideGraphContextMenu() {
      if (!els.graphContextMenu) return;
      els.graphContextMenu.classList.add('hidden');
      els.graphContextMenu.setAttribute('aria-hidden', 'true');
    }

    function handleGlobalPointerDownForGraphMenu(event) {
      if (!els.graphContextMenu || els.graphContextMenu.classList.contains('hidden')) return;
      if (els.graphContextMenu.contains(event.target)) return;
      hideGraphContextMenu();
    }

    function handleGlobalContextMenuForGraphMenu(event) {
      if (!els.graphContextMenu || els.graphContextMenu.classList.contains('hidden')) return;
      if (els.graphContextMenu.contains(event.target)) return;
      if (document.getElementById('graphWrap')?.contains(event.target)) return;
      hideGraphContextMenu();
    }

    function handleGlobalKeydownForGraphMenu(event) {
      if (event.key === 'Escape') hideGraphContextMenu();
    }

    function handleResize() {
      resizeGraph();
      scheduleDetailContentHeightAdjust();
    }

    function resizeGraph() {
      const wrap = document.getElementById('graphWrap');
      state.width = wrap.clientWidth;
      state.height = wrap.clientHeight;
      state.svg.attr('viewBox', `0 0 ${state.width} ${state.height}`);
    }

    function normalizeTitle(str = '') {
      return str.trim().replace(/\.md$/i, '').replace(/^#\s+/, '').trim();
    }

    
    function normalizeLinkKey(str = '') {
      return normalizeTitle(str).toLowerCase();
    }

function extractFirstMarkdownH1(content) {
      const normalized = String(content || '').replace(/\r\n?/g, '\n');
      if (!normalized.trim()) return '';
      const withoutLeadingYaml = normalized.replace(/^---[\s\S]*?---\s*/m, '');
      const fromWhole = withoutLeadingYaml.match(/^#(?!#)\s+(.+?)\s*#?\s*$/m);
      if (fromWhole) return normalizeTitle(fromWhole[1]);
      const body = getBodyAfterMeta(normalized).trim();
      const fromBody = body.match(/^#(?!#)\s+(.+?)\s*#?\s*$/m);
      if (fromBody) return normalizeTitle(fromBody[1]);
      return '';
    }

    function extractTitle(content, fallbackName) {
      // 地圖節點標題一律以 Markdown 內容中的第一個 H1（# 標題）為準；
      // 不讀取 YAML / Firebase 的 title、name、cardTitle 欄位。
      return extractFirstMarkdownH1(content) || normalizeTitle(fallbackName);
    }

    function extractCardId(content, fallbackId) {
      const fmId = content.match(/^---[\s\S]*?\bid:\s*(.+?)\s*$/m);
      if (fmId) {
        return fmId[1].replace(/^['"]|['"]$/g, '').trim();
      }
      return normalizeTitle(fallbackId);
    }

    function extractTags(content) {
      const frontmatterTags = content.match(/^---[\s\S]*?\btags:\s*([^\n]+)$/m);
      const tags = new Set();
      if (frontmatterTags) {
        frontmatterTags[1]
          .replace(/[\[\]]/g, '')
          .split(',')
          .map(t => t.trim())
          .filter(Boolean)
          .forEach(t => tags.add(t.replace(/^#/, '')));
      }
      const inline = content.match(/(^|\s)#([\p{L}0-9_\-\/]+)/gu) || [];
      inline.forEach(m => tags.add(m.trim().replace(/^#/, '')));
      return [...tags];
    }

    function extractInternalLinks(content) {
      // 支援三種格式：
      // 1. [卡片名稱](./卡片名稱.md)
      // 2. [卡片名稱.md]
      // 3. 舊格式 [[卡片名稱]]
      const text = String(content || '');
      const links = [];

      const markdownLinkMatches = [...text.matchAll(/\[([^\[\]\n]+)\]\((<?[^()\n]+?\.md(?:#[^()\n]*?)?>?)(?:\s+"[^"\n]*")?\)/gi)];
      markdownLinkMatches.forEach(m => {
        const href = String(m[2] || '').replace(/^<|>$/g,'').replace(/\\([()])/g, '$1').split('#')[0].trim();
        const fileName = href.split('/').pop() || '';
        const value = normalizeTitle(safeDecode(fileName));
        if (value) links.push(value);
      });

      const directMdMatches = [...text.matchAll(/\[([^\[\]\n]+?\.md)\]/gi)];
      directMdMatches.forEach(m => {
        const fileName = String(m[1] || '').split('/').pop() || '';
        const value = normalizeTitle(safeDecode(fileName));
        if (value) links.push(value);
      });

      const legacyMatches = [...text.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g)];
      legacyMatches.forEach(m => {
        const value = normalizeTitle(m[1]);
        if (value) links.push(value);
      });

      return [...new Set(links.filter(Boolean))];
    }

    function getBodyAfterMeta(content){return splitFrontmatter(content).body.trim();}
    function stripLeadingTitleHeading(content,title){return editableBody(String(content||'').trim(),title).trim();}

    function parseMetaValue(content,key){
      const {meta}=splitFrontmatter(content);
      if(!meta)return '';
      const line=meta.split('\n').find(line=>new RegExp('^'+escapeRegExp(key)+'[ \t]*:','i').test(line));
      return line?line.slice(line.indexOf(':')+1).trim().replace(/^['"]|['"]$/g,''):'';
    }

    function stripFrontmatter(content) {
      return content.replace(/^---[\s\S]*?---\n?/, '').trim();
    }


function parseCardType(content) {
  const normalized = String(content || '').replace(/\r\n?/g, '\n');

  // 你的卡片格式不是 YAML frontmatter，而是：
  // 標題
  //
  // type: 資料卡
  // ...
  // ---
  // 正文
  // 所以這裡直接讀取第一個 --- 之前的 metadata 區塊
  const metaBlock = normalized.includes('\n---')
    ? normalized.split('\n---')[0]
    : normalized.split(/\n#{1,6}\s+/).slice(0, 1)[0] || normalized;

  const typeLine = metaBlock
    .split('\n')
    .map(line => line.trim())
    .find(line => /^type\s*:/i.test(line));

  if (!typeLine) return 'concept';

  const raw = typeLine.replace(/^type\s*:/i, '').trim().replace(/^['"]|['"]$/g, '');

  if (raw === '概念卡') return 'concept';
  if (raw === '資料卡') return 'source';
  if (raw === '問題卡') return 'question';
  if (raw === '判斷卡') return 'judgment';

  return 'concept';
}

function getVisibleLinks(links, nodeMap) {
  // 只有問題卡隱藏連線；其他卡片照常顯示由 [[其他卡片]] 建立的連線
  return links.filter(link => {
    const s = nodeMap.get(sourceId(link));
    const t = nodeMap.get(targetId(link));
    return s?.type !== 'question' && t?.type !== 'question';
  });
}

function getAllNeighborCount(node) {
  return (node.neighbors && node.neighbors.size) ? node.neighbors.size : (node.refCount || 0) + (node.citeCount || 0);
}

function getNodeRadiusByType(node) {
  const degree = getAllNeighborCount(node);

  if (node.type === 'judgment') {
    // 用明確級距拉開差異，避免多連線判斷卡仍然看起來差不多大
    if (degree >= 12) return 42;
    if (degree >= 9) return 36;
    if (degree >= 6) return 30;
    if (degree >= 4) return 24;
    if (degree >= 2) return 18;
    return 14;
  }

  switch (node.type) {
    case 'concept':
      return 20 + Math.min(16, degree * 1.4);
    case 'question':
      return 15 + Math.min(12, degree * 1.1);
    case 'source':
      // 資料卡維持較輕的視覺權重，但放大到足以穩定顯示標題。
      if (degree >= 12) return 28;
      if (degree >= 9) return 25;
      if (degree >= 6) return 22;
      if (degree >= 4) return 19;
      if (degree >= 2) return 16;
      return 14;
    default:
      return 12 + Math.min(14, degree * 1.2);
  }
}

function getNodeStrokeWidth(node) {
  if (node.type === 'judgment') return 3.2;
  if (node.type === 'question') return 2.2;
  if (node.type === 'source') return 1;
  return 1.4;
}

function getNodeOpacity(node) {
  if (node.type === 'source') return 0.58;
  return 1;
}

function getNodeSymbolPath(node) {
  const r = getNodeRadiusByType(node);
  if (node.type === 'question') {
    return `M 0 ${-r} L ${r} 0 L 0 ${r} L ${-r} 0 Z`;
  }
  if (node.type === 'judgment') {
    return `M ${-r} ${-r} L ${r} ${-r} L ${r} ${r} L ${-r} ${r} Z`;
  }
  return null;
}

function applyTypeDynamics(nodes) {
  for (const node of nodes) {
    if (node.type === 'concept') {
      node.vx = Math.max(-4, Math.min(4, (node.vx || 0) * 1.012));
      node.vy = Math.max(-4, Math.min(4, (node.vy || 0) * 1.012));
    }
  }
}

function createConceptRepelForce() {
  let nodes = [];
  function force(alpha) {
    const points = nodes.filter(n => n.type === 'concept').map((node, index) => ({
      node, index, x: node.x || 0, y: node.y || 0, radius: getNodeRadiusByType(node)
    }));
    const maxRadius = points.reduce((max,p) => Math.max(max,p.radius),0);
    const tree = d3.quadtree(points, p => p.x, p => p.y);
    for (const a of points) {
      const reach = a.radius + maxRadius + 70;
      tree.visit((quad,x0,y0,x1,y1) => {
        if (x0 > a.x+reach || x1 < a.x-reach || y0 > a.y+reach || y1 < a.y-reach) return true;
        if (!quad.length) {
          for (let leaf = quad; leaf; leaf = leaf.next) {
            const b = leaf.data;
            if (b.index <= a.index) continue;
            let dx = b.x-a.x, dy = b.y-a.y;
            if (!dx && !dy) { dx = 0.005; dy = 0.005; }
            const target = a.radius+b.radius+70;
            const dist2 = dx*dx+dy*dy;
            if (dist2 >= target*target) continue;
            const dist = Math.sqrt(dist2);
            const strength = (target-dist)/target*0.22*alpha;
            const vx = dx/dist*strength, vy = dy/dist*strength;
            b.node.vx += vx; b.node.vy += vy;
            a.node.vx -= vx; a.node.vy -= vy;
          }
        }
        return false;
      });
    }
  }
  force.initialize = _ => { nodes = _ || []; };
  return force;
}

let firebaseLayoutKey = 'cardMapLayout:v1:firebase:' + FIREBASE_CONFIG.databaseURL + '/' + FIREBASE_CARDS_PATH;
let layoutStorageKey = firebaseLayoutKey;
let firebaseLibraryLoaded=false,recoveryBusy=false;
let metadataSync=null,syncApplying=false,syncBusy=false,syncSuspended=false,syncWorkspaceTimer=null;
const syncPath=String(FIREBASE_CARDS_PATH).replace(/\/+$/,'')+'_sync/v1';
let syncStorageKey='cardMapSync:v1:'+firebaseLayoutKey;
const localViewKey=()=>layoutStorageKey+':view';
const bookmarkKey=()=>layoutStorageKey+':bookmarks';
function canSync(){return firebaseLibraryLoaded&&layoutStorageKey===firebaseLayoutKey&&!syncApplying&&!syncSuspended&&metadataSync?.status().enabled;}

let layoutCacheKey = null, layoutCacheRaw = null, layoutCache = null;
function readLayout() {
  if (!layoutStorageKey) return new Map();
  try {
    const raw = localStorage.getItem(layoutStorageKey) || '{}';
    if (layoutCacheKey !== layoutStorageKey || layoutCacheRaw !== raw || !layoutCache) {
      layoutCache = new Map(Object.entries(JSON.parse(raw)));
      layoutCacheKey = layoutStorageKey;
      layoutCacheRaw = raw;
    }
    return layoutCache;
  } catch (error) {
    return new Map();
  }
}

function layoutId(node) {
  return layoutStorageKey === firebaseLayoutKey
    ? node.firebaseKey
    : node.id;
}

function saveLayout(nodes, removedNode = null) {
  if (!layoutStorageKey) return;
  try {
    const positions = readLayout();
    if (removedNode) positions.delete(layoutId(removedNode));
    for (const node of nodes) {
      if (hasPosition(node)) positions.set(layoutId(node), [node.x, node.y]);
    }
    const raw = JSON.stringify(Object.fromEntries(positions));
    localStorage.setItem(layoutStorageKey, raw);
    layoutCacheKey = layoutStorageKey;
    layoutCacheRaw = raw;
    layoutCache = positions;
  } catch (error) {
    console.warn('無法儲存卡片地圖位置', error);
  }
  if(canSync()){
    if(removedNode)metadataSync.stage('positions',String(layoutId(removedNode)),null);
    for(const node of nodes)if(hasPosition(node))metadataSync.stage('positions',String(layoutId(node)),[node.x,node.y]);
    metadataSync.commitStages();
  }
}

function hasPosition(node) {
  return Number.isFinite(node.x) && Number.isFinite(node.y);
}

function layoutRadius(node) {
  const scale = node.type === 'concept' ? state.force.collisionScale * 1.25 : state.force.collisionScale;
  return getNodeRadius(node) * scale;
}

function arrangeWholeGraph() {
  const nodes = state.nodes;
  if (!nodes.length) return;

  const idMap = new Map(nodes.map(node => [node.id, node]));
  const links = resolveLinksToActiveNodes(state.links, idMap);
  for (const node of nodes) {
    node.vx = 0;
    node.vy = 0;
  }

  const simulation = d3.forceSimulation(nodes).stop()
    .velocityDecay(0.24)
    .force('link', d3.forceLink(links).id(d => d.id).distance(state.force.linkDistance).strength(0.32))
    .force('charge', d3.forceManyBody().strength(node => {
      if (node.type === 'concept') return state.force.charge * 1.35;
      if (node.type === 'source') return state.force.charge * 0.55;
      return state.force.charge;
    }))
    .force('center', d3.forceCenter(state.width / 2, state.height / 2).strength(state.force.centerStrength))
    .force('collision', d3.forceCollide().radius(layoutRadius))
    .force('conceptRepel', createConceptRepelForce())
    ;

  simulation.alphaDecay(1 - Math.pow(simulation.alphaMin(), 1 / 100));
  for (let tick = 0; tick < 100; tick += 1) {
    simulation.tick();
    applyTypeDynamics(nodes);
  }
  saveLayout(nodes);
}

function arrangeLocalGraph(node, { isNew = false, addedLinks = [], affectedLinks = [] } = {}) {
  const origin = { x: node.x, y: node.y };
  const nearby = [node];
  const fixed = [];
  const localRadius = Math.max(180, layoutRadius(node) + 100);
  const affectedIds = new Set(affectedLinks);
  for (const other of state.nodes) {
    if (other === node || !hasPosition(other)) continue;
    const distance = Math.hypot(other.x - origin.x, other.y - origin.y);
    if (distance <= localRadius && (distance <= 120 || affectedIds.has(other.id))) {
      nearby.push(other);
    } else if (distance <= localRadius + layoutRadius(other) + 160) {
      fixed.push(other);
    }
  }

  const points = nearby.map(card => ({
    card, x: card.x, y: card.y, startX: card.x, startY: card.y,
    radius: layoutRadius(card), limit: isNew && card === node ? 96 : 24,
  }));
  const obstacles = fixed.map(card => ({ card, x: card.x, y: card.y, radius: layoutRadius(card) }));
  const move = (point, dx, dy) => {
    const x = point.x + dx - point.startX;
    const y = point.y + dy - point.startY;
    const scale = Math.min(1, point.limit / (Math.hypot(x, y) || 1));
    point.x = point.startX + x * scale;
    point.y = point.startY + y * scale;
  };

  const related = addedLinks.map(id => state.nodeMap.get(id)).filter(card => card && hasPosition(card));
  if (related.length) {
    const dx = related.reduce((sum, card) => sum + card.x - origin.x, 0) / related.length;
    const dy = related.reduce((sum, card) => sum + card.y - origin.y, 0) / related.length;
    const distance = Math.hypot(dx, dy);
    if (distance > state.force.linkDistance) {
      const step = Math.min(12, distance - state.force.linkDistance) / distance;
      move(points[0], dx * step, dy * step);
    }
  }

  for (let pass = 0; pass < 8; pass += 1) {
    points.forEach((point, index) => {
      const separate = (other, movable) => {
        let dx = point.x - other.x;
        let dy = point.y - other.y;
        const distance = Math.hypot(dx, dy);
        const overlap = point.radius + other.radius - distance;
        if (overlap <= 0) return;
        if (distance === 0) {
          const angle = getStableAngleFromId(point.card.id + ':' + other.card.id);
          dx = Math.cos(angle);
          dy = Math.sin(angle);
        }
        const share = movable ? 0.5 : 1;
        const step = overlap * share / (distance || 1);
        move(point, dx * step, dy * step);
        if (movable) move(other, -dx * step, -dy * step);
      };
      for (let next = index + 1; next < points.length; next += 1) separate(points[next], true);
      for (const obstacle of obstacles) separate(obstacle, false);
    });
  }

  const changed = [];
  for (const point of points) {
    if (point.card === node || Math.hypot(point.x - point.startX, point.y - point.startY) > 0.001) {
      point.card.x = point.x;
      point.card.y = point.y;
      changed.push(point.card);
    }
  }
  saveLayout(changed);
}

function restoreGraphLayout() {
  const saved = readLayout();
  for (const node of state.nodes) {
    const position = saved.get(layoutId(node));
    if (Array.isArray(position) && position.length === 2 && position.every(Number.isFinite)) {
      [node.x, node.y] = position;
    }
  }

  if (!state.nodes.some(hasPosition)) {
    arrangeWholeGraph();
    return;
  }

  for (const node of state.nodes) {
    if (hasPosition(node)) continue;
    const neighbors = [...node.neighbors].map(id => state.nodeMap.get(id)).filter(card => card && hasPosition(card));
    const center = neighbors.length ? neighbors : state.nodes.filter(hasPosition);
    const x = center.reduce((sum, card) => sum + card.x, 0) / center.length;
    const y = center.reduce((sum, card) => sum + card.y, 0) / center.length;
    const angle = getStableAngleFromId(node.id);
    node.x = x + Math.cos(angle) * state.force.linkDistance;
    node.y = y + Math.sin(angle) * state.force.linkDistance;
    arrangeLocalGraph(node, { isNew: true });
  }
}

function parseCards(files, storageKey) {
  layoutStorageKey = storageKey;
  graphSelection.clear();graphMoveHistory.length=0;
  const rawCards = files.map(file => {
    const relPath = file.webkitRelativePath || file.name;
    const folder = relPath.includes('/') ? relPath.split('/').slice(0, -1).join('/') : 'root';
    const title = extractTitle(file.content, file.name);
    const cardId = extractCardId(file.content, file.name);
    const tags = extractTags(file.content);
    const links = extractInternalLinks(file.content);
    const rawContent = file.content;
    const content = getBodyAfterMeta(file.content);
    const type = parseCardType(file.content);
    return {
      id: cardId,
      title,
      folder,
      path: relPath,
      firebaseKey: file.firebaseKey || cardId,
      firebaseOriginal: file.firebaseOriginal || null,
      done:parseMetaValue(rawContent,'status')==='已確認',
      tags,
      rawContent,
      content,
      type,
      links,
      citeCount: 0,
      refCount: links.length,
      neighbors: new Set(),
      incoming: new Set(),
      outgoing: new Set(),
    };
  });

  const aliasToId = buildAliasIndex(rawCards);

  const cardIdSet = new Set(rawCards.map(c => c.id));
  const nodeMap = new Map(rawCards.map(c => [c.id, c]));
  const links = [];

  rawCards.forEach(card => {
    card.links.forEach(targetTitle => {
      const targetId = aliasToId.get(normalizeLinkKey(targetTitle));
      if (!targetId || !cardIdSet.has(targetId) || targetId === card.id) return;
      links.push({ source: card.id, target: targetId, kind: 'internal' });
      nodeMap.get(card.id).neighbors.add(targetId);
      nodeMap.get(card.id).outgoing.add(targetId);
      nodeMap.get(targetId).neighbors.add(card.id);
      nodeMap.get(targetId).incoming.add(card.id);
      nodeMap.get(targetId).citeCount += 1;
    });
  });

  rawCards.forEach(card => {
    card.incoming = Array.from(card.incoming || []);
    card.outgoing = Array.from(card.outgoing || []);
    card.group = computeGroup(card, state.groupMode);
  });

  state.rawCards = rawCards;
  state.nodes = rawCards;
  state.links = dedupeLinks(links);
  state.visibleLinks = getVisibleLinks(state.links, nodeMap);
  state.nodeMap = nodeMap;
  refreshExactCardIndex();
  state.selectedNodeId = null;
  state.centerNodeId = null;
  state.localGraphRootId = null;
  state.currentMode = 'global';

  restoreGraphLayout();
  applyFiltersAndRender();
  updateStats();
  if (state.selectedNodeId) renderDetail(state.selectedNodeId);
}

function dedupeLinks(links) {
      const seen = new Set();
      return links.filter(link => {
        const key = `${link.source}=>${link.target}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }

    function computeGroup(node, mode) {
      if (mode === 'folder') return node.folder || 'root';
      if (mode === 'tag') return node.tags[0] || '未標籤';
      return '全部';
    }

    function updateGroups() {
      state.nodes.forEach(node => {
        node.group = computeGroup(node, state.groupMode);
      });
    }

    function updateStats() {
      const groups = new Set(state.nodes.map(n => n.group));
      els.statNodes.textContent = String(state.nodes.length);
      els.statLinks.textContent = String((state.visibleLinks || state.links).length);
      els.statGroups.textContent = String(groups.size);
    }

    function getNodeRadius(node) {
      return getNodeRadiusByType(node);
    }

    function getNodeColor(node) {
      if (state.groupMode === 'none') return 'var(--node)';
      return state.colorScale(node.group);
    }

    function buildLocalGraph(rootId, depth = 1) {
      if (!rootId || !state.nodeMap.has(rootId)) return { nodes: state.nodes, links: state.links };
      const visited = new Set([rootId]);
      const queue = [{ id: rootId, d: 0 }];
      while (queue.length) {
        const { id, d } = queue.shift();
        if (d >= depth) continue;
        const node = state.nodeMap.get(id);
        node.neighbors.forEach(nextId => {
          if (!visited.has(nextId)) {
            visited.add(nextId);
            queue.push({ id: nextId, d: d + 1 });
          }
        });
      }
      const nodes = state.nodes.filter(n => visited.has(n.id));
      const links = state.links.filter(l => visited.has(sourceId(l)) && visited.has(targetId(l)));
      return { nodes, links };
    }

    function sourceId(link) {
      return typeof link.source === 'object' ? link.source.id : link.source;
    }

    function targetId(link) {
      return typeof link.target === 'object' ? link.target.id : link.target;
    }

    let exactCardIndex = new Map();
    function refreshExactCardIndex() {
      exactCardIndex = new Map();
      linkAliasIndex = buildAliasIndex(state.nodes);
      for (const node of state.nodes) {
        for (const key of [node.id, node.title]) if (!exactCardIndex.has(key)) exactCardIndex.set(key, node);
      }
    }
    function resolveInternalCardTarget(target) {
      const raw = String(target || '').trim();
      if (!raw) return null;
      const clean = raw.replace(/^\[\[|\]\]$/g, '').split('#')[0].trim();
      if (!clean) return null;

      return exactCardIndex.get(clean) || null;
    }

    function buildDisplayLinks(visibleLinks, isLocalMode) {
      const pairMap = new Map();
      const display = [];

      visibleLinks.forEach(link => {
        const s = sourceId(link);
        const t = targetId(link);
        const key = `${s}=>${t}`;
        const reverseKey = `${t}=>${s}`;

        if (pairMap.has(reverseKey)) {
          const prev = pairMap.get(reverseKey);
          prev.mutual = true;
          prev.showArrow = false;
          pairMap.delete(reverseKey);
          return;
        }

        const item = { ...link, mutual: false, showArrow: true, key };
        pairMap.set(key, item);
        display.push(item);
      });

      return display;
    }

    function getLinkEndpoints(d) {
      const sx = Number(d.source.x || 0);
      const sy = Number(d.source.y || 0);
      const tx = Number(d.target.x || 0);
      const ty = Number(d.target.y || 0);
      const dx = tx - sx;
      const dy = ty - sy;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const sourcePad = getNodeRadius(d.source) + 2;
      const targetPad = getNodeRadius(d.target) + (d.showArrow && !d.mutual ? 2 : 3);
      return {
        x1: sx + ux * sourcePad,
        y1: sy + uy * sourcePad,
        x2: tx - ux * targetPad,
        y2: ty - uy * targetPad,
      };
    }

    function getArrowPoints(d) {
      const tx = Number(d.target.x || 0);
      const ty = Number(d.target.y || 0);
      const sx = Number(d.source.x || 0);
      const sy = Number(d.source.y || 0);
      const dx = tx - sx;
      const dy = ty - sy;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const px = -uy;
      const py = ux;
      const r = getNodeRadius(d.target);
      const tipX = tx - ux * r;
      const tipY = ty - uy * r;
      const arrowLen = 9;
      const arrowWidth = 4.5;
      const baseX = tipX - ux * arrowLen;
      const baseY = tipY - uy * arrowLen;
      const leftX = baseX + px * arrowWidth;
      const leftY = baseY + py * arrowWidth;
      const rightX = baseX - px * arrowWidth;
      const rightY = baseY - py * arrowWidth;
      return `${tipX},${tipY} ${leftX},${leftY} ${rightX},${rightY}`;
    }

    function applyFiltersAndRender() {
      updateGroups();
      let baseNodes = state.nodes;
      let baseLinks = state.links;

      if (state.currentMode === 'local' && state.localGraphRootId) {
        const depth = Number(els.localDepth.value);
        const local = buildLocalGraph(state.localGraphRootId, depth);
        baseNodes = local.nodes;
        baseLinks = local.links;
      }

      const q = state.searchQuery.trim().toLowerCase();
      let finalNodes = baseNodes;
      let finalLinks = baseLinks;
      let finalVisibleLinks = getVisibleLinks(baseLinks, state.nodeMap);

      if (q && state.filterMode === 'filter') {
        const matchedIds = new Set();
        baseNodes.forEach(node => {
          if (matchesQuery(node, q)) {
            matchedIds.add(node.id);
            node.neighbors.forEach(n => matchedIds.add(n));
          }
        });
        finalNodes = baseNodes.filter(n => matchedIds.has(n.id));
        finalLinks = baseLinks.filter(l => matchedIds.has(sourceId(l)) && matchedIds.has(targetId(l)));
        finalVisibleLinks = getVisibleLinks(finalLinks, state.nodeMap);
      }

      // 保留原始 node 物件，讓全域圖計算出的 x/y 座標可被鄰近網路沿用。
      state.activeNodes = finalNodes;
      state.activeLinks = finalLinks;
      state.activeVisibleLinkKeys = new Set(finalVisibleLinks.map(l => `${sourceId(l)}=>${targetId(l)}`));

      renderGraph();
      if (state.minimap.visible) {
        captureGlobalSnapshot();
        renderMinimapSnapshot();
      }
      updateModeChip();
      updateCenterChip();
    }

    const searchCache = new WeakMap();
    function matchesQuery(node, q) {
      const tags = (node.tags || []).join(' ');
      let cached = searchCache.get(node);
      if (!cached || cached.title !== node.title || cached.content !== node.content || cached.folder !== node.folder || cached.tags !== tags) {
        cached = {title:node.title, content:node.content, folder:node.folder, tags, text:[node.title,node.content,node.folder,tags].join(' ').toLowerCase()};
        searchCache.set(node,cached);
      }
      return cached.text.includes(q)||cardGroupPaths(node).some(p=>p.toLowerCase().includes(q));
    }

    function nodeIsHighlighted(node) {
      if (!state.searchQuery.trim()) return true;
      return matchesQuery(node, state.searchQuery.trim().toLowerCase());
    }

    function resolveLinksToActiveNodes(links, activeNodeMap) {
      return links
        .map(link => {
          const s = activeNodeMap.get(sourceId(link));
          const t = activeNodeMap.get(targetId(link));
          if (!s || !t) return null;
          return { ...link, source: s, target: t };
        })
        .filter(Boolean);
    }

    const graphSelection = new Set();
    const graphMoveHistory = [];
    function refreshGraphSelection() {
      state.gNodes.selectAll('g.node').classed('multi-selected',d=>graphSelection.has(d.id));
    }
    function undoGraphMove() {
      const entry=graphMoveHistory.pop(); if(!entry || entry.key!==layoutStorageKey)return;
      const changed=[];
      for(const [id,x,y] of entry.positions){const n=state.nodeMap.get(id);if(n){n.x=x;n.y=y;changed.push(n);}}
      saveLayout(changed);renderGraph();
      if(state.minimap.visible){captureGlobalSnapshot();renderMinimapSnapshot();}
    }
    function initGraphTools() {
      refreshGraphSelection();
      document.addEventListener('keydown',e=>{if(e.key==='Escape'){graphSelection.clear();refreshGraphSelection();}});
    }

    function renderGraph() {
      const nodes = state.activeNodes;
      const links = state.activeLinks;
      const activeNodeMap = new Map(nodes.map(n => [n.id, n]));
      const visibleLinks = getVisibleLinks(links, state.nodeMap)
        .filter(l => activeNodeMap.has(sourceId(l)) && activeNodeMap.has(targetId(l)));
      const resolvedVisibleLinks = resolveLinksToActiveNodes(visibleLinks, activeNodeMap);
      const displayLinks = buildDisplayLinks(resolvedVisibleLinks, state.currentMode === 'local');
      const linkSel = state.gLinks
        .selectAll('line.link-line')
        .data(displayLinks, d => d.key || `${sourceId(d)}=>${targetId(d)}`)
        .join('line')
        .attr('class', 'link-line')
        .attr('stroke-width', d => d.mutual ? 3.4 : 1.8)
        .attr('marker-end', null);

      const arrowSel = state.gArrows
        .selectAll('polygon.arrowhead-shape')
        .data(displayLinks.filter(d => d.showArrow && !d.mutual), d => d.key || `${sourceId(d)}=>${targetId(d)}`)
        .join('polygon')
        .attr('class', 'arrowhead-shape');

      const nodeSel = state.gNodes
        .selectAll('g.node')
        .data(nodes, d => d.id)
        .join(enter => {
          const g = enter.append('g').attr('class', 'node');
          g.append('path').attr('class', 'node-shape');
          g.append('text').attr('class', 'node-label').attr('dy', 4).attr('text-anchor', 'middle');
          return g;
        });

      let dragFrame = 0;
      const movedNodes = new Set();
      const flushDrag = () => {
        dragFrame = 0;
        const incident = d => movedNodes.has(sourceId(d)) || movedNodes.has(targetId(d));
        nodeSel.filter(d => movedNodes.has(d.id)).attr('transform', d => `translate(${d.x},${d.y})`);
        linkSel.filter(incident).each(function(d) {
          const p = getLinkEndpoints(d);
          d3.select(this).attr('x1',p.x1).attr('y1',p.y1).attr('x2',p.x2).attr('y2',p.y2);
        });
        arrowSel.filter(incident).attr('points', getArrowPoints);
        renderSpatialGroups(nodes);
        movedNodes.clear();
      };
      let dragGroup = [];
      nodeSel.call(d3.drag()
        .on('start', (event,node) => {
          dragGroup=(graphSelection.has(node.id)?state.activeNodes.filter(n=>graphSelection.has(n.id)):[node]).map(n=>({node:n,x:n.x,y:n.y}));
        })
        .on('drag', (event, node) => {
          for(const item of dragGroup){item.node.x+=event.dx;item.node.y+=event.dy;movedNodes.add(item.node.id);}

          if (!dragFrame) dragFrame = requestAnimationFrame(flushDrag);
        })
        .on('end', (event,node) => {
          if (dragFrame) cancelAnimationFrame(dragFrame);
          flushDrag();
          if(dragGroup.some(p=>p.x!==p.node.x||p.y!==p.node.y)) {
            graphMoveHistory.push({key:layoutStorageKey,positions:dragGroup.map(p=>[p.node.id,p.x,p.y])});
            if(graphMoveHistory.length>50)graphMoveHistory.shift();
            saveLayout(dragGroup.map(p=>p.node));renderGraph();
            if(state.minimap.visible){captureGlobalSnapshot();renderMinimapSnapshot();}
          }
        }));

      nodeSel.select('.node-shape')
        .attr('d', d => {
          const custom = getNodeSymbolPath(d);
          if (custom) return custom;
          const r = getNodeRadius(d);
          return `M ${-r},0 a ${r},${r} 0 1,0 ${r * 2},0 a ${r},${r} 0 1,0 ${-r * 2},0`;
        })
        .attr('fill', d => {
          if (state.filterMode === 'highlight' && state.searchQuery.trim() && !nodeIsHighlighted(d)) {
            return 'var(--node-dim)';
          }
          return getNodeColor(d);
        })
        .style('opacity', d => getNodeOpacity(d))
        .style('stroke-width', d => getNodeStrokeWidth(d))
        .classed('centered', d => d.id === state.centerNodeId)
        .classed('type-concept', d => d.type === 'concept')
        .classed('type-question', d => d.type === 'question')
        .classed('type-source', d => d.type === 'source')
        .classed('type-judgment', d => d.type === 'judgment')
        .on('click', (event, d) => {
          event.stopPropagation();
          if(event.shiftKey){if(graphSelection.has(d.id))graphSelection.delete(d.id);else graphSelection.add(d.id);refreshGraphSelection();return;}
          selectNode(d.id, false);
        })
        .on('mouseenter', function(event, d) {
          d3.select(this.parentNode).classed('hovering', true);
          showTooltip(event, d);
        })
        .on('mousemove', function(event, d) {
          d3.select(this.parentNode).classed('hovering', true);
        })
        .on('mouseleave', function() {
          d3.select(this.parentNode).classed('hovering', false);
          hideTooltip();
        });

      state.gLinks.raise();
      state.gArrows.raise();

      nodeSel.select('text')
        .text(d => truncateLabel(d.title, getNodeRadius(d)))
        .attr('class', d => `node-label type-${d.type}`)
        .style('opacity', d => {
          if (d.type === 'source') return 0.82;
          return getNodeRadius(d) >= 11 ? 1 : 0;
        });

      state.svg.on('click', () => {});

      function tickGraph() {
        renderSpatialGroups(nodes);
        linkSel
          .attr('x1', d => getLinkEndpoints(d).x1)
          .attr('y1', d => getLinkEndpoints(d).y1)
          .attr('x2', d => getLinkEndpoints(d).x2)
          .attr('y2', d => getLinkEndpoints(d).y2)
          .attr('stroke-opacity', d => {
            if (!state.selectedNodeId) return d.mutual ? 1 : 0.95;
            const a = sourceId(d);
            const b = targetId(d);
            return (a === state.selectedNodeId || b === state.selectedNodeId)
              ? 1
              : (d.mutual ? 0.8 : 0.72);
          });

        arrowSel
          .attr('points', d => getArrowPoints(d))
          .attr('opacity', d => {
            if (!state.selectedNodeId) return 1;
            const a = sourceId(d);
            const b = targetId(d);
            return (a === state.selectedNodeId || b === state.selectedNodeId) ? 1 : 0.8;
          });

        nodeSel.attr('transform', d => `translate(${d.x},${d.y})`);
        updateMinimapViewport();
      }

      tickGraph();
      refreshGraphSelection();
    }

    function captureGlobalSnapshot() {
      const minimapNodeCount = Math.max(1, state.nodes.length);
      const minimapDensityScale = minimapNodeCount > 220 ? 0.72 : minimapNodeCount > 120 ? 0.84 : 1;
      const nodes = state.nodes
        .filter(node => Number.isFinite(node.x) && Number.isFinite(node.y))
        .map(node => ({
          id: node.id,
          x: node.x,
          y: node.y,
          r: Math.max(0.75, Math.min(1.9, getNodeRadius(node) * 0.04 * minimapDensityScale)),
          color: getNodeColor(node),
          opacity: Math.max(0.42, getNodeOpacity(node) * 0.78),
          active: state.activeNodes.some(activeNode => activeNode.id === node.id),
        }));

      const nodeIds = new Set(nodes.map(node => node.id));
      const links = (state.visibleLinks || state.links)
        .map(link => ({ source: sourceId(link), target: targetId(link) }))
        .filter(link => nodeIds.has(link.source) && nodeIds.has(link.target));

      if (!nodes.length) {
        state.minimap.snapshotNodes = [];
        state.minimap.snapshotLinks = [];
        state.minimap.world = null;
        return;
      }

      const xs = nodes.map(node => node.x);
      const ys = nodes.map(node => node.y);
      const pad = 80;
      const minX = Math.min(...xs) - pad;
      const maxX = Math.max(...xs) + pad;
      const minY = Math.min(...ys) - pad;
      const maxY = Math.max(...ys) + pad;

      state.minimap.snapshotNodes = nodes;
      state.minimap.snapshotLinks = links;
      state.minimap.world = {
        minX,
        maxX: maxX === minX ? minX + 1 : maxX,
        minY,
        maxY: maxY === minY ? minY + 1 : maxY,
      };
    }

    function minimapProject(x, y) {
      const world = state.minimap.world;
      const w = 216;
      const h = 134;
      const pad = 10;
      if (!world) return { x: w / 2, y: h / 2 };
      const worldW = world.maxX - world.minX;
      const worldH = world.maxY - world.minY;
      const scale = Math.min((w - pad * 2) / worldW, (h - pad * 2) / worldH);
      const offsetX = (w - worldW * scale) / 2;
      const offsetY = (h - worldH * scale) / 2;
      return {
        x: offsetX + (x - world.minX) * scale,
        y: offsetY + (y - world.minY) * scale,
      };
    }

    function renderMinimapSnapshot() {
      if (!els.minimapSvg || !state.minimap.world) return;
      const svg = d3.select(els.minimapSvg);
      const nodes = state.minimap.snapshotNodes;
      const nodeMap = new Map(nodes.map(node => [node.id, node]));

      svg.selectAll('*').remove();

      svg.append('g')
        .attr('class', 'minimap-links')
        .selectAll('line')
        .data(state.minimap.snapshotLinks)
        .join('line')
        .attr('class', 'minimap-link')
        .attr('x1', d => minimapProject(nodeMap.get(d.source)?.x || 0, nodeMap.get(d.source)?.y || 0).x)
        .attr('y1', d => minimapProject(nodeMap.get(d.source)?.x || 0, nodeMap.get(d.source)?.y || 0).y)
        .attr('x2', d => minimapProject(nodeMap.get(d.target)?.x || 0, nodeMap.get(d.target)?.y || 0).x)
        .attr('y2', d => minimapProject(nodeMap.get(d.target)?.x || 0, nodeMap.get(d.target)?.y || 0).y);

      svg.append('g')
        .attr('class', 'minimap-nodes')
        .selectAll('circle')
        .data(nodes)
        .join('circle')
        .attr('class', d => `minimap-node${d.active ? ' local-visible' : ''}`)
        .attr('cx', d => minimapProject(d.x, d.y).x)
        .attr('cy', d => minimapProject(d.x, d.y).y)
        .attr('r', d => d.r)
        .attr('fill', d => d.color)
        .attr('fill-opacity', d => d.active ? Math.min(0.98, d.opacity + 0.16) : d.opacity);

      svg.append('rect')
        .attr('class', 'minimap-viewport')
        .attr('id', 'minimapViewport');

      updateMinimapViewport();
    }

    function updateMinimapViewport() {
      if (!state.minimap.visible || !els.minimapSvg || !state.minimap.world || !state.svg) return;
      const transform = d3.zoomTransform(state.svg.node());
      const x0 = transform.invertX(0);
      const y0 = transform.invertY(0);
      const x1 = transform.invertX(state.width);
      const y1 = transform.invertY(state.height);
      const p0 = minimapProject(Math.min(x0, x1), Math.min(y0, y1));
      const p1 = minimapProject(Math.max(x0, x1), Math.max(y0, y1));
      const rectX = Math.max(0, Math.min(p0.x, p1.x));
      const rectY = Math.max(0, Math.min(p0.y, p1.y));
      const rectW = Math.max(4, Math.abs(p1.x - p0.x));
      const rectH = Math.max(4, Math.abs(p1.y - p0.y));
      d3.select(els.minimapSvg).select('#minimapViewport')
        .attr('x', rectX)
        .attr('y', rectY)
        .attr('width', Math.min(216 - rectX, rectW))
        .attr('height', Math.min(134 - rectY, rectH));
    }

    function showMinimap(refreshSnapshot = false) {
      if (!els.minimap) return;
      if (state.minimap.hideTimer) {
        clearTimeout(state.minimap.hideTimer);
        state.minimap.hideTimer = null;
      }
      if (refreshSnapshot || !state.minimap.world) {
        captureGlobalSnapshot();
        renderMinimapSnapshot();
      }
      if (!state.minimap.world) return;
      state.minimap.visible = true;
      els.minimap.classList.add('show');
      els.minimap.setAttribute('aria-hidden', 'false');
      updateMinimapViewport();
    }

    function hideMinimapSoon() {
      if (!els.minimap || !state.minimap.visible) return;
      if (state.minimap.hideTimer) clearTimeout(state.minimap.hideTimer);
      state.minimap.hideTimer = setTimeout(() => {
        state.minimap.visible = false;
        els.minimap.classList.remove('show');
        els.minimap.setAttribute('aria-hidden', 'true');
      }, 650);
    }

    function truncateLabel(text, radius) {
      const max = radius > 18 ? 12 : radius > 12 ? 8 : 5;
      return text.length > max ? text.slice(0, max) + '…' : text;
    }

    function dragEnded(event, node) {
      if (!Number.isFinite(event.x) || !Number.isFinite(event.y)) return;
      node.x = event.x;
      node.y = event.y;
      saveLayout([node]);
      renderGraph();
      if (state.minimap.visible) {
        captureGlobalSnapshot();
        renderMinimapSnapshot();
      }
    }

    let workspace={recent:[],edited:[],favorites:[],history:[],cursor:-1,active:null,windows:[]};
let workspaceBar,workspaceMenu,workspaceToggle,windowManager;
let previewId=null,previewTimer=null,previewFrame=null,restoringWorkspace=false;
const previewCache=createRenderCache(renderMarkdown);
let previewSignature=null;
function getPreviewSignature(node){return JSON.stringify([node.rawContent,node.title,node.type,node.folder,(node.incoming||[]).map(id=>[id,state.nodeMap.get(id)?.title])]);}
const editorViews=new Map();let editorRefreshFrame=null;
function refreshOpenEditors(){
  if(editorRefreshFrame!==null)return;
  editorRefreshFrame=requestAnimationFrame(()=>{editorRefreshFrame=null;for(const refresh of editorViews.values())refresh();});
}
function workspaceKey(){return 'cardMapWorkspace:v2:'+layoutStorageKey;}
function persistWorkspace(){
  if(restoringWorkspace)return;
  if(windowManager)workspace.windows=windowManager.snapshot();
  try{localStorage.setItem(workspaceKey(),JSON.stringify(workspace));}catch(_){}
  if(canSync()){
    // Persist the shared state immediately in the local outbox; network writes are debounced.
    metadataSync.stage('workspace','shared',sharedWorkspace(workspace));metadataSync.commitStages();
  }
}
function restoreWorkspace(override=null){
  const empty={recent:[],edited:[],favorites:[],history:[],cursor:-1,active:null,windows:[]};
  restoringWorkspace=true;
  try{
    windowManager?.closeAll();
    try{workspace={...empty,...(override||JSON.parse(localStorage.getItem(workspaceKey())||localStorage.getItem('cardMapWorkspace:v1:'+layoutStorageKey)||'{}'))};}catch(_){workspace=empty;}
    for(const key of ['recent','edited','favorites','history'])workspace[key]=Array.isArray(workspace[key])?workspace[key].filter(id=>state.nodeMap.has(id)):[];
    const desired=workspace.active,desiredPreview=workspace.preview||desired;
    for(const r of Array.isArray(workspace.windows)?workspace.windows:[]){if(r&&state.nodeMap.has(r.id))windowManager.open(r.id,r);}
    previewId=null;
    if(state.nodeMap.has(desired)){workspace.active=desired;state.selectedNodeId=desired;}
    if(state.nodeMap.has(desiredPreview))renderCardPreview(desiredPreview,true,false);
    else if(!state.nodeMap.has(workspace.active)){workspace.active=null;state.selectedNodeId=null;}
  }finally{restoringWorkspace=false;renderWorkspace();persistWorkspace();}
}
function workspaceButton(label,action,title=label){
  const b=document.createElement('button');b.type='button';b.textContent=label;b.title=title;b.addEventListener('click',action);return b;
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
  els.detailPanel.replaceChildren();
  const heading=document.createElement('h2');heading.className='map-preview-title';heading.textContent=title;
  const meta=document.createElement('div');meta.className='map-preview-meta';meta.textContent=[getTypeLabelByKey(node.type),parseMetaValue(raw,'domain')||node.folder,parseMetaValue(raw,'status')].filter(Boolean).join(' · ');
  const body=document.createElement('div');body.className='content-box map-preview-body detail-body';body.innerHTML=previewCache.get(id,editableBody(raw,title))||'<div class="empty">目前沒有卡片內容。</div>';
  const refs=document.createElement('div');refs.className='map-preview-refs';
  const label=document.createElement('h4');label.textContent='被以下卡片引用';refs.append(label);
  for(const rid of node.incoming||[]){const related=state.nodeMap.get(rid);if(related)refs.append(workspaceButton(related.title,()=>selectNode(rid),'開啟卡片'));}
  if(refs.children.length===1){const e=document.createElement('div');e.className='empty';e.textContent='目前沒有其他卡片引用。';refs.append(e);}
  els.detailPanel.append(heading,meta,body,refs);bindRenderedCardLinks(body);els.detailPanel.scrollTop=same?scroll:0;renderWorkspace();
}
function renderWorkspace(){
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
  const list=[...(windowManager?.windows.values()||[])],count=document.createElement('span');count.textContent='已開啟 '+list.length+' 張';dock.append(count);
  if(list.length>1)dock.append(workspaceButton('平鋪',()=>windowManager.tile()));
  for(const w of list){
    const n=state.nodeMap.get(w.id);if(!n)continue;
    const item=workspaceButton(n.title,()=>windowManager.toggle(w.id),(w.el.hidden?'展開：':'收合：')+n.title);
    item.className='card-window-dock-item'+(w.el.hidden?' is-minimized':' is-visible');
    item.setAttribute('aria-pressed',String(!w.el.hidden));dock.append(item);
  }
}
function navigateWorkspace(delta){
  const next=workspace.cursor+delta;if(next<0||next>=workspace.history.length)return;
  workspace.cursor=next;renderCardPreview(workspace.history[next],true,false);persistWorkspace();
}
function setWorkspaceCollapsed(collapsed){
  els.detailPanel.hidden=collapsed;workspaceBar.hidden=collapsed;workspaceMenu.hidden=true;workspaceToggle.hidden=!collapsed;
  if(els.columnResizer)els.columnResizer.hidden=collapsed;
  els.app.classList.toggle('workspace-collapsed',collapsed);handleResize();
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
  clearTimeout(previewTimer);previewTimer=null;previewId=null;previewSignature=null;previewCache.clear();
  if(previewFrame!==null){cancelAnimationFrame(previewFrame);previewFrame=null;}
  const was=restoringWorkspace;restoringWorkspace=true;
  try{windowManager?.closeAll();}finally{restoringWorkspace=was;}
  renderWorkspace();
}
function renderDetail(nodeId){if(!state.nodeMap.has(nodeId))return;windowManager?.refreshTitle(nodeId);if(previewId===nodeId)queuePreviewRefresh();}

function bindRenderedCardLinks(root) {
  if (!root) return;
  root.querySelectorAll('.internal-card-link').forEach(el => {
    if (el.dataset.bound === '1') return;
    el.dataset.bound = '1';
    const getMatchedNode = () => {
      const target = el.getAttribute('data-target') || '';
      return resolveInternalCardTarget(target);
    };
    const openLink = (event) => {
      event?.preventDefault(); event?.stopPropagation();
      const matched = getMatchedNode();
      if (!matched) return;
      selectNode(matched.id, false);
    };
    const showPreview = (event) => {
      if(els.detailPanel.contains(el))return;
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
}


function scheduleDetailContentHeightAdjust(){windowManager?.clampAll();}

function runWysiwygCommand(command,value=null){ document.execCommand(command,false,value); }
function normalizePastedTableRows(rows){
  const cleanRows = rows
    .map(row => row.map(cell => String(cell || '').replace(/\u00a0/g, ' ').replace(/\s+$/g, '').replace(/^\s+/g, '')))
    .filter(row => row.some(cell => cell.trim()));
  if (!cleanRows.length) return [];
  const width = Math.max(...cleanRows.map(row => row.length));
  return cleanRows.map(row => Array.from({length: width}, (_, i) => row[i] || ''));
}
function buildEditableHtmlTable(rows){
  const normalized = normalizePastedTableRows(rows);
  if (!normalized.length) return '';
  const header = normalized[0];
  const body = normalized.slice(1);
  return `<div class="md-table-wrap"><table class="md-table"><thead><tr>${header.map(cell => `<th>${escapeHtml(cell)}</th>`).join('')}</tr></thead><tbody>${body.map(row => `<tr>${row.map(cell => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p><br></p>`;
}
function extractTableRowsFromHtml(html){
  if (!html || !/<table[\s>]/i.test(html)) return [];
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const table = doc.querySelector('table');
  if (!table) return [];
  return Array.from(table.querySelectorAll('tr')).map(tr => Array.from(tr.querySelectorAll('th,td')).map(cell => cell.innerText || cell.textContent || ''));
}
function extractTableRowsFromPlainText(text){
  const raw = String(text || '').replace(/\r\n?/g, '\n').trimEnd();
  const lines = raw.split('\n').filter(line => line.trim());
  if (lines.length < 2 || !lines.some(line => line.includes('\t'))) return [];
  return lines.map(line => line.split('\t'));
}
function insertHtmlAtCurrentSelection(html){
  if (!html) return;
  document.execCommand('insertHTML', false, html);
}
function mountCardEditor(nodeId,root) {
  const lifecycle = new AbortController();
  const signal = lifecycle.signal;
  const node = state.nodeMap.get(nodeId);
  if (!node) {
    root.textContent='找不到卡片。';
    return ()=>lifecycle.abort();
  }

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
      <div class="meta-box" style="padding:8px 10px;"><div class="k" style="font-size:10px; margin-bottom:2px;">群組（主要群組在前）</div><input class="detail-field-input" data-field="groups" value="${escapeAttr(domainRaw)}" title="以全形分號分隔群組；以 / 表示子群組，例如 政治學/國際關係" style="width:100%;color:var(--text);background:transparent;border:0;border-bottom:1px solid rgba(255,255,255,0.14);font-size:12px;"></div>
      <div class="meta-box" style="padding:8px 10px;"><div class="k" style="font-size:10px; margin-bottom:2px;">類型</div><select class="detail-field-input" data-field="type" style="width:100%; border:0; border-bottom:1px solid rgba(255,255,255,0.14); background:rgba(20,24,36,0.96); color:var(--text); font-size:12px; outline:none; padding:2px 0;">${buildOptions(DETAIL_TYPE_OPTIONS, typeKey)}</select></div>
    </div>

    <div data-editor-id="detailDangerZone" class="detail-card detail-danger-zone">
      <button data-editor-id="deleteCardBtn" type="button" class="danger">刪除卡片</button>
    </div>
  `;

  const currentNodeId = node.id;

  const h1TitleInput = root.querySelector('[data-editor-id="detailH1TitleInput"]');
  const commitH1Title = () => {
    if (!h1TitleInput) return;
    const nextTitle = String(h1TitleInput.value || '').trim();
    if (!nextTitle) {
      h1TitleInput.value = state.nodeMap.get(currentNodeId)?.title || displayH1Title;
      return;
    }
    if (nextTitle !== state.nodeMap.get(currentNodeId)?.title) updateDetailField(currentNodeId, 'title', nextTitle);
  };
  h1TitleInput?.addEventListener('blur', commitH1Title);
  h1TitleInput?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      h1TitleInput.blur();
    }
    if (e.key === 'Escape') {
      h1TitleInput.value = state.nodeMap.get(currentNodeId)?.title || displayH1Title;
      h1TitleInput.blur();
    }
  });

  const contentInput = root.querySelector('[data-editor-id="detailContentInput"]');
  const contentPreview = root.querySelector('[data-editor-id="detailContentPreview"]');
  const contentEditorPanel = root.querySelector('[data-editor-id="detailContentEditorPanel"]');
  const contentEditBtn = root.querySelector('[data-editor-id="contentEditBtn"]');
  const contentPreviewBtn = root.querySelector('[data-editor-id="contentPreviewBtn"]');
  let lastEditorHtml=contentPreview?.innerHTML;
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
    if(signal.aborted||sourceMode||composing)return;
    if(!contentInput||!contentPreview||contentPreview.innerHTML===lastEditorHtml)return;
    lastEditorHtml=contentPreview.innerHTML;
    const markdown=editorToMarkdown(contentPreview);
    if(markdown===savedBody)return;
    rememberBody(kind);savedBody=markdown;contentInput.value=markdown;
    updateDetailField(currentNodeId,'content',markdown);
    
  };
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
  const showContentEditor = () => {
    if (!contentInput || !contentPreview || !contentEditorPanel) return;
    if (contentPreview.querySelector('.empty')) contentPreview.innerHTML = '<p></p>';
    ensureFloatingToolbarLayer();
    hideFloatingToolbar();
    contentPreview.setAttribute('contenteditable','true');
    contentPreview.classList.add('wysiwyg-editing');
    if (contentEditBtn) contentEditBtn.style.display='none';
    if (contentPreviewBtn) contentPreviewBtn.style.display='inline-flex';
    contentPreview.focus(); 
  };
  const hideContentEditor = () => {
    if (!contentInput || !contentPreview || !contentEditorPanel) return;
    syncWysiwygToMarkdown();
    contentPreview.setAttribute('contenteditable','false');
    contentPreview.classList.remove('wysiwyg-editing');
    hideFloatingToolbar();
    contentPreview.innerHTML = renderMarkdown(contentInput.value) || '<div class=\"empty\">目前沒有卡片內容。</div>';
    bindRenderedCardLinks(contentPreview);
    if (contentEditBtn) contentEditBtn.style.display='inline-flex';
    if (contentPreviewBtn) contentPreviewBtn.style.display='none'; 
  };
  // 點選卡片後，內容區直接處於可編輯狀態；不再區分「編輯／完成」按鈕。
  if (contentPreview) {
    if (contentPreview.querySelector('.empty')) contentPreview.innerHTML = '<p></p>';
    contentPreview.setAttribute('contenteditable','true');
    contentPreview.classList.add('wysiwyg-editing');
    bindRenderedCardLinks(contentPreview);
    lastEditorHtml=contentPreview.innerHTML;
  }
  const modeBtn=root.querySelector('[data-editor-id="markdownMode"]');
  function saveSource(kind='edit'){
    if(!sourceMode||signal.aborted||composing||contentInput.value===savedBody)return;
    rememberBody(kind);savedBody=contentInput.value;updateDetailField(currentNodeId,'content',savedBody);
  }
  function loadRich(){
    contentPreview.innerHTML=renderMarkdown(savedBody)||'<p></p>';
    bindRenderedCardLinks(contentPreview);lastEditorHtml=contentPreview.innerHTML;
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
    if(e.isComposing||composing)return;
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
    const image = [...(data.items||[])].find(item=>/^image\/(png|jpeg|gif|webp)$/.test(item.type))?.getAsFile();
    if(image && !html){
      e.preventDefault();
      if(image.size>512000){alert('圖片超過 500 KB，請先縮小或使用圖片網址。');return;}
      const sel=window.getSelection(),range=sel?.rangeCount?sel.getRangeAt(0).cloneRange():null;
      const reader=new FileReader();
      reader.onload=()=>{
        if(!contentPreview.isConnected||!range||!contentPreview.contains(range.commonAncestorContainer))return;
        contentPreview.focus();sel.removeAllRanges();sel.addRange(range);
        insertHtmlAtCurrentSelection('<img alt="剪貼簿圖片" src="'+escapeAttr(String(reader.result))+'">');
        syncWysiwygToMarkdown();
      };
      reader.readAsDataURL(image);return;
    }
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
      insertHtmlAtCurrentSelection(doc.body.innerHTML);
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
    mentionMatches = state.nodes.filter(card=>card?.title&&card.id!==currentNodeId).map(card=>{
      const title=card.title.toLowerCase(),aliases=[card.id,card.path?.split('/').pop(),parseMetaValue(card.rawContent||'','aliases')].join(' ').toLowerCase();
      const score=!q?1:title===q?6:title.startsWith(q)?5:title.includes(q)?4:aliases.includes(q)?3:String(card.content||'').toLowerCase().includes(q)?2:0;
      return {card,score};
    }).filter(item=>item.score).sort((a,b)=>b.score-a.score).slice(0,8).map(item=>item.card);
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
    link.setAttribute('data-target', title);
    link.setAttribute('contenteditable', 'false');
    link.textContent = `[${title}]`;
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

  root.querySelectorAll('.detail-field-input').forEach(input => {
    const field = input.getAttribute('data-field');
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
    const next=editableBody(current.rawContent,current.title);
    if(next!==savedBody){
      resetHistory();savedBody=next;contentInput.value=next;hideFloatingToolbar();hideMentionPopover();savedWysiwygRange=null;
      if(!sourceMode)loadRich();
    }
    if(document.activeElement!==h1TitleInput)h1TitleInput.value=current.title;
    for(const input of root.querySelectorAll('.detail-field-input')){
      if(input===document.activeElement)continue;
      const field=input.dataset.field,value=field==='type'?current.type:(field==='groups'?cardGroupPaths(current).join('；'):parseMetaValue(current.rawContent,field)||(field==='domain'?current.folder:'')||'');
      if(input.tagName==='SELECT'&&![...input.options].some(o=>o.value===value))input.add(new Option(value,value));
      input.value=value;
    }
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
  editorViews.set(currentNodeId,refresh);
  refresh();
  return ()=>{composing=false;sourceMode?saveSource():syncWysiwygToMarkdown();editorViews.delete(currentNodeId);editorContextJump.delete(currentNodeId);lifecycle.abort();};
}

function openCardModal(nodeId) {
      const node = state.nodeMap.get(nodeId);
      if (!node) return;
      selectNode(nodeId, false);
    }

    function focusNode(nodeId) {
      const node = state.activeNodes.find(n => n.id === nodeId);
      if (!node || !Number.isFinite(node.x) || !Number.isFinite(node.y)) return;
      const t = d3.zoomTransform(state.svg.node());
      const scale = Math.max(0.7, t.k);
      const x = state.width / 2 - node.x * scale;
      const y = state.height / 2 - node.y * scale;
      state.svg.transition().duration(420).call(state.zoom.transform, d3.zoomIdentity.translate(x, y).scale(scale)).on('end.syncView',()=>rememberGraphView());
    }

    function updateCenterChip() {
      if (!els.centerChip) return;
      els.centerChip.textContent = `區域中心：${state.centerNodeId || '未設定'}`;
    }

    function updateModeChip() {
      const isLocal = state.currentMode === 'local';
      const root = state.localGraphRootId ? state.nodeMap.get(state.localGraphRootId) : null;
      const label = isLocal
        ? `目前：鄰近網路（${root?.title || state.localGraphRootId || '-'}）`
        : '目前：全域圖';
      if (els.modeChipText) {
        els.modeChipText.textContent = label;
      } else if (els.modeChip) {
        els.modeChip.textContent = label;
      }
      if (els.graphModeSwitch) {
        els.graphModeSwitch.checked = isLocal;
      }
    }

    function setGraphMode(mode, rootId = state.selectedNodeId) {
      if (mode === 'local') {
        const nextRootId = rootId || state.selectedNodeId || state.localGraphRootId;
        if (!nextRootId || !state.nodeMap.has(nextRootId)) {
          if (els.graphModeSwitch) els.graphModeSwitch.checked = false;
          return;
        }
        state.currentMode = 'local';
        state.localGraphRootId = nextRootId;
      } else {
        state.currentMode = 'global';
        state.localGraphRootId = null;
      }
      applyFiltersAndRender();rememberGraphView();
    }

    function getNodePreviewText(node) {
      if (!node) return '';
      const raw = node.rawContent || node.content || '';
      const body = stripLeadingTitleHeading(getBodyAfterMeta(raw), node.title || '');
      return String(body || '')
        .replace(/^---[\s\S]*?---\n?/, '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
        .replace(/\[([^\]\n]+)\]\((.+?)\)/g, '$1')
        .replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_, target, alias) => alias || target)
        .replace(/[#>*_`|~-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 220);
    }

    function showTooltip(event,d){
      clearTimeout(previewTimer);
      if(!d||previewId===d.id)return;
      const id=d.id;previewTimer=setTimeout(()=>{previewTimer=null;renderCardPreview(id);},200);
    }
    function moveTooltip(event){return;}
    function hideTooltip(){clearTimeout(previewTimer);previewTimer=null;els.tooltip?.classList.remove('show');}

    function performTopbarSearch() {
      const query = String(els.topbarSearchInput?.value || '').trim();
      if (!query) {
        els.searchModalSummary.textContent = '請先輸入關鍵字。';
        els.searchModalResults.innerHTML = '<div class="empty">請先輸入關鍵字。</div>';
        els.searchModal.classList.add('show');
        return;
      }

      const q = query.toLowerCase();
      const results = (state.nodes || []).filter(node => matchesQuery(node, q));
      results.sort((a, b) => {
        const aTitle = a.title.toLowerCase().includes(q) ? 1 : 0;
        const bTitle = b.title.toLowerCase().includes(q) ? 1 : 0;
        if (aTitle !== bTitle) return bTitle - aTitle;
        return getAllNeighborCount(b) - getAllNeighborCount(a);
      });

      state.searchQuery = query;
      if (els.searchInput) els.searchInput.value = query;
      applyFiltersAndRender();

      els.searchModalSummary.textContent = `「${query}」共找到 ${results.length} 筆結果。`;
      if (!results.length) {
        els.searchModalResults.innerHTML = '<div class="empty">找不到符合內容。</div>';
      } else {
        els.searchModalResults.innerHTML = results.slice(0, 80).map(node => {
          const rawText = stripLeadingTitleHeading(getBodyAfterMeta(node.rawContent || node.content || ''), node.title)
            .replace(/\s+/g, ' ')
            .trim();
          const snippet = escapeHtml(rawText.slice(0, 140) || '（無內容）');
          const typeLabel = escapeHtml(state.typeConfig[node.type]?.label || '卡片');
          return `
            <div class="search-result-item" data-node-id="${escapeHtml(node.id)}">
              <div class="search-result-title">${escapeHtml(node.title)}</div>
              <div class="search-result-meta">${typeLabel} ・ ${escapeHtml(node.folder || 'root')}</div>
              <div class="search-result-snippet">${snippet}${rawText.length > 140 ? '…' : ''}</div>
            </div>
          `;
        }).join('');

        els.searchModalResults.querySelectorAll('[data-node-id]').forEach(el => {
          el.addEventListener('click', () => {
            const nodeId = el.getAttribute('data-node-id');
            if (!nodeId) return;
            selectNode(nodeId, false);
            closeSearchModal();
          });
        });
      }

      els.searchModal.classList.add('show');
    }

    function closeSearchModal() {
      els.searchModal?.classList.remove('show');
    }

    function getTypeLabel(type) {
      return state.typeConfig[type]?.label || type || '—';
    }

    function openCardListModal() {
      const nodes = [...state.nodes].sort((a, b) => {
        const aTitle = String(a.title || '');
        const bTitle = String(b.title || '');
        return aTitle.localeCompare(bTitle, 'zh-Hant');
      });

      els.cardListSummary.textContent = nodes.length
        ? `目前共讀取 ${nodes.length} 張卡片。點擊任一卡片可選取並在右欄顯示。`
        : '尚未讀取卡片。';

      if (!nodes.length) {
        els.cardListResults.innerHTML = '<div class="empty">尚未讀取卡片。請先從設定面板選取 Markdown 資料夾。</div>';
      } else {
        els.cardListResults.innerHTML = `
          <div class="card-list-table-wrap">
            <table class="card-list-table">
              <thead>
                <tr>
                  <th style="width: 28%;">ID</th>
                  <th>標題</th>
                  <th style="width: 18%;">類型</th>
                </tr>
              </thead>
              <tbody>
                ${nodes.map(node => `
                  <tr data-card-id="${escapeHtml(node.id)}">
                    <td class="card-list-id">${escapeHtml(node.id || '—')}</td>
                    <td>${escapeHtml(node.title || '未命名卡片')}</td>
                    <td>${escapeHtml(getTypeLabel(node.type))}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;

        els.cardListResults.querySelectorAll('[data-card-id]').forEach(row => {
          row.addEventListener('click', () => {
            const nodeId = row.getAttribute('data-card-id');
            if (nodeId && state.nodeMap.has(nodeId)) {
              selectNode(nodeId, false);
              closeCardListModal();
            }
          });
        });
      }

      els.cardListModal.classList.add('show');
    }

    function closeCardListModal() {
      els.cardListModal?.classList.remove('show');
    }


    function getCardTotalLinkCount(node) {
      const outgoingCount = Array.isArray(node.outgoing) ? node.outgoing.length : Number(node.refCount || 0);
      const incomingCount = Array.isArray(node.incoming) ? node.incoming.length : Number(node.citeCount || 0);
      return outgoingCount + incomingCount;
    }

    function openLinkStatsModal() {
      const totalCards = state.nodes.length;
      const linkCounts = state.nodes.map(node => getCardTotalLinkCount(node));
      const denseCards = linkCounts.filter(count => count > 5).length;
      const linkedCards = linkCounts.filter(count => count > 0).length;
      const unlinkedCards = Math.max(0, totalCards - linkedCards);
      const completionRate = totalCards ? linkedCards / totalCards : 0;
      const completionText = `${(completionRate * 100).toFixed(1)}%`;

      els.linkStatsSummary.textContent = totalCards
        ? `目前共讀取 ${totalCards} 張卡片；完成率為 ${completionText}。`
        : '尚未讀取卡片。';

      if (!totalCards) {
        els.linkStatsResults.innerHTML = '<div class="empty">尚未讀取卡片。請先從設定面板選取 Markdown 資料夾。</div>';
      } else {
        els.linkStatsResults.innerHTML = `
          <div class="link-stats-grid">
            <div class="link-stat-box">
              <div class="value">${denseCards}</div>
              <div class="label">密集連結卡片數<br>總連結 &gt; 5</div>
            </div>
            <div class="link-stat-box">
              <div class="value">${linkedCards}</div>
              <div class="label">有連結卡片數<br>至少有 1 個入鏈或出鏈</div>
            </div>
            <div class="link-stat-box">
              <div class="value">${unlinkedCards}</div>
              <div class="label">未連結卡片數<br>沒有入鏈也沒有出鏈</div>
            </div>
            <div class="link-stat-box">
              <div class="value">${completionText}</div>
              <div class="label">完成率<br>有連結卡片數 ÷ 總卡片數</div>
            </div>
          </div>
          <div class="link-stats-note">此處的「總連結」以每張卡片的出鏈數加上被引用數計算；互相引用會計為兩個方向的連結。</div>
        `;
      }

      els.linkStatsModal.classList.add('show');
    }

    function closeLinkStatsModal() {
      els.linkStatsModal?.classList.remove('show');
    }

    function clearAll(internal=false) {
      if(recoveryBusy||syncBusy||(syncSuspended&&internal!==true))return;
      if(pendingCardSaves.size){alert('仍有未確認的儲存，請先完成儲存。');return;}
      cleanupDetail();
      firebaseLibraryLoaded=false;
      layoutStorageKey = firebaseLayoutKey;
      state.rawCards = [];
      state.nodes = [];
      state.links = [];
      state.visibleLinks = [];
      state.activeNodes = [];
      state.activeLinks = [];
      state.activeVisibleLinkKeys = new Set();
      state.nodeMap = new Map();
      refreshExactCardIndex();
      state.selectedNodeId = null;
      state.centerNodeId = null;
      state.localGraphRootId = null;
      state.currentMode = 'global';
      state.minimap.snapshotNodes = [];
      state.minimap.snapshotLinks = [];
      state.minimap.world = null;
      state.minimap.visible = false;
      if (els.minimap) {
        els.minimap.classList.remove('show');
        els.minimap.setAttribute('aria-hidden', 'true');
      }
      if (els.minimapSvg) d3.select(els.minimapSvg).selectAll('*').remove();
      updateStats();
      updateCenterChip();
      updateModeChip();
      cleanupDetail();
      els.detailPanel.innerHTML = '<div class="empty">尚未選取卡片。匯入資料後，點擊圖上的節點即可在右欄查看內容。</div>';
      state.gLinks.selectAll('*').remove();
      state.gNodes.selectAll('*').remove();
      state.gArrows.selectAll('*').remove();
      workspace={recent:[],edited:[],favorites:[],history:[],cursor:-1,active:null,windows:[]};renderWorkspace();
    }

    async function readFilesFromInput(fileList) {
      if(recoveryBusy||syncBusy||syncSuspended)return;
      if(pendingCardSaves.size){alert('仍有未確認的儲存，請先完成儲存。');return;}
      try {
        const mdFiles = [...fileList].filter(file => file.name.toLowerCase().endsWith('.md'));
        cleanupDetail();
        els.detailPanel.innerHTML = `<div class="empty">正在讀取 ${mdFiles.length} 張 Markdown 卡片……</div>`;
        if (!mdFiles.length) {
          cleanupDetail();
          els.detailPanel.innerHTML = '<div class="empty">沒有讀到 .md 卡片檔案。請確認選取的是包含 Markdown 卡片的資料夾。</div>';
          return;
        }
        const results = await Promise.all(mdFiles.map(file => readFileAsText(file).then(content => ({
          name: file.name,
          webkitRelativePath: file.webkitRelativePath || file.name,
          content,
        }))));
        const ids=new Map(), titles=new Map();
        for(const f of results){
          const id=extractCardId(f.content,f.name), title=extractTitle(f.content,f.name);
          ids.set(id,(ids.get(id)||0)+1);titles.set(title,(titles.get(title)||0)+1);
        }
        const duplicates=[...ids].filter(([,count])=>count>1);
        if(duplicates.length){alert('匯入中止：發現 '+duplicates.length+' 組重複卡片 ID。請先修正來源資料。');return;}
        const duplicateTitles=[...titles].filter(([,count])=>count>1).length;
        const metadataFiles=[...fileList].filter(f=>/\.(json|csv|canvas)$/i.test(f.name));
        const folder = results[0].webkitRelativePath.split('/')[0];
        const summary='匯入預檢：'+results.length+' 張 Markdown 卡片；'+duplicateTitles+' 組重複標題；'+metadataFiles.length+' 個可能的結構資料檔。\n此階段只讀取 Markdown，不還原白板座標或連線，也不寫入 Firebase。\n是否繼續載入本機預覽？';
        if(!confirm(summary))return;
        if(confirm('是否將 Markdown 子資料夾轉成群組？這不代表已還原 Heptabase Section。')){
          for(const f of results){
            const parts=f.webkitRelativePath.split('/').slice(1,-1);
            if(parts.length&&!parseMetaValue(f.content,'groups')){
              f.content=setMetaValue(f.content,'groups',JSON.stringify([parts.join('/')]));
            }
          }
        }
        firebaseLibraryLoaded=false;
        parseCards(results, 'cardMapLayout:v1:folder:' + folder);
        restoreWorkspace();restoreLocalView();renderBookmarks();updateSyncStatus();
        if (!results.length) {
          cleanupDetail();
          els.detailPanel.innerHTML = '<div class="empty">沒有可載入的卡片。</div>';
        }
      } catch (error) {
        console.error('讀取卡片失敗：', error);
        cleanupDetail();
        els.detailPanel.innerHTML = `<div class="empty">讀取卡片時發生錯誤：${escapeHtml(error?.message || String(error))}</div>`;
        alert(`讀取卡片時發生錯誤：${error?.message || error}`);
      }
    }

    function readFileAsText(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsText(file, 'utf-8');
      });
    }

    function syncLocalDepthInputs(fromRange = true) {
      const value = fromRange ? els.localDepth.value : els.localDepthValue.value;
      els.localDepth.value = value;
      els.localDepthValue.value = value;
    }

    function applyForceSettings() {
      state.force.charge = Number(els.chargeRange.value);
      state.force.linkDistance = Number(els.linkDistanceRange.value);
      state.force.centerStrength = Number(els.centerForceRange.value);
      state.force.collisionScale = Number(els.collisionRange.value);
      arrangeWholeGraph();
      applyFiltersAndRender();
    }

    function resetForceSettings() {
      state.force = { charge: -180, linkDistance: 90, centerStrength: 0.08, collisionScale: 1.6 };
      els.chargeRange.value = state.force.charge;
      els.linkDistanceRange.value = state.force.linkDistance;
      els.centerForceRange.value = state.force.centerStrength;
      els.collisionRange.value = state.force.collisionScale;
      arrangeWholeGraph();
      applyFiltersAndRender();
    }

    let markdownItRenderer = null;

    function getMarkdownItRenderer() {
      if (markdownItRenderer) return markdownItRenderer;
      if (typeof window === 'undefined' || typeof window.markdownit !== 'function') return null;

      const md = window.markdownit({
        html: false,
        linkify: true,
        breaks: true,
        typographer: false
      });
      md.inline.ruler.before('emphasis','card_underline',(s,silent)=>{
        const start=s.pos;if(s.src.slice(start,start+2)!=='++')return false;
        const end=s.src.indexOf('++',start+2);if(end<0||end>=s.posMax||!s.src.slice(start+2,end).trim())return false;
        if(!silent){
          s.push('u_open','u',1).markup='++';
          const inner=[];md.inline.parse(s.src.slice(start+2,end),md,s.env,inner);
          for(const t of inner)s.tokens.push(t);
          s.push('u_close','u',-1).markup='++';
        }
        s.pos=end+2;return true;
      });
      md.renderer.rules.table_open = () => '<div class="md-table-wrap"><table class="md-table">';
      md.renderer.rules.table_close = () => '</table></div>';
      markdownItRenderer = md;
      return markdownItRenderer;
    }

    function renderMarkdown(content = '') {
      const normalized = String(content || '').replace(/\r\n?/g, '\n');
      const md = getMarkdownItRenderer();
      if (md) {
        try {
          return enhanceRenderedMarkdownLinks(md.render(normalized));
        } catch (error) {
          console.warn('markdown-it 渲染失敗，改用內建簡易渲染器：', error);
        }
      }
      return renderMarkdownFallback(normalized);
    }

    function extractMarkdownTables(content = '') {
      const lines = String(content || '').split('\n');
      const out = [];
      const tables = [];
      let i = 0;

      while (i < lines.length) {
        if (isMarkdownTable(lines, i)) {
          const tableLines = [lines[i], lines[i + 1]];
          i += 2;
          while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
            tableLines.push(lines[i]);
            i += 1;
          }
          const token = `CARDTABLETOKEN${tables.length}`;
          tables.push({ token, html: renderMarkdownTable(tableLines) });
          if (out.length && out[out.length - 1] !== '') out.push('');
          out.push(token, '');
          continue;
        }
        out.push(lines[i]);
        i += 1;
      }

      return { content: out.join('\n'), tables };
    }

    function restoreMarkdownTables(html = '', tables = []) {
      return tables.reduce((nextHtml, table) => {
        const tokenPattern = escapeRegExp(table.token);
        return nextHtml
          .replace(new RegExp(`<p>\\s*${tokenPattern}\\s*</p>`, 'g'), table.html)
          .replace(new RegExp(tokenPattern, 'g'), table.html);
      }, html);
    }

    function getMarkdownCardTargetFromHref(href = '') {
      const cleanHref = String(href || '').replace(/\\([()])/g, '$1').split('#')[0].trim();
      if (!cleanHref || !/\.md$/i.test(cleanHref)) return '';
      const fileName = cleanHref.split('/').pop() || '';
      if (!fileName) return '';
      try {
        return normalizeTitle(safeDecode(fileName));
      } catch (_) {
        return normalizeTitle(fileName);
      }
    }

    function buildInternalCardLinkElement(target, label = target, source = '') {
      const span = document.createElement('span');
      span.setAttribute('role', 'button');
      span.setAttribute('tabindex', '0');
      span.className = 'internal-card-link';
      span.dataset.target = target;
      if(source)span.dataset.mdSource=source;
      span.textContent = `[${String(label || target).trim()}]`;
      return span;
    }

    function replaceWikiLinksInTextNode(textNode) {
      const text = textNode.nodeValue || '';
      const wikiLinkPattern = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g;
      if (!wikiLinkPattern.test(text)) return;
      wikiLinkPattern.lastIndex = 0;

      const fragment = document.createDocumentFragment();
      let lastIndex = 0;
      let match;
      while ((match = wikiLinkPattern.exec(text))) {
        if (match.index > lastIndex) fragment.append(document.createTextNode(text.slice(lastIndex, match.index)));
        const target = normalizeTitle(String(match[1] || '').trim());
        if (target) fragment.append(buildInternalCardLinkElement(target, match[2] || target, match[0]));
        lastIndex = match.index + match[0].length;
      }
      if (lastIndex < text.length) fragment.append(document.createTextNode(text.slice(lastIndex)));
      textNode.replaceWith(fragment);
    }

    function enhanceRenderedMarkdownLinks(html = '') {
      if (typeof document === 'undefined') return html;
      const template = document.createElement('template');
      template.innerHTML = html;

      template.content.querySelectorAll('a[href]').forEach(anchor => {
        const target = getMarkdownCardTargetFromHref(anchor.getAttribute('href') || '');
        if (target) {
          const href=anchor.getAttribute('href')||'',label=anchor.textContent||target;
          const source='['+label.replace(/[\[\]]/g,'\\$&')+'](<'+href.replace(/>/g,'%3E')+'>)';
          anchor.replaceWith(buildInternalCardLinkElement(target,label,source));
          return;
        }
        anchor.classList.add('external-link');
        anchor.setAttribute('target', '_blank');
        anchor.setAttribute('rel', 'noopener noreferrer');
      });

      const linkedTextNodes = [];
      const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!/\[\[[^\]]+\]\]/.test(node.nodeValue || '')) return NodeFilter.FILTER_REJECT;
          const parent = node.parentElement;
          if (parent?.closest('a, code, pre, .internal-card-link')) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      while (walker.nextNode()) linkedTextNodes.push(walker.currentNode);
      linkedTextNodes.forEach(replaceWikiLinksInTextNode);

      return template.innerHTML;
    }

    function renderMarkdownFallback(content = '') {
      const normalized = String(content || '').replace(/\r\n?/g, '\n');
      const lines = normalized.split('\n');
      const blocks = [];
      let i = 0;

      while (i < lines.length) {
        const line = lines[i];

        if (!line.trim()) {
          i += 1;
          continue;
        }

        if (/^\s*---\s*$/.test(line)) {
          blocks.push('<hr class="md-hr">');
          i += 1;
          continue;
        }

        if (/^```/.test(line.trim())) {
          const lang = line.trim().slice(3).trim();
          const codeLines = [];
          i += 1;
          while (i < lines.length && !/^```/.test(lines[i].trim())) {
            codeLines.push(lines[i]);
            i += 1;
          }
          if (i < lines.length) i += 1;
          blocks.push(`<pre><code class="lang-${escapeAttr(lang)}">${escapeHtml(codeLines.join('\n'))}</code></pre>`);
          continue;
        }

        if (isMarkdownTable(lines, i)) {
          const tableLines = [];
          tableLines.push(lines[i], lines[i + 1]);
          i += 2;
          while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
            tableLines.push(lines[i]);
            i += 1;
          }
          blocks.push(renderMarkdownTable(tableLines));
          continue;
        }

        const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
        if (headingMatch) {
          const level = headingMatch[1].length;
          blocks.push(`<h${level}>${renderInlineMarkdown(headingMatch[2].trim())}</h${level}>`);
          i += 1;
          continue;
        }

        if (/^\s*[-*]\s+/.test(line)) {
          const items = [];
          while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
            items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
            i += 1;
          }
          blocks.push(`<ul>${items.map(item => `<li>${renderInlineMarkdown(item)}</li>`).join('')}</ul>`);
          continue;
        }

        if (/^\s*\d+\.\s+/.test(line)) {
          const items = [];
          while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
            items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
            i += 1;
          }
          blocks.push(`<ol>${items.map(item => `<li>${renderInlineMarkdown(item)}</li>`).join('')}</ol>`);
          continue;
        }

        if (/^>\s?/.test(line)) {
          const quote = [];
          while (i < lines.length && /^>\s?/.test(lines[i])) {
            quote.push(lines[i].replace(/^>\s?/, ''));
            i += 1;
          }
          blocks.push(`<blockquote>${quote.map(q => renderInlineMarkdown(q)).join('<br>')}</blockquote>`);
          continue;
        }

        const para = [];
        while (
          i < lines.length &&
          lines[i].trim() &&
          !/^(#{1,4})\s+/.test(lines[i]) &&
          !/^\s*[-*]\s+/.test(lines[i]) &&
          !/^\s*\d+\.\s+/.test(lines[i]) &&
          !/^>\s?/.test(lines[i]) &&
          !/^```/.test(lines[i].trim()) &&
          !isMarkdownTable(lines, i)
        ) {
          para.push(lines[i]);
          i += 1;
        }
        blocks.push(`<p>${renderInlineMarkdown(para.join('\n'))}</p>`);
      }

      return blocks.join('');
    }

    function isMarkdownTable(lines, index) {
      if (index + 1 >= lines.length) return false;
      const header = lines[index];
      const separator = lines[index + 1];
      return /^\s*\|.*\|\s*$/.test(header) && /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*$/.test(separator);
    }

    function renderMarkdownTable(tableLines) {
      const rows = tableLines.map(parseMarkdownTableRow);
      const headers = rows[0] || [];
      const bodyRows = rows.slice(2);
      return `
        <div class="md-table-wrap">
          <table class="md-table">
            <thead><tr>${headers.map(cell => `<th>${renderInlineMarkdown(cell)}</th>`).join('')}</tr></thead>
            <tbody>
              ${bodyRows.map(row => `<tr>${row.map(cell => `<td>${renderInlineMarkdown(cell)}</td>`).join('')}</tr>`).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    function parseMarkdownTableRow(line) {
      return line
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map(cell => cell.trim());
    }

    function renderInlineMarkdown(text = '') {
      let out = escapeHtml(String(text));
      out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
      out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
      out = out.replace(/\[([^\[\]\n]+)\]\((.+?\.md(?:#.+?)?)\)/gi, (_, label, href) => {
        const cleanHref = String(href || '').replace(/\\([()])/g, '$1').split('#')[0].trim();
        const fileName = cleanHref.split('/').pop() || '';
        const target = normalizeTitle(safeDecode(fileName));
        const cleanLabel = normalizeTitle(String(label || target));
        return `<span role="button" tabindex="0" class="internal-card-link" data-target="${escapeHtml(target)}">[${escapeHtml(cleanLabel)}]</span>`;
      });
      out = out.replace(/\[([^\[\]\n]+?\.md)\](?!\()/gi, (_, fileLabel) => {
        const fileName = String(fileLabel || '').split('/').pop() || '';
        const target = normalizeTitle(safeDecode(fileName));
        const cleanLabel = normalizeTitle(fileName);
        return `<span role="button" tabindex="0" class="internal-card-link" data-target="${escapeHtml(target)}">[${escapeHtml(cleanLabel)}]</span>`;
      });
      out = out.replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_, target, alias) => {
        const label = alias || target;
        const cleanLabel = normalizeTitle(String(label || target));
        return `<span role="button" tabindex="0" class="internal-card-link" data-target="${escapeHtml(target)}">[${escapeHtml(cleanLabel)}]</span>`;
      });
      return out;
    }

    function hasFirebaseConfig(config = {}) {
      return Boolean(config.databaseURL && config.apiKey && config.projectId);
    }

    function getFirebaseDatabase() {
      if (!authController?.user) throw new Error('請先登入 owner 帳號');
      if (!window.firebase) {
        throw new Error('Firebase SDK 尚未載入。請確認網路連線，或改用本機伺服器開啟此 HTML。');
      }
      if (!hasFirebaseConfig(FIREBASE_CONFIG)) {
        throw new Error('尚未填入 Firebase 設定。請在 HTML 內的 FIREBASE_CONFIG 填入 apiKey、databaseURL、projectId 等資訊。');
      }
      if (!firebase.apps.length) {
        firebase.initializeApp(FIREBASE_CONFIG);
      }
      return firebase.database();
    }

    function pickFirstValue(obj, keys, fallback = '') {
      for (const key of keys) {
        if (obj && obj[key] !== undefined && obj[key] !== null && String(obj[key]).trim() !== '') {
          return obj[key];
        }
      }
      return fallback;
    }


    const DETAIL_TYPE_OPTIONS = [
      { value: 'concept', label: '概念卡' },
      { value: 'question', label: '問題卡' },
      { value: 'source', label: '資料卡' },
      { value: 'judgment', label: '判斷卡' },
    ];
    const DETAIL_DOMAIN_OPTIONS = ['自我', '理論', '宇宙', '未來', '事件'];
    const firebaseSaveTimers = new Map();

    function escapeFirebaseKey(key = '') {
      return String(key || '').trim().replace(/[.#$\/[\]]/g, '_') || makeTimestampId();
    }

    function makeTimestampId(date = new Date()) {
      const pad = n => String(n).padStart(2, '0');
      return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
    }

    function makeUniqueTimestampId(date = new Date()) {
      let cursor = new Date(date);
      let id = makeTimestampId(cursor);
      while (state.nodeMap.has(id)) {
        cursor = new Date(cursor.getTime() + 1000);
        id = makeTimestampId(cursor);
      }
      return id;
    }

    async function createCardAtGraphPoint(point) {
      if(recoveryBusy)return;
      const id = makeUniqueTimestampId();
      const title = '未命名卡片';
      const type = 'concept';
      const rawContent = '---\n'
        + 'id: ' + id + '\n'
        + 'type: ' + getTypeLabelByKey(type) + '\n'
        + 'domain: \n'
        + 'noteCreatedAt: \n'
        + 'createdAt: \n'
        + '---\n'
        + '# ' + title + '\n\n';
      const node = {
        id,
        title,
        folder: '',
        path: title + '.md',
        firebaseKey: escapeFirebaseKey(id),
        firebaseOriginal: null,
        tags: [],
        rawContent,
        content: getBodyAfterMeta(rawContent),
        type,
        links: [],
        citeCount: 0,
        refCount: 0,
        neighbors: new Set(),
        incoming: [],
        outgoing: [],
        x: Number.isFinite(point?.x) ? point.x : state.width / 2,
        y: Number.isFinite(point?.y) ? point.y : state.height / 2,
      };
      node.group = computeGroup(node, state.groupMode);

      state.nodes.push(node);
      if (state.rawCards !== state.nodes) state.rawCards.push(node);
      state.nodeMap.set(node.id, node);
      state.selectedNodeId = node.id;
      state.centerNodeId = node.id;
      state.currentMode = 'global';
      state.localGraphRootId = null;
      if (els.graphModeSwitch) els.graphModeSwitch.checked = false;

      rebuildLinkState();
      arrangeLocalGraph(node, { isNew: true });
      updateGroups();
      applyFiltersAndRender();
      updateStats();
      updateCenterChip();
      selectNode(node.id);
      focusNode(node.id);

      scheduleFirebaseCardSave(node,0);
    }

    function getTypeLabelByKey(typeKey = '') {
      return state.typeConfig[typeKey]?.label || DETAIL_TYPE_OPTIONS.find(item => item.value === typeKey)?.label || typeKey || '概念卡';
    }

    function getTypeKeyByLabel(label = '') {
      const raw = String(label || '').trim();
      const found = DETAIL_TYPE_OPTIONS.find(item => item.value === raw || item.label === raw);
      return found?.value || 'concept';
    }

    function buildOptions(options, currentValue) {
      const values = new Set(options.map(option => typeof option === 'string' ? option : option.value));
      const normalizedOptions = [...options];
      if (currentValue && !values.has(currentValue)) normalizedOptions.unshift(currentValue);
      return normalizedOptions.map(option => {
        const value = typeof option === 'string' ? option : option.value;
        const label = typeof option === 'string' ? option : option.label;
        return `<option value="${escapeAttr(value)}" ${value === currentValue ? 'selected' : ''}>${escapeHtml(label)}</option>`;
      }).join('');
    }

    function setMetaValue(content,key,value){return replaceMeta(content,key,value);}

    function setLeadingTitle(content, title) {
      const normalized = String(content || '').replace(/\r\n?/g, '\n');
      const safeTitle = String(title || '').trim() || '未命名卡片';
      if (/^#\s+.+$/m.test(normalized)) {
        return normalized.replace(/^#\s+.+$/m, `# ${safeTitle}`);
      }
      if (normalized.includes('\n---\n')) {
        const [meta, ...bodyParts] = normalized.split('\n---\n');
        return `${meta}\n---\n# ${safeTitle}\n\n${bodyParts.join('\n---\n').replace(/^\s+/, '')}`;
      }
      return `# ${safeTitle}\n\n${normalized}`;
    }

    function setBodyContent(content,title,body){return replaceBody(content,title,body);}

    let linkAliasIndex = new Map();
    function buildAliasIndex(nodes) {
      const index = new Map();
      for (const node of nodes) {
        const filename = (node.path || '').split('/').pop() || '';
        for (const value of [node.title,node.id,filename,filename.replace(/\.md$/i,'')]) {
          const alias = normalizeLinkKey(value);
          if (alias && !index.has(alias)) index.set(alias,node.id);
        }
      }
      return index;
    }
    function rebuildLinkState() {
      refreshExactCardIndex();
      const aliasToId = linkAliasIndex;
      state.nodes.forEach(card => {
        card.neighbors = new Set();
        card.incoming = [];
        card.outgoing = [];
        card.citeCount = 0;
      });

      const cardIdSet = new Set(state.nodes.map(card => card.id));
      const links = [];
      state.nodes.forEach(card => {
        (card.links || []).forEach(targetTitle => {
          const targetId = aliasToId.get(normalizeLinkKey(targetTitle));
          if (!targetId || !cardIdSet.has(targetId) || targetId === card.id) return;
          links.push({ source: card.id, target: targetId, kind: 'internal' });
          card.neighbors.add(targetId);
          card.outgoing.push(targetId);
          const target = state.nodeMap.get(targetId);
          if (target) {
            if (!(target.neighbors instanceof Set)) target.neighbors = new Set(target.neighbors || []);
            target.neighbors.add(card.id);
            target.incoming = Array.isArray(target.incoming) ? target.incoming : [];
            target.incoming.push(card.id);
            target.citeCount = (target.citeCount || 0) + 1;
          }
        });
      });
      state.links = dedupeLinks(links);
      state.visibleLinks = getVisibleLinks(state.links, state.nodeMap);
    }

    function updateOutgoingLinks(card) {
      const aliasToId = linkAliasIndex;
      const old = new Set(card.outgoing || []);
      const outgoing = (card.links || []).map(value => aliasToId.get(normalizeLinkKey(value)))
        .filter(id => id && id !== card.id && state.nodeMap.has(id));
      const affected = new Set([...old,...outgoing]);
      card.outgoing = outgoing;
      for (const id of affected) {
        const target = state.nodeMap.get(id);
        if (!target) continue;
        target.incoming = (target.incoming || []).filter(source => source !== card.id);
        for (const destination of outgoing) if (destination === id) target.incoming.push(card.id);
        target.citeCount = target.incoming.length;
        target.neighbors = new Set([...(target.incoming || []),...(target.outgoing || [])]);
      }
      card.neighbors = new Set([...(card.incoming || []),...outgoing]);
      state.links = dedupeLinks([
        ...state.links.filter(link => sourceId(link) !== card.id),
        ...outgoing.map(id => ({source:card.id,target:id,kind:'internal'}))
      ]);
      state.visibleLinks = getVisibleLinks(state.links,state.nodeMap);
    }

    function getStableAngleFromId(id = '') {
      const text = String(id || '');
      let hash = 0;
      for (let i = 0; i < text.length; i += 1) {
        hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
      }
      const degrees = Math.abs(hash % 360);
      return degrees * Math.PI / 180;
    }

    function buildFirebasePayload(node) {
      const raw = node.rawContent || '';
      const h1Title = extractTitle(raw, node.id);
      if (node.title !== h1Title) { node.title = h1Title; refreshExactCardIndex(); }
      return {
        id: node.id,
        title: h1Title,
        type: getTypeLabelByKey(node.type),
        typeKey: node.type || 'concept',
        domain: parseMetaValue(raw, 'domain') || node.folder || '',
        groups: cardGroupPaths(node),
        noteCreatedAt: parseMetaValue(raw, 'noteCreatedAt') || parseMetaValue(raw, 'createdAt') || '',
        createdAt: parseMetaValue(raw, 'noteCreatedAt') || parseMetaValue(raw, 'createdAt') || '',
        ...(parseMetaValue(raw, 'status') || node.firebaseOriginal?.status ? {status: parseMetaValue(raw, 'status') || node.firebaseOriginal.status} : {}),
        rawContent: raw,
        content: stripLeadingTitleHeading(getBodyAfterMeta(raw), h1Title || ''),
        updatedAt: new Date().toISOString(),
      };
    }

    const pendingCardSaves = new Map();
    let draftPrefix = 'cardMapDraft:v1:' + FIREBASE_CONFIG.databaseURL + '/' + FIREBASE_CARDS_PATH + ':';
    let archiveDraftPrefix='cardMapDraftArchive:v1:'+FIREBASE_CONFIG.databaseURL+'/'+FIREBASE_CARDS_PATH+':';
    const trashPath=String(FIREBASE_CARDS_PATH).replace(/\/+$/,'')+'_trash';
    let saveStatusButton,draftBackupWarning=false;
    function draftKeys() {
      try { return Object.keys(localStorage).filter(key => key.startsWith(draftPrefix)||key.startsWith(archiveDraftPrefix)); }
      catch (_) { return []; }
    }
    function refreshSaveStatus() {
      if (!saveStatusButton) return;
      const entries = [...pendingCardSaves.values()];
      const failed = entries.filter(entry => entry.failed).length;
      const drafts = draftKeys().length;
      saveStatusButton.textContent = failed ? '儲存失敗（' + failed + '）· 重試' :
        entries.length ? '儲存中（' + entries.length + '）' :
        drafts ? '有本機草稿（' + drafts + '）' : '無待儲存修改';
      if(draftBackupWarning)saveStatusButton.textContent+=' · 本機備份失敗';
      saveStatusButton.title = '開啟本機草稿管理及儲存重試';
    }
    function queueCardSave(key, delay) {
      if (firebaseSaveTimers.has(key)) clearTimeout(firebaseSaveTimers.get(key));
      firebaseSaveTimers.set(key, setTimeout(() => {
        firebaseSaveTimers.delete(key);
        flushCardSave(key);
      }, delay));
    }
    async function flushCardSave(key) {
      const entry = pendingCardSaves.get(key);
      if (!entry || entry.running) return;
      entry.running = true;
      entry.failed = false;
      refreshSaveStatus();
      try {
        const ref = getFirebaseDatabase().ref(FIREBASE_CARDS_PATH + '/' + key);
        const node = state.nodes.find(n=>n.firebaseKey===key);
        if(!node) throw Error('找不到待儲存卡片');
        const expected = node.firebaseOriginal ?? null;
        const current = (await ref.once('value')).val();
        if (!sameRecord(current, expected)) {
          entry.conflict = true;
          throw Error('雲端卡片已變更，已保留本機草稿。');
        }
        let saved;
        try { saved = await compareWrite(ref, expected, {...(current || {}), ...entry.payload}); }
        catch (error) {
          if (!sameRecord((await ref.once('value')).val(), expected)) entry.conflict = true;
          throw error;
        }
        const savedNode=state.nodes.find(n=>n.firebaseKey===key);
        if(savedNode)savedNode.firebaseOriginal=saved;
        if (pendingCardSaves.get(key) === entry) {
          pendingCardSaves.delete(key);
          try {
            if (localStorage.getItem(draftPrefix + key) === entry.serialized)
              localStorage.removeItem(draftPrefix + key);
          } catch (_) {}
        }
      } catch (error) {
        console.error('Firebase 即時儲存失敗：', error);
        entry.failed = true;
        entry.attempts++;
      } finally {
        entry.running = false;
        const latest = pendingCardSaves.get(key);
        if (latest && entry.conflict) {
          latest.running = false;
          latest.failed = true;
          latest.conflict = true;
          try {
            if (localStorage.getItem(draftPrefix + key) === latest.serialized) {
              pendingCardSaves.delete(key);
              alert('雲端卡片已變更或刪除，未覆蓋雲端。請由本機草稿比較或復原，並重新載入卡片庫。');
            }
          } catch (_) {}
        } else if (latest && latest !== entry) {
          latest.running = false;
          queueCardSave(key, 0);
        } else if (latest && latest.failed && latest.attempts < 4) {
          queueCardSave(key, Math.min(30000, 1000 * 2 ** latest.attempts));
        }
        refreshSaveStatus();
      }
    }
    function scheduleFirebaseCardSave(node, delay = 420) {
      if (!node || !authController?.user) return;
      const key = escapeFirebaseKey(node.firebaseKey || node.id);
      node.firebaseKey = key;
      recordWorkspaceEdit(node.id);
      const payload = buildFirebasePayload(node);
      const serialized = JSON.stringify(payload);
      const previous = pendingCardSaves.get(key);
      const entry = { payload, serialized, running: !!previous?.running, failed: false, attempts: 0 };
      pendingCardSaves.set(key, entry);
      try {
        const localKey=draftPrefix+key,old=localStorage.getItem(localKey);
        if(!previous&&old&&old!==serialized){
          const archiveKey=archiveDraftPrefix+key+':'+Date.now()+':'+Math.random().toString(36).slice(2);
          let oldPayload;try{oldPayload=JSON.parse(old);}catch(_){oldPayload={unparsed:old};}
          localStorage.setItem(archiveKey,JSON.stringify({key,payload:oldPayload}));
        }
        localStorage.setItem(localKey,serialized);
      }catch(error){draftBackupWarning=true;console.warn('本機草稿備份失敗',error);}
      if (!entry.running) queueCardSave(key, delay);
      refreshSaveStatus();
    }
    function initSaveStatus() {
      saveStatusButton = document.createElement('button');
      saveStatusButton.type = 'button';
      saveStatusButton.setAttribute('aria-live', 'polite');
      saveStatusButton.style.cssText = 'position:fixed;bottom:12px;right:12px;z-index:1000;padding:6px 10px;font-size:12px;';
      document.body.appendChild(saveStatusButton);
      saveStatusButton.addEventListener('click',()=>openRecoveryDialog('drafts'));
      document.getElementById('openDraftsBtn')?.addEventListener('click',()=>openRecoveryDialog('drafts'));
      document.getElementById('openTrashBtn')?.addEventListener('click',()=>openRecoveryDialog('trash'));
      window.addEventListener('online', () => {
        for (const [key, entry] of pendingCardSaves) {
          if (!entry.running) { entry.attempts = 0; queueCardSave(key, 0); }
        }
      });
      window.addEventListener('beforeunload', event => {
        if (!pendingCardSaves.size&&!recoveryBusy) return;
        event.preventDefault();
        event.returnValue = '';
      });
      refreshSaveStatus();
    }


    function downloadRecoveryJSON(value,name){
      const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
      const link=document.createElement('a');link.href=url;link.download=name+'-'+Date.now()+'.json';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    function getDraftEntries(){try{return readLocalDrafts(localStorage,draftPrefix,archiveDraftPrefix);}catch(error){throw Error('無法讀取本機草稿：'+error.message);}}
    function removeDraftEntry(entry){
      if(localStorage.getItem(entry.storageKey)===entry.serialized)localStorage.removeItem(entry.storageKey);
      refreshSaveStatus();
    }
    function recoveryDialog(){
      return document.getElementById('cardRecoveryDialog');
    }
    function recoveryMessage(text){
      recoveryDialog().querySelector('[data-recovery-status]').textContent=text;
    }
    function recoveryButton(label,action){
      return workspaceButton(label,()=>Promise.resolve().then(action).catch(error=>recoveryMessage(error.message||String(error))));
    }
    function recoveryContent(){
      const dialog=recoveryDialog();
      dialog.querySelector('[data-recovery-list]').replaceChildren();
      dialog.querySelector('[data-recovery-detail]').replaceChildren();
      return dialog;
    }
    async function withRecoveryLock(fn){
      if(recoveryBusy)throw Error('另一項資料操作仍在進行。');
      // Commit the currently focused field before checking pending writes.
      if(document.activeElement?.closest('.card-editor-window'))document.activeElement.blur();
      if(pendingCardSaves.size)throw Error('仍有待儲存卡片，請先完成儲存或重試。');
      recoveryBusy=true;
      const dialog=recoveryDialog();
      const roots=[els.app,document.querySelector('.topbar'),document.getElementById('cardWindowLayer'),document.getElementById('cardWindowDock')].filter(Boolean);
      const oldInert=roots.map(el=>el.inert);roots.forEach(el=>el.inert=true);
      const close=dialog.querySelector('[data-recovery-close]');close.disabled=true;
      try{return await fn();}
      finally{roots.forEach((el,i)=>el.inert=oldInert[i]);close.disabled=false;recoveryBusy=false;}
    }
    function applyRecoveredCard(key,payload,position=null){
      if(!firebaseLibraryLoaded||layoutStorageKey!==firebaseLayoutKey)return false;
      const file=normalizeFirebaseCards({[key]:payload})[0];
      if(!file)return false;
      const raw=file.content,id=extractCardId(raw,key),title=extractTitle(raw,file.name);
      const existing=state.nodes.find(n=>n.firebaseKey===key);
      if(state.nodeMap.has(id)&&state.nodeMap.get(id)!==existing)throw Error('雲端已復原，但目前地圖有重複卡片 ID，請重新載入。');
      if(existing&&existing.id!==id)throw Error('雲端已復原，卡片 ID 已變更，請重新載入。');
      const type=parseCardType(raw),links=extractInternalLinks(raw);
      const next={id,title,folder:file.webkitRelativePath.split('/').slice(0,-1).join('/')||'root',
        path:file.webkitRelativePath,firebaseKey:key,firebaseOriginal:payload,tags:extractTags(raw),rawContent:raw,
        content:getBodyAfterMeta(raw),type,done:parseMetaValue(raw,'status')==='已確認',links,refCount:links.length,
        citeCount:0,incoming:[],outgoing:[],neighbors:new Set()};
      const node=existing||next;
      if(existing)Object.assign(existing,next);
      else{
        state.nodes.push(node);if(state.rawCards!==state.nodes)state.rawCards.push(node);
        state.nodeMap.set(id,node);
      }
      node.group=computeGroup(node,state.groupMode);
      rebuildLinkState();
      if(!existing){
        if(Array.isArray(position)&&position.length===2&&position.every(Number.isFinite)){[node.x,node.y]=position;saveLayout([node]);}
        else{node.x=state.width/2;node.y=state.height/2;arrangeLocalGraph(node,{isNew:true});saveLayout([node]);}
      }
      updateGroups();applyFiltersAndRender();updateStats();
      previewCache.delete(id);windowManager?.refreshTitle(id);refreshOpenEditors();if(previewId)queuePreviewRefresh();
      renderWorkspace();persistWorkspace();return true;
    }
    function recoveryCardSummary(container,heading,value,key){
      const title=document.createElement('h4');title.textContent=heading;container.append(title);
      const pre=document.createElement('pre');
      pre.textContent=value===null?'（雲端目前沒有這張卡片）':(typeof value?.rawContent==='string'?value.rawContent:JSON.stringify(value,null,2));
      container.append(pre);
      if(value?.updatedAt){const time=document.createElement('small');time.textContent='更新時間：'+value.updatedAt;container.append(time);}
    }
    function renderDraftList(){
      const dialog=recoveryContent(),list=dialog.querySelector('[data-recovery-list]'),entries=getDraftEntries();
      dialog.querySelector('[data-recovery-title]').textContent='本機草稿';
      const actions=document.createElement('div');actions.className='recovery-actions';
      actions.append(recoveryButton('重試待儲存',()=>{
        for(const [key,entry] of pendingCardSaves)if(!entry.running){entry.attempts=0;queueCardSave(key,0);}
        recoveryMessage('已要求重試待儲存資料。');renderDraftList();
      }),recoveryButton('匯出全部',()=>downloadRecoveryJSON(entries,'card-drafts')));
      list.append(actions);
      if(!entries.length){const e=document.createElement('p');e.textContent='目前沒有本機草稿。';list.append(e);}
      for(const entry of entries){
        const label=entry.payload?.title||entry.payload?.id||entry.key;
        list.append(recoveryButton(label+(entry.archived?'（舊草稿）':'')+(pendingCardSaves.has(entry.key)?' · 待儲存':'')+(!entry.valid?' · 格式異常':''),()=>showDraft(entry)));
      }
    }
    async function showDraft(entry){
      const dialog=recoveryDialog(),detail=dialog.querySelector('[data-recovery-detail]');
      detail.replaceChildren();recoveryCardSummary(detail,'本機草稿',entry.payload,entry.key);
      const actions=document.createElement('div');actions.className='recovery-actions';
      actions.append(recoveryButton('匯出此草稿',()=>downloadRecoveryJSON(entry,'card-draft')));
      if(!pendingCardSaves.has(entry.key))actions.append(recoveryButton('捨棄本機草稿',()=>{
        if(confirm('確定捨棄這份本機草稿？不會修改雲端。')){removeDraftEntry(entry);renderDraftList();recoveryMessage('已捨棄本機草稿。');}
      }));
      detail.append(actions);if(!entry.valid)return;
      let cloud;
      try{cloud=(await getFirebaseDatabase().ref(FIREBASE_CARDS_PATH+'/'+assertKey(entry.key)).once('value')).val();}
      catch(error){recoveryMessage('無法讀取雲端版本：'+error.message);return;}
      if(!detail.contains(actions))return; // The user switched selection while the network was busy.
      recoveryCardSummary(detail,'目前雲端版本',cloud,entry.key);
      const note=document.createElement('p');note.textContent='建議先復原為新卡片，不會覆蓋原卡。只有明確確認後才會以草稿取代原卡；若雲端版本在比對後改變，復原將中止。';detail.append(note);
      const restoreActions=document.createElement('div');restoreActions.className='recovery-actions';
      restoreActions.append(recoveryButton('復原為新卡片',async()=>{
        if(!confirm('建立新的復原卡片？原卡及其雲端內容不會改變。'))return;
        await withRecoveryLock(async()=>{
          const db=getFirebaseDatabase(),key=db.ref(FIREBASE_CARDS_PATH).push().key;assertKey(key);
          const original=entry.payload.rawContent,title=extractTitle(original,entry.payload.title||entry.payload.id);
          const newTitle=title+'（草稿復原 '+key.slice(-6)+'）';
          const raw=replaceMeta(replaceBody(original,newTitle,editableBody(original,title)),'id',key);
          const payload={...entry.payload,id:key,title:newTitle,rawContent:raw,content:editableBody(raw,newTitle),updatedAt:new Date().toISOString()};
          const result=await compareWrite(db.ref(FIREBASE_CARDS_PATH+'/'+key),null,payload);
          // Copy recovery retains the old draft until the user explicitly discards it.
          const applied=applyRecoveredCard(key,result);renderDraftList();
          recoveryMessage(applied?'已復原為新卡片；原草稿保留。':'已在雲端建立復原卡片，請重新載入 Firebase 卡片庫。原草稿保留。');
        });
      }));
      const cloudId=cloud===null?entry.payload.id:String(cloud.id||cloud.cardId||cloud._id||entry.key);
      if(cloudId===entry.payload.id)restoreActions.append(recoveryButton('復原至原卡',async()=>{
        if(!confirm('將以這份草稿取代剛才顯示的原卡內容。確定復原？'))return;
        await withRecoveryLock(async()=>{
          if(localStorage.getItem(entry.storageKey)!==entry.serialized)throw Error('本機草稿已改變，請重新選取。');
          const db=getFirebaseDatabase(),ref=db.ref(FIREBASE_CARDS_PATH+'/'+entry.key);
          // Retain a backup of the compared cloud version before any replacement.
          if(cloud!==null){
            const backup=db.ref(trashPath).push();
            await backup.set({originalKey:entry.key,payload:cloud,deletedAt:new Date().toISOString(),state:'before-draft-restore'});
          }
          const payload={...(cloud&&typeof cloud==='object'?cloud:{}),...entry.payload,updatedAt:new Date().toISOString()};
          const result=await compareWrite(ref,cloud,payload);
          removeDraftEntry(entry);
          const applied=applyRecoveredCard(entry.key,result);renderDraftList();
          recoveryMessage(applied?'草稿已復原至原卡。':'草稿已復原至雲端，請重新載入 Firebase 卡片庫。');
        });
      }));
      detail.append(restoreActions);
    }
    async function renderTrashList(){
      const dialog=recoveryContent(),list=dialog.querySelector('[data-recovery-list]');
      dialog.querySelector('[data-recovery-title]').textContent='雲端垃圾桶';
      list.textContent='讀取垃圾桶中…';
      const db=getFirebaseDatabase(),data=(await db.ref(trashPath).once('value')).val()||{};
      list.replaceChildren();
      const entries=Object.entries(data).filter(([id,r])=>validKey(id)&&r&&validKey(r.originalKey)&&r.payload!=null&&!r.restoredAt).sort((a,b)=>String(b[1].deletedAt||'').localeCompare(String(a[1].deletedAt||'')));
      list.append(recoveryButton('匯出全部備份',()=>downloadRecoveryJSON(data,'card-trash')));
      if(!entries.length){const e=document.createElement('p');e.textContent='目前沒有待復原的備份。';list.append(e);}
      for(const [id,record] of entries){
        const label=record.payload?.title||record.originalKey;
        list.append(recoveryButton(label+' · '+(record.state==='deleted'?'已刪除':record.state==='before-draft-restore'?'草稿復原前備份':'待確認備份'),()=>showTrash(id,record)));
      }
    }
    function showTrash(id,record){
      const detail=recoveryDialog().querySelector('[data-recovery-detail]');detail.replaceChildren();
      recoveryCardSummary(detail,'備份內容',record.payload,record.originalKey);
      const info=document.createElement('p');info.textContent='備份時間：'+(record.deletedAt||'未知')+'。若原卡已存在，將拒絕復原，不會覆蓋。';detail.append(info);
      const actions=document.createElement('div');actions.className='recovery-actions';
      actions.append(recoveryButton('匯出備份',()=>downloadRecoveryJSON(record,'card-trash-item')),recoveryButton('復原原卡',async()=>{
        if(!confirm('確定將這張卡片復原至原本的鍵值？不會覆蓋既有卡片。'))return;
        await withRecoveryLock(async()=>{
          const result=await restoreTrash(getFirebaseDatabase(),FIREBASE_CARDS_PATH,trashPath,id,record);
          const applied=applyRecoveredCard(result.key,result.payload,result.position);
          await renderTrashList();
          recoveryMessage((applied?'已復原卡片與原有連結。':'已復原至雲端，請重新載入 Firebase 卡片庫。')+(result.marked?'':' 備份標記更新失敗，原備份仍保留。'));
        });
      }));detail.append(actions);
    }
    function openRecoveryDialog(mode){
      const dialog=recoveryDialog();
      if(recoveryBusy)return;
      if(!dialog.open){dialog.showModal();}
      recoveryMessage('');
      if(mode==='drafts'){try{renderDraftList();}catch(error){recoveryMessage(error.message);}}
      else renderTrashList().catch(error=>recoveryMessage('讀取垃圾桶失敗：'+error.message+'。請確認 Firebase 安全規則允許該路徑。'));
    }
    function initRecoveryDialog(){
      const dialog=recoveryDialog();
      dialog.querySelector('[data-recovery-close]').addEventListener('click',()=>{if(!recoveryBusy)dialog.close();});
      dialog.addEventListener('cancel',e=>{if(recoveryBusy)e.preventDefault();});
    }

    function renameNodeId(node, nextId) {
      const oldId = node.id;
      const cleanId = String(nextId || '').trim();
      if (!cleanId || cleanId === oldId) return oldId;
      if (state.nodeMap.has(cleanId)) {
        alert('已有同 ID 卡片，請改用其他 ID。');
        return oldId;
      }
      state.nodeMap.delete(oldId);
      node.id = cleanId;
      node.firebaseKey = escapeFirebaseKey(node.firebaseKey || oldId);
      state.nodeMap.set(cleanId, node);
      refreshExactCardIndex();
      state.selectedNodeId = cleanId;
      state.centerNodeId = state.centerNodeId === oldId ? cleanId : state.centerNodeId;
      state.localGraphRootId = state.localGraphRootId === oldId ? cleanId : state.localGraphRootId;
      state.links.forEach(link => {
        if (sourceId(link) === oldId) link.source = cleanId;
        if (targetId(link) === oldId) link.target = cleanId;
      });
      state.nodes.forEach(card => {
        card.incoming = (card.incoming || []).map(id => id === oldId ? cleanId : id);
        card.outgoing = (card.outgoing || []).map(id => id === oldId ? cleanId : id);
        if (card.neighbors instanceof Set && card.neighbors.has(oldId)) {
          card.neighbors.delete(oldId);
          card.neighbors.add(cleanId);
        }
      });
      return cleanId;
    }

    function escapeRegExp(value = '') {
      return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function replaceCardTitleReferences(content, oldTitle, newTitle) {
      let text = String(content || '').replace(/\r\n?/g, '\n');
      const oldName = normalizeTitle(oldTitle);
      const nextName = normalizeTitle(newTitle);
      if (!oldName || !nextName || oldName === nextName) return text;
      const oldEsc = escapeRegExp(oldName);
      const encodedOld = encodeURIComponent(oldName);
      const encodedOldEsc = escapeRegExp(encodedOld);
      const mdOld = oldName + '.md';
      const mdNew = nextName + '.md';
      const mdOldEsc = escapeRegExp(mdOld);

      text = text.replace(new RegExp('\\[\\[' + oldEsc + '(#[^\\]|]+)?(\\|[^\\]]+)?\\]\\]', 'g'), (_, anchor = '', alias = '') => '[[' + nextName + (anchor || '') + (alias || '') + ']]');

      text = text.replace(/\[([^\]\n]+)\]\((<?[^()\n]+?\.md(?:#[^()\n]*?)?>?)(\s+"[^"\n]*")?\)/gi, (match, label, href, linkTitle='') => {
        const angle=href.startsWith('<')&&href.endsWith('>');
        const cleanHref = String(href || '').replace(/^<|>$/g,'').replace(/\\([()])/g, '$1');
        const [pathPart, hashPart = ''] = cleanHref.split('#');
        const parts = pathPart.split('/');
        const encodedFile=parts.pop()||'';let fileName;
        try{fileName=decodeURIComponent(encodedFile);}catch(_){fileName=encodedFile;}
        if (normalizeTitle(fileName) !== oldName && normalizeTitle(fileName.replace(/\.md$/i, '')) !== oldName) return match;
        parts.push(encodeURIComponent(mdNew));
        const nextHref = parts.join('/') + (hashPart ? '#' + hashPart : '');
        return '[' + (normalizeTitle(label)===oldName?nextName:label) + '](' + (angle?'<'+nextHref+'>':nextHref) + linkTitle + ')';
      });

      text = text.replace(new RegExp('\\[' + mdOldEsc + '\\]', 'gi'), '[' + mdNew + ']');
      if (encodedOld && encodedOld !== oldName) {
        text = text.replace(new RegExp(encodedOldEsc + '\\.md', 'g'), encodeURIComponent(nextName) + '.md');
      }
      return text;
    }

    function renameCardTitleAndReferences(node, nextTitle) {
      if (!node) return false;
      const oldTitle = extractFirstMarkdownH1(node.rawContent || '') || node.title || node.id;
      const cleanNextTitle = normalizeTitle(nextTitle) || '未命名卡片';
      if (normalizeTitle(oldTitle) === cleanNextTitle) return false;

      node.title = cleanNextTitle;
      node.path = node.path ? node.path.replace(/[^/\\]+\.md$/i, cleanNextTitle + '.md') : cleanNextTitle + '.md';
      node.rawContent = setLeadingTitle(node.rawContent || '', cleanNextTitle);
      node.content = getBodyAfterMeta(node.rawContent || '');

      state.nodes.forEach(card => {
        if (!card || card.id === node.id) return;
        const before = card.rawContent || '';
        const after = replaceCardTitleReferences(before, oldTitle, cleanNextTitle);
        if (after !== before) {
          card.rawContent = after;
          card.content = getBodyAfterMeta(after);
          card.links = extractInternalLinks(after);
          card.refCount = card.links.length;
          card.group = computeGroup(card, state.groupMode);
          scheduleFirebaseCardSave(card, 120);
        }
      });

      node.links = extractInternalLinks(node.rawContent || '');
      node.refCount = node.links.length;
      rebuildLinkState();
      return true;
    }
    function updateDetailField(nodeId, field, value) {
      if(recoveryBusy)return;
      let node = state.nodeMap.get(nodeId);
      if (!node) return;
      const rawValue = String(value ?? '').trim();
      if(field==='title'&&rawValue===node.title)return;
      if(field==='type'&&rawValue===node.type)return;
      if(field==='status'&&rawValue===(node.done?'已確認':'待確認'))return;
      if(['domain','noteCreatedAt'].includes(field)&&rawValue===parseMetaValue(node.rawContent,field))return;
      let shouldRerenderDetail = false;
      let shouldReapplyGraph = false;
      if (field === 'id') {
        return;
      } else if (field === 'title') {
        if (!rawValue) return;
        const changed = renameCardTitleAndReferences(node, rawValue);
        shouldRerenderDetail = changed;
        shouldReapplyGraph = changed;
      } else if (field === 'type') {
        node.type = rawValue || 'concept';
        node.rawContent = setMetaValue(node.rawContent || '', 'type', getTypeLabelByKey(node.type));
        arrangeLocalGraph(node);
       } else if (field === 'groups') {
        const paths = [...new Set(rawValue.split(/[；;]/).map(p => p.split('/').map(x => x.trim()).filter(Boolean).join('/')).filter(Boolean))];
        if (JSON.stringify(paths) === JSON.stringify(cardGroupPaths(node)) && parseMetaValue(node.rawContent || '', 'groups')) return;
        node.rawContent = setMetaValue(node.rawContent || '', 'groups', JSON.stringify(paths));
        shouldReapplyGraph = true;
      } else if (field === 'domain') {
        node.folder = rawValue || node.folder || 'root';
        node.rawContent = setMetaValue(node.rawContent || '', 'domain', rawValue);
      } else if (field === 'content') {
        const previousOutgoingIds = new Set(node.outgoing);
        const previousLinks = JSON.stringify(node.links || []);
        const previousTitle = node.title;
        const previousRaw = node.rawContent;
        node.rawContent = setBodyContent(node.rawContent || '', node.title, value);
        node.title = extractTitle(node.rawContent || '', node.id) || node.title || '未命名卡片';
        node.links = extractInternalLinks(node.rawContent || '');
        node.refCount = node.links.length;
        if (node.rawContent === previousRaw) return;
        if (previousLinks === JSON.stringify(node.links) && previousTitle === node.title) {
          node.content = getBodyAfterMeta(node.rawContent || '');
          if (state.searchQuery.trim()) applyFiltersAndRender();
          scheduleFirebaseCardSave(node);
          return;
        }
        if (previousTitle === node.title) updateOutgoingLinks(node);
        else rebuildLinkState();
        const outgoingIds = new Set(node.outgoing);
        const addedLinks = [...outgoingIds].filter(id => !previousOutgoingIds.has(id));
        const removedLinks = [...previousOutgoingIds].filter(id => !outgoingIds.has(id));
        if (addedLinks.length || removedLinks.length) {
          arrangeLocalGraph(node, { addedLinks, affectedLinks: [...addedLinks, ...removedLinks] });
        }
        // 內容新增/移除 [[卡片連結]] 後，必須重新套用目前模式與篩選，
        // 讓 state.activeLinks / activeVisibleLinkKeys 同步更新，連線才會立即出現在地圖上。
        shouldReapplyGraph = true;
      } else if (field === 'noteCreatedAt') {
        node.rawContent = setMetaValue(node.rawContent || '', 'noteCreatedAt', rawValue);
        node.rawContent = setMetaValue(node.rawContent || '', 'createdAt', rawValue);
      } else if (field === 'status') {
        node.done = rawValue === '已確認';
        node.rawContent = setMetaValue(node.rawContent || '', 'status', rawValue);
      }
      node.content = getBodyAfterMeta(node.rawContent || '');
      node.group = computeGroup(node, state.groupMode);
      state.visibleLinks = getVisibleLinks(state.links, state.nodeMap);
      updateGroups();
      if (shouldReapplyGraph) {
        applyFiltersAndRender();
      } else {
        renderGraph();
      }
      updateStats();
      scheduleFirebaseCardSave(node);
      if(shouldRerenderDetail)renderDetail(node.id);
    }

    async function deleteCard(nodeId) {
      const node = state.nodeMap.get(nodeId);
      if (!node) return;
      if(recoveryBusy)return;
      if(!firebaseLibraryLoaded||layoutStorageKey!==firebaseLayoutKey){alert('請先載入 Firebase 卡片庫，再執行雲端刪除。');return;}
      const confirmed = confirm(`確定將「${node.title || node.id}」移至垃圾桶？備份成功後才會移除原卡。`);
      if (!confirmed) return;

      const key = escapeFirebaseKey(node.firebaseKey || node.id);
      if (pendingCardSaves.has(key)) {
        alert('此卡片仍有未確認的儲存，請先完成儲存再刪除。');
        return;
      }

      let moved;
      try {
        if(!node.firebaseOriginal)throw Error('尚未取得已確認的雲端版本，請重新載入。');
        moved=await withRecoveryLock(()=>moveToTrash(getFirebaseDatabase(),FIREBASE_CARDS_PATH,trashPath,key,node.firebaseOriginal,hasPosition(node)?[node.x,node.y]:null));
      } catch (error) {
        console.error('刪除 Firebase 卡片失敗：', error);
        alert(`刪除卡片時發生錯誤：${error?.message || error}`);
        return;
      }

      state.nodes = state.nodes.filter(card => card.id !== node.id);
      state.rawCards = state.rawCards.filter(card => card.id !== node.id);
      state.nodeMap.delete(node.id);
      previewCache.delete(node.id);refreshOpenEditors();
      saveLayout([], node);
      state.links = state.links.filter(link => sourceId(link) !== node.id && targetId(link) !== node.id);
      state.visibleLinks = getVisibleLinks(state.links, state.nodeMap);

      if (state.selectedNodeId === node.id) state.selectedNodeId = null;
      if (state.centerNodeId === node.id) state.centerNodeId = null;
      if (state.localGraphRootId === node.id) {
        state.localGraphRootId = null;
        state.currentMode = 'global';
      }

      rebuildLinkState();
      updateGroups();
      applyFiltersAndRender();
      updateStats();
      updateCenterChip();
      hideTooltip();
      windowManager?.close(node.id);
      for(const key of ['recent','edited','favorites','history'])workspace[key]=workspace[key].filter(id=>id!==node.id);
      workspace.cursor=workspace.history.length-1;
      if(workspace.active===node.id)workspace.active=null;
      if(previewId===node.id){previewId=null;workspace.preview=null;els.detailPanel.innerHTML='<div class="empty">卡片已移至垃圾桶。</div>';}
      graphSelection.delete(node.id);refreshGraphSelection();renderWorkspace();persistWorkspace();
      alert(moved.marked?'卡片已移至垃圾桶，可於設定面板復原。':'卡片已移除，備份仍保留；垃圾桶狀態標記更新失敗。');
    }

    function normalizeCardTypeForMarkdown(type = '') {
      const raw = String(type || '').trim();
      const map = {
        concept: '概念卡',
        source: '資料卡',
        question: '問題卡',
        judgment: '判斷卡',
        '概念卡': '概念卡',
        '資料卡': '資料卡',
        '問題卡': '問題卡',
        '判斷卡': '判斷卡',
      };
      return map[raw] || raw || '概念卡';
    }

    function normalizeFirebaseDataToList(data) {
      if (!data) return [];
      if (Array.isArray(data)) {
        return data.filter(Boolean).map((value, index) => ({ key: String(index), value }));
      }
      if (data.cards && typeof data.cards === 'object') {
        return normalizeFirebaseDataToList(data.cards);
      }
      return Object.entries(data).map(([key, value]) => ({ key, value }));
    }

    function buildMarkdownFromFirebaseCard(card, key) {
      const value = (card && typeof card === 'object') ? card : { content: String(card || '') };
      const id = String(pickFirstValue(value, ['id', 'cardId', '_id'], key)).trim() || key;
      const type = normalizeCardTypeForMarkdown(pickFirstValue(value, ['type', 'cardType'], '概念卡'));
      const domain = String(pickFirstValue(value, ['domain', '領域', 'field', 'category', 'folder'], 'firebase')).trim() || 'firebase';
      const status = String(pickFirstValue(value, ['status', 'state', '確認狀態'], '')).trim();
      const createdAt = String(pickFirstValue(value, ['noteCreatedAt', 'createdAt', 'createdDate', 'date', '生成日期', '筆記生成日期'], '')).trim();
      const raw = String(pickFirstValue(value, ['rawContent', 'markdown', 'md'], '') || '').replace(/\r\n?/g, '\n');
      const body = String(pickFirstValue(value, ['content', 'body', 'text', '正文'], '') || '').replace(/\r\n?/g, '\n');
      const fallbackTitle = normalizeTitle(id) || '未命名卡片';
      const firebaseTitle = normalizeTitle(String(pickFirstValue(value, ['title', 'name', 'cardTitle'], '') || ''));
      const makeMeta = () => '---\n' + 'id: ' + id + '\n' + 'type: ' + type + '\n' + 'domain: ' + domain + '\n' + 'status: ' + status + '\n' + 'noteCreatedAt: ' + createdAt + '\n' + 'createdAt: ' + createdAt + '\n' + '---\n';
      const hasH1 = text => !!extractFirstMarkdownH1(text);
      const hasFrontmatter = text => /^---[\s\S]*?---\n?/m.test(String(text || ''));
      const rawH1 = extractFirstMarkdownH1(raw);
      const bodyH1 = extractFirstMarkdownH1(body);

      // 標題判定原則：優先採用 Markdown 本文自己的 H1。
      // 若 rawContent 的 H1 看起來只是舊 title 欄位產生的殘留，而 content/body 有另一個 H1，改採 content/body。
      if (bodyH1 && (!rawH1 || (firebaseTitle && rawH1 === firebaseTitle && bodyH1 !== rawH1))) {
        const meta = hasFrontmatter(raw) ? (raw.match(/^---[\s\S]*?---\n?/m)?.[0] || makeMeta()) : makeMeta();
        return meta + body.trim();
      }

      if (raw.trim()) {
        if (hasH1(raw) && hasFrontmatter(raw)) return raw.trim();
        if (hasH1(raw)) return makeMeta() + raw.trim();
        return makeMeta() + '# ' + fallbackTitle + '\n\n' + raw.trim();
      }

      if (bodyH1) return makeMeta() + body.trim();
      return makeMeta() + '# ' + fallbackTitle + '\n\n' + body.trim();
    }

    function normalizeFirebaseCards(data) {
      return normalizeFirebaseDataToList(data).map(({ key, value }) => {
        const card = (value && typeof value === 'object') ? value : { content: String(value || '') };
        const domain = String(pickFirstValue(card, ['domain', '領域', 'field', 'category', 'folder'], 'firebase')).trim() || 'firebase';
        const content = buildMarkdownFromFirebaseCard(card, key);
        const displayTitle = extractTitle(content, String(pickFirstValue(card, ['id', 'cardId', '_id'], key)).trim() || key);
        return {
          name: `${displayTitle}.md`,
          webkitRelativePath: `${domain}/${displayTitle}.md`,
          content,
          firebaseKey: key,
          firebaseOriginal: card,
        };
      });
    }

    async function loadFirebaseCards() {
      if(recoveryBusy||syncBusy||syncSuspended)return;
      if(document.activeElement?.closest('.card-editor-window'))document.activeElement.blur();
      if(pendingCardSaves.size){alert('仍有未確認的儲存，請先完成儲存。');return;}
      const btn = els.loadDemoBtn;
      const oldText = btn.textContent;
      const roots=[els.app,document.querySelector('.topbar'),document.getElementById('cardWindowLayer'),document.getElementById('cardWindowDock')].filter(Boolean);
      const inert=roots.map(x=>x.inert);
      try {
        syncSuspended=true;firebaseLibraryLoaded=false;roots.forEach(x=>x.inert=true);updateSyncStatus();
        btn.disabled = true;
        btn.textContent = '讀取 Firebase 中…';
        cleanupDetail();
        els.detailPanel.innerHTML = '<div class="empty">正在讀取 Firebase Realtime Database 卡片庫……</div>';

        const db = getFirebaseDatabase();
        const snapshot = await db.ref(FIREBASE_CARDS_PATH).once('value');
        const data = snapshot.val();
        const files = normalizeFirebaseCards(data);

        if (!files.length) {
          clearAll(true);
          firebaseLibraryLoaded=true;
          cleanupDetail();
          els.detailPanel.innerHTML = `<div class="empty">Firebase 路徑 /${escapeHtml(FIREBASE_CARDS_PATH)} 沒有讀到卡片資料。</div>`;
          return;
        }

        parseCards(files, firebaseLayoutKey);
        firebaseLibraryLoaded=true;
        cleanupDetail();
        els.detailPanel.innerHTML = `<div class="empty">已從 Firebase Realtime Database 載入 ${files.length} 張卡片。點擊圖上的節點即可在右欄查看內容。</div>`;
        restoreWorkspace();restoreLocalView();renderBookmarks();
        if(metadataSync?.status().enabled){
          try{const pulled=await metadataSync.pull();applyCloudMetadata(pulled.data);}
          catch(error){console.warn('雲端工作區讀取失敗，使用本機資料',error);}
        }
        if (!workspace.active) openCardListModal();
      } catch (error) {
        console.error('讀取 Firebase 卡片庫失敗：', error);
        const message = error?.message || String(error);
        cleanupDetail();
        els.detailPanel.innerHTML = `<div class="empty">讀取 Firebase 卡片庫時發生錯誤：${escapeHtml(message)}</div>`;
        alert(`讀取 Firebase 卡片庫時發生錯誤：${message}`);
      } finally {
        roots.forEach((x,i)=>x.inert=inert[i]);syncSuspended=false;metadataSync?.schedule();updateSyncStatus();renderBookmarks();
        btn.disabled = false;
        btn.textContent = oldText;
      }
    }


function getJSON(key,fallback){try{return JSON.parse(localStorage.getItem(key)||'null')??fallback;}catch(_){return fallback;}}
function putJSON(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true;}catch(_){return false;}}
function currentGraphView(){
  if(!state.svg?.node()||!state.width||!state.height)return null;
  return captureView(d3.zoomTransform(state.svg.node()),state.width,state.height,state.currentMode,state.localGraphRootId,els.localDepth.value);
}
function rememberGraphView(){
  if(syncApplying||syncSuspended||!state.nodes.length)return;
  const view=currentGraphView();if(!view)return;
  putJSON(localViewKey(),view);
  if(canSync()){metadataSync.stage('view','shared',view);metadataSync.commitStages();}
}
function applyGraphView(view){
  if(!validView(view))return false;
  const prev=syncApplying;syncApplying=true;
  try{
    const depth=Math.max(1,Math.min(4,Number(view.depth)||1));els.localDepth.value=depth;els.localDepthValue.value=depth;
    state.currentMode=view.mode==='local'&&state.nodeMap.has(view.root)?'local':'global';
    state.localGraphRootId=state.currentMode==='local'?view.root:null;
    applyFiltersAndRender();
    const t=viewTransform(view,state.width,state.height);
    state.svg.interrupt().call(state.zoom.transform,d3.zoomIdentity.translate(t.x,t.y).scale(t.k));
    putJSON(localViewKey(),currentGraphView());return true;
  }finally{syncApplying=prev;}
}
function restoreLocalView(){if(!applyGraphView(getJSON(localViewKey(),null)))state.svg.interrupt().call(state.zoom.transform,d3.zoomIdentity);}
function localBookmarks(){
  const raw=getJSON(bookmarkKey(),{}),out={};
  for(const [id,b] of Object.entries(raw||{}))if(validKey(id)&&b&&typeof b.name==='string'&&validView(b.view))out[id]=b;
  return out;
}
function renderBookmarks(){
  const box=document.getElementById('viewBookmarks');if(!box)return;
  box.replaceChildren();const entries=Object.entries(localBookmarks()).sort((a,b)=>String(b[1].createdAt||'').localeCompare(String(a[1].createdAt||'')));
  if(!entries.length){const e=document.createElement('span');e.className='hint';e.textContent='尚未儲存視角。';box.append(e);}
  for(const [id,b] of entries){
    const row=document.createElement('div');row.className='bookmark-row';
    row.append(workspaceButton(b.name,()=>{if(applyGraphView(b.view)){rememberGraphView();closeSidebar();}},'跳至 '+b.name),
      workspaceButton('×',()=>{if(!confirm('刪除視角書籤「'+b.name+'」？'))return;
        const all=localBookmarks();delete all[id];if(!putJSON(bookmarkKey(),all)){alert('無法儲存本機書籤。');return;}
        if(canSync()){metadataSync.stage('bookmarks',id,null);metadataSync.commitStages();}renderBookmarks();},'刪除書籤'));
    box.append(row);
  }
}
function addViewBookmark(){
  if(syncSuspended||syncBusy)return;
  if(!state.nodes.length)return alert('請先載入卡片庫。');
  const view=currentGraphView();if(!view)return;
  const name=prompt('請輸入視角書籤名稱：',state.nodeMap.get(state.localGraphRootId)?.title||'知識地圖視角')?.trim();
  if(!name)return;
  const id='b_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,10),all=localBookmarks();
  const b={name:name.slice(0,120),view,createdAt:new Date().toISOString()};all[id]=b;
  if(!putJSON(bookmarkKey(),all)){alert('無法儲存本機書籤。');return;}
  if(canSync()){metadataSync.stage('bookmarks',id,b);metadataSync.commitStages();}renderBookmarks();
}
function updateSyncStatus(s=metadataSync?.status()){
  const status=document.getElementById('cloudSyncStatus'),toggle=document.getElementById('enableCloudSyncBtn');
  if(!status||!s)return;
  toggle.textContent=s.enabled?'停用雲端同步':'啟用雲端同步';
  const msg=!s.enabled?'未啟用；使用本機記憶。':s.conflict?'同步衝突：已保留本機待同步資料，請備份後下載雲端。':s.running?'同步寫入中…':s.error?'同步失敗：'+s.error:s.count?'有 '+s.count+' 筆待同步資料':s.ready?'已連接雲端配置':'尚未連接雲端配置';
  status.textContent=msg+(s.storageFailed?'（本機佇列保存失敗）':'');
  const summary=document.getElementById('settingsSyncSummary');if(summary)summary.textContent=status.textContent;
  const ready=firebaseLibraryLoaded&&layoutStorageKey===firebaseLayoutKey&&!syncBusy&&!syncSuspended;
  toggle.disabled=!ready||s.running;
  document.getElementById('pullCloudSyncBtn').disabled=!ready||!s.enabled||s.running;
  document.getElementById('flushCloudSyncBtn').disabled=!ready||!s.enabled||s.running;
}
function backupLocalMetadata(){
  const backup={positions:Object.fromEntries(readLayout()),view:getJSON(localViewKey(),null),workspace:getJSON(workspaceKey(),workspace),bookmarks:localBookmarks(),sync:metadataSync.exportState(),createdAt:new Date().toISOString()};
  const backupKey=syncStorageKey+':backup';
  if(!putJSON(backupKey,backup))throw Error('無法建立本機配置備份，為避免遺失資料已中止。');
  return backup;
}
function applyCloudMetadata(data){
  const previous=syncApplying;syncApplying=true;
  try{
    // Only valid, existing Firebase keys are applied. Missing cloud coordinates stay local.
    for(const node of state.nodes){
      const p=data.positions?.[node.firebaseKey];if(validPosition(p))[node.x,node.y]=p;
    }
    saveLayout(state.nodes);applyFiltersAndRender();
    if(data.workspace?.shared){
      const local={...workspace,windows:windowManager.snapshot()};
      restoreWorkspace(mergeWorkspace(local,data.workspace.shared,id=>typeof id==='string'&&state.nodeMap.has(id)));
    }
    if(data.view?.shared)applyGraphView(data.view.shared);
    const books={};for(const [id,b] of Object.entries(data.bookmarks||{}))if(validKey(id)&&b&&typeof b.name==='string'&&validView(b.view))books[id]=b;
    putJSON(bookmarkKey(),books);renderBookmarks();
  }finally{syncApplying=previous;}
}
function seedCloudMetadata(){
  for(const n of state.nodes)if(hasPosition(n))metadataSync.stage('positions',String(n.firebaseKey),[n.x,n.y]);
  const view=currentGraphView();if(view)metadataSync.stage('view','shared',view);
  metadataSync.stage('workspace','shared',sharedWorkspace({...workspace,windows:windowManager.snapshot()}));
  for(const [id,b] of Object.entries(localBookmarks()))metadataSync.stage('bookmarks',id,b);
  metadataSync.commitStages();
}
async function runSyncAction(action){
  if(syncBusy||syncSuspended||recoveryBusy||!firebaseLibraryLoaded||layoutStorageKey!==firebaseLayoutKey)return;
  if(document.activeElement?.closest('.card-editor-window'))document.activeElement.blur();
  if(pendingCardSaves.size){alert('請先完成卡片儲存，再同步工作區。');return;}
  syncBusy=true;
  const roots=[els.app,document.querySelector('.topbar'),document.getElementById('cardWindowLayer'),document.getElementById('cardWindowDock')].filter(Boolean);
  const inert=roots.map(x=>x.inert);roots.forEach(x=>x.inert=true);
  updateSyncStatus();
  try{await action();}
  catch(error){alert('同步操作未完成：'+(error.message||error));}
  finally{roots.forEach((x,i)=>x.inert=inert[i]);syncBusy=false;updateSyncStatus();}
}
async function toggleMetadataSync(){
  if(metadataSync.status().enabled){if(metadataSync.status().running)return;metadataSync.setEnabled(false);return;}
  await runSyncAction(async()=>{
    const pulled=await metadataSync.pull();
    if(pulled.exists){
      if(!confirm('已找到雲端配置。將使用雲端座標、視角、工作區與書籤，並先備份本機配置。是否啟用？'))return;
      backupLocalMetadata();
      applyCloudMetadata(pulled.data);metadataSync.setEnabled(true);metadataSync.schedule();
    }else{
      if(!confirm('雲端尚無配置。是否使用目前的本機座標、視角、工作區及書籤建立同步資料？'))return;
      backupLocalMetadata();
      metadataSync.setEnabled(true);seedCloudMetadata();
    }
  });
}
async function pullMetadata(){
  await runSyncAction(async()=>{
    const s=metadataSync.status();
    if(!confirm(s.count?'將備份本機配置及待同步資料後，以雲端版本取代本機配置。確定繼續？':'下載雲端配置並套用至目前工作區？'))return;
    backupLocalMetadata();const pulled=await metadataSync.pull({discardPending:true});applyCloudMetadata(pulled.data);
  });
}
async function flushMetadata(){
  await runSyncAction(async()=>{
    if(metadataSync.status().conflict)throw Error('同步衝突尚未處理。請先匯出備份，再下載雲端。');
    if(!metadataSync.status().ready){const p=await metadataSync.pull();applyCloudMetadata(p.data);}
    await metadataSync.flush();
    const s=metadataSync.status();if(s.conflict||s.error)throw Error(s.conflict?'雲端配置已改變，未覆蓋。':s.error);
  });
}
function initMetadataSync(){
  metadataSync=createMetadataSync({storage:localStorage,key:syncStorageKey,getRef:()=>getFirebaseDatabase().ref(syncPath),onStatus:updateSyncStatus});
  document.getElementById('enableCloudSyncBtn').addEventListener('click',toggleMetadataSync);
  document.getElementById('pullCloudSyncBtn').addEventListener('click',pullMetadata);
  document.getElementById('flushCloudSyncBtn').addEventListener('click',flushMetadata);
  document.getElementById('exportSyncBackupBtn').addEventListener('click',()=>{
    try{const backup=getJSON(syncStorageKey+':backup',null);const current={positions:Object.fromEntries(readLayout()),view:getJSON(localViewKey(),null),workspace:{...workspace,windows:windowManager.snapshot()},bookmarks:localBookmarks(),sync:metadataSync.exportState()};downloadRecoveryJSON({previousBackup:backup,current},'card-workspace-backup');}catch(e){alert(e.message);}
  });
  document.getElementById('addViewBookmarkBtn').addEventListener('click',addViewBookmark);
  window.addEventListener('online',()=>{if(canSync()&&metadataSync.status().ready)metadataSync.schedule();});
  updateSyncStatus();renderBookmarks();
}

    function formatExportDate(now = new Date()) {
      const pad = (num) => String(num).padStart(2, '0');
      return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    }

    async function exportFirebaseCardsZip() {
      const btn = els.exportFirebaseZipBtn;
      if (!btn) return;
      const oldText = btn.textContent;

      try {
        if (!window.JSZip) throw new Error('JSZip 尚未載入，請重新整理頁面後再試。');
        btn.disabled = true;
        btn.textContent = '匯出中…';

        const db = getFirebaseDatabase();
        const snapshot = await db.ref(FIREBASE_CARDS_PATH).once('value');
        const data = snapshot.val();
        const files = normalizeFirebaseCards(data);
        if (!files.length) {
          alert(`Firebase 路徑 /${FIREBASE_CARDS_PATH} 沒有可匯出的卡片資料。`);
          return;
        }

        const zip = new window.JSZip();
        files.forEach((file) => {
          const safePath = String(file.webkitRelativePath || file.name || 'untitled.md')
            .replace(/^\/+/, '')
            .replace(/\.\.(\/|\\)/g, '')
            .trim() || 'untitled.md';
          zip.file(safePath, String(file.content || ''), { binary: false });
        });

        const blob = await zip.generateAsync({ type: 'blob' });
        const timestamp = formatExportDate();
        const fileName = `firebase-cards-${timestamp}.zip`;
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = fileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);

        alert(`已匯出 ${files.length} 張卡片為 ${fileName}`);
      } catch (error) {
        console.error('匯出 Firebase 卡片 ZIP 失敗：', error);
        alert(`匯出 Firebase 卡片 ZIP 失敗：${error?.message || error}`);
      } finally {
        btn.disabled = false;
        btn.textContent = oldText;
      }
    }

    function escapeHtml(str = '') {
      return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function escapeAttr(str = '') {
      return escapeHtml(str);
    }


    function clampDetailWidth(width) {
      const appWidth = els.app?.clientWidth || window.innerWidth;
      const minWidth = 280;
      const maxWidth = Math.max(minWidth, Math.min(720, appWidth - 240));
      return Math.max(minWidth, Math.min(maxWidth, width));
    }

    function setDetailWidth(width) {
      const safeWidth = clampDetailWidth(width);
      els.app?.style.setProperty('--detail-width', `${safeWidth}px`);
      try {
        localStorage.setItem('cardMapDetailWidth', String(Math.round(safeWidth)));
      } catch (err) {}
      handleResize();
      scheduleDetailContentHeightAdjust();
    }

    function restoreDetailWidth() {
      if (window.innerWidth <= 1024) return;
      let saved = null;
      try {
        saved = Number(localStorage.getItem('cardMapDetailWidth'));
      } catch (err) {}
      if (saved && Number.isFinite(saved)) {
        setDetailWidth(saved);
      }
    }

    function initColumnResizer() {
      const resizer = els.columnResizer;
      if (!resizer || !els.app) return;

      let dragging = false;

      const onMove = (clientX) => {
        const rect = els.app.getBoundingClientRect();
        const nextWidth = rect.right - clientX;
        setDetailWidth(nextWidth);
      };

      const stopDrag = () => {
        if (!dragging) return;
        dragging = false;
        resizer.classList.remove('dragging');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', stopDrag);
      };

      const handleMouseMove = (event) => {
        if (!dragging) return;
        onMove(event.clientX);
      };

      resizer.addEventListener('mousedown', (event) => {
        if (window.innerWidth <= 1024) return;
        dragging = true;
        resizer.classList.add('dragging');
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', stopDrag);
        event.preventDefault();
      });

      window.addEventListener('resize', () => {
        if (window.innerWidth <= 1024) return;
        const current = parseFloat(getComputedStyle(els.app).getPropertyValue('--detail-width'));
        if (Number.isFinite(current)) setDetailWidth(current);
        scheduleDetailContentHeightAdjust();
      });
    }

    function openSidebar() {
      document.body.classList.add('sidebar-open');
    }

    function closeSidebar() {
      document.body.classList.remove('sidebar-open');
    }

    function toggleSidebar() {
      document.body.classList.toggle('sidebar-open');
    }

    function bindEvents() {
      let searchTimer;
      els.folderInput.addEventListener('change', async (e) => {
        if (!e.target.files?.length) return;
        await readFilesFromInput(e.target.files);
        e.target.value = '';
      });

      const settingsTabs=[...document.querySelectorAll('[data-settings-tab]')];
      const settingsPages=[...document.querySelectorAll('[data-settings-page]')];
      const selectSettingsPage=id=>{
        settingsTabs.forEach(tab=>tab.setAttribute('aria-pressed',String(tab.dataset.settingsTab===id)));
        settingsPages.forEach(page=>page.hidden=page.dataset.settingsPage!==id);
      };
      settingsTabs.forEach(tab=>tab.addEventListener('click',()=>selectSettingsPage(tab.dataset.settingsTab)));
      const bookmarkMenu=document.getElementById('bookmarkMenu');
      document.addEventListener('click',e=>{if(bookmarkMenu.open&&!bookmarkMenu.contains(e.target))bookmarkMenu.open=false;});
      document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(bookmarkMenu.open)bookmarkMenu.open=false;else if(document.body.classList.contains('sidebar-open')&&!document.querySelector('dialog[open]')&&!document.querySelector('.modal.open'))closeSidebar();}});
      els.openSettingsBtn.addEventListener('click', ()=>{
        bookmarkMenu.open=false;
        document.getElementById('settingsDataSource').textContent=firebaseLibraryLoaded?'Firebase':state.nodes.length?'本機':'尚未載入';
        document.getElementById('settingsSyncSummary').textContent=document.getElementById('cloudSyncStatus').textContent;
        toggleSidebar();
      });
      els.closeSettingsBtn.addEventListener('click', closeSidebar);
      els.sidebarBackdrop.addEventListener('click', closeSidebar);
      els.topbarSearchBtn.addEventListener('click', performTopbarSearch);
      els.closeSearchModalBtn.addEventListener('click', closeSearchModal);
      els.cardListBtn.addEventListener('click', openCardListModal);
      els.closeCardListModalBtn.addEventListener('click', closeCardListModal);
      els.cardListModal.addEventListener('click', (e) => {
        if (e.target === els.cardListModal) closeCardListModal();
      });
      els.linkStatsBtn.addEventListener('click', openLinkStatsModal);
      els.closeLinkStatsModalBtn.addEventListener('click', closeLinkStatsModal);
      els.linkStatsModal.addEventListener('click', (e) => {
        if (e.target === els.linkStatsModal) closeLinkStatsModal();
      });
      els.searchModal.addEventListener('click', (e) => {
        if (e.target === els.searchModal) closeSearchModal();
      });
      els.topbarSearchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') performTopbarSearch();
      });

      els.graphModeSwitch?.addEventListener('change', (e) => {
        setGraphMode(e.target.checked ? 'local' : 'global', state.selectedNodeId);
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          closeSidebar();
          closeSearchModal();
          closeCardListModal();
        }
      });

      els.loadDemoBtn.addEventListener('click', loadFirebaseCards);
      els.exportFirebaseZipBtn?.addEventListener('click', exportFirebaseCardsZip);
      els.clearBtn.addEventListener('click', clearAll);

      els.searchInput.addEventListener('input', (e) => {
        state.searchQuery = e.target.value || '';
        clearTimeout(searchTimer);
        searchTimer = setTimeout(applyFiltersAndRender, 120);
      });

      els.filterMode.addEventListener('change', (e) => {
        state.filterMode = e.target.value;
        applyFiltersAndRender();
      });

      els.groupMode.addEventListener('change', (e) => {
        state.groupMode = e.target.value;
        applyFiltersAndRender();
        updateStats();
        if (state.selectedNodeId) renderDetail(state.selectedNodeId);
      });

      els.localDepth.addEventListener('input', () => {
        syncLocalDepthInputs(true);
        if (state.currentMode === 'local') applyFiltersAndRender();rememberGraphView();
      });
      els.localDepthValue.addEventListener('input', () => {
        syncLocalDepthInputs(false);
        if (state.currentMode === 'local') applyFiltersAndRender();rememberGraphView();
      });

      els.focusLocalBtn?.addEventListener('click', () => {
        setGraphMode('local', state.selectedNodeId);
      });

      els.showAllBtn?.addEventListener('click', () => {
        setGraphMode('global');
      });

      els.applyForceBtn.addEventListener('click', applyForceSettings);
      els.resetForceBtn.addEventListener('click', resetForceSettings);

    }

    const OWNER_EMAIL = 'pickachu.tw@gmail.com';
    let authController=null;
    const legacyKeys={layout:firebaseLayoutKey,draft:draftPrefix,archive:archiveDraftPrefix,sync:syncStorageKey};
    function initIntegratedAuth(){
      const gate=document.getElementById('authGate'), status=document.getElementById('authStatus'), signIn=document.getElementById('googleSignInBtn'), bar=document.getElementById('authUserBar');
      const roots=[...document.body.children].filter(el=>el!==gate && el.tagName!=='SCRIPT');
      let authorizedOnce=false;
      function locked(){
        if(authorizedOnce){location.reload();}
        gate.hidden=false;document.body.classList.add('auth-locked');bar.hidden=true;
        roots.forEach(el=>el.inert=true);signIn.disabled=false;status.textContent='請使用 owner 帳號登入';
      }
      locked();
      try {
        if(!firebase.apps.length)firebase.initializeApp(FIREBASE_CONFIG);
        const auth=firebase.auth();
        authController=createAuthController({auth,ownerEmail:OWNER_EMAIL,onLocked:locked,
          beforeSignOut:async()=>{
            if(syncBusy||syncSuspended||recoveryBusy||pendingCardSaves.size){alert('請先完成儲存及同步再登出');return false;}
            return true;
          },
          onAuthorized:async(user,isCurrent)=>{
            const uid=user.uid, suffix=':uid:'+uid;
            firebaseLayoutKey=legacyKeys.layout+suffix;layoutStorageKey=firebaseLayoutKey;
            draftPrefix=legacyKeys.draft+'uid:'+uid+':';archiveDraftPrefix=legacyKeys.archive+'uid:'+uid+':';
            syncStorageKey=legacyKeys.sync+suffix;
            for(const [oldKey,newKey] of [[legacyKeys.layout,firebaseLayoutKey],[legacyKeys.layout+':view',firebaseLayoutKey+':view'],[legacyKeys.layout+':bookmarks',firebaseLayoutKey+':bookmarks'],['cardMapWorkspace:v1:'+legacyKeys.layout,'cardMapWorkspace:v1:'+firebaseLayoutKey],['cardMapWorkspace:v2:'+legacyKeys.layout,'cardMapWorkspace:v2:'+firebaseLayoutKey],[legacyKeys.sync,syncStorageKey],[legacyKeys.sync+':backup',syncStorageKey+':backup']]){
              const value=localStorage.getItem(oldKey);if(value!==null&&localStorage.getItem(newKey)===null)localStorage.setItem(newKey,value);
            }
            const conflicts=[...migrateLegacyDrafts(localStorage,legacyKeys.draft,uid),...migrateLegacyDrafts(localStorage,legacyKeys.archive,uid)];
            if(conflicts.length)alert('有舊版草稿衝突，原始草稿已保留。');
            if(!isCurrent())return;
            authorizedOnce=true;
            initMetadataSync();
            roots.forEach(el=>el.inert=false);gate.hidden=true;document.body.classList.remove('auth-locked');bar.hidden=false;
            document.getElementById('authUserEmail').textContent=user.email;
            document.getElementById('authUserUid').textContent=user.uid;
            await loadFirebaseCards();
            if(!isCurrent())location.reload();
          }});
        signIn.onclick=async()=>{signIn.disabled=true;try{await authController.signIn(new firebase.auth.GoogleAuthProvider());}catch(e){status.textContent=e.message;signIn.disabled=false;}};
        document.getElementById('signOutBtn').onclick=async()=>{try{if(await authController.signOut())location.reload();}catch(e){status.textContent=e.message;}};
        document.getElementById('authGateSignOutBtn').hidden=false;
        document.getElementById('authGateSignOutBtn').onclick=async()=>{if(pendingCardSaves.size||syncBusy||syncSuspended||recoveryBusy){alert('請先完成儲存及同步再登出');return;}await auth.signOut();location.reload();};
        document.getElementById('copyUidBtn').onclick=()=>navigator.clipboard.writeText(authController.user.uid);
        authController.start();
      }catch(e){status.textContent=e.message;signIn.disabled=true;}
    }
    initGraph();
    bindEvents();
    initSaveStatus();
    initRecoveryDialog();
    initWorkspace();
    initGraphTools();
    initColumnResizer();
    restoreDetailWidth();
    updateCenterChip();
    updateModeChip();
    initIntegratedAuth();
