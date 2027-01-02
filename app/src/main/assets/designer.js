/* The canvas is the draft. Only committed edits (not pointer moves, selections,
 * zoom or history) are published to the studio for local persistence. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id),D=PawDesign;
  const {min,max,round,abs,hypot}=Math;
  const ui=$('designer'),view=$('viewport'),board=$('board'),surface=$('artboard'),panel=$('inspector');
  const toggle=(btn,value)=>btn.setAttribute('aria-pressed',String(value));
  const px=n=>n+'px';
  window.PawDesigner=({toast,confirmAction,changed,post,openParts})=>{
    let doc,light,at=-1,pane='add',zoom=1,pan=false,pen=false,penSize=3;
    let grid=false,snap=false,editKey,pending,drag,pinch,repaint=0,seq=Date.now(),lastTap;
    const undo=[],redo=[],touches=new Map(),extra=new Set();
    const active=()=>doc.items[at];
    let multi=false;
    const ids=()=>at<0?[]:[at,...extra];
    const selected=()=>ids().map(i=>doc.items[i]);
    const group=()=>active()?.locked||active()?.hidden?[]:selected();
    const members=i=>doc.items[i]?.group?doc.items.flatMap((e,j)=>e.group===doc.items[i].group?[j]:[]):[i];
    function mark([first=-1,...others]) {
      at=first;extra.clear();for(const index of others) if(index!==first) extra.add(index);
    }
    function choose(i,append=false) {
      if(i===-1) return mark([]);
      const box=members(i),current=ids();
      if(!append||!group().length||doc.items[i].locked||doc.items[i].hidden) mark([i,...box]);
      else mark(current.includes(i)?current.filter(j=>!box.includes(j)):[...current,...box]);
    }
    function flag(i,key) {
      const value=!doc.items[i][key];
      change(()=>{
        choose(i);multi=false;
        for(const it of selected()) {
          if(!key) { delete it.hidden; delete it.locked; }
          else if(value) it[key]=true; else delete it[key];
        }
      },{keep:true});
    }
    const snapshot=()=>({doc:D.copy(doc),selection:ids()});
    function restore(state) { doc=state.doc;mark(state.selection); }
    function remember(key,before) {
      if(key&&editKey===key) return;
      editKey=key; undo.push(before||snapshot());
      if(undo.length>60) undo.shift();
      redo.length=0;
    }
    function travel(from,to) {
      if(!from.length||drag) return;
      pending=null; editKey=null; multi=false;
      to.push(snapshot()); restore(from.pop());
      if(active()&&!pen&&pane==='add') pane='props';
      if(!active()&&pane!=='layers'&&!pen) pane='add';
      changed(D.copy(doc));
      refresh();
    }
    function change(fn,{key,live=false,keep=false}={}) {
      if(drag) return;
      pending=null;
      remember(key); fn();
      changed(D.copy(doc),live);
      if(live) schedule(); else refresh(keep);
    }
    function mode(next) {
      if(drag) return;
      pane=next; pen=false; pan=false; editKey=null;
      if(next==='add') multi=false;
      refresh();
    }
    function select(index,next='props',append=false) {
      if(drag) return;
      choose(index,append);multi=false;pen=pan=false;editKey=null;pane=next;
      refresh(next==='layers');
    }
    function insert(kind,props={},focus=false) {
      if(doc.items.length>=D.limit) return toast(`一张画布最多 ${D.limit} 个元素`);
      const item=D.element(doc,kind,props);
      change(()=>{
        at=doc.items.push(item)-1; pane='props'; multi=pen=pan=false; extra.clear();
      });
      if(focus) { $('prop-value')?.focus(); $('prop-value')?.select(); }
    }
    function insertParts(items,preview=false) {
      if(drag||!items.length) return false;
      const start=doc.items.length;
      if(start+items.length>D.limit) {
        toast(`画布最多 ${D.limit} 层，还能加入 ${D.limit-start} 层`);return false;
      }
      // One history entry. Preserve links inside this selection but never link
      // to a field on the user's draft (even when the displayed value matches).
      const used=D.fields(doc),bindings=new Map(),id=D.groupId(doc);
      const copies=items.map(item=>{
        const e={...item};delete e.group;delete e.locked;delete e.hidden;
        if(items.length>1) e.group=id;
        if(e.bind) {
          if(!bindings.has(e.bind)) {
            let name=e.bind,n=2;
            while(used.has(name)) {
              const suffix=' '+n++;name=PawExchange.clip(e.bind,24-suffix.length)+suffix;
            }
            used.set(name,e.value);bindings.set(e.bind,name);
          }
          e.bind=bindings.get(e.bind);
        }
        return e;
      });
      if(preview) return {...doc,items:[...doc.items.map(e=>({...e})),...copies]};
      change(()=>{
        doc.items.push(...copies);mark(copies.map((_,i)=>start+i));
        pane='props';multi=pen=pan=false;
      });
      return true;
    }
    function operate(action) {
      const e=active();
      if(!e||e.locked||e.hidden) return;
      const list=group(),W=doc.w*8,H=doc.h*8;
      if(action==='copy'&&doc.items.length+list.length>D.limit) return toast('元素已达上限');
      change(()=>{
        const elements=doc.items;
        multi=false;
        if(action==='group') {
          const id=D.groupId(doc);for(const it of list) it.group=id;
          pane='props';
        } else if(action==='ungroup') {
          for(const it of list) delete it.group;
          extra.clear();pane='props';
        } else if(action==='grow'||action==='reduce') {
          D.scaleGroup(doc,list,list.map(it=>({...it})),action==='grow'?1.1:1/1.1,true);
        } else if(action==='delete') {
          doc.items=elements.filter(it=>!list.includes(it)); at=-1; extra.clear();
          if(pane!=='layers') pane='add';
        } else if(action==='copy') {
          const copies=elements.filter(it=>list.includes(it)).map(it=>({...it})),map=new Map();
          shift(copies,copies,8,8);
          const start=elements.length;
          for(const it of copies) {
            if(it.group) {
              if(!map.has(it.group)) map.set(it.group,D.groupId(doc));
              it.group=map.get(it.group);
            }
            elements.push(it);
          }
          mark(copies.map((_,i)=>start+i));
        } else if(['front','back','raise','lower'].includes(action)) {
          const moved=elements.filter(it=>list.includes(it)),rest=elements.filter(it=>!list.includes(it));
          const index={front:rest.length,back:0,raise:min(at+1,rest.length),lower:max(0,at-1)}[action];
          rest.splice(index,0,...moved);doc.items=rest;mark(list.map(it=>rest.indexOf(it)));
        } else if(action==='rotate') {
          const delta=(e.w-e.h)/2;
          e.turn=(e.turn+1)%4; [e.w,e.h]=[e.h,e.w]; e.x+=delta; e.y-=delta;
          D.fit(e,doc);
        } else {
          const blocks=new Map();
          for(const it of list) {
            const key=it.group||it;
            if(!blocks.has(key)) blocks.set(key,[]);
            blocks.get(key).push(it);
          }
          const anchor=blocks.size>1?D.bounds(blocks.values().next().value):{x:0,y:0,w:W,h:H};
          for(const block of blocks.values()) {
            const b=D.bounds(block),dx=anchor.x-b.x,dy=anchor.y-b.y;
            const x={left:dx,center:dx+(anchor.w-b.w)/2,right:dx+anchor.w-b.w};
            const y={top:dy,middle:dy+(anchor.h-b.h)/2,bottom:dy+anchor.h-b.h};
            shift(block,block,x[action]||0,y[action]||0);
          }
        }
      },{keep:!['delete','group','ungroup'].includes(action)});
    }
    function shift(list,originals,dx,dy) {
      const x=D.clamp(dx,-min(...originals.map(e=>e.x)),doc.w*8-max(...originals.map(e=>e.x+e.w)));
      const y=D.clamp(dy,-min(...originals.map(e=>e.y)),doc.h*8-max(...originals.map(e=>e.y+e.h)));
      list.forEach((e,i)=>{e.x=originals[i].x+x; e.y=originals[i].y+y;});
    }
    function nudge(dx,dy) {
      const list=group(); if(!list.length) return;
      change(()=>shift(list,list,dx,dy),{keep:true});
    }
    function panels(keep=false) {
      const pos=keep?panel.scrollTop:0;
      for(const button of ui.querySelectorAll('[data-pane]')) {
        toggle(button,button.dataset.pane===pane);
        button.textContent=({add:'＋ 元素',props:'属性',move:'排版',layers:`图层 ${doc.items.length}`})[button.dataset.pane];
      }
      panel.replaceChildren();
      PawInspector({panel,pane,doc,toast,at,extra,pen,penSize,select,flag,insert,change,operate,nudge,mode,openParts,
        drawMode:on=>{pen=on;pan=false;at=-1;extra.clear();refresh();},
        thickness:n=>{penSize=n;},pick});
      panel.scrollTop=pos;
    }
    function position(el,e) {
      el.style.left=100*e.x/(doc.w*8)+'%'; el.style.top=100*e.y/(doc.h*8)+'%';
      el.style.width=100*e.w/(doc.w*8)+'%'; el.style.height=100*e.h/(doc.h*8)+'%';
    }
    function render() {
      if(repaint) cancelAnimationFrame(repaint);
      repaint=0; if(ui.hidden) return;
      const e=active(),sel=$('selection');
      const info=PawLabel.render(surface,{}, {template:'custom',design:doc,w:doc.w,h:doc.h,light});
      $('emptyBoard').hidden=!!doc.items.length||pen;
      sel.hidden=!e||e.hidden||pan||pen;
      if(!sel.hidden) {
        position(sel,D.bounds(selected())); sel.classList.toggle('locked',!!e.locked);
        $('resizeGrip').hidden=!!e.locked;
      }
      board.querySelectorAll('.other-box').forEach(el=>el.remove());
      if(!sel.hidden&&extra.size) for(const i of ids()) {
        const outline=document.createElement('div'); outline.className='other-box';
        position(outline,doc.items[i]); board.append(outline);
      }
      const message=doc.items.length?(info.error||info.warning):'';
      $('designStatus').textContent=message; $('designStatus').hidden=!message;
      $('designStatus').classList.toggle('problem',!!info.error);
      $('size').querySelector('span').textContent=`${doc.w} × ${doc.h} mm`;
      $('designMeta').textContent=pan?'拖动查看纸面':pen?'手绘中':multi?`多选 · ${ids().length}`:extra.size?`${e.group&&selected().every(it=>it.group===e.group)?'组合':'已选'} · ${extra.size+1} 层`:
        e?`${e.locked?'锁定 · ':e.hidden?'隐藏 · ':''}${e.w/8} × ${e.h/8} mm`:doc.items.length?`${doc.items.length} 个元素`:'空白画布';
      $('undo').disabled=!undo.length; $('redo').disabled=!redo.length;
      $('clearBoard').disabled=!doc.items.length;
      $('gridLines').hidden=!grid;
      toggle($('multiSelect'),multi);toggle($('pan'),pan); toggle($('grid'),grid); toggle($('snap'),snap);
      board.classList.toggle('panning',pan); board.classList.toggle('drawing',pen);
    }
    function schedule() { if(!repaint) repaint=requestAnimationFrame(render); }
    function refresh(keep=false) { render(); panels(keep); }
    function sizeView() {
      if(ui.hidden) return;
      const unit=max(.1,min((view.clientWidth-44)/doc.w,(view.clientHeight-40)/doc.h))*zoom;
      board.style.width=px(doc.w*unit); board.style.height=px(doc.h*unit);
      $('gridLines').style.backgroundSize=`${unit}px ${unit}px`;
      $('fitView').textContent=round(100*zoom)+'%';
      $('enlarge').disabled=zoom>=5; $('shrink').disabled=zoom<=1;
    }
    function zoomTo(n,x,y,anchor) {
      const frame=view.getBoundingClientRect(),rect=board.getBoundingClientRect();
      const cx=x??frame.x+frame.width/2,cy=y??frame.y+frame.height/2;
      const ax=anchor?.x??(cx-rect.x)/rect.width,ay=anchor?.y??(cy-rect.y)/rect.height;
      zoom=max(1,min(5,n)); sizeView();
      const after=board.getBoundingClientRect();
      view.scrollLeft+=after.x+ax*after.width-cx; view.scrollTop+=after.y+ay*after.height-cy;
      if(zoom===1&&pan) {pan=false; render();}
    }
    new ResizeObserver(sizeView).observe(view);
    $('fitView').onclick=()=>zoomTo(1);
    $('enlarge').onclick=()=>zoomTo(zoom+.5);
    $('shrink').onclick=()=>zoomTo(zoom-.5);
    $('multiSelect').onclick=()=>{
      multi=!multi;pan=pen=false;editKey=null;
      if(multi&&!group().length) mark([]);
      if(pane!=='layers') pane='props';
      refresh();
      if(multi) toast('点选多个元素，再点一次可取消选择');
    };
    $('pan').onclick=()=>{pan=!pan; multi=pen=false; if(pan&&zoom===1) zoomTo(2); refresh(true);};
    $('grid').onclick=()=>{grid=!grid; render();};
    $('snap').onclick=()=>{snap=!snap; if(snap) grid=true; render(); toast(snap?'已吸附到 1 mm 网格与纸面中心':'已关闭吸附');};
    $('undo').onclick=()=>travel(undo,redo); $('redo').onclick=()=>travel(redo,undo);
    $('clearBoard').onclick=()=>confirmAction('清空画布','包括锁定、隐藏的图层。可用撤销恢复，不影响已保存的模板。','清空',()=>{
      change(()=>{doc.items=[];at=-1;pane='add';extra.clear();pen=multi=false;});
    });
    for(const button of ui.querySelectorAll('[data-pane]')) button.onclick=()=>mode(button.dataset.pane);

    function point(evt) {
      const r=board.getBoundingClientRect(),s=doc.w*8/r.width;
      return {x:(evt.clientX-r.x)*s,y:(evt.clientY-r.y)*s,s};
    }
    function hit({x,y,s}) {
      let close=-1;
      for(let i=doc.items.length-1;i>=0;i--) {
        const e=doc.items[i]; if(e.locked||e.hidden) continue;
        const near=min(x-e.x,y-e.y,e.x+e.w-x,e.y+e.h-y);
        if(near<0) { if(close<0&&near>=-5*s) close=i; continue; }
        if((e.fill==='none'||e.kind==='table')&&near>max(5*s,e.stroke)) {
          if(i===at) return i;
          if(e.kind==='table'&&close<0) close=i;
          continue;
        }
        return i;
      }
      return close;
    }
    function drawPoint(p) {
      const pts=drag.path,x=D.clamp(p.x,0,doc.w*8),y=D.clamp(p.y,0,doc.h*8);
      const previous=pts[pts.length-1];
      if(pts.length>=1200||previous&&hypot(previous[0]-x,previous[1]-y)<1) return;
      pts.push([x,y]);
      const xx=pts.map(v=>v[0]),yy=pts.map(v=>v[1]),left=min(...xx),top=min(...yy),w=max(1,max(...xx)-left),h=max(1,max(...yy)-top);
      const points=pts.flatMap(([a,b])=>[round((a-left)*1000/w),round((b-top)*1000/h)]);
      doc.items[at]=D.element(doc,'pen',{points,x:left-penSize/2,y:top-penSize/2,w:w+penSize,h:h+penSize,stroke:penSize});
      schedule();
    }
    function pair() {
      const [[ax,ay],[bx,by]]=[...touches.values()];
      return {x:(ax+bx)/2,y:(ay+by)/2,span:max(1,hypot(ax-bx,ay-by))};
    }
    function finish(cancel) {
      if(!drag) return;
      const g=drag; drag=null; $('guideX').hidden=$('guideY').hidden=true;
      if(g.pan) return;
      if(cancel) {restore(g.before); refresh(true);return;}
      if(!g.moved&&g.deselect!==undefined) choose(g.deselect,true);
      if(g.path||g.moved) { remember(null,g.before); pending=null; changed(D.copy(doc)); }
      if(!pen) {
        if(!active()) pane=multi?'props':'add';
        else if(pane!=='move') pane='props';
      }
      const double=!multi&&!g.moved&&!pen&&(!extra.size||active()?.group)&&['text','qr','bar'].includes(active()?.kind)&&lastTap?.index===at&&performance.now()-lastTap.time<360;
      lastTap=!g.moved&&!pen?{index:at,time:performance.now()}:null;
      if(double) pane='props';
      refresh(!double&&(g.moved||g.path)&&g.was===at);
      if(double) { const input=$('prop-value'); input?.focus(); input?.select(); }
    }
    view.onpointerdown=evt=>{
      if(evt.button!==0) return;
      evt.preventDefault(); document.activeElement?.blur(); editKey=null;
      view.setPointerCapture(evt.pointerId); touches.set(evt.pointerId,[evt.clientX,evt.clientY]);
      if(touches.size===2) {
        finish(true);
        const {x,y,span}=pair(),r=board.getBoundingClientRect();
        pinch={span,zoom,x:(x-r.x)/r.width,y:(y-r.y)/r.height}; return;
      }
      if(touches.size>1||pinch) return;
      const p=point(evt),was=at;
      if(pan) {drag={pan:true,x:evt.clientX+view.scrollLeft,y:evt.clientY+view.scrollTop};return;}
      if(pen) {
        if(doc.items.length>=D.limit) return toast('元素已达上限');
        drag={before:snapshot(),path:[],was}; at=doc.items.length; drawPoint(p); return;
      }
      const resize=evt.target===$('resizeGrip'),id=resize?at:hit(p);
      const before=snapshot(),already=id>=0&&ids().includes(id);
      const deselect=multi&&!resize&&already?id:undefined;
      if(!already&&(!multi||id>=0)) choose(id,multi);
      if(!multi&&already&&id!==at&&doc.items[id].group===active()?.group&&active()?.group) mark([id,...ids()]);
      const list=id<0?[]:group();
      drag={p,was,resize,list,deselect,before,box:list.length&&D.bounds(list),originals:list.map(e=>({...e})),x:evt.clientX,y:evt.clientY};
      render();
    };
    view.onpointermove=evt=>{
      if(!touches.has(evt.pointerId)) return;
      touches.set(evt.pointerId,[evt.clientX,evt.clientY]);
      if(pinch&&touches.size===2) {
        const {x,y,span}=pair(); zoomTo(pinch.zoom*span/pinch.span,x,y,pinch); return;
      }
      if(!drag) return;
      if(drag.pan) {view.scrollLeft=drag.x-evt.clientX;view.scrollTop=drag.y-evt.clientY;return;}
      if(drag.path) return drawPoint(point(evt));
      const e=active(),old=drag.box; if(!e||!old) return;
      let dx=evt.clientX-drag.x,dy=evt.clientY-drag.y;
      if(!drag.moved&&hypot(dx,dy)<3) return;
      drag.moved=true; dx*=drag.p.s;dy*=drag.p.s;
      const W=doc.w*8,H=doc.h*8;
      const unit=n=>snap?round(n/8)*8:round(n);
      if(drag.resize&&drag.list.length>1) {
        const k=(old.w*unit(old.w+dx)+old.h*unit(old.h+dy))/(old.w**2+old.h**2);
        D.scaleGroup(doc,drag.list,drag.originals,k);
      } else if(drag.resize) {
        e.w=D.clamp(unit(old.w+dx),2,W-e.x); e.h=D.clamp(unit(old.h+dy),2,H-e.y);
        if(e.kind==='qr'||e.kind==='icon') e.w=e.h=min(W-e.x,H-e.y,abs(dx)>abs(dy)?e.w:e.h);
        if(e.kind==='text') e.size=D.clamp(drag.originals[0].size*(e.turn%2?e.w/old.w:e.h/old.h),6,160);
      } else {
        const jump=(origin,size,delta,bound)=>{
          const center=round((bound-size)/2);
          return (snap&&abs(origin+delta-center)<=4?center:unit(origin+delta))-origin;
        };
        shift(drag.list,drag.originals,jump(old.x,old.w,dx,W),jump(old.y,old.h,dy,H));
        const box=D.bounds(drag.list);
        $('guideX').hidden=abs(box.x*2+box.w-W)>1; $('guideY').hidden=abs(box.y*2+box.h-H)>1;
      }
      schedule();
    };
    view.onpointerup=view.onpointercancel=view.onlostpointercapture=evt=>{
      if(!touches.delete(evt.pointerId)) return;
      if(pinch) {if(!touches.size) pinch=null;return;}
      finish(evt.type!=='pointerup');
    };
    ui.onkeydown=evt=>{
      if(evt.target.matches('textarea,input,select')||drag) return;
      const dirs={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      if(dirs[evt.key]) nudge(...dirs[evt.key]);
      else if(evt.key==='Delete') operate('delete');
      else if((evt.ctrlKey||evt.metaKey)&&evt.key.toLowerCase()==='z') evt.shiftKey?travel(redo,undo):travel(undo,redo);
      else return;
      evt.preventDefault();
    };

    // Local artwork and calibration use independent callbacks. A cancelled or
    // late picker must never insert a photo into the next design or undo state.
    function pick(replace=false) {
      pending={id:++seq,target:replace?active():null};
      if(window.PawAndroid) post('pickArtwork',{request:pending.id});
      else { $('artFile').value=''; $('artFile').click(); }
    }
    function photoError(token,msg) { if(token===pending) { pending=null; toast(msg||'图片读取失败'); } }
    function decode(src,token) {
      const image=new Image();
      image.onerror=()=>photoError(token);
      image.onload=()=>{
        if(token!==pending||ui.hidden) return;
        try {
          const pic=PawArt.sample(image),e=token.target;
          if(e) {
            if(doc.items.includes(e)&&!e.locked) change(()=>{e.pic=pic;});
          } else {
            const s=min(doc.w*5/pic.w,doc.h*5/pic.h);
            insert('image',{pic,w:pic.w*s,h:pic.h*s});
          }
          pending=null;
        } catch (_) { photoError(token); }
      };
      image.src=src;
    }
    $('artFile').onchange=()=>{
      const token=pending,file=$('artFile').files?.[0]; if(!token||!file) return;
      if(file.size>16*1024*1024||!/^image\/(jpeg|png|webp)$/.test(file.type)) return photoError(token,'请选择 16 MB 以内的 JPEG、PNG 或 WebP');
      const reader=new FileReader(); reader.onload=()=>decode(reader.result,token); reader.onerror=()=>photoError(token); reader.readAsDataURL(file);
    };
    function artwork(evt) {
      if(!pending||evt.request!==pending.id||pending.decoding||ui.hidden) return;
      if(!evt.jpeg) return photoError(pending,evt.error);
      pending.decoding=true; decode('data:image/jpeg;base64,'+evt.jpeg,pending);
    }
    function open(options) {
      light=options.light; doc=D.copy(options.design);
      undo.length=redo.length=0; at=-1; extra.clear(); touches.clear(); lastTap=drag=pinch=editKey=pending=null;
      multi=pen=pan=false; zoom=1; pane='add';
      $('artFile').value=''; $('guideX').hidden=$('guideY').hidden=true;
      sizeView(); view.scrollLeft=view.scrollTop=0; refresh();
    }
    function pause() {
      if(drag) finish(true);
      pending=pinch=editKey=null; touches.clear();
    }
    function back() {
      if(ui.hidden) return false;
      pause();
      if(multi||pen||pan||at!==-1||pane!=='add') {select(-1,'add');return true;}
      if(zoom>1) {zoomTo(1);return true;}
      return false;
    }
    function resume(cfg) {
      light=cfg.light;sizeView();render();
    }
    return {open,pause,resume,back,artwork,insertParts,pick,selectedIndices:()=>ids().slice(),
      busy:()=>!!(drag||pinch||pending||touches.size),composeParts:items=>insertParts(items,true),
      selection:()=>ids().sort((a,b)=>a-b).map(i=>({...doc.items[i]})),
      selectLayer:i=>select(i),mode};
  };
})();
