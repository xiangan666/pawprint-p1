/* This is the sole importer of historical local formats. The normal editor is
 * constructed only AFTER commit. Imported exchange files are a separate format. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id),native=window.PawAndroid,files=!!native?.shelfGet,device=!!native?.buildNumber;
  const build=device?native.buildNumber():13,keys=['root','aichats','aiprefs','myparts'];
  const check=ok=>{if(!ok) throw Error('本机数据校验失败');};
  const diagnostic=window.pawLog=(code,n=0)=>{try {native?.diagnostic?.(code,Number.isSafeInteger(n)?n:0);}catch{}};
  addEventListener('error',e=>diagnostic('JS_ERROR',e.lineno));
  addEventListener('unhandledrejection',()=>diagnostic('PROMISE_ERROR'));
  const range=(v,min,max,alt)=>Number.isInteger(v)&&v>=min&&v<=max?v:alt;
  function convertDesign(d,label) {
    if(d?.v===1) d={...d,v:2,items:d.items.map(e=>e.bind?{...e,...PawDesign.stockField(e.bind,label)}:e)};
    const current=PawDesign.restore(d);check(current);return current;
  }
  function convert(c={},label) {
    const D=PawDesign,w=range(c.w,30,48,48),h=range(c.h,20,60,30),{classic,sample}=PawPresets;
    const type=Object.prototype.hasOwnProperty.call(classic,c.template)?c.template:'cat',data={...label,title:c.templateTitles?.[c.template]??label?.title??sample.title};
    const design=c.design?D.resize(convertDesign(c.design,data),w,h):label?D.fromStock(type,w,h,data):D.blank(w,h);
    if(label&&!c.design) {
      const retain=(prefix,value)=>{if(value&&!design.items.some(e=>e.value===value)) design.items.push(D.element(design,'text',{value,prefix,hidden:true}));};
      if(type==='bar') retain('二维码：',label.code);
      for(const [k,name] of Object.entries(classic)) if(k!==type) retain(name+'：',c.templateTitles?.[k]);
    }
    if(!c.qualityVersion&&c.density===6&&c.speed===1&&typeof c.light==='boolean') c={...c,light:false,density:8};
    const light=c.light===true||(c.light===undefined&&c.density!==undefined),density=Math.min(range(c.density,1,15,light?6:8),light?6:15),speed=range(c.speed,1,5,1);
    const num=v=>Number.isFinite(Number(v))?Number(v):0;
    return {w,h,template:'custom',design,designId:String(c.designId||'').slice(0,48),recordId:String(c.recordId||'').slice(0,48),loose:!!label||!!c.loose,
      qualityVersion:1,light,density,speed,standardDensity:light?range(c.standardDensity,1,15,8):density,standardSpeed:light?range(c.standardSpeed,1,5,1):speed,
      lightDensity:light?density:range(c.lightDensity,1,6,6),lightSpeed:light?speed:range(c.lightSpeed,1,5,1),
      gap100:range(c.gap100,0,1000,300),shiftDots:range(c.shiftDots,-24,24,0),
      contentScale:c.contentScale>=.65&&c.contentScale<=1.35?Number(c.contentScale):range(c.contentScale,65,135,100)/100,
      alignedWith:typeof c.alignedWith==='string'?c.alignedWith:'',offsetX:num(c.offsetX),offsetY:num(c.offsetY)};
  }
  function workspace(raw) {
    const data=PawUnpack(raw);check(data&&typeof data==='object'&&!Array.isArray(data)&&[undefined,1,2].includes(data.shelf));
    check(data.build===undefined||Number.isInteger(data.build)&&data.build<=build);
    const boards=data.boards?data.boards.map(b=>({id:b.id,name:b.name,cfg:convert(b.cfg)})):[{id:'b1',name:'画布 1',cfg:convert(data.cfg,data.label)}];
    const printId=data.boards?data.printId:'b1',cfg=boards.find(b=>b.id===printId).cfg,profiles={};
    for(const [key,p] of Object.entries(data.profiles||{})) {
      check(/^\d{2}x\d{2}$/.test(key));const [w,h]=key.split('x').map(Number);PawCalibration.geometry(w,h,p);
      profiles[key]={x:p.x,y:p.y,pw:p.pw,ph:p.ph};
    }
    const state={boards,printId,cfg,profiles,autoUpdates:data.autoUpdates!==false};
    if(files&&data.shelf) {
      // v1.3+ immutable indexed documents already use v2 graphics/current paper records.
      check(Array.isArray(data.indices));return {...state,indices:data.indices};
    }
    const ids=new Set();
    const designs=(data.designs||[]).map(e=>{
      check(typeof e.id==='string'&&e.id&&!ids.has(e.id));ids.add(e.id);
      return {id:e.id,name:String(e.name||'未命名').slice(0,30),...(e.pages?{pages:e.pages}:{design:convertDesign(e.design,{...data.label,title:e.title??data.label?.title})})};
    });
    const saved=(data.saved||[]).map((e,i)=>{
      check(e?.cfg&&(e.label||e.cfg.design));
      return {id:e.id||'saved'+i,name:String(e.name||e.label?.name||e.label?.number||'已存标签').slice(0,30),cfg:{...convert(e.cfg,e.label),designId:'',recordId:'',loose:false}};
    });
    return {...state,designs,saved};
  }
  function auxiliary(key,raw) {
    const v=JSON.parse(raw);check(v&&typeof v==='object'&&(!v.format||v.format===2));
    if(key==='myparts') {
      const list=v.format===2?v.items:v;check(Array.isArray(list)&&list.length<=100);
      return {format:2,items:list.map(({name,design})=>{check(typeof name==='string'&&name.trim()&&name.length<=30&&design?.items?.length);return {name,design:convertDesign(design,{})};})};
    }
    if(key==='aiprefs') return PawPreferences(v);
    check(Number.isInteger(v.index)&&Array.isArray(v.threads)&&v.threads[v.index]&&v.threads.length<=24);
    for(const rows of v.threads) check(Array.isArray(rows)&&rows.length<=60&&rows.every(m=>['user','assistant'].includes(m?.role)&&typeof m.text==='string'&&m.text.length<=262144));
    return {format:2,index:v.index,threads:v.threads,meta:v.threads.map((rows,i)=>PawThreadMeta(v.meta?.[i]||{},rows.length))};
  }
  const put=(k,s)=>check(native.shelfPut(k,s)&&native.shelfGet(k)===s);
  const read=k=>{const s=native.shelfGet(k);check(typeof s==='string');return s;};
  function clearBackup() {for(const k of keys) native.shelfRemove('before'+k);}
  function backup() {
    const present=[];
    for(const k of keys) {const s=read(k);if(s) {put('before'+k,s);present.push(k);}}
    put('upgrading',JSON.stringify({present,build}));
  }
  function recover() {
    const j=read('upgrading');if(!j) return;
    const {present}=JSON.parse(j);check(Array.isArray(present)&&present.every(k=>keys.includes(k)));
    for(const k of keys) {
      if(present.includes(k)) {const old=read('before'+k);check(old);if(read(k)!==old) put(k,old);}
      else if(read(k)) {native.shelfRemove(k);check(!read(k));}
    }
    native.shelfRemove('upgrading');check(!read('upgrading'));clearBackup();diagnostic('UPGRADE_ROLLBACK');
  }
  function screen() {
    $('opening').hidden=true;$('upgrading').hidden=false;
    for(const e of document.body.children) if(e!==$('upgrading')) e.inert=true;
    window.pawBack=()=>true;
    window.pawEvent=e=>{if(e.type==='notice'||e.type==='error') $('upgradeTip').textContent=e.message;};
    $('upgradeRetry').onclick=()=>location.reload();
    $('upgradeExport').hidden=!native;$('upgradeExport').onclick=()=>native.post(JSON.stringify({action:'exportLogs'}));
  }
  async function start(ready) {
    let phase=0,progress=false,committed=false,rollback=false;
    async function step(n,text) {
      phase=n;diagnostic('UPGRADE_STEP',n);
      if(!progress) return;
      $('upgradeProgress').value=n;$('upgradeStep').textContent=text;
      await new Promise(resolve=>setTimeout(resolve,matchMedia('(prefers-reduced-motion: reduce)').matches?30:210));
    }
    try {
      check(build>0);
      const last=device?native.previousBuild():0;
      check(last>=0&&last<=build);
      if(device&&last===build) {
        if(read('upgrading')) {native.shelfRemove('upgrading');check(!read('upgrading'));clearBackup();}
      } else {
        if(files) recover();
        const root=PawShelf(native).raw();check(root!==null);
        if(device&&last>0) check(root&&root!=='{}');
        const legacy=root&&root!=='{}'?root:files?native.read():!native?localStorage.getItem('pawprint.p1.v1'):null;
        if(device) check(typeof legacy==='string');
        const raw=legacy||'{}';
        const needed=device?!!(last||native.hasPreviousData()||raw!=='{}'||keys.slice(1).some(k=>read(k))):raw!=='{}'&&JSON.parse(raw).build!==build;
        if(needed) {
          progress=device;screen();await step(8,'检查本机数据');
          if(files) {backup();rollback=true;}
          await step(25,'转换画布、标签与校准配置');
          const next=workspace(raw);
          await step(45,'更新对话、偏好和元素库');
          for(const k of keys.slice(1)) {
            const store=PawLocal(native,k),text=store.get();if(!text) continue;
            const converted=JSON.stringify(auxiliary(k,text));store.set(converted);check(store.get()===converted);
          }
          await step(65,'重建工作区并核对索引');
          if(next.indices) put('root',PawPortable.pack({...next,build,shelf:2}));
          else PawShelf(native).save(next,true);
          const verify=PawShelf(native).read();check(!verify.readFailed&&verify.printId===next.printId&&verify.boards.length===next.boards.length);
          await step(82,'更新加密的供应商配置');
          if(device) check(['ready','deferred'].includes(native.upgradeAi()));
          await step(95,'核对并提交新版本');
          if(device) check(native.finishUpgrade());
          committed=true;
          if(files) {native.shelfRemove('upgrading');check(!read('upgrading'));clearBackup();}
          if(!native) localStorage.removeItem('pawprint.p1.v1');
          await step(100,'已就绪');
          for(const e of document.body.children) e.inert=false;$('upgrading').hidden=true;
        } else if(device) {
          PawShelf(native).save(workspace('{}'),true);check(native.finishUpgrade());committed=true;
        }
      }
    } catch {
      diagnostic('UPGRADE_ERROR',phase);
      if(rollback&&!committed) {try {recover();}catch{diagnostic('ROLLBACK_ERROR',phase);}}
      screen();$('upgradeTitle').textContent='更新暂未完成';$('upgradeStep').textContent=`步骤 ${phase} · 请检查存储和设备解锁状态`;
      $('upgradeTip').textContent='已暂停启动。请勿卸载或清除数据，可导出日志后重试。';$('upgradeActions').hidden=false;return;
    }
    diagnostic('START_READY',build);ready();
  }
  window.PawUpgrade={build,start};
})();
