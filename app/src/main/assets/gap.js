/* Measure a single flat strip of light labels on visibly darker backing.
 * Coordinates refer to pixel edges. The strip may rotate in the frame; in
 * its own coordinates the order is TL, TR, BR, BL, along the feed direction.
 * No calibration, printer settings, image retention or external services. */
(() => {
  'use strict';
  const {abs,min,max,hypot,floor,round}=Math;
  const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]];
  const move=(a,b,t)=>[a[0]+b[0]*t,a[1]+b[1]*t];
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
  const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
  const dist=(a,b)=>hypot(a[0]-b[0],a[1]-b[1]);
  const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
  const check=(ok,message)=>{ if(!ok) throw new Error(message); };
  const image='照片尺寸或数据无效，请重新选择清晰照片。';
  const contrast='标签与底纸对比不足，请避开反光，换深色哑光背景重拍。';
  const edge='未看清完整纸边，请四周留白，避开裁边或反光。';
  const count='未找到 3 张完整标签和 2 条清晰间隙，请重新取景。无可见缝时请手动设置。';
  const shape='标签卷曲、错位或拍摄角度过大，请铺平同一条标签并正对拍摄。';
  const small='照片中的标签或间隙太小，请靠近拍清 3 张完整标签。';
  const seam='未看清两张贴纸之间露出的底纸。请重拍；只有切线、没有间隙时请手动填 0。';
  const inconsistent='间隙宽度不一致，请铺平连续的同款标签后重新拍摄。';
  const range='间隙超出 0–10 mm 范围，请核对单张标签的实测高度和取景。';

  function percentile(hist,n,f) {
    let target=n*f;
    for(let i=0;i<256;i++) if((target-=hist[i])<=0) return i;
    return 255;
  }

  // When the whole liner is brighter than the desk, a global cut may see a
  // single strip. Try a local paper-white estimate to separate the stickers.
  // Only for finding candidates: actual edges must pass on the original gray.
  function localMask(gray,w,h,mask,cut,white) {
    const side=32,cols=Math.ceil(w/side),rows=Math.ceil(h/side);
    const tiles=new Uint8Array(cols*rows),hist=new Uint32Array(256);
    for(let y=0,k=0;y<h;y+=side) for(let x=0;x<w;x+=side,k++) {
      const r=min(x+side,w),b=min(y+side,h);
      hist.fill(0);
      for(let j=y;j<b;j++) for(let i=x;i<r;i++) hist[gray[j*w+i]]++;
      tiles[k]=percentile(hist,(r-x)*(b-y),.86);
    }
    for(let y=0;y<rows;y++) for(let x=0;x<cols;x++) {
      let light=white-42;
      // Reach past half of even a 10 mm gap on a 3 × 20 mm strip at 1280 px.
      // Otherwise the middle of a broad light liner becomes a false sticker.
      for(let j=max(0,y-3);j<=min(rows-1,y+3);j++)
        for(let i=max(0,x-3);i<=min(cols-1,x+3);i++) light=max(light,tiles[j*cols+i]);
      const limit=max(cut,light-18),r=min((x+1)*side,w),b=min((y+1)*side,h);
      for(let j=y*side;j<b;j++) for(let i=x*side;i<r;i++) mask[j*w+i]=gray[j*w+i]>limit;
    }
  }

  // Four-connected components. Keep just the outermost points on each row
  // and column; printing inside a label must not become a new paper edge.
  function components(gray,w,h,mask,queue) {
    const parts=[],minArea=max(3200,gray.length*.006);
    const left=new Int32Array(h),right=new Int32Array(h),top=new Int32Array(w),bottom=new Int32Array(w);
    for(let seed=0;seed<mask.length;seed++) {
      if(!mask[seed]) continue;
      let n=1,l=w,r=0,t=h,b=0;
      queue[0]=seed;mask[seed]=0;
      for(let k=0;k<n;k++) {
        const p=queue[k],x=p%w,y=(p/w)|0;
        l=min(l,x);r=max(r,x);t=min(t,y);b=max(b,y);
        if(x&&mask[p-1]) {mask[p-1]=0;queue[n++]=p-1;}
        if(x<w-1&&mask[p+1]) {mask[p+1]=0;queue[n++]=p+1;}
        if(mask[p-w]) {mask[p-w]=0;queue[n++]=p-w;}
        if(mask[p+w]) {mask[p+w]=0;queue[n++]=p+w;}
      }
      if(n<minArea) continue;
      check(l>1&&t>1&&r<w-2&&b<h-2,edge);
      left.fill(w,t,b+1);right.fill(0,t,b+1);top.fill(h,l,r+1);bottom.fill(0,l,r+1);
      let clipped=0,normal=0;
      for(let k=0;k<n;k++) {
        const p=queue[k],x=p%w,y=(p/w)|0;
        left[y]=min(left[y],x);right[y]=max(right[y],x);
        top[x]=min(top[x],y);bottom[x]=max(bottom[x],y);
        if(gray[p]>=253) clipped++;
        if(gray[p]<235) normal++;
      }
      const pts=[];
      for(let y=t;y<=b;y++) pts.push([left[y],y+.5],[right[y]+1,y+.5]);
      for(let x=l;x<=r;x++) pts.push([x+.5,top[x]],[x+.5,bottom[x]+1]);
      parts.push({n,pts,center:[(l+r+1)/2,(t+b+1)/2],glare:clipped>n*.04&&normal>n*.5});
      check(parts.length<=24,edge);
    }
    const largest=max(...parts.map(p=>p.n));
    const labels=parts.filter(p=>p.n>=largest*.18);
    check(labels.length>=3,count);
    check(labels.every(p=>!p.glare),'纸面局部过曝，请避开反光后重新拍摄。');
    return labels;
  }

  function fit(points) {
    let x=0,y=0,xx=0,xy=0;
    for(const [a,b] of points) {x+=a;y+=b;xx+=a*a;xy+=a*b;}
    const n=points.length,det=n*xx-x*x;
    check(det>0,edge);
    const slope=(n*xy-x*y)/det,offset=(y-x*slope)/n;
    return {slope,offset};
  }
  function at(g,w,h,x,y) {
    x-=.5;y-=.5;
    const i=floor(x),j=floor(y),p=i+w*j;
    if(i<0||j<0||i+1>=w||j+1>=h) return NaN;
    x-=i;y-=j;
    return (g[p]*(1-x)+g[p+1]*x)*(1-y)+(g[p+w]*(1-x)+g[p+w+1]*x)*y;
  }

  function side(a,b,pts,short,gray,w,h) {
    // Avoid the rounded corners. Fit in an edge-aligned basis, with v pointing
    // inwards. A rough hull alone would bias both the height and the gap.
    const len=dist(a,b),u=[(b[0]-a[0])/len,(b[1]-a[1])/len],v=[-u[1],u[0]];
    const nearby=[];
    for(const p of pts) {
      const q=sub(p,a),x=dot(q,u),y=dot(q,v);
      if(x>len*.14&&x<len*.86&&abs(y)<short*.11) nearby.push([x,y]);
    }
    check(nearby.length>len*.37,shape);
    const line=fit(nearby),peaks=[],profile=new Float64Array(9);
    // Locate the positive gradient at subpixel resolution on the original
    // image. Different liner colours and JPEG blur shift a threshold contour.
    for(let k=0;k<80;k++) {
      const x=len*(.14+.72*(k+.5)/80),y=line.offset+line.slope*x;
      const p=move(move(a,u,x),v,y);
      for(let j=0;j<9;j++) profile[j]=at(gray,w,h,p[0]+v[0]*(j-4),p[1]+v[1]*(j-4));
      let best=1;
      for(let j=2;j<=6;j++) if(profile[j+1]-profile[j]>profile[best+1]-profile[best]) best=j;
      const strength=profile[best+1]-profile[best],before=profile[best]-profile[best-1],after=profile[best+2]-profile[best+1];
      const delta=max(profile[6],profile[7])-min(profile[1],profile[2],profile[3],profile[4]);
      if(!(delta>=22&&strength>=max(7,delta*.22))) continue;
      const fine=.5*(after-before)/max(.01,2*strength-before-after);
      if(abs(fine)<=.51) peaks.push([x,y+best-3.5+fine]);
    }
    check(peaks.length>=74,edge);
    const {slope,offset}=fit(peaks);
    const residual=mean(peaks.map(([x,y])=>(y-offset-slope*x)**2));
    check(residual<.45&&abs(slope)<.22,shape);
    return {p:move(a,v,offset),d:move(u,v,slope)};
  }

  function corners({pts,n},feed,gray,w,h) {
    const across=[feed[1],-feed[0]];
    const rough=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>{
      const d=move([x*across[0],x*across[1]],feed,y);
      return pts.reduce((a,b)=>dot(a,d)>dot(b,d)?a:b);
    });
    const short=min(...rough.map((p,i)=>dist(p,rough[(i+1)%4])));
    check(short>=60,small);
    const lines=rough.map((p,i)=>side(p,rough[(i+1)%4],pts,short,gray,w,h));
    const box=lines.map((b,i)=>{
      const a=lines[(i+3)%4],det=cross(a.d,b.d);
      check(det>.90,shape);
      const p=move(a.p,a.d,cross(sub(b.p,a.p),b.d)/det);
      check(p[0]>3&&p[1]>3&&p[0]<w-3&&p[1]<h-3,edge);
      return p;
    });
    const area=box.reduce((s,p,i)=>s+.5*cross(p,box[(i+1)%4]),0);
    check(n>area*.68&&n<area*1.05,edge);
    return box;
  }

  // Inverse homography of the entire strip, not independent normalisations
  // of individual labels. All observed gaps and heights share one paper plane.
  function unproject(a,b,c,d) {
    const u=sub(b,c),v=sub(d,c),s=sub(sub(a,b),sub(d,c)),det=cross(u,v);
    check(abs(det)>1,shape);
    const g=cross(s,v)/det,h=cross(u,s)/det;
    const width=dist(a,b)/dist(c,d),height=dist(b,c)/dist(a,d);
    check(max(width,1/width,height,1/height)<1.36,shape);
    const x=sub(move(b,b,g),a),y=sub(move(d,d,h),a);
    return p=>{
      const A=move(x,p,-g),B=move(y,p,-h),P=sub(p,a),den=cross(A,B);
      check(abs(den)>1,shape);
      return [cross(P,B)/den,cross(A,P)/den];
    };
  }

  function locate(parts,gray,w,h) {
    // The centres establish the feed even for square or tall labels. Use the
    // positive dominant screen axis to break the strip's 180-degree symmetry.
    const center=[mean(parts.map(p=>p.center[0])),mean(parts.map(p=>p.center[1]))];
    let xx=0,xy=0,yy=0;
    for(const p of parts) {
      const [x,y]=sub(p.center,center);
      xx+=x*x;xy+=x*y;yy+=y*y;
    }
    const theta=.5*Math.atan2(2*xy,xx-yy);
    let feed=[Math.cos(theta),Math.sin(theta)];
    if(abs(feed[1])>abs(feed[0])&&feed[1]<0) feed=[-feed[0],-feed[1]];
    parts.sort((a,b)=>dot(sub(a.center,b.center),feed));
    return parts.map(part=>corners(part,feed,gray,w,h));
  }

  // A printed line or a shadow along a cut can split a continuous sticker
  // into apparently regular rectangles. Look for exposed liner, not just two
  // edge peaks: its tone should continue to the margins on both sides.
  function checkLiner(upper,lower,gray,w,h) {
    const a=upper[3],b=upper[2],c=lower[0],d=lower[1];
    check(min(dist(a,c),dist(b,d))>2.1,seam);
    const left=move(a,sub(c,a),.5),right=move(b,sub(d,b),.5);
    const span=dist(left,right),across=sub(right,left);
    const sample=t=>at(gray,w,h,...move(left,across,t));
    const l=sample(-2.5/span),r=sample(1+2.5/span);
    let matched=0;
    for(let i=1;i<=9;i++) {
      const t=i/10;
      if(abs(sample(t)-(l+(r-l)*t))<=32) matched++;
    }
    check(matched>=8,seam);
  }

  function measure(frame,heightMm) {
    check(Number.isFinite(heightMm)&&heightMm>=20&&heightMm<=60,'请填写实测的单张标签走纸高度，范围为 20–60 mm。');
    const {width:w,height:h,data}=frame||{};
    check(Number.isInteger(w)&&Number.isInteger(h)&&min(w,h)>=96&&max(w,h)<=1280&&data&&data.length===w*h*4,image);
    const n=w*h,gray=new Uint8Array(n),hist=new Uint32Array(256);
    for(let i=0,j=0;i<n;i++,j+=4) {
      if(data[j+3]!==255) throw new Error('照片包含透明区域，请选择未抠图的原始照片。');
      gray[i]=(77*data[j]+150*data[j+1]+29*data[j+2])>>8;
      hist[gray[i]]++;
    }
    const dark=percentile(hist,n,.04),white=percentile(hist,n,.97),cut=dark+.54*(white-dark);
    check(white>=100&&white-dark>=24,contrast);
    const mask=new Uint8Array(n),queue=new Int32Array(n);
    for(let i=0;i<n;i++) mask[i]=gray[i]>cut;
    let boxes;
    try { boxes=locate(components(gray,w,h,mask,queue),gray,w,h); }
    catch(error) {
      if(error.message!==count&&error.message!==edge&&error.message!==shape) throw error;
      localMask(gray,w,h,mask,cut,white);
      boxes=locate(components(gray,w,h,mask,queue),gray,w,h);
    }
    const first=boxes[0],last=boxes[boxes.length-1];
    const rectify=unproject(first[0],first[1],last[2],last[3]);
    const rows=boxes.map(box=>{
      const [a,b,c,d]=box.map(rectify);
      const height=(d[1]+c[1]-a[1]-b[1])/2;
      check(max(abs(a[0]),abs(d[0]),abs(1-b[0]),abs(1-c[0]))<.025&&
        max(abs(a[1]-b[1]),abs(c[1]-d[1]))<height*.02,shape);
      check(min(dist(box[0],box[3]),dist(box[1],box[2]))>=max(75,heightMm*3),small);
      return {top:[a[1],b[1]],bottom:[d[1],c[1]],height};
    });
    const heights=rows.map(p=>p.height);
    check(max(...heights)/min(...heights)<1.045,shape);
    const samples=[];
    for(let i=1;i<rows.length;i++) {
      const a=rows[i-1],b=rows[i],scale=heightMm*2/(a.height+b.height);
      const [left,right]=sub(b.top,a.bottom).map(gap=>gap*scale);
      check(min(left,right)>0,seam);
      checkLiner(boxes[i-1],boxes[i],gray,w,h);
      check(abs(left-right)<=.30,inconsistent);
      samples.push((left+right)/2);
    }
    // Each sample is a distinct physical gap. Never discard an inconvenient
    // sample, extrapolate an invisible seam as zero, or clip the answer to 10.
    check(max(...samples)-min(...samples)<=.30,inconsistent);
    check(samples.every(mm=>round(mm*100)>0&&mm<=10+1e-8),range);
    return {gap100:round(mean(samples)*100),samples,boxes};
  }
  window.PawGap={measure};
})();
