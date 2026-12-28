'use strict';
const assert=require('node:assert/strict');
// JPEG codec from the project's pinned test dependency. No browser, camera,
// network, storage or other Paw scripts are needed to measure the pixels.
const {jpegjs}=require('playwright-core/lib/utilsBundle');

// A virtual camera views rounded stickers (dimensions in mm). The input is
// constructed by ray/plane intersection, independently of detector geometry.
function photo({gap=2.37,count=3,w=40,h=30,width=800,height=1000,angle=0,tiltX=0,tiltY=0,
                shear=0,scale,shift=0,radius=1.6,desk=36,liner=118,paper=228,shadow=0,
                ink=false,cutLine=0,noise=0,glare='',bend=0,blur=false,jpeg=false}) {
  const gaps=Array.isArray(gap)?gap:Array(count-1).fill(gap);
  const span=count*h+gaps.reduce((s,n)=>s+n,0),starts=[-span/2];
  for(const g of gaps) starts.push(starts[starts.length-1]+h+g);
  const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180);
  const ox=width*(.5+shift),oy=height*.5;
  const project=(x,y)=>{
    const z=1+(tiltX*x+tiltY*y)/span;
    return [(c*(x+shear*y)-s*y)/z,(s*(x+shear*y)+c*y)/z];
  };
  const outline=starts.map(y=>[project(-w/2,y),project(w/2,y),project(w/2,y+h),project(-w/2,y+h)]);
  if(!scale) scale=.42/Math.max(...outline.flat().map(([x,y])=>Math.max(Math.abs(x)/width,Math.abs(y)/height)));
  const boxes=outline.map(poly=>poly.map(([x,y])=>[ox+x*scale,oy+y*scale]));
  const gray=new Uint8ClampedArray(width*height),data=new Uint8ClampedArray(width*height*4);
  let seed=5;
  for(let j=0,p=0;j<height;j++) for(let i=0;i<width;i++,p++) {
    const dx=(i+.5-ox)/scale,dy=(j+.5-oy)/scale;
    const Y=c*dy-s*dx,X=c*dx+s*dy-shear*Y,z=1-(tiltX*X+tiltY*Y)/span;
    const x=X/z,y=Y/z+bend*(2*x/w)**2;
    let v=desk;
    if(Math.abs(x)<w/2+2&&Math.abs(y)<span/2+2) {
      v=liner;
      for(const start of starts) {
        if(y<start||y>start+h) continue;
        const u=Math.max(0,Math.abs(x)-w/2+radius),r=Math.max(0,Math.abs(y-start-h/2)-h/2+radius);
        if(u*u+r*r<=radius*radius) {
          v=paper;
          if(ink&&x>-.32*w&&x<.28*w&&y-start>.28*h&&y-start<.6*h&&Math.floor((y-start)*2)%5===0) v=15;
        }
      }
      // A visible cut through continuous paper is not exposed liner.
      if(cutLine&&Math.abs(x)<w/2&&starts.some((start,k)=>k&&Math.abs(y-start)<cutLine/2)) v=35;
      if(glare==='seam'&&Math.abs(x)<w*.19&&Math.abs(y-starts[1])<8) v=255;
      if(glare==='patch'&&Math.abs(x)<w*.21&&Math.abs(y)<h*.23) v=255;
    }
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    gray[p]=v+noise*((seed>>>24)/128-1)+shadow*(i/width-j/height);
  }
  for(let j=0,p=0;j<height;j++) for(let i=0;i<width;i++,p++) {
    let v=gray[p];
    if(blur&&i&&i<width-1&&j&&j<height-1) {
      v=(4*v+2*(gray[p-1]+gray[p+1]+gray[p-width]+gray[p+width])+
        gray[p-width-1]+gray[p-width+1]+gray[p+width-1]+gray[p+width+1])/16;
    }
    data[p*4]=data[p*4+1]=data[p*4+2]=v;data[p*4+3]=255;
  }
  let frame={width,height,data};
  if(jpeg) frame=jpegjs.decode(jpegjs.encode(frame,82).data,{useTArray:true});
  return {frame,boxes};
}

module.exports={photo};
if(require.main!==module) return;
global.window={};
require('../app/src/main/assets/gap.js');
const {measure}=window.PawGap;
delete global.window;

const good=[
  {gap:.5,scale:8},{gap:2.37,scale:8},{gap:5,scale:8},{gap:10,scale:7},
  {gap:.5,h:60,angle:-25,tiltX:.12,width:900,height:1280},
  {gap:2.37,h:25.5,angle:15,tiltX:.05,tiltY:-.12,jpeg:true,blur:true,ink:true},
  {angle:90,width:1100,height:580,count:4,liner:45},
  {angle:180,h:20,w:48,count:5,ink:true,noise:5},
  {angle:270,h:60,w:30,width:1280,height:480},
  {angle:34,tiltX:.15,tiltY:-.14,shadow:16,noise:6,blur:true},
  {angle:-23,tiltX:-.21,tiltY:.19,shear:.08,h:25.5,liner:175,shadow:13},
  {angle:132,h:40,w:40,tiltY:.16,tiltX:-.14,liner:196,noise:5,blur:true,jpeg:true},
  {angle:15,tiltX:-.09,tiltY:.12,ink:true,noise:7,shadow:20,blur:true,jpeg:true},
  {angle:-8,tiltX:.19,tiltY:-.22,gap:.5,liner:145,noise:4,blur:true,jpeg:true},
  {angle:-82,width:1280,height:820,tiltY:.20,tiltX:.18,gap:5,count:4,blur:true,jpeg:true},
  {angle:-146,width:900,height:900,tiltX:.11,tiltY:.08,desk:92,liner:92,paper:255},
  {angle:16,width:640,height:640,h:30,w:30,count:4,gap:3,liner:188,shadow:20,ink:true}
];
const bad=[
  {count:1},{count:2},{gap:0},{gap:0,angle:15,blur:true,jpeg:true},
  {gap:0,cutLine:.25,scale:8},{gap:0,cutLine:.5,scale:8},
  {gap:0,cutLine:.5,angle:-11,blur:true,jpeg:true},{gap:[0,2]},{gap:[2,0,2],count:4},
  {gap:2,liner:228},{gap:2,liner:219,noise:2},{paper:196,liner:190,desk:188},
  {shift:.47},{count:4,scale:7.7,angle:6},{glare:'seam'},{glare:'patch'},
  {tiltY:.48},{shear:.65},{bend:4},{gap:[2,4]},{gap:[2,2,2.7],count:4},
  {gap:10.5},{gap:13,angle:22,tiltX:.10},{scale:2},{width:1281}
];
let worst=0,worstCorner=0;
const elapsed=[];
for(const opt of good) {
  const {frame,boxes}=photo(opt),key=JSON.stringify(opt);
  let result;
  const start=performance.now();
  try {result=measure(frame,opt.h||30);} catch(e) {throw Error(`${key}: ${e.message}`,{cause:e});}
  elapsed.push(performance.now()-start);
  const gap=opt.gap??2.37,error=Math.abs(gap-result.gap100/100),info=key+' '+JSON.stringify(result);
  assert.deepEqual(Object.keys(result).sort(),['boxes','gap100','samples']);
  assert.ok(Number.isInteger(result.gap100)&&result.gap100>0&&result.gap100<=1000,info);
  assert.ok(error<.15,info);
  assert.equal(result.samples.length,boxes.length-1,info);
  assert.ok(result.samples.every(x=>Number.isFinite(x)&&Math.abs(x-gap)<=.23),info);
  assert.equal(result.boxes.length,boxes.length,info);
  // Even upside-down and side-on shots must have consecutive matching seams.
  const first=boxes[0][0],last=boxes[boxes.length-1][3],dx=last[0]-first[0],dy=last[1]-first[1];
  const reverse=(Math.abs(dx)>Math.abs(dy)?dx:dy)<0;
  if(reverse) boxes.reverse();
  result.boxes.forEach((box,k)=>{
    assert.equal(box.length,4,info);
    box.forEach(([x,y],j)=>{
      const [u,v]=boxes[k][(j+(reverse?2:0))%4],distance=Math.hypot(u-x,v-y);
      assert.ok(distance<2,info+' corner '+j+': '+distance);
      worstCorner=Math.max(worstCorner,distance);
    });
  });
  worst=Math.max(worst,error);
}
for(const opt of bad) {
  const {frame}=photo(opt);
  assert.throws(()=>measure(frame,30),e=>e instanceof Error&&/请/.test(e.message),JSON.stringify(opt));
}
const {frame}=photo({gap:2.5,scale:8});
assert.equal(measure(frame,30).gap100,250);
assert.equal(measure(frame,24).gap100,200,'scale must come from the supplied measured height');
assert.equal(measure(frame,25.56).gap100,213);
assert.throws(()=>measure(photo({gap:10,scale:7}).frame,30.01),/范围/,'do not round a gap above the limit down to 10');
assert.throws(()=>measure(photo({gap:[2,2.5]}).frame,30),/不一致/);
frame.data[3]=0;
assert.throws(()=>measure(frame,30),/透明/);
frame.data[3]=255;
for(const x of [undefined,null,NaN,Infinity,-20,19.99,60.01,'30']) assert.throws(()=>measure(frame,x),/20–60/);
for(const f of [null,{}, {width:100,height:100,data:[]}, {...frame,width:0}]) assert.throws(()=>measure(f,30),/照片/);
elapsed.sort((a,b)=>a-b);
console.log(`PawGap: ${good.length} measured (${good.filter(x=>x.jpeg).length} JPEG), ${bad.length} invalid photos rejected; worst gap error ${worst.toFixed(3)} mm, worst corner ${worstCorner.toFixed(2)} px; median ${elapsed[elapsed.length>>1].toFixed(1)} ms`);
