'use strict';
// Offline WebView boundary: no device, AI service, printer or real shelf.
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const url='file://'+path.resolve('app/src/main/assets/index.html');
const paper={w:48,h:30},profile={x:44,y:-3,pw:320,ph:240};
const edge={kind:'rect',x:2,y:2,w:380,h:236,radius:14,style:'band',stroke:2,fill:'none',turn:0};
const title={kind:'text',x:100,y:90,w:184,h:48,size:24,value:'测试',turn:0};

async function setup(browser) {
  const page=await browser.newPage({offline:true,viewport:{width:393,height:852}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    window.commands=[];
    window.PawAndroid={read:()=>localStorage.getItem('fakeRoot')||'{}',save:data=>{localStorage.setItem('fakeRoot',data);return true;},
      post:json=>{
        const cmd=JSON.parse(json);commands.push(cmd);
        if(cmd.action==='aiConfig') queueMicrotask(()=>pawEvent({type:'aiConfig',configured:true,model:'offline-demo',
          endpoint:'https://example.invalid',request:cmd.request,providers:[]}));
      }};
    window.saved=()=>JSON.parse(PawAndroid.read());
  });
  await page.goto(url);
  const el=id=>page.locator('#'+id),tap=async id=>{
    if(id==='editOpen') return page.locator('[data-tab="edit"]').click();
    if(id==='saveBoards') {await tap('save');return tap('saveConfirm');}
    return el(id).click({timeout:5000});
  };
  const seed=async(items,extra={},profiles={'48x30':profile})=>{
    await page.evaluate(({items,extra,profiles})=>{
      const db=saved(),d=PawDesign.blank(48,30);
      d.items=items.map(e=>PawDesign.element(d,e.kind,e));
      const cfg={...db.cfg,template:'custom',w:48,h:30,light:false,design:d,
        alignedWith:'48x30:44:-3:320:240',contentScale:1,offsetX:0,offsetY:0,shiftDots:0,...extra};
      const board={id:'b1',name:'旧票根',cfg};
      PawAndroid.save(JSON.stringify({...db,cfg,profiles,boards:[board],printId:board.id}));
      if(PawShelf(PawAndroid).read().readFailed) throw Error('Invalid simulated shelf');
    },{items,extra,profiles});
    await page.reload();if(await el('opening').isVisible()) await tap('opening');
    await el('paper').waitFor({state:'visible'});
    assert.deepEqual(errors,[]);assert.equal(await el('storeWarning').isVisible(),false);
  };
  const design=()=>page.evaluate(()=>saved().boards[0].cfg.design);
  const tool=async name=>{await tap('aiAdd');await page.getByRole('button',{name,exact:true}).click();};
  return {page,tap,seed,el,design,tool,errors};
}

async function manual({page,tap,seed,el,design}) {
  await seed([edge,title],{offsetY:-.25});
  const old=await design();
  assert.match(await el('warning').innerText(),/外框/);
  assert.equal(await el('paper').evaluate(e=>e.disabled),false);
  await tap('paper');await el('borderReview').waitFor({state:'visible',timeout:3000});
  const original=await el('full').getAttribute('src');
  await tap('borderReview');
  const fixed=await el('full').getAttribute('src');assert.notEqual(original,fixed);
  assert.match(await el('borderNote').innerText(),/未保存|不保存/);
  for(const [width,height] of [[320,640],[360,720],[428,870],[850,460],[1152,780],[393,852]]) {
    await page.setViewportSize({width,height});await el('borderApply').scrollIntoViewIfNeeded();
    const fits=await page.evaluate(()=>['preview','borderNote','borderChoice','borderApply','borderCancel'].every(id=>{
      const node=document.getElementById(id),box=node.getBoundingClientRect();
      return box.width>0&&box.x>=-1&&box.right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1;
    }));
    assert.ok(fits,`review overflows ${width}x${height}`);
  }
  assert.deepEqual(await design(),old);
  await tap('borderCancel');assert.equal(await el('full').getAttribute('src'),original);
  await tap('borderReview');await tap('borderApply');
  assert.deepEqual(await design(),old);assert.equal(await page.locator('#boardTabs .dirty').count(),1);
  await tap('borderUndo');assert.deepEqual(await design(),old);
  await tap('printOpen');await tap('paper');assert.equal(await el('full').getAttribute('src'),original);
  await tap('borderReview');await tap('borderApply');await tap('borderEdit');await tap('saveBoards');
  const next=await design();assert.notDeepEqual(next.items[0],old.items[0]);assert.deepEqual(next.items[1],old.items[1]);
  assert.deepEqual(await page.evaluate(()=>saved().profiles['48x30']),profile);
  await tap('printOpen');await tap('paper');assert.equal(await el('full').getAttribute('src'),fixed);
  assert.ok(!await el('borderReview').isVisible());
  await seed([{...edge,locked:true},title]);await tap('paper');await tap('borderReview');
  assert.match(await el('borderNote').innerText(),/锁定/);assert.ok(!await el('borderApply').isVisible());
  assert.equal((await design()).items[0].locked,true);
  await seed([edge,title],{contentScale:1.12});
  assert.match(await el('warning').innerText(),/超出/);await tap('paper');await tap('borderReview');
  assert.ok(await el('borderApply').isVisible());
  await page.evaluate(()=>document.getElementById('newLabel').click());
  await page.evaluate(()=>document.getElementById('borderApply').click());
  assert.match(await el('borderNote').textContent(),/已改变/);assert.deepEqual(await design(),old);
  await seed([edge,title]);await tap('editOpen');await tap('newLabel');await page.locator('[data-board="b1"]').click();await tap('printOpen');
  await tap('paper');await tap('borderReview');assert.match(await el('borderNote').innerText(),/先保存|未保存/);
  assert.ok(!await el('borderApply').isVisible());assert.deepEqual((await design()).items[0],old.items[0]);
  console.log('Legacy preview: six viewports, cancel, unsaved edit, undo, explicit save, calibrated PNG equality, lock and stale draft guards: OK');
}

async function quick({page,tap,seed,tool,el,design}) {
  await seed([title]);await tap('editOpen');await tap('aiOpen');await tool('快速打样');
  await page.locator('.style-gallery button').nth(1).click();
  const preview=await page.locator('.style-gallery canvas').nth(1).evaluate(c=>[c.width,c.height,c.toDataURL()]);
  assert.deepEqual(preview.slice(0,2),[320,240]);
  await page.getByRole('button',{name:'添加为新画布',exact:true}).click();
  await tap('close');await tap('saveBoards');
  const added=await page.evaluate(()=>saved().boards.at(-1));
  assert.equal(added.cfg.design.items[0].kind,'rect');
  await tap('printOpen');await tap('paper');assert.equal(await el('full').getAttribute('src'),preview[2]);
  assert.ok(!await el('borderReview').isVisible());
  const results=await page.evaluate(({paper,profile})=>{
    const cfg={...paper,template:'custom',calibration:profile,offsetY:.375,contentScale:1.05,light:false};
    const before=JSON.stringify(cfg),checks=[];
    for(const style of ['plain','ticket','black']) {
      const design=PawBorders.layout('茶叶\n2027',cfg,style),c=document.createElement('canvas');
      const report=PawBorders.preview(c,{...cfg,design});
      checks.push([design.items.some(e=>e.value==='茶叶'),c.width,c.height,report.error,!!report.borderRisk]);
    }
    if(JSON.stringify(cfg)!==before) throw Error('modified cfg');
    const light={...cfg,light:true};
    if(!PawBorders.layout('A',light,'ticket').items.some(e=>e.kind==='rect'&&e.style==='band')) throw Error('missing light-mode band');
    for(const fn of [()=>PawBorders.layout('A',cfg,'bad'),()=>PawBorders.layout('A',{...cfg,offsetY:-30},'ticket'),
       ()=>PawBorders.layout('A',light,'black')]) {
      let failure=false;try{fn();}catch(e){failure=/[\u4e00-\u9fff]/.test(e.message);}if(!failure)throw Error('unsafe sample accepted');
    }
    return checks;
  },{paper,profile});
  assert.deepEqual(results,Array(3).fill([true,320,240,'',false]));
  assert.equal((await design()).items.length,1);
  console.log('Shared MCP/local layouts: three styles, real calibration, retained transforms and print-preview equality: OK');
}

async function ai({page,tap,seed,el,design}) {
  const send=async ops=>{
    await el('aiPrompt').fill('请调整画布');await tap('aiSend');
    await page.waitForFunction(()=>commands.some(c=>c.action==='aiAsk'),null,{timeout:4500});
    await page.evaluate(ops=>{
      const a=commands.findLast(c=>c.action==='aiAsk');
      pawEvent({type:'aiReply',request:a.request,content:JSON.stringify({ops})});
    },ops);
  };
  await seed([title]);await tap('editOpen');await tap('aiOpen');
  const rect={op:'add',board:'b1',kind:'rect',props:{x:2,y:1,w:380,h:238,stroke:2,radius:14}};
  await send([rect]);assert.ok(await el('aiAccept').isVisible());
  const preview=await page.locator('.ai-comparison canvas').last().evaluate(c=>c.toDataURL());
  await tap('aiAccept');await tap('close');await tap('saveBoards');
  const frame=(await design()).items.at(-1);assert.ok(frame.y>=8&&frame.h+frame.y<=232);
  await tap('printOpen');await tap('paper');assert.equal(await el('full').getAttribute('src'),preview);
  await seed([title,{kind:'qr',x:104,y:1,w:60,h:60,value:'B42'}],{},{});const old=await design();
  await tap('editOpen');await tap('aiOpen');
  await send([rect]);assert.ok(!await el('aiAccept').isVisible());assert.deepEqual(await design(),old);
  assert.match(await el('aiFeedback').innerText(),/码|遮挡/);
  await seed([edge,title]);await tap('editOpen');await tap('aiOpen');
  const first=(await design()).items[0];
  await send([{op:'set',board:'b1',id:'b1:e2',props:{value:'仅改字'}}]);
  assert.match(await page.locator('.ai-comparison').innerText(),/外框/);
  await tap('aiAccept');await tap('close');await tap('saveBoards');
  const edited=await design();assert.deepEqual(edited.items[0],first);assert.equal(edited.items[1].value,'仅改字');
  await seed([{...edge,y:20,h:200},title]);await tap('editOpen');await tap('aiOpen');
  await send([{op:'set',board:'b1',id:'b1:e1',props:{y:1,h:238}}]);
  await tap('aiAccept');await tap('close');await tap('saveBoards');
  const adjusted=(await design()).items[0];assert.ok(adjusted.y>=8&&adjusted.y+adjusted.h<=232);
  console.log('Mocked AI: new or moved frame preflight, existing frame untouched for text edits, QR collision blocked: OK');
}

(async()=>{
  const browser=await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    const test=await setup(browser);
    await manual(test);await quick(test);await ai(test);
    assert.deepEqual(test.errors,[]);
    assert.ok(!await test.page.evaluate(()=>commands.some(c=>['print','calibrate','export'].includes(c.action))));
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
