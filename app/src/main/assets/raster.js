/* Free layouts use the same 203 dpi output path as stock labels. No editor
 * controls are drawn here. All geometry below is in final device dots. */
(() => {
  'use strict';
  const D=PawDesign,L=PawLabel,{min,max,round,floor}=Math;
  function box(e,sx,sy) {
    const x=round(e.x*sx),y=round(e.y*sy);
    return {x,y,w:max(1,round((e.x+e.w)*sx)-x),h:max(1,round((e.y+e.h)*sy)-y)};
  }
  function placement(cfg) {
    const area=PawCalibration.geometry(cfg.w,cfg.h,cfg.calibration);
    const zoom=max(.65,min(1.35,cfg.contentScale||1));
    const W=round(area.width*zoom),H=round(area.height*zoom);
    const dx=area.x+round((area.width-W)/2)+round((cfg.offsetX||0)*8),dy=area.y+round((area.height-H)/2)+round((cfg.offsetY||0)*8);
    const sx=W/(cfg.design.w*8),sy=H/(cfg.design.h*8);
    return {area,W,H,dx,dy,sx,sy,scale:min(sx,sy)};
  }
  function orient(c,turn,w,h) {
    if(turn===1) c.transform(0,1,-1,0,w,0);
    if(turn===2) c.transform(-1,0,0,-1,w,h);
    if(turn===3) c.transform(0,-1,1,0,0,h);
  }
  function text(c,e,value,w,h,scale,light,warn,fail) {
    if(!value.trim()) return;
    const face=e.face==='mono'?L.mono:e.face==='serif'?'"Noto Serif CJK SC",serif':L.sans;
    const pad=e.reverse?max(1,round(2*scale)):0,span=max(1,w-2*pad),height=max(1,h-2*pad);
    let size=min(max(6,round(e.size*scale)),height),lines;
    function measure() {
      c.font=`${e.italic?'italic ':''}${e.bold?700:400} ${size}px ${face}`;
      lines=[];
      for(const row of value.split('\n')) {
        if(!e.wrap) { lines.push(row); continue; }
        let part='';
        for(const ch of row) {
          if(part&&c.measureText(part+ch).width>span) { lines.push(part); part=''; }
          part+=ch;
        }
        lines.push(part);
      }
      return size*(lines.length*1.12-.12)<=height+.1&&lines.every(s=>c.measureText(s).width<=span);
    }
    // Wrap before shrinking. Search at most eight font sizes, even for long input.
    if(!measure()) {
      let low=min(6,size),high=size;
      while(high>low) {
        size=Math.ceil((high+low)/2);
        if(measure()) low=size; else high=size-1;
      }
      size=low; measure();
    }
    if(size*(lines.length*1.12-.12)>height+.1||lines.some(s=>c.measureText(s).width>span*1.3))
      fail('文字放不下，请拉大文字框、换行或精简内容');
    else if(size<12) warn('有小字，建议先试印一张');
    if(e.reverse) { c.fillRect(0,0,w,h); c.fillStyle=c.strokeStyle='white'; }
    c.textBaseline='middle'; c.textAlign=e.align;
    const align=e.align==='left'?0:e.align==='right'?1:.5, tx=round(pad+align*span);
    lines.forEach((s,i)=>{
      const mid=h/2+(i-(lines.length-1)/2)*size*1.12;
      const y=round(mid+size*.035);
      c.fillText(s,tx,y,span);
      if(e.bold&&size>=13) {
        c.lineWidth=light?.22:.35; c.lineJoin='round'; c.strokeText(s,tx,y,span);
      }
      if(e.underline) {
        const len=min(span,c.measureText(s).width);
        c.fillRect(round(tx-align*len),min(h-1,round(mid+.46*size)),round(len),max(1,round(size/18)));
      }
    });
  }
  function shape(c,e,w,h,scale,light) {
    const width=min(max(1,round(e.stroke*scale)),max(1,e.kind==='line'?h:min(w,h)-1));
    const a=width/2,b=w-a,t=h-a;
    c.lineWidth=width; c.lineJoin='round';
    if(e.style==='dash') c.setLineDash([width*4,width*2]);
    if(e.style==='dot') c.setLineDash([width,width*2]);
    const stagger=e.style==='band', depth=min(width,max(1,floor(h/2)));
    function horizontal(from,end,y,flip) {
      if(stagger) L.band(c,light,round(from),round(end),round(y),depth,flip);
      else { c.beginPath(); c.moveTo(from,y); c.lineTo(end,y); c.stroke(); }
    }
    if(e.kind==='line') {
      const start=min(w*.35,h*.56,width*5);
      horizontal(0,e.arrow?w-start/2:w,floor((h-width)/2)+a);
      if(e.arrow) {
        c.setLineDash([]); c.beginPath(); c.moveTo(w-start,h/2-start*.82);
        c.lineTo(w-width/2,h/2); c.lineTo(w-start,h/2+start*.82); c.stroke();
      }
    } else if(e.kind==='pen') {
      c.lineCap='round'; c.beginPath();
      const p=e.points;
      for(let i=0;i<p.length;i+=2) {
        const x=a+p[i]*(w-width)/1000,y=a+p[i+1]*(h-width)/1000;
        if(!i) { c.moveTo(x,y); c.lineTo(x,y); } else c.lineTo(x,y);
      }
      c.stroke();
    } else if(e.kind==='table') {
      for(let i=0;i<=e.rows;i++) {
        const y=stagger?depth+(h-2*depth)*i/e.rows:a+round((h-width)*i/e.rows);
        horizontal(0,w,y,i===e.rows);
      }
      for(let i=0;i<=e.cols;i++) {
        const x=a+round((w-width)*i/e.cols);
        c.beginPath(); c.moveTo(x,0); c.lineTo(x,h); c.stroke();
      }
    } else {
      const inset=e.kind==='rect'&&stagger?min(depth,w/2):a;
      const radius=min((w-2*inset)/2,(h-2*inset)/2,round((e.radius||0)*scale));
      c.beginPath();
      if(e.kind==='rect') L.path(c,inset,inset,w-2*inset,h-2*inset,max(radius,0));
      else if(e.kind==='oval') c.ellipse(w/2,h/2,max(0,b-a)/2,max(0,t-a)/2,0,0,Math.PI*2);
      else {
        c.moveTo(w/2,a);
        if(e.kind==='triangle') { c.lineTo(b,t); c.lineTo(a,t); }
        else { c.lineTo(b,h/2); c.lineTo(w/2,t); c.lineTo(a,h/2); }
        c.closePath();
      }
      if(e.fill!=='none') {
        c.fillStyle=e.fill; c.fill(); c.fillStyle='black';
      }
      if(stagger&&e.kind==='rect') {
        const edge=inset+radius;
        horizontal(edge,w-edge,depth); horizontal(edge,w-edge,h-depth,true);
        c.save();
        const ends=new Path2D(); ends.rect(0,0,edge+1,h); ends.rect(w-edge-1,0,edge+1,h);
        c.clip(ends); c.lineWidth=min(inset*2,width+(light?0:1)); c.stroke(); c.restore();
      } else c.stroke();
    }
  }

  // Reserve the actual symbol (including the quiet zone), not just the bars.
  // Check both earlier and later layers; never silently erase overlapping art.
  function stamp(c,e,value,b,w,h,protectedAreas,warn,fail) {
    const qr=e.kind==='qr',name=qr?'二维码':'条码';
    if(!value.trim()) return fail(name+'内容为空，请点选填写或删除该元素');
    const tmp=document.createElement('canvas'); tmp.width=w; tmp.height=h;
    const ctx=tmp.getContext('2d');
    ctx.fillStyle='white'; ctx.fillRect(0,0,w,h); ctx.fillStyle='black';
    const side=min(w,h);
    const symbol=qr?L.qr(ctx,value,(w-side)/2,(h-side)/2,side):L.barcode(ctx,value,0,0,w,h);
    if(!qr&&h<16) fail('条码太矮，请将高度增加至 2 mm 以上');
    else if(symbol.unit===1) warn('条码仅 1 点宽，建议缩短内容或用二维码');
    const {x,y,w:sw,h:sh}=symbol;
    const [ox,oy]=[[x,y],[h-y-sh,x],[w-x-sw,h-y-sh],[y,w-x-sw]][e.turn];
    const rect=[b.x+ox,b.y+oy,e.turn%2?sh:sw,e.turn%2?sw:sh];
    const [left,top,rw,rh]=rect;
    if(protectedAreas.some(({rect:[l,t,u,v]})=>left<l+u&&l<left+rw&&top<t+v&&t<top+rh)) fail('码区重叠，请把两个码分开');
    const under=c.getImageData(...rect).data;
    for(let i=0;i<under.length;i+=4) if(under[i]<166) { fail(name+'或留白与其他图层重叠，请移开'); break; }
    c.imageSmoothingEnabled=false; c.drawImage(tmp,x,y,sw,sh,x,y,sw,sh);
    protectedAreas.push({rect,expected:c.getImageData(...rect).data});
  }

  // Only page-sized outlines, not tables, black fills, dividers or arrows.
  // A composite outline must move as a unit: leaving its uprights where they were
  // would either cut the corners off or leave tails outside the printable margin.
  function borders(d) {
    const W=d.w*8,H=d.h*8,groups=[],upper=[],lower=[],sides=[];
    for(const e of d.items) {
      if(e.hidden) continue;
      if(e.kind==='rect'&&e.fill!=='black'&&e.w>=W*.65&&e.h>=H*.6) groups.push([e]);
      if(e.kind!=='line'||e.arrow) continue;
      if(e.turn%2) {
        if(e.h>=H*.6&&e.w<=W*.1) sides.push(e);
      } else if(e.w>=W*.65&&e.h<=H*.12) {
        if(e.y+e.h/2<=H*.2) upper.push(e);
        if(e.y+e.h/2>=H*.8) lower.push(e);
      }
    }
    for(const a of upper) {
      const match=lower.findIndex(b=>Math.abs(a.x-b.x)<=8&&Math.abs(a.x+a.w-b.x-b.w)<=8);
      if(match<0) continue;
      const b=lower.splice(match,1)[0];
      const edges=sides.filter(e=>e.y<=a.y+a.h+2&&e.y+e.h>=b.y-2&&
        (Math.abs(e.x+e.w/2-a.x)<=e.w/2+3||Math.abs(e.x+e.w/2-a.x-a.w)<=e.w/2+3));
      groups.push([a,b,...edges]);
    }
    return groups;
  }
  const margin=8; // Feed allowance in final printer dots, not a scaling factor.
  const hardware='外框可能受到旧硬件横移影响，请先清除旧硬件偏移或校准。';
  function needsBand(e,cfg,p) {
    if(!cfg.light||e.style==='dash'||e.style==='dot'||e.kind==='line'&&e.turn%2) return false;
    if(e.style==='band'&&!(e.turn%2)) return false;
    const b=box(e,p.sx,p.sy),limit=cfg.w*8*.55;
    if(b.w<=limit||e.kind==='line') return b.w>limit;
    const width=max(1,round(e.stroke*p.scale)),radius=round((e.radius||0)*p.scale);
    if(b.w-2*(width+radius)>limit) return true;
    // A rounded corner can lengthen the horizontal run beyond the nominal
    // straight segment. Only rasterize the narrow top strip in ambiguous cases.
    const strip=document.createElement('canvas');strip.width=b.w;strip.height=min(b.h,width*2+1);
    const c=strip.getContext('2d');c.fillStyle='white';c.fillRect(0,0,b.w,strip.height);c.fillStyle='black';
    orient(c,e.turn,b.w,b.h);
    shape(c,e,e.turn%2?b.h:b.w,e.turn%2?b.w:b.h,p.scale,true);
    const dots=c.getImageData(0,0,b.w,strip.height).data;
    for(let y=0,i=0;y<strip.height;y++) for(let x=0,run=0;x<b.w;x++,i+=4) {
      run=dots[i]<166?run+1:0;
      if(run>limit) return true;
    }
    return false;
  }
  function risk(group,cfg,p) {
    const {area,dx,dy,sx,sy,scale}=p;
    if(!cfg.calibration&&cfg.shiftDots) return hardware;
    for(const e of group) {
      const b=box(e,sx,sy);
      if(e.kind==='line'&&e.style==='band'&&(e.turn%2?b.w:b.h)<2)
        return '外框错列线不足两点，缩放后会断开，请加宽边线。';
      if(e.kind==='line'&&!(e.turn%2)) {
        // A wide selection box can contain a much thinner centred line.
        const width=min(max(1,round(e.stroke*scale)),b.h),offset=floor((b.h-width)/2);
        const depth=min(width,max(1,floor(b.h/2))),mid=round(offset+width/2);
        const from=e.style==='band'?max(0,mid-depth):offset,to=e.style==='band'?min(b.h,mid+depth):offset+width;
        b.y+=e.turn===2?b.h-to:from; b.h=to-from;
      }
      if(b.y+dy<area.y+margin||b.y+b.h+dy>area.y+area.height-margin)
        return '外框离可印区上下边缘不足 1 mm，走纸时可能缺线。';
      if(b.x+dx<area.x||b.x+b.w+dx>area.x+area.width) return '外框左右超出可印区，侧边可能被裁切。';
      if(needsBand(e,cfg,p)) return '轻印外框横线过长，请改用错列线。';
    }
    return '';
  }

  // Invert exactly the rounded endpoints used by box(). A design dot need not
  // equal a paper dot, particularly with a narrow measured printing area.
  function limits(cfg,p) {
    const {area,dx,dy,sx,sy}=p;
    let x=0,y=0,r=cfg.design.w*8,b=cfg.design.h*8;
    while(x<r&&round(x*sx)+dx<area.x) x++;
    while(r>x&&round(r*sx)+dx>area.x+area.width) r--;
    while(y<b&&round(y*sy)+dy<area.y+margin) y++;
    while(b>y&&round(b*sy)+dy>area.y+area.height-margin) b--;
    return {x,y,r,b};
  }
  const noRoom='外框没有足够的可印空间，请减小内容缩放或将位置归零。';
  function fitBorder(group,cfg,p,limit) {
    const {x,y,r,b}=limit;
    for(const e of group) {
      if(e.kind==='line'&&e.turn%2) continue;
      const right=min(r,e.x+e.w),bottom=min(b,e.y+e.h);
      e.x=max(x,e.x);e.w=right-e.x;
      if(e.kind==='rect') {e.y=max(y,e.y);e.h=bottom-e.y;}
      else e.y=max(y,min(e.y,b-e.h));
      if(needsBand(e,cfg,p)) {
        e.style='band';
        // A rotated rectangle's long horizontal rules are local verticals.
        if(e.kind==='rect'&&e.turn%2) e.turn=0;
      }
      // band() alternates between two rows. With only one after scaling the
      // element clip would silently erase every other segment.
      if(e.kind==='line'&&e.style==='band'&&box(e,p.sx,p.sy).h<2) {
        e.h=Math.ceil(2/p.sy); e.y=min(e.y,b-e.h);
      }
    }
    const [top,bottom,...sides]=group;
    for(const e of sides) {
      const left=e.x+e.w/2<cfg.w*4;
      if(e.style==='band') e.w=max(e.w,Math.ceil(2/p.sx));
      e.x=left?max(top.x,bottom.x):min(top.x+top.w,bottom.x+bottom.w)-e.w;
      e.y=top.y;e.h=bottom.y+bottom.h-top.y;
    }
    if(group.some(e=>e.w<2||e.h<2||e.x<x||e.y<y||e.x+e.w>r||e.y+e.h>b)||
       top.w<cfg.w*8*.5||(bottom?bottom.y-top.y:top.h)<cfg.h*8*.5) throw Error(noRoom);
    if(risk(group,cfg,p)) throw Error(noRoom);
  }
  function checkOverlap(cfg,frames) {
    const canvas=document.createElement('canvas');
    const draw=items=>{
      const info=render(canvas,{}, {...cfg,design:{...cfg.design,items}});
      return {info,pixels:canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data};
    };
    const all=draw(cfg.design.items);
    if(all.info.error) throw Error(all.info.error); // includes protected quiet zones in either layer order
    const other=cfg.design.items.filter(e=>!frames.has(e)&&!e.hidden);
    if(!other.length) return;
    const frame=draw([...frames]).pixels,rest=draw(other).pixels;
    for(let i=0;i<frame.length;i+=4) if(!frame[i]&&(all.pixels[i]||!rest[i]))
      throw Error('调整外框会遮挡或碰到其他内容，请先移开相邻图层。');
  }
  function safeBorders(cfg,previousDesign=null) {
    const unchanged=error=>({design:cfg.design,changed:false,error});
    if(!cfg.design||cfg.design.w!==cfg.w||cfg.design.h!==cfg.h||!Number.isInteger(cfg.w)||!Number.isInteger(cfg.h)||
       cfg.w<30||cfg.w>48||cfg.h<20||cfg.h>60) return unchanged('请先核对画布和打印纸型。');
    try {
      const p=placement(cfg),d=D.copy(cfg.design),changed=new Set();
      const same=(a,b)=>['kind','x','y','w','h','turn'].every(k=>a[k]===b[k]);
      // Requests may reorder layers. Never infer that an old frame is new from its index.
      const old=e=>previousDesign&&previousDesign.items.some(a=>same(e,a));
      for(const group of borders(d)) {
        if(group.every(old)||!risk(group,cfg,p)) continue;
        if(!cfg.calibration&&cfg.shiftDots) return unchanged(hardware);
        const before=group.map(e=>({...e}));
        fitBorder(group,cfg,p,limits(cfg,p));
        for(const [i,e] of group.entries()) {
          const a=before[i];
          if(same(e,a)&&e.style===a.style) continue;
          if(e.locked) return unchanged('外框已锁定，请先解锁需要调整的边线。');
          if(e.fill==='white'&&d.items.slice(0,d.items.indexOf(e)).some(layer=>!layer.hidden))
            return unchanged('白底外框下还有其他内容，请先检查遮挡或将外框移到底层。');
          if(old(a)) return unchanged('还需移动原稿相连的边线，请在打印预览里手动调整整个外框。');
        }
        for(const e of group) changed.add(e);
      }
      if(!changed.size) return unchanged('');
      checkOverlap({...cfg,design:d},changed);
      return {design:d,changed:true,error:''};
    } catch(error) { return unchanged(error.message||'无法安全调整外框，请检查打印预览。'); }
  }

  function render(canvas,label,cfg) {
    const pageW=canvas.width=cfg.w*8,pageH=canvas.height=cfg.h*8,d=cfg.design;
    const paper=canvas.getContext('2d',{willReadFrequently:true});
    paper.fillStyle='white'; paper.fillRect(0,0,pageW,pageH);
    if(!d) return {error:'没有可用的画布',warning:''};
    const layout=placement(cfg),{area,W,H,dx,dy,sx,sy,scale}=layout;
    const layer=document.createElement('canvas');layer.width=W;layer.height=H;
    const c=layer.getContext('2d',{willReadFrequently:true});
    c.fillStyle='white'; c.fillRect(0,0,W,H); c.fillStyle='black';
    const info={error:'',warning:'',heavy:false,borderRisk:''},protectedAreas=[];
    for(const group of borders(d)) {
      info.borderRisk=risk(group,cfg,layout);
      if(info.borderRisk) break;
    }
    const warn=msg=>{if(!info.warning) info.warning=msg;};
    const fail=msg=>{if(!info.error) info.error=msg;};
    for(const e of d.items) {
      if(e.hidden) continue;
      const b=box(e,sx,sy),[w,h]=e.turn%2?[b.h,b.w]:[b.w,b.h];
      c.save(); c.translate(b.x,b.y); orient(c,e.turn,b.w,b.h);
      c.beginPath(); c.rect(0,0,w,h); c.clip();
      try {
        if(e.kind==='text') text(c,e,D.resolve(e),w,h,scale,cfg.light,warn,fail);
        else if(e.kind==='qr'||e.kind==='bar') stamp(c,e,D.resolve(e),b,w,h,protectedAreas,warn,fail);
        else if(e.kind==='icon') PawArt.icon(c,e.icon,w,h);
        else if(e.kind==='image') PawArt.photo(c,e.pic,w,h,e.threshold,e.dither,e.invert,e.fit);
        else shape(c,e,w,h,scale,cfg.light);
      } catch(error) { fail(error.message||D.kinds[e.kind]+'内容过长或无法绘制'); }
      finally { c.restore(); }
    }
    const pixels=c.getImageData(0,0,W,H),p=pixels.data;
    let ink=0,runMax=0,overflow=false,peak=0;
    for(let y=0,i=0;y<H;y++) {
      let row=0,run=0;
      for(let x=0;x<W;x++,i+=4) {
        const black=p[i]<166;
        p[i]=p[i+1]=p[i+2]=black?0:255;
        if(!black) {run=0; continue;}
        row++; ink++; runMax=max(runMax,++run);
        if(x+dx<area.x||x+dx>=area.x+area.width||y+dy<area.y||y+dy>=area.y+area.height) overflow=true;
      }
      peak=max(peak,row);
    }
    for(const {rect:[x,y,w,h],expected} of protectedAreas) {
      if(x+dx<area.x||x+dx+w>area.x+area.width||y+dy<area.y||y+dy+h>area.y+area.height)
        fail('码区或留白超出可印区域，请缩小内容或将位置归零');
      check: for(let j=0;j<h;j++) for(let i=0;i<w;i++) {
        if(p[((y+j)*W+x+i)*4]!==expected[(j*w+i)*4]) { fail('码区或留白被其他图层遮挡，请移开'); break check; }
      }
    }
    if(!ink) fail('画布还没有可打印的内容');
    if(overflow) fail('内容超出可印区域，请缩小内容或将位置归零');
    if(cfg.light&&runMax>pageW*.55) fail('轻印不适合长实线，请改用错列线、虚线或缩小元素');
    info.heavy=peak>pageW*.75||ink>pageW*pageH*.35;
    if(info.heavy) warn('黑色区域较大，建议减少填充或改用错列线');
    c.putImageData(pixels,0,0); paper.drawImage(layer,dx,dy);
    return info;
  }
  window.PawRaster={render,safeBorders};
})();
