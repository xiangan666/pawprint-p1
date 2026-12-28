(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const all = selector => [...document.querySelectorAll(selector)];
  const native = window.PawAndroid;
  const cal=window.PawCalibration;
  const post = (action, extra={}) => native && native.post(JSON.stringify({action,...extra}));
  const sample = {name:'无线机械键盘',number:'ZC-2026-001',dept:'设计部',owner:'林小满',place:'A 座 302',title:'固定资产',code:''};
  const recommended = {qualityVersion:1,light:false,density:8,speed:1,standardDensity:8,standardSpeed:1,lightDensity:6,lightSpeed:1};
  const defaults = {w:48,h:30,template:'cat',...recommended,gap100:300,shiftDots:0,contentScale:1,offsetX:0,offsetY:0,templateTitles:{}};
  const templates = {cat:'猫咪工牌',grid:'经典表格',bar:'条码档案',minimal:'简约大字'};
  const presets = [[48,30],[40,30],[40,25],[30,20],[48,40],[40,40]];
  const keys = Object.keys(sample);
  const range = (v,min,max,alt) => Number.isInteger(v) && v>=min && v<=max ? v : alt;
  const studioKey = 'pawprint.p1.v1';
  let toastId, tab='edit', sheet='', onConfirm, onCancel, focusBefore;
  let status='offline', printerName='', copies=1, sending=false, scanActive=false, report={};

  function toast(message) {
    clearTimeout(toastId);
    $('toast').textContent=message;
    $('toast').hidden=false;
    toastId=setTimeout(()=>{$('toast').hidden=true;},message.length>18?4400:2400);
  }
  function read() {
    try { return JSON.parse(native?native.read():localStorage.getItem(studioKey))||{}; }
    catch (_) { return {}; }
  }
  function quality(c) {
    // Older builds left the light cap in place when switching to standard.
    // Migrate the old 6/1 combination just once, never a later user choice.
    if (!c.qualityVersion && c.density===6 && c.speed===1 && typeof c.light==='boolean') return {...recommended};
    // The first release had no mode switch and could store maximum darkness.
    const light=c.light===true || (c.light===undefined && c.density!==undefined);
    const density=Math.min(range(c.density,1,15,light?6:8),light?6:15),speed=range(c.speed,1,5,1);
    return {qualityVersion:1,light,density,speed,
      standardDensity:light?range(c.standardDensity,1,15,8):density,standardSpeed:light?range(c.standardSpeed,1,5,1):speed,
      lightDensity:light?density:range(c.lightDensity,1,6,6),lightSpeed:light?speed:range(c.lightSpeed,1,5,1)};
  }
  function config(c={}, legacyTitle='固定资产') {
    return {
      w:range(c.w,30,48,48),h:range(c.h,20,60,30),
      template:Object.keys(templates).includes(c.template)?c.template:'cat',
      ...quality(c),
      gap100:range(c.gap100,0,1000,300),shiftDots:range(c.shiftDots,-24,24,0),
      contentScale:Number.isFinite(c.contentScale) && c.contentScale>=.65 && c.contentScale<=1.35 ? c.contentScale : range(c.contentScale,65,135,100)/100,
      alignedWith:typeof c.alignedWith==='string'?c.alignedWith:'',
      offsetX:Number.isFinite(Number(c.offsetX))?Number(c.offsetX):0,
      offsetY:Number.isFinite(Number(c.offsetY))?Number(c.offsetY):0,
      templateTitles:Object.fromEntries(Object.keys(templates).map(k=>[k,String(c.templateTitles?.[k]??legacyTitle).slice(0,24)]))
    };
  }
  function clean(item) {
    return Object.fromEntries(keys.map(k=>[k,String(item[k]??'').slice(0,$(k).maxLength)]));
  }
  const initial = read();
  let label = clean(initial.label||sample), cfg = config(initial.cfg||{},initial.label?.title||sample.title);
  const stock=(c=cfg)=>`${c.w}x${c.h}`;
  const profiles=Object.create(null);
  for (const [key,p] of Object.entries(initial.profiles||{})) {
    if (!/^\d{2}x\d{2}$/.test(key) || !p) continue;
    const [w,h]=key.split('x').map(Number);
    try {
      cal.geometry(w,h,p);
      profiles[key]={x:p.x,y:p.y,pw:p.pw,ph:p.ph};
    } catch (_) { /* Ignore corrupt profiles rather than breaking the editor. */ }
  }
  const profile=()=>profiles[stock()];
  const fingerprint=p=>p?[stock(),p.x,p.y,p.pw,p.ph].join(':'):'';
  const rawPage=document.createElement('canvas');
  const mm=dots=>`${Number((dots/8).toFixed(3))} mm`;
  const direction=(value,positive,negative)=>value===0?'居中':`${value>0?positive:negative} ${mm(Math.abs(value))}`;
  const summary=p=>`${direction(p.x,'右','左')} · ${direction(p.y,'下','上')}`;
  let candidate=null, request=0, pendingPhoto=null, lastCalibration=null, calMode='dual', photos=[], activePhoto=0;
  let connection=0, nextJob=0, calJob=null, finishingJob=0, resumeCal=false;
  function centered(c,p) {
    return {...c,shiftDots:0,offsetX:0,offsetY:0,alignedWith:fingerprint(p)};
  }
  function alignStock() {
    const p=profile();
    // Never carry fine tuning from a different calibration into a new size,
    // or from a saved label into a profile that has since been removed.
    if (cfg.alignedWith!==fingerprint(p)) cfg=centered(cfg,p);
  }
  alignStock();
  let saved = (Array.isArray(initial.saved)?initial.saved:[]).filter(e=>e && e.label && e.cfg).slice(0,100)
    .map(e=>({label:clean(e.label),cfg:config(e.cfg,e.label.title||sample.title)}));
  function store() {
    try {
      const raw=JSON.stringify({label,cfg,saved,profiles});
      if (native) { if (!native.save(raw)) throw new Error(); }
      else localStorage.setItem(studioKey,raw);
      return true;
    } catch (_) { toast('本机存储不可用，请先导出标签'); return false; }
  }
  function icon(symbol) {
    const ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg'), use=document.createElementNS(ns,'use');
    use.setAttribute('href','#'+symbol); svg.append(use); return svg;
  }
  function make(tag,className,text) {
    const el=document.createElement(tag); el.className=className;
    if (text!==undefined) el.textContent=text;
    return el;
  }
  function showSheet(id,title) {
    if (sheet==='calPanel' && id!=='calPanel') leaveCalibration();
    if (!sheet) {
      focusBefore=document.activeElement;
      if (focusBefore) focusBefore.blur();
    }
    sheet=id;
    $('sheetTitle').textContent=title;
    all('.sheetBody').forEach(el=>el.hidden=el.id!==id);
    $('backdrop').hidden=false;
    document.body.classList.add('modal');
    document.querySelector('.sheet').scrollTop=0;
    $('close').focus({preventScroll:true});
  }
  function closeSheet() {
    const cancel=sheet==='confirm'?onCancel:null;
    if (sheet==='devices') { scanActive=false; resumeCal=false; post('stop'); }
    if (sheet==='calPanel') leaveCalibration();
    sheet=''; $('backdrop').hidden=true;
    document.body.classList.remove('modal');
    if (focusBefore && focusBefore.tagName==='BUTTON') focusBefore.focus({preventScroll:true});
    if (cancel) cancel();
  }
  function confirmAction(title,question,button,ok,cancel) {
    $('question').textContent=question; $('yes').textContent=button;
    onConfirm=ok; onCancel=cancel; showSheet('confirm',title);
  }
  $('yes').onclick=()=>{ const ok=onConfirm; onCancel=null; closeSheet(); ok(); };
  $('close').onclick=$('cancel').onclick=closeSheet;
  $('backdrop').onclick=e=>{ if (e.target===$('backdrop')) closeSheet(); };
  window.pawBack=()=>{
    if (sheet) { closeSheet(); return true; }
    if (tab!=='edit') { changeTab('edit'); return true; }
    return false;
  };
  document.addEventListener('keydown',e=>{ if (e.key==='Escape') window.pawBack(); });

  function draw(view,c,raw=document.createElement('canvas'),p=profile()) {
    const result=window.PawLabel.render(raw,{...label,title:c.templateTitles[c.template]},{...c,calibration:p});
    if(p) cal.preview(raw,view,p);
    else {
      view.width=raw.width; view.height=raw.height;
      view.getContext('2d').drawImage(raw,0,0);
    }
    return result;
  }
  function paint() {
    try { report=draw($('label'),cfg,rawPage); }
    catch (_) { report={error:'标签生成失败，请检查输入内容'}; }
    $('paper').classList.toggle('tall',$('label').height>$('label').width*.82);
    const size=`${cfg.w} × ${cfg.h} mm`;
    $('size').querySelector('span').textContent=size;
    $('paperSettings').querySelector('span').textContent=size;
    $('calSummary').textContent=profile()?`已校准 · ${summary(profile())}`:'双张精校 · 自动识别 A / B';
    $('warning').textContent=report.error||report.warning||'';
    $('warning').hidden=!$('warning').textContent;
    $('qrField').hidden=cfg.template==='bar';
    $('barNote').hidden=cfg.template!=='bar';
    if (tab==='styles') thumbnails();
  }
  function fill() {
    // Sample data and older drafts can carry the title of a different template.
    label.title=cfg.templateTitles[cfg.template];
    keys.forEach(k=>{$(k).value=label[k];});
    settings(); paint(); store();
  }
  function changeTab(next) {
    tab=next;
    all('[data-tab]').forEach(btn=>{
      const active=btn.dataset.tab===next;
      btn.setAttribute('aria-pressed',active); $(btn.dataset.tab).hidden=!active;
    });
    if (next==='styles') thumbnails();
  }
  all('[data-tab]').forEach(btn=>{btn.onclick=()=>changeTab(btn.dataset.tab);});
  keys.forEach((k,index)=>{
    $(k).oninput=()=>{ label[k]=$(k).value; paint(); store(); };
    $(k).onkeydown=e=>{
      if (e.key==='Enter' && !e.isComposing) {
        e.preventDefault();
        const next=$(keys[index+1]);
        if (next && next.offsetWidth) next.focus(); else $(k).blur();
      }
    };
  });
  $('advance').onclick=()=>{
    const old=label.number.trim();
    const match=old.match(/\d+$/);
    let digits=match?match[0].split(''):[], carry=1;
    for (let i=digits.length-1;i>=0 && carry;i--) {
      const n=Number(digits[i])+carry; digits[i]=String(n%10); carry=n>9?1:0;
    }
    if (carry) digits.unshift('1');
    const next=match?old.slice(0,match.index)+digits.join(''):(old?old+'-':'ZC-')+'001';
    if (next.length>$('number').maxLength) return toast('编号已到长度上限');
    label.number=next; fill();
    if (label.code.trim() && cfg.template!=='bar') toast('编号已更新，自定义二维码内容保持不变');
  };
  $('newLabel').onclick=()=>confirmAction('新建标签','清空当前资产资料，保留标题、纸张和打印设置。已保存的标签不受影响。','新建',()=>{
    label=clean({title:label.title}); copies=1; counts(); fill(); $('name').focus();
  });
  $('example').onclick=()=>confirmAction('载入示例','示例会替换当前草稿，标签夹中的内容不变。','载入',()=>{
    label={...sample}; fill(); window.scrollTo(0,0);
  });

  const templateButtons=Object.entries(templates).map(([id,title])=>{
    const button=make('button',''); button.dataset.template=id;
    button.append(make('canvas',''),make('span','',title));
    button.onclick=()=>{ cfg.template=id; label.title=cfg.templateTitles[id]; $('title').value=label.title; paint(); store(); };
    $('templates').append(button); return button;
  });
  function thumbnails() {
    for (const btn of templateButtons) {
      const template=btn.dataset.template;
      btn.setAttribute('aria-pressed',cfg.template===template);
      draw(btn.querySelector('canvas'),{...cfg,template});
    }
  }
  for (let gap=0;gap<=1000;gap+=50) $('gap100').add(new Option(`${(gap/100).toFixed(2)} mm`,String(gap)));
  function settings() {
    $('light').checked=cfg.light;
    $('qualitySummary').textContent=`${cfg.light?'轻印':'标准'} · 浓度 ${cfg.density} / 速度 ${cfg.speed}`;
    $('density').max=cfg.light?'6':'15';
    for (const k of ['density','speed','gap100']) $(k).value=String(cfg[k]);
    $('contentScale').value=String(Number((cfg.contentScale*100).toFixed(3)));
    $('offsetX').value=String(cfg.offsetX);
    $('offsetY').value=String(cfg.offsetY);
    for (const s of all('.range input')) s.style.setProperty('--pct',`${100*(s.value-s.min)/(s.max-s.min)}%`);
    $('densityValue').textContent=cfg.density+(cfg.density===15?' · 最浓':cfg.density===1?' · 最淡':'');
    $('speedValue').textContent=cfg.speed+(cfg.speed===1?' · 最慢':cfg.speed===5?' · 最快':'');
    $('legacyShift').hidden=!cfg.shiftDots;
    $('shiftDotsValue').textContent=`旧版硬件偏移 ${mm(cfg.shiftDots)}`;
  }
  for (const k of ['density','speed','gap100']) {
    $(k).oninput=()=>{
      cfg[k]=Number($(k).value);
      if(k!=='gap100') cfg[(cfg.light?'light':'standard')+(k==='density'?'Density':'Speed')]=cfg[k];
      settings(); store();
    };
  }
  $('contentScale').onchange=()=>{const value=Number($('contentScale').value);if(!Number.isFinite(value)||value<65||value>135){$('contentScale').value=String(Math.round(cfg.contentScale*100));return toast('整体缩放范围为 65%–135%')}cfg.contentScale=value/100;settings();paint();store()};
  for (const k of ['offsetX','offsetY']) $(k).onchange=()=>{
    const value=Number($(k).value);
    if (!Number.isFinite(value)) {$(k).value=String(cfg[k]);return toast('请输入有效数字')}
    cfg[k]=value;settings();paint();store();
  };
  $('title').oninput=()=>{label.title=$('title').value;cfg.templateTitles[cfg.template]=label.title;paint();store()};
  $('title').onfocus=()=>{$('title').placeholder=`${templates[cfg.template]}标题`};
  $('clearLegacy').onclick=()=>{cfg.shiftDots=0; settings(); paint(); store();};
  $('zeroOffsets').onclick=()=>{cfg=centered(cfg,profile()); settings(); paint(); store(); toast('已清除额外偏移');};
  $('light').onchange=()=>{
    cfg.light=$('light').checked;
    cfg.density=cfg.light?cfg.lightDensity:cfg.standardDensity;
    cfg.speed=cfg.light?cfg.lightSpeed:cfg.standardSpeed;
    settings(); paint(); store();
  };
  $('recommend').onclick=()=>{
    Object.assign(cfg,recommended); settings(); paint();
    if(store()) toast('已用标准 8 / 1 · 纸型和校准不变');
  };
  $('resetSettings').onclick=()=>{
    for(const key of Object.keys(profiles)) delete profiles[key];
    lastCalibration=null;
    cfg={...defaults,alignedWith:'',templateTitles:{...cfg.templateTitles}};
    label.title=cfg.templateTitles.cat; $('title').value=label.title;
    copies=1; counts(); settings(); paint(); store(); toast('已还原打印参数和纸型校准');
  };
  // A photo is ephemeral. A replacement, cancellation or panel close invalidates
  // any in-flight decoder result. Only four measured integers enter storage.
  function clearPhotoViews() {
    pendingPhoto=null; candidate=null;
    for (const id of ['calPhoto','calScan','calAfter']) $(id).width=$(id).height=1;
    $('calRecommendation').textContent='';
    $('calFile').value=''; $('calSetup').hidden=false; $('calReview').hidden=true;
    $('calApply').disabled=true;
  }
  function leaveCalibration() {
    // A page already submitted cannot be recalled. Revoke permission for B
    // but keep the printer busy until the pending receipt/state or timeout.
    if (calJob) calJob.stopped=true;
    clearPhotoViews(); photos=[];
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden && calJob) calJob.stopped=true;
  });
  function calMessage(message,problem=false) {
    $('calStatus').textContent=message; $('calStatus').classList.toggle('problem',problem);
  }
  function expectedPhoto() {
    if(calMode==='single') return 'single';
    return photos.length?(photos[0].result.kind==='A'?'B':'A'):'any';
  }
  function photoControls() {
    const expected=expectedPhoto();
    $('calChoose').textContent=expected==='single'?'选择旧版单张照片':expected==='any'?'选择第 1 张照片 · A 或 B':`选择第 2 张照片 · ${expected}`;
    $('calRestart').hidden=calMode!=='dual'||!photos.length;
    $('calPrint').hidden=calMode!=='dual'||!!photos.length;
    $('calManage').hidden=!!photos.length || ($('calClear').hidden && $('calUndo').hidden);
  }
  function resetPhotos(mode) {
    clearPhotoViews(); calMode=mode; photos=[];
    const dual=mode==='dual';
    $('calDual').setAttribute('aria-pressed',String(dual)); $('calSingle').setAttribute('aria-pressed',String(!dual));
    cal.target($('calTarget'),cfg.w,cfg.h,dual?'A':'single');
    if(dual) cal.target($('calTargetB'),cfg.w,cfg.h,'B');
    $('calTargetB').hidden=!dual; $('calTarget').parentElement.classList.toggle('single',!dual);
    $('calStock').textContent=`${cfg.w} × ${cfg.h} mm`;
    $('calDescription').textContent=dual?'A、B 各 1 张 · 不印资产资料':'仅识别旧版居中样张';
    $('calPrior').textContent=profile()?`本纸型：${summary(profile())}。重新校准不叠加。`:'先量白色贴纸，不含底纸和间隙。48 mm 是打印头最大宽度，不一定是纸宽。';
    $('calClear').hidden=!profile(); $('calUndo').hidden=lastCalibration?.key!==stock();
    photoControls();
    calMessage(dual?'已有两张照片可直接选，顺序不限。自动核对两次测量，照片只在本机处理。':'请选回打印时的纸型。单张照片只在本机处理，不做双张比对。');
    document.querySelector('.sheet').scrollTop=0;
  }
  function openCal() {
    showSheet('calPanel','拍照自动校准');
    clearTimeout(toastId); $('toast').hidden=true;
    resetPhotos('dual'); updatePrinter();
  }
  $('calOpen').onclick=openCal;
  function endCalibrationJob(message,problem=false) {
    finishingJob=status==='printing'?calJob.job:0;
    clearTimeout(calJob.timer); calJob=null;
    sending=status==='printing'; updatePrinter();
    if(sheet==='calPanel' && message) calMessage(message,problem);
    else if(problem) toast(message);
  }
  function startCalibrationPrint(kind,{w,h,gap100,session}) {
    if (sheet!=='calPanel'||calMode!=='dual'||status!=='ready'||sending||session<=0||session!==connection||
        cfg.w!==w||cfg.h!==h||cfg.gap100!==gap100||document.hidden) {
      return calMessage('连接、纸型或页面已改变，未发送。请重新确认。',true);
    }
    const job=++nextJob, png=$(kind==='A'?'calTarget':'calTargetB').toDataURL('image/png').split(',')[1];
    // The native single-page timeout is 49 s. Do not continue on a late
    // receipt, including one queued while the WebView timers were paused.
    calJob={w,h,gap100,session,kind,job,deadline:Date.now()+55000};
    calJob.timer=setTimeout(()=>{
      if(calJob?.job!==job) return;
      endCalibrationJob('回执超时，已停止后续任务。请先核对出纸。',true); post('sync');
    },55000);
    sending=true; updatePrinter();
    calMessage(`正在打印 ${kind}，请等待回执。关闭面板将停止发送后续样张。`);
    post('calibrationPrint',{w,h,gap100,session,job,kind,copies:1,density:6,speed:1,shiftDots:0,light:true,png});
  }
  $('calPrint').onclick=()=>{
    if (sending || status==='connecting'||calMode!=='dual'||photos.length) return;
    if (status!=='ready') { closeSheet(); resumeCal=true; deviceSheet(); return; }
    const {w,h,gap100}=cfg, session=connection;
    confirmAction('打印两张精校标签',`${w} × ${h} mm · 间隙 ${gap100/100} mm。先印 A，收到成功回执且设备就绪后再印 B。浓度 6、速度 1，不使用已有偏移。请确认已装好标签纸。`,'打印 2 张',()=>{
      openCal(); startCalibrationPrint('A',{w,h,gap100,session});
    },openCal);
  };
  function selectPhoto() {
    if(sending) return;
    if(candidate) photos.splice(activePhoto,1);
    clearPhotoViews(); photoControls();
    pendingPhoto={id:++request,key:stock(),expected:expectedPhoto()};
    calMessage($('calChoose').textContent);
    if(native) post('pickCalibration',{request});
    else $('calFile').click();
  }
  $('calChoose').onclick=$('calAgain').onclick=selectPhoto;
  $('calRestart').onclick=()=>resetPhotos('dual');
  $('calDual').onclick=()=>{ if(!sending&&calMode!=='dual') resetPhotos('dual'); };
  $('calSingle').onclick=()=>{ if(!sending&&calMode!=='single') resetPhotos('single'); };
  function photoFailed(message) {
    clearPhotoViews(); photoControls();
    calMessage(message+(photos.length?` 已保留 ${photos[0].result.kind}，请重选 ${expectedPhoto()}。`:''),true);
  }
  $('calFile').oncancel=()=>photoFailed('已取消选图。');
  $('calFile').onchange=()=>{
    const file=$('calFile').files[0]; if(!file||!pendingPhoto) return;
    if(!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>24000000)
      return photoFailed('请选择小于 24 MB 的 JPEG、PNG 或 WebP 照片。');
    const id=request, reader=new FileReader();
    reader.onload=()=>analysePhoto(reader.result,id);
    reader.onerror=()=>{if(id===pendingPhoto?.id)photoFailed('照片读取失败');}; reader.readAsDataURL(file);
  };
  function comparePhoto(enhanced) {
    $('calPhoto').hidden=enhanced; $('calScan').hidden=!enhanced;
    $('calOriginal').setAttribute('aria-pressed',String(!enhanced));
    $('calEnhanced').setAttribute('aria-pressed',String(enhanced));
  }
  $('calOriginal').onclick=()=>comparePhoto(false);
  $('calEnhanced').onclick=()=>comparePhoto(true);
  function showDetection(frame,{corners,marks,origin,cross,filter,scan}) {
    // Crop both views identically, leaving a ring of real background for checking the fit.
    const xs=corners.map(q=>q[0]),ys=corners.map(q=>q[1]);
    const short=Math.min(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys));
    const pad=short*.09,r=Math.max(3,short*.029);
    const x=Math.max(0,Math.floor(Math.min(...xs)-pad)),y=Math.max(0,Math.floor(Math.min(...ys)-pad));
    const width=Math.min(frame.width,Math.ceil(Math.max(...xs)+pad))-x;
    const height=Math.min(frame.height,Math.ceil(Math.max(...ys)+pad))-y;
    for(const id of ['calPhoto','calScan']) {
      const view=$(id); view.width=width; view.height=height;
      const c=view.getContext('2d');
      if(id==='calPhoto') c.putImageData(frame,-x,-y);
      else {
        const image=c.createImageData(width,height),pixels=image.data;
        for(let j=0,k=0;j<height;j++) for(let i=0;i<width;i++,k+=4) {
          pixels[k]=pixels[k+1]=pixels[k+2]=scan[(j+y)*frame.width+x+i];
          pixels[k+3]=255;
        }
        c.putImageData(image,0,0);
      }
      c.translate(-x,-y);
      c.lineWidth=Math.max(1.5,r*.29); c.strokeStyle='#00ac7a';
      c.beginPath(); c.moveTo(...corners[0]); corners.slice(1).forEach(q=>c.lineTo(...q)); c.closePath(); c.stroke();
      const ring=(q,size)=>{c.beginPath();c.arc(...q,size,0,Math.PI*2);c.stroke();};
      ring(origin,r*1.5); c.strokeStyle='#ff456a'; ring(cross,r*.8);
      for(const q of marks) ring(q,r*1.55);
    }
    $('calRecommendation').textContent='自动推荐 · '+filter;
    comparePhoto(filter!=='原图');
  }
  function reviewPhoto(index,entries=photos) {
    const {frame,result}=entries[index]; activePhoto=index;
    for(const kind of ['A','B']) $('cal'+kind).setAttribute('aria-pressed',String(kind===result.kind));
    $('calAgain').textContent=calMode==='dual'?`重选 ${result.kind} 照片`:'重新选图';
    showDetection(frame,result);
  }
  for(const kind of ['A','B']) $('cal'+kind).onclick=()=>reviewPhoto(photos.findIndex(p=>p.result.kind===kind));

  function reviewCalibration(p,entries) {
    const {x,y,pw,ph}=p, area=cal.geometry(cfg.w,cfg.h,p);
    const dual=entries.length===2;
    $('calPages').hidden=!dual;
    const mismatch=Math.abs(pw-cfg.w*8)>12 || Math.abs(ph-cfg.h*8)>12;
    $('calX').textContent=direction(x,'右移','左移'); $('calY').textContent=direction(y,'下移','上移');
    $('calInfo').classList.toggle('problem',mismatch);
    const readings=entries.map(({result:r})=>`${r.kind}：${summary(r)}`).sort();
    $('calInfo').textContent=(dual?`${readings.join('；')}。扣除样张偏移后取平均。`:'')+
      `纸面约 ${(pw/8).toFixed(1)} × ${(ph/8).toFixed(1)} mm，可用 ${(area.width/8).toFixed(1)} × ${(area.height/8).toFixed(1)} mm。`+
      (mismatch?`与设置的 ${cfg.w} × ${cfg.h} mm 有差异，请核对绿框和实物。若选错尺寸，请改纸型后重印校准页。`:'请核对绿框。');
    const info=draw($('calAfter'),centered(cfg,p),document.createElement('canvas'),p);
    $('calEffect').textContent=`预计纸面 · 替换旧偏移，保留 ${Number((cfg.contentScale*100).toFixed(2))}% 缩放。`+
      (info.error||info.warning||'');
    reviewPhoto(entries.length-1,entries); photos=entries;
    candidate={p,key:stock()}; $('calSetup').hidden=true; $('calReview').hidden=false; $('calApply').disabled=false;
    document.querySelector('.sheet').scrollTop=0;
  }
  async function analysePhoto(src,id) {
    const ticket=pendingPhoto;
    if(sheet!=='calPanel'||!ticket||id!==ticket.id||ticket.decoding||ticket.key!==stock()) return;
    ticket.decoding=true;
    calMessage('正在自动选取滤镜，核对纸边、定位块和点列…');
    const image=new Image(); image.src=src;
    try {
      await image.decode();
      if(sheet!=='calPanel'||ticket!==pendingPhoto||ticket.key!==stock()) return;
      const canvas=document.createElement('canvas'), c=canvas.getContext('2d',{willReadFrequently:true});
      const scale=Math.min(1,1280/Math.max(image.naturalWidth,image.naturalHeight));
      canvas.width=Math.round(image.naturalWidth*scale); canvas.height=Math.round(image.naturalHeight*scale);
      c.drawImage(image,0,0,canvas.width,canvas.height);
      const frame=c.getImageData(0,0,canvas.width,canvas.height);
      canvas.width=canvas.height=1;
      const result=cal.detect(frame,cfg.w,cfg.h,true,ticket.expected);
      const {x,y,pw,ph,kind}=result;
      if(calMode==='dual' && kind==='single') throw new Error('未见 A/B 身份点。旧照片请选择「兼容旧单张」。');
      cal.geometry(cfg.w,cfg.h,result);
      // At most two source frames and their one-channel scans. A failed
      // second reading must neither replace the first nor change storage.
      if(calMode==='dual'&&!photos.length) {
        photos=[{frame,result}]; photoControls();
        calMessage(`${kind} 已识别：${summary(result)}。请再选 ${expectedPhoto()}，两次测量一致后才能应用。`);
      } else {
        const p=calMode==='dual'?cal.combine(photos[0].result,result):{x,y,pw,ph};
        reviewCalibration(p,[...photos,{frame,result}]);
      }
      pendingPhoto=null; $('calFile').value='';
    } catch(error) {
      if(ticket!==pendingPhoto) return;
      photoFailed(error instanceof DOMException?'打不开这张照片，请重新选择。':error.message||'未识别，请重新拍摄。');
    }
  }
  function commitProfile(p,positions,message) {
    const key=stock(),old=profiles[key], previous=cfg;
    if(p) profiles[key]=p; else delete profiles[key];
    cfg={...centered(cfg,p),...positions};
    if(!store()) {
      if(old) profiles[key]=old; else delete profiles[key];
      cfg=previous; return;
    }
    settings(); paint(); closeSheet(); window.scrollTo(0,0); toast(message);
    return true;
  }
  $('calApply').onclick=()=>{
    if(!candidate||candidate.key!==stock()||sending) return;
    const {offsetX,offsetY,shiftDots}=cfg;
    const undo={key:stock(),p:profile(),positions:{offsetX,offsetY,shiftDots}};
    if(commitProfile(candidate.p,{},'已校准本纸型 · 可在校准页撤销')) lastCalibration=undo;
  };
  $('calUndo').onclick=()=>{
    if(!sending&&lastCalibration?.key===stock()&&commitProfile(lastCalibration.p,lastCalibration.positions,'已撤销校准')) lastCalibration=null;
  };
  $('calClear').onclick=()=>{
    if(!sending && commitProfile(null,{},'已移除此纸型校准')) lastCalibration=null;
  };
  function showTrace(text) {
    $('receipt').textContent=text||'';
    $('lastJob').hidden=!text;
  }
  function openLog() {
    if (sheet==='devices') closeSheet();
    showSheet('logPanel','打印日志');
    $('logText').textContent=native?'正在读取…':'在 Android 应用中可查看蓝牙及打印日志。';
    for (const key of ['recordLog','refreshLogs','clearLogs','exportLogs']) $(key).disabled=!native;
    post('logs');
  }
  $('logButton').onclick=$('deviceLog').onclick=openLog;
  $('refreshLogs').onclick=()=>post('logs');
  $('exportLogs').onclick=()=>post('exportLogs');
  $('recordLog').onchange=()=>post('record',{enabled:$('recordLog').checked});
  $('clearLogs').onclick=()=>confirmAction('清空打印日志','将删除本机日志和最近一次打印回执，不会删除标签或已导出的文件。','清空',()=>{
    post('clearLogs'); openLog();
  },openLog);
  $('probe').onclick=()=>{
    if (status!=='ready') return deviceSheet();
    if (sending) return;
    confirmAction('轻量试印 1 张',`仅印小字「P1」，${cfg.w} × ${cfg.h} mm，浓度 4、速度 1，不印资产内容。若曾突然关机，先确认微打能正常打印；再关机请停止使用。`,'试印 1 张',()=>{
      if (status!=='ready'||sending) return toast('连接状态已变，请确认设备后再操作');
      sending=true; updatePrinter(); $('lastJob').open=true;
      post('probe',{w:cfg.w,h:cfg.h});
    });
  };
  function highlightSize() {
    [...$('presets').children].forEach((b,i)=>b.setAttribute('aria-pressed',
      presets[i][0]===Number($('w').value) && presets[i][1]===Number($('h').value)));
  }
  function setSize(w,h) { $('w').value=w; $('h').value=h; highlightSize(); }
  for (const [w,h] of presets) {
    const b=make('button','',`${w} × ${h}`); b.onclick=()=>setSize(w,h); $('presets').append(b);
  }
  $('w').oninput=$('h').oninput=highlightSize;
  $('size').onclick=$('paperSettings').onclick=()=>{ setSize(cfg.w,cfg.h); showSheet('sizes','标签尺寸'); };
  $('applySize').onclick=()=>{
    const w=range(Number($('w').value),30,48,0),h=range(Number($('h').value),20,60,0);
    if (!w||!h) return toast('请输入整数：宽 30–48，高 20–60 mm');
    cfg.w=w; cfg.h=h; alignStock(); settings(); paint(); store(); closeSheet();
  };
  $('zoom').onclick=$('paper').onclick=()=>{
    $('full').src=$('label').toDataURL();
    $('dimensions').textContent=report.error||`${profile()?`预计纸面 ${$('label').width} × ${$('label').height} 点 · 导出与打印含补偿的原图 `:''}${cfg.w} × ${cfg.h} mm  ·  ${cfg.w*8} × ${cfg.h*8} 点  ·  203 DPI`;
    showSheet('preview','打印预览');
  };
  function output(action) {
    if (report.error) return toast(report.error);
    const url=rawPage.toDataURL('image/png');
    if (!native) {
      if (action==='print') return toast('请在爪印工坊 Android 应用内连接 P1');
      const link=make('a',''); link.download=`标签-${label.number}.png`; link.href=url; link.click(); return;
    }
    if (action==='print') { sending=true; updatePrinter(); }
    const p=profile();
    post(action,{...cfg,copies,shiftDots:p?0:cfg.shiftDots,corrected:!!p,calX:p?.x,calY:p?.y,number:label.number,png:url.split(',')[1]});
  }
  $('download').onclick=$('export').onclick=()=>output('export');

  function record() {
    if (report.error) return toast(report.error);
    const existing=saved.findIndex(entry=>entry.label.number.trim()===label.number.trim());
    if (existing<0 && saved.length>=100) return toast('标签夹已满，请先删除不需要的标签');
    const save=()=>{
      if (existing>=0) saved.splice(existing,1);
      saved.unshift({label:{...label},cfg:{...cfg,templateTitles:{...cfg.templateTitles}}});
      if (store()) toast('已保存到我的标签夹');
    };
    if (existing>=0) confirmAction('更新标签','已保存相同编号，是否用当前内容替换？','更新',save);
    else save();
  }
  function listRecords() {
    const q=$('query').value.trim().toLowerCase();
    const records=$('records'); records.textContent='';
    saved.forEach((item,i)=>{
      if (!Object.values(item.label).join(' ').toLowerCase().includes(q)) return;
      const row=make('div','record'), load=make('button','load'), remove=make('button','remove');
      load.append(make('strong','',item.label.name),make('small','',`${item.label.number} · ${item.cfg.w} × ${item.cfg.h} mm`));
      load.onclick=()=>{
        const apply=()=>{
          label={...item.label}; cfg=config(item.cfg,label.title); alignStock(); copies=1; counts(); changeTab('edit'); fill(); window.scrollTo(0,0);
        };
        confirmAction('打开已存标签',`使用「${item.label.name}」的内容、尺寸和打印设置替换当前草稿？`,'打开',apply,openShelf);
      };
      remove.setAttribute('aria-label','删除 '+item.label.name); remove.append(icon('trash'));
      remove.onclick=()=>confirmAction('删除标签',`从本机删除「${item.label.name}」？此操作无法撤销。`,'删除',()=>{
        saved.splice(i,1); store(); openShelf();
      },openShelf);
      row.append(load,remove); records.append(row);
    });
    if (!records.children.length) records.append(make('p','empty',saved.length?'没有匹配的标签':'标签夹还是空的。编辑后点左下角「保存」。'));
  }
  function openShelf() { listRecords(); showSheet('shelf',`我的标签夹 · ${saved.length}`); }
  $('query').oninput=listRecords; $('library').onclick=()=>{ $('query').value=''; openShelf(); };
  $('save').onclick=record;

  function counts() {
    $('count').textContent=`${copies} 张`;
    $('less').disabled=copies<=1 || sending;
    $('more').disabled=copies>=20 || sending;
  }
  $('less').onclick=()=>{ copies=Math.max(1,copies-1); counts(); };
  $('more').onclick=()=>{ copies=Math.min(20,copies+1); counts(); };
  function updatePrinter() {
    const online=status==='ready'||status==='printing';
    $('device').classList.toggle('connected',online);
    $('device').querySelector('span').textContent=online?'已连接':status==='connecting'?'连接中':'连接 P1';
    $('print').disabled=sending||status==='connecting';
    $('probe').disabled=sending||status==='connecting';
    $('calPrint').disabled=sending||status==='connecting'||!native;
    $('calPrint').textContent=calJob?`等待 ${calJob.kind} 回执…`:online?'打印 A、B 两张样张':'先连接 P1';
    $('calDual').disabled=$('calSingle').disabled=sending;
    $('calChoose').disabled=$('calOpen').disabled=sending;
    $('calClear').disabled=$('calUndo').disabled=sending;
    $('clearLogs').disabled=sending||!native;
    $('print').querySelector('span').textContent=sending?'打印中…':'一键打印';
    counts();
    if (sheet!=='devices') return;
    $('phoneSettings').hidden=online||!native;
    $('scan').disabled=!!sending||!native;
    $('scan').textContent=online?'断开连接':status==='connecting'?'取消连接':scanActive?'停止搜索':'重新搜索';
    if (online||status==='connecting') {
      $('printers').textContent='';
      $('deviceHint').textContent=`${printerName} · ${online?'已连接':'连接中…'}`;
    }
  }
  function scan() {
    $('printers').textContent='';
    if (!native) { $('deviceHint').textContent='此为离线界面预览。请安装 Android 版连接打印机。'; return; }
    $('deviceHint').textContent='正在搜索附近的 P1…';
    scanActive=true; updatePrinter(); post('scan');
  }
  function deviceSheet() {
    showSheet('devices','连接打印机'); updatePrinter();
    if (status==='offline') scan();
  }
  $('device').onclick=deviceSheet;
  $('scan').onclick=()=>{
    if (status!=='offline') { post('disconnect'); $('deviceHint').textContent='正在断开…'; }
    else if (scanActive) { scanActive=false; post('stop'); $('deviceHint').textContent='已停止搜索。'; updatePrinter(); }
    else scan();
  };
  all('[data-action]').forEach(el=>el.onclick=()=>{ closeSheet(); post(el.dataset.action); });
  $('print').onclick=()=>{
    if (report.error) return toast(report.error);
    if (sending || status==='connecting') return;
    if (status!=='ready') return deviceSheet();
    if (cfg.density>10) {
      confirmAction('确认高浓度打印',`当前浓度为 ${cfg.density}。若出现过打印时突然关机，请取消，先开启轻印模式。`,'继续打印',()=>{
        if (status==='ready'&&!sending) output('print');
      });
    } else output('print');
  };
  window.pawEvent=evt=>{
    if(evt.type==='calibrationPhoto') {
      if(sheet!=='calPanel'||!pendingPhoto||evt.request!==pendingPhoto.id||pendingPhoto.decoding) return;
      if(!evt.jpeg) return photoFailed(evt.error||'没有选择照片');
      analysePhoto('data:image/jpeg;base64,'+evt.jpeg,evt.request);
    } else if (evt.type==='logs' && sheet==='logPanel') {
      $('recordLog').checked=evt.enabled;
      $('logHelp').textContent=(evt.enabled?'记录中。':'记录已暂停，已有日志保留。')+'仅存本机，最多约 384 KB。不记录资产、二维码和设备标识。';
      $('logText').textContent=evt.text||'暂无记录。';
      $('logText').scrollTop=$('logText').scrollHeight;
      $('exportLogs').disabled=!evt.text;
      $('clearLogs').disabled=sending;
    } else if (evt.type==='trace') {
      showTrace(evt.text);
      if (sheet==='logPanel') post('logs');
    } else if (evt.type==='devices' && sheet==='devices' && status==='offline') {
      const list=$('printers'); list.textContent=''; scanActive=evt.scanning;
      $('deviceHint').textContent=evt.items.length?'点选自己的 P1 进行连接。':evt.scanning?'正在搜索附近的 P1…':'未发现 P1，请检查蓝牙、权限和电源。';
      for (const item of evt.items) {
        const btn=make('button','target'), info=make('span','');
        info.append(make('strong','',item.name),make('small','',item.transport));
        btn.append(icon('bt'),info,icon('next'));
        btn.onclick=()=>{ scanActive=false; post('connect',{id:item.id,search:item.search}); };
        list.append(btn);
      }
      updatePrinter();
    } else if (evt.type==='state') {
      const previous=status;
      if(connection && (!Number.isInteger(evt.session)||evt.session<connection)) return;
      // An obsolete page must not overwrite the new page's busy/ready status.
      if(evt.session===connection && evt.job && evt.job!==(calJob?.job??finishingJob) &&
          (evt.status==='ready'||evt.status==='printing')) return;
      connection=evt.session??0;
      status=evt.status; printerName=evt.name;
      if(status!=='printing') finishingJob=0;
      if(calJob) {
        const job=calJob;
        if(connection!==job.session||status==='offline'||status==='connecting') {
          endCalibrationJob('连接已改变，已停止后续打印。请核对出纸。',true);
        } else if(status==='ready'&&evt.job===job.job&&job.success) {
          if(job.stopped||document.hidden||sheet!=='calPanel'||Date.now()>=job.deadline) {
            endCalibrationJob('已停止后续打印，请核对出纸。',true);
          } else if(job.kind==='A') {
            endCalibrationJob(''); startCalibrationPrint('B',job);
          } else endCalibrationJob('A、B 已打印。请各拍一张，按任意顺序选图。');
        }
      }
      sending=!!calJob||status==='printing';
      if (status==='offline' && previous!=='offline' && sheet==='devices') $('deviceHint').textContent='已断开，请重新搜索。';
      if (status==='ready' && previous==='connecting') {
        const backToCal=resumeCal && sheet==='devices';
        if (sheet==='devices') closeSheet();
        if(backToCal) openCal();
        if(!backToCal) toast('已连接 P1，点「一键打印」即可出纸');
      }
      updatePrinter();
    } else if (evt.type==='progress' && sending && !calJob && copies>1) {
      $('print').querySelector('span').textContent=`打印 ${evt.copy} / ${copies}`;
    } else if (evt.type==='result') {
      if(calJob) {
        if(evt.session!==calJob.session||evt.job!==calJob.job) return;
        if(!evt.ok || Date.now()>=calJob.deadline) {
          $('lastJob').open=true;
          endCalibrationJob(evt.ok?'回执超时，请核对出纸。':evt.message,true);
        } else {
          calJob.success=true;
          if(sheet==='calPanel') calMessage(`${calJob.kind} 已收到成功回执，等待设备就绪…`);
        }
        return;
      }
      if(evt.job || (evt.session!==undefined && evt.session!==connection)) return;
      sending=false;
      if (status==='printing') status='ready';
      if (!evt.ok) $('lastJob').open=true;
      if (evt.ok) {
        const stage=document.querySelector('.stage');
        stage.classList.remove('fed'); void stage.offsetWidth; stage.classList.add('fed');
      }
      updatePrinter(); toast(evt.message);
    } else if (evt.type==='error') {
      if(calJob) endCalibrationJob(evt.message,true);
      scanActive=false;
      if (status!=='printing') sending=false;
      if (sheet==='devices') { $('deviceHint').textContent=evt.message; $('printers').textContent=''; }
      else toast(evt.message);
      updatePrinter();
    } else if (evt.type==='notice') toast(evt.message);
  };
  fill(); counts(); changeTab('edit'); post('sync');
  if (native && typeof native.lastTrace==='function') showTrace(native.lastTrace());
  if (initial.cfg && initial.cfg.light===undefined && initial.cfg.density>6) toast('升级已开启轻印模式，旧标签浓度已调至 6 以内');
})();
