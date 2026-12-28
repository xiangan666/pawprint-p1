const {chromium}=require('playwright');
const jsQR=require('jsqr');
const {Code128Reader, BitArray}=require('@zxing/library');
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const calibration=require('./calibration.cjs');
const {checkStrokes}=require('./strokes.cjs');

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

async function test(browser) {
  const errors=[];
  const page=await browser.newPage({viewport:{width:393,height:875},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  page.setDefaultTimeout(5000);
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',m=>{if(m.type()==='error') errors.push(m.text());});
  page.on('request',r=>{if(/^https?:/.test(r.url())) errors.push('Unexpected network access');});
  await page.addInitScript(()=>{
    window.calls=[];
    window.PawAndroid={read:()=>localStorage.getItem('db')||'{}',
      save:s=>{localStorage.setItem('db',s);return true;},post:s=>calls.push(JSON.parse(s))};
  });
  await page.goto(pathToFileURL(path.resolve(__dirname,'../app/src/main/assets/index.html')).href);
  const tap=selector=>page.locator(selector).click();
  const notify=evt=>page.evaluate(e=>window.pawEvent(e),evt);
  const calls=action=>page.evaluate(a=>window.calls.filter(c=>c.action===a),action);
  const screen=async name=>{if (process.env.SCREENSHOTS) await page.screenshot({animations:'disabled',path:path.join(process.env.SCREENSHOTS,name+'.png')});};
  const snap=()=>page.evaluate(()=>document.querySelector('#label').toDataURL().split(',')[1]);
  assert.deepEqual(errors,[]);
  assert.equal(await page.evaluate(()=>{const ids=[...document.querySelectorAll('[id]')].map(e=>e.id);return ids.length===new Set(ids).size;}),true);
  assert.equal(await page.locator('#warning').isVisible(),false);
  const db=()=>page.evaluate(()=>JSON.parse(PawAndroid.read()));
  const preset=c=>[c.qualityVersion,c.light,c.density,c.speed];
  assert.deepEqual(preset((await db()).cfg),[1,false,8,1]);
  await screen('editor');
  await tap('[data-tab=styles]');
  assert.equal(await page.locator('.panel:visible').count(),1);
  assert.equal(await page.locator('#templates button:visible').count(),4);
  await tap('[data-tab=edit]');
  await page.fill('#title','资产铭牌');
  await tap('[data-tab=styles]'); await page.locator('[data-template=grid]').click();
  await tap('[data-tab=edit]');
  assert.equal(await page.inputValue('#title'),'固定资产');
  await page.fill('#title','网络设备');
  await tap('[data-tab=styles]'); await page.locator('[data-template=cat]').click();
  await screen('templates');
  await tap('[data-tab=edit]');
  assert.equal(await page.inputValue('#title'),'资产铭牌');
  await tap('#example'); await tap('#yes');
  assert.equal(await page.inputValue('#title'),'资产铭牌');
  assert.equal(await page.evaluate(()=>JSON.parse(PawAndroid.read()).cfg.templateTitles.grid),'网络设备');
  await tap('[data-tab=settings]'); await screen('settings'); await tap('[data-tab=edit]');
  for (const [width,height] of [[320,640],[360,720],[393,852],[428,870],[850,460],[1152,780]]) {
    await page.setViewportSize({width,height});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      document.getElementById('print').getBoundingClientRect().bottom<=innerHeight),`layout overflow at ${width}`);
  }
  await page.setViewportSize({width:393,height:875});
  console.log('6 viewports, 3 tabs, 4 templates: OK');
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
        const label=JSON.parse(PawAndroid.read()).label;
        const info=PawLabel.render(c,label,{w,h,template,light,contentScale:1});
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
      PawLabel.render(c,JSON.parse(PawAndroid.read()).label,{w:48,h:30,template,light:true,contentScale,offsetX,offsetY});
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
  const margins=await page.evaluate(()=>{const c=document.createElement('canvas');PawLabel.render(c,JSON.parse(PawAndroid.read()).label,{w:48,h:30,template:'cat',light:true});const p=c.getContext('2d').getImageData(0,0,384,240).data;let xs=[],ys=[];for(let y=0;y<240;y++)for(let x=0;x<384;x++)if(p[(y*384+x)*4]===0){xs.push(x);ys.push(y)}return [Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys)]});
  assert.ok(margins[0]>0&&margins[1]<383&&margins[2]>0&&margins[3]<239);
  await tap('[data-tab=settings]');
  await page.locator('#contentScale').fill('120');
  await page.locator('#offsetX').fill('123456.75');
  await page.locator('#offsetY').fill('-98765.25');
  assert.equal(await page.inputValue('#contentScale'),'120');
  assert.equal(await page.inputValue('#offsetX'),'123456.75');
  assert.equal(await page.inputValue('#offsetY'),'-98765.25');
  await tap('#resetSettings');
  assert.equal(await page.inputValue('#contentScale'),'100');
  assert.equal(await page.inputValue('#offsetX'),'0');
  assert.equal(await page.inputValue('#offsetY'),'0');
  await tap('[data-tab=edit]');
  await page.fill('#code','设备-研发-003');
  const rgba=await page.evaluate(()=>Array.from(document.querySelector('#label').getContext('2d').getImageData(0,0,384,240).data));
  assert.equal(jsQR(Uint8ClampedArray.from(rgba),384,240)?.data,'设备-研发-003');
  await page.fill('#code',''); await page.fill('#name','测试键盘');
  await page.fill('#number','P1-0099'); await tap('#advance');
  assert.equal(await page.inputValue('#number'),'P1-0100');
  await tap('#save'); await tap('#advance'); await page.reload();
  assert.equal(await page.inputValue('#number'),'P1-0101');
  await tap('#library'); await page.fill('#query','键盘'); await tap('.load'); await tap('#yes');
  assert.equal(await page.inputValue('#number'),'P1-0100');
  await tap('#save'); await tap('#cancel'); await tap('#library'); await tap('.remove'); await tap('#yes');
  assert.equal(await page.locator('.record').count(),0); await tap('#close');
  await tap('#size'); await page.fill('#w','49'); await tap('#applySize');
  assert.ok(await page.isVisible('#sizes')); await page.fill('#w','40'); await tap('#applySize');
  assert.equal(await page.locator('#label').getAttribute('width'),'320');
  await tap('#zoom'); await tap('#download'); await tap('#close');
  assert.equal((await calls('export'))[0].png,await snap());
  console.log('UTF-8, numbering, save/search/delete/restore, bounds, PNG parity: OK');

  await page.fill('#number',''); await tap('#print'); assert.equal((await calls('scan')).length,0);
  await page.fill('#number','P1-0100'); await tap('#print');
  assert.equal((await calls('scan')).length,1); assert.equal((await calls('print')).length,0);
  await notify({type:'devices',items:[{name:'P1-DEMO',search:3,id:0,transport:'BLE'}],scanning:true});
  await tap('.target'); assert.deepEqual((await calls('connect'))[0],{action:'connect',id:0,search:3});
  await notify({type:'state',status:'connecting',name:'P1-DEMO'});
  await notify({type:'state',status:'ready',name:'P1-DEMO'});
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
    const db=JSON.parse(PawAndroid.read());
    db.cfg={w:40,h:30,density:15,speed:1};
    db.saved=[{label:db.label,cfg:db.cfg}]; PawAndroid.save(JSON.stringify(db));
  });
  await page.reload();
  const migrated=await page.evaluate(()=>JSON.parse(PawAndroid.read()));
  assert.equal(migrated.cfg.density,6); assert.equal(migrated.saved[0].cfg.density,6);
  assert.equal(migrated.label.name,'测试键盘');
  await tap('[data-tab=settings]'); await tap('#light');
  await page.locator('#density').fill('15');
  await notify({type:'state',status:'ready',name:'P1-DEMO'});
  await tap('#print'); await tap('#cancel'); assert.equal((await calls('print')).length,0);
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
  assert.equal((await calls('probe')).length,1); assert.equal((await calls('print')).length,0);
  console.log('v1.0.0 migration, gentle mode, native test, receipt and log commands: OK');
  await page.evaluate(()=>{
    const db=JSON.parse(PawAndroid.read());
    db.profiles={'40x30':{x:-4,y:2,pw:319,ph:240}};
    db.cfg={w:40,h:30,light:true,density:6,speed:1,template:'grid',offsetX:.25,offsetY:-.5,
      gap100:250,contentScale:.95,alignedWith:'40x30:-4:2:319:240',templateTitles:{grid:'研发资产'}};
    db.saved=[{light:true},{light:false},{light:true,density:4,speed:2},{light:false,density:10,speed:3}]
      .map(params=>({label:db.label,cfg:{...db.cfg,...params}}));
    PawAndroid.save(JSON.stringify(db));
  });
  await page.reload(); await tap('[data-tab=settings]');
  const upgraded=await db();
  assert.deepEqual(preset(upgraded.cfg),[1,false,8,1]);
  assert.deepEqual(upgraded.saved.map(e=>preset(e.cfg)),[[1,false,8,1],[1,false,8,1],[1,true,4,2],[1,false,10,3]]);
  await page.fill('#density','9'); await page.fill('#speed','3');
  await tap('#light'); assert.deepEqual(preset((await db()).cfg),[1,true,6,1]);
  await page.reload(); await tap('[data-tab=settings]');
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
