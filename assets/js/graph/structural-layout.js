import { cardMass } from './elastic-layout.js';

const positioned = n => Number.isFinite(n.x) && Number.isFinite(n.y);
const compare = (a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const vector = (x,y,maximum) => { const k=Math.min(1,maximum/(Math.hypot(x,y)||1)); return [x*k,y*k]; };
const angle = id => { let h=0; for (const c of String(id)) h=(Math.imul(h,31)+c.charCodeAt(0))|0; return (h>>>0)%360*Math.PI/180; };
const mean = (members,weighted=false) => {
  let x=0,y=0,w=0;
  for(const n of members){const m=weighted?cardMass(n):1;x+=n.x*m;y+=n.y*m;w+=m;}
  return w?{x:x/w,y:y/w}:null;
};
const unique = values => [...new Set(values)];
const EPS = .001;

// Local edit equilibrium; only an event initiates work, never a background timer.
export function settleStructure({nodes,root,radius,groupPaths=()=>[],domainFor=()=>'',linkDistance=90,isNew=false,affectedLinks=[],reason='type'}) {
  if(!positioned(root)) return [];
  const all=nodes.filter(positioned),byId=new Map(all.map(n=>[n.id,n]));
  const seeds=[root.id,...affectedLinks.filter(id=>byId.has(id))];
  const depth=new Map([[root.id,0]]);
  for(const id of seeds.slice(1))if(depth.size<65&&!depth.has(id))depth.set(id,1);
  if(!isNew) {
    for(let level=0;level<2;level++)for(const [id,d] of [...depth]){
      if(d!==level)continue;
      for(const next of byId.get(id)?.neighbors||[])if(byId.has(next)&&!depth.has(next)&&depth.size<65)depth.set(next,level+1);
    }
  }
  const points=new Map(),radii=new Map(all.map(n=>[n.id,radius(n)]));
  const add=(n,d)=>{
    const p={n,d,x:n.x,y:n.y,m:cardMass(n),r:radii.get(n.id),limit:d===0?(isNew?96:32):d===1?24:d===2?12:18};
    points.set(n.id,p);return p;
  };
  for(const [id,d] of depth)if(byId.has(id))add(byId.get(id),d);
  const move=(p,dx,dy)=>{const [x,y]=vector(p.n.x+dx-p.x,p.n.y+dy-p.y,p.limit);p.n.x=p.x+x;p.n.y=p.y+y;};
  const rootGroups=new Set(groupPaths(root)),domain=domainFor(root);
  const groupCenter=mean(all.filter(n=>n!==root&&groupPaths(n).some(g=>rootGroups.has(g))));
  const domainCenter=domain?mean(all.filter(n=>n!==root&&domainFor(n)===domain)):null;
  const edges=[],seen=new Set();
  for(const p of points.values())for(const id of p.n.neighbors||[]){
    const q=points.get(id);
    if(!q||p===q)continue;
    const key=JSON.stringify([p.n.id,q.n.id].sort());
    if(seen.has(key))continue;seen.add(key);edges.push([p,q]);
  }
  const cellSize=2*[...radii.values()].reduce((m,r)=>Math.max(m,r),1)+64;
  let recruits=0;
  for(let tick=0;tick<12;tick++){
    // Existing links pull both endpoints; a heavier card moves less.
    if(!isNew) for(const [p,q] of edges){
      let dx=q.n.x-p.n.x,dy=q.n.y-p.n.y,d=Math.hypot(dx,dy);
      const target=Math.max(linkDistance,p.r+q.r+8);
      if(d<=target||!d)continue;
      const magnitude=Math.min(6,(d-target)*.08)*(p.d===2||q.d===2?.45:1);
      move(p,dx/d*magnitude*q.m/(p.m+q.m),dy/d*magnitude*q.m/(p.m+q.m));
      move(q,-dx/d*magnitude*p.m/(p.m+q.m),-dy/d*magnitude*p.m/(p.m+q.m));
    }
    const p=points.get(root.id);
    if(!isNew){
      const pull=(center,strength,deadZone)=>{
        if(!center)return;
        const dx=center.x-root.x,dy=center.y-root.y,d=Math.hypot(dx,dy);
        if(d>deadZone){const v=Math.min(strength,(d-deadZone)*.02);move(p,dx/d*v/p.m,dy/d*v/p.m);}
      };
      pull(groupCenter,reason==='groups'?1.8:.6,linkDistance*1.5);
      pull(domainCenter,.45,linkDistance*3);
    }
    // The initial position is a soft anchor; cap per-event drift even if no equilibrium exists.
    for(const p of points.values())move(p,(p.x-p.n.x)*.08,(p.y-p.n.y)*.08);
    const grid=new Map();
    for(const n of all){const k=Math.floor(n.x/cellSize)+','+Math.floor(n.y/cellSize);if(!grid.has(k))grid.set(k,[]);grid.get(k).push(n);}
    for(const p of [...points.values()]) {
      if(p.d===3)continue;
      const cx=Math.floor(p.n.x/cellSize),cy=Math.floor(p.n.y/cellSize),near=[];
      for(let x=-1;x<=1;x++)for(let y=-1;y<=1;y++)near.push(...(grid.get((cx+x)+','+(cy+y))||[]));
      for(const n of near){
        if(p.n===n)continue;
        let q=points.get(n.id);
        if(q&&q.d!==3&&compare(p.n,q.n)>0)continue;
        let dx=n.x-p.n.x,dy=n.y-p.n.y,d=Math.hypot(dx,dy);
        const overlap=p.r+radii.get(n.id)-d;
        if(overlap<=0)continue;
        if(!d){const a=angle(p.n.id+':'+n.id);dx=Math.cos(a);dy=Math.sin(a);d=1;}
        if(!q&&recruits<24){q=add(n,3);recruits++;}
        const step=Math.min(12,overlap);
        const share=q?q.m/(p.m+q.m):1;
        move(p,-dx/d*step*share,-dy/d*step*share);
        if(q)move(q,dx/d*step*(1-share),dy/d*step*(1-share));
      }
    }
  }
  return [...points.values()].filter(p=>p.n===root||Math.hypot(p.n.x-p.x,p.n.y-p.y)>EPS).map(p=>p.n);
}

// Restore coordinates first, then seed only missing cards. Stable sort and deterministic
// rings avoid overlapping whiteboard origins and avoid disturbing already positioned cards.
export function assignMissingPositions({nodes,radius,groupPaths=()=>[],domainFor=()=>'',linkDistance=90}) {
  const ordered=[...nodes].sort(compare),byId=new Map(ordered.map(n=>[n.id,n]));
  const placed=ordered.filter(positioned),missing=ordered.filter(n=>!positioned(n));
  const changed=[];
  if(!missing.length)return changed;
  const spacing=Math.max(90,linkDistance);
  const maxR=ordered.reduce((m,n)=>Math.max(m,radius(n)),0);
  const step=Math.max(spacing,2*maxR+12);
  // Spatial hashing keeps placement bounded on large libraries.
  const grid=new Map(),key=(x,y)=>Math.floor(x/step)+','+Math.floor(y/step);
  const insert=n=>{const k=key(n.x,n.y);if(!grid.has(k))grid.set(k,[]);grid.get(k).push(n);};
  for(const n of placed)insert(n);
  const clear=(x,y,n)=>{
    const cx=Math.floor(x/step),cy=Math.floor(y/step);
    for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)for(const p of grid.get((cx+a)+','+(cy+b))||[])
      if(Math.hypot(x-p.x,y-p.y)<radius(n)+radius(p)+8)return false;
    return true;
  };
  let right=placed.length?Math.max(...placed.map(n=>n.x))+step*3:0;
  const top=placed.length?Math.min(...placed.map(n=>n.y)):0;
  const groupIndex=new Map(),domainIndex=new Map(),clusterCenters=new Map();
  const index=n=>{for(const g of groupPaths(n)){if(!groupIndex.has(g))groupIndex.set(g,[]);groupIndex.get(g).push(n);}
    const d=domainFor(n);if(d){if(!domainIndex.has(d))domainIndex.set(d,[]);domainIndex.get(d).push(n);}};
  for(const n of placed)index(n);
  const reserve=(key,count=1)=>{if(!clusterCenters.has(key)){clusterCenters.set(key,{x:right,y:top});right+=Math.max(6,Math.ceil(Math.sqrt(count))*2+3)*step;}return clusterCenters.get(key);};
  const counts=new Map();
  const cluster=n=>{const g=groupPaths(n)[0];return g?'g:'+g:domainFor(n)?'d:'+domainFor(n):'';};
  for(const n of missing){const k=cluster(n);if(k)counts.set(k,(counts.get(k)||0)+1);}
  const place=(n,center)=>{
    const a=angle(n.id);
    for(let i=0;i<4096;i++){
      const r=i===0?0:step*Math.sqrt(i);
      const x=center.x+r*Math.cos(a+i*2.399963),y=center.y+r*Math.sin(a+i*2.399963);
      if(!clear(x,y,n))continue;
      n.x=x;n.y=y;insert(n);index(n);changed.push(n);return;
    }
    // A new area outside the occupied grid is always safe.
    while(!clear(right,top,n))right+=step;
    n.x=right; n.y=top; right+=step;insert(n);index(n);changed.push(n);
  };
  const linked=n=>mean(unique(n.neighbors||[]).map(id=>byId.get(id)).filter(p=>p&&positioned(p)),true);
  const affinity=n=>mean(unique(groupPaths(n).flatMap(g=>groupIndex.get(g)||[])))||mean(domainIndex.get(domainFor(n))||[]);
  // Process connected cards by frontier, preferring known neighbors to metadata.
  let pending=missing;
  while(pending.length){
    const next=[];let progress=false;
    for(const n of pending){const center=linked(n);
      if(center){place(n,center);progress=true;}else next.push(n);}
    pending=next;if(!progress)break;
  }
  // Seed each remaining connected component once, then expand along its links.
  const unplaced=new Set(pending.map(n=>n.id));
  for(const n of pending){
    if(!unplaced.has(n.id)||(n.neighbors?.size??n.neighbors?.length??0)===0)continue;
    const component=[],queue=[n];unplaced.delete(n.id);
    for(let i=0;i<queue.length;i++){const p=queue[i];component.push(p);for(const id of p.neighbors||[])if(unplaced.delete(id)&&byId.has(id))queue.push(byId.get(id));}
    const k=cluster(n);
    const center=affinity(n)||(k?reserve(k,counts.get(k)):reserve('component:'+n.id,component.length));
    place(n,center);
    for(const p of component.slice(1))place(p,linked(p)||affinity(p)||center);
  }
  const isolated=pending.filter(n=>!positioned(n));
  const waiting=isolated.filter(n=>!cluster(n));
  for(const n of isolated){const k=cluster(n);place(n,affinity(n)||(k?reserve(k,counts.get(k)):reserve('unclassified',waiting.length)));}
  return changed;
}

// One-step undo journal. A reload/sync invalidates it; stale or deleted cards
// are never written over. The card contents are not part of this transaction.
export function createLayoutUndo() {
  let record=null;
  return {
    clear(){record=null;},
    available(key){return !!record&&record.key===key;},
    capture(key,nodes,previousFor){
      const entries=nodes.flatMap(node=>{
        const before=previousFor(node),after=[node.x,node.y];
        return Array.isArray(before)&&before.length===2&&before.every(Number.isFinite)&&after.every(Number.isFinite)&&Math.hypot(before[0]-after[0],before[1]-after[1])>.001?[[node,[...before],after]]:[];
      });
      if(entries.length)record={key,entries};
    },
    restore(key,nodeMap){
      if(!record||record.key!==key)return [];
      const changed=[];
      for(const [node,before,after] of record.entries){
        if(nodeMap.get(node.id)!==node||Math.abs(node.x-after[0])>.001||Math.abs(node.y-after[1])>.001)continue;
        [node.x,node.y]=before;changed.push(node);
      }
      record=null;return changed;
    },
  };
}
