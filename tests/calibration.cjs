const assert=require('node:assert/strict');
const {start,saveBoard}=require('./legacy-helpers.cjs');

// Render the actual print target on an independently sized, round-cornered sticker.
// Project the camera plane back to the sticker, not through the detector's homography.
async function photograph({w=48,h=30,pw=w*8,ph=h*8,x=0,y=0,angle=0,tilt=0,kind='single',
                          side=880,fade=0,damage='',jpeg=false,glare='',uneven=false,shadow=0,rim=0}) {
  const target=PawCalibration.target(document.createElement('canvas'),w,h,kind);
  const source=target.getContext('2d'), cx=w*4,cy=h*4;
  // Keep the camera origin fixed even when the printed pattern is off-centre.
  const sign=kind==='A'?-1:kind==='B'?1:0;
  const mx=cx+sign*Math.min(24,cx-96),my=cy+sign*Math.min(16,cy-56);
  if(['bothIds','noId','flipId'].includes(damage)) for(const side of [-1,1]) {
    source.fillStyle=damage==='bothIds'||(damage==='flipId'&&side===-sign)?'black':'white';
    source.fillRect(mx+side*30-3,my-4,6,8);
  }
  source.fillStyle='white';
  if(damage==='cross') source.fillRect(mx-26,my-23,52,46);
  if(damage==='corner') source.fillRect(mx-75,my-51,22,22);
  if(damage==='dots') source.fillRect(mx-43,my-45,87,10);
  if(damage==='bands') for(let i=-49;i<50;i+=17) source.fillRect(0,my+i,target.width,1);
  if(damage==='blank') source.fillRect(0,0,target.width,target.height);
  if(damage==='asset') PawLabel.render(target,{name:'样张',number:'P1-001'},{w,h,template:'cat',light:true});
  const pixels=source.getImageData(0,0,target.width,target.height).data;
  const frame=document.createElement('canvas'); frame.width=side; frame.height=side;
  const ctx=frame.getContext('2d',{willReadFrequently:true}), img=ctx.createImageData(side,side);
  const a=angle*Math.PI/180, c=Math.cos(a), s=Math.sin(a), span=Math.max(pw,ph);
  const scale=.80*side/Math.max(Math.abs(c)*pw+Math.abs(s)*ph,Math.abs(s)*pw+Math.abs(c)*ph);
  let seed=123;
  for(let j=0,k=0;j<side;j++) for(let i=0;i<side;i++,k+=4) {
    const u=(i+.5-side*(damage==='crop'?.28:.5))/scale, v=(j+.5-side*.5)/scale;
    const z=1-tilt*(u-.7*v)/span, rx=(c*u+s*v)/z,ry=(c*v-s*u)/z;
    const dx=Math.max(0,Math.abs(rx)-pw/2+14),dy=Math.max(0,Math.abs(ry)-ph/2+14);
    let value=damage==='white'?231:39;
    const paper=dx*dx+dy*dy<=196;
    if(paper) {
      const tx=Math.floor(cx+rx-x), ty=Math.floor(cy+ry-y);
      const ink=tx>=0&&ty>=0&&tx<target.width&&ty<target.height&&!pixels[(ty*target.width+tx)*4];
      const faint=uneven && (ty<cy-25 || tx>cx+30);
      // A one-sided shadow changes the global threshold's edge position, not the paper centre.
      const dim=shadow*Math.max(0,ry/ph-rx/pw)+Math.abs(rim)*Math.max(0,1-(pw/2+Math.sign(rim)*rx)/24);
      value=ink&&!faint?24+fade:(faint&&ink?173:229)-dim;
    }
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    value+=((seed>>>28)-8)+(i/side-.5)*26;
    img.data[k]=img.data[k+1]=img.data[k+2]=value; img.data[k+3]=255;
    if(glare&&!paper) {
      // A patch on the table joins the top of the paper to the image border
      // in grayscale. The background hue varies independently of the target.
      const reflected=j<side*.5 && Math.abs(i-side*.46)<side*.12;
      const base=value+(reflected?119:0);
      img.data[k]=base-20;
      img.data[k+1]=base+(glare==='green'?55:16);
      img.data[k+2]=base+(glare==='blue'?58:8);
    }
  }
  ctx.putImageData(img,0,0);
  const out=document.createElement('canvas'); out.width=out.height=side;
  const view=out.getContext('2d'); view.filter='blur(0.8px)'; view.drawImage(frame,0,0);
  const url=out.toDataURL('image/jpeg',.83);
  if(jpeg) return url.split(',')[1];
  const photo=new Image(); photo.src=url; await photo.decode(); ctx.drawImage(photo,0,0);
  return ctx.getImageData(0,0,side,side);
}

async function checkPhotos(page) {
  await page.evaluate(`window.testPhoto=${photograph.toString()}`);
  const cases=[
    {filter:'原图'}, {x:-44,y:-3,pw:320,ph:240,angle:-8,tilt:.11,fade:66},
    {glare:'green',filter:'抑制反光'}, {glare:'blue',angle:7,tilt:-.05,filter:'抑制反光'},
    {shadow:54,uneven:true,x:12,y:5,filter:'浅印增强'}, {fade:142,filter:'提高对比'},
    {glare:'green',shadow:52,uneven:true,x:-32,y:-3,angle:-6,tilt:.06,filter:'抑制反光 + 浅印增强'},
    {glare:'blue',shadow:40,uneven:true,x:15,y:3,angle:90,filter:'抑制反光 + 浅印增强'},
    {w:40,h:30,x:-14,y:6,angle:90}, {w:40,h:25,x:15,y:8,angle:180},
    {w:30,h:20,x:-9,y:-8,angle:270}, {w:48,h:40,x:-20,y:19,angle:34,tilt:-.13},
    {w:40,h:40,x:11,y:-12,angle:133,tilt:.12,side:640},
    {w:30,h:60,x:-20,y:14,angle:86,tilt:.08}, {w:48,h:20,x:42,y:4,angle:-22},
    {w:47,h:37,x:-1,y:1,side:500,fade:95}, {w:48,h:60,x:10,y:-14,angle:227,tilt:.10,side:1280},
    {w:48,h:60,x:-10,y:-10,angle:-77.4,side:500,tilt:-.128,fade:56},
    {w:45,h:20,x:-3,y:3,angle:-45.5,side:768,tilt:-.096,fade:84},
    {w:40,h:30,x:-44,y:4,angle:-15,side:1000,tilt:.08,fade:60,damage:'bands'},
    {w:48,h:30,x:-44,y:4,angle:90,side:1000,tilt:.08,fade:60,damage:'bands'}
  ];
  const bad=['cross','corner','dots','blank','asset','crop','white'].map(damage=>({damage}));
  const difficult={glare:'green',uneven:true,shadow:52};
  for(const damage of ['cross','corner','dots','blank','asset','crop']) bad.push({...difficult,damage});
  bad.push({...difficult,readW:40},{...difficult,readH:31},{fade:188});
  bad.push({w:47,readW:48},{h:31,readH:30},{side:140},{pw:235},{x:100},{damage:'bands',w:40,readW:48});
  for(const kind of ['A','B']) {
    for(const angle of [0,90,180,270]) {
      cases.push({kind,angle},{kind,angle,x:-44,y:3,pw:320,tilt:.08,expected:kind});
    }
    cases.push({kind,w:30,h:20,angle:11,tilt:-.12},{kind,w:40,x:-44,y:3,angle:90,damage:'bands',expected:kind},
      {kind,...difficult,angle:8,tilt:-.09,x:-16,y:3});
    for(const damage of ['bothIds','noId','flipId']) bad.push({kind,damage},{kind,damage,expected:'single'});
    bad.push({kind,expected:'single'},{kind,expected:kind==='A'?'B':'A',damage:'bands'},
      {kind,damage:'dots'},{kind,readW:40},{expected:kind});
  }
  let worst=0;
  for(const [idx,item] of cases.concat(bad).entries()) {
    const {w=48,h=30,pw=w*8,ph=h*8,x=0,y=0}=item;
    const result=await page.evaluate(async opt=>{
      const image=await window.testPhoto(opt);
      try { return PawCalibration.detect(image,opt.readW||opt.w||48,opt.readH||opt.h||30,false,opt.expected); }
      catch(e) { return {error:e.message}; }
    },item);
    const info=JSON.stringify({item,result});
    if(idx>=cases.length) { assert.ok(result.error,info); continue; }
    assert.ok(!result.error,info);
    assert.deepEqual([result.kind,result.w,result.h],[item.kind||'single',w,h],info);
    if(item.filter) assert.equal(result.filter,item.filter,info);
    assert.equal(result.scan,undefined,'non-preview calls must not retain pixels');
    const err=Math.max(Math.abs(x+result.x),Math.abs(y+result.y));
    assert.ok(err<=2 && Math.abs(pw-result.pw)<=5 && Math.abs(ph-result.ph)<=5,info);
    worst=Math.max(err,worst);
  }
  console.log(`Simulated JPEG labels: ${cases.length} measured (max axis error ${worst} dot), ${bad.length} invalid rejected`);
  const combined=await page.evaluate(()=>{
    const a={kind:'A',w:48,h:30,pw:320,ph:240,x:42,y:-5};
    const b={...a,kind:'B',pw:328,ph:232,x:46,y:-1};
    const merge=(a,b)=>{try { return PawCalibration.combine(a,b); } catch { return null; }};
    return [merge(a,b),merge(b,a),merge(a,a),merge(b,b),merge(a,{...b,kind:'single'}),
      ...[{x:47},{y:0},{pw:329},{ph:231},{w:40},{h:31}].map(change=>merge(a,{...b,...change})),
      merge({...a,x:97},{...b,x:98})];
  });
  const mean={x:44,y:-3,pw:324,ph:236};
  assert.deepEqual(combined,[mean,mean,...Array(10).fill(null)]);
  await checkPrecision(page);
  await checkVerification(page);
}

async function checkPrecision(page) {
  const measured=await page.evaluate(async()=>{
    const results=[];
    for(const [i,angle] of [-8,33,77,134,173,216,263,311].entries()) {
      const sign=i%2?1:-1, side=i%3?640:800;
      const x=sign*7.25,y=-sign*3.25,kind=sign===1?'A':'B';
      const opt={kind,x,y,side,rim:sign*60,angle,tilt:sign*.07};
      const r=PawCalibration.detect(await testPhoto(opt),48,30,false,kind);
      // The camera projection in photograph() fixes the true paper centre at side/2.
      const centerError=Math.hypot(r.origin[0]-side/2,r.origin[1]-side/2);
      results.push({angle,centerError,error:Math.max(Math.abs(r.x+x),Math.abs(r.y+y)),precise:r.precise});
    }
    return results;
  });
  const avg=measured.reduce((sum,r)=>sum+r.centerError,0)/measured.length;
  const worst=Math.max(...measured.map(r=>r.centerError));
  console.log(`Rotated, edge-shadowed JPEGs: ${measured.length} measured, centre error mean ${avg.toFixed(3)}, max ${worst.toFixed(3)} camera px`);
  assert.ok(avg<.2&&worst<.4,JSON.stringify(measured));
  for(const r of measured) {
    assert.ok(r.error<1,JSON.stringify(r));
    assert.ok(Number.isFinite(r.precise.x)&&Number.isFinite(r.precise.y));
    assert.ok(!Number.isInteger(r.precise.x)||!Number.isInteger(r.precise.y));
  }
  const rows=await page.evaluate(()=>{
    const pair=(a,b)=>[PawCalibration.combine(a,b),PawCalibration.combine(b,a)];
    const a={kind:'A',w:48,h:30,x:4,y:-4,pw:320,ph:240};
    const b={...a,kind:'B',x:5,y:-5};
    const read=(p,x,y,pw,ph)=>({...p,precise:{x,y,pw,ph}});
    const first=read(a,4.05,-4.05,320.05,240.05),second=read({...b,pw:321,ph:241},4.55,-4.55,320.55,240.55);
    const bad=[{x:8,precise:{...first.precise,x:8.1}},{y:-8,precise:{...first.precise,y:-8.1}},
      {pw:328,precise:{...first.precise,pw:328.1}},{ph:248,precise:{...first.precise,ph:248.1}},
      {precise:{...first.precise,x:NaN}},{precise:{...first.precise,y:Infinity}},{precise:null},
      {x:'4'},{x:NaN},{y:undefined},{w:48.5}];
    const rejected=bad.map(change=>{
      try { PawCalibration.combine(first,{...a,kind:'B',...change}); return false; }
      catch { return true; }
    });
    return {ties:pair(a,b),zero:pair({...a,x:0,y:0},{...b,x:-1,y:1}),
      exact:pair(first,second),mixed:pair(a,second),rejected};
  });
  for(const [name,x,y] of [['ties',5,-5],['zero',-1,1],['exact',4,-4],['mixed',4,-4]]) {
    const value={x,y,pw:320,ph:240};
    assert.deepEqual(rows[name],[value,value],name);
  }
  assert.ok(rows.rejected.every(Boolean),JSON.stringify(rows.rejected));
}

async function checkVerification(page) {
  const result=await page.evaluate(()=>{
    const cal=PawCalibration,canvas=document.createElement('canvas');
    const profile=Object.freeze({x:6,y:-3,pw:384,ph:240});
    const samples=[[48,30,profile],[48,30,{x:44,y:0,pw:320,ph:240}],
      [48,30,{x:-44,y:19,pw:384,ph:240}],[30,20,{x:24,y:-16,pw:240,ph:160}],
      [40,40,{x:-5,y:11,pw:319,ph:321}]];
    const frames=samples.map(([w,h,p])=>{
      const {margin}=cal.verification(canvas,w,h,p), W=canvas.width,H=canvas.height;
      const pixels=canvas.getContext('2d').getImageData(0,0,W,H).data;
      let l=W,r=W,t=H,b=H,ink=0,inside=0;
      const cx=W/2+p.x,cy=H/2+p.y;
      for(let y=0,i=0;y<H;y++) for(let x=0;x<W;x++,i+=4) {
        if(![0,255].includes(pixels[i])||pixels[i+1]!==pixels[i]||pixels[i+2]!==pixels[i]||pixels[i+3]!==255) throw Error('not mono');
        if(pixels[i]) continue;
        const xx=2*cx-1-x, yy=2*cy-1-y;
        if(pixels[(y*W+xx)*4]!==0 || pixels[(yy*W+x)*4]!==0) throw Error('not symmetric');
        l=Math.min(l,x);r=Math.min(r,W-1-x);t=Math.min(t,y);b=Math.min(b,H-1-y);ink++;
        if(Math.abs(y-cy)<10&&Math.abs(x-cx)<p.pw/2-margin*8-4) inside++;
      }
      if(W!==w*8 || H!==h*8 || ink<500 || inside<80 || Math.min(l,r,t,b)<4 || l-r!==2*p.x || t-b!==2*p.y ||
          p.pw-(W-l-r)!==margin*16) throw Error(JSON.stringify({w,h,p,l,r,t,b,inside,margin}));
      const png=canvas.toDataURL();
      cal.verification(canvas,w,h,{...p,offsetX:4,offsetY:3,contentScale:.65,shiftDots:12});
      if(png!==canvas.toDataURL()) throw Error('verification must ignore unrelated offsets and scaling');
      const checked=cal.recheck(w,h,p,margin,margin);
      return {margin,p,checked};
    });
    const shifted=[[3,1],[1,3],[2,2],[2.125,2],[2,2.125],[2.12,2],[2,2.12],
      [2.05,1.925],[1.925,2.05],[0,4],[4,0],[2.25,2.25]].map(([l,r])=>cal.recheck(48,30,profile,l,r));
    const invalid=[[NaN,2],[Infinity,2],[null,2],['3',1],[-1,5],[2,9],[.5,.5],[5,5],[0,4.25]];
    const reject=fn=>{try {fn();return false;}catch(e){return e instanceof Error && /[\u4e00-\u9fff]/.test(e.message);}};
    const rejected=invalid.map(([l,r])=>reject(()=>cal.recheck(48,30,profile,l,r)));
    for(const p of [null,{...profile,x:97},{...profile,y:1.1},{...profile,pw:120}]) {
      rejected.push(reject(()=>cal.verification(canvas,48,30,p)),reject(()=>cal.recheck(48,30,p,2,2)));
    }
    rejected.push(reject(()=>cal.recheck(48,30,{...profile,x:96},11.5,13.5)),
      reject(()=>cal.recheck(30,20,samples[3][2],2.5,4.5)),reject(()=>cal.verification(canvas,49,30,profile)));
    return {frames,shifted,rejected};
  });
  assert.deepEqual(result.frames.map(r=>r.margin),[2,2,6,3.5,2.0625]);
  for(const r of result.frames) assert.deepEqual(r.checked,r.p);
  assert.deepEqual(result.shifted,[-8,8,0,-1,1,0,0,-1,1,16,-16,0].map(dx=>({x:6+dx,y:-3,pw:384,ph:240})));
  assert.ok(result.rejected.every(Boolean),JSON.stringify(result.rejected));
  console.log('Symmetric A/B rounding, fractional consistency, 5 binary verification frames and measured left/right corrections: OK');
}

async function checkLayout(page,decode) {
  const geometry=await page.evaluate(()=>{
    const box=(x,y,pw=320,ph=240)=>PawCalibration.geometry(48,30,{x,y,pw,ph});
    return [box(44,0),box(0,0),box(-44,0),box(44,-12),box(0,12)];
  });
  assert.deepEqual(geometry,[{width:296,height:240,x:88,y:0},{width:320,height:240,x:32,y:0},
    {width:296,height:240,x:0,y:0},{width:296,height:216,x:88,y:0},{width:320,height:216,x:32,y:24}]);
  let decoded=0;
  for(const template of ['cat','grid','bar','minimal']) for(const contentScale of [.65,.85,.95,1,1.05]) {
    const {raw,margins,error}=await page.evaluate(({template,contentScale})=>{
      const c=document.createElement('canvas'),view=document.createElement('canvas');
      const calibration={x:44,y:0,pw:320,ph:240};
      const result=PawLabel.render(c,window.fixture,{w:48,h:30,template,contentScale,light:true,calibration});
      PawCalibration.preview(c,view,calibration);
      const W=view.width,H=view.height,p=view.getContext('2d').getImageData(0,0,W,H).data;
      let raw='',l=W,r=W,t=H,b=H;
      for(let y=0;y<H;y++) for(let x=0;x<W;x++) {
        const i=(y*W+x)*4;
        if(![0,255].includes(p[i])||p[i+1]!==p[i]||p[i+2]!==p[i]||p[i+3]!==255) throw Error('not mono');
        raw+=p[i]?'0':'1';
        if(p[i]) continue;
        l=Math.min(l,x); r=Math.min(r,W-x-1); t=Math.min(t,y); b=Math.min(b,H-y-1);
      }
      return {error:result.error,raw,margins:[l,r,t,b]};
    },{template,contentScale});
    const key=JSON.stringify({template,contentScale,margins,error});
    assert.equal(error,'',key);
    assert.equal(decode(raw,320,240,template),'ZC-2026-001',key); decoded++;
    if(template!=='minimal' && contentScale===1) {
      const [l,r,t,b]=margins;
      assert.ok(Math.abs(l-r)<=1 && Math.abs(t-b)<=1 && Math.min(l,r,t,b)>=5 && t<=12,key);
    }
  }
  console.log(`${decoded} corrected labels decoded, balanced margins and independent axes: OK`);
}

async function checkPrintPair({page,tap,notify,calls,screen}) {
  const prints=()=>calls('calibrationPrint');
  const state=(status,job=0,session=7)=>notify({type:'state',status,job,session,epoch:3,name:'P1-DEMO'});
  const result=(job,ok=true,session=7)=>notify({type:'result',job,session,ok,message:ok?'打印完成':'缺纸'});
  const start=async()=>{await tap('#calPrint'); await tap('#yes'); return (await prints()).at(-1).job;};
  await tap('#calPrint'); assert.equal((await calls('scan')).length,1);
  await state('connecting'); await state('ready');
  assert.ok(await page.isVisible('#calSetup'));
  assert.equal(await page.getAttribute('#calDual','aria-pressed'),'true');
  await screen('calibration');
  await tap('#calPrint'); await tap('#cancel'); assert.equal((await prints()).length,0);
  const a=await start();
  const target=kind=>page.evaluate(k=>PawCalibration.target(document.createElement('canvas'),48,30,k).toDataURL().split(',')[1],kind);
  const common={action:'calibrationPrint',w:48,h:30,copies:1,density:6,speed:1,shiftDots:0,gap100:250,light:true,session:7,epoch:3};
  assert.deepEqual(await prints(),[{...common,job:a,kind:'A',png:await target('A')}]);
  assert.ok(await page.isDisabled('#calChoose') && await page.isDisabled('#calPrint') && await page.isDisabled('#calSingle'));
  await state('printing',a);
  await notify({type:'progress',copy:1}); assert.doesNotMatch(await page.innerText('#print'),/1 \/ 3/);
  await result(a+1); await result(a,true,6); await state('ready',a);
  assert.equal((await prints()).length,1,'early ready or stale successes');
  await result(a); await result(a); await state('ready'); await state('ready',a+5); await state('ready',a,6);
  assert.equal((await prints()).length,1,'only exact matching ready may start B');
  assert.ok(await page.isDisabled('#calChoose'));
  await state('ready',a);
  const pair=await prints(),b=pair[1].job;
  assert.equal(pair.length,2); assert.notEqual(a,b); assert.notEqual(pair[0].png,pair[1].png);
  assert.deepEqual(pair[1],{...common,job:b,kind:'B',png:await target('B')});
  await state('printing',b); await result(a); await state('ready',a);
  assert.ok(await page.isDisabled('#calChoose'));
  await result(b); await state('ready',b); await result(b); await state('ready',b);
  assert.match(await page.textContent('#calStatus'),/A、B 已打印/);
  assert.equal((await prints()).length,2);

  const failed=await start(); await state('printing',failed); await result(failed,false); await state('ready',failed);
  assert.match(await page.textContent('#calStatus'),/缺纸/);
  await result(failed); await state('ready',failed);
  const closed=await start(); await state('printing',closed); await tap('#close');
  await result(closed); await state('ready',closed); await tap('#calOpen');
  const late=await start(); await result(late);
  await page.evaluate(()=>{window.realNow=Date.now; Date.now=()=>realNow()+60000;});
  await state('ready',late); await page.evaluate(()=>Date.now=window.realNow);
  const interrupted=await start(); await state('printing',interrupted); await result(interrupted);
  await state('offline',0,8); await state('ready',interrupted); await state('ready',0,9);
  await tap('#calPrint'); await state('ready',0,10); await tap('#yes');
  assert.equal((await prints()).length,6,'no follow-up on failure, close, timeout, disconnect or changed confirmation');
  await page.evaluate(()=>{
    const later=window.setTimeout;
    window.setTimeout=(fn,ms,...args)=>{
      if(ms!==55000) return later(fn,ms,...args);
      window.expire=fn; window.setTimeout=later; return 0;
    };
  });
  const expired=await start(); await state('printing',expired,10);
  await page.evaluate(()=>window.expire());
  assert.match(await page.textContent('#calStatus'),/回执超时/);
  await result(expired,true,10); await state('ready',expired,10);
  assert.equal((await prints()).length,7);
  const hidden=await start(); await state('printing',hidden,10);
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange')); delete document.hidden;
  });
  await result(hidden,true,10); await state('ready',hidden,10);
  assert.equal((await prints()).length,8,'switching away from the app must revoke B');
  await state('printing',hidden,10);
  assert.ok(await page.isEnabled('#calChoose'),'late tagged states must not lock idle controls');
  assert.equal((await calls('print')).length,0);
  assert.equal(await page.textContent('#count'),'3 张');
  console.log('A/B printer bridge: two independent single-copy pages; matching session, success and ready; stale/failed/closed/expired jobs stopped: OK');
}

async function checkWorkflow({page,tap,notify,calls,screen,snap}) {
  await page.evaluate(()=>localStorage.removeItem('db'));
  await page.reload();
  await page.evaluate(()=>{
    const {cfg}=JSON.parse(PawAndroid.read()),db={cfg}; // Pre-workspace fixture.
    // Keep the size bound sensitive to accidental storage of camera frames.
    const design=PawDesign.blank(48,30);
    design.items.push(PawDesign.element(design,'text',{value:'P1',bind:'',x:144,y:100,w:96,h:40}));
    Object.assign(db.cfg,{design,shiftDots:24,offsetX:1.25,offsetY:0,contentScale:.95,gap100:250});
    db.saved=[{id:'before-cal',name:'校准前',cfg:db.cfg}]; PawAndroid.save(JSON.stringify(db));
  });
  await page.reload(); await start(page);
  const db=()=>page.evaluate(()=>JSON.parse(PawAndroid.read()));
  const changeSize=async w=>{
    const before=await db();
    await tap('#paperSettings');await page.fill('#w',String(w));await tap('#applySize');
    assert.deepEqual(await db(),before);
    await saveBoard(page);await tap('[data-tab=settings]');await tap('#toPaper');assert.equal((await db()).cfg.w,w);
  };
  const photo=async (options={})=>page.evaluate(photograph,{...options,jpeg:true});
  const pick=async (button='#calChoose')=>{await tap(button);return (await calls('pickCalibration')).at(-1).request;};
  const send=async (request,jpeg)=>notify({type:'calibrationPhoto',request,jpeg});
  const valid=await photo({pw:320,x:-44,angle:-8,tilt:.11,fade:66});
  const show=async (jpeg=valid)=>{
    if(await page.isVisible('#calSingle')) await tap('#calSingle');
    assert.equal(await page.getAttribute('#calSingle','aria-pressed'),'true');
    assert(await page.isVisible('#calDual'));
    await send(await pick(),jpeg);
    await page.waitForSelector('#calReview:visible, #calStatus.problem:visible');
    assert.ok(await page.isVisible('#calReview'),await page.textContent('#calStatus'));
  };
  const actual=await db();
  assert.deepEqual(actual.cfg.design.items.map(e=>[e.kind,e.value]),[['text','P1']]);
  assert.deepEqual(actual.saved[0].cfg.design,actual.cfg.design);
  await tap('[data-tab=print]'); await tap('#more'); await tap('#more');
  await tap('[data-tab=settings]'); await tap('#toPaper'); await tap('#calOpen');
  await checkPrintPair({page,tap,notify,calls,screen});
  const cancelled=await pick();
  await notify({type:'calibrationPhoto',request:cancelled,error:'已取消选图'});
  await send(cancelled,valid);
  assert.match(await page.innerText('#calStatus'),/取消/);
  const stale=await pick(); await tap('#close'); await tap('#calOpen'); await send(stale,valid);
  await send(await pick(),await photo({w:40}));
  await page.waitForSelector('#calStatus.problem');
  assert.match(await page.innerText('#calStatus'),/纸型编码/);
  assert.ok(await page.isDisabled('#calApply'));
  const A=await photo({kind:'A',x:-17,y:4,angle:-8,tilt:.11,glare:'green',shadow:52,uneven:true});
  const B=await photo({kind:'B',x:-15,y:2,angle:90,tilt:-.08});
  const reject=async (jpeg,pattern)=>{
    await send(await pick(),jpeg); await page.waitForSelector('#calStatus.problem');
    assert.match(await page.innerText('#calStatus'),pattern); assert.ok(await page.isDisabled('#calApply'));
  };
  const first=async (jpeg,kind)=>{
    await send(await pick(),jpeg);
    await page.waitForFunction(()=>document.querySelector('#calStatus').textContent.includes('已识别')||document.querySelector('#calStatus.problem'));
    assert.match(await page.innerText('#calStatus'),new RegExp(kind+' 已识别'));
    assert.ok(await page.isDisabled('#calApply') && !await page.isVisible('#calPrint'));
  };
  const second=async jpeg=>{
    await send(await pick(),jpeg);
    await page.waitForSelector('#calReview:visible, #calStatus.problem:visible');
    assert.ok(await page.isVisible('#calReview'),await page.textContent('#calStatus'));
  };
  await reject(valid,/兼容旧单张/);
  const oldMode=await pick(); await tap('#calSingle'); await send(oldMode,valid);
  assert.ok(!await page.isVisible('#calPrint')); await reject(A,/双张精校/);
  await tap('#calDual'); await first(A,'A'); await tap('#calRestart');
  await first(B,'B'); await reject(B,/已选过 B/);
  await notify({type:'calibrationPhoto',request:await pick(),error:'已取消选图'});
  assert.match(await page.innerText('#calStatus'),/已保留 B/);
  await reject(await photo({kind:'A',x:-30}),/0.5 mm/);
  await reject(await photo({kind:'A',pw:320,x:-15}),/尺寸不一致/);
  assert.deepEqual(await db(),actual);
  await second(A);
  assert.equal(await page.getAttribute('#calA','aria-pressed'),'true');
  assert.match(await page.innerText('#calInfo'),/A：.*B：.*平均/);
  assert.match(await page.innerText('#calX'),/右移 2 mm/);
  assert.match(await page.innerText('#calY'),/上移 0.375 mm/);
  assert.doesNotMatch(await page.innerText('#calInfo'),/有差异/);
  assert.match(await page.innerText('#calRecommendation'),/自动推荐.*抑制反光.*浅印增强/);
  assert.ok(await page.isVisible('#calScan')&&!await page.isVisible('#calPhoto'));
  const readings=()=>page.evaluate(()=>['calX','calY','calInfo','calEffect'].map(id=>document.getElementById(id).textContent));
  const before=await readings();
  assert.ok(await page.evaluate(()=>{
    const [a,b]=['calPhoto','calScan'].map(id=>document.getElementById(id));
    if(a.width!==b.width||a.height!==b.height) return false;
    const [p,q]=[a,b].map(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data);
    let changed=0,green=0,pink=0;
    for(let i=0;i<p.length;i+=4) {
      if(Math.abs(p[i+1]-q[i+1])>30) changed++;
      if(p[i]!==q[i]||p[i+1]!==q[i+1]||p[i+2]!==q[i+2]) continue;
      if(p[i]===0&&p[i+1]===172&&p[i+2]===122)green++;
      if(p[i]===255&&p[i+1]===69&&p[i+2]===106)pink++;
    }
    return changed>10000 && green>500 && pink>200;
  }));
  assert.ok(await page.evaluate(()=>document.querySelector('#calApply').getBoundingClientRect().bottom<innerHeight),
    'review actions must fit a typical phone');
  await screen('calibration-review');
  await tap('#calOriginal');
  assert.ok(await page.isVisible('#calPhoto')&&!await page.isVisible('#calScan'));
  assert.equal(await page.getAttribute('#calOriginal','aria-pressed'),'true');
  assert.deepEqual(await readings(),before); assert.deepEqual(await db(),actual);
  await tap('#calEnhanced');
  assert.equal(await page.getAttribute('#calEnhanced','aria-pressed'),'true');
  assert.deepEqual(await readings(),before); assert.deepEqual(await db(),actual);
  const pixels=()=>page.evaluate(()=>document.querySelector('#calPhoto').toDataURL());
  const pixelsA=await pixels();
  await tap('#calB'); assert.notEqual(await pixels(),pixelsA);
  await tap('#calEnhanced'); assert.ok(await page.isVisible('#calScan')); await tap('#calOriginal');
  assert.deepEqual(await readings(),before);
  await tap('#calA'); assert.equal(await pixels(),pixelsA);
  await notify({type:'calibrationPhoto',request:await pick('#calAgain'),error:'已取消选图'});
  assert.match(await page.innerText('#calStatus'),/已保留 B/);
  assert.ok(await page.isDisabled('#calApply'));
  await second(A); await tap('#calApply');
  const paired=await db();
  assert.deepEqual([paired.profiles['48x30'].x,paired.profiles['48x30'].y],[16,-3]);
  assert.deepEqual(Object.keys(paired.profiles['48x30']).sort(),['ph','pw','x','y']);
  assert.ok(JSON.stringify(paired).length<5000);
  await tap('#calOpen'); await first(A,'A'); await reject(await photo({kind:'B',x:5}),/0.5 mm/);
  assert.deepEqual(await db(),paired,'a conflict must not overwrite prior calibration');
  await second(B); assert.deepEqual(await readings(),before);
  await tap('#calRestart'); assert.ok(await page.isDisabled('#calApply'));
  await tap('#calUndo'); assert.deepEqual(await db(),actual);
  await tap('#calOpen');
  await show();
  assert.match(await page.innerText('#calRecommendation'),/自动推荐.*原图/);
  assert.ok(await page.isVisible('#calPhoto')&&!await page.isVisible('#calScan'));
  assert.match(await page.innerText('#calX'),/右移 5.5 mm/);
  assert.match(await page.innerText('#calInfo'),/有差异/);
  assert.match(await page.innerText('#calEffect'),/95%/);
  assert.deepEqual(await db(),actual);
  await screen('calibration-mismatch');
  await page.setViewportSize({width:320,height:640});
  assert.ok(await page.evaluate(()=>{
    const el=document.querySelector('.sheet');
    const box=id=>document.getElementById(id).getBoundingClientRect();
    if(el.scrollWidth>el.clientWidth || box('calApply').top<box('calEffect').bottom) return false;
    el.scrollTop=el.scrollHeight;
    return box('calApply').bottom<=innerHeight && box('calAfter').bottom<=box('calApply').top &&
      box('calAfter').top>=document.querySelector('.sheetHead').getBoundingClientRect().bottom;
  }),'compact review must show the paper preview and actions without overlap');
  await screen('review-compact');
  await notify({type:'calibrationPhoto',request:await pick('#calAgain'),error:'已取消选图'});
  assert.ok(await page.isDisabled('#calApply'));
  assert.equal(await page.getAttribute('#calScan','width'),'1');
  assert.equal(await page.textContent('#calRecommendation'),'');
  await show(); await tap('#close'); assert.deepEqual(await db(),actual);
  await tap('#calOpen'); await show(); await tap('#calApply');
  await page.setViewportSize({width:393,height:875});
  const measured=(await db()).profiles['48x30'];
  assert.deepEqual(Object.keys(measured).sort(),['ph','pw','x','y']);
  assert.equal(measured.x,44); assert.equal(measured.y,0);
  assert.ok(Math.abs(measured.pw-320)<=3 && Math.abs(measured.ph-240)<=3);
  assert.equal(await page.locator('#calPhoto').getAttribute('width'),'1');
  assert.equal(await page.locator('#calScan').getAttribute('width'),'1');
  assert.equal(await page.inputValue('#offsetX'),'0');
  assert.ok(JSON.stringify(await db()).length<5000);
  await tap('#calOpen'); await tap('#calUndo'); assert.deepEqual(await db(),actual);
  await tap('#calOpen'); await show(); await tap('#calApply');
  await tap('#calOpen'); await show(); await tap('#calApply');
  assert.deepEqual((await db()).profiles['48x30'],measured);
  await tap('[data-tab=print]'); await tap('#export'); await tap('#print');
  const job=(await calls('print'))[0];
  assert.deepEqual([job.copies,job.corrected,job.calX,job.calY,job.shiftDots,job.offsetX,job.offsetY,job.contentScale],[3,true,44,0,0,0,0,.95]);
  assert.equal(job.png,(await calls('export'))[0].png); assert.notEqual(job.png,await snap());
  const projected=await page.evaluate(async ({png,p})=>{
    const img=new Image(); img.src='data:image/png;base64,'+png; await img.decode();
    const view=document.createElement('canvas'); PawCalibration.preview(img,view,p);
    return [img.width,img.height,view.toDataURL()===document.getElementById('label').toDataURL()];
  },{png:job.png,p:measured});
  assert.deepEqual(projected,[384,240,true]);
  await notify({type:'result',ok:true,message:'打印完成'});
  await tap('[data-tab=settings]'); await tap('#toPaper');
  await page.fill('#offsetX','0.375'); await page.locator('#offsetX').blur();
  await page.reload(); await start(page); await tap('[data-tab=settings]'); await tap('#toPaper');
  assert.equal(await page.inputValue('#offsetX'),'0.375');
  await changeSize(40); assert.equal((await db()).cfg.offsetX,0);
  assert.doesNotMatch(await page.innerText('#calSummary'),/已校准/);
  await tap('#calOpen'); await show(await photo({w:40,x:8,y:-4})); await tap('#calApply');
  await tap('#library'); await tap('#records .load'); await tap('#yes');
  assert.equal((await db()).cfg.w,40); await saveBoard(page);
  const reloaded=await db();
  assert.deepEqual([reloaded.cfg.w,reloaded.cfg.shiftDots,reloaded.cfg.offsetX,reloaded.cfg.offsetY],[48,0,0,0]);
  assert.deepEqual(reloaded.cfg.design,actual.cfg.design);
  assert.deepEqual(reloaded.profiles['48x30'],measured);
  assert.equal(reloaded.profiles['40x30'].x,-8);
  await tap('[data-tab=settings]'); await tap('#toPaper'); await tap('#calOpen'); await tap('#calClear');
  assert.deepEqual(Object.keys((await db()).profiles),['40x30']);
  await tap('#resetSettings'); await tap('#yes'); assert.deepEqual((await db()).profiles,{});
  console.log('Paired and legacy photos: both orders, conflicts, retry, stale photos, preview, apply/undo, old offsets, two sizes and PNG parity: OK');
}

module.exports={checkPhotos,checkLayout,checkWorkflow};
