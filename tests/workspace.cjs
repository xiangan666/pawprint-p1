'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const path=require('node:path'),{pathToFileURL}=require('node:url');
const url=pathToFileURL(path.resolve(__dirname,'../app/src/main/assets/index.html')).href;
async function run(browser) {
  const page=await browser.newPage({viewport:{width:360,height:740},reducedMotion:'reduce'});
  page.setDefaultTimeout(4500);
  const errors=[];
  page.on('pageerror',e=>{console.error(e);errors.push(e.message);});
  await page.addInitScript(()=>{
    window.events=[];
    window.modelConfig={configured:true,endpoint:'https://example.invalid/v1',model:'示例模型',protocol:'CHAT',effort:'',budget:0};
    window.PawAndroid={read:()=>'{}',shelfGet:k=>sessionStorage.unreadable?.split(',').includes(k)?null:localStorage.getItem(k)||'',shelfRemove:k=>localStorage.removeItem(k),
      shelfPut:(k,s)=>{if(k===window.fail) return false;localStorage.setItem(k,s);return true;},
      post:text=>{const msg=JSON.parse(text);events.push(msg);
        if(msg.action==='aiConfig'&&!window.holdConfig) queueMicrotask(()=>pawEvent({type:'aiConfig',request:msg.request,...modelConfig}));
      }};
  });
  const read=fn=>page.evaluate(fn),click=id=>page.locator('#'+id).click(),val=id=>page.locator('#'+id).textContent();
  const tap=id=>page.evaluate(id=>document.getElementById(id).click(),id);
  const visible=id=>page.locator('#'+id).isVisible();
  const db=()=>read(()=>JSON.parse(localStorage.root));
  const tab=t=>page.locator(`[data-tab="${t}"]`).click();
  const event=e=>page.evaluate(e=>pawEvent(e),e);
  const shots=async label=>{if(process.env.SCREENSHOTS) await page.screenshot({path:path.join(process.env.SCREENSHOTS,label+'.png'),animations:'disabled'});};
  const last=action=>page.evaluate(k=>events.filter(v=>v.action===k).at(-1),action);
  const printCount=()=>read(()=>events.filter(v=>v.action==='print').length);
  const ask=async (prompt='检查当前画布')=>{
    await page.fill('#aiPrompt',prompt);await click('aiSend');const msg=await last('aiAsk');
    assert(msg,await val('aiFeedback'));assert.equal(JSON.parse(msg.text).prompt,prompt,await val('aiFeedback'));return msg;
  };
  const reply=async (data,msg)=>{msg=msg||await last('aiAsk');await event({type:'aiReply',request:msg.request,content:JSON.stringify(data)});};
  const act=async (op,params={},prompt=op)=>{const msg=await ask(prompt);await reply({action:{op,...params}},msg);assert.equal(await val('aiFeedback'),'');};
  const rejected=async (prompt,action,error)=>{const msg=await ask(prompt);await reply({action},msg);assert.match(await val('aiFeedback'),error);assert(await visible('aiPanel'));return msg;};
  const available=async (...ids)=>{
    const missing=await page.evaluate(ids=>ids.filter(id=>{
      const el=document.getElementById(id),r=el.getBoundingClientRect();
      return r.width<1||r.height<1||r.top<0||r.bottom>innerHeight||r.left<0||r.right>innerWidth||
        !el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    }),ids);
    assert.deepEqual(missing,[],`offscreen/covered at ${JSON.stringify(page.viewportSize())}: ${missing}`);
  };
  const studio=async()=>{if(await page.getAttribute('#aiStudio','aria-pressed')==='false') await click('aiStudio');};
  const open=async()=>{await click('aiFloat');await studio();};
  const save=async()=>{await tap('save');await click('saveConfirm');};
  const load=async()=>{await page.goto(url);await tap('opening');assert(await visible('printPage'));assert.equal(await printCount(),0);};
  await load();
  for(const t of ['shelf','styles','settings','print','edit']) {
    await tab(t);await open();assert(await visible('aiPanel'));assert(!(await visible('aiFloat')));await click('close');
  }
  await shots('workspace');
  const rect=await page.locator('#aiFloat').boundingBox();
  await page.mouse.move(rect.x+19,rect.y+22);await page.mouse.down();await page.mouse.move(42,233,{steps:7});await page.mouse.up();
  assert(!(await visible('aiPanel')));assert((await page.locator('#aiFloat').boundingBox()).x<60);
  await open();await shots('chat');
  assert(!await page.isChecked('#aiDirect'));await tap('aiDirect');
  const original=await read(()=>modelConfig),previous=await last('aiConfig');
  const configure=async (opts,button='aiConfigure')=>{
    await page.evaluate(opts=>{window.modelConfig=opts;window.holdConfig=false;},{...original,...opts});
    await click(button);assert.equal((await last('aiConfig')).edit,true);
  };
  assert.equal(await val('aiEffort'),'思考 自动');
  await read(()=>window.holdConfig=true);await click('aiConfigure');const pending=await last('aiConfig');
  assert(pending.edit&&pending.request!==previous.request);
  await event({type:'aiConfig',request:previous.request,model:'旧模型',configured:true});
  assert(await page.isDisabled('#aiConfigure'));assert(await page.isDisabled('#aiSend'));assert.equal(await val('aiModel'),original.model);
  await event({type:'aiConfig',request:pending.request,...original});assert(await page.isEnabled('#aiSend'));
  await configure({configured:false,model:'',error:'未能安全保存配置'});
  assert.equal(await val('aiModel'),'选择模型');assert(!(await visible('aiEffort')));assert.match(await val('aiFeedback'),/保存配置/);
  assert.equal(await page.getAttribute('#aiSend','aria-label'),'设置 AI');
  await configure({reasoningSupported:false,effort:'high'},'aiSend');assert.equal(await val('aiEffort'),'不支持思考');
  assert.equal(await last('aiAsk'),undefined);assert.equal(await val('aiFeedback'),'');
  for(const [effort,title] of Object.entries({none:'关闭',minimal:'极低',low:'低',medium:'中',high:'高',xhigh:'超高',max:'最高'})) {
    await configure({model:'推理模型',protocol:'RESPONSES',effort});assert.equal(await val('aiEffort'),'思考 '+title);
    assert((await page.getAttribute('#aiConfigure','aria-label')).includes(`推理模型，思考 ${title}`));
  }
  const longModel='画布视觉助手-2026-12-29-very-long-model-name';
  await configure({model:longModel,protocol:'MESSAGES'});assert.equal(await val('aiEffort'),'思考 自动');
  await configure({model:longModel,protocol:'MESSAGES',budget:16384});assert.equal(await val('aiEffort'),'预算 16384');
  for(const [width,height] of [[360,740],[320,640],[640,320],[360,300],[320,240]]) {
    await page.setViewportSize({width,height});await page.fill('#aiPrompt','把画布上的咖啡豆移到右下角，保留标题。'.repeat(4));
    await available('aiConfigure','aiHistory','aiNew','close','aiModel','aiEffort','aiPrompt','aiSend','aiOptions');
    await shots(`model-${width}-${height}`);
    await page.locator('#aiOptions summary').click();
    await page.waitForFunction(()=>aiOptions.open&&document.querySelector('.ai-tray').getBoundingClientRect().top>=document.querySelector('.sheetHead').getBoundingClientRect().bottom);
    await available('aiDone','aiSend','aiPrompt','aiAll','aiCurrent','aiNone');
    await shots(`tray-${width}-${height}`);
    assert(await read(()=>{const r=document.querySelector('.ai-tray').getBoundingClientRect();return r.top>=document.querySelector('.sheetHead').getBoundingClientRect().bottom&&r.bottom<=aiRequest.getBoundingClientRect().top&&document.querySelector('.ai-tray-content').clientHeight>=40;}));
    if(height<=320) {
      await click('aiNone');assert(await page.isDisabled('#aiImages'));await click('aiCurrent');
      await click('aiImages');assert(await page.isChecked('#aiImages'));await click('aiImages');
      await click('aiDirect');assert(!await page.isChecked('#aiDirect'));await click('aiDirect');
      await available('aiDone');
    }
    await click('aiDone');
  }
  await page.fill('#aiPrompt','');await configure({model:'视觉助手',protocol:'RESPONSES',effort:'xhigh'});
  console.log('Model status, all effort levels, unsupported models, token budgets, stale config, keyboard and tray: OK');
  await page.setViewportSize({width:640,height:320});await shots('welcome-landscape');
  await page.setViewportSize({width:320,height:640});await shots('welcome-compact');
  await page.locator('#aiIdeas button').first().click();assert.match(await page.inputValue('#aiPrompt'),/小花/);
  await page.setViewportSize({width:360,height:740});
  const first=await ask('给手冲咖啡豆设计一张标签');
  assert.equal(first.model,'视觉助手');assert.equal(first.endpoint,original.endpoint);assert(await page.isDisabled('#aiConfigure'));
  assert.deepEqual(Object.keys(first).sort(),['action','endpoint','images','model','profile','request','scope','stream','summary','system','text']);
  assert.equal(first.scope,'studio');assert.equal(first.profile,original.profile||'');
  await reply({message:'可以把产地放在第一行，用粗体突出「耶加雪菲」。第二行写烘焙日期，右下角留一颗手绘咖啡豆。\n\n这张标签要贴在罐子还是袋子上？'},first);
  assert(await page.isEnabled('#aiConfigure'));await configure({});
  assert.equal(first.images.length,0);assert.equal(JSON.parse(first.text).boards.length,1);
  const delayed=await ask('贴在玻璃罐上，想要简约一点。');assert.equal(JSON.parse(delayed.text).history.length,2);
  await shots('chat-waiting');assert.equal(await page.locator('#aiSend').getAttribute('aria-label'),'取消');
  await click('aiNew');assert.equal((await last('aiCancel')).request,delayed.request);await studio();
  await reply({action:{op:'new'}},delayed);assert.equal(await val('boardCount'),'1');
  const fresh=await ask('画一枚小花印章');assert.deepEqual(JSON.parse(fresh.text).history,[]);await reply({message:'你想要几片花瓣？'},fresh);
  await click('aiHistory');await shots('history');await page.fill('#aiSearch','烘焙日期');assert.equal(await page.locator('.thread').count(),1);
  await read(()=>pawBack());assert(await visible('aiPanel'));assert(!(await visible('aiDrawer')));
  await click('aiHistory');await page.getByRole('button',{name:/给手冲咖啡豆/}).click();assert(!(await val('aiMessages')).includes('花瓣'));
  await ask('只保留产地和日期吧');await reply({message:'好，标题用「耶加雪菲」，下面只留一行烘焙日期。你想填哪一天？'});await shots('conversation');
  await page.setViewportSize({width:640,height:320});await shots('chat-landscape');
  assert(await read(()=>['aiPrompt','aiSend','close','aiHistory'].every(id=>{const r=document.getElementById(id).getBoundingClientRect();return r.y>=0&&r.bottom<=innerHeight&&r.x>=0&&r.right<=innerWidth;})));
  await page.setViewportSize({width:320,height:640});await shots('chat-narrow');
  const cancel=await ask('取消我');await click('aiSend');await reply({action:{op:'new'}},cancel);assert.equal(await val('boardCount'),'1');
  await ask();await reply({action:{op:'unknown'}});assert.match(await val('aiFeedback'),/未知/);
  const drawing={ops:[{op:'add',board:'b1',as:'leaf',kind:'pen',props:{x:20,y:20,w:80,h:80,stroke:4,points:[0,1000,100,500,900,0,1000,500,0,1000]}},
    {op:'add',board:'b1',as:'stem',kind:'pen',props:{x:20,y:22,w:65,h:80,stroke:3,points:[0,1000,900,0]}},
    {op:'group',board:'b1',ids:['leaf','stem']}],collect:{board:'b1',name:'叶子',ids:['leaf','stem']}};
  assert(!await page.isChecked('#aiDirect'));await tap('aiDirect');
  await read(()=>window.fail='myparts');await ask('绘制叶子并加入元素库');await reply(drawing);assert.match(await val('aiFeedback'),/写入失败/);
  await read(()=>window.fail='');const safe=await ask('绘制叶子并加入元素库');assert.deepEqual(JSON.parse(safe.text).boards[0].items,[]);
  await reply(drawing);assert.equal(await val('aiFeedback'),'');assert(await visible('aiUndo'));assert.equal((await db()).cfg.design.items.length,0);
  assert.equal(await read(()=>JSON.parse(localStorage.myparts).items[0].design.items.length),2);
  await page.locator('#aiOptions summary').click();await click('aiImages');
  const snapshot=await read(()=>document.querySelector('#aiTiles canvas').toDataURL());
  const look=await ask('复查');assert.equal(look.images[0].png,snapshot);assert.equal(JSON.parse(look.text).boards[0].items[0].pointCount,5);
  assert(!look.text.includes('"points"'));await reply({message:'复查完毕'});await click('aiUndo');
  await act('insertPart',{value:'叶子'},'插入元素库的叶子');assert(await visible('designer'));await tap('myParts');await click('savePart');
  assert.equal(await page.locator('#myPartList .board-row').count(),2);await click('close');
  await tap('save');await click('saveCancel');assert.equal((await db()).cfg.design.items.length,0);
  await read(()=>window.fail='root');await save();assert(await visible('workspaceSave'));assert.equal((await db()).cfg.design.items.length,0);
  await read(()=>window.fail='');await click('saveConfirm');assert.equal((await db()).cfg.design.items.length,2);
  await event({type:'state',session:1,epoch:1,status:'ready',name:'P1'});await open();
  await act('control',{value:'print'},'打印一张');assert(await visible('confirm'));assert.equal(await printCount(),0);
  await click('cancel');await reply({action:{op:'control',value:'print'}});assert(!(await visible('confirm')));assert.equal(await printCount(),0);
  await tab('edit');
  await open();assert(!await page.isChecked('#aiDirect'));assert(!await page.isChecked('#aiImages'));
  await tap('aiDirect');await tap('aiImages');await act('rename',{board:'b1',value:'原稿'});await act('new');
  await act('resize',{w:40,h:25});await act('settings',{speed:2,density:9});
  const addTitle=async name=>{const msg=await ask('新标题');const id=JSON.parse(msg.text).boards[0].id;await reply({ops:[{op:'add',board:id,kind:'text',props:{value:name}}]});assert.equal(await val('aiFeedback'),'');return id;};
  const second=await addTitle('第2张');await act('new');await act('resize',{w:30,h:20});
  const third=await addTitle('第3张');await act('move',{value:1});
  await page.locator('#aiOptions summary').click();await click('aiAll');await click('aiDirect');await shots('canvas-picker');
  const request=await ask('批量排版');assert.deepEqual(JSON.parse(request.text).boards.map(b=>b.id),[third,'b1',second]);assert.equal(request.images.length,3);
  await reply({ops:[third,second].map(board=>({op:'set',board,id:board+':e1',props:{value:'另一个标题'}}))});
  assert(await visible('aiDecision'),await val('aiFeedback'));assert(await page.isDisabled('#aiConfigure'));await shots('batch-review');await click('aiAccept');await click('aiUndo');
  const check=await ask('核对撤销');assert.equal(JSON.parse(check.text).boards[0].items[0].value,'第3张');await reply({message:'核对结束'});
  const stale=await ask('测试版本');await tap('newLabel');await reply({action:{op:'new'}},stale);assert.match(await val('aiFeedback'),/改变/);
  await click('close');await tap('manageBoards');await shots('manage');await page.locator('#boardList .remove-note').last().click();await click('yes');
  if(await visible('boardPanel')) await click('close');await save();
  const saved=await db();assert.deepEqual(saved.boards.map(b=>b.cfg.w),[30,48,40]);assert.equal(saved.boards[2].cfg.density,9);
  assert(!/data:image|"ops"|"points"/.test(await read(()=>localStorage.aichats)));
  await load();assert.equal((await db()).printId,saved.printId);await open();assert((await val('aiMessages')).includes('核对撤销'));
  await click('aiHistory');assert.equal(await page.locator('.thread').count(),2);await page.locator('.thread .remove-note').last().dblclick();assert.equal(await page.locator('.thread').count(),1);await click('aiHide');
  console.log('Floating AI, history, isolation, drag, stale replies, selected PNGs, transactional drawing, undo, manual commit and reload: OK');
  await act('settings',{copies:2,light:true,density:5,speed:1});assert.equal(await val('count'),'2 张');
  await page.locator('#aiOptions summary').click();await click('aiNone');
  const none=await ask('只改份数');assert.deepEqual(JSON.parse(none.text).boards,[]);await reply({action:{op:'settings',copies:1}});assert.equal(await val('count'),'1 张');
  await act('range',{value:'3,1-2,2'});assert.equal(await page.inputValue('#rangeMode'),'custom');
  const badRange=await rejected('打印范围改为第4页',{op:'range',value:'4'},/超出范围/);
  assert.deepEqual(JSON.parse(badRange.text).studio.range.pages,[1,2,3]);assert.equal(await page.inputValue('#pageNumbers'),'3,1-2,2');
  await rejected('预览第0页',{op:'preview',value:0},/有效的已保存页码/);
  await act('preview',{value:2},'预览第2页');assert(await visible('printPage'));assert.equal((await db()).printId,'b1');assert.equal(await printCount(),0);
  await open();await act('control',{value:'device'},'查找打印机');assert(await visible('devices'));assert(await last('scan'));
  const devices=(search,n)=>event({type:'devices',search,scanning:true,items:Array.from({length:n},(_,id)=>({id,search,name:`P1-PRIVATE-${id}`,transport:'DEMO-BLE'}))});
  await devices(7,11);await devices(6,1);assert.equal(await page.locator('#printers button').count(),11);
  await click('close');assert(await last('stop'));await open();
  const attempt=value=>({op:'connect',value});
  const ambiguous=await rejected('连接打印机',attempt(1),/明确/);
  assert.deepEqual(JSON.parse(ambiguous.text).studio.candidates,Array.from({length:11},(_,i)=>i+1));
  assert(!/P1-PRIVATE|DEMO-BLE|"search"/.test(ambiguous.text));
  await rejected('连接第十一台',attempt(10),/明确/);await rejected('连接第1台或第2台',attempt(1),/明确/);
  await rejected('不要连接第二台',attempt(2),/明确/);await rejected('如何连接第二台？',attempt(2),/明确/);
  await rejected('连接 P1',attempt(1),/明确/);await rejected('连接一台打印机',attempt(1),/明确/);
  await rejected('连接打印机，打印2张',attempt(2),/明确/);
  const delayedConnect=await ask('连接第2台');await read(()=>{window.oldNow=Date.now;Date.now=()=>oldNow()+61000;});
  await reply({action:attempt(2)},delayedConnect);assert.match(await val('aiFeedback'),/过期/);await read(()=>Date.now=oldNow);
  await rejected('连接第2台',attempt(2),/有效序号/);assert.equal(await last('connect'),undefined);
  await click('close');await click('device');await devices(8,2);await click('close');await open();
  await act('connect',{value:2},'连接第二台');assert.deepEqual(await last('connect'),{action:'connect',id:1,search:8});
  await rejected('连接第二台',attempt(2),/有效序号/);assert.equal(await read(()=>events.filter(e=>e.action==='connect').length),1);
  for(const [search,prompt,n] of [[9,'连接第十一台',11],[10,'连接第２台 P1',2],[11,'连接 P1',1]]) {
    await click('close');await click('device');await devices(search,n);await click('close');await open();
    await act('connect',{value:n},prompt);assert.deepEqual(await last('connect'),{action:'connect',id:n-1,search});
  }
  await act('page',{value:'print'});assert(await visible('printPage'));
  let session=11;
  const ready=(data={})=>event({type:'state',status:'ready',name:'P1',session,epoch:1,dpi:203,width:384,job:0,...data});
  await ready();await click('device');await event({type:'battery',level:0,session});assert.equal(await val('batteryLevel'),'0%');
  await event({type:'battery',level:66,session:10});assert.equal(await val('batteryLevel'),'0%');
  await event({type:'battery',level:101,session});assert(!/\d/.test(await val('batteryLevel')));await click('batteryRefresh');assert(await last('battery'));
  await event({type:'battery',level:86,session});assert.equal(await val('batteryLevel'),'86%');await click('close');
  await open();
  for(const prompt of ['不要打印','查看打印预览','如何打印？','调整打印速度']) {
    const msg=await rejected(prompt,{op:'control',value:'print'},/明确/);
    assert.equal(JSON.parse(msg.text).studio.battery,86);assert.equal(JSON.parse(msg.text).studio.preview,2);
  }
  for(const [value,prompt] of [['probe','试印'],['calPrint','打印校准标签'],['print','打印全部']]) {
    await act('control',{value},prompt);assert(await visible('confirm'));await click('cancel');
    if(await visible('calPanel')) await click('close');await open();
  }
  assert.equal(await printCount(),0);assert.equal(await last('probe'),undefined);assert.equal(await last('calibrationPrint'),undefined);
  await act('page',{value:'print'});console.log('Printer choice, device privacy, stale lists, saved previews, validated ranges and mandatory confirmation: OK');
  const key=p=>({session:p.session,job:p.job,pageKey:p.pageKey});
  const success=(p,more={})=>event({type:'result',...key(p),ok:true,...more});
  const next=async p=>{await success(p);await ready(key(p));};
  const start=async()=>{const n=await printCount();await tap('print');assert(await visible('confirm'),await val('queueStatus'));await tap('yes');assert.equal(await printCount(),n+1);return last('print');};
  await page.selectOption('#rangeMode','custom');await page.fill('#pageNumbers','3,1-2,2');
  const firstJob=await start();assert.equal(firstJob.w,30);assert(firstJob.job<0);
  await ready(key(firstJob));await success(firstJob,{pageKey:8192});await ready(key(firstJob));assert.equal(await printCount(),1);
  await success(firstJob);await ready({job:0});assert.equal(await printCount(),1);await ready(key(firstJob));
  const job2=await last('print');assert.equal(job2.w,48);await next(firstJob);assert.equal(await printCount(),2);await next(job2);
  const job3=await last('print');assert.equal(job3.w,40);assert.equal(job3.speed,2);await next(job3);assert.equal(await printCount(),3);
  assert.equal(await page.inputValue('#rangeMode'),'current');
  await page.selectOption('#rangeMode','custom');await page.fill('#pageNumbers','1,4');await tap('print');assert.equal(await printCount(),3);assert(!(await visible('confirm')));
  await page.fill('#pageNumbers','3,1,1');await shots('queue');
  for(const reason of ['stop','background','failed','disconnect','timeout']) {
    await page.selectOption('#rangeMode','custom');await page.fill('#pageNumbers','3,1,1');
    const job=await start();assert.equal(job.w,30);const n=await printCount();
    if(reason==='stop') await tap('stopQueue');
    if(reason==='background') await event({type:'paused',epoch:2});
    if(reason==='failed') await success(job,{ok:false});
    if(reason==='disconnect') {await ready({status:'offline',session:++session});await ready();}
    if(reason==='timeout') await read(()=>{window.oldNow=Date.now;Date.now=()=>oldNow()+120000;});
    await next(job);await next(job);assert.equal(await printCount(),n,reason);
    if(reason==='timeout') await read(()=>{Date.now=oldNow;});
  }
  await ready({status:'connecting',retry:2,session:++session});assert.match(await val('device'),/重连/);await ready();
  console.log('Receipt gated queue, ordered ranges, session changes, stop, no replay, timeout and battery UI: OK');
  await tab('edit');await page.locator('#boardTabs button').nth(1).click();await tab('print');
  assert.equal(await page.inputValue('#rangeMode'),'current');assert.equal(await page.inputValue('#printBoard'),'b1');
  const once=async w=>{
    const count=await printCount();await click('print');assert(!await visible('confirm'));
    const job=await last('print');assert.equal(job.w,w);assert.equal(await printCount(),count+1);await next(job);
  };
  await once(48);await page.selectOption('#rangeMode','custom');await page.fill('#pageNumbers','3,3');await once(40);
  await tab('edit');await read(()=>window.fail='root');await page.locator('#boardTabs button').first().click();await tab('print');
  const unchanged=await printCount();await tap('print');assert.equal(await printCount(),unchanged);assert.match(await val('rangeSummary'),/保存/);
  await read(()=>window.fail=null);await tab('edit');await page.locator('#boardTabs button').nth(1).click();
  await tap('manageBoards');await page.locator('#boardList input').nth(1).fill('未存修改');await page.locator('#boardList input').nth(1).blur();await click('close');
  await tab('print');await tap('print');assert.equal(await printCount(),unchanged);assert.match(await val('rangeSummary'),/保存/);
  await page.selectOption('#printBoard',third);await once(30);
  await tab('edit');await tap('manageBoards');await tap('revertBoards');await click('yes');await tap('newLabel');
  await tab('print');const noFallback=await printCount();await tap('print');assert.equal(await printCount(),noFallback);assert.match(await val('rangeSummary'),/保存/);
  await tab('edit');await tap('saveToTemplates');await page.fill('#designName','我的套装');await click('designSubmit');
  assert.equal((await db()).boards.length,3);
  const round=await read(()=>{
    const ref=JSON.parse(localStorage[JSON.parse(localStorage.root).indices[0]])[0],item=PawShelf(PawAndroid).load(ref);
    const codec=PawPortable,encoded=codec.encodeTemplate(item),back=codec.decode(encoded);
    const legacy={name:'v1',design:item.pages[0].cfg.design};
    const mixed=codec.decodeMany(codec.encodeMany([legacy,item]));
    const broken=JSON.parse(encoded);broken.pages[1].cfg.density=20;let rejected=false;
    try {codec.decode(JSON.stringify(broken));} catch {rejected=true;}
    return [JSON.stringify(back.pages)===JSON.stringify(item.pages),mixed[1].pages.length,mixed[0].design.w,rejected];
  });assert.deepEqual(round,[true,4,30,true]);
  await save();await tab('print');await page.selectOption('#rangeMode','all');const n=await printCount();await tap('print');assert.match(await val('queueStatus'),/第 4 页/);assert.equal(await printCount(),n);
  await tab('edit');await tap('newLabel');await open();await act('template',{value:'我的套装'},'套用我的套装模板');
  assert(await visible('confirm'));await click('yes');assert.equal(await val('boardCount'),'4');assert(await visible('designer'));
  const before=await db();await page.locator('#boardTabs button').last().click();assert.deepEqual((await db()).boards,before.boards);
  await tap('manageBoards');await page.locator('.move-page button').nth(1).click();assert.equal(await page.locator('#boardList input').first().inputValue(),'原稿');
  await click('close');for(let i=0;i<10;i++) await tap('newLabel');assert.equal(await val('boardCount'),'12');
  await load();assert.equal(await val('boardCount'),'4');assert.equal(await page.inputValue('#rangeMode'),'current');assert.deepEqual(errors,[]);
  console.log('Whole-set and legacy round-trip, blank preflight, mixed imports, reorder, 12-canvas limit, draft isolation: OK');
  const stores=()=>read(()=>[localStorage.aichats,localStorage.myparts]);
  const initialParts=(await stores())[1],savedSet=await db();
  await open();await act('deletePart',{value:'叶子'},'删除元素库里的叶子');
  assert(await visible('confirm'));assert.match(await val('question'),/叶子/);await click('cancel');assert.equal((await stores())[1],initialParts);
  await open();await act('deleteTemplate',{value:'我的套装'},'删除模板我的套装');
  assert(await visible('confirm'));await click('cancel');assert.deepEqual(await db(),savedSet);
  await open();await act('deletePart',{value:'叶子'},'删除元素库里的叶子');await click('yes');
  assert.equal(JSON.parse((await stores())[1]).items.length,1);
  const beforeFailure=await stores();assert(beforeFailure.every(Boolean));
  await read(()=>sessionStorage.unreadable='aichats,myparts');await load();await open();
  assert.match(await val('aiMessages'),/读取失败/);await ask('临时会话');await reply({message:'未写入本机'});
  await click('close');await tab('edit');await tap('myParts');assert.match(await val('partSummary'),/读取失败/);assert(await page.isDisabled('#savePart'));
  assert.deepEqual(await stores(),beforeFailure);await read(()=>sessionStorage.removeItem('unreadable'));
  // Simulate the single-canvas v1.3.0 root and an existing, indexed shelf. No phone files are involved.
  const old=await read(()=>{
    const {boards,printId,build,...root}=JSON.parse(localStorage.root);root.shelf=1;
    root.cfg=boards.find(b=>b.cfg.design.items.length&&b.cfg.w===40).cfg;
    root.profiles={'48x30':{x:44,y:0,pw:320,ph:240}};root.autoUpdates=false;
    localStorage.root=JSON.stringify(root);return root;
  });
  assert.equal(old.shelf,1);assert(old.indices.length);await load();const upgraded=await db();
  assert.equal(upgraded.printId,'b1');assert.equal(upgraded.boards.length,1);assert.equal(upgraded.boards[0].id,'b1');
  assert.deepEqual(upgraded.boards[0].cfg,old.cfg);assert.deepEqual(upgraded.cfg,old.cfg);
  assert.deepEqual(upgraded.indices,old.indices);assert.deepEqual(upgraded.profiles,old.profiles);assert.equal(upgraded.autoUpdates,false);
  // Migration reserializes keys; compare all fields including memory and message metadata.
  assert.deepEqual((await stores()).map(JSON.parse),beforeFailure.map(JSON.parse));assert.equal(await printCount(),0);assert.deepEqual(errors,[]);
  console.log('Confirmation for permanent deletion, failed-read protection, v1.3.0 canvas, library and calibration migration: OK');
}
(async()=>{const browser=await chromium.launch({args:['--no-sandbox']});try {await run(browser);} finally {await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
