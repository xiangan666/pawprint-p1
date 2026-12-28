/* Local vector artwork and compact grayscale photos for the 203 dpi canvas. */
(() => {
  'use strict';

  function oval(x,y,rx,ry=rx,angle=0) {
    const a=angle*Math.PI/180, dx=rx*Math.cos(a), dy=rx*Math.sin(a);
    const arc=`a${rx} ${ry} ${angle} 1 0 `;
    return `M${x-dx} ${y-dy}${arc}${2*dx} ${2*dy}${arc}${-2*dx} ${-2*dy}Z`;
  }

  // A 24-dot design grid. Each entry is [name, outline, solid details, stroke width].
  const art={
    cat:['猫咪','M3.2 10.5L3 3.5Q3 2 4.4 2.8L9.3 5.8Q12 5.1 14.7 5.8L19.6 2.8Q21 2 21 3.5L20.8 10.5C23 17.6 18.3 21.4 12 21.4S1 17.6 3.2 10.5Z M1.5 14L4.9 14.5M22.5 14L19.1 14.5M9 15.7Q10.5 17.7 12 15.7Q13.5 17.7 15 15.7',
      oval(8.3,11.4,1.25,1.6)+oval(15.7,11.4,1.25,1.6),2],
    paw:['爪印','',oval(3.7,9.8,2.25,3.2,-25)+oval(8.8,4.9,2.4,3.5,-8)+
      oval(15.2,4.9,2.4,3.5,8)+oval(20.3,9.8,2.25,3.2,25)+
      'M12 9.9C9.5 9.9 8.3 12.2 6.1 14.5C2.9 17.8 4.3 22.3 8.1 22.3C9.6 22.3 10.5 21.4 12 21.4S14.4 22.3 15.9 22.3C19.7 22.3 21.1 17.8 17.9 14.5C15.7 12.2 14.5 9.9 12 9.9Z'],
    heart:['爱心','M12 21C9.7 19.1 2.3 13.8 2.3 8.7C2.3 3.4 8.5 1.3 12 6.2C15.5 1.3 21.7 3.4 21.7 8.7C21.7 13.8 14.3 19.1 12 21Z'],
    star:['星星','M12 2L15.2 8.5L22.3 9.5L17.1 14.5L18.4 21.6L12 18.3L5.6 21.6L6.9 14.5L1.7 9.5L8.8 8.5Z'],
    flower:['花朵','M8 6C8 1 16 1 16 6C20.9 4.8 23.2 12 18.7 13.9C21.7 18 15.6 23 12 19.3C8.4 23 2.3 18 5.3 13.9C.8 12 3.1 4.8 8 6Z'+oval(12,11.8,2.9)],
    smile:['笑脸',oval(12,12,9.7)+'M7.3 14.4Q12 20.2 16.7 14.4',oval(8.4,9.4,1.4)+oval(15.6,9.4,1.4)],
    gift:['礼物','M2.5 7.5H21.5V12H2.5Z M4 12V21H20V12M12 7.5V21M12 7.5C1 8 6.6-3.5 12 7.5C17.4-3.5 23 8 12 7.5Z'],
    leaf:['叶子','M4.7 19.3C-1.8 5.8 13.7 6.7 20.9 2.8C22.3 13.7 18.1 24.4 4.7 19.3Z M2.7 21.3L15 10'],
    bolt:['闪电','M14.4 1.9L4 13.5H10.7L9.6 22.1L20 10.5H13.3Z'],
    warning:['警示','M10.5 3.8Q12 1 13.5 3.8L21.7 18.5Q23.1 21 20.2 21H3.8Q.9 21 2.3 18.5Z M12 9V13',oval(12,16.9,1.3)],
    fire:['易燃','M11 2C11.4 8.1 3.8 10.4 3.8 14.9C3.8 19.3 7.7 22 12 22S20.2 19 20.2 14.9Q20.2 11.2 17.3 8.6L15.6 11.1Q16.3 5.4 11 2Z',
      'M12 12C11.5 15.2 8.8 15.9 8.8 18.3A3.2 3.2 0 0 0 15.2 18.3Q15.2 15.2 12 12Z'],
    check:['对勾','M3 12.3L9.1 18.4L21 5.8','',3.3],
    cross:['叉号','M4.7 4.7L19.3 19.3M4.7 19.3L19.3 4.7','',3.3],
    arrow:['箭头','M2.8 12H21.2M13.5 4.3L21.2 12L13.5 19.7','',2.9],
    up:['向上','M2.5 21H21.5M6.5 17V3L2.5 7M6.5 3L10.5 7M17.5 17V3L13.5 7M17.5 3L21.5 7'],
    fragile:['易碎','M5 2.5H19V7.5A7 7 0 0 1 5 7.5Z M12 14.5V21.5M7.5 21.5H16.5M13.5 2.5L10.4 6.6H14.2L11.5 10.4'],
    umbrella:['防水','M2 13C3.3 2 20.7 2 22 13Q19.5 10.7 17 13Q14.5 10.7 12 13Q9.5 10.7 7 13Q4.5 10.7 2 13Z M12 2V4.8M12 13V18.5C12 22.4 6.6 22.4 6.6 18.5'],
    recycle:['回收','M8.3 7.6L11 3Q12 1.3 13 3L17.1 10M12.5 8.8L17.1 10L18.3 5.4 M19.1 13.6L21.3 17.4Q22.3 19.1 20.3 19.1H12.6M16 15.7L12.6 19.1L16 22.5 M8.5 19.1H3.7Q1.7 19.1 2.7 17.4L6.5 10.9M1.9 12.1L6.5 10.9L7.7 15.5','',2],
    snow:['冷藏','M12 1.8V22.2M8.8 3.5L12 6.5L15.2 3.5M8.8 20.5L12 17.5L15.2 20.5 M3.2 6.9L20.8 17.1M3 10.5L7.2 9.2L6.2 5M17.8 19L16.8 14.8L21 13.5 M3.2 17.1L20.8 6.9M3 13.5L7.2 14.8L6.2 19M17.8 5L16.8 9.2L21 10.5','',1.9],
    box:['包裹','M2.8 6.8L12 2L21.2 6.8V17.2L12 22L2.8 17.2Z M2.8 6.8L12 11.6L21.2 6.8M12 11.6V22M7.4 4.4L16.6 9.2V13'],
    storage:['收纳','M2.2 3H21.8V8H2.2Z M3.8 8V19Q3.8 21 5.8 21H18.2Q20.2 21 20.2 19V8M9 12.5H15'],
    tag:['吊牌','M2.6 2.6H12L21.6 12.2L12.2 21.6L2.6 12Z',oval(7.8,7.8,1.65)],
    clock:['时间',oval(12,12,9.7)+'M12 6V12L16 14.5'],
    calendar:['日期','M5 4.5H19Q21 4.5 21 6.5V19Q21 21 19 21H5Q3 21 3 19V6.5Q3 4.5 5 4.5Z M3 9.5H21M7.5 2V6M16.5 2V6',
      oval(8,13.5,1.15)+oval(12,13.5,1.15)+oval(16,13.5,1.15)+oval(8,17,1.15)+oval(12,17,1.15)],
    phone:['电话','M3 4Q3 2.7 4.7 2.7H8L10.6 8.5L8.2 10.6Q9.8 14.1 13.4 15.8L15.5 13.4L21.3 16V19.3Q21.3 21 20 21C11.5 21 3 12.5 3 4Z'],
    pin:['定位','M12 22S4 15.2 4 10A8 8 0 1 1 20 10C20 15.2 12 22 12 22Z'+oval(12,10,2.9)],
    home:['房屋','M2 11L12 2L22 11M4.5 9V21H9.4V14H14.6V21H19.5V9'],
    lock:['锁定','M6 10H18Q20 10 20 12V19Q20 21 18 21H6Q4 21 4 19V12Q4 10 6 10Z M7 10V7A5 5 0 0 1 17 7V10M12 15V17.3',oval(12,14.8,1.6)]
  };

  const groups={'基础':Object.keys(art)};
  Object.assign(art,PawPals(oval),PawCurios(oval));
  groups['萌友']='boss puppy bun panda hamster duck fish dino penguin ghost alien robot bear frog capy whale'.split(' ');
  groups['美食']='loaf coffee cake pudding rice peach berry noodle boba candy'.split(' ');
  groups['旅行']='train jet rocket planet moon sun cloud rainbow tent peak camera film tape game'.split(' ');
  groups['好物']='mail book pencil trophy crown medal potion clover cactus mushroom lantern fireworks'.split(' ');
  const icons=Object.create(null), paths=new Map();
  for(const [key,[label]] of Object.entries(art)) icons[key]=label;
  Object.freeze(icons);
  const positive=n=>Number.isFinite(n) && n>0;
  function icon(ctx,key,w,h) {
    if(typeof key!=='string' || !icons[key] || !positive(w) || !positive(h)) return;
    if(!paths.has(key)) {
      const [,line,solid,width=2.2]=art[key];
      paths.set(key,{line:line && new Path2D(line),solid:solid && new Path2D(solid),width});
    }
    const {line,solid,width}=paths.get(key), size=Math.min(w,h);
    ctx.save();
    try {
      ctx.translate((w-size)/2,(h-size)/2); ctx.scale(size/24,size/24);
      ctx.lineCap=ctx.lineJoin='round'; ctx.lineWidth=width; ctx.setLineDash([]);
      if(line) ctx.stroke(line);
      if(solid) ctx.fill(solid);
    } finally { ctx.restore(); }
  }

  function surface(w,h) {
    const canvas=document.createElement('canvas'); canvas.width=w; canvas.height=h;
    return canvas.getContext('2d',{willReadFrequently:true});
  }

  // Row-major, two 0..15 luma samples per byte, high nibble first. Zero-pad an odd tail.
  const limit=240;
  function sample(image) {
    const iw=image?.naturalWidth ?? image?.width, ih=image?.naturalHeight ?? image?.height;
    if(!positive(iw) || !positive(ih)) throw new Error('图片未加载，请重新选择。');
    const scale=Math.min(1,limit/Math.max(iw,ih));
    const w=Math.max(1,Math.round(iw*scale)), h=Math.max(1,Math.round(ih*scale));
    const c=surface(w,h);
    c.fillStyle='#fff'; c.fillRect(0,0,w,h);
    c.imageSmoothingQuality='high'; c.drawImage(image,0,0,w,h);
    const p=c.getImageData(0,0,w,h).data;
    const gray=i=>Math.round((299*p[i]+587*p[i+1]+114*p[i+2])/17000);
    let bytes='';
    for(let i=0;i<p.length;i+=8) bytes+=String.fromCharCode((gray(i)<<4)|(i+4<p.length?gray(i+4):0));
    return {w,h,data:btoa(bytes)};
  }

  // Keep just a few recent renders, matching content rather than object identity so
  // that JSON copies and live edits share work without allowing a stale bitmap.
  const recent=[];
  const dimension=n=>Number.isInteger(n) && n>=1 && n<=limit;
  function unpack(obj) {
    if(!obj || typeof obj!=='object' || Array.isArray(obj) || Object.keys(obj).length!==3 ||
        !['w','h','data'].every(k=>Object.prototype.hasOwnProperty.call(obj,k))) return null;
    const {w,h,data}=obj;
    if(!dimension(w) || !dimension(h) || typeof data!=='string') return null;
    const count=w*h, size=Math.ceil(count/2);
    if(data.length!==4*Math.ceil(size/3)) return null;
    const hit=recent.find(item=>item.w===w && item.h===h && item.data===data);
    if(hit) return hit;
    let bytes;
    try { bytes=atob(data); } catch { return null; }
    // atob alone also accepts whitespace, missing padding and non-zero pad bits.
    if(bytes.length!==size || btoa(bytes)!==data || (count%2 && (bytes.charCodeAt(size-1)&15))) return null;
    return {w,h,data,bytes};
  }
  function valid(obj) { return !!unpack(obj); }

  function grayscale({w,h,bytes}) {
    const c=surface(w,h), image=c.createImageData(w,h), p=image.data;
    for(let i=0;i<w*h;i++) {
      const byte=bytes.charCodeAt(i>>1), gray=(i%2?byte&15:byte>>4)*17;
      p[4*i]=p[4*i+1]=p[4*i+2]=gray; p[4*i+3]=255;
    }
    c.putImageData(image,0,0);
    return c.canvas;
  }

  const bayer=[0,8,2,10, 12,4,14,6, 3,11,1,9, 15,7,13,5];
  function mask(c,source,w,h,threshold,dither,invert,fit) {
    const sw=source.width, sh=source.height;
    c.imageSmoothingQuality='high';
    if(fit==='cover') {
      const scale=Math.max(w/sw,h/sh), cw=w/scale, ch=h/scale;
      c.drawImage(source,(sw-cw)/2,(sh-ch)/2,cw,ch,0,0,w,h);
    } else if(fit==='stretch') c.drawImage(source,0,0,w,h);
    else {
      // Preserve at least one printable dot on the short axis of a thin strip.
      const scale=Math.min(w/sw,h/sh), m=c.getTransform();
      const dw=Math.min(w,Math.max(sw*scale,1/Math.hypot(m.a,m.b)));
      const dh=Math.min(h,Math.max(sh*scale,1/Math.hypot(m.c,m.d)));
      c.drawImage(source,(w-dw)/2,(h-dh)/2,dw,dh);
    }
    const W=c.canvas.width, H=c.canvas.height;
    const image=c.getImageData(0,0,W,H), p=image.data;
    const step=dither?Math.min(threshold,255-threshold)/8:0;
    for(let y=0,i=0;y<H;y++) for(let x=0;x<W;x++,i+=4) {
      const cut=threshold+step*(bayer[(y%4)*4+x%4]-7.5);
      const ink=p[i+3]>=128 && ((p[i]<cut)!==invert);
      p[i]=p[i+1]=p[i+2]=0; p[i+3]=ink?255:0;
    }
    c.putImageData(image,0,0);
  }

  function photo(ctx,obj,w,h,threshold=140,dither=false,invert=false,fit='contain') {
    const item=unpack(obj);
    if(!item || !positive(w) || !positive(h)) return;
    threshold=Number.isFinite(threshold)?Math.min(255,Math.max(0,threshold)):140;
    if(fit!=='stretch' && fit!=='cover') fit='contain';
    // Transform grayscale first. Dither in actual printer dots so rotation and
    // calibration never resample a pattern of isolated 1-dot black marks.
    const {a,b,c,d,e,f}=ctx.getTransform();
    const x=Math.max(0,Math.floor(e+Math.min(0,a*w)+Math.min(0,c*h)));
    const y=Math.max(0,Math.floor(f+Math.min(0,b*w)+Math.min(0,d*h)));
    const W=Math.min(ctx.canvas.width,Math.ceil(e+Math.max(0,a*w)+Math.max(0,c*h)))-x;
    const H=Math.min(ctx.canvas.height,Math.ceil(f+Math.max(0,b*w)+Math.max(0,d*h)))-y;
    if(!positive(W) || !positive(H)) return;
    const tag=[w,h,W,H,a,b,c,d,e-x,f-y,threshold,!!dither,!!invert,fit].join(',');
    if(!item.source) {
      item.source=grayscale(item); recent.unshift(item);
      if(recent.length>4) recent.pop();
    }
    if(item.tag!==tag) {
      const layer=surface(W,H);
      layer.setTransform(a,b,c,d,e-x,f-y);
      mask(layer,item.source,w,h,threshold,!!dither,!!invert,fit);
      item.mask=layer.canvas; item.tag=tag;
    }
    ctx.save();
    try {
      ctx.resetTransform(); ctx.imageSmoothingEnabled=false;
      ctx.drawImage(item.mask,x,y);
    } finally { ctx.restore(); }
  }

  window.PawArt={icons,groups,icon,sample,photo,valid};
})();
