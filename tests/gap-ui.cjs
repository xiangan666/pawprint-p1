'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {jpegjs}=require('playwright-core/lib/utilsBundle');
const {photo}=require('./gap.cjs');
const {start,saveBoard}=require('./legacy-helpers.cjs');

// Send real JPEG bytes through the native bridge; no mock for image decoding,
// detection, painting, or the shelf transaction.
const jpeg=options=>jpegjs.encode(photo(options).frame,88).data.toString('base64');
const valid=jpeg({gap:2.37,h:25.5,angle:15,tiltX:.05,tiltY:-.12,ink:true,blur:true});
const url=pathToFileURL(path.resolve(__dirname,'../app/src/main/assets/index.html')).href;
async function run(browser) {
  const page=await browser.newPage({viewport:{width:320,height:640},hasTouch:true,isMobile:true,reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(6000);
  await page.addInitScript(()=>{
    window.calls=[]; window.fail=false; window.writes=0;
    window.PawAndroid={
      post:raw=>calls.push(JSON.parse(raw)),
      read:()=>JSON.stringify({autoUpdates:false,label:{title:'P1'},cfg:{gap100:193,offsetX:1.25,contentScale:.95,
        alignedWith:'48x30:-4:2:384:240'},profiles:{'48x30':{x:-4,y:2,pw:384,ph:240}}}),
      shelfGet:key=>localStorage.getItem(key)||'',
      shelfPut:(key,value)=>{if(fail) return false; writes++; localStorage.setItem(key,value);return true;},
      shelfRemove:key=>localStorage.removeItem(key)
    };
    window.hide=hidden=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
      document.dispatchEvent(new Event('visibilitychange'));
    };
    const now=Date.now;window.later=0;Date.now=()=>now()+later;
  });
  const tap=id=>page.locator('#'+id).tap();
  const db=()=>page.evaluate(()=>JSON.parse(PawAndroid.shelfGet('root')));
  const bridge=evt=>page.evaluate(evt=>pawEvent(evt),evt);
  const state=session=>bridge({type:'state',session,name:'P1',status:'ready'});
  const send=(request,jpeg=valid,error='')=>bridge({type:'gapPhoto',request,jpeg,error});
  const pick=async(value='25.5')=>{
    await page.fill('#gapHeight',value); await tap('gapChoose');
    const req=await page.evaluate(()=>calls.at(-1));
    assert.equal(req.action,'pickGap'); assert.ok(Number.isSafeInteger(req.request)&&req.request>0);
    return req.request;
  };
  const review=async()=>{
    await page.waitForSelector('#gapReview:visible, #gapStatus.problem:visible');
    assert.ok(await page.isVisible('#gapReview'),await page.innerText('#gapStatus'));
    assert.equal(await page.locator('#gapSamples li').count(),2);
    assert.match(await page.innerText('#gapConsistency'),/3 张.*2 条.*一致.*最大差/);
    assert.match(await page.innerText('#gapStatus'),/25\.5 mm/);
    assert.ok(await page.isEnabled('#gapApply'));
  };
  const cleared=async()=>{
    assert.deepEqual(await page.evaluate(()=>[gapPhoto.width,gapPhoto.height,gapFile.value,gapSamples.childElementCount,
      gapSuggestion.textContent,gapReview.hidden,gapApply.disabled]),[1,1,'',0,'',true,true]);
  };
  const noOverflow=async()=>{
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.sheet,.gap-row,#gapPanel,#gapPanel button')]
      .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.id||el.className)),[]);
  };
  await page.goto(url,{waitUntil:'networkidle'});
  await start(page);
  assert.deepEqual(errors,[]);
  assert.match(await page.locator('footer').ariaSnapshot(),/设置/);
  const startupWrites=await page.evaluate(()=>writes);assert.ok(startupWrites>0);
  await state(7); await tap('settingsOpen'); await tap('toPaper'); await tap('gapOpen');
  assert.match(await page.locator('#gapPanel').ariaSnapshot(),/单张实测/);
  const original=await db();
  assert.equal(original.cfg.gap100,193); assert.equal(original.cfg.offsetX,1.25);
  assert.equal(await page.inputValue('#gapHeight'),'');
  await noOverflow();
  for(const value of ['','19.99','60.01','3e1','NaN']) {
    await page.fill('#gapHeight',value); await tap('gapChoose');
    assert.match(await page.innerText('#gapStatus'),/20–60/);
  }
  assert.equal(await page.evaluate(()=>calls.some(x=>x.action==='pickGap')),false);
  const cancelled=await pick('20'); await send(cancelled,'','已取消选图'); await send(cancelled);
  assert.match(await page.innerText('#gapStatus'),/取消/); await cleared();
  const old=await pick('60'); await tap('close'); await tap('gapOpen');
  const first=await pick(); assert.notEqual(old,first);
  await send(old); await bridge({type:'calibrationPhoto',request:first,jpeg:valid}); await cleared();
  await page.evaluate(()=>hide(true)); await send(first); await cleared();
  await page.evaluate(()=>hide(false)); await review(); await noOverflow();
  await send(first,'','重复回包'); await review();
  const gap100=Math.round(Number((await page.innerText('#gapSuggestion')).match(/\d+\.\d{2}/)[0])*100);
  assert.ok(Math.abs(237-gap100)<=3,gap100);
  assert.ok(await page.evaluate(()=>{
    const data=gapPhoto.getContext('2d').getImageData(0,0,gapPhoto.width,gapPhoto.height).data;
    let green=0,pink=0;
    for(let i=0;i<data.length;i+=4) {
      if(data[i+1]-data[i]>90) green++;
      if(data[i]-data[i+1]>90) pink++;
    }
    return green>500&&pink>500;
  }),'missing box or sample overlay');
  assert.deepEqual(await db(),original);
  assert.equal(await page.evaluate(()=>writes),startupWrites,'review must not write the shelf');
  await tap('gapApply'); await cleared();
  const cfg={...original.cfg,gap100};
  const expected={...original,cfg,boards:original.boards.map(b=>b.id===original.printId?{...b,cfg}:b)};
  assert.deepEqual(await db(),expected);
  await page.reload(); await start(page); await state(7); await tap('settingsOpen'); await tap('toPaper');
  assert.equal(await page.inputValue('#gap100'),(gap100/100).toFixed(2));
  await tap('gapOpen');
  for(const bad of ['not-an-image',jpeg({gap:0,cutLine:.5,scale:8}),jpeg({count:2}),jpeg({gap:[1,2]}),jpeg({gap:12})]) {
    await send(await pick('30'),bad); await page.waitForSelector('#gapStatus.problem');
    await cleared(); assert.deepEqual(await db(),expected);
  }
  const next=await pick(); await page.evaluate(()=>{hide(true); hide(false);});
  await send(next); await review(); await tap('gapAgain'); await cleared();
  await send(await pick('30'),jpeg({gap:3.5,scale:8})); await page.waitForSelector('#gapReview:visible');
  await page.evaluate(()=>{window.fail=true;}); await tap('gapApply'); await cleared();
  assert.match(await page.innerText('#gapStatus'),/未保存/);
  assert.deepEqual(await db(),expected); await tap('close');
  const manual=async(value,stored)=>{
    await page.fill('#gap100',value); await page.press('#gap100','Enter');
    assert.equal(await page.inputValue('#gap100'),(stored/100).toFixed(2));
    assert.equal((await db()).cfg.gap100,stored);
  };
  await manual('8.13',gap100); await page.evaluate(()=>{window.fail=false;});
  await tap('settingsBack'); await tap('toQuality'); await tap('light'); await tap('light');
  await tap('settingsBack'); await tap('toPaper');
  assert.deepEqual(await db(),expected,'a later write must not persist a failed measurement');
  await tap('gapOpen');
  await send(await pick()); await review(); await page.evaluate(()=>hide(true)); await cleared();
  await page.evaluate(()=>hide(false));
  const lateResume=await pick(); await page.evaluate(()=>hide(true)); await send(lateResume);
  await page.evaluate(()=>{later+=3000;hide(false);}); await cleared();
  assert.match(await page.innerText('#gapStatus'),/页面已离开/);
  const pending=await pick(); await state(8); await send(pending); await cleared();
  await send(await pick()); await review(); await state(9); await cleared();
  const expired=await pick(); await page.evaluate(()=>{later+=125000;}); await send(expired);
  assert.match(await page.innerText('#gapStatus'),/过期/); await cleared();
  await send(await pick()); await review(); await page.evaluate(()=>{later+=125000;}); await tap('gapApply');
  assert.match(await page.innerText('#gapStatus'),/过期/); await cleared();
  const stale=await pick();
  await page.evaluate(evt=>{pawEvent(evt);pawBack();},{type:'gapPhoto',request:stale,jpeg:valid});
  await tap('gapOpen'); await cleared();
  await send(await pick()); await review(); await page.evaluate(()=>window.dispatchEvent(new Event('pagehide'))); await cleared();
  await tap('gapOpen'); await send(await pick()); await review();
  await page.evaluate(()=>document.getElementById('paperSettings').click()); await cleared();
  assert.deepEqual(await db(),expected);
  await page.fill('#w','40'); await tap('applySize'); assert.deepEqual(await db(),expected);
  await saveBoard(page);
  const resized=await db();
  assert.deepEqual([resized.cfg.w,resized.cfg.gap100],[40,gap100]);
  await page.locator('[data-tool=text]').tap(); await page.fill('#prop-value','尚未发布');
  await page.locator('#prop-value').blur(); await tap('settingsOpen');
  await tap('toQuality'); await page.fill('#density','9');await tap('settingsBack'); await tap('toPaper');
  for(const s of ['','-0.1','10.01','1.234','1e0','NaN','+0','12']) await manual(s,gap100);
  await manual('0',0); await manual('10.00',1000); await manual('0.01',1); await manual('2.39',239);
  const settings=await db();
  assert.deepEqual([settings.cfg.density,settings.cfg.gap100],[9,239]);
  assert.deepEqual(settings.cfg.design,resized.cfg.design);
  assert.deepEqual(settings.boards.find(b=>b.id===settings.printId).cfg,settings.cfg);
  await page.locator('[data-tab=edit]').tap(); assert.equal(await page.inputValue('#prop-value'),'尚未发布');
  await saveBoard(page); assert.equal((await db()).cfg.design.items.at(-1).value,'尚未发布');
  assert.equal(await page.evaluate(()=>calls.some(x=>['pickCalibration','calibrationPrint','print'].includes(x.action))),false);
  assert.deepEqual(errors,[]);
  console.log(`Gap UI: JPEG -> ${gap100}/100 mm; review, exact persistence, rollback, invalid input, cancellation, lifecycle, device/paper, A/B isolation: OK`);
}
(async()=>{
  const browser=await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']});
  try {await run(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
