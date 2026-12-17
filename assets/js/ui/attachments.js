import {imageMarkdown} from '../exchange/schema.js';
export function filename(path,alt){
 return alt || (path.startsWith('data:')?'image.'+path.slice(11).split(';')[0]:path.split('/').pop().split('?')[0]) || 'image';
}
export function attachmentHTML(path,alt,escape,source){
 const name=filename(path,alt);
 return '<span class="note-image" role="button" tabindex="0" aria-expanded="false" contenteditable="false" data-path="'+escape(path)+'" data-source="'+escape(source||imageMarkdown(alt,path))+'">'+escape(name)+'</span>';
}
export function bindImages(root,resolve,actions){
 for(const el of root.querySelectorAll('.note-image')){
  if(el.dataset.ready)continue;
  el.dataset.ready='1';
  const path=el.dataset.path;
  let preview,expanded;
  async function show(floating){
   const img=document.createElement('img');
   img.className=floating?'image-hover':'image-open';img.alt=el.firstChild.textContent;
   img.referrerPolicy='no-referrer';
   if(floating){
    const r=el.getBoundingClientRect();
    img.style.left=Math.max(4,Math.min(r.left,innerWidth-330))+'px';
    img.style.top=(r.bottom+245<innerHeight?r.bottom+5:Math.max(0,r.top-245))+'px';
    document.body.append(img);preview=img;
   }else{el.append(img);expanded=img;el.setAttribute('aria-expanded','true')}
   img.onerror=()=>el.classList.add('missing');
   try{const url=await resolve(path);if(img.isConnected)img.src=url}
   catch(e){img.onerror();img.alt=e.message}
  }
  function leave(){preview?.remove();preview=null}
  function toggle(e){
   e.preventDefault();e.stopPropagation();leave();
   if(expanded){expanded.remove();expanded=null;el.setAttribute('aria-expanded','false')}else show(false);
  }
  el.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse'&&!expanded&&!preview)show(true)});
  el.addEventListener('pointerleave',leave);
  el.addEventListener('click',toggle);
  el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' ')toggle(e)});
  if(actions)el.addEventListener('contextmenu',e=>{e.preventDefault();e.stopPropagation();leave();actions(el)});
 }
}
