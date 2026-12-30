'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {start,saveBoard}=require('./legacy-helpers.cjs');
const url=pathToFileURL(path.resolve(__dirname,'../app/src/main/assets/index.html')).href;
const errors=[];

// A synchronous Android bridge with a separate key for every private file.
// localStorage is just the test filesystem; no device, network or real photos.
function bridge(legacy) {
  window.calls=[];window.gets=[];window.puts=[];window.fail='';
  window.PawAndroid={
    read:()=>JSON.stringify(legacy||{}),post:s=>calls.push(JSON.parse(s)),
    shelfGet:key=>{gets.push(key);return localStorage.getItem(key)??'';},
    shelfPut:(key,text)=>{
      puts.push(key);
      if(window.fail&&key.startsWith(window.fail)) return false;
      localStorage.setItem(key,text);return true;
    },shelfRemove:key=>{localStorage.removeItem(key);return true;}
  };
  window.state=()=>PawShelf(PawAndroid).read();
  window.last=action=>calls.filter(c=>c.action===action).at(-1);
}
async function open(browser,legacy,android=true) {
  const p=await browser.newPage({viewport:{width:393,height:852},hasTouch:true,isMobile:true});
  p.setDefaultTimeout(6000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',e=>{if(e.type()==='error') errors.push(e.text());});
  p.on('request',r=>{if(/^https?:/.test(r.url())) errors.push('Unexpected network request');});
  if(android) await p.addInitScript(bridge,legacy);
  await p.goto(url);assert.deepEqual(errors,[]);await start(p);
  const click=sel=>p.locator(sel).first().click();
  const pane=id=>click(`[data-pane=${id}]`),tab=id=>click(`[data-tab=${id}]`),tool=id=>click(`[data-tool=${id}]`);
  const fill=async(sel,text)=>{await p.fill(sel,text);await p.locator(sel).blur();};
  const event=e=>p.evaluate(e=>pawEvent(e),e),last=a=>p.evaluate(a=>last(a),a);
  const doc=()=>p.evaluate(()=>state().cfg.design),snap=()=>p.evaluate(()=>document.querySelector('#artboard').toDataURL());
  const names=()=>p.evaluate(()=>state().designs.map(e=>e.name));
  const layer=(i,k)=>click(`[data-layer="${i}"] [data-tool=${k}]`);
  const submit=async name=>{await fill('#designName',name);await click('#designSubmit');};
  return {p,click,tab,pane,tool,fill,event,last,doc,snap,names,layer,submit};
}
async function updates(browser) {
  const {p,tab,click,event,last}=await open(browser);
  const checks=()=>p.evaluate(()=>calls.filter(c=>c.action==='checkUpdates').length);
  assert.equal(await checks(),1);const first=await last('checkUpdates');
  assert.deepEqual(Object.keys(first).sort(),['action','request']);
  await event({type:'updates',request:first.request-1,newer:true,tag:'v9.9.9'});
  assert.ok(await p.isHidden('#newVersion'));assert.ok(await p.isDisabled('#checkUpdates'));
  await event({type:'updates',request:first.request,error:true,message:'离线'});
  assert.ok(await p.isHidden('#toast'));assert.ok(await p.isHidden('#backdrop'));
  for(const t of ['styles','print','shelf','settings']) await tab(t);
  await click('#toAbout');
  assert.equal(await checks(),1);assert.equal(await last('print'),undefined);
  assert.match(await p.innerText('.about'),/相安[\s\S]*3199912548@qq\.com/);
  assert.equal(await p.innerText('#repo'),'https://github.com/xiangan666/pawprint-p1');
  await click('#checkUpdates');const second=await last('checkUpdates');
  assert.equal(await checks(),2);
  const offer={type:'updates',request:second.request,current:'1.3.0',message:'有更新',newer:true,tag:'v1.10.2',
    name:'新版 <b>标题</b>',body:'<img src="https://example.invalid">\n新功能',available:true,size:1048576,publishedAt:'2026-12-28T10:00:00Z'};
  await event(offer);
  assert.match(await p.innerText('#viewUpdate'),/v1\.10\.2/);
  assert.ok(await p.isVisible('#updatePanel'));assert.equal(await last('downloadUpdate'),undefined);
  assert.equal(await p.textContent('#releaseNotes'),offer.body);assert.equal(await p.locator('#updatePanel img,#releaseName b').count(),0);
  assert.match(await p.innerText('#releaseMeta'),/2026.*1\.00 MiB/);
  await click('#updateLater');await click('#viewUpdate');await click('#updateNow');
  const download=await last('downloadUpdate');assert.deepEqual(download,{action:'downloadUpdate',request:second.request+1,check:second.request});
  const progress=(request,phase,message,percent=0)=>event({type:'updateProgress',request,phase,message,percent});
  await progress(download.request,'downloading','正在下载',58);assert.match(await p.innerText('#releaseStatus'),/58%/);
  await click('#close');assert.deepEqual(await last('cancelUpdate'),{action:'cancelUpdate',request:download.request});
  await click('#viewUpdate');await click('#updateNow');const retry=await last('downloadUpdate');
  await progress(download.request,'ready','过期');assert.ok(await p.isDisabled('#updateNow'));
  await progress(retry.request,'error','SHA-256 不匹配');assert.match(await p.innerText('#releaseStatus'),/不匹配/);
  await click('#updateNow');const {request}=await last('downloadUpdate');
  for(const phase of ['verifying','permission']) {await progress(request,phase,'处理中',100);assert.ok(await p.isDisabled('#updateNow'));}
  await progress(request,'ready','授权成功');assert.equal(await last('installUpdate'),undefined);await click('#updateNow');
  assert.deepEqual(await last('installUpdate'),{action:'installUpdate',request});
  await progress(request,'handedOff','等待系统确认');assert.ok(await p.isEnabled('#updateNow'));
  assert.match(await p.innerText('#releaseStatus'),/浏览器.*请勿卸载/);
  assert.equal((await last('downloadUpdate')).request,request); // never retry automatically
  await click('#updateNow');const again=await last('downloadUpdate');
  assert.ok(again.request>request);assert.equal(again.check,second.request);
  await progress(request,'error','过期');assert.ok(await p.isDisabled('#updateNow'));
  await progress(again.request,'handedOff','等待系统确认');await click('#close');
  assert.equal((await last('cancelUpdate')).request,download.request);
  await click('#checkUpdates');await event({...offer,request:(await last('checkUpdates')).request,available:false});
  assert.ok(await p.isDisabled('#updateNow'));await click('#updateBrowser');assert.deepEqual(await last('openVersions'),{action:'openVersions'});
  await click('#dismissUpdate');await click('#repo');assert.deepEqual(await last('openRepo'),{action:'openRepo'});
  await click('#autoUpdates');await p.reload();await start(p);assert.equal(await checks(),0);
  await tab('settings');await click('#toAbout');assert.ok(!await p.isChecked('#autoUpdates'));
  await click('#checkUpdates');assert.equal(await checks(),1);
  await click('#autoUpdates');
  for(let i=0;i<2;i++) {await p.reload();await start(p);assert.equal(await checks(),1);}
  await p.close();console.log('Updates: per launch, switch, single-flight, stale result, offline and explicit links: OK');
}

async function editor(browser) {
  const {p,click,tab,pane,tool,fill,event,last,doc,snap,names,layer,submit}=await open(browser);
  const commit=async()=>{await saveBoard(p);return doc();};
  await tab('edit');
  const draw=async(kind,text)=>{await pane('add');await tool(kind);await fill('#prop-value',text);};
  const locate=async(x,y,w,h)=>{
    await pane('move');
    for(const [k,n] of Object.entries({w,h,x,y})) await fill('#prop-'+k,String(n));
  };
  await draw('text','0099');await tool('share');await fill('#prop-field','座位');
  await fill('#prop-prefix','第');await fill('#prop-suffix','号');await locate(3,3,15,5);
  await draw('qr','任意二维码');assert.deepEqual((await doc()).items,[]);
  assert.equal((await commit()).items[1].value,'任意二维码');
  await p.selectOption('#prop-bind','座位');await locate(23,2,14,14);
  await draw('bar','ABC');assert.equal((await commit()).items[2].value,'ABC');
  await p.selectOption('#prop-bind','座位');await tool('advance');await fill('#prop-field','票号');
  assert.deepEqual((await commit()).items.map(e=>[e.bind,e.value]),Array(3).fill(['票号','0100']));
  assert.deepEqual(await p.evaluate(()=>state().cfg.design.items.map(PawDesign.resolve)),['第0100号','0100','0100']);
  await tool('unlink');await fill('#prop-value','5120');await locate(4,20,40,7);
  assert.deepEqual((await commit()).items.map(e=>[e.bind,e.value]),[['票号','0100'],['票号','0100'],['','5120']]);
  await tab('print');await click('#more');await event({type:'state',status:'ready',session:1,name:'P1-DEMO'});
  assert.equal(await last('print'),undefined);assert.ok(await p.isHidden('#warning'),await p.textContent('#warning'));
  await click('#print');const job=await last('print');assert.equal(job.copies,2);
  assert.equal(job.png,(await snap()).split(',')[1]);assert.ok(!('design' in job||'profiles' in job));
  await event({type:'result',ok:true,message:'已完成'});await tab('edit');
  assert.equal(await p.inputValue('#prop-w'),'40');
  const at=async(x,y)=>{
    const b=await p.locator('#board').boundingBox();return [b.x+x*b.width/48,b.y+y*b.height/30];
  };
  const drag=async(start,end,cancel=false)=>{
    await p.mouse.move(...start);await p.mouse.down();await p.mouse.move(...end,{steps:8});
    if(cancel) await p.dispatchEvent('#viewport','pointercancel',{pointerId:1});
    await p.mouse.up();
  };
  await p.mouse.click(...await at(10,5));await click('#multiSelect');await p.mouse.click(...await at(28,9));
  const before=await snap();await tool('group');assert.equal(await snap(),before);
  const grouped=await commit();assert.deepEqual(grouped.items.map(e=>e.group),[1,1,undefined]);
  await drag(await at(28,9),await at(30,10),true);assert.deepEqual(await doc(),grouped);
  assert.equal(await snap(),before);assert.equal(await p.locator('#save.dirty').count(),0);
  await drag(await at(28,9),await at(30,10));
  const moved=await commit();
  for(let i=0;i<2;i++) {
    assert.equal(moved.items[i].x-grouped.items[i].x,16);assert.equal(moved.items[i].y-grouped.items[i].y,8);
  }
  assert.deepEqual(moved.items[2],grouped.items[2]);
  await drag(await at(12,6),await at(10,5));assert.deepEqual(await commit(),grouped);
  const grip=await p.locator('#resizeGrip').boundingBox();
  await drag([grip.x+17,grip.y+17],await at(28.5,12.5));
  const smaller=await commit();
  for(let i=0;i<2;i++) for(const key of ['w','h']) assert.ok(Math.abs(smaller.items[i][key]-grouped.items[i][key]*.75)<=2);
  assert.equal(smaller.items[1].w,smaller.items[1].h);
  await click('#undo');assert.deepEqual(await commit(),grouped);await click('#redo');assert.deepEqual(await commit(),smaller);
  const pixels=await snap();await tool('ungroup');assert.equal(await snap(),pixels);
  assert.ok(!(await commit()).items.some(e=>e.group));await click('#undo');
  await tool('lock');assert.deepEqual((await commit()).items.map(e=>!!e.locked),[true,true,false]);await tool('unlock');
  await pane('layers');await layer(1,'hidden');assert.deepEqual((await commit()).items.map(e=>!!e.hidden),[true,true,false]);
  await layer(0,'hidden');await pane('props');await tool('copy');
  assert.deepEqual((await commit()).items.map(e=>e.group),[1,1,undefined,2,2]);
  await tool('delete');assert.deepEqual(await commit(),smaller);
  await pane('layers');await layer(1,'select');await layer(2,'multi');await tool('group');
  assert.equal(new Set((await commit()).items.map(e=>e.group)).size,1);await click('#undo');
  await pane('layers');await layer(1,'select');await pane('props');await tool('member');
  await fill('#prop-value','0101');await click('#enlarge');
  for(const t of ['styles','print','shelf','settings']) await tab(t);
  assert.ok(await p.evaluate(()=>pawBack()));assert.ok(await p.isVisible('#printPage'));
  assert.ok(await p.isVisible('#draftNotice'));await click('#draftNotice');assert.ok(await p.isVisible('#designer'));
  assert.equal(await p.innerText('#fitView'),'150%');assert.equal(await p.inputValue('#prop-value'),'0101');
  assert.equal(await p.locator('.other-box').count(),2);await click('#undo');assert.deepEqual(await commit(),smaller);
  await click('#redo');await click('#fitView');await pane('add');await tool('pen');
  await drag(await at(2,17),await at(13,16));await tool('endPen');
  assert.ok((await commit()).items[3].points.length>4);
  await tool('image');const stale=await last('pickArtwork');await tab('styles');await tab('edit');
  await event({type:'artwork',request:stale.request,jpeg:'stale'});assert.equal((await doc()).items.length,4);
  assert.equal(await p.locator('#save.dirty').count(),0);
  await tool('image');
  await p.evaluate(()=>{
    const c=document.createElement('canvas');c.width=500;c.height=300;
    const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,500,300);ctx.fillStyle='#222';ctx.fillRect(40,100,240,80);
    pawEvent({type:'artwork',request:last('pickArtwork').request,jpeg:c.toDataURL('image/jpeg').split(',')[1]});
  });
  await tool('dither');await locate(40,4,6,5);await pane('props');await tool('copy');
  await pane('layers');await layer(5,'hidden');
  const design=await commit(),bitmap=await snap();assert.equal(design.items[4].pic.w,240);
  assert.ok(design.items[5].hidden);assert.ok(design.items[4].dither);
  assert.equal(await p.evaluate(()=>calls.filter(c=>c.action==='checkUpdates').length),1);
  await click('#save');await click('#saveToTemplates');await submit('入场票');
  await click('#save');await click('#saveToShelf');await submit('第一排');
  await p.reload();await start(p);await tab('edit');assert.deepEqual(await doc(),design);assert.equal(await snap(),bitmap);
  await tab('styles');await click('#myDesigns');await click('[data-library=copy]');await submit('票根');
  await click('[data-library=rename]');await submit('检票');assert.deepEqual(await names(),['检票','入场票']);
  await click('[data-library=remove]');await click('#cancel');assert.equal((await names()).length,2);
  await click('[data-library=remove]');await click('#yes');assert.deepEqual(await names(),['入场票']);
  await click('[data-library=export]');await click('#yes');const single=await last('exportTemplate');
  const packed=JSON.parse(single.content);assert.equal(packed.artwork.length,1);
  assert.deepEqual(Object.keys(packed).sort(),['artwork','design','format','name','version']);
  await event({type:'templateFile',request:single.request});
  await click('#importTemplate');const request=(await last('importTemplate')).request;
  await event({type:'templateFile',request,content:single.content,name:'入场票.paw.json'});
  assert.ok(await p.isVisible('#importPreview'));assert.equal(await p.inputValue('#designName'),'入场票 2');
  await submit('入场票');assert.ok(await p.isVisible('#designForm'));await submit('入场票 2');
  assert.deepEqual(await names(),['入场票 2','入场票']);
  await tab('edit');await click('#newLabel');assert.deepEqual(await doc(),design);
  assert.equal((await commit()).items.length,0);
  assert.deepEqual(await p.evaluate(()=>state().boards.map(b=>b.cfg.design.items.length)),[design.items.length,0]);
  await tab('styles');await click('.design-pick');assert.deepEqual(await commit(),design);assert.equal(await snap(),bitmap);
  await pane('layers');await layer(0,'select');await pane('props');await tool('advance');
  await click('#save');await click('#saveToTemplates');assert.equal(await p.innerText('#designSubmit'),'更新原模板');await click('#designSubmit');
  assert.deepEqual(await doc(),design,'archiving must not publish the draft');
  assert.equal((await commit()).items[1].value,'0102');assert.deepEqual(await names(),['入场票 2','入场票']);
  await tab('shelf');await click('.load');await click('#yes');assert.deepEqual(await commit(),design);
  await p.close();console.log('Canvas: fields, mixed codes, print, pointer gestures, group history, artwork, templates and saved labels: OK');
  return single.content;
}

async function library(browser,content) {
  const label={name:'投影机',title:'器材',number:'OLD-08',code:'',dept:'器材室',owner:'甲',place:'库房'};
  const cfg={w:48,h:30,template:'grid',templateTitles:{grid:'院内器材',cat:'备用标题'}};
  const legacy={label,cfg,saved:Array.from({length:117},(_,i)=>({id:'old'+i,name:'作品 '+i,cfg,label:{...label,number:'旧-'+i}}))};
  const {p,click,tab,fill,last,event,names,doc}=await open(browser,legacy);
  const files=()=>p.evaluate(()=>Object.keys(localStorage).sort());
  const draft=await doc();assert.ok(draft.items.some(e=>e.value==='备用标题'&&e.hidden));
  assert.ok(draft.items.some(e=>e.value==='院内器材'));
  assert.deepEqual(draft.items.filter(e=>e.bind==='编号').map(e=>e.value),['OLD-08','OLD-08']);
  await tab('shelf');assert.match(await p.innerText('#recordCount'),/117/);
  await click('#recordPages button:last-child');await fill('#query','旧-116');assert.equal(await p.locator('.record').count(),1);
  await click('.load');await click('#yes');assert.deepEqual(await doc(),draft);
  await saveBoard(p);assert.ok((await doc()).items.some(e=>e.value==='旧-116'));
  await tab('styles');
  const begin=async()=>{await click('#importTemplate');return (await last('importTemplate')).request;};
  const reply=(request,content,name='文件.paw.json',more=false)=>event({type:'templateFile',request,name,content,more});
  const bulk=await p.evaluate(()=>{
    const d=PawPresets.make('price'),pic={w:240,h:240,data:'A'.repeat(38400)};
    d.items.push(PawDesign.element(d,'image',{pic,hidden:true}));
    return PawPortable.encodeMany(Array.from({length:57},(_,i)=>({name:(i%3===0?'北区':'南区')+i,design:d})));
  });
  assert.equal(JSON.parse(bulk).artwork.length,1);
  const request=await begin();await reply(request-1,bulk);assert.ok(await p.isHidden('#backdrop'));
  await reply(request,bulk);assert.match(await p.innerText('#importCount'),/57 \/ 57/);
  await click('#importAll');assert.ok(await p.isDisabled('#importSubmit'));await click('#importAll');
  await click('#importPages button:last-child');await click('.import-row input');assert.match(await p.innerText('#importCount'),/56 \/ 57/);
  await click('.import-row input');const before=await files();
  for(const fail of ['i','root']) {
    await p.evaluate(k=>window.fail=k,fail);await click('#importSubmit');
    assert.ok(await p.isVisible('#batchForm'));assert.deepEqual(await files(),before);assert.deepEqual(await names(),[]);
  }
  await p.evaluate(()=>window.fail='');await click('#importSubmit');assert.equal((await names()).length,57);
  assert.ok(await p.evaluate(()=>Object.values(localStorage).join('').length>2*1024*1024));
  await p.reload();await start(p);
  assert.deepEqual(await p.evaluate(()=>gets.filter(k=>/^[td]/.test(k))),[]);
  assert.deepEqual(await p.evaluate(()=>puts),['root']);
  await tab('styles');await click('#myDesigns');assert.equal(await p.locator('.design-card').count(),8);
  await click('#batchMode');await click('.design-pick');await click('#templatePages button:last-child');await click('.design-pick');
  assert.match(await p.innerText('#batchStatus'),/2 份/);
  await fill('#templateSearch','北区');await click('#selectAll');assert.match(await p.innerText('#batchStatus'),/20 份/);
  await click('#selectAll');assert.match(await p.innerText('#batchStatus'),/1 份/);
  await click('#selectAll');await click('#batchExport');await click('#yes');
  const out=await last('exportTemplate'),batch=JSON.parse(out.content);
  assert.equal(batch.templates.length,20);assert.equal(batch.artwork.length,1);
  assert.ok(batch.templates.some(t=>t.name==='南区8'));assert.equal(batch.templates.filter(t=>t.name.startsWith('北区')).length,19);
  await event({type:'templateFile',request:out.request});await click('#batchMode');
  const second=await begin();await reply(second,'{','坏文件.json',true);await reply(second,out.content,'模板包.paw.json',true);
  assert.ok(await p.isHidden('#backdrop'));await reply(second,content);
  assert.match(await p.innerText('#batchHelp'),/3 个文件.*21 个模板.*20 个重名副本/);
  assert.match(await p.innerText('#batchInfo'),/北区0.*北区0 2/);await click('#invalidFiles summary');
  assert.match(await p.innerText('#invalidFiles pre'),/坏文件\.json/);await click('#importAll');await click('.import-row input');
  await click('#importPages button:last-child');await click('.import-row input');await click('#importSubmit');
  assert.equal((await names()).length,59);assert.equal((await names())[0],'北区0 2');
  const third=await begin();await reply(third,'{}','错误.txt');assert.ok(await p.isHidden('#importSubmit'));await click('#close');
  const next=await begin();await reply(next,bulk);await click('#close');assert.equal((await names()).length,59);
  const cancelled=await begin();await event({type:'templateFile',request:cancelled,error:'已取消模板导入'});
  const late=await begin();await tab('edit');await tab('styles');await reply(late,content);
  assert.ok(await p.isHidden('#backdrop'));assert.equal((await names()).length,59);
  assert.ok((await doc()).items.some(e=>e.value==='旧-116'));
  const original=await p.evaluate(()=>{
    const root=JSON.parse(localStorage.root);root.autoUpdates=false;localStorage.root=JSON.stringify(root);
    localStorage.setItem(root.indices[0],'{');return localStorage.root;
  });
  await p.reload();await start(p);await tab('edit');assert.ok(await p.isVisible('#storeWarning'));
  assert.match(await p.innerText('#storeWarning'),/读取失败.*暂停写入/);
  assert.equal(await p.evaluate(()=>localStorage.root),original);assert.equal(await last('checkUpdates'),undefined);
  await p.close();console.log('Shelf: 117 migrated records + 59 templates, >2 MiB, lazy pages, filtered multi-select, failure rollback and damaged index: OK');
}

async function portable(browser,content) {
  const {p,tab,click}=await open(browser,null,false);
  const {issues,renders}=await p.evaluate(content=>{
    const P=PawPortable,D=PawDesign,issues=[];
    const rejects=(name,fn)=>{try {fn();issues.push(name);} catch {}};
    for(const [k,mutate] of Object.entries({
      version:x=>x.version++,extra:x=>x.cfg={},name:x=>x.name=' ',pixels:x=>x.artwork[0].data='!',
      missing:x=>x.artwork=[],unused:x=>x.artwork.push(x.artwork[0]),empty:x=>x.design.items=[],
      geometry:x=>x.design.items[0].x=-1,foreign:x=>x.design.items[0].url='file:',group:x=>delete x.design.items[1].group,
      pen:x=>x.design.items[3].points=[1],bind:x=>x.design.items[0].value='不一致',layers:x=>x.design.items=Array(81).fill(x.design.items[0])
    })) {
      const item=JSON.parse(content);mutate(item);rejects(k,()=>P.decode(JSON.stringify(item)));
    }
    rejects('oversized',()=>P.decode(' '.repeat(P.limit+1)));
    const pic={w:240,h:240,data:'A'.repeat(38400)},design=D.blank(48,30);
    design.items=Array(80).fill(D.element(design,'image',{pic}));
    const many=Array(17).fill({name:'图',design});rejects('expanded export',()=>P.encodeMany(many));
    const pack=JSON.parse(P.encodeMany(many.slice(0,1)));pack.templates=Array(17).fill(pack.templates[0]);
    rejects('expanded import',()=>P.decodeMany(JSON.stringify(pack)));
    const budget={expanded:48*1024*1024-1};rejects('cumulative',()=>P.decodeMany(content,budget));
    if(budget.expanded!==48*1024*1024-1) issues.push('budget');
    let renders=0;
    for(const [w,h] of [[30,20],[40,25],[48,30],[30,60],[48,60]]) for(const {id,name} of PawPresets.catalog) {
      const d=PawPresets.make(id,w,h),saved=P.decode(P.encode(name,d)).design;
      for(const light of [true,false]) {
        const c=document.createElement('canvas');
        const info=PawLabel.render(c,{},{template:'custom',design:saved,w,h,light});renders++;
        if(info.error||info.warning) issues.push([id,w,h,light,info.error,info.warning]);
      }
    }
    return {issues,renders};
  },content);
  assert.deepEqual(issues,[]);
  await tab('styles');await p.setInputFiles('#templateFile',[
    {name:'a.json',mimeType:'application/json',buffer:Buffer.from(content)},
    {name:'b.json',mimeType:'application/json',buffer:Buffer.from(content)},
    {name:'c.txt',mimeType:'text/plain',buffer:Buffer.from([0xff])}
  ]);
  await p.waitForSelector('#batchForm');assert.match(await p.innerText('#batchHelp'),/2 个模板.*1 个重名副本/);
  await click('#importSubmit');assert.ok(await p.isVisible('#personalLibrary'));
  await p.reload();await start(p);await tab('styles');await click('#myDesigns');assert.equal(await p.locator('.design-card').count(),2);
  await p.close();console.log(`Template schema, expanded limits, ${renders} sample renders and browser multi-file fallback: OK`);
}

(async()=>{
  const browser=await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    await updates(browser);const content=await editor(browser);await library(browser,content);await portable(browser,content);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})().catch(err=>{console.error(err,errors);process.exitCode=1;});
