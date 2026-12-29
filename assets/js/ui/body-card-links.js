import {cardReference, referenceKind, setReferenceKind} from '../core/card-index.js';
import {rankMentionCards} from './editor-events.js';

// Works both in the main document and in the card-library iframe.
export function mountBodyCardLinks(root, {
  cards, currentId, parseMetaValue, canEdit, onChange, onInserted, beforeMenu, signal,
}) {
  const doc=root.ownerDocument, win=doc.defaultView;
  const picker=doc.createElement('div');
  picker.className='card-mention-popover'; picker.setAttribute('aria-label','選擇卡片');
  picker.setAttribute('aria-hidden','true'); doc.body.append(picker);
  let range=null, matches=[], active=0, menu=null;
  const hidePicker=()=>{picker.classList.remove('show');picker.setAttribute('aria-hidden','true');range=null;matches=[];active=0;};
  const hideMenu=()=>{menu?.remove();menu=null;};
  const close=()=>{hidePicker();hideMenu();};
  const listen=(el,type,handler,extra={})=>el.addEventListener(type,handler,{...extra,...(signal?{signal}:{})});
  function position(el,x,y,above) {
    el.style.left=Math.max(4,Math.min(x,win.innerWidth-el.offsetWidth-4))+'px';
    el.style.top=Math.max(4,Math.min(y+el.offsetHeight>win.innerHeight-4&&above!=null?above-el.offsetHeight:y,win.innerHeight-el.offsetHeight-4))+'px';
  }
  function insert(index) {
    const card=matches[index]; if(!card||!range||!canEdit()||!root.contains(range.commonAncestorContainer))return close();
    const title=card.title||card.id, sel=win.getSelection();
    range.deleteContents();
    const link=doc.createElement('span');link.className='internal-card-link';
    link.setAttribute('role','button');link.tabIndex=0;link.contentEditable='false';
    link.dataset.target=card.id;link.dataset.relation='reference';link.dataset.mdSource=cardReference(card.id,title);
    link.textContent='['+title+']';link.dataset.renderedText=link.textContent;
    const space=doc.createTextNode('\u00a0');
    range.insertNode(space);range.insertNode(link);
    const after=doc.createRange();after.setStartAfter(space);after.collapse(true);
    root.focus();sel.removeAllRanges();sel.addRange(after);
    close();onInserted?.();onChange();
  }
  function draw() {
    picker.replaceChildren();
    for(const [index,card] of matches.entries()){
      const b=doc.createElement('button');b.type='button';b.className='card-mention-item'+(index===active?' active':'');
      b.dataset.cardId=card.id;b.textContent=card.title||card.id;
      b.onmousedown=e=>e.preventDefault();b.onclick=()=>insert(index);picker.append(b);
    }
    if(!matches.length){const empty=doc.createElement('div');empty.className='card-mention-empty';empty.textContent='找不到相符卡片';picker.append(empty);}
  }
  function update() {
    if(!canEdit())return hidePicker();
    const sel=win.getSelection();if(!sel?.isCollapsed||!sel.rangeCount)return hidePicker();
    const caret=sel.getRangeAt(0);
    const text=caret.startContainer;
    if(text.nodeType!==3||!root.contains(text)||text.parentElement?.closest('.internal-card-link, code, pre'))return hidePicker();
    const prefix=text.data.slice(0,caret.startOffset), match=prefix.match(/\[\[([^\r\n\t\[\]]{0,60})$/);
    if(!match)return hidePicker();
    range=doc.createRange();range.setStart(text,prefix.length-match[0].length);range.setEnd(text,caret.startOffset);
    matches=rankMentionCards(cards(),currentId(),match[1].trim().toLowerCase(),parseMetaValue);
    active=Math.min(active,Math.max(0,matches.length-1));draw();picker.classList.add('show');picker.setAttribute('aria-hidden','false');
    const rect=range.getBoundingClientRect();position(picker,rect.left,rect.bottom+6,rect.top-4);
  }
  listen(root,'input',update);
  listen(root,'compositionend',()=>win.setTimeout(update,0));
  listen(root,'keyup',e=>{if(!['ArrowUp','ArrowDown','Enter','Tab','Escape'].includes(e.key))update();});
  listen(root,'keydown',e=>{
    if(!picker.classList.contains('show')||e.isComposing)return;
    if(e.key==='Escape'){e.preventDefault();hidePicker();}
    else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();active=Math.max(0,Math.min(matches.length-1,active+(e.key==='ArrowDown'?1:-1)));draw();
    } else if((e.key==='Enter'||e.key==='Tab')&&matches.length){e.preventDefault();insert(active);}
  });
  listen(root,'blur',()=>win.setTimeout(()=>{if(doc.activeElement!==root&&!picker.matches(':hover'))hidePicker();},150));
  let hold=null, suppressUntil=0;
  const cancelHold=()=>{if(hold)win.clearTimeout(hold.timer);hold=null;};
  listen(root,'pointerdown',e=>{
    cancelHold();
    const link=e.target.closest?.('.internal-card-link');
    if(e.pointerType!=='touch'||!link||!canEdit())return;
    const x=e.clientX,y=e.clientY;
    hold={x,y,timer:win.setTimeout(()=>{
      hold=null;suppressUntil=Date.now()+800;
      link.dispatchEvent(new win.MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:x,clientY:y}));
    },500)};
  });
  listen(root,'pointermove',e=>{if(hold&&Math.hypot(e.clientX-hold.x,e.clientY-hold.y)>8)cancelHold();});
  for(const type of ['pointerup','pointercancel','pointerleave'])listen(root,type,cancelHold);
  listen(root,'click',e=>{if(Date.now()<suppressUntil&&e.target.closest?.('.internal-card-link')){e.preventDefault();e.stopImmediatePropagation();}},{capture:true});
  listen(root,'contextmenu',event=>{
    const link=event.target.closest?.('.internal-card-link');
    if(!link||!root.contains(link)||!canEdit())return;
    event.preventDefault(); event.stopPropagation(); close();beforeMenu?.();
    const source=link.dataset.mdSource||'[['+link.dataset.target+']]';
    const kind=referenceKind(source);
    menu=doc.createElement('div');menu.className='graph-context-menu relation-context-menu';
    menu.setAttribute('role','menu');menu.setAttribute('aria-label','卡片連結類型');
    for(const [choice,label] of [['reference','參照'],['derivation','推導']]){
      const b=doc.createElement('button');b.type='button';b.textContent=label;b.dataset.relationChoice=choice;
      b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',String(choice===kind));
      b.onmousedown=e=>e.preventDefault();
      b.onclick=()=>{
        hideMenu();if(!canEdit()||!root.contains(link)||choice===kind)return;
        const next=setReferenceKind(source,choice);if(next===source)return;
        link.dataset.mdSource=next;link.dataset.relation=choice;onChange();
      };menu.append(b);
    }
    doc.body.append(menu);position(menu,event.clientX,event.clientY);
    menu.querySelector('[aria-checked="true"]')?.focus({preventScroll:true});
  });
  listen(doc,'pointerdown',e=>{if(menu&&!menu.contains(e.target))hideMenu();if(!root.contains(e.target)&&!picker.contains(e.target))hidePicker();},{capture:true});
  listen(doc,'keydown',e=>{if(menu&&e.key==='Escape'){e.preventDefault();hideMenu();}});
  listen(win,'resize',close);
  // Scrolling the editor (including its automatic caret scroll) should
  // reposition the picker rather than dismiss a newly typed query.
  listen(doc,'scroll',e=>{
    if(menu&&!menu.contains(e.target))hideMenu();
    if(range&&!picker.contains(e.target)){const r=range.getBoundingClientRect();position(picker,r.left,r.bottom+6,r.top-4);}
  },{capture:true});
  signal?.addEventListener('abort',()=>{cancelHold();close();picker.remove();},{once:true});
  return {close,hidePicker};
}
