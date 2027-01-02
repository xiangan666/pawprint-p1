'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const jsQR=require('jsqr');
const {Code128Reader,BitArray}=require('@zxing/library');

// Run in a blank page: neither the editor nor the Android bridge supplies data.
async function render({source,cfg,label,omitQR=false,png=false}) {
  const D=PawDesign,{w=48,h=30,calibration}=cfg,free=Array.isArray(source);
  const doc=free?D.blank(w,h):D.fromStock(source,w,h,label);
  if(free) for(const {kind,...props} of source) doc.items.push(D.element(doc,kind,{bind:'',...props}));
  if(omitQR) doc.items=doc.items.filter(e=>e.kind!=='qr');
  const raw=document.createElement('canvas');
  // Also print the materialized documents without the legacy asset record.
  const info=PawLabel.render(raw,cfg.light?{}:label,{template:'custom',design:doc,w,h,...cfg});
  if(info.error) return info;
  if(png) {
    const image=new Image();image.src=raw.toDataURL();await image.decode();
    raw.width=image.width;raw.height=image.height;raw.getContext('2d').drawImage(image,0,0);
  }
  function mono(canvas,W,H) {
    if(canvas.width!==W||canvas.height!==H) throw Error('wrong output dimensions');
    const pixels=canvas.getContext('2d').getImageData(0,0,W,H).data,rows=[];
    for(let y=0,i=0;y<H;y++) {
      let row='';
      for(let x=0;x<W;x++,i+=4) {
        const p=pixels[i];
        if((p!==0&&p!==255)||pixels[i+1]!==p||pixels[i+2]!==p||pixels[i+3]!==255) throw Error(`not mono at ${x},${y}`);
        row+=p?'0':'1';
      }
      rows.push(row);
    }
    return rows;
  }
  const result={...info,raw:mono(raw,w*8,h*8)};
  if(calibration) {
    const view=document.createElement('canvas');
    PawCalibration.preview(raw,view,calibration);
    result.preview=mono(view,calibration.pw,calibration.ph);
  }
  return result;
}

// Decode the final page, not the encoder's intermediate canvas.
function checkQR(rows,value,key,turn=0) {
  const raw=rows.join(''),rgba=new Uint8ClampedArray(raw.length*4).fill(255);
  for(let i=0;i<raw.length;i++) if(raw[i]==='1') rgba.fill(0,4*i,4*i+3);
  const result=jsQR(rgba,rows[0].length,rows.length);
  assert.equal(result?.data,value,key);
  const {topLeftFinderPattern:a,topRightFinderPattern:b}=result.location;
  const angle=Math.round(Math.atan2(b.y-a.y,b.x-a.x)*2/Math.PI);
  assert.equal((angle+4)%4,turn,`QR orientation: ${key}`);
  return result;
}

function checkBar(rows,value,key,turn=0,at=Math.floor(rows.length*.66)) {
  const line=turn%2?rows.map(row=>row[at]):rows[at],bits=new BitArray(line.length);
  for(let i=0;i<line.length;i++) if(line[i]==='1') bits.set(turn>=2?line.length-1-i:i);
  let result;
  try { result=new Code128Reader().decodeRow(at,bits).getText(); }
  catch(error) { throw Error(`Code 128: ${key}`,{cause:error}); }
  assert.equal(result,value,key);
}

async function checkStock(print) {
  const papers=[{w:48,h:30},{w:30,h:20},{w:40,h:25,contentScale:.9},
    {w:48,h:30,calibration:{x:44,y:-3,pw:320,ph:240}},
    {w:48,h:30,contentScale:.85,calibration:{x:-12,y:6,pw:375,ph:233}}];
  let printed=0,projected=0;
  for(const name of ['cat','grid','bar','minimal']) for(const light of [false,true]) for(const paper of papers) {
    const cfg={...paper,light},label={name:'投影仪',number:'ZC-2026-001',title:'资产标签',dept:'研发',owner:'小李',
      place:'A03',code:paper.w===30||paper.calibration?.x===44?'':'样本-QR-7'};
    const {raw,preview}=await print(name,cfg,label);
    const check=name==='bar'?checkBar:checkQR,value=name==='bar'?label.number:label.code||label.number;
    const key=`${name} ${JSON.stringify(cfg)}`;
    check(raw,value,key); printed++;
    if(preview) { check(preview,value,`preview ${key}`); projected++; }
  }
  console.log(`${printed} custom stock rasters and ${projected} calibrated previews decoded`);
}

async function checkGrid(print) {
  const label={name:'投影仪',number:'ZC-2026-001',title:'资产标签',dept:'研发',owner:'小李',place:'A03',code:''};
  // Formerly the divider entered the left rim at x=215 (48 mm), or the
  // frame entered the bottom rim at y=165 (40 mm). Both still decoded.
  for(const cfg of [{w:48,h:30,contentScale:.95,calibration:{x:-16,y:-6,pw:372,ph:240}},
                   {w:40,h:25,contentScale:.85,calibration:{x:0,y:-6,pw:308,ph:200}}]) {
    const {raw}=await print('grid',cfg,label),key=`grid ${cfg.w} mm`;
    const {version,location}=checkQR(raw,label.number,key);
    const {topLeftFinderPattern:a,topRightFinderPattern:b}=location;
    const modules=17+4*version,unit=(b.x-a.x)/(modules-7);
    assert.ok(Number.isInteger(unit)&&unit>=2,key);
    const rim=4*unit,side=(modules+8)*unit,x=a.x-7.5*unit,y=a.y-7.5*unit;
    // The renderer must not silently paint over a line to obtain the rim.
    const {raw:under}=await print('grid',cfg,label,true);
    for(let i=0;i<side;i++) {
      const edge=i<rim||i>=side-rim, row=raw[y+i].slice(x,x+side);
      assert.equal(under[y+i].slice(x,x+side),'0'.repeat(side),`under ${key} at y=${y+i}`);
      assert.equal(edge?row:row.slice(0,rim)+row.slice(-rim),'0'.repeat(edge?side:2*rim),`rim ${key} at y=${y+i}`);
    }
  }
  console.log('Calibrated grids: no divider or frame in the four-module QR rim');
}

async function checkTurns(print) {
  for(const turn of [0,1,2,3]) {
    const qr={kind:'qr',value:`签-${turn}`,x:12,y:12,w:116,h:116,turn};
    const text={kind:'text',value:'P1',x:160,y:24,w:106,h:84,turn};
    const bar={kind:'bar',value:'A7-123',turn,...(turn%2?{x:298,y:10,w:60,h:220}:{x:16,y:156,w:352,h:56})};
    const {raw,warning}=await print([qr,text,bar],{light:true}),key=`turn ${turn}`;
    checkQR(raw,qr.value,key,turn);
    checkBar(raw,bar.value,key,turn,turn%2?328:184);
    assert.ok(raw.slice(24,108).some(row=>row.slice(160,266).includes('1')),`missing text: ${key}`);
    if(turn%2) assert.match(warning,/1 点/,key);
  }
  console.log('Text, QR and Code 128 on the same page at 0/90/180/270 degrees: OK');
}

async function checkPlacement(print) {
  // Off-centre by design. Recentring the ink would destroy the empty space.
  const mark={kind:'rect',fill:'black',x:48,y:40,w:48,h:40};
  function rectangle(rows,x,y,w,h) {
    const blank='0'.repeat(rows[0].length),strip='0'.repeat(x)+'1'.repeat(w)+blank.slice(x+w);
    for(const [i,row] of rows.entries()) assert.equal(row,i>=y&&i<y+h?strip:blank,`placement at row ${i}`);
  }
  rectangle((await print([mark])).raw,48,40,48,40);
  // Printable area: 296 x 216 at (88,0). Never apply the legacy hardware shift
  // in the bitmap. The paper preview removes (76,-12) dots exactly once.
  const calibration={x:44,y:-12,pw:320,ph:240};
  const corrected=await print([mark],{calibration,shiftDots:17});
  rectangle(corrected.raw,125,36,37,36);
  rectangle(corrected.preview,49,48,37,36);
  const fine=await print([mark],{calibration,offsetX:.375,offsetY:-.25});
  rectangle(fine.raw,128,34,37,36);
  rectangle(fine.preview,52,46,37,36);
  console.log('Intentional whitespace, one calibration and independent fine tuning: OK');
}

async function checkGuards(page,print) {
  const qr={kind:'qr',value:'P1',x:24,y:24,w:116,h:116};
  const bar={kind:'bar',value:'AB',turn:1,x:236,y:16,w:40,h:154};
  const mark={kind:'rect',x:18,y:72,w:6,h:8,fill:'black'},intruder={...mark,x:19};
  const line={kind:'line',x:30,y:24,w:320,h:4};
  // V1 QR: 21 modules + 4 on each side at 4 dots/module. Touching the
  // boundary is legal; one dot into white space is not, in either layer order.
  const good=await print([mark,qr,{...intruder,hidden:true}]);
  assert.ok(good.raw[72].startsWith('111111',18));
  checkQR(good.raw,qr.value,'adjacent artwork');
  await print([qr],{offsetX:-3});
  await print([bar],{offsetY:-2});
  const heavy=await print([line]);
  assert.ok(heavy.heavy&&heavy.warning);
  await print([{...line,style:'band'}],{light:true});
  const rejected=[
    [[intruder,qr],/留白.*重叠/],[[qr,intruder],/留白.*遮挡/],
    [[qr,{...mark,x:41,y:41,w:14,h:14,fill:'white'}],/遮挡/],
    [[qr,{...qr,x:139}],/码区重叠/], // only the quiet zones intersect
    [[bar,{...mark,x:240,y:18}],/留白.*遮挡/],
    [[qr],/码区.*超出/,{offsetX:-3.125}],[[bar],/码区.*超出/,{offsetY:-2.125}],
    [[{...mark,x:0}],/内容.*超出/,{offsetX:-.125,calibration:{x:44,y:-12,pw:320,ph:240}}],
    [[{...qr,w:57,h:57}],/二维码过密/],[[{...bar,value:'A'.repeat(60)}],/条码放不下/],
    [[{...bar,value:'中文'}],/英文/],[[{...bar,w:15}],/太矮/],
    [[{kind:'text',value:'W'.repeat(100),w:24,h:24}],/文字放不下/],
    [[mark,{...qr,value:' '}],/二维码.*空/],[[mark,{...bar,value:''}],/条码.*空/],
    [[],/画布.*内容/],[[{...mark,hidden:true},{kind:'text',value:' '}],/画布.*内容/],
    [[line],/轻印.*实线/,{light:true}]
  ];
  for(const [source,reason,cfg={}] of rejected) {
    const result=await page.evaluate(render,{source,cfg,label:{}});
    assert.match(result.error,reason,JSON.stringify({source,cfg,error:result.error}));
  }
  console.log(`${rejected.length} invalid prints rejected; adjacent artwork and staggered lines allowed`);
}

function adjust({source,cfg,previous}) {
  const D=PawDesign,{w,h}=cfg,d=D.blank(w,h);
  const doc=items=>({...d,items:items.map(e=>D.element(d,e.kind,e))});
  const design=doc(source),before=JSON.stringify(design),input={...cfg,design,template:'custom'};
  const raw=document.createElement('canvas'),original=PawLabel.render(raw,{},input),old=raw.toDataURL();
  const result=PawRaster.safeBorders(input,previous&&doc(previous));
  if(before!==JSON.stringify(design)||!result.changed&&JSON.stringify(result.design)!==before) throw Error('partial mutation');
  const checked={...input,design:result.design};
  const info=PawLabel.render(raw,{},checked);
  if(result.changed) {
    const again=PawRaster.safeBorders(checked);
    if(again.changed||again.error) throw Error('not idempotent: '+again.error);
  }
  return {...result,info,original,same:old===raw.toDataURL(),area:PawCalibration.geometry(w,h,cfg.calibration)};
}

async function checkBorders(page) {
  const ticket={kind:'rect',x:7,y:7,w:370,h:226,radius:14,stroke:2};
  const base=await page.evaluate(render,{source:[ticket],cfg:{w:48,h:30},png:true});
  const t=base.raw.findIndex(row=>row.includes('1')),b=239-base.raw.findLastIndex(row=>row.includes('1'));
  console.log(`Unadjusted ticket PNG: top ${t}, bottom ${b} dots, warning ${!!base.borderRisk}`);
  assert.deepEqual([t,b,!!base.borderRisk],[7,7,true]);
  const stocks=[{w:30,h:20},{w:40,h:30,offsetY:-.375,offsetX:.5},
    {w:48,h:30,calibration:{x:44,y:-3,pw:320,ph:240}},
    {w:48,h:30,contentScale:1.15,offsetX:-.75,offsetY:.5,calibration:{x:-10,y:8,pw:360,ph:232}},
    {w:40,h:30,contentScale:.85,offsetY:.25}];
  const rule=(x,y,w,h,turn=0)=>({kind:'line',x,y,w,h,turn,stroke:2});
  let frames=0,fixed=0,decoded=0;
  for(const kind of ['ticket','rect','band','pair','lines']) for(const light of [false,true]) for(const stock of stocks) {
    const cfg={...stock,light},key=kind+JSON.stringify(cfg),W=stock.w*8,H=stock.h*8;
    const source=[];
    if(kind==='pair'||kind==='lines') {
      source.push(rule(2,1,W-4,4),rule(2,H-5,W-4,4,2));
      if(kind==='lines') source.push(rule(2,1,4,H-2,1),rule(W-6,1,4,H-2,3));
    } else {
      const m=kind==='ticket'?7:2;
      source.push({kind:'rect',x:m,y:m,w:W-2*m,h:H-2*m,radius:kind==='ticket'?14:0,style:kind==='band'?'band':'solid'});
    }
    const size=H===160?70:96;
    source.push({kind:'qr',x:W/2-size/2,y:Math.round(H*.17),w:size,h:size,value:'B42'},
      {kind:'bar',x:W/2-88,y:Math.round(H*.685),w:176,h:22,value:'A7-123'});
    const {design,area:a,original,changed,same,info,error}=await page.evaluate(adjust,{source,cfg});
    assert.equal(error,'',`${key}: ${error}`);assert.equal(info.error,'',key);
    assert.equal(!!original.borderRisk,changed,key);assert.equal(same,!changed,key);assert.ok(!info.borderRisk,key);
    if(stock.contentScale===.85&&!light) assert.equal(changed,false,key);
    if(stock.contentScale===1.15) assert.match(original.error,/超出/,key);
    for(const [i,item] of source.slice(-2).entries()) for(const [k,v] of Object.entries(item)) assert.equal(design.items.at(i-2)[k],v,key);
    const {raw:rows,preview}=await page.evaluate(render,{source:design.items,cfg,png:true});
    assert.deepEqual([rows[0].length,rows.length],[W,H]);
    const ink=rows.filter(r=>r.includes('1'));
    const l=Math.min(...ink.map(r=>r.indexOf('1'))),r=Math.max(...ink.map(r=>r.lastIndexOf('1')));
    const t=rows.indexOf(ink[0]),b=rows.lastIndexOf(ink.at(-1));
    assert.ok(t-a.y>=8&&a.y+a.height-1-b>=8&&l>=a.x&&r<a.x+a.width,`${key} bounds: ${[l,r,t,b]}`);
    for(const band of [rows.slice(t,t+5),rows.slice(b-4,b+1)]) {
      for(let x=l+20;x<=r-20;x++) assert.ok(band.some(row=>row[x]==='1'),`${key}: missing at x=${x}`);
      if(light) assert.ok(band.every(row=>!row.includes('1'.repeat(Math.ceil(W*.55)))),key);
    }
    if(kind!=='pair') for(let y=t+18;y<=b-18;y++) {
      assert.ok(rows[y].slice(l,l+4).includes('1')&&rows[y].slice(r-3,r+1).includes('1'),`${key}: side y=${y}`);
    }
    if(kind==='lines') for(let y=t;y<=b;y++) {
      assert.ok(rows[y].slice(l,l+5).includes('1')&&rows[y].slice(r-4,r+1).includes('1'),`${key}: corner y=${y}`);
    }
    for(const data of [rows,preview].filter(Boolean)) {
      checkQR(data,'B42',key);
      const middle=data.findIndex((row,y)=>y>data.length*.64&&y<data.length*.85&&row.split('10').length>10);
      assert.ok(middle>=0,key);checkBar(data,'A7-123',key,0,middle);decoded+=2;
    }
    frames++;if(changed)fixed++;
  }
  const run=(source,previous,extra={})=>page.evaluate(adjust,{source,previous,cfg:{w:48,h:30,...extra}});
  const edge={...ticket,x:6,y:2,w:372,h:236},text={kind:'text',x:120,y:90,w:120,h:30,value:'P1'};
  const qr={kind:'qr',x:108,y:5,w:87,h:87,value:'B42'};
  const top=rule(2,1,380,4),bottom=rule(2,235,380,4),side=rule(2,1,4,238,1);
  const untouched=[[[edge,{...text,value:'A'}],[text,edge]],[[{...edge,style:'band'}],[edge]],
    [[{...edge,hidden:true}]],[[{...edge,w:80}]],[[{...edge,kind:'table'}]],
    [[top]],[[top,{...bottom,arrow:true}]],[[rule(10,25,360,8),rule(10,120,360,8)]],
    [[{...edge,y:8,h:224}]],[[{...edge,locked:true},text],[edge]]];
  const changed=[[[edge,text],[text]],[[edge],[{...edge,y:18,h:204}]],[[edge],null,{offsetY:-.25}],
    [[top,bottom]],[[top,bottom,side]],[[{...edge,y:2,h:213}]]];
  const blocked=[[[{...edge,locked:true}]],[[top,bottom,{...side,locked:true}]],
    [[top,bottom,side],[side]],[[edge,qr]],[[qr,edge]],
    [[edge,{...text,y:8,reverse:true}]],[[edge],null,{offsetY:60}],[[edge],null,{shiftDots:6}]];
  for(const cases of [untouched,changed,blocked]) for(const args of cases) {
    const result=await run(...args),key=JSON.stringify(args);
    assert.equal(result.changed,cases===changed,`${key}: ${result.error}`);
    if(cases===blocked) assert.match(result.error,/[\u4e00-\u9fff]/,key); else assert.equal(result.error,'',key);
  }
  const shifted=await run([edge],null,{shiftDots:6});
  assert.match(shifted.original.borderRisk,/旧硬件偏移/);assert.ok(shifted.same);
  const calibrated=await run([edge],null,{shiftDots:6,calibration:{x:44,y:-3,pw:320,ph:240}});
  assert.ok(calibrated.changed&&!calibrated.info.borderRisk);
  const white=await run([{...ticket,fill:'white'},text]);
  assert.ok(white.changed&&!white.info.borderRisk);
  const thin={w:48,h:30,light:true,contentScale:.65};
  const narrow=await run([rule(1,3,382,2),rule(1,235,382,2,2)],null,thin);
  assert.ok(narrow.changed&&!narrow.info.error,narrow.error);
  const {raw:rules}=await page.evaluate(render,{source:narrow.design.items,cfg:thin,png:true});
  for(const band of [rules.slice(0,120),rules.slice(120)]) for(let x=72;x<312;x++) {
    assert.ok(band.some(row=>row[x]==='1'),`thin band clipped at x=${x}`);
  }
  // For short numeric Code 128 a solid side rail can resemble a start pattern
  // to a full-width single-row decoder. Compare the entire true symbol and its
  // two ten-module quiet zones to an independently rendered borderless label.
  const numeric={kind:'bar',x:42,y:110,w:156,h:22,value:'1234'},cfg={w:30,h:20};
  const small={...ticket,w:226,h:146};
  const fixedNumeric=await page.evaluate(adjust,{cfg,source:[small,numeric]});
  assert.ok(fixedNumeric.changed&&!fixedNumeric.error);
  const reference=await page.evaluate(render,{source:[numeric],cfg,png:true});
  for(const source of [[small,numeric],fixedNumeric.design.items]) {
    const {raw}=await page.evaluate(render,{source,cfg,png:true});
    const strip=raw.slice(110,132).map(r=>r.slice(42,198));
    assert.deepEqual(strip,reference.raw.slice(110,132).map(r=>r.slice(42,198)));
    checkBar(strip,'1234','numeric Code 128 with both quiet zones');
  }
  console.log(`${frames} border PNGs (${fixed} adjusted), ${decoded} symbol decodes incl. previews; geometry, locks & collisions: OK`);
}

// Alternating light-mode marks may touch diagonally. Trace black pixels with
// eight neighbours so the check catches a real gap at any of the four corners.
function checkFrameTurns() {
  const papers=[[30,20,null],[40,30,{x:-15,y:-6,pw:335,ph:237}],[48,30,{x:44,y:-12,pw:320,ph:240}]];
  const c=document.createElement('canvas');let count=0;
  for(const [w,h,calibration] of papers) for(const light of [false,true]) for(const contentScale of [.65,1,1.35])
    for(const turn of [0,1,2,3]) for(const style of ['solid','band']) for(const radius of [0,14,46]) {
      const W=w*8,H=h*8,a=PawCalibration.geometry(w,h,calibration),design=PawDesign.blank(w,h);
      design.items.push(PawDesign.element(design,'rect',{x:2,y:1,w:W-4,h:H-2,radius,turn,style}));
      const cfg={w,h,calibration,contentScale,design,light,offsetX:.375,offsetY:-.25};
      const result=PawRaster.safeBorders(cfg),info=PawRaster.render(c,{},{...cfg,design:result.design});
      const key=[w,h,light,contentScale,turn,style,radius].join('/');
      if(result.error||info.error||info.borderRisk) throw Error(key+': '+(result.error||info.error||info.borderRisk));
      const ink=c.getContext('2d').getImageData(0,0,W,H).data;
      let start=-1,total=0;
      for(let i=0;i<W*H;i++) if(!ink[4*i]) {
        const x=i%W,y=Math.floor(i/W);
        if(x<a.x||x>=a.x+a.width||y<a.y+8||y>=a.y+a.height-8) throw Error('outside allowance: '+key);
        start=i;total++;
      }
      if(start<0) throw Error('blank frame: '+key);
      const queue=[start];ink[4*start]=255;
      while(queue.length) {
        const pos=queue.pop();total--;
        for(let dx=-1;dx<=1;dx++) for(let dy=-1;dy<=1;dy++) {
          if(pos%W+dx<0||pos%W+dx>=W) continue;
          const i=pos+dx+dy*W;
          if(ink[i*4]===0) {ink[i*4]=255;queue.push(i);}
        }
      }
      if(total) throw Error('disconnected stroke: '+key);
      count++;
    }
  return count;
}

async function main() {
  const browser=await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    const page=await browser.newPage({offline:true});
    for(const file of ['lib/qrcode.js','lib/JsBarcode.code128.min.js','calibration.js','label.js','pals.js','curios.js','art.js','design.js','raster.js'])
      await page.addScriptTag({path:path.resolve(__dirname,'../app/src/main/assets',file)});
    async function print(source,cfg={},label={},omitQR=false) {
      const result=await page.evaluate(render,{source,cfg,label,omitQR});
      assert.equal(result.error,'',JSON.stringify({source,cfg,error:result.error}));
      return result;
    }
    await checkBorders(page);
    console.log(`${await page.evaluate(checkFrameTurns)} connected outlines at four rotations and 65–135% scaling: OK`);
    await checkStock(print);
    await checkTurns(print);
    await checkPlacement(print);
    await checkGuards(page,print);
    await checkGrid(print);
  } finally { await browser.close(); }
}
main().catch(error=>{ console.error(error); process.exitCode=1; });
