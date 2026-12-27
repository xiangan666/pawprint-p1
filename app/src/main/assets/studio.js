(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const all = selector => [...document.querySelectorAll(selector)];
  const native = window.PawAndroid;
  const post = (action, extra={}) => native && native.post(JSON.stringify({action,...extra}));
  const sample = {name:'无线机械键盘',number:'ZC-2026-001',dept:'设计部',owner:'林小满',place:'A 座 302',title:'固定资产',code:''};
  const defaults = {w:48,h:30,template:'cat',light:true,density:6,speed:1,gap100:300,shiftDots:0,contentScale:1,offsetX:0,offsetY:0,templateTitles:{}};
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
  function config(c={}, legacyTitle='固定资产') {
    // v1.0.0 had no light flag and defaulted to maximum density, including on saved labels.
    const light=c.light!==false;
    return {
      w:range(c.w,30,48,48),h:range(c.h,20,60,30),
      template:Object.keys(templates).includes(c.template)?c.template:'cat',
      light,density:Math.min(range(c.density,1,15,6),light?6:15),speed:range(c.speed,1,5,1),
      gap100:range(c.gap100,0,1000,300),shiftDots:range(c.shiftDots,-24,24,0),
      contentScale:range(c.contentScale,65,135,100)/100,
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
  let saved = (Array.isArray(initial.saved)?initial.saved:[]).filter(e=>e && e.label && e.cfg).slice(0,100)
    .map(e=>({label:clean(e.label),cfg:config(e.cfg,e.label.title||sample.title)}));
  function store() {
    try {
      const raw=JSON.stringify({label,cfg,saved});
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
    if (sheet==='devices') { scanActive=false; post('stop'); }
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

  function paint() {
    try { report=window.PawLabel.render($('label'),{...label,title:cfg.templateTitles[cfg.template]||label.title},cfg); }
    catch (_) { report={error:'标签生成失败，请检查输入内容'}; }
    $('paper').classList.toggle('tall',cfg.h>cfg.w*.82);
    const size=`${cfg.w} × ${cfg.h} mm`;
    $('size').querySelector('span').textContent=size;
    $('paperSettings').querySelector('span').textContent=size;
    $('warning').textContent=report.error||report.warning||'';
    $('warning').hidden=!$('warning').textContent;
    $('qrField').hidden=cfg.template==='bar';
    $('barNote').hidden=cfg.template!=='bar';
    if (tab==='styles') thumbnails();
  }
  function fill() {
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
      button.onclick=()=>{ cfg.template=id; label.title=cfg.templateTitles[id]||label.title; $('title').value=label.title; paint(); store(); };
    $('templates').append(button); return button;
  });
  function thumbnails() {
    for (const btn of templateButtons) {
      const template=btn.dataset.template;
      btn.setAttribute('aria-pressed',cfg.template===template);
       window.PawLabel.render(btn.querySelector('canvas'),{...label,title:cfg.templateTitles[template]||label.title},{...cfg,template});
    }
  }
  for (let gap=0;gap<=1000;gap+=50) $('gap100').add(new Option(`${(gap/100).toFixed(2)} mm`,String(gap)));
  function settings() {
    $('light').checked=cfg.light;
    $('density').max=cfg.light?'6':'15';
    for (const k of ['density','speed','shiftDots','gap100']) $(k).value=String(cfg[k]);
    $('contentScale').value=String(Math.round(cfg.contentScale*100));
    $('offsetX').value=String(cfg.offsetX);
    $('offsetY').value=String(cfg.offsetY);
    for (const s of all('.range input')) s.style.setProperty('--pct',`${100*(s.value-s.min)/(s.max-s.min)}%`);
    $('densityValue').textContent=cfg.density+(cfg.density===15?' · 最浓':cfg.density===1?' · 最淡':'');
    $('speedValue').textContent=cfg.speed+(cfg.speed===1?' · 最慢':cfg.speed===5?' · 最快':'');
    $('shiftDotsValue').textContent=cfg.shiftDots?`${cfg.shiftDots>0?'+':''}${cfg.shiftDots/8} mm`:'居中';
  }
  for (const k of ['density','speed','shiftDots','gap100']) {
    $(k).oninput=()=>{ cfg[k]=Number($(k).value); settings(); store(); };
  }
  $('contentScale').onchange=()=>{const value=Number($('contentScale').value);if(!Number.isFinite(value)||value<65||value>135){$('contentScale').value=String(Math.round(cfg.contentScale*100));return toast('整体缩放范围为 65%–135%')}cfg.contentScale=value/100;settings();paint();store()};
  for (const k of ['offsetX','offsetY']) $(k).onchange=()=>{
    const value=Number($(k).value);
    if (!Number.isFinite(value)) {$(k).value=String(cfg[k]);return toast('请输入有效数字')}
    cfg[k]=value;settings();paint();store();
  };
  $('title').oninput=()=>{label.title=$('title').value;cfg.templateTitles[cfg.template]=label.title;paint();store()};
  $('title').onfocus=()=>{$('title').placeholder=`${templates[cfg.template]}标题`};
  $('light').onchange=()=>{
    cfg.light=$('light').checked;
    if (cfg.light) cfg.density=Math.min(6,cfg.density);
    settings(); paint(); store();
  };
  $('resetSettings').onclick=()=>{
    cfg={...defaults,templateTitles:{...cfg.templateTitles}}; settings(); paint(); store(); toast('已还原全部打印参数');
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
    cfg.w=w; cfg.h=h; paint(); store(); closeSheet();
  };
  $('zoom').onclick=$('paper').onclick=()=>{
    $('full').src=$('label').toDataURL();
    $('dimensions').textContent=report.error||`${cfg.w} × ${cfg.h} mm  ·  ${cfg.w*8} × ${cfg.h*8} 点  ·  203 DPI`;
    showSheet('preview','打印预览');
  };
  function output(action) {
    if (report.error) return toast(report.error);
    const url=$('label').toDataURL('image/png');
    if (!native) {
      if (action==='print') return toast('请在爪印工坊 Android 应用内连接 P1');
      const link=make('a',''); link.download=`标签-${label.number}.png`; link.href=url; link.click(); return;
    }
    if (action==='print') { sending=true; updatePrinter(); }
    post(action,{...cfg,copies,number:label.number,png:url.split(',')[1]});
  }
  $('download').onclick=$('export').onclick=()=>output('export');

  function record() {
    if (report.error) return toast(report.error);
    const existing=saved.findIndex(entry=>entry.label.number.trim()===label.number.trim());
    if (existing<0 && saved.length>=100) return toast('标签夹已满，请先删除不需要的标签');
    const save=()=>{
      if (existing>=0) saved.splice(existing,1);
      saved.unshift({label:{...label},cfg:{...cfg}});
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
          label={...item.label}; cfg={...item.cfg}; copies=1; counts(); changeTab('edit'); fill(); window.scrollTo(0,0);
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
    if (evt.type==='logs' && sheet==='logPanel') {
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
      status=evt.status; printerName=evt.name; sending=status==='printing';
      if (status==='offline' && previous!=='offline' && sheet==='devices') $('deviceHint').textContent='已断开，请重新搜索。';
      if (status==='ready' && previous==='connecting') {
        if (sheet==='devices') closeSheet();
        toast('已连接 P1，点「一键打印」即可出纸');
      }
      updatePrinter();
    } else if (evt.type==='progress' && sending && copies>1) {
      $('print').querySelector('span').textContent=`打印 ${evt.copy} / ${copies}`;
    } else if (evt.type==='result') {
      sending=false;
      if (status==='printing') status='ready';
      if (!evt.ok) $('lastJob').open=true;
      if (evt.ok) {
        const stage=document.querySelector('.stage');
        stage.classList.remove('fed'); void stage.offsetWidth; stage.classList.add('fed');
      }
      updatePrinter(); toast(evt.message);
    } else if (evt.type==='error') {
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
