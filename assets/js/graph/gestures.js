export function setupGraphContextMenuNativeListenersModule({state,d3,graphSelection,refreshGraphSelection,hideTooltip,hideGraphContextMenu,getGraphPointFromClient,showGraphContextMenu}) {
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
        if(event.pointerType==='touch'||event.button!==0||event.target.closest('g.node, g.spatial-group')||gesture)return;
        event.preventDefault();event.stopPropagation();hideGraphContextMenu();
        gesture={id:event.pointerId,start:d3.pointer(event,svg),clientX:event.clientX,clientY:event.clientY,point:getGraphPointFromClient(event),moved:false,rect:null};
        window.addEventListener('pointermove',move,true);
        window.addEventListener('pointerup',finish,true);
        window.addEventListener('pointercancel',finish,true);
        window.addEventListener('blur',cancel);
      },true);
      let touchHold=null;
      const clearTouch=()=>{if(touchHold)clearTimeout(touchHold.timer);touchHold=null;};
      svg.addEventListener('pointerdown',event=>{
        if(event.pointerType!=='touch')return;
        if(!event.isPrimary){clearTouch();return;}
        const x=event.clientX,y=event.clientY,point=getGraphPointFromClient(event);
        const target=event.target.closest('g.node');const node=target?d3.select(target).datum():null;
        touchHold={x,y,id:event.pointerId,timer:setTimeout(()=>{
          touchHold=null;suppressClick=true;
          if(node?.id){graphSelection.clear();graphSelection.add(node.id);refreshGraphSelection();}
          showGraphContextMenu({clientX:x,clientY:y},point);
        },550)};
      },true);
      window.addEventListener('pointermove',e=>{if(touchHold&&e.pointerId===touchHold.id&&Math.hypot(e.clientX-touchHold.x,e.clientY-touchHold.y)>8)clearTouch();},true);
      for(const type of ['pointerup','pointercancel','blur'])window.addEventListener(type,clearTouch,true);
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
