import {card} from '../assets/js/exchange/schema.js';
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
}
function select(c){
 active=c;list();$('#empty').hidden=!!c;$('#editor').hidden=!c;$('#props').replaceChildren();$('#links').replaceChildren();
 if(!c)return;
 $('#title').value=c.title;$('#body').value=c.body;
 $('#props').textContent=[c.id,c.createdAt,...c.groups,...c.issues].join(' · ');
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
 const cards=await Promise.all(files.filter(f=>/\.md$/i.test(f.name)).map(async f=>card(await f.text(),f.name.slice(0,-3))));
 if(!cards.length)throw Error('找不到 Markdown');
 workspace.cards=cards;refresh();select(cards[0]);status(cards.length+' 張卡片');
 }catch(error){status(error.message)}finally{e.target.value=''}
}
$('#files').onchange=$('#folder').onchange=load;
