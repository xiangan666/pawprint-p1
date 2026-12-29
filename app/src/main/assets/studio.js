(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const all = selector => [...document.querySelectorAll(selector)];
  const native = window.PawAndroid;
  const cal=window.PawCalibration;
  const D=window.PawDesign,shelf=PawShelf(native);
  const post = (action, extra={}) => native && native.post(JSON.stringify({action,...extra}));
  const {sample,classic:templates}=PawPresets;
  const recommended = {qualityVersion:1,light:false,density:8,speed:1,standardDensity:8,standardSpeed:1,lightDensity:6,lightSpeed:1};
  const defaults = {...recommended,gap100:300,shiftDots:0,contentScale:1,offsetX:0,offsetY:0,alignedWith:''};
  const presets = [[48,30],[40,30],[40,25],[30,20],[48,40],[40,40]];
  const range = (v,min,max,alt) => Number.isInteger(v) && v>=min && v<=max ? v : alt;
  let toastId, tab='print', sheet='', onConfirm, onCancel, focusBefore;
  const opening=$('opening');
  const skipIntro=()=>{opening.hidden=true;};
  opening.onclick=skipIntro;
  opening.onanimationend=e=>{if(e.target===opening) skipIntro();};
  setTimeout(skipIntro,2600);
  let status='offline', printerName='', copies=1, sending=false, scanActive=false, report={};
  let epoch=0,retry=0,battery=-1,reading=false,dpi=0,width=0;
  let scanGeneration=0,scanFloor=1,candidateList=[],candidateTime=0;

  function toast(message) {
    clearTimeout(toastId);
    $('toast').textContent=message;
    $('toast').hidden=false;
    toastId=setTimeout(()=>{$('toast').hidden=true;},message.length>18?4400:2400);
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
  function config(c={},legacy) {
    const w=range(c.w,30,48,48),h=range(c.h,20,60,30);
    const classic=Object.keys(templates).includes(c.template)?c.template:'cat';
    const title=c.templateTitles?.[c.template]??legacy?.title??sample.title;
    const data={...legacy,title};
    let design=D.restore(c.design,data);
    if(!design&&legacy) {
      design=D.fromStock(classic,w,h,data);
      // Keep previously non-printed information as hidden, editable layers.
      const retain=(prefix,value)=>{
        if(value&&!design.items.some(e=>e.value===value))
          design.items.push(D.element(design,'text',{value,prefix,hidden:true}));
      };
      if(classic==='bar') retain('二维码：',legacy.code);
      for(const [key,name] of Object.entries(templates)) if(key!==classic) retain(name+'：',c.templateTitles?.[key]);
    }
    return {
      w,h,template:'custom',design:design?D.resize(design,w,h):D.blank(w,h),
      designId:String(c.designId||'').slice(0,48),recordId:String(c.recordId||'').slice(0,48),loose:!!legacy||!!c.loose,
      ...quality(c),
      gap100:range(c.gap100,0,1000,300),shiftDots:range(c.shiftDots,-24,24,0),
      contentScale:Number.isFinite(c.contentScale) && c.contentScale>=.65 && c.contentScale<=1.35 ? c.contentScale : range(c.contentScale,65,135,100)/100,
      alignedWith:typeof c.alignedWith==='string'?c.alignedWith:'',
      offsetX:Number.isFinite(Number(c.offsetX))?Number(c.offsetX):0,
      offsetY:Number.isFinite(Number(c.offsetY))?Number(c.offsetY):0
    };
  }
  const initial=shelf.read(),migrated=initial.shelf===1;
  if(initial.readFailed) $('storeWarning').textContent='标签库读取失败，已暂停写入以保护旧数据。可先导出当前画布。';
  let designs=migrated?initial.designs:[],autoUpdates=initial.autoUpdates!==false;
  const seen=new Set();
  if(!migrated&&Array.isArray(initial.designs)) for(const entry of initial.designs) {
    if(typeof entry?.id!=='string'||!entry.id||seen.has(entry.id)) continue;
    const design=entry.pages?null:D.restore(entry.design,{...initial.label,title:entry.title??initial.label?.title});
    if(!entry.pages&&!design) continue;
    seen.add(entry.id);
    designs.push({id:entry.id,name:String(entry.name||'未命名').slice(0,30),...(entry.pages?{pages:entry.pages}:{design})});
  }
  let cfg=config(initial.cfg||{},initial.label);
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
  let saved=migrated?initial.saved:(Array.isArray(initial.saved)?initial.saved:[]).filter(e=>e?.cfg&&(e.label||e.cfg.design))
    .map((e,i)=>({id:e.id||'saved'+i,name:String(e.name||e.label?.name||e.label?.number||'旧版标签').slice(0,30),
      cfg:{...config(e.cfg,e.label),designId:'',recordId:'',loose:false}}));
  function store(transaction=false,data=boards.settingsState()) {
    try {
      ({designs,saved}=shelf.save({...data,saved,profiles,designs,autoUpdates}));
      boards.accept(data);$('storeWarning').hidden=true;
      return true;
    } catch (error) {
      if(!transaction) $('storeWarning').hidden=false;
      toast(error instanceof RangeError||error.name==='QuotaExceededError'?'本机写入失败，请检查剩余存储空间':'本机保存失败，请先导出模板');
      return false;
    }
  }
  function changed(design) {
    cfg={...cfg,design,loose:true};
    boards.touch();
  }
  document.addEventListener('focusin',e=>document.body.classList.toggle('typing',e.target.matches('textarea,input:not([type=checkbox],[type=range])')));
  document.addEventListener('focusout',()=>document.body.classList.remove('typing'));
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
    if(sheet==='aiPanel'&&id!==sheet) ai.leave();
    if (sheet==='updatePanel' && id!==sheet) leaveUpdate();
    if (sheet==='gapPanel' && id!=='gapPanel') gapPanel.clear();
    if (sheet==='calPanel' && id!=='calPanel') leaveCalibration();
    if (!sheet) {
      focusBefore=document.activeElement;
      if (focusBefore) focusBefore.blur();
    }
    sheet=id;
    $('backdrop').classList.toggle('chatting',id==='aiPanel');
    $('sheetTitle').textContent=title;
    all('.sheetBody').forEach(el=>el.hidden=el.id!==id);
    $('backdrop').hidden=false;
    document.body.classList.add('modal');
    document.querySelector('.sheet').scrollTop=0;
    $('close').focus({preventScroll:true});
  }
  function closeSheet() {
    if(sheet==='aiPanel') ai.leave();
    if (sheet==='updatePanel') leaveUpdate();
    const cancel=sheet==='confirm'?onCancel:null;
    if(sheet==='batchForm') exchange.clearReview();
    if(sheet==='designForm') {
      $('designOther').onclick=$('designSubmit').onclick=null;
      $('importPreview').width=1;
    }
    if (sheet==='devices') { scanActive=false; resumeCal=false; post('stop'); }
    if (sheet==='gapPanel') gapPanel.clear();
    if (sheet==='calPanel') leaveCalibration();
    sheet=''; onCancel=onConfirm=null; $('backdrop').hidden=true;
    $('backdrop').classList.remove('chatting');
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
    if(!opening.hidden) {skipIntro();return true;}
    if(sheet==='aiPanel'&&ai.back()) return true;
    if (sheet) { closeSheet(); return true; }
    if(tab==='edit'&&designer.back()) return true;
    if(tab!=='print') {changeTab('print');return true;}
    if(boards.pending()) {
      confirmAction('有未保存的画布','放弃本次编辑并恢复上次保存的版本？','放弃修改',()=>{boards.discard();paint();},()=>changeTab('edit'));
      return true;
    }
    return false;
  };
  document.addEventListener('keydown',e=>{ if (e.key==='Escape') window.pawBack(); });

  function draw(view,c,raw=document.createElement('canvas'),p=profile()) {
    const result=window.PawLabel.render(raw,{},{...c,calibration:p});
    if(p) cal.preview(raw,view,p);
    else {
      view.width=raw.width; view.height=raw.height;
      view.getContext('2d').drawImage(raw,0,0);
    }
    return result;
  }
  function printConfig(c=boards.printed().cfg) {
    const p=profiles[stock(c)],key=p?[stock(c),p.x,p.y,p.pw,p.ph].join(':'):'';
    return c.alignedWith===key?c:{...c,shiftDots:0,offsetX:0,offsetY:0,alignedWith:key};
  }
  function paint() {
    const c=printConfig();
    try { report=draw($('label'),c,rawPage,profiles[stock(c)]||null); }
    catch (_) { report={error:'标签生成失败，请检查输入内容'}; }
    $('paper').classList.toggle('tall',$('label').height>$('label').width*.82);
    const size=`${cfg.w} × ${cfg.h} mm`;
    $('size').querySelector('span').textContent=size;
    $('paperSettings').querySelector('span').textContent=size;
    $('printStock').textContent=`${c.w} × ${c.h} mm`;
    $('printQuality').textContent=`${c.light?'轻印':'标准'} · 浓度 ${c.density} / 速度 ${c.speed}`;
    $('calSummary').textContent=profile()?`已校准 · ${summary(profile())}`:'双张精校 · 自动识别 A / B';
    $('warning').textContent=report.error||report.warning||'';
    $('warning').hidden=!$('warning').textContent;
    queue.refresh();
  }
  const designer=PawDesigner({toast,confirmAction,post,changed,openParts:()=>gallery.openParts()});
  const renderBoard=(canvas,c)=>PawLabel.render(canvas,{},{template:'custom',design:c.design,w:c.w,h:c.h,light:c.light});
  const boards=PawBoards({initial,config,get:()=>cfg,save:data=>store(true,data),make,toast,showSheet,closeSheet,confirmAction,
    archive:saveCanvas,render:renderBoard,activate:next=>{
      cfg=next;alignStock();designer.open(cfg);copies=1;counts();settings();paint();
    }});
  const ai=PawAiPanel({boards,make,icon,render:renderBoard,showSheet,closeSheet,post,toast,native,designer,changeTab,confirmAction,
    gallery:()=>gallery,candidates,connect:connectCandidate,print:()=>queue.check(true),
    range:()=>queue.range(),setRange:value=>queue.setRange(value),batchExport:aiBatchExport,
    get:()=>({cfg,designs,saved,tab,status,copies,autoUpdates,sending,
      battery:(status==='ready'||status==='printing')&&!reading&&battery>=0?battery:null}),
    update:(next,n)=>{
      if(!commitState(next)) return false;
      if(n!==undefined) copies=n;counts();settings();paint();return true;
    },
    archive:(template,name)=>{
      if((template?designs:saved).some(item=>item.name===name)) throw Error('已有同名作品，请换一个名称');
      saveCanvas(template);if(sheet!=='designForm') throw Error('请先在画布添加元素');
      $('designName').value=name;($('designOther').hidden?$('designSubmit'):$('designOther')).click();
      if(sheet==='designForm') throw Error('未保存，请检查名称和存储空间');
    },library:aiLibrary});
  function aiLibrary(op,value,name) {
    const template=op.toLowerCase().includes('template'),list=template?designs:saved;
    const matches=list.filter(t=>t.name===value);
    if(matches.length!==1) throw Error(matches.length?'名称重复，请在库中选择':'没有找到该作品');
    const ref=matches[0];
    if(op.startsWith('rename')||op.startsWith('delete')) {
      const remove=op.startsWith('delete');
      if(!remove&&list.some(p=>p.name===name)) throw Error('名称重复');
      const nextList=remove?list.filter(t=>t!==ref):list.map(t=>t===ref?{...shelf.load(t),id:t.id,name}:t);
      const key=template?'designId':'recordId',next=remove&&cfg[key]===ref.id?{...cfg,[key]:'',loose:true}:cfg;
      if(!commitState(next,template?nextList:designs,template?saved:nextList)) throw Error('本机写入失败');
      if(tab==='styles') thumbnails();if(tab==='shelf') listRecords();return remove?'已删除作品':'已重命名';
    }
    if(!template) {
      const record=shelf.load(ref).cfg;closeSheet();switchLayout(()=>openDraft({...record,design:D.copy(record.design),recordId:ref.id}));
      return '已请求打开标签';
    }
    const item=shelf.load(ref);closeSheet();
    if(op==='exportTemplate') {changeTab('styles');exchange.single(item);return '已请求导出模板';}
    applyTemplate(item);return sheet==='confirm'?'等待确认替换编辑稿':'已调用模板';
  }
  $('printBoard').addEventListener('change',paint);
  $('printEdit').onclick=()=>{if(!boards.select(boards.printed().id)) return toast('这张画布待删除，可在管理画布中放弃修改');changeTab('edit');};
  $('draftNotice').onclick=()=>changeTab('edit');
  function changeTab(next) {
    if(sheet==='gapPanel' && next!==tab) closeSheet();
    if(next!=='edit'&&tab==='edit') designer.pause();
    if(tab==='styles'&&next!==tab) exchange.leave();
    tab=next;
    $('editActions').hidden=tab!=='edit';
    all('[data-page]').forEach(el=>el.hidden=el.dataset.page!==tab);
    all('[data-tab]').forEach(btn=>{
      if(btn.dataset.tab===tab) btn.setAttribute('aria-current','page');else btn.removeAttribute('aria-current');
    });
    if(tab==='edit') {designer.resume(cfg);boards.refresh();}
    if(tab==='styles') thumbnails();
    if(tab==='print') paint();
    if(tab==='shelf') listRecords();
    if(tab==='settings') { settings();paint(); }
  }
  all('[data-tab]').forEach(btn=>{btn.onclick=()=>{if(tab!==btn.dataset.tab) changeTab(btn.dataset.tab);};});
  $('printOptions').onclick=()=>changeTab('settings');
  $('settingsPreview').onclick=()=>changeTab('print');
  // Never discard the current document when switching or managing the library fails.
  function commitState(next,list=designs,records=saved) {
    const previous=[cfg,designs,saved];
    cfg=next; designs=list; saved=records;
    if(store(true)) return true;
    [cfg,designs,saved]=previous;
    return false;
  }
  function switchLayout(next) {
    if(!boards.dirty()) return next();
    confirmAction('替换画布草稿','替换当前画布未保存的修改？其他画布不变。','替换',next);
  }
  function openDraft(next) {
    cfg=next;alignStock();boards.touch();
    if(sheet) closeSheet();
    copies=1;counts();designer.open(cfg);changeTab('edit');settings();paint();
    return true;
  }
  function applyDesign(design,designId='') {
    switchLayout(()=>{
      const adapted=stock(design)!==stock();
      if(openDraft({...cfg,design:D.resize(design,cfg.w,cfg.h),designId,recordId:'',loose:adapted})&&adapted)
        toast(`已适配 ${cfg.w} × ${cfg.h} mm，原模板尺寸不变`);
    });
  }
  function applyTemplate(ref) {
    let item;
    try {item=shelf.load(ref);} catch (_) {return toast('模板读取失败，画布已保留');}
    if(!item.pages) return applyDesign(item.design,item.id);
    const version=boards.version(),count=item.pages.length;
    function apply() {
      if(!boards.applyTemplate(item,version)) return toast('画布已变化或模板无效，请重新套用');
      if(sheet) closeSheet();
      changeTab('edit');toast(`已套用 ${count} 张画布，保存后才更新打印页`);
    }
    if(!boards.pending()) return apply();
    confirmAction('替换全部画布草稿',`用「${item.name}」的 ${count} 张画布替换整个编辑区？所有未保存的修改将丢失。已保存的打印页不变。`,'替换全部',apply);
  }
  $('blankCanvas').onclick=()=>applyDesign(D.blank(cfg.w,cfg.h));
  const gallery=PawGallery({make,icon,draw,showSheet,applyDesign,getCfg:()=>cfg,
    insert:items=>{
      if(!designer.insertParts(items)) return;
      closeSheet();changeTab('edit');
      toast(items.length===1?'已加入画布':`已加入 ${items.length} 个元素，可在属性中拆分`);
    }});
  let personal=false;
  function thumbnails() {
    $('builtinLibrary').hidden=personal;$('personalLibrary').hidden=!personal;
    $('discover').setAttribute('aria-pressed',!personal);$('myDesigns').setAttribute('aria-pressed',personal);
    if(personal) renderDesigns();else gallery.render();
  }
  $('discover').onclick=()=>{personal=false;thumbnails();};
  $('myDesigns').onclick=()=>{personal=true;thumbnails();};
  function unique(base,list=designs) {
    return PawExchange.names(list)(base);
  }
  function promptDesign({name,heading,help,submit,other=false,accept,draft=false,template=true,preview=false}) {
    $('saveModes').hidden=$('exportDraft').hidden=!draft;
    $('importPreview').hidden=!preview;
    $('saveTemplate').setAttribute('aria-pressed',template);$('saveRecord').setAttribute('aria-pressed',!template);
    $('nameLabel').textContent=template?'模板名称':'作品名称';
    $('designName').value=name; $('designSubmit').textContent=submit; $('designHelp').textContent=help;
    $('designOther').hidden=!other;
    function done(copy) {
      let chosen=$('designName').value.trim();
      if(!chosen) return toast('请填写名称');
      if(copy&&chosen===name) chosen=unique(PawExchange.clip(chosen,27)+' 副本',template?designs:saved);
      accept(chosen,copy);
    }
    $('designOther').onclick=()=>done(true); $('designSubmit').onclick=()=>done(false);
    showSheet('designForm',heading);
  }
  let sequence=Date.now();
  const usedIds=new Set([...designs,...saved].map(item=>item.id));
  function newId() {
    let id;
    do {id='d'+(sequence++).toString(36);} while(usedIds.has(id));
    usedIds.add(id);
    return id;
  }
  function entry(name,template,old) {
    if(designs.some(t=>t.name===name&&t!==old)) {toast('已有同名模板，请换一个名称');return;}
    const data=template.pages?{pages:PawPortable.snapshot(template.pages)}:{design:D.copy(template.design)};
    if(data.pages&&!PawPortable.validPages(data.pages)) {toast('请检查画布名称、元素和打印参数');return;}
    return {id:old?.id||newId(),name,...data};
  }
  const caption=d=>d.items.find(e=>e.kind==='text'&&!e.hidden&&e.value.trim())?.value.trim().split('\n')[0].slice(0,30)||'我的标签';
  function saveCanvas(template) {
    const {design}=cfg,pages=boards.list();
    if(template?!pages.some(p=>p.cfg.design.items.length):!design.items.length) return toast('请先在画布上添加元素');
    const source=template?designs.find(d=>d.id===cfg.designId):saved.find(d=>d.id===cfg.recordId);
    const noun=template?'模板':'标签';
    promptDesign({name:source?.name||unique(template?'我的模板':caption(design),template?designs:saved),
      heading:'保存画布',draft:true,template,submit:(source?'更新原':'保存')+noun,other:!!source,
      help:template?`按页序保存全部 ${pages.length} 张画布，含名称、尺寸、打印参数和可编辑图层。套用时替换整个编辑区，打印页不变。`:
        `${design.w} × ${design.h} mm · ${design.items.length} 个元素。仅保存当前标签和打印参数，不会修改模板。`,
      accept:(name,copy)=>{
        const old=copy?null:source;
        let ok;
        if(template) {
          const item=entry(name,{pages:boards.list()},old); if(!item) return;
          ok=commitState({...cfg,designId:item.id,recordId:'',loose:false},[item,...designs.filter(d=>d!==old)]);
          if(ok) for(const p of boards.list()) p.cfg.designId=item.id;
        } else {
          const id=old?.id||newId();
          const item={id,name,cfg:{...cfg,design:D.copy(design),designId:'',recordId:'',loose:false}};
          ok=commitState({...cfg,recordId:id,designId:'',loose:false},designs,[item,...saved.filter(d=>d!==old)]);
        }
        if(ok) {
          closeSheet();
          if(template) resetDesignList();
          else {recordPage=0;$('query').value='';if(tab==='shelf') listRecords();}
          toast(template?'已存入我的模板':'已保存到我的标签夹');
        }
      }});
  }
  $('saveRecord').onclick=$('recordSave').onclick=()=>saveCanvas(false);
  $('designSave').onclick=$('saveTemplate').onclick=()=>saveCanvas(true);
  const exchange=PawExchange.exchange({native,post,toast,make,showSheet,confirmAction,promptDesign,
    ready:()=>tab==='styles'&&!sheet,library:()=>designs,load:shelf.load,
    commit:items=>{
      const incoming=items.map(({name,design,pages})=>({id:newId(),name,...(pages?{pages}:{design})}));
      if(commitState(cfg,[...incoming,...designs])) {
        closeSheet();resetDesignList();toast(`已导入 ${items.length} 个模板，点击卡片即可编辑`);
      }
    }});
  $('exportDraft').onclick=()=>{
    const name=$('designName').value.trim();
    if(!name) return toast('请填写模板名称');
    const pages=PawPortable.snapshot(boards.list());
    closeSheet();exchange.single({name,pages});
  };
  let templatePage=0,recordPage=0,batch=false;
  const selected=new Set();
  const filtered=(list,id)=>{
    const query=$(id).value.trim().toLowerCase();return query?list.filter(ref=>shelf.matches(ref,query)):list;
  };
  function topOf(id) {document.querySelector('#'+id+' .panel-body').scrollTop=0;}
  function resetDesignList() {
    personal=true;templatePage=0;$('templateSearch').value='';batch=false;selected.clear();
    if(tab==='styles') thumbnails();topOf('styles');
  }
  $('batchMode').onclick=()=>{batch=!batch;selected.clear();renderDesigns();};
  $('templateSearch').oninput=()=>{templatePage=0;renderDesigns();};
  $('batchExport').onclick=()=>{if(selected.size) exchange.batch(designs.filter(item=>selected.has(item.id)));};
  function aiBatchExport() {
    if(!designs.length) throw Error('请先保存或导入模板');
    closeSheet();personal=true;batch=true;changeTab('styles');
    const items=designs.filter(item=>selected.has(item.id));
    if(!items.length) {toast('请选择要导出的模板');return '已打开多选，请选择模板后导出';}
    exchange.batch(items);
    if(sheet!=='confirm') throw Error('请先结束上一次文件操作');
    return `待确认导出 ${items.length} 份模板`;
  }
  function renderDesigns() {
    const list=$('designList');list.replaceChildren();$('designCount').textContent=`${designs.length} 份 · 仅本机`;
    $('batchMode').hidden=$('templateSearch').hidden=!designs.length;
    if(!designs.length) {batch=false;$('templateSearch').value='';}
    $('batchMode').textContent=batch?'结束多选':'批量导出';
    $('batchTools').hidden=!batch;
    const matches=filtered(designs,'templateSearch');
    const checked=()=>matches.every(item=>selected.has(item.id));
    function tally() {
      $('batchStatus').textContent=`已选 ${selected.size} 份`;
      $('selectAll').textContent=(matches.length&&checked()?'全不选':'全选')+(matches===designs?'':'匹配项');
      $('selectAll').disabled=!matches.length;$('batchExport').disabled=!selected.size;
    }
    $('selectAll').onclick=()=>{
      const clear=checked();for(const item of matches) if(clear) selected.delete(item.id);else selected.add(item.id);
      renderDesigns();
    };
    if(batch) tally();
    if(!matches.length) list.append(make('p','empty',designs.length?'没有匹配的模板':'选择「存为模板」保存全部画布，或导入 .paw.json 文件。'));
    const rows=PawExchange.pager('templatePages',matches,templatePage,i=>{templatePage=i;renderDesigns();topOf('styles');});
    for(const item of rows) {
      const card=make('div','design-card'),pick=make('button','design-pick'),thumb=make('canvas',''),caption=make('span','');
      const active=cfg.designId===item.id&&!cfg.loose;
      function mark(active) {card.classList.toggle('chosen',active);pick.setAttribute('aria-pressed',active);}
      mark(batch?selected.has(item.id):active);
      let template,design,result;
      try {
        template=shelf.load(item);
        const cover=PawPortable.cover(template);design=cover.design;
        result=template.pages?renderBoard(thumb,cover):draw(thumb,{...cfg,design:D.resize(design,cfg.w,cfg.h)});
      } catch (_) {pick.disabled=true;thumb.hidden=true;}
      const dimensions=!result?'读取失败':template.pages?`${template.pages.length} 张画布 · 含打印参数`:`${design.w} × ${design.h} mm`;
      const hint=!result||batch?'':result.error?' · 待检查':!template.pages&&stock(design)!==stock()?' · 适配纸张':active?' · 使用中':' · 点击套用';
      caption.append(make('b','',item.name),make('small','',dimensions+hint));
      pick.append(thumb,caption,icon(batch||active?'tick':'next'));
      if(batch) {
        card.classList.add('checkable');
        pick.onclick=()=>{
          if(selected.has(item.id)) selected.delete(item.id);else selected.add(item.id);
          mark(selected.has(item.id));tally();
        };
        card.append(pick);list.append(card);continue;
      }
      pick.onclick=()=>applyTemplate(template);
      const line=make('div','design-line');
      function action(k,text,fn) {const b=make('button','',text);b.dataset.library=k;b.disabled=!result&&k!=='remove';b.onclick=fn;line.append(b);}
      action('edit','编辑',pick.onclick);
      function manage(copy) {
        promptDesign({name:copy?unique(PawExchange.clip(item.name,27)+' 副本'):item.name,heading:copy?'复制模板':'重命名模板',
          submit:copy?'创建副本':'保存名称',help:`原模板「${item.name}」 · ${dimensions}，标签内容不变。`,
          accept:name=>{
            const t=entry(name,template,copy?null:item);if(!t) return;
            const updated=copy?[t,...designs]:designs.map(d=>d===item?t:d);
            if(commitState(cfg,updated)) {closeSheet();if(copy) resetDesignList();else renderDesigns();toast(copy?'已复制模板':'已重命名');}
          }});
      }
      action('rename','重命名',()=>manage(false));action('copy','复制',()=>manage(true));
      action('export','导出',()=>exchange.single(template));
      action('remove','删除',()=>confirmAction('删除模板',`删除「${item.name}」？当前草稿和标签夹中的副本会保留。`,'删除',()=>{
        const next=cfg.designId===item.id?{...cfg,designId:'',loose:true}:cfg;
        if(commitState(next,designs.filter(t=>t!==item))) {renderDesigns();toast('已删除模板');}
      }));
      card.append(pick,line);list.append(card);
    }
  }

  const gapPanel=PawGapPanel({native,post,showSheet,closeSheet,toast,
    active:()=>sheet==='gapPanel',
    context:()=>JSON.stringify([stock(),connection,status,printerName,cfg.gap100]),
    current:()=>cfg.gap100,
    commit:gap100=>commitState({...cfg,gap100})});
  function settings() {
    $('light').checked=cfg.light;
    $('qualitySummary').textContent=`${cfg.light?'轻印':'标准'} · 浓度 ${cfg.density} / 速度 ${cfg.speed}`;
    $('density').max=cfg.light?'6':'15';
    for (const k of ['density','speed']) $(k).value=String(cfg[k]);
    gapPanel.refresh();
    $('contentScale').value=String(Number((cfg.contentScale*100).toFixed(3)));
    $('offsetX').value=String(cfg.offsetX);
    $('offsetY').value=String(cfg.offsetY);
    for (const s of all('.range input')) s.style.setProperty('--pct',`${100*(s.value-s.min)/(s.max-s.min)}%`);
    $('densityValue').textContent=cfg.density+(cfg.density===15?' · 最浓':cfg.density===1?' · 最淡':'');
    $('speedValue').textContent=cfg.speed+(cfg.speed===1?' · 最慢':cfg.speed===5?' · 最快':'');
    $('legacyShift').hidden=!cfg.shiftDots;
    $('shiftDotsValue').textContent=`旧版硬件偏移 ${mm(cfg.shiftDots)}`;
  }
  for (const k of ['density','speed']) {
    $(k).oninput=()=>{
      cfg[k]=Number($(k).value);
      cfg[(cfg.light?'light':'standard')+(k==='density'?'Density':'Speed')]=cfg[k];
      settings(); store();
    };
  }
  $('contentScale').onchange=()=>{const value=Number($('contentScale').value);if(!Number.isFinite(value)||value<65||value>135){$('contentScale').value=String(Math.round(cfg.contentScale*100));return toast('整体缩放范围为 65%–135%')}cfg.contentScale=value/100;settings();paint();store()};
  for (const k of ['offsetX','offsetY']) $(k).onchange=()=>{
    const value=Number($(k).value);
    if (!Number.isFinite(value)) {$(k).value=String(cfg[k]);return toast('请输入有效数字')}
    cfg[k]=value;settings();paint();store();
  };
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
  $('resetSettings').onclick=()=>confirmAction('还原打印参数','还原浓度、速度、缩放和间隙，并清除所有纸型校准。当前画布及尺寸不变。','还原',()=>{
    const old={...profiles};
    for(const key of Object.keys(profiles)) delete profiles[key];
    if(!commitState({...cfg,...defaults})) {Object.assign(profiles,old);return;}
    lastCalibration=null;copies=1;counts();settings();paint();toast('已还原打印参数和纸型校准');
  });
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
    if(document.hidden) {clearCandidates();if(calJob) calJob.stopped=true;}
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
    $('calDescription').textContent=dual?'A、B 各 1 张 · 不印画布内容':'仅识别旧版居中样张';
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
    confirmAction('轻量试印 1 张',`仅印小字「P1」，${cfg.w} × ${cfg.h} mm，浓度 4、速度 1，不印画布内容。若曾突然关机，先确认微打能正常打印；再关机请停止使用。`,'试印 1 张',()=>{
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
    if(w===cfg.w&&h===cfg.h) return closeSheet();
    cfg={...cfg,w,h,design:D.resize(cfg.design,w,h),loose:cfg.loose||!!cfg.design.items.length};
    alignStock();boards.touch();
    designer.open(cfg);settings();paint();closeSheet();changeTab('edit');toast('已适配新尺寸，保存后用于打印');
  };
  $('designPreview').onclick=$('zoom').onclick=$('paper').onclick=()=>{
    const draft=tab==='edit'&&boards.pending(),c=draft?cfg:printConfig(),canvas=document.createElement('canvas');
    const p=profiles[stock(c)]||null,result=draw(canvas,c,undefined,p);
    $('full').src=canvas.toDataURL();$('download').hidden=draft;
    $('dimensions').textContent=result.error||`${p?`预计纸面 ${canvas.width} × ${canvas.height} 点 · 导出与打印含补偿的原图 `:''}${c.w} × ${c.h} mm  ·  ${c.w*8} × ${c.h*8} 点  ·  203 DPI`;
    showSheet('preview',draft?'编辑稿预览 · 未保存':'打印预览');
  };
  function payloadFor(c,canvas,copies) {
    const p=profiles[stock(c)];
    const {w,h,light,gap100,speed,density,contentScale,offsetX,offsetY}=c;
    const png=canvas.toDataURL('image/png').split(',')[1];
    if(!png||png.length>1099000||canvas.width!==w*8||canvas.height!==h*8) throw Error('点阵尺寸错误');
    return {w,h,light,gap100,speed,density,contentScale,offsetX,offsetY,copies,shiftDots:p?0:c.shiftDots,
      corrected:!!p,calX:p?.x,calY:p?.y,png};
  }
  function prepare(saved,copies) {
    const c=printConfig(saved),canvas=document.createElement('canvas');
    const report=PawLabel.render(canvas,{},{...c,calibration:profiles[stock(c)]||null});
    const payload=payloadFor(c,canvas,copies);
    canvas.width=canvas.height=1;
    return {payload,report};
  }
  function exportCurrent() {
    paint();const c=printConfig();
    if (report.error) return toast(report.error);
    const filename=saved.find(s=>s.id===c.recordId)?.name||designs.find(s=>s.id===c.designId)?.name||boards.printed().name;
    if (!native) {
      const link=make('a',''); link.download=`标签-${filename}.png`; link.href=rawPage.toDataURL('image/png'); link.click(); return;
    }
    try {post('export',{...payloadFor(c,rawPage,copies),filename});}
    catch (_) {toast('标签图片生成失败，请检查画布');}
  }
  $('download').onclick=$('export').onclick=exportCurrent;

  function listRecords() {
    $('recordCount').textContent=`${saved.length} 份`;
    const records=$('records');records.replaceChildren();
    const rows=PawExchange.pager('recordPages',filtered(saved,'query'),recordPage,i=>{recordPage=i;listRecords();topOf('shelf');});
    for(const item of rows) {
      const {name}=item,c=item.cfg||item;
      const row=make('div','record'),load=make('button','load'),remove=make('button','remove');
      load.append(make('strong','',name),make('small','',`${c.w} × ${c.h} mm · ${item.count??c.design.items.length} 个元素`));
      load.onclick=()=>confirmAction('打开已存标签',`使用「${name}」的内容、尺寸和打印设置替换当前草稿？`,'打开',()=>{
        try {
          const stored=shelf.load(item).cfg;
          openDraft({...stored,design:D.copy(stored.design),recordId:item.id});
        } catch (_) {toast('无法读取这个标签，草稿已保留');}
      });
      remove.setAttribute('aria-label','删除 '+name);remove.append(icon('trash'));
      remove.onclick=()=>confirmAction('删除标签',`从本机删除「${name}」？此操作无法撤销。`,'删除',()=>{
        const next=cfg.recordId===item.id?{...cfg,recordId:'',loose:true}:cfg;
        if(commitState(next,designs,saved.filter(s=>s!==item))) listRecords();
      });
      row.append(load,remove); records.append(row);
    }
    if(!rows.length) records.append(make('p','empty',saved.length?'没有匹配的标签':'标签夹还是空的。编辑后点画布顶部的「保存」。'));
  }
  $('query').oninput=()=>{recordPage=0;listRecords();};

  function counts() {
    $('count').textContent=`${copies} 张`;
    $('less').disabled=copies<=1 || sending;
    $('more').disabled=copies>=20 || sending;
    queue.refresh();
  }
  $('less').onclick=()=>{ copies=Math.max(1,copies-1); counts(); };
  $('more').onclick=()=>{ copies=Math.min(20,copies+1); counts(); };
  function batteryValue(value) {
    return Number.isInteger(value)&&value>=0&&value<=100?value:-1;
  }
  function updatePrinter() {
    const online=status==='ready'||status==='printing';
    $('gapOpen').disabled=sending||status==='connecting';
    gapPanel.checkContext();
    $('device').classList.toggle('connected',online);
    $('device').querySelector('span').textContent=online?'已连接':retry?'重连中':status==='connecting'?'连接中':'连接 P1';
    $('batteryRow').hidden=!online;
    $('batteryNote').hidden=!online||reading||battery>=0;
    $('batteryLevel').textContent=reading?'读取中…':battery>=0?`${battery}%`:online?'未获取':'未连接';
    $('batteryLevel').classList.toggle('problem',battery>=0&&battery<=15);
    $('batteryRefresh').disabled=reading||sending||!native||!online;
    $('printBoard').disabled=sending;
    $('print').disabled=sending||status==='connecting';
    $('probe').disabled=sending||status==='connecting';
    $('calPrint').disabled=sending||status==='connecting'||!native;
    $('calPrint').textContent=calJob?`等待 ${calJob.kind} 回执…`:online?'打印 A、B 两张样张':'先连接 P1';
    $('calDual').disabled=$('calSingle').disabled=sending;
    $('calChoose').disabled=$('calOpen').disabled=sending;
    $('calClear').disabled=$('calUndo').disabled=sending;
    $('clearLogs').disabled=sending||!native;
    $('print').querySelector('span').textContent=sending?'打印中…':'确认打印';
    counts();
    if (sheet!=='devices') return;
    $('phoneSettings').hidden=online||!native;
    $('scan').disabled=!!sending||!native;
    $('scan').textContent=online?'断开连接':retry?'停止重连':status==='connecting'?'取消连接':scanActive?'停止搜索':'重新搜索';
    if (online||status==='connecting') {
      $('printers').textContent='';
      $('deviceHint').textContent=`${printerName} · ${online?'已连接':retry?`正在重连 ${retry}/3，不会自动重印`:'连接中…'}`;
    }
  }
  $('batteryRefresh').onclick=()=>{if(!$('batteryRefresh').disabled) post('battery');};
  // Keep only the ordinal mapping displayed to the user, never names or addresses.
  // Closing the sheet stops discovery but leaves this one short-lived snapshot usable.
  function clearCandidates() {candidateList=[];candidateTime=0;}
  function candidates() {
    const age=Date.now()-candidateTime;
    if(status!=='offline'||document.hidden||age<0||age>=60000) clearCandidates();
    return candidateList;
  }
  function connectCandidate(snapshot,number) {
    if(snapshot!==candidates()||!snapshot[number-1]||snapshot[number-1].search!==scanGeneration||sending)
      throw Error('设备列表已更新或过期，请重新搜索 P1');
    const {id,search}=snapshot[number-1];
    clearCandidates();scanActive=false;post('connect',{id,search});
  }
  function scan() {
    clearCandidates();scanFloor=scanGeneration+1;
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
  function feed() {
    const stage=document.querySelector('.stage');
    stage.classList.remove('fed');void stage.offsetWidth;stage.classList.add('fed');
  }
  const queue=PawQueue({boards,prepare,confirmAction,deviceSheet,toast,post,feed,
    context:()=>({session:connection,epoch,status,copies,sending,dpi,width}),
    busy:value=>{sending=value||!!calJob||status==='printing';updatePrinter();}});
  $('print').onclick=()=>queue.check();
  let updateBusy=false,updateTask=Date.now(),release=null,transfer=0,updatePhase='';
  $('autoUpdates').checked=autoUpdates;
  $('autoUpdates').onchange=()=>{
    const old=autoUpdates;autoUpdates=$('autoUpdates').checked;
    if(!store(true)) {autoUpdates=old;$('autoUpdates').checked=old;}
  };
  function checkUpdates() {
    if(!native) return toast('请在 Android 版中检查更新');
    if(updateBusy||transfer) return;
    release=null; $('newVersion').hidden=true;
    updateBusy=$('checkUpdates').disabled=true;
    $('updateStatus').textContent='正在检查 GitHub 正式版…';
    post('checkUpdates',{request:++updateTask});
  }
  function updateReply(evt) {
    if(!updateBusy||evt.request!==updateTask) return;
    updateBusy=$('checkUpdates').disabled=false;
    if(evt.current) $('version').textContent='v'+evt.current;
    $('updateStatus').textContent=evt.message;
    if(evt.error||!evt.newer) return;
    release=evt;
    $('newVersion').hidden=false;
    $('viewUpdate').textContent=`发现新版本 ${evt.tag} · 查看详情  ›`;
    // Don't replace another sheet, steal focus from a field, or interrupt a print.
    if(!sheet&&!sending&&!document.hidden&&!document.body.classList.contains('typing')) showUpdate();
  }
  function showUpdate() {
    if(!release||sheet) return;
    const {current,tag,name,body,publishedAt,size,available}=release;
    $('releaseVersion').textContent=`v${current} → ${tag}`;
    const date=new Date(publishedAt);
    const published=publishedAt&&Number.isFinite(date.getTime())?date.toLocaleDateString('zh-CN'):'发布日期未知';
    $('releaseMeta').textContent=`${published} · ${size>0?'APK '+(size/1048576).toFixed(2)+' MiB':'安装包大小未知'}`;
    $('releaseName').textContent=name||'更新说明';
    $('releaseNotes').textContent=body?.trim()||'此版本未提供更新说明。';
    showSheet('updatePanel','发现新版本');
    $('releaseNotes').scrollTop=0;
    updateState('idle',available?'下载后核对 SHA-256、包名、版本和签名，再由系统确认安装。':'缺少可校验的安装包，请在浏览器查看正式版。');
  }
  function updateState(phase,message,percent=0) {
    updatePhase=phase;
    const busy=['downloading','verifying','permission','launching'].includes(phase);
    $('releaseProgress').hidden=!['downloading','verifying'].includes(phase);
    $('releaseProgress').value=percent;
    $('releaseStatus').textContent=phase==='downloading'?`${message} · ${percent}%`:message;
    $('releaseStatus').classList.toggle('problem',phase==='error'||!release.available);
    $('updateNow').disabled=busy||!release.available||phase==='handedOff';
    $('updateNow').textContent=({downloading:'下载中…',verifying:'校验中…',permission:'等待授权',ready:'继续安装',
      launching:'正在打开安装器…',error:'重新下载',handedOff:'已交给系统安装器'})[phase]||'一键更新';
    $('updateLater').textContent=transfer?(phase==='downloading'?'取消下载':'取消更新'):'稍后再说';
  }
  function leaveUpdate() {
    if(transfer) post('cancelUpdate',{request:transfer});
    transfer=0;
    updatePhase='';
  }
  function updateProgress(evt) {
    if(!transfer||evt.request!==transfer||sheet!=='updatePanel') return;
    if(evt.phase==='error'||evt.phase==='handedOff') transfer=0;
    updateState(evt.phase,evt.message,evt.percent);
  }
  $('updateNow').onclick=()=>{
    if(sheet!=='updatePanel'||!release?.available||document.hidden||$('updateNow').disabled) return;
    if(sending) return toast('请等待打印结束后再更新');
    if(boards.pending()||!$('storeWarning').hidden) return toast('画布尚未保存，请先保存或放弃修改');
    if(updatePhase==='ready'&&transfer) {
      updateState('launching','等待系统安装确认…');
      post('installUpdate',{request:transfer});
    } else if(!transfer) {
      transfer=++updateTask;
      updateState('downloading','正在连接 GitHub');
      post('downloadUpdate',{request:transfer,check:release.request});
    }
  };
  $('updateLater').onclick=closeSheet;
  $('checkUpdates').onclick=checkUpdates;
  $('dismissUpdate').onclick=()=>{$('newVersion').hidden=true;};
  $('repo').onclick=()=>native?post('openRepo'):window.open($('repo').textContent,'_blank','noopener');
  $('viewUpdate').onclick=showUpdate;
  $('updateBrowser').onclick=$('versions').onclick=()=>{
    if(sheet==='updatePanel') closeSheet();
    if(native) post('openVersions');else window.open($('repo').textContent+'/releases','_blank','noopener');
  };
  window.pawEvent=evt=>{
    if(evt.type==='aiReply'||evt.type==='aiConfig') return ai.reply(evt);
    if(evt.type==='updateProgress') return updateProgress(evt);
    if(evt.type==='templateFile') return exchange.reply(evt);
    if(evt.type==='updates') return updateReply(evt);
    if(evt.type==='artwork') return designer.artwork(evt);
    if(evt.type==='gapPhoto') return gapPanel.reply(evt);
    if(evt.type==='calibrationPhoto') {
      if(sheet!=='calPanel'||!pendingPhoto||evt.request!==pendingPhoto.id||pendingPhoto.decoding) return;
      if(!evt.jpeg) return photoFailed(evt.error||'没有选择照片');
      analysePhoto('data:image/jpeg;base64,'+evt.jpeg,evt.request);
    } else if (evt.type==='logs' && sheet==='logPanel') {
      $('recordLog').checked=evt.enabled;
      $('logHelp').textContent=(evt.enabled?'记录中。':'记录已暂停，已有日志保留。')+'仅存本机，最多约 384 KB。不记录画布、二维码和设备标识。';
      $('logText').textContent=evt.text||'暂无记录。';
      $('logText').scrollTop=$('logText').scrollHeight;
      $('exportLogs').disabled=!evt.text;
      $('clearLogs').disabled=sending;
    } else if (evt.type==='trace') {
      showTrace(evt.text);
      if (sheet==='logPanel') post('logs');
    } else if (evt.type==='devices') {
      if(!Array.isArray(evt.items)) return;
      const search=evt.search??evt.items[0]?.search;
      if(!Number.isSafeInteger(search)||search<scanFloor||search<scanGeneration) return;
      if(search!==scanGeneration) {scanGeneration=search;clearCandidates();}
      if(sheet!=='devices'||status!=='offline'||!scanActive||document.hidden) return;
      if(!evt.items.every((item,i)=>item?.search===search&&item.id===i)) {clearCandidates();return;}
      const list=$('printers'); list.textContent=''; scanActive=evt.scanning;
      const snapshot=candidateList=evt.items.map(({id,search})=>({id,search}));candidateTime=Date.now();
      $('deviceHint').textContent=evt.items.length?'点选自己的 P1 进行连接。':evt.scanning?'正在搜索附近的 P1…':'未发现 P1，请检查蓝牙、权限和电源。';
      for (const item of evt.items) {
        const btn=make('button','target'), info=make('span','');
        info.append(make('strong','',`${item.id+1}. ${item.name}`),make('small','',item.transport));
        btn.append(icon('bt'),info,icon('next'));
        btn.onclick=()=>{try {connectCandidate(snapshot,item.id+1);} catch(e) {toast(e.message);}};
        list.append(btn);
      }
      updatePrinter();
    } else if (evt.type==='paused'||evt.type==='interrupted') {
      if(evt.type==='interrupted'&&evt.session!==connection) return;
      clearCandidates();
      if(evt.type==='paused'&&Number.isSafeInteger(evt.epoch)) epoch=evt.epoch;
      if(calJob) calJob.stopped=true;
      queue.stop(evt.message);
      reading=false;
      if(evt.type==='interrupted') battery=-1;
      updatePrinter();
    } else if (evt.type==='battery') {
      if(evt.session!==connection||status!=='ready'||sending) return;
      reading=evt.reading===true;battery=batteryValue(evt.level);
      updatePrinter();
    } else if (evt.type==='state') {
      const previous=status,wasRetry=retry,changed=evt.session!==connection;
      if(connection && (!Number.isInteger(evt.session)||evt.session<connection)) return;
      // An obsolete page must not overwrite the new page's busy/ready status.
      if(!changed && evt.job && (evt.status==='ready'||evt.status==='printing') &&
          (evt.job<0?!queue.accepts(evt):evt.job!==(calJob?.job??finishingJob))) return;
      if(changed||evt.status!=='offline'||previous!==evt.status||evt.epoch!==undefined&&evt.epoch!==epoch) clearCandidates();
      if(changed) queue.reset();
      connection=evt.session??0;
      status=evt.status; printerName=evt.name;
      epoch=evt.epoch??epoch;
      retry=status==='connecting'?range(evt.retry,1,3,0):0;
      const online=status==='ready'||status==='printing';
      if(!online||changed) {battery=-1;dpi=width=0;}
      if(online&&'battery' in evt) battery=batteryValue(evt.battery);
      reading=online&&evt.reading===true;
      if(online) {dpi=evt.dpi??dpi;width=evt.width??width;}
      queue.state(evt);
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
      sending=queue.active()||!!calJob||status==='printing';
      if (status==='offline' && previous!=='offline' && sheet==='devices') $('deviceHint').textContent='已断开，请重新搜索。';
      if (status==='ready' && previous==='connecting') {
        const backToCal=resumeCal && sheet==='devices';
        if (sheet==='devices') closeSheet();
        if(backToCal) openCal();
        if(!backToCal) toast(wasRetry?'P1 已重新连接，未自动重印':'已连接 P1，请在打印页确认出纸');
      }
      updatePrinter();
    } else if (evt.type==='progress' && (queue.active()||evt.job<0)) {
      queue.progress(evt);
    } else if (evt.type==='progress' && sending && !calJob && copies>1) {
      $('print').querySelector('span').textContent=`打印 ${evt.copy} / ${copies}`;
    } else if (evt.type==='result') {
      if(queue.active()||evt.job<0) return queue.result(evt);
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
      if (evt.ok) feed();
      updatePrinter(); toast(evt.message);
    } else if (evt.type==='error') {
      clearCandidates();
      if(queue.active()) queue.error(evt.message);
      if(calJob) endCalibrationJob(evt.message,true);
      scanActive=false;
      if (status!=='printing') sending=false;
      if (sheet==='devices') { $('deviceHint').textContent=evt.message; $('printers').textContent=''; }
      else toast(evt.message);
      updatePrinter();
    } else if (evt.type==='notice') toast(evt.message);
  };
  designer.open(cfg);settings();store();updatePrinter();changeTab('print');post('sync');
  if(autoUpdates&&native) checkUpdates();
  if (native && typeof native.lastTrace==='function') showTrace(native.lastTrace());
  if (initial.cfg && initial.cfg.light===undefined && initial.cfg.density>6) toast('升级已开启轻印模式，旧标签浓度已调至 6 以内');
  // Do not keep a second copy of the migrated shelf or draft in memory.
  for(const key of Object.keys(initial)) delete initial[key];
})();
