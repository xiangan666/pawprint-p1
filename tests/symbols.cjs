'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const jsQR=require('jsqr');
const {Code128Reader,BitArray}=require('@zxing/library');

// Run in a blank page: neither the editor nor the Android bridge supplies data.
function render({source,cfg,label,omitQR=false}) {
  const D=PawDesign,{w=48,h=30,calibration}=cfg,free=Array.isArray(source);
  const doc=free?D.blank(w,h):D.fromStock(source,w,h,label);
  if(free) for(const {kind,...props} of source) doc.items.push(D.element(doc,kind,{bind:'',...props}));
  if(omitQR) doc.items=doc.items.filter(e=>e.kind!=='qr');
  const raw=document.createElement('canvas');
  // Also print the materialized documents without the legacy asset record.
  const info=PawLabel.render(raw,cfg.light?{}:label,{template:'custom',design:doc,w,h,...cfg});
  if(info.error) return info;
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
    await checkStock(print);
    await checkTurns(print);
    await checkPlacement(print);
    await checkGuards(page,print);
    await checkGrid(print);
  } finally { await browser.close(); }
}
main().catch(error=>{ console.error(error); process.exitCode=1; });
