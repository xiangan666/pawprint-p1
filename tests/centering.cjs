'use strict';
// Exercise the real UI and receipt gate; never contact a device.
const assert=require('node:assert/strict'),{chromium}=require('playwright');
const url=require('node:url').pathToFileURL(require('node:path').resolve(__dirname,'../app/src/main/assets/index.html')).href;
async function run(browser) {
  const p=await browser.newPage({viewport:{width:320,height:640},reducedMotion:'reduce'}),errors=[];
  p.setDefaultTimeout(4000);p.on('pageerror',e=>errors.push(e.message));
  await p.addInitScript(()=>{
    window.out=[];window.PawAndroid={read:()=>'{}',shelfGet:k=>localStorage.getItem(k)||'',shelfPut:(k,s)=>{
      if(window.fail&&k==='root')return false;localStorage.setItem(k,s);return true;},shelfRemove:k=>localStorage.removeItem(k),post:s=>out.push(JSON.parse(s))};
  });
  const click=id=>p.locator('#'+id).click(),get=id=>p.locator('#'+id).innerText(),event=evt=>p.evaluate(e=>pawEvent(e),evt);
  const profile=()=>p.evaluate(()=>JSON.parse(localStorage.root).profiles['48x30']);
  const jobs=()=>p.evaluate(()=>out.filter(m=>m.action==='verificationPrint'));
  const status=(session,job=0)=>event({type:'state',session,job,status:'ready',name:'P1',dpi:203,width:384,epoch:2});
  const initial={x:0,y:2,pw:384,ph:240};
  await p.goto(url);await p.evaluate(profile=>{
    const design=PawDesign.blank(48,30);design.items.push(PawDesign.element(design,'text',{value:'测试',x:64,y:50,w:100,h:50}));
    const cfg={w:48,h:30,design,template:'custom',alignedWith:'48x30:0:2:384:240',offsetX:.75,contentScale:1.05};
    localStorage.root=JSON.stringify({cfg,boards:[{id:'b1',name:'复核',cfg}],printId:'b1',profiles:{'48x30':profile}});
  },initial);
  await p.reload();await p.evaluate(()=>document.getElementById('opening').click());await status(91);
  await p.locator('[data-tab=settings]').click();await click('toPaper');await click('calOpen');
  assert.equal(await p.locator('#calSetup > .cal-options').count(),0);
  assert(await p.isVisible('#calSingle'));assert(!(await p.isVisible('#calDual')));
  await click('calVerify');assert.equal((await jobs()).length,0);await click('cancel');assert.equal((await jobs()).length,0);
  const verify=async(session=91)=>{
    const n=(await jobs()).length;await click('calVerify');await click('yes');const rows=await jobs();assert.equal(rows.length,n+1);
    const j=rows.at(-1);assert.equal(j.kind,'V');assert.equal(j.session,session);assert.equal(j.epoch,2);assert.equal(j.shiftDots,0);assert.equal(j.copies,1);
    assert.equal(j.png,await p.evaluate(()=>{const c=document.createElement('canvas');PawCalibration.verification(c,48,30,JSON.parse(localStorage.root).profiles['48x30']);return c.toDataURL().split(',')[1];}));
    await event({type:'result',ok:true,session,job:j.job+1});assert(!(await p.isVisible('#calMeasure')));
    await event({type:'result',ok:true,session,job:j.job});assert(!(await p.isVisible('#calMeasure')));
    await status(session,j.job);assert(await p.isVisible('#calMeasure'));return j;
  };
  const pair=async(l,r)=>{await p.fill('#calLeft',l);await p.fill('#calRight',r);};
  const first=await verify();
  for(const [l,r] of [['','4'],['-1','5'],['1','1'],['2','2']]) {await pair(l,r);assert(await p.isDisabled('#calAdjust'));}
  await pair('3','1');assert.match(await get('calDelta'),/偏右.*左移.*8 点/);
  await p.evaluate(()=>window.fail=true);await click('calAdjust');assert.deepEqual(await profile(),initial);
  await p.evaluate(()=>window.fail=false);await click('calAdjust');assert.deepEqual(await profile(),{...initial,x:-8});
  await click('calOpen');assert(!(await p.isVisible('#calMeasure')));await click('calUndo');assert.deepEqual(await profile(),initial);
  await click('calOpen');await status(91,first.job);assert(!(await p.isVisible('#calMeasure')));
  await verify();await pair('1','3');assert.match(await get('calDelta'),/偏左.*右移.*8 点/);
  await status(92);assert(!(await p.isVisible('#calMeasure')));assert.deepEqual(await profile(),initial);
  await verify(92);await pair('1','3');await click('calAdjust');assert.deepEqual(await profile(),{...initial,x:8});
  await p.reload();assert.deepEqual(await profile(),{...initial,x:8});assert.deepEqual(errors,[]);
  console.log('居中验证：独立点阵、成功+就绪、反向修正、输入校验、写入失败、撤销、重放和换会话通过');
}
(async()=>{const b=await chromium.launch({args:['--no-sandbox']});try{await run(b);}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
