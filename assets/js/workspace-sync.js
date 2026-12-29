// Sync metadata only, never card bodies. Each leaf is a JSON string so Firebase's
// null/empty-array normalization cannot change the compare-and-swap representation.
const sections=['positions','view','workspace'];
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const keyOK=k=>typeof k==='string'&&k.length>0&&!/[.#$\[\]\/\u0000-\u001f\u007f]/.test(k)&&!['__proto__','constructor','prototype'].includes(k);
const encode=v=>v===null?null:JSON.stringify(v);
const decode=v=>{try{return typeof v==='string'?JSON.parse(v):null;}catch(_){return null;}};
const empty=()=>Object.fromEntries(sections.map(s=>[s,{}]));
const readSections=value=>{
  const out=empty();
  for(const section of sections)for(const [k,v] of Object.entries(value?.[section]||{}))if(keyOK(k)&&typeof v==='string'&&decode(v)!==null)out[section][k]=v;
  return out;
};
export function validPosition(v){return Array.isArray(v)&&v.length===2&&v.every(n=>typeof n==='number'&&Number.isFinite(n));}
export function validView(v){return !!v&&Number.isFinite(v.cx)&&Number.isFinite(v.cy)&&Number.isFinite(v.k)&&v.k>=.02&&v.k<=4&&['global','local'].includes(v.mode);}
export function captureView(transform,width,height,mode,root,depth){
  return {cx:(width/2-transform.x)/transform.k,cy:(height/2-transform.y)/transform.k,k:transform.k,mode:mode==='local'?'local':'global',root:root||null,depth:Math.max(1,Math.min(4,Number(depth)||1))};
}
export function viewTransform(view,width,height){return {x:width/2-view.cx*view.k,y:height/2-view.cy*view.k,k:view.k};}
export function sharedWorkspace(workspace){
  const ids=a=>Array.isArray(a)?a.filter(x=>typeof x==='string').slice(0,100):[];
  return {recent:ids(workspace.recent).slice(0,50),edited:ids(workspace.edited).slice(0,50),history:ids(workspace.history),cursor:Number.isInteger(workspace.cursor)?workspace.cursor:-1,
    active:typeof workspace.active==='string'?workspace.active:null,preview:typeof workspace.preview==='string'?workspace.preview:null,
    windows:(Array.isArray(workspace.windows)?workspace.windows:[]).filter(w=>w&&typeof w.id==='string').map(w=>({id:w.id,minimized:!!w.minimized})).slice(0,100)};
}
export function mergeWorkspace(local,remote,hasCard){
  const w=sharedWorkspace(remote||{}),localWindows=new Map((local?.windows||[]).map(x=>[x.id,x]));
  for(const k of ['recent','edited','history'])w[k]=w[k].filter(hasCard);
  w.cursor=Math.max(-1,Math.min(w.cursor,w.history.length-1));
  w.active=hasCard(w.active)?w.active:null;w.preview=hasCard(w.preview)?w.preview:null;
  const used=new Set();
  w.windows=w.windows.filter(x=>hasCard(x.id)&&!used.has(x.id)&&used.add(x.id)).map(x=>({...localWindows.get(x.id),...x}));
  return {...local,...w};
}
export function createMetadataSync({storage,key,getRef,onStatus=()=>{},delay=800,positionsOnly=false,autoEnable=false}){
  let saved={};try{saved=JSON.parse(storage.getItem(key)||'{}')||{};}catch(_){}
  let enabled=autoEnable||!!saved.enabled,baseline=readSections(saved.baseline),pending=empty(),ready=false,running=false,timer=null,conflict=false,error='',storageFailed=false,stagedDirty=false;
  for(const section of sections)for(const [k,e] of Object.entries(saved.pending?.[section]||{}))if(keyOK(k)&&e&&[e.expected,e.value].every(v=>v===null||typeof v==='string'))pending[section][k]={expected:e.expected,value:e.value};
  if(positionsOnly){pending.view={};pending.workspace={};}
  const count=()=>sections.reduce((n,s)=>n+Object.keys(pending[s]).length,0);
  function status(){return {enabled,ready,running,conflict,error,count:count(),storageFailed};}
  function persist(){try{storage.setItem(key,JSON.stringify({enabled,baseline,pending}));storageFailed=false;}catch(_){storageFailed=true;}onStatus(status());}
  function schedule(){clearTimeout(timer);if(enabled&&ready&&!conflict&&count())timer=setTimeout(()=>{flush().catch(()=>{});},delay);}
  function setEnabled(value){enabled=!!value;clearTimeout(timer);if(!enabled)ready=false;persist();}
  function snapshot(){
    const out=empty();
    for(const s of sections){for(const [k,v] of Object.entries(baseline[s]))out[s][k]=decode(v);
      for(const [k,e] of Object.entries(pending[s])){if(e.value===null)delete out[s][k];else out[s][k]=decode(e.value);}}
    return out;
  }
  async function pull({discardPending=false}={}){
    if(running)throw Error('同步寫入仍在進行。');
    clearTimeout(timer);
    // Firebase once() can wait while offline. A timed-out read never applies its late result.
    let timeout;
    try{
      const result=await Promise.race([getRef().once('value'),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('讀取雲端同步資料逾時')),6500);})]);
      const remote=readSections(result.val());
      if(discardPending)pending=empty();
      baseline=remote;ready=true;error='';conflict=false;
      for(const s of sections)for(const [k,e] of Object.entries(pending[s])){
        const current=own(baseline[s],k)?baseline[s][k]:null;
        if(current===e.value)delete pending[s][k];else if(current!==e.expected)conflict=true;
      }
      persist();return {data:snapshot(),exists:(positionsOnly?['positions']:sections).some(s=>Object.keys(remote[s]).length>0)};
    }catch(e){ready=false;error=e.message||String(e);persist();throw e;}
    finally{clearTimeout(timeout);}
  }
  function stage(section,key,value){
    if(!enabled||!sections.includes(section)||(positionsOnly&&section!=='positions')||!keyOK(key))return false;
    const next=encode(value),previous=pending[section][key],expected=previous?previous.expected:(own(baseline[section],key)?baseline[section][key]:null);
    if(previous&&previous.value===next)return false;
    if(!previous&&next===expected)return false;
    stagedDirty=true;
    // Retain the entry during a write; a later change must be compared to the acknowledged value.
    if(next===expected&&!running)delete pending[section][key];
    else pending[section][key]={expected,value:next};
    return true;
  }
  function commitStages(){if(stagedDirty){stagedDirty=false;persist();schedule();}}
  async function flush(){
    clearTimeout(timer);
    if(!enabled||!ready||running||conflict||!count())return status();
    running=true;error='';onStatus(status());
    try{
      for(const s of sections){
        if(!enabled)break;
        const batch=Object.entries(pending[s]);if(!batch.length)continue;
        const ref=getRef().child(s);
        // Read once first, so the transaction starts with a populated local cache.
        const current=(await ref.once('value')).val()||{};
        const compatible=o=>batch.every(([k,e])=>(own(o,k)?o[k]:null)===e.expected||(own(o,k)?o[k]:null)===e.value);
        if(!compatible(current)){conflict=true;break;}
        const result=await ref.transaction(value=>{
          const latest=value&&typeof value==='object'?value:{};
          if(!compatible(latest))return undefined;
          const next={...latest};for(const [k,e] of batch){if(e.value===null)delete next[k];else next[k]=e.value;}
          return Object.keys(next).length?next:null;
        },undefined,false);
        if(!result.committed){conflict=true;break;}
        const confirmed=result.snapshot.val()||{};
        for(const [k,e] of batch){
          if(own(confirmed,k))baseline[s][k]=confirmed[k];else delete baseline[s][k];
          const latest=pending[s][k];
          if(!latest)continue;
          if(latest.value===e.value)delete pending[s][k];
          else{latest.expected=e.value;if(latest.value===latest.expected)delete pending[s][k];}
        }
        persist();
      }
    }catch(e){error=e.message||String(e);}
    finally{running=false;persist();if(!error&&!conflict)schedule();}
    return status();
  }
  return {status,setEnabled,pull,stage,commitStages,flush,snapshot,schedule,exportState:()=>({enabled,baseline,pending})};
}
