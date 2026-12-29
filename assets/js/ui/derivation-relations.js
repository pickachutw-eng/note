import { derivationIds } from '../core/derivations.js';

function el(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
}
function button(text, title, action, className) {
  const item = el('button', className, text);
  item.type = 'button';
  item.title = title;
  item.setAttribute('aria-label', title);
  item.addEventListener('click', action);
  return item;
}

export function derivationSignature(node, state) {
  return JSON.stringify([
    (node.derivationIncoming || []).map(id => [id,state.nodeMap.get(id)?.title]),
    derivationIds(node.rawContent).map(id => [id,state.nodeMap.get(id)?.title]),
  ]);
}

export function renderDerivationRelations(root, node, state, { selectNode, change, showTooltip, hideTooltip } = {}) {
  const signature = derivationSignature(node, state);
  if (root.dataset.signature === signature) return;
  root.dataset.signature = signature;
  root.replaceChildren();
  const columns = el('div','derivation-columns');
  root.append(el('h4','derivation-title','上下手'),columns);
  for (const [direction, label, ids] of [
    ['incoming', '推導自', node.derivationIncoming || []],
    ['outgoing', '推導出', derivationIds(node.rawContent)],
  ]) {
    const column = el('section','derivation-column');
    column.dataset.derivationDirection = direction;
    const heading = el('div','derivation-heading');
    heading.append(el('span','',label));
    const list = el('div','derivation-list');
    const search = el('div','derivation-search');
    search.hidden = true;
    const apply = (id, remove) => change?.(direction === 'incoming'
      ? {sourceId:id,targetId:node.id,remove}
      : {sourceId:node.id,targetId:id,remove});
    if (change) {
      const add = button('＋','新增'+label, () => {
        search.hidden = !search.hidden;
        if (!search.hidden) { draw(); input.focus(); }
      }, 'derivation-add');
      heading.append(add);
      const input = el('input','derivation-search-input');
      input.placeholder='搜尋卡片';
      input.setAttribute('aria-label','搜尋'+label+'卡片');
      const results = el('div','derivation-results');
      const draw = () => {
        results.replaceChildren();
        const q = input.value.trim().toLowerCase();
        const existing = new Set(ids);
        const matches = state.nodes.filter(card => card.id !== node.id && !card.localPreview &&
          !existing.has(card.id) && (!q || [card.title,card.id].some(t=>String(t).toLowerCase().includes(q))))
          .slice(0,30);
        for (const card of matches) {
          results.append(button(card.title,card.title+' · '+card.id,() => {
            search.hidden=true;
            apply(card.id,false);
          },'derivation-choice'));
        }
        if (!matches.length) results.append(el('div','empty','沒有符合的卡片'));
      };
      input.addEventListener('input',draw);
      input.addEventListener('keydown',event=>{
        if(event.key==='Escape'){event.preventDefault();search.hidden=true;add.focus();}
        if(event.key==='Enter'){event.preventDefault();results.querySelector('button')?.click();}
      });
      search.append(input,results);
    }
    for (const id of ids) {
      const card = state.nodeMap.get(id);
      const row = el('div','derivation-row');
      const link = button(card?.title || id, card ? '開啟 '+card.title : '目標尚未收錄或已移除', () => {
        if(card) selectNode(card.id);
      }, 'derivation-card-link');
      link.disabled = !card;
      if (card && showTooltip) {
        link.addEventListener('mouseenter',event=>showTooltip(event,card));
        link.addEventListener('mouseleave',()=>hideTooltip?.());
      }
      row.append(link);
      if(change) row.append(button('×','移除'+label+'：'+(card?.title || id),()=>apply(id,true),'derivation-remove'));
      list.append(row);
    }
    if(!ids.length) list.append(el('div','derivation-empty','—'));
    column.append(heading,list,search);
    columns.append(column);
  }
}
