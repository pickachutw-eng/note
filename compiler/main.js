import {mediaIssues,bindMedia,addImage,clearMedia} from './media.js';
import {showMap} from './map.js';
import {restoreRelations,references} from './relations.js';
import {collect,compile} from './import.js';
let inputs=new Map();
import {createMarkdownRenderer} from '../assets/js/ui/markdown-renderer.js';
import {normalizeTitle} from '../assets/js/core/card-index.js';
import {safeDecode} from '../assets/js/markdown-editor.js?v=1.3.7';
const $=selector=>document.querySelector(selector);
const escapeHtml=text=>String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const renderer=createMarkdownRenderer({normalizeTitle,safeDecode,escapeHtml,escapeAttr:escapeHtml,escapeRegExp:s=>s.replace(/[.*+?^$()|[\]\\]/g,'\\$&')});
let workspace={cards:[],assets:new Map()},active;
function status(text){$('footer').textContent=text}
function button(text,fn){const b=document.createElement('button');b.textContent=text;b.onclick=fn;return b}
function visible(){
 const query=$('#search').value.trim().toLowerCase(),group=$('#group').value;
 return workspace.cards.filter(c=>(!group||c.groups.includes(group))&&[c.title,c.body,c.id].some(v=>v.toLowerCase().includes(query)));
}
function list(){
 const nav=$('nav');nav.replaceChildren();
 for(const c of visible()){
 const b=button(c.title,()=>select(c));b.title=c.id;b.classList.toggle('active',active===c);nav.append(b);
 }
}
function refresh(){
 const group=$('#group'),old=group.value;
 group.replaceChildren(new Option('所有群組',''));
 for(const g of new Set(workspace.cards.flatMap(c=>c.groups)))group.add(new Option(g,g));
 group.value=old;list();
}
function render(){
 $('#preview').innerHTML=renderer.renderMarkdown(active.body);
 bindMedia($('#preview'),workspace,active,changeBody);
 const links=$('#links');links.replaceChildren();
 for(const id of new Set([...active.links,...references(workspace.cards,active).matches])){
  const target=workspace.cards.find(n=>n.id===id);
  if(target)links.append(button('→ '+target.title,()=>select(target)));
 }
 for(const el of $('#preview').querySelectorAll('.internal-card-link'))el.onclick=()=>{
  const targets=workspace.cards.filter(c=>[c.title,c.id].includes(el.dataset.target));
  if(targets.length===1)select(targets[0]);else status('無法唯一比對此引用');
 };
}
function select(c){
 active=c;list();$('#empty').hidden=!!c;$('#editor').hidden=!c;$('#props').replaceChildren();$('#links').replaceChildren();
 if(!c)return;
 $('#title').value=c.title;$('#body').value=c.body;
 $('#props').textContent=[c.id,c.createdAt,...c.groups,...c.issues,...mediaIssues(workspace,c)].join(' · ');
 render();
}
$('#search').oninput=list;$('#group').onchange=list;
$('#mode').onclick=()=>{
 const body=$('#body');body.hidden=!body.hidden;$('#preview').hidden=!body.hidden;
 $('#mode').textContent=body.hidden?'編輯 Markdown':'預覽';render();
};
for(const key of ['title','body'])$('#'+key).oninput=e=>{active[key]=e.target.value;list()};
async function load(e){
 try{
 const files=Array.from(e.target.files);
 const next=new Map(inputs);
 for(const [path,file] of await collect(files,window.JSZip))next.set(path,file);
 const result=restoreRelations(await compile(next));
 if(!result.cards.length){inputs=next;status('已讀取檔案，請加入卡片資料');return}
 if(active&&!confirm('從原始檔重新建立工作副本？目前整編修改將被取代。'))return;
 inputs=next;clearMedia();workspace=result;refresh();select(workspace.cards[0]);
 status(workspace.cards.length+' 張卡片 · 排除垃圾桶 '+workspace.trash.length+' · 衝突 '+workspace.conflicts.length+' · 未解析 '+workspace.unresolved.length);
 }catch(error){status(error.message)}finally{e.target.value=''}
}
$('#files').onchange=$('#folder').onchange=load;
$('#map').onclick=()=>showMap(visible(),select);
const history=new WeakMap();
function stack(c){if(!history.has(c))history.set(c,{undo:[],redo:[]});return history.get(c)}
function changeBody(next,travel=false){
 const s=stack(active);
 if(!travel){s.undo.push(active.body);if(s.undo.length>50)s.undo.shift();s.redo=[]}
 active.body=next;$('#body').value=next;render();list();
}
for(const [label,key,opposite] of [['復原','undo','redo'],['重做','redo','undo']]){
 $('#tools').append(button(label,()=>{
 const s=stack(active);if(!s[key].length)return;
 s[opposite].push(active.body);changeBody(s[key].pop(),true);
 }));
}
$('#body').oninput=e=>changeBody(e.target.value);
for(const event of ['paste','drop'])$('#editor').addEventListener(event,async e=>{
 const files=[...(e.clipboardData||e.dataTransfer).files].filter(f=>f.type.startsWith('image/'));
 if(!files.length)return;
 e.preventDefault();const c=active,body=c.body,input=$('#body'),at=input.hidden?body.length:input.selectionStart;
 try{
 const pieces=await Promise.all(files.map(f=>addImage(workspace,f)));
 if(active!==c||body!==c.body)throw Error('正文已變更，請重新插入');
 changeBody(body.slice(0,at)+pieces.join('\n')+body.slice(at));
 }catch(e){status(e.message)}
});
$('#editor').ondragover=e=>e.preventDefault();
