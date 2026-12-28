/* 203 dpi P1: 384 addressable dots in 48 mm. Render, export and print the same bitmap. */
(() => {
  'use strict';
  const sans = 'Arial,"Noto Sans CJK SC","PingFang SC","Microsoft YaHei",sans-serif';
  const mono = '"DejaVu Sans Mono",monospace';
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  const round = Math.round;

  function path(c, x, y, w, h, radius) {
    const r = Math.min(w / 2, h / 2, radius);
    c.beginPath(); c.moveTo(x + r, y);
    c.arcTo(x+w,y,x+w,y+h,r); c.arcTo(x+w,y+h,x,y+h,r);
    c.arcTo(x,y+h,x,y,r); c.arcTo(x,y,x+w,y,r); c.closePath();
  }

  function cat(c, x, y, size) {
    c.save(); c.translate(x,y); c.scale(size/36,size/36);
    c.lineWidth=2.6; c.lineJoin='round'; c.lineCap='round';
    c.stroke(new Path2D('M3 15Q1 -1 6 2L13 7Q18 5 23 7L30 2Q35 -1 33 15C39 37 -3 37 3 15Z'));
    c.fillRect(10,15,3.2,4); c.fillRect(23,15,3.2,4);
    c.lineWidth=2; c.stroke(new Path2D('M14 21Q16 24 18 21Q20 24 22 21 M1 20H6 M30 20H35'));
    c.restore();
  }

  function paw(c, x, y, size) {
    c.save(); c.translate(x, y); c.scale(size/32, size/32); c.rotate(.18);
    for (const [cx,cy,r] of [[4,12,3.8],[12,5,4],[21,5,4],[29,12,3.8]]) {
      c.beginPath(); c.ellipse(cx,cy,r,r*1.26,0,0,Math.PI*2); c.fill();
    }
    c.fill(new Path2D('M6 22Q16 5 26 22Q31 33 20 30Q16 28 12 30Q0 33 6 22Z'));
    c.restore();
  }

  function qr(c, value, x, y, side) {
    // Use whole printer dots per module and a four-module quiet zone on all sides.
    const q = qrcode(0,'M');
    q.addData(value, /^[0-9A-Z $%*+./:\-]+$/.test(value) ? 'Alphanumeric' : 'Byte');
    q.make();
    const n = q.getModuleCount(), scale = Math.floor(side/(n+8));
    if (scale < 2) throw new Error('二维码过密，请缩短内容、提高缩放比例或增大纸张');
    const startX = round(x+(side-scale*n)/2), startY = round(y+(side-scale*n)/2);
    for (let r=0; r<n; r++) for (let col=0; col<n; col++) {
      if (q.isDark(r,col)) c.fillRect(startX+col*scale,startY+r*scale,scale,scale);
    }
    return {x:startX-4*scale,y:startY-4*scale,w:(n+8)*scale,h:(n+8)*scale,unit:scale};
  }

  function barcode(c, number, x, y, w, h) {
    if (!/^[\x20-\x7e]+$/.test(number)) throw new Error('条码需使用英文、数字或英文符号，请改用二维码');
    const bars = document.createElement('canvas');
    JsBarcode(bars, number, {format:'CODE128',width:1,height:h,displayValue:false,margin:0});
    const unit = Math.floor(w/(bars.width+20));
    if (unit < 1) throw new Error('条码放不下，请拉宽条码、缩短内容或改用二维码');
    c.imageSmoothingEnabled=false;
    const start=round(x+(w-bars.width*unit)/2);
    c.drawImage(bars,start,round(y),bars.width*unit,h);
    return {x:start-10*unit,y:round(y),w:(bars.width+20)*unit,h,unit};
  }

  // Two interleaved rows of short marks in whole printer dots.
  function band(ink,light,left,right,y,depth,flipped=false) {
    const width=right-left,overlap=light?0:1;
    const count=2*Math.floor(width/(light?12:16))+1;
    for(let i=0;i<count;i++) {
      const a=round(i*width/count),b=round((i+1)*width/count);
      const start=Math.max(0,a-overlap),end=Math.min(width,b+overlap);
      ink.fillRect(left+start,y+((i%2===0)!==flipped?-depth:0),end-start,depth);
    }
  }

  function render(canvas, label, cfg) {
    if(cfg.template==='custom') return PawRaster.render(canvas,label,cfg);
    const pageW=canvas.width=cfg.w*8, pageH=canvas.height=cfg.h*8;
    const area=PawCalibration.geometry(cfg.w,cfg.h,cfg.calibration);
    const W=area.width,H=area.height;
    const c=canvas.getContext('2d',{willReadFrequently:true});
    const scale=Math.max(.65,Math.min(1.35,Number(cfg.contentScale||1)));
    const layer=document.createElement('canvas'); layer.width=round(W*scale); layer.height=round(H*scale);
    const ink=layer.getContext('2d',{willReadFrequently:true});
    // Scale paths and text BEFORE rasterization. Codes are drawn directly in
    // destination dots: resampling a 1-dot Code 128 bar can erase it entirely.
    ink.scale(scale,scale);
    ink.fillStyle='black'; ink.strokeStyle='black';
    const dx=round(Number(cfg.offsetX||0)*8), dy=round(Number(cfg.offsetY||0)*8);
    c.fillStyle='white'; c.fillRect(0,0,pageW,pageH);
    const warnings=new Set();
    const data = Object.fromEntries(Object.entries(label).map(([k,v])=>[k,String(v).trim()]));
    const {name,number,dept,owner,place,code,title}=data;
    const S=Math.min(W/384,H/240);
    const values={...data,title:title||'固定资产',name:name||'未填写',number:number||'—',
      summary:[dept,owner,place].filter(Boolean).join('  /  ')};
    const errors=[];

    let symbol;
    function line(x1,y1,x2,y2) {
      ink.save(); ink.resetTransform();
      if(y1===y2) band(ink,cfg.light,round(x1*scale),round(x2*scale),round(y1*scale),S*scale>=.82?2:1);
      else ink.fillRect(round(x1*scale)-1,round(y1*scale),2,round((y2-y1)*scale));
      ink.restore();
    }
    function frame(margin,radius) {
      const inset=round(margin*scale),r=Math.max(3,round(radius*scale));
      const w=layer.width,h=layer.height,x=inset+r;
      ink.save(); ink.resetTransform();
      band(ink,cfg.light,x,w-x,inset,2); band(ink,cfg.light,x,w-x,h-inset,2,true);
      // Keep the two short sides and their corner arcs solid and symmetric.
      ink.beginPath(); ink.rect(0,0,x+1,h); ink.rect(w-x-1,0,x+1,h); ink.clip();
      ink.lineWidth=cfg.light||S*scale<.8?2:3;
      path(ink,inset,inset,w-2*inset,h-2*inset,r); ink.stroke();
      ink.restore();
    }
    function text(str,x,cy,w,px,bold=500,align='left',face=sans) {
      if (!str || w<1) return;
      let size=Math.max(10,Math.floor(px));
      const weight=Math.max(cfg.light?650:700,bold);
      const font=()=>{ink.font=`${weight} ${size}px ${face}`;}; font();
      while (size>11 && ink.measureText(str).width>w) { size--; font(); }
      const ratio=w/Math.max(1,ink.measureText(str).width);
      if (ratio<.78) errors.push('文字太长，请精简内容或选择更大的标签');
      else if (size<13 || ratio<.92) warnings.add('小字较细，建议先试印一张');
      ink.textBaseline='middle'; ink.textAlign=align;
      const tx=round(x),ty=round(cy+size*.035),mw=Math.floor(w);
      ink.fillText(str,tx,ty,mw);
      // Strengthen glyphs only, without dilating the final bitmap or touching codes.
      if (size>=13) {
        ink.save(); ink.lineJoin='round'; ink.lineWidth=cfg.light?.22:.35;
        ink.strokeText(str,tx,ty,mw); ink.restore();
      }
    }
    function qrAt(x,y,side) {
      ink.save(); ink.resetTransform();
      try { symbol=qr(ink,code||number||'P1',x*scale,y*scale,side*scale); }
      catch (e) { errors.push(e.message||'二维码内容过长'); }
      finally { ink.restore(); }
    }
    function barAt(x,y,w,h) {
      ink.save(); ink.resetTransform();
      try {
        symbol=barcode(ink,number||'P1',x*scale,y*scale,w*scale,round(h*scale));
        if (symbol.unit<2) warnings.add('条码仅 1 点宽，建议缩短编号或用二维码');
      } catch (e) { errors.push(e.message||'请检查条形码编号'); }
      finally { ink.restore(); }
    }
    layout(cfg.template,W,H,scale,data,{frame,line,text,qrAt,barAt,
      field:key=>values[key],icon:(key,x,y,size)=>(key==='cat'?cat:paw)(ink,x,y,size)});
    // Measure the actual ink BEFORE the page clips it. The transparent layer
    // contains only black paths and opaque black/white code pixels.
    const lw=layer.width,lh=layer.height, pixels=ink.getImageData(0,0,lw,lh),p=pixels.data;
    let l=lw,r=-1,t=lh,b=-1,longest=0;
    for(let y=0,i=0;y<lh;y++) for(let x=0,run=0;x<lw;x++,i+=4) {
      const black=p[i+3]>=90 && p[i]<166;
      p[i+3]=black?255:0;
      if(!black) { run=0; continue; }
      l=Math.min(l,x); r=Math.max(r,x); t=Math.min(t,y); b=y;
      longest=Math.max(longest,++run);
    }
    const left=area.x+round((W-l-r-1)/2)+dx,top=area.y+round((H-t-b-1)/2)+dy;
    const overflow=left+l<area.x || top+t<area.y || left+r>=area.x+W || top+b>=area.y+H;
    if(r<0||left+l>=pageW||top+t>=pageH||left+r<0||top+b<0) errors.push('内容已移出纸面，请将位置归零');
    else {
      ink.putImageData(pixels,0,0); c.drawImage(layer,left,top);
      if(symbol && (left+symbol.x<area.x || top+symbol.y<area.y ||
          left+symbol.x+symbol.w>area.x+W || top+symbol.y+symbol.h>area.y+H))
        errors.push('码区或留白超出可印区域，请缩小内容或将位置归零');
    }
    // Never edit the barcode to reduce load. Reject excessive solid runs instead.
    if(cfg.light && longest>pageW*.55) errors.push('轻印模式检测到过长实线，请缩小内容或减少连续符号');
    return {error:errors[0]||'',warning:overflow?'内容可能超出可印区域，请检查预览、缩放和位置':[...warnings][0]||''};
  }

  // One layout for the stock renderer and for opening an editable copy.
  // 'field' resolves to data when printing, and to a binding in the editor.
  function layout(T,W,H,scale,data,{frame,line,icon:mark,field,text,qrAt,barAt}) {
    const S=Math.min(W/384,H/240),m=round(11*S+2),inner=W-2*m;
    const rows=[['部门','dept'],['保管人','owner'],['位置','place']].filter(([,k])=>data[k]);
    const heading=field('title'),name=field('name'),number=field('number');
    function details(x,top,w,h) {
      const n = rows.length;
      if (!n) return;
      const step=Math.min(h/n,37*S+5), px=Math.min(step*.72,21*S+3,w*.116);
      rows.forEach(([k,v],i)=>{
        const cy=top+(i+.5)*step;
        text(k,x,cy,px*3.2,px*.92,500);
        text(field(v),x+px*3.55,cy,w-px*3.55,px,600);
      });
    }
    if (T!=='minimal') frame(m-3,T==='cat'?14*S:4);
    const x=m+round(12*S), right=W-x, width=W-2*x;
    if (T==='cat') {
      const y=m+round(22*S), border=y+round(22*S);
      const icon=round(33*S), pawSize=round(25*S);
      mark('cat',x+1,y-icon*.44,icon);
      mark('paw',right-pawSize,y-pawSize*.61,pawSize);
      text(heading,W/2,y,width-2*icon-8,27*S,700,'center');
      line(m+6,border,W-m-6,border);
      const room=H-border-m-4, side=Math.floor(Math.min(room*.92,width*.432));
      const leftW=width-side+4;
      const count=rows.length;
      const titleHeight=room*(count===3?.245:count===2?.30:.36);
      const idHeight=room*(count===3?.19:.22);
      const base=border+round((room-titleHeight-idHeight)*(!count?.46:.07));
      text(name,x,base+titleHeight/2,leftW,Math.min(38*S,titleHeight*.86),700);
      text(number,x,base+titleHeight+idHeight/2,leftW,Math.min(25*S,idHeight*.78),700,'left',mono);
      const meta=base+titleHeight+idHeight+round(3*S);
      details(x,meta,leftW,H-m-meta-5);
      qrAt(right-side+5,border+(room-side)/2,side);
    } else if (T==='grid') {
      const top=m+Math.min(41*S,H*.17), contentY=top+Math.min(40*S,H*.163);
      text(heading,W/2,(top+m)/2,width,27*S,900,'center');
      line(m-3,top,W-m+3,top);
      text(name,W/2,(top+contentY)/2,width,28*S,800,'center');
      line(m-3,contentY,W-m+3,contentY);
      const h=H-m+3-contentY, side=Math.floor(Math.min(inner*.397,h-4/scale));
      const divider=W-m-side-2, keyW=round(64*S);
      line(divider,contentY,divider,H-m+3);
      qrAt(divider+1,contentY+(h-side)/2,side);
      const fields=[['编号','number'],...rows], ht=h/fields.length;
      line(m+keyW,contentY,m+keyW,H-m+3);
      fields.forEach(([k,v],i)=>{
        const topRow=contentY+ht*i, cy=topRow+ht/2;
        if (i) line(m-3,topRow,divider,topRow);
        text(k,m+keyW/2,cy,keyW-4,Math.min(ht*.7,19*S),600,'center');
        text(field(v),m+keyW+6,cy,divider-m-keyW-11,Math.min(ht*.70,22*S),600);
      });
    } else if (T==='bar') {
      const h=H-2*m;
      text(heading,W/2,m+h*.094,width,Math.min(24*S,h*.14),700,'center');
      line(x,m+h*.18,right,m+h*.18);
      text(name,W/2,m+h*.30,width,Math.min(35*S,h*.18),900,'center');
      text(field('summary'),W/2,m+h*.46,width,19*S,500,'center');
      barAt(m+2,m+h*.56,inner-4,h*.26);
      text(number,W/2,m+h*.91,width,24*S,700,'center',mono);
    } else {
      const h=H-2*m;
      text(heading,m,m+h*.08,inner,22*S,700);
      text(name,m,m+h*.276,inner,Math.min(46*S,h*.245),900);
      line(m,m+h*.425,W-m,m+h*.425);
      const side=Math.floor(Math.min(inner*.38,h*.56));
      const leftW=inner-side-2;
      text(number,m,m+h*.55,leftW,24*S,800,'left',mono);
      details(m,m+h*.64,leftW,h*.37);
      qrAt(W-m-side+4,m+h*.72-side/2,side);
    }
  }
  window.PawLabel={render,layout,qr,barcode,band,path,sans,mono};
})();
