// Rich-text serialization for the supported Markdown subset; source mode bypasses it.
const children=n=>Array.from(n.childNodes||[]);
const attr=(n,k)=>n?.getAttribute?.(k)||'';
const tag=n=>String(n?.tagName||'').toLowerCase();
const esc=s=>String(s||'').replace(/\u00a0/g,' ').replace(/([\\*_\x60~<>])/g,'\\$1');
const url=s=>'<'+String(s||'').replace(/[\r\n]/g,'').replace(/>/g,'%3E').replace(/</g,'%3C')+'>';
const title=s=>s?' "'+String(s).replace(/\\/g,'\\\\').replace(/"/g,'\\"').replace(/\n/g,' ')+'"':'';
function wrap(s,m){return s.trim()?s.match(/^\s*/)[0]+m+s.trim()+m+s.match(/\s*$/)[0]:s;}
function inline(n){
  if(n.nodeType===3)return esc(n.nodeValue);
  if(n.nodeType!==1)return '';
  const t=tag(n),inside=()=>children(n).map(inline).join('');
  if(n.classList?.contains('note-image'))return attr(n,'data-source');
  // Chromium can retain a link span when its entire label is replaced.
  if(n.classList?.contains('internal-card-link') && n.dataset?.renderedText != null && n.textContent !== n.dataset.renderedText) return inside();
  if(n.classList?.contains('internal-card-link'))return attr(n,'data-md-source')||'[['+(attr(n,'data-target')||n.textContent.replace(/^\[|\]$/g,''))+']]';
  if(t==='br')return '\n';
  if(t==='img')return '!['+esc(attr(n,'alt')).replace(/[\[\]]/g,'\\$&')+']('+url(attr(n,'src'))+title(attr(n,'title'))+')';
  if(t==='a' && n.hasAttribute?.('data-bare-url'))return n.textContent;
  if(t==='a')return '['+inside()+']('+url(attr(n,'href'))+title(attr(n,'title'))+')';
  if(t==='code'){
    const s=String(n.textContent||''),d='\x60'.repeat(1+Math.max(0,...(s.match(/\x60+/g)||[]).map(x=>x.length)));
    return d+(/^\x60|\x60$|^ | $/.test(s)?' '+s+' ':s)+d;
  }
  if(t==='b'||t==='strong')return wrap(inside(),'**');
  if(t==='i'||t==='em')return wrap(inside(),'*');
  if(['s','del','strike'].includes(t))return wrap(inside(),'~~');
  if(t==='u')return wrap(inside(),'++');
  let s=inside(),style=attr(n,'style').toLowerCase();
  if(/font-weight\s*:\s*(bold|[6-9]00)/.test(style))s=wrap(s,'**');
  if(/font-style\s*:\s*italic/.test(style))s=wrap(s,'*');
  if(/text-decoration(?:-line)?\s*:[^;]*underline/.test(style))s=wrap(s,'++');
  if(/text-decoration(?:-line)?\s*:[^;]*line-through/.test(style))s=wrap(s,'~~');
  return s;
}
const blocks=new Set(['p','div','section','h1','h2','h3','h4','h5','h6','ul','ol','blockquote','pre','table','hr']);
function flow(n){
  const out=[];let pending='';
  const flush=()=>{if(pending.trim())out.push(pending.trimEnd());pending='';};
  for(const c of children(n)){if(c.nodeType===1&&blocks.has(tag(c))){flush();const s=block(c);if(s.trim())out.push(s);}else pending+=inline(c);}
  flush();return out.join('\n\n');
}
function block(n){
  const t=tag(n);
  if(/^h[1-6]$/.test(t))return '#'.repeat(Number(t[1]))+' '+children(n).map(inline).join('').trim();
  if(t==='hr')return '---';
  if(t==='ul'||t==='ol'){
    let num=Number(attr(n,'start'))||1;
    return children(n).filter(c=>tag(c)==='li').map(li=>{
      const prefix=t==='ol'?(num++)+'. ':'- ',lines=flow(li).split('\n');
      return prefix+(lines.shift()||'')+lines.map(s=>'\n'+' '.repeat(prefix.length)+s).join('');
    }).join('\n');
  }
  if(t==='blockquote')return flow(n).split('\n').map(s=>'> '+s).join('\n');
  if(t==='pre'){
    const c=n.querySelector('code'),s=String((c||n).textContent||''),d='\x60'.repeat(Math.max(3,1+Math.max(0,...(s.match(/\x60+/g)||[]).map(x=>x.length))));
    const lang=(attr(c,'class').match(/(?:^|\s)language-([^\s]+)/)||[])[1]||'';
    return d+lang.replace(/[^\w+-]/g,'')+'\n'+s.replace(/\n$/,'')+'\n'+d;
  }
  if(t==='table'){
    const rows=Array.from(n.querySelectorAll('tr')).map(r=>Array.from(r.children||[]).filter(c=>['td','th'].includes(tag(c))));
    if(!rows.length)return '';
    const width=Math.max(...rows.map(r=>r.length));if(!width)return '';
    const cells=r=>Array.from({length:width},(_,i)=>r[i]?children(r[i]).map(inline).join('').replace(/\r?\n/g,' ').replace(/(?<!\\)\|/g,'\\|').trim():'');
    const line=r=>'| '+r.join(' | ')+' |';
    const align=Array.from({length:width},(_,i)=>{const s=attr(rows[0][i],'style');return /text-align:\s*center/i.test(s)?':---:':/text-align:\s*right/i.test(s)?'---:':/text-align:\s*left/i.test(s)?':---':'---';});
    return [line(cells(rows[0])),line(align),...rows.slice(1).map(r=>line(cells(r)))].join('\n');
  }
  if(t==='p')return children(n).map(inline).join('').replace(/\n+$/,'');
  return flow(n);
}
export function editorToMarkdown(root){return root?flow(root).trim():'';}
export function splitFrontmatter(raw){
  const s=String(raw||'').replace(/\r\n?/g,'\n'),m=s.match(/^---[ \t]*\n(?:[^\n]*\n)*?---[ \t]*(?:\n|$)/);
  return m?{meta:m[0],body:s.slice(m[0].length)}:{meta:'',body:s};
}
export function editableBody(raw,title){
  const {body}=splitFrontmatter(raw),m=body.match(/^(?:[ \t]*\n)*#[ \t]+([^\n]+)(?:\n|$)/);
  return m&&m[1].trim()===String(title||'').trim()?body.slice(m[0].length).replace(/^[ \t]*\n/,''):body;
}
export function replaceBody(raw,title,body){
  const {meta}=splitFrontmatter(raw);
  return (meta?meta.replace(/\n?$/,'\n'):'')+'# '+(String(title||'').trim()||'未命名卡片')+'\n\n'+String(body??'').replace(/\r\n?/g,'\n');
}
export function createRenderCache(render,{maxEntries=120,maxChars=2000000}={}){
  const entries=new Map();let size=0;
  function get(key,source){
    const old=entries.get(key);
    if(old&&old.source===source){entries.delete(key);entries.set(key,old);return old.html;}
    if(old){size-=old.size;entries.delete(key);}
    const html=render(source),cost=source.length+html.length;
    if(cost>maxChars)return html;
    entries.set(key,{source,html,size:cost});size+=cost;
    while(entries.size>maxEntries||size>maxChars){const first=entries.keys().next().value;size-=entries.get(first).size;entries.delete(first);}
    return html;
  }
  return {get,clear(){entries.clear();size=0;},delete(key){const x=entries.get(key);if(x){size-=x.size;entries.delete(key);}}};
}

export function replaceMeta(raw,key,value){
  if(!/^[A-Za-z][A-Za-z0-9_-]*$/.test(key))throw Error('Invalid metadata key');
  const {meta,body}=splitFrontmatter(raw);
  const val=String(value??'').replace(/[\r\n]+/g,' ').trim();
  const lines=meta?meta.replace(/\n$/,'').split('\n').slice(1,-1):[];
  const index=lines.findIndex(line=>new RegExp('^'+key+'[ \t]*:','i').test(line));
  if(index>=0)lines[index]=key+': '+val;else lines.push(key+': '+val);
  return '---\n'+lines.join('\n')+'\n---\n'+body;
}
export function safeDecode(value){try{return decodeURIComponent(String(value||''));}catch(_){return String(value||'');}}
