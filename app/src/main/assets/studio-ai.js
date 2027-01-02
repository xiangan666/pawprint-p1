/* Only studio actions with typed arguments cross this boundary. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id),D=PawDesign;
  const check=(ok,message='操作参数无效')=>{if(!ok) throw Error(message);};
  const valid=s=>typeof s==='string'&&s.trim()&&s.length<=30&&!/[\x00-\x1f]/.test(s);
  const integer=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
  const own=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
  function wantsPrint(text) {
    const s=text.normalize('NFKC').trim();
    if(/不|别|勿|禁止|取消|停止|暂停|无需|怎么|如何|为什么|能否|是否|可以吗|[?]|\b(?:not|never|stop|cancel|how|why|don't)\b/i.test(s)) return false;
    return /(?:打印|试印|出纸)(?!\s*(?:机|设置|预览|参数|速度|浓度|范围|选项|质量|页面|页码|纸|日志|记录|状态|功能|按钮|队列|效果|张数|份数|模式|吗))|印(?:一|出|\d)|\bprint\b(?!\s+(?:settings|preview|options|range|speed|quality|queue|status|log))/i.test(s);
  }
  function wantsConnection(text,n,count) {
    const s=text.normalize('NFKC').trim();
    if(!/连接|连上|\bconnect\b/i.test(s)||/断开|断连|取消|不|别|勿|停止|怎么|如何|能否|是否|吗|或|还是|任意|随便|[?、]|\b(?:not|never|cancel|how|or|don't|any)\b/i.test(s)) return false;
    // Do not treat the 1 in P1 as an ordinal, match only whole numbers and
    // never choose between two numbers on behalf of the user.
    const command=s.replace(/P1(?!\d)|一下/gi,' ');
    const numbers=command.match(/[0-9一二三四五六七八九十两百千万零〇]+/g)||[];
    if(!numbers.length) return count===1&&n===1;
    if(numbers.length!==1) return false;
    const [before,after]=command.split(numbers[0]);
    // A copy count, time or other number in the prompt is not a device ID.
    if(!/(?:第|编号|设备|候选|#|device)\s*$/i.test(before)&&!/^\s*号/.test(after)&&
      !(/(?:连接|连上|connect(?: to)?)\s*$/i.test(before)&&/^\s*[。.!！]?\s*$/.test(after))) return false;
    const value=numbers[0].replace(/两/g,'二');
    if(/^\d+$/.test(value)) return Number(value)===n;
    const digits='零一二三四五六七八九';
    if(n<10) return value===digits[n];
    if(n>=100) return false;
    return value===(n<20?'':digits[Math.floor(n/10)])+'十'+(n%10?digits[n%10]:'');
  }
  function partsLibrary({designer,make,toast,confirmAction,showSheet,closeSheet,native,get,changeTab,gallery}) {
    const file=PawLocal(native,'myparts');let list=[],blocked=false;
    try {
      const raw=file.get();
      if(raw) {
        const record=JSON.parse(raw),data=record.items;
        check(record.format===2&&Array.isArray(data)&&data.length<=100);
        list=data.map(({name,design})=>{
          const clean=D.restore(design);check(valid(name)&&clean?.items.length);return {name,design:clean};
        });
      }
    } catch {blocked=true;}
    function write(next) {
      check(!blocked,'元素库读取失败，已暂停写入');check(next.length<=100,'元素库已满（100 份）');
      const text=JSON.stringify({format:2,items:next});check(PawPortable.bytes(text)<=12*1024*1024,'元素库超过 12 MiB');
      file.set(text);list=next;
    }
    function save({name,design}) {
      const clean=D.restore(design);check(valid(name)&&clean?.items.length,'请选择可收藏的元素并命名');
      name=PawExchange.names(list)(name.trim());
      for(const e of clean.items) {delete e.locked;delete e.hidden;delete e.group;}
      write([{name,design:clean},...list]);return name;
    }
    function use(item,preview=false) {
      check(item,'元素不存在');const {w,h}=get().cfg;
      const items=D.copy(item.design).items;
      const x=Math.min(...items.map(e=>e.x)),y=Math.min(...items.map(e=>e.y));
      const width=Math.max(...items.map(e=>e.x+e.w))-x,height=Math.max(...items.map(e=>e.y+e.h))-y;
      const scale=Math.min(1,w*8/width,h*8/height);
      for(const e of items) {
        e.x=(e.x-x-width/2)*scale+w*4;e.y=(e.y-y-height/2)*scale+h*4;
        e.w*=scale;e.h*=scale;if(e.size) e.size=D.clamp(e.size*scale,6,160);
        D.fit(e,{w,h});
      }
      if(preview) return designer.composeParts(items);
      changeTab('edit');check(designer.insertParts(items),'元素过多或画布正在编辑');
    }
    function open() {
      const box=$('myPartList'),selected=designer.selection();box.replaceChildren();
      $('partSummary').textContent=blocked?'读取失败，已停止写入':`已收藏 ${list.length} 份 · 当前选中 ${selected.length} 层`;
      $('savePart').disabled=blocked||!selected.length;
      $('savePart').onclick=()=>{
        try {
          const name=save({name:'我的元素',design:{...get().cfg.design,items:selected}});open();toast(`已收藏「${name}」`);
        } catch(e) {toast(e.message);}
      };
      $('stockParts').onclick=()=>gallery().openParts();
      for(const item of list) {
        const row=make('div','board-row'),input=make('input',''),canvas=make('canvas','board-sample'),insert=make('button','board-thumb'),del=make('button','remove-note','删除');
        input.value=item.name;input.maxLength=30;input.setAttribute('aria-label','重命名 '+item.name);
        input.onchange=()=>{
          try {
            const name=input.value.trim();check(valid(name)&&!list.some(p=>p!==item&&p.name===name),'名称为空或重复');
            write(list.map(p=>p===item?{...item,name}:p));open();
          } catch(e) {input.value=item.name;toast(e.message);}
        };
        const {design}=item;PawLabel.render(canvas,{},{template:'custom',design,w:design.w,h:design.h,light:false});
        insert.append(canvas);insert.title='加入画布：'+item.name;insert.setAttribute('aria-label',insert.title);
        const add=make('button','','加入');add.onclick=insert.onclick=()=>{try {use(item);closeSheet();} catch(e) {toast(e.message);}};
        del.onclick=()=>confirmAction('移除元素',`删除「${item.name}」？画布里的副本会保留。`,'删除',()=>{try {write(list.filter(p=>p!==item));} catch(e) {toast(e.message);}open();},open);
        row.append(insert,input,add,del);box.append(row);
      }
      showSheet('elementPanel','我的元素库');
    }
    $('myParts').onclick=open;
    return {save,open,names:()=>list.map(p=>p.name),insert:name=>use(list.find(p=>p.name===name)),
      compose:name=>use(list.find(p=>p.name===name),true),
      edit:(name,newName)=>{
        const item=list.find(p=>p.name===name);check(item,'元素不存在');
        if(newName!==null) check(valid(newName)&&!list.some(p=>p.name===newName),'元素名称为空或重复');
        write(newName===null?list.filter(p=>p!==item):list.map(p=>p===item?{...p,name:newName}:p));
      }};
  }
  window.PawStudioAI=env=>{
    const {boards,designer,get,changeTab,closeSheet,confirmAction,toast,update,archive,library}=env;
    const parts=partsLibrary(env);
    const controls={
      undo:'edit',redo:'edit',grid:'edit',snap:'edit',multiSelect:'edit',pan:'edit',enlarge:'edit',shrink:'edit',fitView:'edit',clearBoard:'edit',designPreview:'edit',manageBoards:'edit',revertBoards:'edit',save:'edit',myParts:'edit',size:'edit',
      print:'print',device:'print',export:'print',paper:'print',stopQueue:'print',
      recommend:'settings',resetSettings:'settings',zeroOffsets:'settings',clearLegacy:'settings',gapOpen:'settings',probe:'settings',calOpen:'settings',logButton:'settings',checkUpdates:'settings',versions:'settings',aiSettings:'settings',
      importTemplate:'styles',batchExport:'styles',myDesigns:'styles',discover:'styles',blankCanvas:'styles'
    };
    const sub={calPrint:'calOpen',calChoose:'calOpen',calClear:'calOpen',calUndo:'calOpen',exportLogs:'logButton',clearLogs:'logButton',batteryRefresh:'device'};
    const guide=`也可只返回 {"message":"说明","action":{"op":"settings","density":8,"speed":2}}。一次只能给一个 action，不和 ops 混用。以下是 action.op 及参数，不要用其他字段：
page: value=edit/styles/print/shelf/settings。control: value 取 ${[...Object.keys(controls),...Object.keys(sub),'pickArtwork','parts','disconnect','undoAI'].join(',')}。print/probe/calPrint 仅限本轮明确要求打印/试印/校准出纸，只能打开确认；保存、放弃和导出仍需用户操作。settings: 可组合 light布尔，density整数1-15(轻印最多6)，speed整数1-5，gap100整数0-1000(0.01mm)，scale数字65-135(%)，offsetX/offsetY数字(mm)，copies整数1-20。range: value 为 all/current 或如 1-3,5 的已保存页码。preview: value 为从1起的已保存页码整数，只切换预览，不打印。autoUpdates/recordLog: value布尔。
用 {"op":"control","value":"device"} 打开设备页搜索。connect: value 为用户指定的本轮 candidates 序号整数，多台时须先询问用户序号，不猜设备。battery 为百分比，null 表示未知，不估算。range.pages 为实际出纸顺序，空数组表示页码无效。
new/paste 无参数；select/duplicate/copy/remove 指定 board；rename 给 board,value 新名；move 给 board,value 从1起的目标页码；resize 给 board,w,h 毫米。以上编辑操作限选中画布，select 可切到指定页。selectLayer: value 当前页图层id。preset: value 内置模板id。template/record: value 本机模板/标签名称。archiveTemplate/archiveRecord: value 新名称。renameTemplate/renameRecord: value 原名,name 新名；deleteTemplate/deleteRecord/exportTemplate: value 原名。insertPart/deletePart: value 元素库名称，renamePart 同时给 name。名字最长30字。
自己绘图时直接在 ops 中用 add pen 画轮廓，多个笔画用不同 as，配合几何图形，再 group 便于编辑。用户要收藏时在顶层和 ops 同时给 collect，如 {"ops":[{"op":"add","board":"b1","kind":"pen","as":"leaf","props":{"x":10,"y":8,"w":60,"h":50,"points":[0,1000,120,370,1000,0,750,650,0,1000]}}],"collect":{"board":"b1","ids":["leaf"],"name":"小叶子"}}。收藏已有元素用现有图层id；只绘制用户要求的内容。没有附带画布时可以操作非画布功能。动作说明不要假定任务已经成功。`;
    function studio(prompt,devices) {
      const {tab,cfg,status,copies,autoUpdates,saved,designs,battery}=get();
      const {light,density,speed,gap100,contentScale,offsetX,offsetY}=cfg;
      const data={tab,active:boards.id(),pages:boards.list().map(b=>b.id),savedPages:boards.state().boards.map(b=>b.id),printed:boards.printable()?boards.printed().id:null,unsaved:boards.pending(),printer:status,copies,autoUpdates,
        battery,candidates:devices.map((_,i)=>i+1),range:env.range(),
        settings:{light,density,speed,gap100,scale:contentScale*100,offsetX,offsetY}};
      data.preview=data.savedPages.indexOf(data.printed)+1;
      if(/模板|样式|套用|preset|template/i.test(prompt)) {
        data.presets=PawPresets.catalog.map(p=>[p.id,p.name]);data.templates=designs.slice(0,64).map(p=>p.name);
      }
      if(/元素库|收藏|素材|part/i.test(prompt)) data.parts=parts.names();
      if(/标签夹|作品|已存标签|record/i.test(prompt)) data.records=saved.slice(0,64).map(p=>p.name);
      return data;
    }
    function run(a,selected,prompt,devices) {
      const {op,value:v,name,board=boards.id()}=a;
      const {status,sending,cfg}=get();
      const keys=(...allowed)=>check(Object.keys(a).every(k=>k==='op'||allowed.includes(k)),'指令包含未知参数');
      const active=()=>check(selected.has(boards.id()),'请附带当前画布');
      const go=tab=>{closeSheet();changeTab(tab);};
      check(typeof op==='string'&&typeof a==='object','无效的操作');
      if(op==='page') {
        keys('value');check(['edit','styles','shelf','print','settings'].includes(v));go(v);return '已切换页面';
      }
      if(op==='connect') {
        keys('value');check(status==='offline'&&!sending&&integer(v,1,devices.length),'请搜索 P1 并选择本轮有效序号');
        check(wantsConnection(prompt,v,devices.length),'请明确要连接的设备序号');
        env.connect(devices,v);return `已请求连接第 ${v} 台 P1，请等待连接结果`;
      }
      if(op==='preview') {
        keys('value');const saved=boards.state().boards;
        check(!sending&&integer(v,1,saved.length),'请选择有效的已保存页码并等待打印结束');
        check(boards.preview(saved[v-1].id),'预览选择未保存，请检查存储空间');
        go('print');return `正在预览已保存的第 ${v} 页`;
      }
      if(op==='settings') {
        keys('light','density','speed','gap100','scale','offsetX','offsetY','copies');check(!sending&&Object.keys(a).length>1,'请等待打印结束或补充参数');
        const next={...cfg};
        if('light' in a) {check(typeof a.light==='boolean');next.light=a.light;}
        const prefix=next.light?'light':'standard';
        for(const k of ['density','speed']) {
          const store=prefix+k[0].toUpperCase()+k.slice(1);
          if(k in a) {check(integer(a[k],1,k==='speed'?5:next.light?6:15),'浓度或速度超出范围');next[store]=a[k];}
          next[k]=next[store];
        }
        if('gap100' in a) {check(integer(a.gap100,0,1000));next.gap100=a.gap100;}
        if('scale' in a) {check(Number.isFinite(a.scale)&&a.scale>=65&&a.scale<=135);next.contentScale=a.scale/100;}
        if('copies' in a) check(integer(a.copies,1,20));
        for(const k of ['offsetX','offsetY']) if(k in a) {check(Number.isFinite(a[k])&&Math.abs(a[k])<=60);next[k]=a[k];}
        check(update(next,a.copies),'打印设置写入失败');return '已调整打印参数';
      }
      if(op==='range') {
        keys('value');check(typeof v==='string'&&v.length<=96);
        env.setRange(v);
        return '已设置打印范围';
      }
      if(op==='recordLog'||op==='autoUpdates') {
        keys('value');check(typeof v==='boolean');$(op).checked=v;$(op).dispatchEvent(new Event('change'));check($(op).checked===v,'设置未保存');return '已提交开关设置';
      }
      if(op==='select') {
        keys('board');check(boards.select(board),'画布不存在');return '已切换画布';
      }
      if(['new','duplicate','paste','copy','rename','move','resize','remove'].includes(op)) {
        if(op==='new'||op==='paste') keys();
        else {
          check(selected.has(board),'此画布未选中');
          if(op==='resize') keys('board','w','h');else if(['rename','move'].includes(op)) keys('board','value');else keys('board');
        }
        boards.operate(op,board,op==='resize'?{w:a.w,h:a.h}:v);return op==='copy'?'已复制画布':'已更新画布编辑稿';
      }
      if(op==='selectLayer') {
        keys('value');active();const index=cfg.design.items.findIndex((_,i)=>v===`${boards.id()}:e${i+1}`);check(index>=0);go('edit');designer.selectLayer(index);return '已选择图层';
      }
      if(op==='preset') {
        keys('value');active();check(PawPresets.catalog.some(p=>p.id===v),'找不到模板');
        const design=PawPresets.make(v,cfg.w,cfg.h);check(D.restore(design));
        const fit=PawBorders.candidate({...env.borderConfig(cfg),design});check(!fit.error,fit.error);
        check(boards.applyAI([{id:boards.id(),design:fit.design}],boards.version()));return '已套用到编辑稿';
      }
      if(op==='insertPart') {keys('value');active();go('edit');parts.insert(v);return '已加入画布编辑稿';}
      if(['deletePart','deleteTemplate','deleteRecord'].includes(op)) {
        keys('value');check(valid(v));
        const part=op==='deletePart',template=op==='deleteTemplate';
        const noun=part?'收藏元素':template?'模板':'标签';
        const names=part?parts.names():(template?get().designs:get().saved).map(item=>item.name);
        check(names.filter(n=>n===v).length===1,'名称不存在或重复，请在库中选择');
        confirmAction('删除'+noun,`从本机删除${noun}「${v}」？此操作无法撤销。`,'删除',()=>{
          try {
            if(part) parts.edit(v,null);else library(op,v);
            toast(`已删除${noun}「${v}」`);
          } catch(e) {toast(e.message);}
        });
        return `等待确认删除${noun}「${v}」`;
      }
      if(op==='renamePart') {
        keys('value','name');check(valid(name));parts.edit(v,name);return '已更新元素库';
      }
      if(op==='archiveTemplate'||op==='archiveRecord') {
        keys('value');active();check(valid(v));go('edit');archive(op==='archiveTemplate',v);return '已发起另存';
      }
      if(['template','record','renameTemplate','renameRecord','exportTemplate'].includes(op)) {
        if(op.startsWith('rename')) {keys('value','name');check(valid(name));} else keys('value');
        if(['template','record'].includes(op)) active();
        check(valid(v));return library(op,v,name);
      }
      keys('value');check(op==='control'&&typeof v==='string','未知工坊操作');
      if(v==='undoAI') {check(boards.canUndo(),'没有可撤销的修改');boards.undoAI();return '已撤销上次 AI 修改';}
      if(v==='disconnect') {check(status!=='offline'&&!sending);env.post('disconnect');return '已请求断开连接';}
      if(v==='pickArtwork'||v==='parts') {active();go('edit');if(v==='parts') env.gallery().openParts();else designer.pick();return '请在选择器中继续';}
      const first=own(sub,v)?sub[v]:v;
      check(own(controls,first),'不支持此工坊操作');
      if(['undo','redo','clearBoard','blankCanvas'].includes(v)) active();
      if(v==='batchExport') return env.batchExport();
      if(v==='revertBoards') {
        check(boards.pending(),'当前没有未保存的修改');go('edit');$('manageBoards').click();$('revertBoards').click();
        return '等待确认放弃未保存的修改';
      }
      if(['print','probe','calPrint'].includes(v)) {
        check(!sending&&status==='ready','请先连接打印机');
        check(wantsPrint(prompt),'请明确说明要打印');
        if(v==='print') {
          go('print');
          return env.print()?'请核对已保存的页面和张数，确认后才会打印':'未提交打印，请检查打印页提示';
        }
      }
      if(v==='batteryRefresh') check(status==='ready','请先连接 P1');
      go(controls[first]);
      if(controls[first]==='settings') env.settingsFor(first);
      const click=id=>{const el=$(id);check(el&&!el.disabled&&!el.hidden,'该操作当前不可用');el.click();};
      click(first);if(first!==v) click(v);
      return '已调用：'+($(v).getAttribute('aria-label')||$(v).textContent.trim()||v);
    }
    return {guide,studio,run,parts};
  };
})();
