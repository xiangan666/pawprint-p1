const {chromium}=require('playwright');
const jsQR=require('jsqr');
const {Code128Reader, BitArray}=require('@zxing/library');
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');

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
  const screen=async name=>{if (process.env.SCREENSHOTS) await page.screenshot({path:path.join(process.env.SCREENSHOTS,name+'.png')});};
  const snap=()=>page.evaluate(()=>document.querySelector('#label').toDataURL().split(',')[1]);
  assert.deepEqual(errors,[]);
  assert.equal(await page.evaluate(()=>{const ids=[...document.querySelectorAll('[id]')].map(e=>e.id);return ids.length===new Set(ids).size;}),true);
  assert.equal(await page.locator('#warning').isVisible(),false);
  await screen('editor');
  await tap('[data-tab=styles]');
  assert.equal(await page.locator('.panel:visible').count(),1);
  assert.equal(await page.locator('#templates button:visible').count(),4);
  await screen('templates');
  await tap('[data-tab=settings]'); await screen('settings'); await tap('[data-tab=edit]');
  for (const [width,height] of [[320,640],[360,720],[393,852],[428,870],[850,460],[1152,780]]) {
    await page.setViewportSize({width,height});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      document.getElementById('print').getBoundingClientRect().bottom<=innerHeight),`layout overflow at ${width}`);
  }
  await page.setViewportSize({width:393,height:875});
  console.log('6 viewports, 3 tabs, 4 templates: OK');

  // Decode the complete image, including borders and text, not an isolated QR matrix.
  let decoded=0;
  const peaks=[];
  for (const [w,h] of [[48,30],[40,30],[40,25],[30,20],[48,40],[40,40],[30,60],[48,20]]) {
    for (const template of ['cat','grid','bar','minimal']) for (const light of [false,true]) {
      const {error,raw}=await page.evaluate(({w,h,template,light})=>{
        const c=document.createElement('canvas');
        const label=JSON.parse(PawAndroid.read()).label;
        const info=PawLabel.render(c,label,{w,h,template,light});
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
      let text;
      if(template==='bar') {
        const line=new BitArray(W);
        for(let x=0;x<W;x++) if(raw[Math.floor(H*.66)*W+x]==='1')line.set(x);
        text=new Code128Reader().decodeRow(0,line).getText();
      } else {
        const rgba=new Uint8ClampedArray(raw.length*4).fill(255);
        for(let i=0;i<raw.length;i++) if(raw[i]==='1')rgba.fill(0,i*4,i*4+3);
        text=jsQR(rgba,W,H)?.data;
      }
      assert.equal(text,'ZC-2026-001',key); decoded++;
    }
  }
  console.log(`${decoded} full monochrome labels decoded with jsQR and ZXing: OK`);
  console.log('Sample 48x30 peak black dots per row (original, light):',peaks);
  assert.ok(peaks[1]<peaks[0]);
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
  assert.deepEqual([job.w,job.h,job.copies,job.speed,job.density,job.gap100,job.light],[40,30,2,1,6,300,true]);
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
  await page.evaluate(()=>{
    const db=JSON.parse(PawAndroid.read()); delete db.cfg.light; db.cfg.density=15;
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
  assert.deepEqual(errors,[]);
  console.log('Simulated native events: connect, submit once, failure, success, disconnect: OK');
}

(async()=>{
  const browser=await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']});
  try { await test(browser); } finally { await browser.close(); }
})().catch(error=>{ console.error(error); process.exitCode=1; });
