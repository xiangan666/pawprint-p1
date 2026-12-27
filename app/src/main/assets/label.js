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
    if (scale < 2) throw new Error('二维码过密，请缩短内容或增大纸张');
    const startX = round(x+(side-scale*n)/2), startY = round(y+(side-scale*n)/2);
    for (let r=0; r<n; r++) for (let col=0; col<n; col++) {
      if (q.isDark(r,col)) c.fillRect(startX+col*scale,startY+r*scale,scale,scale);
    }
    return scale;
  }

  function barcode(c, number, x, y, w, h) {
    if (!/^[\x20-\x7e]+$/.test(number)) throw new Error('条码需使用英文、数字或英文符号，请改用二维码');
    const bars = document.createElement('canvas');
    JsBarcode(bars, number, {format:'CODE128',width:1,height:h,displayValue:false,margin:0});
    const unit = Math.floor(w/(bars.width+20));
    if (unit < 1) throw new Error('编号过长，条码放不下，请改用二维码');
    c.imageSmoothingEnabled=false;
    c.drawImage(bars,round(x+(w-bars.width*unit)/2),round(y),bars.width*unit,h);
    return unit;
  }

  function render(canvas, label, cfg) {
    const W=canvas.width=cfg.w*8, H=canvas.height=cfg.h*8;
    const c=canvas.getContext('2d',{willReadFrequently:true});
    const layer=document.createElement('canvas'); layer.width=W; layer.height=H;
    const ink=layer.getContext('2d',{willReadFrequently:true});
    ink.fillStyle='black'; ink.strokeStyle='black';
    const scale=Math.max(.65,Math.min(1.35,Number(cfg.contentScale||1)));
    const dx=Number(cfg.offsetX||0)*8, dy=Number(cfg.offsetY||0)*8;
    c.fillStyle='white'; c.fillRect(0,0,W,H);
    const warnings=new Set();
    const data = Object.fromEntries(Object.entries(label).map(([k,v])=>[k,String(v).trim()]));
    const {name,number,dept,owner,place,code,title}=data;
    const T=cfg.template, S=Math.min(W/384,H/240), m=round(11*S+2), inner=W-2*m;
    const heading=title || '固定资产';
    const rows=[['部门',dept],['保管人',owner],['位置',place]].filter(r=>r[1]);
    const placeholder = '未填写';
    const errors=[];
    if (!name || !number) errors.push('请填写资产名称和编号');

    function line(x1,y1,x2,y2,dash=[]) {
      // Break only decorative horizontal rules, never barcode/QR modules.
      if (cfg.light && y1===y2 && Math.abs(x2-x1)>W/3) dash=[3,6];
      ink.setLineDash(dash); ink.lineWidth=2; ink.beginPath(); ink.moveTo(round(x1),round(y1));
      ink.lineTo(round(x2),round(y2)); ink.stroke(); ink.setLineDash([]);
    }
    function text(str,x,cy,w,px,bold=500,align='left',face=sans) {
      if (!str || w<1) return;
      let size=Math.max(10,Math.floor(px));
      const font=()=>{ink.font=`${bold} ${size}px ${face}`;}; font();
      while (size>11 && ink.measureText(str).width>w) { size--; font(); }
      const ratio=w/Math.max(1,ink.measureText(str).width);
      if (ratio<.78) errors.push('文字太长，请精简内容或选择更大的标签');
      else if (size<13 || ratio<.92) warnings.add('小字较细，建议先试印一张');
      ink.textBaseline='middle'; ink.textAlign=align;
      ink.fillText(str,round(x),round(cy+size*.035),Math.floor(w));
    }
    function qrAt(x,y,side) {
      try { qr(ink,code||number||'P1',x,y,side); }
      catch (e) { errors.push(e.message||'二维码内容过长'); text('×',x+side/2,y+side/2,side,32,700,'center'); }
    }
    function details(x,top,w,h) {
      const n = rows.length;
      if (!n) return;
      const step=Math.min(h/n,37*S+5), px=Math.min(step*.72,21*S+3,w*.105);
      rows.forEach(([k,v],i)=>{
        const cy=top+(i+.5)*step;
        text(k,x,cy,px*3.2,px*.92,500);
        text(v,x+px*3.55,cy,w-px*3.55,px,600);
      });
    }
    if (T!=='minimal') {
      if (cfg.light) ink.setLineDash([4,8]);
      ink.lineWidth=round(2.7*S); path(ink,m-3,m-3,inner+6,H-2*m+6,T==='cat'?14*S:4); ink.stroke();
      ink.setLineDash([]);
    }
    const x=m+round(12*S), right=W-x, width=W-2*x;
    if (T==='cat') {
      const y=m+round(22*S), border=y+round(22*S);
      const icon=round(33*S), pawSize=round(25*S);
      cat(ink,x+1,y-icon*.44,icon);
      paw(ink,right-pawSize,y-pawSize*.61,pawSize);
      text(heading,W/2,y,width-2*icon-8,27*S,700,'center');
      line(m+6,border,W-m-6,border,[6,4]);
      const room=H-border-m-4, side=Math.floor(Math.min(room*.92,width*.432));
      const leftW=width-side+4;
      const count=rows.length;
      const titleHeight=room*(count===3?.245:count===2?.30:.36);
      const idHeight=room*(count===3?.19:.22);
      const base=border+round((room-titleHeight-idHeight)*(!count?.46:.07));
      text(name||placeholder,x,base+titleHeight/2,leftW,Math.min(38*S,titleHeight*.86),700);
      text(number||'—',x,base+titleHeight+idHeight/2,leftW,Math.min(25*S,idHeight*.78),700,'left',mono);
      const meta=base+titleHeight+idHeight+round(3*S);
      details(x,meta,leftW,H-m-meta-5);
      qrAt(right-side+5,border+(room-side)/2,side);
    } else if (T==='grid') {
      const top=m+Math.min(41*S,H*.17), contentY=top+Math.min(40*S,H*.163);
      text(heading,W/2,(top+m)/2,width,27*S,900,'center');
      line(m-3,top,W-m+3,top);
      text(name||placeholder,W/2,(top+contentY)/2,width,28*S,800,'center');
      line(m-3,contentY,W-m+3,contentY);
      const h=H-m+3-contentY, side=Math.floor(Math.min(inner*.397,h-2));
      const divider=W-m-side-2, keyW=round(64*S);
      line(divider,contentY,divider,H-m+3);
      qrAt(divider+1,contentY+(h-side)/2,side);
      const fields=[['编号',number||'—'],...rows], ht=h/fields.length;
      line(m+keyW,contentY,m+keyW,H-m+3);
      fields.forEach(([k,v],i)=>{
        const topRow=contentY+ht*i, cy=topRow+ht/2;
        if (i) line(m-3,topRow,divider,topRow);
        text(k,m+keyW/2,cy,keyW-4,Math.min(ht*.7,19*S),600,'center');
        text(v,m+keyW+6,cy,divider-m-keyW-11,Math.min(ht*.70,22*S),600);
      });
    } else if (T==='bar') {
      const h=H-2*m;
      text(heading,W/2,m+h*.094,width,Math.min(24*S,h*.14),700,'center');
      line(x,m+h*.18,right,m+h*.18);
      text(name||placeholder,W/2,m+h*.30,width,Math.min(35*S,h*.18),900,'center');
      text(rows.map(r=>r[1]).join('  /  '),W/2,m+h*.46,width,19*S,500,'center');
      try {
        const unit=barcode(ink,number||'P1',m+2,m+h*.56,inner-4,round(h*.26));
        if (unit<2) warnings.add('条码仅 1 点宽，建议缩短编号或用二维码');
      } catch (e) { errors.push(e.message||'请检查条形码编号'); }
      text(number||'—',W/2,m+h*.91,width,24*S,700,'center',mono);
    } else {
      const h=H-2*m;
      text(heading,m,m+h*.08,inner,22*S,700);
      text(name||placeholder,m,m+h*.276,inner,Math.min(46*S,h*.245),900);
      line(m,m+h*.425,W-m,m+h*.425);
      const side=Math.floor(Math.min(inner*.38,h*.56));
      const leftW=inner-side-2;
      text(number||'—',m,m+h*.55,leftW,24*S,800,'left',mono);
      details(m,m+h*.64,leftW,h*.37);
      qrAt(W-m-side+4,m+h*.72-side/2,side);
    }
    // Threshold once, so no grayscale conversion can change a barcode or thin stroke later.
    c.save(); c.translate(W/2+dx,H/2+dy); c.scale(scale,scale); c.translate(-W/2,-H/2);
    c.drawImage(layer,0,0); c.restore();
    const pixels=c.getImageData(0,0,W,H), p=pixels.data;
    for (let i=0;i<p.length;i+=4) p[i]=p[i+1]=p[i+2]=p[i]<166?0:255;
    c.putImageData(pixels,0,0);
    if (cfg.light) {
      const clean=c.getImageData(0,0,W,H), px=clean.data;
      for (let y=0;y<H;y++) {
        let run=0;
        for (let x=0;x<W;x++) {
          const i=(y*W+x)*4;
          if (px[i]===0) run++;
          else { if (run>W*.55) px.fill(255,(y*W+x-run)*4,(y*W+x)*4); run=0; }
        }
        if (run>W*.55) px.fill(255,(y*W+W-run)*4,(y*W+W)*4);
      }
      c.putImageData(clean,0,0);
    }
    return {error:errors[0]||'',warning:[...warnings][0]||''};
  }
  window.PawLabel={render};
})();
