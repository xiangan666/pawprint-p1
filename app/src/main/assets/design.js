/* A design is a paper size (mm) and a back-to-front list of boxes (printer dots).
 * x,y,w,h always describe the visible box, even after a quarter turn. */
(() => {
  'use strict';
  const {min,max,round}=Math;
  const kinds={text:'文字',qr:'二维码',bar:'条形码',line:'直线',rect:'矩形',oval:'椭圆',triangle:'三角形',diamond:'菱形',
    table:'表格',icon:'图标',image:'图片',pen:'手绘'};
  const limit=80;
  const clamp=(n,a,b)=>max(a,min(b,round(n)));
  const pick=(obj,k,def)=>Object.prototype.hasOwnProperty.call(obj,k)?k:def;
  const within=(n,a,b,def=a)=>Number.isFinite(n)?clamp(n,a,b):def;
  const blank=(w,h)=>({v:2,w,h,items:[]});
  const copy=d=>({...d,items:d.items.map(e=>({...e}))}); // sample data and pen paths are immutable
  function fit(e,d) {
    const W=d.w*8,H=d.h*8;
    e.w=clamp(e.w,2,W); e.h=clamp(e.h,2,H);
    if(e.kind==='qr') e.w=e.h=min(e.w,e.h);
    e.x=clamp(e.x,0,W-e.w); e.y=clamp(e.y,0,H-e.h);
    return e;
  }
  function resize(doc,w,h) {
    const d=copy(doc),sx=w/d.w,sy=h/d.h;
    d.w=w; d.h=h;
    for(const e of d.items) {
      let cx=(e.x+e.w/2)*sx,cy=(e.y+e.h/2)*sy;
      e.w*=sx; e.h*=sy;
      if(e.kind==='qr') e.w=e.h=min(e.w,e.h);
      e.x=cx-e.w/2; e.y=cy-e.h/2;
      if(e.size) e.size=clamp(e.size*min(sx,sy),6,160);
      fit(e,d);
    }
    return d;
  }
  function element(d,kind,props={}) {
    const W=d.w*8,H=d.h*8;
    const [width,height]={text:[W*.67,38],qr:[min(H*.6,W*.48),min(H*.6,W*.48)],bar:[W*.86,H*.25],
      line:[W*.6,6],rect:[W*.5,H*.4],table:[W*.75,H*.52],image:[104,104]}[kind]||[60,60];
    const w=within(props.w,2,W,round(width)),h=within(props.h,2,H,round(height));
    const e={kind,w,h,x:within(props.x,0,W,round((W-w)/2)),y:within(props.y,0,H,round((H-h)/2)),turn:within(props.turn,0,3)};
    if(props.locked) e.locked=true;
    if(props.hidden) e.hidden=true;
    if(Number.isInteger(props.group)&&props.group>0&&props.group<=limit) e.group=props.group;
    if(['text','qr','bar'].includes(kind)) {
      // A binding is a name chosen on THIS canvas, not a key in a global form.
      e.bind=String(props.bind??'').trim().slice(0,24);
      e.value=String(props.value??(kind==='text'?'双击编辑':'')).slice(0,320);
      e.prefix=String(props.prefix??'').slice(0,32); e.suffix=String(props.suffix??'').slice(0,32);
    }
    if(kind==='text') {
      e.size=within(props.size,6,160,26);
      e.align=['left','right','center'].includes(props.align)?props.align:'center';
      e.face=['mono','serif','sans'].includes(props.face)?props.face:'sans';
      e.bold=props.bold!==false; e.italic=!!props.italic; e.underline=!!props.underline;
      e.reverse=!!props.reverse; e.wrap=!!props.wrap;
    } else if(kind==='icon') e.icon=pick(PawArt.icons,props.icon,'cat');
    else if(kind==='image') {
      if(!PawArt.valid(props.pic)) throw Error('图片数据不完整');
      e.pic=props.pic; e.threshold=within(props.threshold,0,255,140);
      e.dither=!!props.dither; e.invert=!!props.invert;
      e.fit=['cover','stretch'].includes(props.fit)?props.fit:'contain';
    } else if(!['qr','bar'].includes(kind)) {
      e.stroke=within(props.stroke,1,16,kind==='pen'?3:2);
      if(kind==='pen') {
        const p=props.points;
        if(!Array.isArray(p)||p.length<2||p.length>2400||p.length%2||!p.every(n=>Number.isInteger(n)&&n>=0&&n<=1000)) throw Error('手绘数据不完整');
        e.points=p;
      } else {
        e.style=['solid','dash','dot','band'].includes(props.style)?props.style:'solid';
        if(kind==='line') e.arrow=!!props.arrow;
        else if(kind==='table') {
          e.rows=within(props.rows,1,16,3); e.cols=within(props.cols,1,16,2);
        } else {
          e.fill=['black','white'].includes(props.fill)?props.fill:'none';
          if(kind==='rect') e.radius=within(props.radius,0,100);
        }
      }
    }
    return fit(e,d);
  }
  function restore(raw,legacy={}) {
    if(!raw||![1,2].includes(raw.v)||![raw.w,raw.h].every(Number.isInteger)||raw.w<30||raw.w>48||raw.h<20||raw.h>60||
      !Array.isArray(raw.items)||raw.items.length>limit) return null;
    const d=blank(raw.w,raw.h);
    const seen=new Map();
    try {
      for(let e of raw.items) {
        if(!e||!pick(kinds,e.kind,null)||![e.x,e.y,e.w,e.h].every(Number.isFinite)) return null;
        if(raw.v===1&&e.bind) e={...e,...oldField(e.bind,legacy)};
        const item=element(d,e.kind,e);
        if(item.bind) {
          if(seen.has(item.bind)) item.value=seen.get(item.bind);
          else seen.set(item.bind,item.value);
        }
        d.items.push(item);
      }
      for(const id of new Set(d.items.map(e=>e.group).filter(Boolean))) {
        const members=d.items.filter(e=>e.group===id);
        if(members.length<2||members.some(e=>e.locked!==members[0].locked||e.hidden!==members[0].hidden))
          members.forEach(e=>delete e.group);
      }
    } catch (_) { return null; }
    return d;
  }
  // The old record format is read here only. Its captions are editable text,
  // and only codes that actually used the printed number share that value.
  function oldField(key,data) {
    const field=k=>String(data[k]??'').trim();
    if(key==='code'&&!field(key)) key='number';
    const value=key==='summary'?['dept','owner','place'].map(field).filter(Boolean).join('  /  '):field(key);
    return {bind:key==='number'?'编号':'',value};
  }
  function fromStock(template,w,h,label) {
    const d=blank(w,h),W=w*8,H=h*8;
    const add=(kind,props)=>d.items.push(element(d,kind,props));
    const data=Object.fromEntries(Object.entries(label).map(([k,v])=>[k,String(v).trim()]));
    PawLabel.layout(template,W,H,1,data,{
      field:bind=>oldField(bind,data),
      frame:(m,radius)=>add('rect',{x:m-2,y:m-2,w:W-2*m+4,h:H-2*m+4,radius,style:'band'}),
      icon:(icon,x,y,size)=>add('icon',{icon,x,y,w:size,h:size}),
      line:(x,y,r,b)=>add('line',y===b?{x,y:y-2,w:r-x,h:4,style:'band'}:{x:x-2,y,w:4,h:b-y,turn:1}),
      text:(content,x,cy,w,px,weight,align='left',face)=>{
        const size=max(9,Math.floor(px)),h=round(size*1.15);
        add('text',{...(typeof content==='string'?{value:content}:content),x:align==='left'?x:x-w/2,y:cy-h/2,
          w,h,size,face:face===PawLabel.mono?'mono':'sans',align});
      },
      qrAt:(x,y,s)=>{
        // Leave room for rounded divider / frame pixels after calibration.
        const inset=template==='grid'?2:0;
        add('qr',{...oldField('code',data),x:x+inset,y:y+inset,w:s-2*inset,h:s-2*inset});
      },
      barAt:(x,y,w,h)=>add('bar',{...oldField('number',data),x,y,w,h})
    });
    return d;
  }
  // Groups are flat membership tags, never a flattened bitmap. Changing group
  // membership must not change the drawing order, even for interleaved layers.
  function groupId(d) {
    const used=new Set(d.items.map(e=>e.group)); let id=1;
    while(used.has(id)) id++;
    return id;
  }
  function bounds(list) {
    const x=min(...list.map(e=>e.x)),y=min(...list.map(e=>e.y));
    return {x,y,w:max(...list.map(e=>e.x+e.w))-x,h:max(...list.map(e=>e.y+e.h))-y};
  }
  function scaleGroup(d,list,originals,ratio,center=false) {
    const b=bounds(originals),W=d.w*8,H=d.h*8;
    // Always scale from the pointer-down snapshot. A single thin rule should
    // not prevent shrinking the group; individual boxes stop at two dots.
    const k=max(2/min(b.w,b.h),min(ratio,(W-(center?0:b.x))/b.w,(H-(center?0:b.y))/b.h));
    const left=center?clamp(b.x+(1-k)*b.w/2,0,W-round(b.w*k)):b.x;
    const top=center?clamp(b.y+(1-k)*b.h/2,0,H-round(b.h*k)):b.y;
    list.forEach((e,i)=>{
      const a=originals[i];
      e.w=max(2,round(a.w*k));e.h=max(2,round(a.h*k));
      e.x=left+clamp((a.x-b.x)*k,0,round(b.w*k)-e.w);
      e.y=top+clamp((a.y-b.y)*k,0,round(b.h*k)-e.h);
      if(a.size) e.size=clamp(a.size*k,6,160);
      if(a.stroke) e.stroke=clamp(a.stroke*k,1,16);
      if(a.radius!==undefined) e.radius=clamp(a.radius*k,0,100);
    });
  }
  function resolve(e) { return e.value?e.prefix+e.value+e.suffix:''; }
  function fields(d) {
    const names=new Map();
    for(const e of d.items) if(e.bind) names.set(e.bind,e.value);
    return names;
  }
  function update(d,e,value) {
    for(const item of d.items) if(item===e||e.bind&&item.bind===e.bind) item.value=value;
  }
  function nextName(d,base='字段') {
    const used=fields(d); let i=1;
    while(used.has(base+i)) i++;
    return base+i;
  }
  function advance(value) {
    const match=value.match(/\d+$/);
    if(!match) return value+'001';
    const digits=match[0].split(''); let carry=1;
    for(let i=digits.length-1;i>=0&&carry;i--) {
      const n=Number(digits[i])+carry; digits[i]=String(n%10); carry=n>9?1:0;
    }
    return value.slice(0,match.index)+(carry?'1':'')+digits.join('');
  }
  function describe(e) {
    if(e.kind==='icon') return PawArt.icons[e.icon];
    if(e.kind==='text') return (e.bind?e.bind+' · ':'')+(resolve(e).trim().split('\n')[0].slice(0,22)||'空文字');
    if(e.kind==='line'&&e.arrow) return '箭头';
    return kinds[e.kind]+(e.bind?' · '+e.bind:'');
  }
  window.PawDesign={limit,fields,kinds,clamp,blank,copy,fit,resize,element,restore,fromStock,resolve,describe,update,nextName,advance,groupId,bounds,scaleGroup};
})();
