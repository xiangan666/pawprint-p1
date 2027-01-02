/* Local P1 position calibration. Coordinates use pixel edges (not pixel indices).
 * Fit the physical paper FIRST; rectifying on the ink itself would erase the error.
 * The 16 x 10 mm pattern is fixed, even if the configured page isn't the stock size.
 */
(() => {
  'use strict';
  const N=640, D=8, {abs,round,hypot,min,max}=Math;
  const plus=(p,q)=>[p[0]+q[0],p[1]+q[1]];
  const sub=(p,q)=>[p[0]-q[0],p[1]-q[1]];
  const mul=(p,k)=>[p[0]*k,p[1]*k];
  const dot=(p,q)=>p[0]*q[0]+p[1]*q[1];
  const cross=(p,q)=>p[0]*q[1]-p[1]*q[0];
  const length=p=>hypot(...p);
  const dist=(a,b)=>length(sub(a,b));
  const unit=p=>mul(p,1/length(p));
  const perpendicular=p=>[-p[1],p[0]];
  const requireThat=(ok,msg)=>{ if (!ok) throw new Error(msg); };
  const unclear='未能定位四条纸边。可裁去多余背景，保留一圈边缘，或避开桌面反光再拍。';
  const tilt='角度过斜或纸面弯曲，请铺平后正对校准标签拍摄。';
  const missing='未找到完整校准图。请拍清四个方块、上下点列和中心十字。';
  const symmetricRound=(value,scale=0)=>Math.sign(value)*round(abs(value)+scale*Number.EPSILON)||0;
  const quantize=({x,y,pw,ph})=>({x:symmetricRound(x),y:symmetricRound(y),pw:round(pw),ph:round(ph)});
  function checkStock(w,h) {
    requireThat(Number.isInteger(w)&&w>=30&&w<=48&&Number.isInteger(h)&&h>=20&&h<=60,'纸型不正确，请核对标签宽高。');
  }
  function checkMeasurement(w,h,{x,y,pw,ph}) {
    requireThat(abs(pw-w*D)<=max(88,w*2.1) && abs(ph-h*D)<=max(48,h*2.1),
      '检测到的纸张比例与设置差距过大，请核对尺寸并重拍。');
    requireThat(abs(x)<=min(96,w*2.5)&&abs(y)<=min(64,h*2.1),'偏差过大，请检查纸卷挡板、纸张尺寸和拍摄角度。');
  }

  // Two complementary rows encode the requested PRINT canvas in whole mm, not user data.
  function bits(w,h) {
    const word=((w-30)<<6)|(h-20);
    return Array.from({length:11},(_,i)=>(word>>i)&1);
  }
  // A/B pages deliberately place the same target at two known positions. The
  // measured position is corrected by this intended displacement before the
  // two readings are averaged. Keep the offsets small enough for 30 × 20 mm.
  function variantOffset(w,h,kind='single') {
    requireThat(['single','A','B'].includes(kind),'未知校准图案');
    if(kind==='single') return [0,0];
    const qx=max(12,min(24,w*4-96)), qy=max(8,min(16,h*4-56));
    return kind==='A'?[-qx,-qy]:[qx,qy];
  }
  function target(canvas,w,h,kind='single') {
    const W=canvas.width=w*D,H=canvas.height=h*D;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#fff'; ctx.fillRect(0,0,W,H);
    const [ox,oy]=variantOffset(w,h,kind);
    ctx.fillStyle='#000'; ctx.translate(W/2+ox,H/2+oy);
    for (const x of [-64,64]) for (const y of [-40,40]) ctx.fillRect(x-10,y-10,20,20);
    ctx.fillStyle='#fff'; ctx.fillRect(-69,-45,10,10);
    ctx.fillStyle='#000';
    for (const x of [-48,48]) for (const y of [-40,40]) ctx.fillRect(x-3,y-4,6,8);
    bits(w,h).forEach((on,i)=>ctx.fillRect((i-5)*8-3,(on?-40:40)-4,6,8));
    // One dot faces two opposite guard dots. All six sample sites are blank
    // on legacy prints; one lost or inverted dot must not switch identity.
    if(kind!=='single') {
      const side=kind==='A'?-30:30;
      for (const y of [-16,0,16]) ctx.fillRect((y===0?side:-side)-3,y-4,6,8);
    }
    ctx.fillRect(-22,-2,44,4); ctx.fillRect(-2,-20,4,40);
    ctx.resetTransform();
    return canvas;
  }

  // Four-connected components, keeping memory proportional to image size.
  function components(a,w,h,cut,bright,minArea) {
    const mask=new Uint8Array(a.length), queue=new Int32Array(a.length), out=[];
    for(let i=0;i<a.length;i++) mask[i]=((a[i]>cut)===bright)?1:0;
    for(let i=0;i<a.length;i++) {
      if (!mask[i]) continue;
      let n=1,l=w,r=0,t=h,b=0;
      queue[0]=i; mask[i]=0;
      for (let k=0;k<n;k++) {
        const p=queue[k],x=p%w,y=(p/w)|0;
        if(x<l)l=x; if(x>r)r=x; if(y<t)t=y; if(y>b)b=y;
        if(x && mask[p-1]) { mask[p-1]=0; queue[n++]=p-1; }
        if(x<w-1 && mask[p+1]) { mask[p+1]=0; queue[n++]=p+1; }
        if(mask[p-w]) { mask[p-w]=0; queue[n++]=p-w; }
        if(mask[p+w]) { mask[p+w]=0; queue[n++]=p+w; }
      }
      if(n<minArea || l<2 || t<2 || r>=w-2 || b>=h-2) continue;
      const box={n,l,t,r,b,w:r-l+1,h:b-t+1,mid:[(l+r+1)/2,(t+b+1)/2]};
      if (bright) box.indices=queue.slice(0,n);
      out.push(box);
    }
    return out.sort((a,b)=>b.n-a.n);
  }

  function percentile(a,f) {
    const hist=new Uint32Array(256);
    for(let i=0;i<a.length;i++) hist[a[i]]++;
    let remaining=a.length*f;
    for(let i=0;i<256;i++) if((remaining-=hist[i])<=0) return i;
    return 255;
  }

  // Start with a convex hull, then fit the middle of each edge to exclude rounded corners.
  function hull(points) {
    const sorted=points.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
    function chain(set) {
      const a=[];
      for(const p of set) {
        while(a.length>=2 && cross(sub(a[a.length-1],a[a.length-2]),sub(p,a[a.length-1]))<=0) a.pop();
        a.push(p);
      }
      a.pop(); return a;
    }
    const h=chain(sorted).concat(chain(sorted.reverse()));
    while (h.length>4) {
      let best=Infinity,index=0;
      h.forEach((v,i)=>{
        const size=abs(cross(sub(h[(i+h.length-1)%h.length],v),sub(h[(i+1)%h.length],v)));
        if(size<best) { best=size; index=i; }
      });
      h.splice(index,1);
    }
    requireThat(h.length===4,unclear);
    return h;
  }
  function fit(samples,len) {
    let x=0,y=0,xx=0,xy=0;
    for(const [s,t] of samples) { x+=s; y+=t; xx+=s*s; xy+=s*t; }
    const n=samples.length;
    if(!n || xx/n-(x/n)**2<=len*len*.014) return null;
    const slope=(xy*n-x*y)/(xx*n-x*x);
    return {slope,offset:(y-x*slope)/n};
  }
  function line(a,b,pts,short) {
    const len=dist(a,b), u=unit(sub(b,a)), v=perpendicular(u);
    // The hull can land on either tangent of a rounded corner. On a 20 mm
    // sticker the tangent may be > 8% of the short side inside the true edge.
    // Search farther OUTSIDE the hull. Two refinements still require a tight fit.
    let samples=pts.map(p=>[dot(sub(p,a),u),dot(sub(p,a),v)])
      .filter(([x,y])=>x>len*.14 && x<len*.86 && y>-short*.21 && y<short*.08);
    let slope,offset;
    for(let pass=0;pass<3;pass++) {
      requireThat(samples.length>len*.38,unclear);
      const fitted=fit(samples,len);
      requireThat(fitted,unclear);
      ({slope,offset}=fitted);
      const limit=max(1.7,short*(pass===0?.016:.007));
      samples=samples.filter(([x,y])=>abs(y-offset-x*slope)<limit);
    }
    requireThat(abs(slope)<.19,tilt);
    return {p:plus(a,mul(v,offset)),u:unit(plus(u,mul(v,slope)))};
  }
  // 全局阈值只定粗边。沿法线找局部半亮度交点，保留像素中心之间的小数距离。
  function refineLine(g,w,h,edge,len) {
    const {p,u}=edge,v=perpendicular(u),samples=[];
    for(let i=0;i<72;i++) {
      const s=len*(.15+.7*i/71),[x,y]=plus(p,mul(u,s));
      const read=t=>{
        const a=x+v[0]*t-.5,b=y+v[1]*t-.5,l=Math.floor(a),r=Math.floor(b);
        if(l<0||l+1>=w||r<0||r+1>=h) return NaN;
        const k=r*w+l,dx=a-l,dy=b-r;
        return (g[k]*(1-dx)+g[k+1]*dx)*(1-dy)+(g[k+w]*(1-dx)+g[k+w+1]*dx)*dy;
      };
      const outer=(read(-4)+read(-3))/2,inner=(read(3)+read(4))/2;
      if(!(inner-outer>40)) continue;
      const mid=(inner+outer)/2;
      let last=read(-2);
      for(let t=-1;t<=2;t++) {
        const value=read(t);
        if(last<=mid&&value>mid&&value-last>(inner-outer)*.1) {
          samples.push([s,t-1+(mid-last)/(value-last)]); break;
        }
        last=value;
      }
    }
    // 弱边、局部反光或圆角不得带动整条边；覆盖不足时保留已通过检查的粗边。
    const median=samples.map(p=>p[1]).sort((a,b)=>a-b)[samples.length>>1];
    const good=samples.filter(p=>abs(p[1]-median)<.7);
    if(good.length<40) return edge;
    const fitted=fit(good,len);
    if(!fitted||max(abs(fitted.offset),abs(fitted.offset+len*fitted.slope))>2) return edge;
    return {p:plus(p,mul(v,fitted.offset)),u:unit(plus(u,mul(v,fitted.slope)))};
  }
  function intersect(a,b) {
    const det=cross(a.u,b.u);
    requireThat(abs(det)>.8,tilt);
    return plus(a.p,mul(a.u,cross(sub(b.p,a.p),b.u)/det));
  }
  function paper(g,w,h) {
    const black=percentile(g,.06), white=percentile(g,.945);
    requireThat(white-black>=58 && white>105,unclear);
    const parts=components(g,w,h,black+(white-black)*.57,true,g.length*.075);
    requireThat(parts.length>0,unclear);
    requireThat(parts.length<2 || parts[1].n<parts[0].n*.33,'画面中有多张亮色物体，请只拍一张标签。');
    const part=parts[0], left=new Int32Array(h).fill(w),right=new Int32Array(h).fill(-1);
    const top=new Int32Array(w).fill(h),bottom=new Int32Array(w).fill(-1);
    for(const i of part.indices) {
      const x=i%w,y=(i/w)|0;
      left[y]=min(left[y],x);right[y]=max(right[y],x);top[x]=min(top[x],y);bottom[x]=max(bottom[x],y);
    }
    const edge=[];
    for(let y=part.t;y<=part.b;y++) edge.push([left[y],y+.5],[right[y]+1,y+.5]);
    for(let x=part.l;x<=part.r;x++) edge.push([x+.5,top[x]],[x+.5,bottom[x]+1]);
    const q=hull(edge), d=q.map((p,i)=>dist(p,q[(i+1)%4])), small=min(...d);
    requireThat(small>=128,'标签在照片中太小，请靠近拍摄，确保四边完整。');
    const lines=q.map((a,i)=>line(a,q[(i+1)%4],edge,small));
    const corners=lines.map((l,i)=>intersect(lines[(i+3)%4],l));
    let area=0;
    corners.forEach((p,i)=>{
      const b=corners[(i+1)%4], other=dist(corners[(i+2)%4],corners[(i+3)%4]);
      requireThat(p[0]>2&&p[1]>2&&p[0]<w-2&&p[1]<h-2,unclear);
      requireThat(dist(p,b)/other<1.38 && cross(lines[i].u,lines[(i+1)%4].u)>.8,tilt);
      area+=cross(p,b)*.5;
      const normal=perpendicular(lines[i].u);
      let good=0;
      for(let j=2;j<=18;j++) {
        const center=plus(p,mul(sub(b,p),j/20));
        const read=k=>{const [x,y]=plus(center,mul(normal,k));return g[Math.floor(y)*w+Math.floor(x)];};
        const delta=min(8,max(3,small*.015));
        if(read(delta)-read(-delta)>32) good++;
      }
      requireThat(good>=13,unclear);
    });
    requireThat(part.n/area>.76 && part.n/area<1.035,unclear);
    const refined=lines.map((line,i)=>refineLine(g,w,h,line,d[i]));
    return refined.map((line,i)=>{
      const p=intersect(refined[(i+3)%4],line);
      requireThat(p[0]>2&&p[1]>2&&p[0]<w-2&&p[1]<h-2,unclear);
      return p;
    });
  }

  // A reflection on a colored desk may be as bright as the paper. Estimate the
  // desk's color direction at the frame border, and subtract just that tint,
  // relative to the brightest pixels. Use this score for edges, never for ink.
  function locatePaper(gray,data,W,H) {
    try { return {corners:paper(gray,W,H)}; }
    catch (error) {
      if(error.message!==unclear && error.message!==tilt) throw error;
      const outside=[0,0,0],white=[0,0,0],cut=percentile(gray,.945);
      const rim=round(min(W,H)*.08);
      let n=0,m=0;
      for(let y=0;y<H;y+=3) for(let x=0;x<W;x+=3) {
        const i=y*W+x;
        if(x<rim||x>=W-rim||y<rim||y>=H-rim) {
          for(let k=0;k<3;k++) outside[k]+=data[4*i+k];
          n++;
        }
        if(gray[i]>=cut) {
          for(let k=0;k<3;k++) white[k]+=data[4*i+k];
          m++;
        }
      }
      if(!m) throw error;
      const tint=outside.map((v,i)=>v/n-white[i]/m);
      const hi=tint.indexOf(max(...tint)),lo=tint.indexOf(min(...tint));
      if(tint[hi]-tint[lo]<16) throw error;
      const bias=(white[hi]-white[lo])/m+3;
      const score=new Uint8Array(gray.length);
      for(let i=0;i<gray.length;i++) {
        const excess=data[i*4+hi]-data[i*4+lo]-bias;
        score[i]=max(0,gray[i]-8*max(0,excess));
      }
      return {corners:paper(score,W,H),score};
    }
  }

  // Closed-form unit-square → paper homography, keeping the camera image intact.
  function projection([a,b,c,d]) {
    const u=sub(b,c),v=sub(d,c),s=plus(sub(a,b),sub(c,d)),det=cross(u,v);
    requireThat(abs(det)>1,tilt);
    const g=cross(s,v)/det,h=cross(u,s)/det;
    const ax=(1+g)*b[0]-a[0],bx=(1+h)*d[0]-a[0];
    const ay=(1+g)*b[1]-a[1],by=(1+h)*d[1]-a[1];
    const project=(x,y)=>{
      const w=1+g*x+h*y;
      return [(a[0]+ax*x+bx*y)/w,(a[1]+ay*x+by*y)/w];
    };
    // Sample the same light field in camera space for the comparison view.
    project.inverse=(x,y)=>{
      const A=ax-g*x,B=bx-h*x,C=ay-g*y,E=by-h*y,den=A*E-B*C;
      return [((x-a[0])*E-(y-a[1])*B)/den,((y-a[1])*A-(x-a[0])*C)/den];
    };
    return project;
  }
  // Model the unprinted paper as a smooth surface, not a single gray level.
  // Each tile is larger than a marker. A high percentile ignores dark ink;
  // bilinear interpolation avoids creating dark seams between tiles.
  function paperLight(rect) {
    const cells=8,side=N/cells,white=new Uint8Array(cells*cells),tile=new Uint8Array(side*side);
    for(let y=0,k=0;y<N;y+=side) for(let x=0;x<N;x+=side,k++) {
      for(let j=0;j<side;j++) {
        const start=(y+j)*N+x;
        tile.set(rect.subarray(start,start+side),j*side);
      }
      white[k]=percentile(tile,.85);
    }
    return (x,y)=>{
      const u=max(0,min(cells-1,x*cells-.5)),v=max(0,min(cells-1,y*cells-.5));
      const l=Math.floor(u),r=min(l+1,cells-1),t=Math.floor(v),b=min(t+1,cells-1);
      const top=white[t*cells+l]*(1-u+l)+white[t*cells+r]*(u-l);
      const bottom=white[b*cells+l]*(1-u+l)+white[b*cells+r]*(u-l);
      return round(top*(1-v+t)+bottom*(v-t));
    };
  }

  // Stretch the actual photo values, including the area OUTSIDE the detected
  // rectangle. Never paint an ideal target or a synthetic paper silhouette.
  function scanPreview(gray,W,score,P,light,low,high) {
    const out=new Uint8ClampedArray(gray.length);
    for(let i=0;i<gray.length;i++) {
      let value=255*(gray[i]-low)/(high-low);
      if(light) {
        const [u,v]=P.inverse(i%W+.5,Math.floor(i/W)+.5);
        value=255-5*(light(u,v)-gray[i]-5);
      }
      out[i]=score?min(value,score[i]*2):value;
    }
    return out;
  }

  function detect(frame,w,h,review=false,expectedKind='any') {
    checkStock(w,h);
    const {data,width:W,height:H}=frame;
    requireThat(W*H<=2400000 && min(W,H)>=160,'照片分辨率不合适，请重新拍摄。');
    const gray=new Uint8Array(W*H);
    for(let i=0,j=0;i<gray.length;i++,j+=4) gray[i]=(77*data[j]+150*data[j+1]+29*data[j+2])>>8;
    const {corners,score}=locatePaper(gray,data,W,H), P=projection(corners);
    const rect=new Uint8Array(N*N);
    for(let y=0;y<N;y++) for(let x=0;x<N;x++) {
      const [a,b]=P((x+.5)/N,(y+.5)/N);
      rect[y*N+x]=gray[Math.floor(b)*W+Math.floor(a)];
    }
    const low=percentile(rect,.005),high=percentile(rect,.7);
    requireThat(high-low>36,'校准标记对比度不足，请避开反光并重新对焦。');
    // Prefer the least processing that passes the entire target validation.
    let light=null,result=findMarks(rect,w,h,low+.43*(high-low),low+.54*(high-low));
    if(!result.solutions.length) {
      // The lightest printed block can be brighter than unprinted paper in
      // shadow. Test contrast against nearby paper with the same pattern checks.
      light=paperLight(rect);
      const ink=new Uint8Array(rect.length);
      for(let y=0,i=0;y<N;y++) for(let x=0;x<N;x++,i++) {
        ink[i]=255-max(0,light((x+.5)/N,(y+.5)/N)-rect[i]);
      }
      const retry=findMarks(ink,w,h,255-32,255-25);
      retry.mismatch=retry.mismatch||result.mismatch;
      result=retry;
    }
    requireThat(result.solutions.length===1,result.mismatch==='identity'?'A/B 身份点不完整，请拍清十字两侧的小点。':
      result.mismatch?'纸型编码不符或点列模糊。请选回打印校准页时的尺寸，并拍清上下两排小点。':missing);
    const {kind,precise,marks,center,residual}=result.solutions[0];
    // Resolve the observed ID before checking the request. A mismatch is not
    // a reason to retry with a new threshold and reinterpret the same photo.
    requireThat(expectedKind==='any'||kind===expectedKind,expectedKind==='single'?
      '这是双张样张，请切换到「双张精校」。':kind==='single'?'未见 A/B 身份点。旧照片请选「兼容旧单张」。':
      `已选过 ${kind}，请改选 ${expectedKind} 校准照片。`);
    checkMeasurement(w,h,precise);
    const toImage=p=>P(p[0]/N,p[1]/N);
    const filter=[score&&'抑制反光',light?'浅印增强':high-low<95&&'提高对比'].filter(Boolean).join(' + ')||'原图';
    const measurement={kind,w,h,...quantize(precise),precise,corners,marks:marks.map(toImage),cross:toImage(center),origin:P(.5,.5),residual,filter};
    if(review) measurement.scan=scanPreview(gray,W,score,P,light,low,high);
    return measurement;
  }

  function findMarks(rect,w,h,core,cut) {
    const result=readMarks(rect,w,h,core,cut);
    if(result.solutions.length) return result;
    // Bridge only short thermal dropouts along the matching paper feed axis.
    for(const turned of [false,true]) {
      const fixed=bridgeRows(rect,turned,core,Math.ceil(1.6*N/(h*D)));
      const retry=readMarks(fixed,w,h,core,cut,turned);
      result.mismatch=result.mismatch||retry.mismatch;
      result.solutions.push(...retry.solutions);
    }
    return result;
  }

  function bridgeRows(rect,turned,cut,limit) {
    const fixed=rect.slice(),step=turned?1:N;
    for(let line=0;line<N;line++) {
      let prev=-1;
      for(let i=0,p=turned?line*N:line;i<N;i++,p+=step) {
        if(rect[p]>cut) continue;
        if(prev>=0 && p-prev<=(limit+1)*step) {
          for(let q=prev+step;q<p;q+=step) fixed[q]=max(rect[prev],rect[p]);
        }
        prev=p;
      }
    }
    return fixed;
  }

  function readMarks(rect,w,h,core,cut,feed=null) {
    // Use the darker core for connectivity so JPEG blur cannot easily join a
    // square to a nearby data dot. Keep the original cut for testing the ink.
    const squares=components(rect,N,N,core,false,150).filter(b=>b.w>=15 && b.h>=15 &&
      b.w<134 && b.h<134 && b.n/(b.w*b.h)>.48);
    if(squares.length<4 || squares.length>30) return {solutions:[],mismatch:false};
    const sample=([x,y])=>{
      let dark=0;
      for(let i=-1;i<=1;i++) for(let j=-1;j<=1;j++) if(rect[(Math.floor(y)+i)*N+Math.floor(x)+j]<cut) dark++;
      return dark>=5;
    };
    const filled=squares.filter(b=>sample(b.mid));
    const solutions=[];
    let mismatch=false;
    // The hollow corner is top left in print coordinates. Try all four camera rotations.
    for(const a of squares) {
      if(sample(a.mid)) continue;
      for(const c of filled) {
        const [dx,dy]=sub(c.mid,a.mid);
        const turned=dx*dy<0;
        if(feed!==null && feed!==turned) continue;
        const ux=turned?[0,Math.sign(dy)]:[Math.sign(dx),0], uy=perpendicular(ux);
        const width=turned?abs(dy):abs(dx), height=turned?abs(dx):abs(dy);
        const bw=turned?a.h:a.w,bh=turned?a.w:a.h;
        if(abs(width/bw-6.4)>1.65 || abs(height/bh-4)>1.05) continue;
        const closest=p=>filled.find(b=>dist(p,b.mid)<min(16,min(width,height)*.065));
        const b=closest(plus(a.mid,mul(ux,width))),d=closest(plus(a.mid,mul(uy,height)));
        if(!b||!d)continue;
        const marks=[a,b,c,d];
        if (!marks.every(b=>abs(b.w/a.w-1)<.25 && abs(b.h/a.h-1)<.25)) continue;
        const center=mul(plus(plus(a.mid,b.mid),plus(c.mid,d.mid)),.25);
        const sx=dot(sub(plus(b.mid,c.mid),plus(a.mid,d.mid)),ux)/256;
        const sy=dot(sub(plus(d.mid,c.mid),plus(a.mid,b.mid)),uy)/160;
        const point=(x,y)=>plus(center,plus(mul(ux,sx*x),mul(uy,sy*y)));
        const dark=(x,y)=>sample(point(x,y));
        const residual=max(...marks.map((m,i)=>dist(m.mid,point(i===1||i===2?64:-64,i<2?-40:40))));
        if(residual>min(sx,sy)*3.2) continue;
        if(![[0,0],[0,13],[0,-13],[15,0],[-15,0],[-48,40],[48,40],[48,-40],[-48,-40]].every(p=>dark(...p))) continue;
        if([[-10,-10],[10,-10],[10,10],[-10,10],[0,28],[0,-28]].some(p=>dark(...p))) continue;
        const word=bits(w,h);
        if (!word.every((bit,i)=>dark(8*(i-5),-40)===!!bit && dark(8*(i-5),40)!==!!bit)) {
          mismatch=true; continue;
        }
        const idCode=x=>Number(dark(x,-16))*4+Number(dark(x,0))*2+Number(dark(x,16));
        const left=idCode(-30),right=idCode(30);
        const kind=left===2&&right===5?'A':left===5&&right===2?'B':left===0&&right===0?'single':null;
        if(!kind) { mismatch='identity'; continue; }
        const delta=sub([N/2,N/2],center), rawX=dot(delta,ux)/sx, rawY=dot(delta,uy)/sy;
        const [ox,oy]=variantOffset(w,h,kind);
        // raw = paper centre minus measured ink = -(deliberate offset + drift).
        const precise={x:rawX+ox,y:rawY+oy,pw:N/sx,ph:N/sy};
        solutions.push({kind,precise,marks:marks.map(b=>b.mid),center,residual:round(residual*100/min(sx,sy))/100});
      }
    }
    return {solutions,mismatch};
  }
  // Coordinates are in printer dots. The test always bypasses all offsets, so this is
  // an absolute correction, not an increment on the last saved profile.
  function geometry(w,h,profile) {
    const W=w*D,H=h*D;
    if(!profile) return {width:W,height:H,x:0,y:0};
    const {x,y,pw,ph}=profile;
    requireThat([x,y,pw,ph].every(Number.isInteger) && abs(x)<=96 && abs(y)<=64 &&
      pw>=150 && ph>=112 && pw<=520 && ph<=640,'测量尺寸异常，请核对纸型并重新校准。');
    // Intersect the white sticker with the printable head area *symmetrically* about
    // the measured centre. Narrow paper never reduces the vertical design area.
    const width=min(W-2*abs(x),pw-pw%2),height=min(H-2*abs(y),ph-ph%2);
    requireThat(width>=192 && height>=128,'可用区域过小，请确认纸卷装正、纸型正确后重新校准。');
    return {width,height,x:(W-width)/2+x,y:(H-height)/2+y};
  }
  function preview(raw,view,profile) {
    view.width=profile.pw; view.height=profile.ph;
    const c=view.getContext('2d'); c.fillStyle='#fff'; c.fillRect(0,0,view.width,view.height);
    // The even print area rounds a half-dot ink origin up. Round the paper
    // projection down so two half-dot ties cannot shift the preview a full dot.
    c.drawImage(raw,Math.floor((view.width-raw.width)/2)-profile.x,Math.floor((view.height-raw.height)/2)-profile.y);
  }
  function combine(a,b) {
    requireThat(a&&b&&((a.kind==='A'&&b.kind==='B')||(a.kind==='B'&&b.kind==='A')),'请分别选择 A 和 B 两张校准照。');
    checkStock(a.w,a.h);
    const [u,v]=[a,b].map(p=>{
      // 老调用只有整数读数；新照片的显示值不参与一致性检查或平均。
      const m='precise' in p?p.precise:p;
      requireThat(m&&['x','y','pw','ph'].every(k=>Number.isFinite(m[k])&&(m===p||p[k]===symmetricRound(m[k]))),
        '校准数据不完整，请重新选择照片。');
      return m;
    });
    requireThat(a.w===b.w&&a.h===b.h&&abs(u.pw-v.pw)<=8&&abs(u.ph-v.ph)<=8,
      '两张纸的尺寸不一致，请用同一纸卷和纸型重拍。');
    requireThat(abs(u.x-v.x)<=4&&abs(u.y-v.y)<=4,
      '两次补偿相差超过 0.5 mm，暂不应用。请核对纸边、挡板和走纸后重拍。');
    checkMeasurement(a.w,a.h,u); checkMeasurement(a.w,a.h,v);
    const p=quantize({x:(u.x+v.x)/2,y:(u.y+v.y)/2,pw:(u.pw+v.pw)/2,ph:(u.ph+v.ph)/2});
    geometry(a.w,a.h,p);
    return p;
  }

  function verificationBox(w,h,profile) {
    checkStock(w,h);
    requireThat(profile,'请先校准当前纸型。');
    const area=geometry(w,h,profile);
    const {pw,ph}=profile;
    // 以白纸外缘为基准留 2 mm；印头范围不足时两侧同时收进，至少留 4 点。
    const width=min(pw-pw%2-4*D,area.width-8),height=min(ph-ph%2-4*D,area.height-8);
    return {width,height,x:area.x+(area.width-width)/2,y:area.y+(area.height-height)/2,margin:(pw-width)/(2*D)};
  }
  function verification(canvas,w,h,profile) {
    const {width,height,x,y,margin}=verificationBox(w,h,profile);
    canvas.width=w*D; canvas.height=h*D;
    const c=canvas.getContext('2d');
    c.fillStyle='#fff'; c.fillRect(0,0,canvas.width,canvas.height);
    c.fillStyle='#000';
    for(const top of [y,y+height-2]) c.fillRect(x,top,width,2);
    for(const left of [x,x+width-2]) c.fillRect(left,y,2,height);
    const mid=y+height/2;
    for(const side of [1,-1]) {
      const edge=side===1?x:x+width;
      c.fillRect(edge+side*8,mid-1,side*24,2);
      for(let i=1;i<=8;i++) for(const dy of [-i,i]) c.fillRect(edge+side*(30-i),mid+dy-1,side*2,2);
    }
    return {margin};
  }
  function recheck(w,h,profile,left,right) {
    const {margin}=verificationBox(w,h,profile);
    requireThat([left,right].every(n=>Number.isFinite(n)&&n>=0),'请用毫米填写左右留白，不能是负数。');
    requireThat(abs(left+right-2*margin)<=.5,'左右留白总宽与验证框不符，请从纸边量到黑框外沿。');
    requireThat(abs(left-right)<=4,'偏差超过 2 mm，请检查挡板、走纸和纸型后重新校准。');
    const {x,y,pw,ph}=profile;
    // 十进制相减可能把半点算成 0.4999999999999991；按两个输入的量级补偿浮点误差。
    const delta=symmetricRound((right-left)*D/2,(left+right)*D/2);
    const next={x:x+delta,y,pw,ph};
    geometry(w,h,next);
    return next;
  }
  window.PawCalibration={target,detect,combine,geometry,preview,verification,recheck};
})();
