'use strict';
// The real assets with an in-memory Android adapter. Neither commands nor URLs are executed.
const assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const url=pathToFileURL(path.resolve(__dirname,'../app/src/main/assets/index.html')).href;
async function run(browser) {
  const p=await browser.newPage({viewport:{width:320,height:620},colorScheme:'dark',reducedMotion:'reduce'});
  const errors=[],remote=[];p.setDefaultTimeout(5500);
  p.on('pageerror',e=>{errors.push(e.message);console.error(e);});
  await p.route(/^https?:/,r=>{remote.push(r.request().url());return r.abort();});
  await p.addInitScript(()=>{
    const db=localStorage,control=sessionStorage;
    window.events=[];window.facts=[];window.calls=[];
    const profiles=[{id:'one',name:'供应一',model:'第一模型',host:'one.invalid',protocol:'MESSAGES'},
      {id:'two',name:'供应二',model:'第二模型',host:'two.invalid',protocol:'RESPONSES'}];
    window.PawAndroid={
      buildNumber:()=>11,previousBuild:()=>Number(db.version||0),hasPreviousData:()=>!!db.legacy,
      read:()=>{calls.push('legacy');return db.legacy||'{}';},
      shelfGet:k=>db.getItem(k)||'',shelfRemove:k=>{db.removeItem(k);return true;},
      shelfPut:(k,v)=>{
        calls.push('write:'+k);
        if(control.fail===k) return false;
        if(control.corrupt===k){delete control.corrupt;v+='!';}
        db.setItem(k,v);return true;
      },
      upgradeAi:()=>{calls.push('vault');return control.fail!=='vault';},
      finishUpgrade:()=>{calls.push('commit');if(control.fail==='commit') return false;db.version='11';delete db.legacy;return true;},
      diagnostic:(...args)=>facts.push(args),
      post:s=>{
        const m=JSON.parse(s);events.push(m);
        if(m.action==='aiSelect') db.selected=m.profile;
        if(['aiConfig','aiSelect'].includes(m.action)) {
          const c=profiles.find(o=>o.id===(db.selected||'one'));
          queueMicrotask(()=>pawEvent({type:'aiConfig',request:m.request,configured:true,model:c.model,profile:c.id,
            endpoint:'https://'+c.host+'/v1',protocol:c.protocol,profiles,hasSearchKey:true,context:64000,output:8000}));
        }
      }
    };
  });
  const $=s=>p.locator(s),click=id=>$('#'+id).click(),text=id=>$('#'+id).textContent();
  const press=name=>p.getByRole('button',{name,exact:true}).click(),back=()=>p.evaluate(()=>pawBack());
  const shot=async name=>{if(process.env.SCREENSHOTS) await p.screenshot({path:path.join(process.env.SCREENSHOTS,'connected-'+name+'.png'),animations:'disabled'});};
  const last=action=>p.evaluate(k=>events.filter(m=>m.action===k).at(-1),action);
  const count=action=>p.evaluate(k=>events.filter(m=>m.action===k).length,action);
  const emit=(type,m={},extra={})=>p.evaluate(e=>pawEvent(e),{type,request:m.request,...extra});
  const ready=async()=>{await p.waitForFunction(()=>events.some(m=>m.action==='sync'));await p.evaluate(()=>opening.click());};
  const facts=()=>p.evaluate(()=>window.facts.map(a=>a[0]));
  const db=()=>p.evaluate(()=>({...localStorage}));
  const restart=async()=>{await p.reload();await ready();};
  const fits=async selector=>assert.deepEqual(await $(selector).evaluateAll(es=>es.filter(e=>{
    const b=e.getBoundingClientRect();return b.width&&(b.left<-.5||b.right>innerWidth+.5);
  }).map(e=>e.id||e.tagName)),[],selector);

  await p.goto(url);await ready();
  assert.equal((await db()).version,'11');assert(!(await facts()).includes('UPGRADE_STEP'));
  const legacy=await p.evaluate(()=>{
    const old=JSON.parse(localStorage.root);delete old.build;old.shelf=1;old.autoUpdates=false;
    old.boards[0].name='保留的画布';old.boards[0].cfg.density=9;old.cfg=old.boards[0].cfg;
    const messages=[[{role:'user',text:'旧对话保留'},{role:'assistant',text:'旧消息'}]];
    const fixture={root:JSON.stringify(old),aichats:JSON.stringify({index:0,threads:messages}),
      aiprefs:JSON.stringify({font:18,theme:'深色',turns:3}),myparts:'[]'};
    localStorage.clear();Object.assign(localStorage,fixture);return fixture;
  });
  // Simulate errors at different points. Every failure keeps the original bytes and no live editor.
  for(const failure of ['aiprefs','root','corrupt','vault','commit']) {
    await p.evaluate(f=>{sessionStorage.clear();if(f==='corrupt') sessionStorage.corrupt='root';else sessionStorage.fail=f;},failure);
    await p.reload();await $('#upgradeActions').waitFor({state:'visible'});
    assert.deepEqual(await db(),legacy,failure);assert.equal(await count('sync'),0);
    assert((await facts()).includes('UPGRADE_ROLLBACK'));assert((await facts()).includes('UPGRADE_ERROR'));
    if(failure!=='commit') assert(!await p.evaluate(()=>calls.includes('commit')));
    if(failure==='root') {await click('upgradeExport');assert.equal(await count('exportLogs'),1);await shot('recovery');}
  }
  // Killed between root publication and committing the version.
  await p.evaluate(old=>{
    sessionStorage.clear();for(const [k,s] of Object.entries(old)) localStorage.setItem('before'+k,s);
    localStorage.upgrading=JSON.stringify({present:Object.keys(old),build:11});localStorage.root='incomplete';localStorage.aichats='[]';
  },legacy);
  await p.emulateMedia({reducedMotion:'no-preference'});await click('upgradeRetry');
  await $('#upgrading').waitFor({state:'visible'});await shot('migration');await ready();
  const migrated=await db(),root=JSON.parse(migrated.root);
  assert.equal(migrated.version,'11');assert.equal(root.shelf,2);assert.equal(root.build,11);
  assert.equal(root.boards[0].cfg.density,9);assert.equal(root.boards[0].name,'保留的画布');assert.equal(root.autoUpdates,false);
  assert.deepEqual(JSON.parse(migrated.aichats).threads,JSON.parse(legacy.aichats).threads);
  for(const k of ['aichats','aiprefs','myparts']) assert.equal(JSON.parse(migrated[k]).format,2);
  assert.equal(JSON.parse(migrated.aiprefs).font,18);assert(!Object.keys(migrated).some(k=>/^(before|upgrading)/.test(k)));
  assert.deepEqual(await p.evaluate(()=>calls.filter(s=>['commit','vault'].includes(s))),['vault','commit']);
  assert((await facts()).includes('UPGRADE_ROLLBACK'));
  await p.emulateMedia({reducedMotion:'reduce'});
  // Killed after commit: clean stale journal, never undo a successful upgrade.
  await p.evaluate(()=>{localStorage.upgrading='{}';localStorage.beforeroot='obsolete';});await restart();
  assert.deepEqual(await db(),migrated);assert(!(await facts()).includes('UPGRADE_STEP'));
  assert(!await p.evaluate(()=>calls.some(k=>['legacy','vault','commit'].includes(k))));
  await p.evaluate(v=>Object.assign(localStorage,v),legacy);await restart();
  for(const code of ['LOAD_ERROR','CHAT_READ_ERROR','PREF_ERROR']) assert((await facts()).includes(code),code);
  assert.deepEqual(await db(),{...legacy,version:'11'});assert(!await p.evaluate(()=>calls.includes('legacy')));
  await p.evaluate(v=>Object.assign(localStorage,v),migrated);await restart();
  console.log('Upgrade: first install, 5 recovery paths, interrupted journal either side of commit, one-shot version gate: OK');

  await click('settingsOpen');await fits('#settingsHome button');await fits('#settings .panel-head button');
  assert(await $('#settings .panel-head #aiFloat').isVisible());await shot('settings');
  for(const id of ['toQuality','toPaper','toAbout','toAI']) {
    await click(id);assert(await $('#settingsHome').isHidden());await fits('#settings .panel-head button');
    if(id==='toAI') break;
    if(id==='toPaper') await click('settingsBack');else assert(await back());
    assert(await $('#settingsHome').isVisible());assert(await $('#settings .panel-head #aiFloat').isVisible());
  }
  await click('settingsSystem');await p.fill('#systemText','全局语气测试');await press('设为默认指令');
  const prompt=async()=>{await click('aiPrefs');await press('系统提示词');};
  await prompt();assert.equal(await p.inputValue('#systemText'),'全局语气测试');
  await p.fill('#systemText','专用语气测试');await p.fill('#systemName','我的写作');await press('保存为模板');
  await p.fill('#systemText','');await press('我的写作');assert.equal(await p.inputValue('#systemText'),'专用语气测试');await press('用于当前会话');
  assert.equal(JSON.parse((await db()).aichats).meta[0].system,'专用语气测试');
  assert.equal(JSON.parse((await db()).aiprefs).library[0].name,'我的写作');
  await click('aiWeb');assert(await $('[data-web="gpt"]').isDisabled());await $('[data-web="deepseek"]').click();
  await click('aiConfigure');await shot('providers');await press('供应二 · 第二模型');
  assert.equal((await last('aiSelect')).profile,'two');assert.match(await text('aiModel'),/供应二/);
  assert.equal(await $('#aiWeb').getAttribute('aria-pressed'),'false');
  await emit('aiConfig',await last('aiConfig'),{configured:true,model:'无效的旧回调'});assert.match(await text('aiModel'),/第二模型/);
  const send=async s=>{await p.fill('#aiPrompt',s);await click('aiSend');return last('aiAsk');};
  const answer=(m,content,extra={})=>emit('aiReply',m,{content,...extra});
  await click('aiWeb');await $('[data-web="search"]').click();await send('含隐私的问题');
  assert.equal(await count('aiAsk'),0);assert.equal(await p.inputValue('#webQuery'),'含隐私的问题');await click('aiPopClose');
  await click('aiSend');await p.fill('#webQuery','公开查询词');await press('搜索并发送');
  const ask=await last('aiAsk');assert.equal(ask.search,'search');assert.equal(ask.text,'含隐私的问题');assert.equal(ask.query,'公开查询词');
  assert.equal(ask.profile,'two');assert.match(ask.system,/专用语气测试/);assert.doesNotMatch(ask.system,/全局语气测试/);
  assert(await $('#aiConfigure').isDisabled());assert(await $('#aiWeb').isDisabled());
  const link='https://docs.example.org/path';
  await answer(ask,'参考结论',{searchStatus:'done',sources:[{url:link,title:'示例来源',cited:true},{url:'http://example.org/path',cited:true},{url:'https://localhost/x'}]});
  assert.match(await text('aiMessages'),/来源 1/);await shot('sources');await press('[1]');assert.equal(await count('aiSource'),0);
  await press('在浏览器中打开');assert.deepEqual(await last('aiSource'),{action:'aiSource',url:link});
  await prompt();await press('当前会话跟随默认');await click('aiStudio');assert(await $('#aiWeb').isHidden());await click('aiGeneral');
  const plain=await send('普通问题测试');assert.equal(plain.search,undefined);assert.match(plain.system,/全局语气测试/);
  await answer(plain,'{"command":"echo not-run"}');assert.equal(await count('ubuntu'),0);
  await click('aiHistory');await click('aiTemp');await prompt();assert.equal(await $('#systemName').count(),0);
  await p.fill('#systemText','仅临时语气');await press('用于当前会话');const temp=await send('临时问题');assert.match(temp.system,/仅临时语气/);
  await answer(temp,'临时回答');await click('aiNew');assert.doesNotMatch(JSON.stringify(await db()),/临时问题|仅临时语气|临时回答/);
  await p.setViewportSize({width:690,height:320});await p.fill('#aiPrompt','缩小视口后的输入框');await shot('compact');
  await fits('#aiPanel button, #aiPrompt');await click('close');assert(await $('#modelPage').isVisible());await back();
  console.log('Profiles, stale events, system templates, temporary isolation, separate query approval, sources, plain replies: OK');

  await click('toLogs');assert.equal(await count('logs'),1);
  await emit('logs',{},{enabled:true,text:'[AI] START #123\n[AI] ERROR #123 HTTP=502\n[更新] ERROR #123\n[AI] ERROR #456'});
  await p.selectOption('#logArea','AI');await p.fill('#logQuery','#123');await click('logErrors');
  assert.equal(await text('logText'),'[AI] ERROR #123 HTTP=502');await click('exportLogs');assert.deepEqual(await last('exportLogs'),{action:'exportLogs'});
  await click('recordLog');assert.equal((await last('record')).enabled,false);await click('clearLogs');assert.equal(await count('clearLogs'),0);
  await click('cancel');assert(await $('#logPanel').isVisible());await click('clearLogs');await click('yes');assert.equal(await count('clearLogs'),1);
  await back();assert(await $('#settingsHome').isVisible());await p.setViewportSize({width:320,height:620});
  await click('toUbuntu');const linux=()=>last('ubuntu');const status=await linux();assert.equal(status.op,'status');
  await emit('ubuntuStatus',status,{granted:true,installed:true,version:'离线模拟'});
  const done=(m,extra={})=>emit('ubuntuResult',m,{op:m.op,exit:0,output:'',stdout:'',...extra});
  const packet=s=>'PAW:'+Buffer.from(s).toString('base64')+':END';
  const files=async s=>done(await linux(),{stdout:packet(s),output:'not-a-file'});
  await click('termCheck');assert.equal((await linux()).op,'check');await done(await linux());await shot('ubuntu');await click('termEnter');
  assert.match((await linux()).command,/我的项目/);await files("freport.txt\0d资料\0l链接\0");assert.equal(await $('#projectFiles button').count(),2);
  await press('report.txt');await files('旧行\n');assert.equal(await p.inputValue('#projectEditor'),'旧行\n');
  const body='更新的正文\n';await p.fill('#projectEditor',body);await click('projectSave');assert((await linux()).command.includes(Buffer.from(body).toString('base64')));
  await done(await linux());assert.match(await text('workState'),/已保存/);await click('projectSwitch');await files('d第二项目\0f其它\0');
  assert.equal(await $('#projectFiles button').count(),1);await $('#projectFiles button').click();await files('');assert.match(await text('projectPath'),/第二项目/);
  await click('work_terminal');await p.fill('#termText','echo 终端模拟');await click('termRun');const cmd=await linux();assert.match(cmd.command,/第二项目.*终端模拟/);
  assert(await $('#work_task').isDisabled());await done(cmd,{output:'终端模拟返回值'});await click('work_task');
  const task=async()=>{assert(await $('#termRun').isDisabled());await p.check('#termAuto');await p.fill('#termText','本机任务测试');await click('termRun');return last('aiAsk');};
  const step=m=>answer(m,JSON.stringify({command:'echo 模拟步骤'}));
  const initial=await task();assert.equal(initial.scope,'ubuntu');assert.deepEqual(initial.history,[]);assert.equal(initial.profile,'two');
  assert.doesNotMatch(JSON.stringify(initial),/全局语气测试|含隐私的问题|终端模拟返回值/);await shot('task');
  await click('workStop');assert.equal((await last('aiCancel')).request,initial.request);const before=await count('ubuntu');await step(initial);
  assert.equal(await count('ubuntu'),before);const active=await task();await step(active);const running=await linux();await click('workStop');const stop=await linux();
  assert.equal(stop.op,'stop');assert.equal(stop.target,running.request);assert.notEqual(stop.request,stop.target);
  await done(running,{output:'迟到的帧'});assert.doesNotMatch(await text('transcript'),/迟到的帧/);await done(stop);
  const hidden=await task();await emit('ubuntuPause');assert.equal((await last('aiCancel')).request,hidden.request);await step(hidden);
  assert.equal((await linux()).request,stop.request);assert(!await $('#termAuto').isChecked());
  const malformed=await task();await answer(malformed,'{"answer":"歧义","command":"echo 1"}');assert.equal((await linux()).request,stop.request);
  let next=await task();const start=await count('ubuntu');
  for(let i=0;i<8;i++) {
    const data=JSON.parse(next.text);assert.equal(data.remaining,8-i);assert.equal(data.steps.length,i);
    await step(next);const op=await linux();assert.equal(op.op,'run');assert.match(op.command,/模拟步骤/);await done(op,{output:'步骤回显'+i});
    next=await last('aiAsk');assert.equal(JSON.parse(next.text).steps[i].output,'步骤回显'+i);
  }
  await step(next);assert.equal(await count('ubuntu'),start+8);assert.match(await text('workState'),/8 步上限/);assert(!await $('#termAuto').isChecked());
  await click('work_files');await files('');await click('projectSwitch');await files('d第三项目\0');await $('#projectFiles button').click();await files('');
  await click('work_terminal');assert.equal(await text('transcript'),'');await back();assert(await $('#linuxPage').isVisible());await back();assert(await $('#settingsHome').isVisible());
  const recorded=await p.evaluate(()=>window.facts);assert(recorded.every(a=>a.length===2&&/^[A-Z_]+$/.test(a[0])&&Number.isSafeInteger(a[1])));
  assert.deepEqual(errors,[]);assert.deepEqual(remote,[]);assert.equal(await count('print'),0);
  console.log('Settings and diagnostic controls, Ubuntu projects, separate output, consent, cancellation, stale frames and 8-step cap: OK');
}
(async()=>{const b=await chromium.launch({args:['--no-sandbox']});try{await run(b);}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
