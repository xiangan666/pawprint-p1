'use strict';
// Real offline editor, simulated Android lease and printer. No external client or hardware.
const assert=require('node:assert/strict'),{chromium}=require('playwright');
const url=require('node:url').pathToFileURL(require('node:path').resolve(__dirname,'../app/src/main/assets/index.html')).href;
async function run(browser) {
  const p=await browser.newPage({viewport:{width:320,height:620},reducedMotion:'reduce'}),errors=[];
  p.setDefaultTimeout(3500);p.on('pageerror',e=>errors.push(e.message));
  await p.addInitScript(()=>{
    window.output=[];window.results={};window.live=true;window.front=true;
    window.PawAndroid={read:()=>'{}',shelfGet:k=>localStorage.getItem(k)||'',shelfPut:(k,s)=>{
      if(window.fail&&k==='root')return false;localStorage.setItem(k,s);return true;},shelfRemove:k=>localStorage.removeItem(k),post:s=>output.push(JSON.parse(s)),
      mcpValid:id=>live&&!results[id]&&!window.expired,mcpAlive:()=>live,mcpForeground:()=>front,
      mcpReply:(id,json)=>{if(!PawAndroid.mcpValid(id))return false;results[id]=JSON.parse(json);return true;}};
  });
  const click=id=>p.locator('#'+id).click(),evt=e=>p.evaluate(e=>pawEvent(e),e);
  const messages=action=>p.evaluate(a=>output.filter(m=>m.action===a),action);
  const online=(foreground=true,running=true,request=0)=>p.evaluate(({foreground,running,request})=>{
    window.front=foreground;window.live=running;pawEvent({type:'mcpStatus',foreground,running,request,port:19281,recording:true});
  },{foreground,running,request});
  const ready=(session=9,job=0,pageKey=0)=>evt({type:'state',status:'ready',session,epoch:3,job,pageKey,name:'私人名称',dpi:203,width:384});
  let serial=0;
  const covered=new Set();
  const call=async(tool,args={},client='local-a')=>p.evaluate(e=>{pawEvent(e);return results[e.request];},
    {type:'mcpCall',request:++serial,client,tool,args:JSON.stringify(args)});
  const ok=async(...params)=>{const r=await call(...params);assert.equal(r?.ok,true,JSON.stringify([params,r]).slice(0,500));covered.add(params[0]);return r;};
  const state=()=>ok('status'),change=async(tool,args={})=>ok(tool,{version:(await state()).version,...args});
  const reject=async(tool,args={},client)=>{const r=await call(tool,args,client);assert.equal(r?.ok,false,JSON.stringify([tool,r]).slice(0,400));return r;};
  const result=async t=>(await ok('result',{ticket:t.ticket})).state;
  await p.goto(url);await p.evaluate(()=>document.getElementById('opening').click());
  await p.locator('[data-tab=settings]').click();assert(await p.isVisible('#toMcp'));await click('toMcp');
  assert.equal((await messages('mcpStart')).length,0);await click('mcpStart');
  const start=(await messages('mcpStart')).at(-1);assert(start);const {tools}=JSON.parse(start.tools);
  assert.equal(new Set(tools.map(t=>t.name)).size,tools.length);assert.equal(tools.length,42);
  for(const t of tools) {assert.match(t.description,/[\u4e00-\u9fa5]/);assert.equal(t.inputSchema.additionalProperties,false);}
  assert(start.tools.length<100000);await online(true,true,start.request);
  assert.match(await p.innerText('#mcpAddress'),/^http:\/\/127\.0\.0\.1:19281\/mcp$/);
  await click('mcpToken');assert.equal((await messages('mcpToken')).length,1);
  await online(true,true,(await messages('mcpToken')).at(-1).request);await online(false);await ready();
  const initial=await state();assert.equal(initial.active,'b1');assert(!JSON.stringify(initial).includes('私人名称'));
  await reject('board_new',{version:initial.version,path:'/private'});await reject('mcpToken');await reject('constructor');
  await p.evaluate(()=>window.expired=true);assert.equal(await call('board_new',{version:initial.version}),undefined);
  await p.evaluate(()=>window.expired=false);assert.equal((await state()).boards.length,1);
  await change('board_new');const board=(await state()).active;assert.notEqual(board,'b1');
  await reject('board_new',{version:initial.version});await change('board_rename',{board,name:'样张'});
  const add={op:'add',kind:'text',board,props:{x:50,y:60,w:150,h:50,size:21,value:'测试'}};
  await reject('layers_edit',{version:(await state()).version,boards:[board],ops:[add,{...add,board:'b1'}]});
  const read=async()=>(await ok('layers_read',{boards:[board]})).boards[0].items;
  assert.deepEqual(await read(),[]);
  await change('layers_edit',{boards:[board],ops:[add,{op:'add',kind:'rect',board,props:{x:7,y:7,w:370,h:226}}]});
  assert((await read())[1].y>=8);assert.equal((await read())[0].value,'测试');
  const draft=await ok('preview',{board});assert.match(draft.png,/^iVBOR/);
  await p.evaluate(()=>window.fail=true);await reject('save',{version:(await state()).version});assert((await state()).unsaved);
  await p.evaluate(()=>window.fail=false);await change('save');assert(!(await state()).unsaved);
  assert.equal((await ok('preview',{board,saved:true})).png,draft.png);
  await change('print_settings',{density:15});const request=await change('print');assert.equal(request.state,'pending_confirmation');
  assert(!await p.isVisible('#confirm'));assert.equal((await messages('print')).length,0);
  await reject('result',{ticket:request.ticket},'another');await reject('board_new',{version:(await state()).version});
  await online();assert.match(await p.innerText('#question'),/MCP.*|样张/);await click('yes');
  const [printed]=await messages('print');assert(printed.job<0);assert.equal(printed.png,draft.png);
  assert.equal(await result(request),'submitted');const {job,pageKey,session}=printed;
  await evt({type:'result',session,job,pageKey:pageKey+2,ok:true});await ready(session,job,pageKey);assert.equal(await result(request),'submitted');
  await evt({type:'result',session,job,pageKey,ok:true});await ready(session,job,pageKey);assert.equal(await result(request),'completed');
  assert.equal((await messages('print')).length,1);
  const del=()=>change('layers_edit',{boards:[board],ops:[add,{op:'delete',board,id:board+':e1'}]});
  const refused=await del();await click('cancel');assert.equal(await result(refused),'rejected');assert.equal((await read()).length,2);
  const stale=await del();await ready(10);if(await p.isVisible('#confirm'))await click('yes');
  assert.equal(await result(stale),'expired');assert.equal((await read())[0].kind,'text');
  const removed=await del();await click('yes');assert.equal(await result(removed),'completed');assert.equal((await read())[0].kind,'rect');
  const pending=await change('board_remove',{board});await online(true,false);assert(!(await p.isVisible('#confirm')));
  await online();await reject('result',{ticket:pending.ticket});assert.equal((await state()).boards.length,2);
  const approve=async(tool,args={},expected='completed')=>{
    const t=await change(tool,args);assert.equal(t.state,'pending_confirmation');assert(await p.isVisible('#confirm'));
    await click('yes');assert.equal(await result(t),expected,tool);return t;
  };
  await approve('draft_restore',{mode:'undo'});assert.equal((await read())[0].kind,'text');
  assert.equal((await state()).canRedo,true);
  await approve('draft_restore',{mode:'redo'});assert.equal((await read())[0].kind,'rect');
  await approve('draft_restore',{mode:'undo'});await change('board_copy',{board});await change('board_paste');
  assert.equal((await state()).canRedo,false);await change('board_duplicate',{board});
  await change('board_move',{board,position:1});await change('board_select',{board});
  await change('board_resize',{board,w:40,h:25});assert.equal((await state()).settings.w,40);
  await approve('draft_restore',{mode:'discard'});assert.equal((await state()).settings.w,48);
  const catalog=await ok('gallery'),id=catalog.presets[0].id;assert(catalog.icons.length>1);
  const preset=await ok('gallery',{id});assert(preset.items.length>0);
  await change('gallery_use',{id});await change('border_fit',{board:(await state()).active});
  await change('layout',{text:'收纳盒\n计量工具',style:'ticket'});
  await change('library_save',{library:'template',name:'练习模板'});
  await change('library_save',{library:'record',name:'练习标签'});
  await change('part_save',{board,ids:[board+':e1'],name:'文字'});
  await change('library_rename',{library:'part',name:'文字',newName:'标题'});
  assert.equal((await ok('library_list',{library:'part'})).items[0].name,'标题');
  await change('library_use',{library:'part',name:'标题'});
  await approve('library_delete',{library:'part',name:'标题'});assert.equal((await ok('library_list',{library:'part'})).total,0);
  await approve('library_use',{library:'template',name:'练习模板'});
  const replacement=await change('save');assert.equal(replacement.state,'pending_confirmation');await click('cancel');
  await approve('draft_restore',{mode:'discard'});await change('print_range',{range:'current'});
  await approve('app_setting',{setting:'autoUpdates',enabled:false});assert.equal((await state()).autoUpdates,false);
  const cancel=await change('handoff',{action:'import'});await ok('cancel',{ticket:cancel.ticket});assert.equal(await result(cancel),'cancelled');
  assert.equal((await messages('importTemplate')).length,0);
  await approve('handoff',{action:'bluetooth'},'user_action_required');assert.equal((await messages('bluetooth')).length,1);

  // Scan results are meaningful only inside the current device picker. An
  // unrelated command cannot commandeer it, nor can a stale list be reused.
  await change('battery_refresh');await evt({type:'battery',session:10,level:63,reading:false});
  assert.equal((await ok('printer')).battery,63);await change('printer_disconnect');
  await evt({type:'state',status:'offline',session:11,epoch:3});
  await approve('printer_scan',{},'user_action_required');assert(await p.isVisible('#devices'));
  const devices=search=>evt({type:'devices',search,scanning:true,items:[{search,id:0,name:'私有设备',transport:'BLE'}]});
  await devices(61);await devices(62);const info=await ok('printer');assert.deepEqual(info.candidates,[1]);
  assert(!JSON.stringify(info).includes('私有设备'));assert.equal(info.generation,62);
  await reject('printer_connect',{version:info.version,number:1,generation:61});await reject('board_new',{version:info.version});
  await change('printer_connect',{number:1,generation:62});assert.deepEqual((await messages('connect')).at(-1),{action:'connect',id:0,search:62});
  await reject('printer_connect',{version:(await state()).version,number:1,generation:62});
  await evt({type:'state',status:'connecting',session:12,epoch:3});await ready(12);
  const receipt=async j=>{await evt({type:'result',session:j.session,job:j.job,pageKey:j.pageKey,ok:true});await ready(j.session,j.job,j.pageKey);};
  const probe=await approve('probe',{},'submitted'),probeJob=(await messages('probe')).at(-1);
  assert(probeJob.job<0&&probeJob.pageKey===-2*probeJob.job&&probeJob.epoch===3&&!probeJob.png);
  await receipt(probeJob);assert.equal(await result(probe),'completed');
  const pair=await approve('calibrate',{},'submitted');const targets=()=>messages('calibrationPrint');
  const a=(await targets()).at(-1);assert.equal(a.kind,'A');assert.equal(a.epoch,3);await ready(a.session,a.job);
  assert.equal((await targets()).length,1);await receipt(a);const b=(await targets()).at(-1);
  assert.equal(b.kind,'B');assert.equal(await result(pair),'submitted');await receipt(b);assert.equal(await result(pair),'completed');await click('close');
  await approve('calibrate',{},'submitted');const stopA=(await targets()).at(-1);await ok('queue_stop');await receipt(stopA);
  assert.equal((await targets()).length,3);await click('close');
  await approve('calibrate',{},'submitted');const paused=(await targets()).at(-1);
  await evt({type:'paused',epoch:4});await online(false);await online();await receipt(paused);assert.equal((await targets()).length,4);await click('close');
  const timeout=await change('probe');await p.evaluate(()=>{const clock=Date.now;Date.now=()=>clock()+122000;});
  assert.equal(await result(timeout),'expired');assert.equal((await messages('probe')).length,1);
  await online(false);const stalePaper=await change('probe');await p.evaluate(()=>document.getElementById('newLabel').click());await online();
  assert.equal(await result(stalePaper),'expired');assert.equal((await messages('probe')).length,1);
  await p.locator('[data-tab=settings]').click();if(!await p.isVisible('#mcpRotate'))await click('toMcp');
  const rotate=await change('probe');await online(false);await online();assert.equal(await result(rotate),'expired');
  await click('mcpRotate');await online(true,true,(await messages('mcpRotate')).at(-1).request);await reject('result',{ticket:rotate.ticket});
  await p.evaluate(()=>{const db=JSON.parse(localStorage.root);db.profiles={'48x30':{x:0,y:2,pw:384,ph:240}};localStorage.root=JSON.stringify(db);});
  await p.reload();await p.evaluate(()=>document.getElementById('opening').click());await online();await ready(14);
  const verification=await approve('verify',{},'submitted'),v=(await messages('verificationPrint')).at(-1);
  assert.equal(v.kind,'V');assert.equal(v.epoch,3);await receipt(v);assert.equal(await result(verification),'completed');
  assert(await p.isVisible('#calMeasure'));await click('close');await approve('calibration_change',{action:'clear'});
  assert.equal((await state()).settings.calibration,null);
  assert.deepEqual(tools.map(t=>t.name).filter(n=>!covered.has(n)),[]);
  assert.deepEqual(errors,[]);console.log(`MCP：${tools.length} 个工具逐项调用，事务、后台编辑、素材库、蓝牙、打印和校准模拟回执、超时和撤权通过`);
}
(async()=>{const b=await chromium.launch({args:['--no-sandbox']});try{await run(b);}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
