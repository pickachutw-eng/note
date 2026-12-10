// One independent non-modal editing window per card.
export function createWindowManager({layer,mountEditor,titleFor,onChange,onActivate}){
  const windows=new Map();let z=50;
  const notify=()=>onChange?.();
  const rect=w=>({left:parseFloat(w.el.style.left)||0,top:parseFloat(w.el.style.top)||0,width:w.el.hidden?parseFloat(w.el.style.width):w.el.offsetWidth,height:w.el.hidden?parseFloat(w.el.style.height):w.el.offsetHeight});
  function place(w,r){
    const W=Math.max(1,layer.clientWidth),H=Math.max(1,layer.clientHeight);
    const width=Math.min(W,Math.max(Math.min(280,W),Number(r.width)||500)),height=Math.min(H,Math.max(Math.min(220,H),Number(r.height)||560));
    const safe={left:Math.min(Math.max(0,Number(r.left)||0),W-width),top:Math.min(Math.max(0,Number(r.top)||0),H-height),width,height};
    for(const [key,value] of Object.entries(safe))w.el.style[key]=value+'px';
  }
  function activate(id){
    const w=windows.get(id);if(!w)return;
    w.el.hidden=false;w.el.style.zIndex=String(++z);
    for(const x of windows.values())x.el.classList.toggle('active',x===w);
    onActivate?.(id);notify();
  }
  function close(id){
    const w=windows.get(id);if(!w)return;
    w.dispose?.();w.observer?.disconnect();w.el.remove();windows.delete(id);notify();
  }
  function minimize(id){const w=windows.get(id);if(w){w.el.hidden=true;notify();}}
  function maximize(id){
    const w=windows.get(id);if(!w)return;
    if(w.restore){place(w,w.restore);w.restore=null;w.el.classList.remove('maximized');}
    else{w.restore=rect(w);place(w,{left:0,top:0,width:layer.clientWidth,height:layer.clientHeight});w.el.classList.add('maximized');}
    activate(id);
  }
  function button(text,title,action){const b=document.createElement('button');b.type='button';b.textContent=text;b.title=title;b.setAttribute('aria-label',title);b.addEventListener('click',action);return b;}
  function open(id,saved){
    if(windows.has(id)){activate(id);return windows.get(id);}
    const el=document.createElement('section');el.className='card-editor-window';el.setAttribute('role','region');el.setAttribute('aria-label',titleFor(id));
    const header=document.createElement('header');header.className='card-window-header';
    const label=document.createElement('strong');label.className='card-window-title';label.textContent=titleFor(id);
    header.append(label,button('−','最小化',()=>minimize(id)),button('□','最大化／還原',()=>maximize(id)),button('×','關閉卡片',()=>close(id)));
    const body=document.createElement('div');body.className='panel-body card-window-body';el.append(header,body);layer.append(el);
    const w={id,el,label,body,dispose:null,observer:null,restore:null};windows.set(id,w);
    const d=(windows.size-1)%7*28;
    place(w,saved||{left:24+d,top:20+d,width:Math.min(520,layer.clientWidth*.7),height:Math.min(620,layer.clientHeight*.88)});
    el.addEventListener('pointerdown',()=>{if(!el.classList.contains('active'))activate(id);},true);
    el.addEventListener('focusin',()=>{if(!el.classList.contains('active'))activate(id);});
    header.addEventListener('dblclick',e=>{if(!e.target.closest('button'))maximize(id);});
    header.addEventListener('pointerdown',e=>{
      if(e.button!==0||e.target.closest('button')||w.restore)return;
      e.preventDefault();header.setPointerCapture(e.pointerId);
      const start=rect(w),x=e.clientX,y=e.clientY;
      const move=ev=>place(w,{...start,left:start.left+ev.clientX-x,top:start.top+ev.clientY-y});
      const stop=()=>{header.removeEventListener('pointermove',move);header.removeEventListener('pointerup',stop);header.removeEventListener('pointercancel',stop);notify();};
      header.addEventListener('pointermove',move);header.addEventListener('pointerup',stop);header.addEventListener('pointercancel',stop);
    });
    try{w.dispose=mountEditor(id,body);}catch(error){close(id);throw error;}
    if(typeof ResizeObserver==='function'){w.observer=new ResizeObserver(()=>{if(!el.hidden)notify();});w.observer.observe(el);}
    activate(id);if(saved?.minimized)minimize(id);return w;
  }
  function refreshTitle(id){const w=windows.get(id);if(w){w.label.textContent=titleFor(id);w.el.setAttribute('aria-label',titleFor(id));}}
  function closeAll(){for(const id of [...windows.keys()])close(id);}
  function tile(){
    const list=[...windows.values()];if(!list.length)return;
    const cols=Math.ceil(Math.sqrt(list.length)),rows=Math.ceil(list.length/cols),width=layer.clientWidth/cols,height=layer.clientHeight/rows;
    list.forEach((w,i)=>{w.restore=null;w.el.classList.remove('maximized');w.el.hidden=false;place(w,{left:i%cols*width,top:Math.floor(i/cols)*height,width,height});});notify();
  }
  function clampAll(){for(const w of windows.values()){if(!w.el.hidden)place(w,w.restore?{left:0,top:0,width:layer.clientWidth,height:layer.clientHeight}:rect(w));}}
  function snapshot(){return [...windows.values()].map(w=>({id:w.id,...rect(w),minimized:w.el.hidden}));}
  return {windows,open,activate,close,closeAll,minimize,maximize,tile,clampAll,snapshot,refreshTitle};
}
