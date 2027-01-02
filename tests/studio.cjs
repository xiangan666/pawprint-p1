const {chromium}=require('playwright');
const jsQR=require('jsqr');
const {Code128Reader, BitArray}=require('@zxing/library');
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const calibration=require('./calibration.cjs');
const {checkStrokes}=require('./strokes.cjs');
const {start,saveBoard}=require('./legacy-helpers.cjs');

function decode(raw,W,H,template) {
  if(template==='bar') {
    const line=new BitArray(W);
    for(let x=0;x<W;x++) if(raw[Math.floor(H*.66)*W+x]==='1') line.set(x);
    return new Code128Reader().decodeRow(0,line).getText();
  }
  const rgba=new Uint8ClampedArray(raw.length*4).fill(255);
  for(let i=0;i<raw.length;i++) if(raw[i]==='1') rgba.fill(0,i*4,i*4+3);
  return jsQR(rgba,W,H)?.data;
}

async function checkNavigation(page,tap) {
  const tabs=['edit','styles','print','shelf','settings'];
  assert.deepEqual(await page.locator('#tabs [data-tab]').evaluateAll(nodes=>nodes.map(n=>n.dataset.tab)),tabs);
  for(const [width,height] of [[320,640],[360,720],[393,852],[428,870],[850,460],[1152,780]]) {
    await page.setViewportSize({width,height});
    for(const tab of tabs) {
      const key=`${width}×${height} ${tab}`;
      // Tapping an active destination must not toggle back to the canvas.
      for(let i=0;i<2;i++) {
        await tap(`[data-tab=${tab}]`);
        assert.deepEqual(await page.locator('[data-page]:visible').evaluateAll(nodes=>nodes.map(n=>n.dataset.page)),[tab],key);
        assert.deepEqual(await page.locator('#tabs [aria-current=page]').evaluateAll(nodes=>nodes.map(n=>n.dataset.tab)),[tab],key);
      }
      // Short screens scroll inside the panel, never behind the navigation bar.
      if(tab==='print') await page.locator('#print').scrollIntoViewIfNeeded();
      const overflow=await page.evaluate(tab=>{
        const page=document.querySelector(`[data-page=${tab}]`),footer=document.querySelector('footer').getBoundingClientRect();
        const issues=[];
        for(const node of [document.documentElement,document.body,page,page.querySelector('.panel-body, #inspector')]) {
          if(node.scrollWidth>node.clientWidth+1) issues.push(node.id||node.className||node.tagName);
        }
        for(const btn of document.querySelectorAll('#tabs [data-tab]')) {
          const b=btn.getBoundingClientRect();
          if(!b.width||!b.height||b.left<0||b.right>innerWidth||b.top<0||b.bottom>innerHeight||
             !btn.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))) issues.push(btn.dataset.tab);
        }
        if(page.getBoundingClientRect().bottom>footer.top+1) issues.push('footer');
        if(tab==='print') {
          const b=document.querySelector('#print').getBoundingClientRect();
          if(!b.height||b.top<page.querySelector('.panel-body').getBoundingClientRect().top-1||b.bottom>footer.top+1) issues.push('print');
        }
        return issues;
      },tab);
      assert.deepEqual(overflow,[],key);
    }
  }
  await page.setViewportSize({width:393,height:875});
  console.log('6 viewports × 5 destinations: visible pages, current tab, hit targets and bounds: OK');
}

async function test(browser) {
  const errors=[];
  const page=await browser.newPage({viewport:{width:393,height:875},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  page.setDefaultTimeout(5000);
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',m=>{if(m.type()==='error') errors.push(m.text());});
  page.on('request',r=>{if(/^https?:/.test(r.url())) errors.push('Unexpected network access');});
  await page.addInitScript(()=>{
    window.calls=[];
    // Stock raster tests must not depend on a draft or on migrated storage.
    window.fixture=Object.freeze({name:'无线机械键盘',number:'ZC-2026-001',dept:'设计部',owner:'林小满',place:'A 座 302',title:'固定资产',code:''});
    window.PawAndroid={read:()=>localStorage.getItem('db')||'{}',
      save:s=>{localStorage.setItem('db',s);return true;},post:s=>calls.push(JSON.parse(s))};
  });
  await page.goto(pathToFileURL(path.resolve(__dirname,'../app/src/main/assets/index.html')).href);
  const tap=selector=>page.locator(selector).click();
  const notify=evt=>page.evaluate(e=>window.pawEvent(e),evt);
  const calls=action=>page.evaluate(a=>window.calls.filter(c=>c.action===a),action);
  const screen=async name=>{
    if(!process.env.SCREENSHOTS) return;
    await page.locator('#toast').waitFor({state:'hidden'});
    await page.screenshot({animations:'disabled',path:path.join(process.env.SCREENSHOTS,name+'.png')});
  };
  const snap=()=>page.evaluate(()=>document.querySelector('#label').toDataURL().split(',')[1]);
  assert.deepEqual(errors,[]);
  assert.equal(await page.evaluate(()=>{const ids=[...document.querySelectorAll('[id]')].map(e=>e.id);return ids.length===new Set(ids).size;}),true);
  await start(page); await tap('[data-tab=edit]');
  assert.equal(await page.locator('#warning').isVisible(),false);
  const db=()=>page.evaluate(()=>JSON.parse(PawAndroid.read()));
  const preset=c=>[c.qualityVersion,c.light,c.density,c.speed];
  const editItem=async(kind,value)=>{
    await tap('[data-tab=edit]');
    const {items}=(await db()).cfg.design;
    const i=items.findIndex(e=>e.kind===kind&&!e.hidden&&(value===undefined||e.value===value));
    assert.notEqual(i,-1,`${kind} ${value}`);
    await tap('[data-pane=layers]'); await tap(`[data-layer="${i}"] [data-tool=select]`); await tap('[data-pane=props]');
    assert.equal(await page.inputValue('#prop-value'),items[i].value);
  };
  const setValue=async value=>{await page.fill('#prop-value',value); await page.locator('#prop-value').blur();};
  const initial=await db();
  assert.deepEqual(preset(initial.cfg),[1,false,8,1]);
  assert.deepEqual(initial.cfg.design.items,[]);
  assert.ok(await page.isVisible('#emptyBoard'));
  await tap('[data-tab=print]'); await tap('#print');
  assert.equal((await calls('scan')).length,0); assert.match(await page.innerText('#warning'),/可打印/);
  await tap('[data-tab=styles]');
  assert.equal(await page.locator('.panel:visible').count(),1);
  assert.equal(await page.locator('#templates [data-template]:visible').count(),12);
  await screen('templates');
  await tap('#builtinLibrary [data-theme=日常]');
  assert.equal(await page.locator('#templates [data-template]:visible').count(),8);
  await tap('#builtinLibrary [data-theme=经典]');
  assert.deepEqual(await page.locator('#templates [data-template]:visible').evaluateAll(nodes=>nodes.map(n=>n.dataset.template).sort()),
    ['bar','cat','grid','minimal']);
  await tap('#templates [data-template=grid]');await tap('#useStory');
  assert.deepEqual(await db(),initial); await saveBoard(page);
  await editItem('text','固定资产'); await setValue('网络设备');
  await tap('[data-tab=styles]'); await tap('#templates [data-template=cat]'); await tap('#useStory'); await tap('#cancel');
  await tap('[data-tab=edit]'); await saveBoard(page);
  await editItem('text','网络设备');
  await setValue('待替换');
  await tap('[data-tab=styles]'); await tap('#templates [data-template=cat]'); await tap('#useStory'); await tap('#yes');
  await saveBoard(page);
  await editItem('text','固定资产'); await setValue('资产铭牌');
  await tap('[data-pane=add]'); await screen('editor');
  await saveBoard(page);
  await tap('[data-tab=print]');
  assert.equal(await page.innerText('#print span'),'确认打印');
  assert.equal(await page.innerText('#printStock'),'48 × 30 mm');
  await screen('print');
  await tap('#printOptions'); assert.ok(await page.isVisible('#settings'));
  for(const id of ['toQuality','toAI']) assert(await page.isVisible('#settingsHome #'+id));
  assert.equal(await page.locator('#toUbuntu').count(),0);
  await tap('#settingsPreview'); assert.ok(await page.isVisible('#printPage'));
  await checkNavigation(page,tap);
  assert.ok((await db()).cfg.design.items.some(e=>e.kind==='text'&&e.value==='资产铭牌'));
  await screen('settings');
  await calibration.checkPhotos(page);
  await calibration.checkLayout(page,decode);
  await checkStrokes(page,decode);

  // Decode the complete image, including borders and text, not an isolated QR matrix.
  let decoded=0;
  const peaks=[];
  for (const [w,h] of [[48,30],[40,30],[40,25],[30,20],[48,40],[40,40],[30,60],[48,20]]) {
    for (const template of ['cat','grid','bar','minimal']) for (const light of [false,true]) {
      const {error,raw}=await page.evaluate(({w,h,template,light})=>{
        const c=document.createElement('canvas');
        const info=PawLabel.render(c,window.fixture,{w,h,template,light,contentScale:1});
        const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
        let mono='';
        for(let i=0;i<pixels.length;i+=4){
          if(![0,255].includes(pixels[i])||pixels[i+1]!==pixels[i]||pixels[i+2]!==pixels[i]||pixels[i+3]!==255) throw Error('not mono');
          mono+=pixels[i]?'0':'1';
        }
        return {error:info.error,raw:mono};
      },{w,h,template,light});
      const W=w*8,H=h*8, key=`${template} ${w}×${h}`;
      if (w===48 && h===30 && template==='cat') {
        let max=0;
        for(let y=0;y<H;y++) max=Math.max(max,raw.slice(y*W,(y+1)*W).split('1').length-1);
        peaks.push(max);
      }
      assert.equal(error,'',key+': '+error); assert.equal(raw.length,W*H);
      assert.equal(decode(raw,W,H,template),'ZC-2026-001',key); decoded++;
    }
  }
  console.log(`${decoded} full monochrome labels decoded with jsQR and ZXing: OK`);
  console.log('Sample 48x30 peak black dots per row (standard, light):',peaks);
  assert.ok(peaks[1]<=peaks[0] && peaks[0]<245);
  for (const template of ['cat','grid','bar','minimal']) for (const [contentScale,offsetX,offsetY] of [[1.05,1,-1],[.95,-1,1]]) {
    const transformed=await page.evaluate(({template,contentScale,offsetX,offsetY})=>{
      const c=document.createElement('canvas');
      PawLabel.render(c,window.fixture,{w:48,h:30,template,light:true,contentScale,offsetX,offsetY});
      const W=c.width,H=c.height,data=c.getContext('2d').getImageData(0,0,W,H).data;
      return {W,H,rgba:Array.from(data)};
    },{template,contentScale,offsetX,offsetY});
    assert.deepEqual([transformed.W,transformed.H],[384,240]);
    if (template==='bar') {
      const reader=new Code128Reader(); let found=false;
      for(let y=100;y<220&&!found;y++) {
        const row=new BitArray(transformed.W);
        for(let x=0;x<transformed.W;x++) if(transformed.rgba[(y*transformed.W+x)*4]===0) row.set(x);
        try { found=reader.decodeRow(y,row).getText()==='ZC-2026-001'; } catch {}
      }
      assert.ok(found,`${template} ${contentScale}`);
    } else {
      assert.equal(jsQR(Uint8ClampedArray.from(transformed.rgba),transformed.W,transformed.H)?.data,'ZC-2026-001',`${template} ${contentScale} ${offsetX},${offsetY}`);
    }
  }
  const margins=await page.evaluate(()=>{const c=document.createElement('canvas');PawLabel.render(c,window.fixture,{w:48,h:30,template:'cat',light:true});const p=c.getContext('2d').getImageData(0,0,384,240).data;let xs=[],ys=[];for(let y=0;y<240;y++)for(let x=0;x<384;x++)if(p[(y*384+x)*4]===0){xs.push(x);ys.push(y)}return [Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys)]});
  assert.ok(margins[0]>0&&margins[1]<383&&margins[2]>0&&margins[3]<239);
  await tap('[data-tab=settings]'); await tap('#toPaper');
  await page.locator('#contentScale').fill('120');
  await page.locator('#offsetX').fill('123456.75');
  await page.locator('#offsetY').fill('-98765.25');
  assert.equal(await page.inputValue('#contentScale'),'120');
  assert.equal(await page.inputValue('#offsetX'),'123456.75');
  assert.equal(await page.inputValue('#offsetY'),'-98765.25');
  await tap('#resetSettings'); await tap('#cancel');
  assert.equal(await page.inputValue('#offsetY'),'-98765.25');
  await tap('#resetSettings'); await tap('#yes');
  assert.equal(await page.inputValue('#contentScale'),'100');
  assert.equal(await page.inputValue('#offsetX'),'0');
  assert.equal(await page.inputValue('#offsetY'),'0');
  await editItem('qr','ZC-2026-001'); await setValue('设备-研发-003');
  await saveBoard(page);
  await tap('[data-tab=print]');
  const rgba=await page.evaluate(()=>Array.from(document.querySelector('#label').getContext('2d').getImageData(0,0,384,240).data));
  assert.equal(jsQR(Uint8ClampedArray.from(rgba),384,240)?.data,'设备-研发-003');
  await editItem('text','无线机械键盘'); await setValue('测试键盘');
  await editItem('qr','设备-研发-003'); await setValue('P1-0099'); await tap('[data-tool=advance]');
  assert.equal(await page.inputValue('#prop-value'),'P1-0100');
  const numbers=cfg=>cfg.design.items.filter(e=>e.bind==='编号').map(e=>e.value);
  await saveBoard(page);
  assert.deepEqual(numbers((await db()).cfg),['P1-0100','P1-0100']);
  await tap('#save'); await tap('#saveToShelf'); assert.equal(await page.getAttribute('#saveRecord','aria-pressed'),'true');
  await page.fill('#designName','机房设备'); await tap('#designSubmit');
  await tap('[data-tool=advance]');
  assert.deepEqual(numbers((await db()).cfg),['P1-0100','P1-0100']);
  await saveBoard(page); await page.reload(); await start(page);
  const restored=await db();
  assert.deepEqual(numbers(restored.cfg),['P1-0101','P1-0101']);
  assert.deepEqual(restored.saved.map(r=>r.name),['机房设备']);
  assert.deepEqual(numbers(restored.saved[0].cfg),['P1-0100','P1-0100']);
  await tap('#library'); await screen('shelf');
  await page.fill('#query','无匹配项'); assert.equal(await page.locator('#records .record').count(),0);
  await page.fill('#query','键盘'); await tap('#records .load'); await tap('#yes');
  assert.ok(await page.isVisible('#designer'));
  assert.deepEqual(await db(),restored); await saveBoard(page);
  assert.deepEqual(numbers((await db()).cfg),['P1-0100','P1-0100']);
  await tap('#save'); await tap('#saveToShelf'); await page.fill('#designName','不应保存'); await tap('#close');
  assert.deepEqual((await db()).saved,restored.saved);
  await tap('#library'); await tap('#records .remove'); await tap('#yes');
  assert.equal(await page.locator('#records .record').count(),0); assert.deepEqual((await db()).saved,[]);
  await tap('[data-tab=edit]');
  await tap('#size'); await page.fill('#w','49'); await tap('#applySize');
  assert.ok(await page.isVisible('#sizes')); await page.fill('#w','40'); await tap('#applySize');
  assert.equal((await db()).cfg.w,48); await saveBoard(page); assert.equal((await db()).cfg.w,40);
  await tap('[data-tab=print]');
  assert.equal(await page.locator('#label').getAttribute('width'),'320');
  await tap('#zoom'); await tap('#download'); await tap('#close');
  assert.equal((await calls('export'))[0].png,await snap());
  console.log('UTF-8, numbering, save/search/delete/restore, bounds, PNG parity: OK');

  await editItem('qr','P1-0100'); await setValue(''); await saveBoard(page); await tap('[data-tab=print]'); await tap('#print');
  assert.match(await page.innerText('#warning'),/二维码内容为空/); assert.equal((await calls('scan')).length,0);
  await editItem('qr',''); await setValue('P1-0100'); await saveBoard(page); await tap('[data-tab=print]'); await tap('#print');
  assert.equal((await calls('scan')).length,1); assert.equal((await calls('print')).length,0);
  await notify({type:'devices',items:[{name:'P1-DEMO',search:3,id:0,transport:'BLE'}],scanning:true});
  await tap('.target'); assert.deepEqual((await calls('connect'))[0],{action:'connect',id:0,search:3});
  await notify({type:'state',status:'connecting',name:'P1-DEMO'});
  await notify({type:'state',status:'ready',name:'P1-DEMO'});
  assert.equal(await page.innerText('#toast'),'已连接 P1，请在打印页确认出纸');
  assert.equal(await page.innerText('#print span'),'确认打印');
  assert.equal((await calls('print')).length,0);
  await tap('#more'); await tap('#print');
  assert.equal(await page.isDisabled('#print'),true);
  const [job]=await calls('print');
  assert.deepEqual([job.w,job.h,job.copies,job.speed,job.density,job.gap100,job.light],[40,30,2,1,8,300,false]);
  assert.equal(job.png,await snap());
  await notify({type:'state',status:'printing',name:'P1-DEMO'});
  await notify({type:'progress',copy:1});
  assert.doesNotMatch(await page.innerText('#toast'),/打印完成/);
  await notify({type:'result',ok:false,message:'缺纸'});
  assert.equal(await page.innerText('#toast'),'缺纸');
  assert.equal((await calls('print')).length,1);
  await tap('#print'); await notify({type:'result',ok:true,message:'打印完成'});
  assert.equal(await page.innerText('#toast'),'打印完成');
  await notify({type:'state',status:'offline',name:''});
  assert.equal(await page.innerText('#device'),'连接 P1');
  await notify({type:'state',status:'ready',session:3,job:0,name:'P1-DEMO'});
  await tap('#print');
  await notify({type:'state',status:'printing',session:3,job:0,name:'P1-DEMO'});
  await notify({type:'result',session:3,job:0,ok:false,message:'连接中断，请先核对出纸，避免重打'});
  await notify({type:'state',status:'offline',session:4,job:0,name:''});
  await notify({type:'result',session:3,job:0,ok:true,message:'旧任务'});
  assert.match(await page.innerText('#toast'),/核对出纸/);
  assert.ok(await page.isEnabled('#print'));
  await page.evaluate(()=>{
    const db={}; // A real 1.0.0 record has no boards or printId.
    db.label={...window.fixture,name:'测试键盘',number:'P1-0100',title:'资产铭牌'};
    db.cfg={w:40,h:30,density:15,speed:1,template:'cat',templateTitles:{grid:'网络设备'}};
    db.saved=[{label:db.label,cfg:db.cfg}]; PawAndroid.save(JSON.stringify(db));
  });
  await page.reload(); await start(page);
  const migrated=await page.evaluate(()=>JSON.parse(PawAndroid.read()));
  assert.equal(migrated.cfg.density,6); assert.equal(migrated.saved[0].cfg.density,6);
  assert.equal(migrated.label,undefined); assert.equal(migrated.saved[0].label,undefined);
  for(const cfg of [migrated.cfg,migrated.saved[0].cfg]) {
    assert.equal(cfg.template,'custom'); assert.equal(cfg.design.v,2);
    assert.deepEqual(numbers(cfg),['P1-0100','P1-0100']);
    const texts=cfg.design.items.filter(e=>e.kind==='text');
    for(const value of ['测试键盘','资产铭牌']) assert.ok(texts.some(e=>e.value===value&&!e.hidden));
    assert.ok(texts.some(e=>e.value==='网络设备'&&e.hidden),'alternate stock title must survive as an editable hidden layer');
  }
  await tap('[data-tab=settings]'); await tap('#toQuality'); await tap('#light');
  await notify({type:'state',status:'ready',name:'P1-DEMO'});
  for(const [i,density] of [10,11,15].entries()) {
    await page.locator('#density').fill(String(density));
    assert.equal((await calls('print')).length,i);
    await tap('[data-tab=print]');await tap('#print');
    assert(!await page.isVisible('#confirm'));assert.equal((await calls('print')).length,i+1);
    assert.equal((await calls('print'))[i].density,density);
    await notify({type:'result',ok:true,message:'打印完成'});
    await tap('[data-tab=settings]');await tap('#toQuality');
  }
  await tap('#light'); assert.equal(await page.inputValue('#density'),'6');
  await tap('#probe'); await tap('#cancel'); assert.equal((await calls('probe')).length,0);
  await tap('#probe'); await tap('#yes');
  assert.deepEqual(await calls('probe'),[{action:'probe',w:40,h:30}]);
  assert.ok(await page.isDisabled('#print'));
  await notify({type:'trace',text:'SDK 失败码：VolTooLow'});
  await notify({type:'result',ok:false,message:'电压过低'});
  assert.match(await page.innerText('#receipt'),/VolTooLow/);
  await tap('#logButton');
  await notify({type:'logs',enabled:true,text:'[模拟] SDK 失败码：VolTooLow'});
  await tap('#exportLogs'); await tap('#recordLog');
  assert.deepEqual(await calls('record'),[{action:'record',enabled:false}]);
  assert.deepEqual(await calls('exportLogs'),[{action:'exportLogs'}]);
  await tap('#clearLogs'); await tap('#cancel'); assert.equal((await calls('clearLogs')).length,0);
  await tap('#clearLogs'); await tap('#yes'); assert.equal((await calls('clearLogs')).length,1);
  await tap('#close');
  assert.equal((await calls('probe')).length,1); assert.equal((await calls('print')).length,3);
  console.log('v1.0.0 migration, gentle mode, native test, receipt and log commands: OK');
  await page.evaluate(()=>{
    const db={};
    db.label={...window.fixture,title:'原始标题'};
    db.profiles={'40x30':{x:-4,y:2,pw:319,ph:240}};
    db.cfg={w:40,h:30,light:true,density:6,speed:1,template:'grid',offsetX:.25,offsetY:-.5,
      gap100:250,contentScale:.95,alignedWith:'40x30:-4:2:319:240',templateTitles:{grid:'研发资产'}};
    db.saved=[{light:true},{light:false},{light:true,density:4,speed:2},{light:false,density:10,speed:3}]
      .map(params=>({label:db.label,cfg:{...db.cfg,...params}}));
    PawAndroid.save(JSON.stringify(db));
  });
  await page.reload(); await start(page); await tap('[data-tab=settings]'); await tap('#toQuality');
  const upgraded=await db();
  assert.deepEqual(preset(upgraded.cfg),[1,false,8,1]);
  assert.deepEqual(upgraded.saved.map(e=>preset(e.cfg)),[[1,false,8,1],[1,false,8,1],[1,true,4,2],[1,false,10,3]]);
  for(const cfg of [upgraded.cfg,...upgraded.saved.map(e=>e.cfg)]) {
    assert.ok(cfg.design.items.some(e=>e.kind==='text'&&e.value==='研发资产'&&!e.hidden));
  }
  await page.fill('#density','9'); await page.fill('#speed','3');
  await tap('#light'); assert.deepEqual(preset((await db()).cfg),[1,true,6,1]);
  await page.reload(); await start(page); await tap('[data-tab=settings]'); await tap('#toQuality');
  assert.deepEqual(preset((await db()).cfg),[1,true,6,1],'the new light preset must survive a second load');
  assert.equal(await page.getAttribute('#density','max'),'6');
  await page.fill('#density','5'); await page.fill('#speed','2'); await tap('#light');
  assert.deepEqual(preset((await db()).cfg),[1,false,9,3]);
  await tap('#light'); assert.deepEqual(preset((await db()).cfg),[1,true,5,2]);
  await tap('#recommend'); assert.match(await page.innerText('#qualitySummary'),/标准.*8.*1/);
  assert.deepEqual(await db(),upgraded,'restore must leave stock, offsets, calibration, titles and records alone');
  console.log('One-time draft and shelf upgrades, independent modes, print-only restoration: OK');
  assert.deepEqual(errors,[]);
  console.log('Simulated native events: connect, submit once, failure, success, disconnect: OK');
  await calibration.checkWorkflow({page,tap,notify,calls,screen,snap});
  assert.deepEqual(errors,[]);
}

(async()=>{
  const browser=await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']});
  try { await test(browser); } finally { await browser.close(); }
})().catch(error=>{ console.error(error); process.exitCode=1; });
