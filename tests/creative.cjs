/* Exercise the shipped factory, both pickers and the real saved draft. */
const {chromium}=require('playwright');
const {Code128Reader,BitArray}=require('@zxing/library');
const jsQR=require('jsqr');
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {start,saveBoard}=require('./legacy-helpers.cjs');
const stock=[[48,30],[30,20],[48,20],[40,30],[40,25],[40,40],[30,25],[30,60],[48,40],[36,30],
  [30,24],[37,30],[34,28],[32,26],[47,39],[48,60],[33,30],[31,26],[45,28],[39,32],
  // Exact QR module counts and shallow labels with rounded text baselines.
  [30,27],[35,32],[48,48],[43,24],[44,25],[33,21],[46,23],[34,21],[48,21]];

async function checkPaper(p) {
  const failures=[];
  let renders=0,read=0;
  for(const size of stock) {
    const {count,codes,issues}=await p.evaluate(([w,h])=>{
      const cv=document.createElement('canvas'),issues=[],codes=[];
      const ctx=cv.getContext('2d',{willReadFrequently:true});
      // Detect letters running into borders, even when the text fits in its
      // own box. The printed dots matter here, not overlapping bounding boxes.
      function ink(design,words) {
        const items=design.items.filter(e=>(e.kind==='text')===words);
        PawLabel.render(cv,{},{template:'custom',design:{...design,items},w,h,light:false});
        return ctx.getImageData(0,0,cv.width,cv.height).data;
      }
      let count=0;
      for(const {id,icon} of PawPresets.catalog) {
        const design=PawPresets.make(id,w,h);
        if(icon&&(!PawArt.icons[icon]||!design.items.some(e=>e.icon===icon))) issues.push([id,'missing',icon]);
        const text=ink(design,true),art=ink(design,false),stride=cv.width*4;
        for(let i=0;i<text.length;i+=4) {
          if(text[i]!==0) continue;
          const x=i/4%cv.width;
          if(art[i]===0||(x>0&&art[i-4]===0)||(x<cv.width-1&&art[i+4]===0)||art[i-stride]===0||art[i+stride]===0) {
            issues.push([id,w,h,'text touches artwork',x,Math.floor(i/stride)]);break;
          }
        }
        for(const light of [false,true]) {
          const r=PawLabel.render(cv,{},{template:'custom',design,w,h,light});count++;
          if(r.error||r.warning) issues.push([id,w,h,light,r]);
          for(const e of design.items.filter(e=>['qr','bar'].includes(e.kind))) {
            const W=cv.width,H=cv.height,buf=cv.getContext('2d').getImageData(0,0,W,H).data;
            const bits=new Uint8Array(W*H);
            for(let i=0;i<bits.length;i++) bits[i]=+(buf[i*4]===0);
            codes.push({id,W,H,light,kind:e.kind,value:PawDesign.resolve(e),row:e.y+Math.floor(e.h/2),bits:bits.join('')});
          }
        }
      }
      return {count,codes,issues};
    },size);
    failures.push(...issues);renders+=count;
    for(const {id,W,H,light,kind,value,row,bits} of codes) {
      let decoded;
      if(kind==='bar') {
        const line=new BitArray(W);
        for(let x=0;x<W;x++) if(bits[row*W+x]==='1') line.set(x);
        try {decoded=new Code128Reader().decodeRow(row,line).getText();} catch(e) {decoded=e.name;}
      } else {
        const rgba=new Uint8ClampedArray(W*H*4).fill(255);
        for(let i=0;i<bits.length;i++) if(bits[i]==='1') rgba.fill(0,i*4,i*4+3);
        decoded=jsQR(rgba,W,H)?.data;
      }
      if(decoded!==value) failures.push([id,size,light,kind,value,decoded]);else read++;
    }
  }
  assert.equal(failures.length,0,JSON.stringify(failures.slice(0,12)));
  assert.equal(renders,stock.length*2*120);assert.equal(read,stock.length*2*12);
  console.log(`Creative: ${renders} clean rasters, ${read} QR and Code 128 decodes.`);
}

async function checkLibrary(p) {
  const tap=s=>p.locator(s).click(),draft=()=>p.evaluate(()=>JSON.parse(PawAndroid.read()).cfg.design.items);
  const commit=async()=>{await saveBoard(p);return draft();};
  const ids=()=>p.locator('#templates button').evaluateAll(els=>els.map(e=>e.dataset.template));
  const catalog=await p.evaluate(()=>PawPresets.catalog);
  assert.equal(catalog.length,120);
  assert.equal(new Set(catalog.map(t=>t.id)).size,120);
  assert.equal(new Set(catalog.map(t=>t.name)).size,120);
  assert.equal(new Set(catalog.filter(t=>t.layout).map(t=>t.layout)).size,44);
  await tap('[data-tab=styles]');
  assert.equal(await p.locator('#builtinLibrary [data-theme]').count(),12);
  const pages=[];
  for(let i=0;i<10;i++) {
    pages.push(...await ids());
    if(i<9) await tap('#storyPages button:last-child');
  }
  assert.deepEqual(pages.sort(),catalog.map(t=>t.id).sort());
  assert.ok(await p.isDisabled('#storyPages button:last-child'));
  await tap('#builtinLibrary [data-theme=萌宠局]');
  assert.equal((await ids()).length,12);
  await p.fill('#storySearch',' 猫店长   质检员 ');assert.deepEqual(await ids(),['meow']);
  await tap('#storyLucky');assert.equal(await p.innerText('#sheetTitle'),'猫咪上岗证');
  assert.ok(await p.isHidden('#anotherStory'));await tap('#close');
  await p.fill('#storySearch','票根');assert.deepEqual(await ids(),[]);
  assert.ok(await p.isDisabled('#storyLucky'));await tap('#builtinLibrary .story-count button');
  await p.fill('#storySearch','票根');assert.ok((await ids()).includes('away'));
  await tap('#storyLucky');const first=await p.innerText('#sheetTitle');
  await tap('#anotherStory');assert.notEqual(await p.innerText('#sheetTitle'),first);
  await tap('#close');await tap('#builtinLibrary .story-count button');assert.deepEqual(await draft(),[]);

  await tap('#templates [data-template=meow]');await tap('#takeApart');
  assert.ok(await p.isDisabled('#insertParts'));await tap('#decorOnly');
  assert.deepEqual(await p.locator('#partsList [data-part]').evaluateAll(els=>els.filter(b=>
    (b.getAttribute('aria-pressed')==='true')===['icon','text','bar','qr'].includes(b.dataset.kind)).map(b=>b.dataset.kind)),[]);
  await tap('#allParts');await tap('#allParts');assert.ok(await p.isDisabled('#insertParts'));
  for(const [width,height] of [[320,539],[680,320],[580,280],[393,820]]) {
    await p.setViewportSize({width,height});
    assert.ok(await p.evaluate(()=>{
      const q=s=>document.querySelector(s),box=s=>q(s).getBoundingClientRect(),sheet=q('.sheet');
      sheet.scrollTop=sheet.scrollHeight;
      const last=box('#partsList .part-grid:last-child button:last-child');
      return sheet.scrollWidth<=sheet.clientWidth&&Math.abs(box('.sheetHead').bottom-box('.part-head').top)<1&&
        box('#changeStory').width>0&&last.top>=box('#insertParts').bottom&&last.bottom<=innerHeight+1;
    }),`${width} × ${height}`);
  }
  await tap('#changeStory');await p.fill('#partsSearch','猫店长');await tap('#partTemplates [data-template=meow]');
  await tap('#partsList [data-kind=icon]');await tap('#insertParts');
  assert.deepEqual(await draft(),[]);
  const [cat]=await commit();assert.equal(cat.icon,'boss');assert.ok(!cat.group);
  assert.equal(await p.getAttribute('.icon-groups [aria-pressed=true]','data-icons'),'萌友');
  await tap('#undo');await tap('#redo');
  await tap('[data-tab=styles]');await tap('#templates [data-template=moonbun]');await tap('#useStory');
  await tap('#cancel');await tap('[data-tab=edit]');assert.deepEqual(await commit(),[cat]);
  await tap('[data-tab=styles]');
  await tap('#templates [data-template=moonbun]');await tap('#takeApart');
  await tap('#partsList [data-kind=bar]');await tap('#insertParts');assert.equal((await commit()).length,2);
  await tap('#undo');assert.deepEqual(await commit(),[cat]);await tap('#redo');
  await p.fill('#prop-value','9001');await p.locator('#prop-value').blur();
  await tap('[data-tab=styles]');await tap('#templates [data-template=moonbun]');await tap('#takeApart');
  // Select in reverse stacking order. Only the new pair should share its content.
  await tap('#partsList [data-kind=text][aria-label*="0815"]');await tap('#partsList [data-kind=bar]');
  await tap('#insertParts');const batch=await commit();
  assert.deepEqual(batch.slice(1).map(e=>[e.kind,e.bind,e.value]),[
    ['bar','包裹号','9001'],['bar','包裹号 2','0815'],['text','包裹号 2','0815']]);
  assert.ok(batch[2].group&&batch[2].group===batch[3].group);
  await tap('[data-tool=ungroup]');await p.fill('#prop-value','1201');await p.locator('#prop-value').blur();
  assert.deepEqual((await commit()).slice(1).map(e=>e.value),['9001','1201','1201']);
  await tap('#undo');await tap('#undo');assert.deepEqual(await commit(),batch);
  await tap('#undo');assert.deepEqual(await commit(),batch.slice(0,2));await tap('#redo');assert.deepEqual(await commit(),batch);
  await p.reload();await start(p);assert.deepEqual(await draft(),batch);
  await tap('[data-tab=edit]');await tap('[data-tool=text]');await tap('[data-tab=styles]');
  await tap('#blankCanvas');await tap('#yes');assert.deepEqual(await draft(),batch);
  assert.deepEqual(await commit(),[]);assert.equal(await p.innerText('#boardCount'),'1');
  console.log('Creative: pagination, filters, surprise, compact screens, group history and binding isolation.');
}

async function checkParts(p) {
  for(const [w,h] of [[48,30],[30,60]]) {
    if(w!==48) {
      await p.click('#size');await p.fill('#w',String(w));await p.fill('#h',String(h));await p.click('#applySize');
      await saveBoard(p);
    }
    const result=await p.evaluate(([w,h])=>{
      const q=s=>document.querySelector(s),tap=s=>q(s).click();
      const different=(a,b)=>JSON.stringify(a)!==JSON.stringify(b);
      const all=new Set(),issues=[];
      let layers=0;
      for(const {id,theme,name} of PawPresets.catalog) {
        tap('[data-tool=parts]');tap(`#partsGallery [data-theme="${theme}"]`);
        tap(`#partTemplates [data-template="${id}"]`);
        const d=PawPresets.make(id,w,h),tiles=[...document.querySelectorAll('#partsList [data-part]')];
        if(q('#partTitle').textContent!==name||q('#partsPaper').width!==w*8||q('#partsPaper').height!==h*8||
          tiles.length!==d.items.length||new Set(tiles.map(b=>b.dataset.part)).size!==d.items.length) issues.push([id,'picker']);
        for(const tile of tiles) {
          const e=d.items[+tile.dataset.part],cv=tile.querySelector('canvas');
          const px=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data;
          if(tile.dataset.kind!==e.kind||cv.width!==e.w||cv.height!==e.h||!px.includes(0)) issues.push([id,tile.dataset.part,'thumb']);
          if(e.kind==='icon') all.add(e.icon);
          layers++;
        }
        tap('#allParts');tap('#insertParts');const doc=commitParts(),groups=new Set(doc.items.map(e=>e.group));
        if(groups.size!==1||!doc.items[0].group) issues.push([id,'group']);
        for(const e of doc.items) delete e.group;
        if(different(doc,d)) issues.push([id,'placement']);
        tap('#undo');if(commitParts().items.length) throw Error(id+' undo');
      }
      return {layers,issues,icons:all.size};
    },[w,h]);
    assert.deepEqual(result.issues,[]);assert.ok(result.layers>1400);
    console.log(`Creative: ${w} × ${h} mm, ${result.layers} individual tiles, ${result.icons} icons, 120 grouped inserts and undos.`);
  }
  await p.evaluate(()=>{
    const q=s=>document.querySelector(s),tap=s=>q(s).click();
    const keys=Object.keys(PawArt.icons),groups=Object.entries(PawArt.groups);
    if(keys.length!==80||new Set(groups.flatMap(([,list])=>list)).size!==80) throw Error('icon catalogue');
    for(const [group,list] of groups) for(const key of list) {
      tap(`[data-icons="${group}"]`);tap(`.d-icons [data-tool="${key}"]`);
      if(commitParts().items[0]?.icon!==key||!PawArt.icons[key]) throw Error('add '+key);
      tap('#undo');if(commitParts().items.length) throw Error('undo '+key);
    }
    tap('.d-icons [data-tool=cat]');
    for(const [group,list] of groups) for(const key of list) {
      tap(`[data-icons="${group}"]`);tap(`.d-icons [data-tool="${key}"]`);
      if(commitParts().items[0]?.icon!==key) throw Error('replace '+key);
    }
    const db=JSON.parse(PawAndroid.read());
    db.cfg.design.items=Array(79).fill(db.cfg.design.items[0]);
    db.boards.find(b=>b.id===db.printId).cfg=db.cfg;PawAndroid.save(JSON.stringify(db));
  });
  await p.reload();await start(p);await p.click('[data-tab=edit]');
  await p.click('[data-tool=parts]');await p.click('#partTemplates [data-template=meow]');
  await p.click('#partsList .part-group button');await p.click('#insertParts');
  assert.ok(await p.isVisible('#storyParts'));assert.match(await p.innerText('#toast'),/还能加入 1 层/);
  await p.click('#partsList .part-group button');await p.click('#partsList [data-kind=icon]');await p.click('#insertParts');
  const count=()=>p.evaluate(()=>JSON.parse(PawAndroid.read()).cfg.design.items.length);
  assert.equal(await count(),79);await saveBoard(p);assert.equal(await count(),80);
  await p.click('#undo');await saveBoard(p);assert.equal(await count(),79);
  console.log('Creative: add/replace 80 icons; capacity overflow is atomic.');
}

(async()=>{
  const browser=await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    const p=await browser.newPage({viewport:{width:393,height:820},isMobile:true,hasTouch:true});
    const errors=[];
    p.setDefaultTimeout(6000);p.on('pageerror',err=>errors.push(err.message));
    p.on('request',r=>{if(/^https?:/.test(r.url())) errors.push('Unexpected network access');});
    await p.addInitScript(()=>{
      window.PawAndroid={read:()=>localStorage.getItem('db')||'{}',save:s=>{localStorage.setItem('db',s);return true;},post:()=>{}};
      // The exhaustive in-page loops use the same two-step save as the UI checks.
      window.commitParts=()=>{
        const el=id=>document.getElementById(id);
        el('save').click();
        if(el('workspaceSave').hidden||el('saveConfirm').disabled) throw Error('expected a modified board');
        el('saveConfirm').click();
        if(!el('backdrop').hidden||el('save').classList.contains('dirty')) throw Error('save failed');
        return JSON.parse(PawAndroid.read()).cfg.design;
      };
    });
    await p.goto(pathToFileURL(path.resolve(__dirname,'../app/src/main/assets/index.html')).href);
    await start(p);
    await checkLibrary(p);await checkParts(p);await checkPaper(p);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
