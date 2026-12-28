/* Touch-friendly inspector. Controls write typed values; label content is never HTML. */
(() => {
  'use strict';
  const D=PawDesign;
  const glyphs={
    text:'M4 7V4H20V7M12 4V20M8 20H16',field:'M8 3H5V9L3 12L5 15V21H8M16 3H19V9L21 12L19 15V21H16M10 12H14',
    qr:'M3 3H9V9H3ZM15 3H21V9H15ZM3 15H9V21H3ZM14 14V17H18V21M21 14V16M14 21H15M21 20V21',
    bar:'M2 5V19M5 5V19M9 5V19M11 5V19M15 5V19M19 5V19M22 5V19',
    line:'M2 12H22',dash:'M2 12H6M10 12H14M18 12H22',arrow:'M3 12H21M14 5L21 12L14 19',
    rect:'M3 5H21V19H3Z',round:'M7 5H17Q21 5 21 9V15Q21 19 17 19H7Q3 19 3 15V9Q3 5 7 5Z',
    triangle:'M12 3L22 20H2Z',diamond:'M12 2L22 12L12 22L2 12Z',oval:'M3 12A9 8 0 1 0 21 12A9 8 0 1 0 3 12Z',
    table:'M3 4H21V20H3ZM3 10H21M3 15H21M10 4V20',image:'M5 3H19Q21 3 21 5V19Q21 21 19 21H5Q3 21 3 19V5Q3 3 5 3ZM3 17L9 11L15 17L18 14L21 17M15 8A1.3 1.3 0 1 0 17.6 8A1.3 1.3 0 1 0 15 8',
    pen:'M3 19L5 14L16 3Q17 2 19 4L20 5Q21 6 20 7L9 18L3 19M14 5L18 9M13 21H22'
  };
  function node(tag,cls,text) {
    const n=document.createElement(tag); n.className=cls||'';
    if(text!==undefined) n.textContent=text;
    return n;
  }
  function button(parent,key,title,fn,state) {
    const b=node('button','',title); b.dataset.tool=key; b.onclick=fn;
    if(state!==undefined) b.setAttribute('aria-pressed',String(state));
    parent.append(b); return b;
  }
  function collection(target,key,title,fn,art=false) {
    const b=button(target,key,title,fn),canvas=node('canvas'); canvas.width=canvas.height=56;
    const c=canvas.getContext('2d'); c.lineCap='round'; c.lineJoin='round';
    c.fillStyle=c.strokeStyle=art?'#5c433e':'#b8445a';
    if(art) PawArt.icon(c,key,56,56);
    else {c.scale(56/24,56/24);c.lineWidth=1.8;c.stroke(new Path2D(glyphs[key]));}
    b.prepend(canvas); return b;
  }
  window.PawInspector=({panel,pane,doc,at,extra,pen,penSize,select,flag,insert,change,operate,nudge,mode,drawMode,thickness,pick,toast,openParts})=>{
    const e=doc.items[at],W=doc.w*8,H=doc.h*8;
    const grouped=!!e?.group&&[...extra].every(i=>doc.items[i].group===e.group);
    const row=(cls='d-row',text)=>{const r=node('div',cls,text); panel.append(r); return r;};
    const hint=message=>row('d-hint',message);
    const title=message=>row('d-sub',message);
    const set=(key,val,options={keep:true})=>change(()=>{e[key]=val;},options);
    function switcher(parent,k,name) {button(parent,k,name,()=>set(k,!e[k]),e[k]);}
    function selectBox(parent,key,name,options,onChange) {
      const wrap=node('label','',name),input=node('select'); input.id='prop-'+key;
      for(const [k,v] of Object.entries(options)) input.add(new Option(v,k));
      input.value=e[key]; input.onchange=()=>onChange?onChange(input.value):set(key,input.value);
      wrap.append(input);parent.append(wrap);
    }
    function number(parent,key,name,lo,hi,unit=1) {
      const label=node('label','',name),input=node('input');
      input.type='number';input.step=String(1/unit);input.min=lo/unit;input.max=hi/unit;
      input.inputMode=unit===1?'numeric':'decimal'; input.value=e[key]/unit; input.id='prop-'+key;
      input.onchange=()=>{
        if(!input.value||!Number.isFinite(input.valueAsNumber)) {input.value=e[key]/unit;return;}
        const n=D.clamp(input.valueAsNumber*unit,lo,+input.max*unit);
        if(n===e[key]) {input.value=n/unit;return;}
        change(()=>{
          e[key]=n;
          if(e.kind==='qr'&&(key==='w'||key==='h')) e.h=e.w=Math.min(n,W,H);
          D.fit(e,doc);
        },{live:true});
        // Replacing the panel inside a blur/change handler swallows the next tap.
        input.value=e[key]/unit;
        if(unit===8) for(const k of ['x','y','w','h']) {
          const box=panel.querySelector('#prop-'+k); box.value=e[k]/8;
          if(k==='x'||k==='y') box.max=(k==='x'?W-e.w:H-e.h)/8;
        }
      };
      input.onkeydown=evt=>{if(evt.key==='Enter') input.blur();};
      label.append(input);parent.append(label);
    }
    function edit(parent,key,name,multi=false) {
      const label=node('label','',name),input=node(multi?'textarea':'input');
      input.id='prop-'+key; input.maxLength=multi?320:32; input.value=e[key];
      input.placeholder=multi?({text:'输入任意文字，可换行',bar:'输入数字、字母或英文符号',qr:'输入文字、网址或其他内容'})[e.kind]:'选填';
      input.spellcheck=false;
      input.oninput=()=>change(()=>{
        if(key==='value') D.update(doc,e,input.value); else e[key]=input.value;
      },{live:true,key:input});
      label.append(input);parent.append(label);
    }
    function content() {
      const values=D.fields(doc),shared=e.bind&&doc.items.filter(item=>item.bind===e.bind).length;
      edit(row(),'value',e.bind?`共享内容 · ${e.bind}（${shared} 处）`:D.kinds[e.kind]+'内容',true);
      const tools=row('d-row field-tools');
      const source=node('select'); source.id='prop-bind'; source.setAttribute('aria-label','内容来源');
      source.add(new Option('独立内容',''));
      for(const name of values.keys()) source.add(new Option('共享 · '+name,name));
      source.value=e.bind;
      source.onchange=()=>change(()=>{
        e.bind=source.value;
        if(e.bind) e.value=values.get(e.bind);
      },{keep:true});
      tools.append(source);
      if(!e.bind) button(tools,'share','设为共享',()=>{
        change(()=>{e.bind=D.nextName(doc);},{keep:true});
        const input=document.getElementById('prop-field'); input.focus();input.select();
      });
      else button(tools,'unlink','取消共享',()=>set('bind',''));
      button(tools,'advance','末尾 +1',()=>{
        const next=D.advance(e.value);
        if(next.length>320) return toast('内容已到长度上限');
        change(()=>D.update(doc,e,next),{keep:true});
      });
      if(e.bind) {
        const label=node('label','','字段名 · 可自由命名'),input=node('input');
        input.id='prop-field'; input.value=e.bind; input.maxLength=24; input.placeholder='例如：口味、批次、座位号';
        input.onchange=()=>{
          const name=input.value.trim(),old=e.bind;
          input.value=old;
          if(name===old) return;
          if(!name||D.fields(doc).has(name)) return toast(name?'已有同名字段，请在上方选择共享内容':'请填写字段名');
          change(()=>{for(const item of doc.items) if(item.bind===old) item.bind=name;},{live:true});
          input.value=name; source.selectedOptions[0].text='共享 · '+name; source.selectedOptions[0].value=name;
          document.querySelector('#prop-value').parentNode.firstChild.textContent=`共享内容 · ${name}（${shared} 处）`;
        };
        input.onkeydown=evt=>{if(evt.key==='Enter'&&!evt.isComposing) input.blur();};
        label.append(input); row().append(label);
        hint('修改内容或字段名会同步到本画布的同名元素。取消共享只分离当前元素，保留现有内容。');
      }
    }
    function range(parent,key,name,lo,hi,value,setValue) {
      const label=node('label','d-slider'),input=node('input'),out=node('span','',name+' · '+value);
      input.type='range';input.min=lo;input.max=hi;input.value=value;input.id='prop-'+key;
      input.oninput=()=>{out.textContent=name+' · '+input.value; if(setValue) setValue(+input.value); else set(key,+input.value,{live:true,key:input});};
      label.append(out,input);parent.append(label);
    }
    function icons(replace) {
      const tabs=row('icon-groups'),list=row('d-tiles d-icons');
      function show(name) {
        for(const b of tabs.children) b.setAttribute('aria-pressed',String(b.dataset.icons===name));
        list.replaceChildren();
        for(const key of PawArt.groups[name]) {
          const b=collection(list,key,PawArt.icons[key],()=>replace?set('icon',key):insert('icon',{icon:key}),true);
          if(replace) b.setAttribute('aria-pressed',String(e.icon===key));
        }
      }
      const names=Object.keys(PawArt.groups);
      for(const name of names) button(tabs,'icons',name,()=>show(name)).dataset.icons=name;
      show(replace?names.find(n=>PawArt.groups[n].includes(e.icon)):names[0]);
    }
    function grouping(line) {
      const key=grouped?'ungroup':'group';
      button(line,key,grouped?'拆分组合':'组合',()=>operate(key)).className='group-action';
    }
    function layers() {
      if(!doc.items.length) { hint('画布是空的，先添加元素。'); return; }
      if(extra.size&&!e.locked&&!e.hidden) {
        const line=row('d-row d-actions group-bar');line.append(node('strong','',`已选 ${extra.size+1} 层`));
        grouping(line);button(line,'arrange','排版',()=>mode('move'));
      }
      hint('上方图层在前。点名称选中，点「＋选」多选。锁定、隐藏和选中对整组生效。');
      for(let i=doc.items.length-1;i>=0;i--) {
        const item=doc.items[i],r=row('layer-row'); r.dataset.layer=i;
        const on=at===i||extra.has(i); r.classList.toggle('chosen',on);
        const label=`${i+1}  ${item.group?'[组'+item.group+'] ':''}${D.describe(item)}`;
        button(r,'select',label,()=>select(i,'layers'),on).className='layer-name';
        button(r,'multi',on?'取消':'＋选',()=>select(i,'layers',true),on).disabled=!!item.locked||!!item.hidden;
        for(const [k,name,off] of [['locked','锁定','解锁'],['hidden','隐藏','显示']]) {
          const b=button(r,k,item[k]?off:name,()=>flag(i,k),!!item[k]);
          b.setAttribute('aria-label',`${item[k]?off:name}第${i+1}层`);
        }
      }
    }
    if(pane==='add') {
      if(pen) {
        title('在纸面上画线');
        hint('每一笔可单独移动和缩放。点撤销可移除上一笔。');
        range(row(),'penSize','笔粗 · 点',1,16,penSize,thickness);
        button(row(),'endPen','结束手绘',()=>drawMode(false));return;
      }
      const parts=button(panel,'parts','模板拆件',openParts);
      parts.append(node('small','',`从 ${PawPresets.catalog.length} 款模板里挑元素  ›`));
      title('基础元素');
      const tiles=row('d-tiles');
      collection(tiles,'text','文字',()=>insert('text',{},true));
      collection(tiles,'qr','二维码',()=>insert('qr',{},true));
      collection(tiles,'bar','条形码',()=>insert('bar',{},true));
      collection(tiles,'image','本地图片',()=>pick());
      collection(tiles,'pen','手绘',()=>drawMode(true));
      collection(tiles,'line','直线',()=>insert('line',{style:'band'}));
      collection(tiles,'dash','虚线',()=>insert('line',{style:'dash'}));
      collection(tiles,'arrow','箭头',()=>insert('line',{arrow:true,h:22}));
      collection(tiles,'table','表格',()=>insert('table',{style:'band'}));
      collection(tiles,'field','共享字段',()=>insert('text',{bind:D.nextName(doc),value:'新内容'},true));
      collection(tiles,'rect','矩形',()=>insert('rect'));
      collection(tiles,'round','圆角框',()=>insert('rect',{radius:12}));
      for(const kind of ['oval','triangle','diamond']) collection(tiles,kind,D.kinds[kind],()=>insert(kind));
      title('快捷文字');
      const quick=row('d-row d-wrap'),pad=n=>String(n).padStart(2,'0');
      button(quick,'today','今天日期',()=>{
        const t=new Date();insert('text',{value:`${t.getFullYear()}-${pad(t.getMonth()+1)}-${pad(t.getDate())}`});
      });
      button(quick,'time','当前时间',()=>{
        const t=new Date();insert('text',{value:`${pad(t.getHours())}:${pad(t.getMinutes())}`});
      });
      button(quick,'serial','流水号',()=>insert('text',{value:'001',bind:D.nextName(doc,'序号'),face:'mono'}));
      const fields=D.fields(doc);
      if(fields.size) {
        title('复用此画布的共享文字');
        const bindings=row('d-row d-wrap field-list');
        for(const [bind,value] of fields) button(bindings,'reuse',bind,()=>insert('text',{bind,value}));
      }
      title('图标 · '+Object.keys(PawArt.icons).length+' 款'); icons(false);
      hint('点选后拖动，右下角缩放。双指缩放视图。日期和时间按插入时刻填写；网格为 1 mm，不参与打印。');
      return;
    }
    if(pane==='layers') return layers();
    if(!e) {
      hint('在纸面点选元素，打开「多选」后可连续点选并组合。太小或被遮挡时，从图层列表选中。');
      const r=row(); button(r,'add','添加元素',()=>mode('add')); button(r,'layers','查看图层',()=>mode('layers')); return;
    }
    if(e.locked||e.hidden) {
      title(D.describe(e)); hint('已锁定或隐藏的图层不能直接编辑。');
      button(row(),'unlock','解锁并显示',()=>flag(at)); return;
    }
    const actions=row('d-row d-actions');
    actions.append(node('strong','',grouped?`组合 · ${extra.size+1}`:extra.size?`已选 ${extra.size+1} 层`:D.kinds[e.kind]));
    if(extra.size) grouping(actions);
    else button(actions,'rotate',`转 ${e.turn*90}°`,()=>operate('rotate'));
    button(actions,'copy','复制',()=>operate('copy'));
    if(!extra.size||grouped) button(actions,'lock','锁定',()=>flag(at,'locked'));
    button(actions,'delete','删除',()=>operate('delete')).className='danger';
    if(extra.size) {
      const box=D.bounds([e,...[...extra].map(i=>doc.items[i])]);
      const sizes=row('d-row d-actions');
      sizes.append(node('strong','',`${box.w/8} × ${box.h/8} mm`));
      button(sizes,'reduce','缩小',()=>operate('reduce'));
      button(sizes,'grow','放大',()=>operate('grow'));
      if(pane!=='move') {
        hint(grouped?'拖动任一成员移动整组，右下角等比缩放。拆分后可单独调整位置和样式。':'拖动一起移动，右下角等比缩放。点「组合」保留成员关系；已有的组合会合成一组。');
        button(row(),'arrange','微调与对齐  ›',()=>mode('move'));
        const editable=grouped?[at,...extra].filter(i=>['text','qr','bar'].includes(doc.items[i].kind)):[];
        if(editable.length) {
          title('修改组内内容');
          const members=row('d-row d-wrap field-list');
          for(const i of editable.sort((a,b)=>a-b)) button(members,'member',`${i+1} · ${D.describe(doc.items[i])}`,()=>select(i),i===at);
          if(editable.includes(at)) content();
        }
        return;
      }
    }
    if(pane==='move') {
      if(!extra.size) {
        const dim=row('d-dims');
        for(const [key,name,lo,hi] of [['x','左 · mm',0,W-e.w],['y','上 · mm',0,H-e.h],['w','宽 · mm',2,W],['h','高 · mm',2,H]])
          number(dim,key,name,lo,hi,8);
      }
      title('微调 · 每次 0.125 mm');
      const adjust=row();
      for(const [name,dx,dy] of [['←',-1,0],['↑',0,-1],['↓',0,1],['→',1,0]]) button(adjust,'nudge'+name,name,()=>nudge(dx,dy));
      title(extra.size&&!grouped?'对齐到首选层或组':'对齐到纸面');
      for(const group of [[['left','靠左'],['center','水平居中'],['right','靠右']],[['top','靠上'],['middle','垂直居中'],['bottom','靠下']]]) {
        const line=row(); for(const [k,name] of group) button(line,k,name,()=>operate(k));
      }
      if(!extra.size||grouped) {
        title('叠放顺序'); const layers=row();
        for(const [k,name] of [['front','置顶'],['raise','上移'],['lower','下移'],['back','置底']])
          if(!grouped||k==='front'||k==='back') button(layers,k,name,()=>operate(k));
      }
      return;
    }
    if(['text','qr','bar'].includes(e.kind)) {
      content();
      if(e.kind==='text') {
        const fmt=row(); number(fmt,'size','字号 · 点',6,160);
        selectBox(fmt,'face','字体',{sans:'黑体',serif:'衬线体',mono:'等宽体'});
        selectBox(fmt,'align','对齐',{left:'左对齐',center:'居中',right:'右对齐'});
        const style=row('d-row d-wrap');
        for(const [k,name] of [['bold','粗体'],['italic','斜体'],['underline','下划线'],['reverse','反白'],['wrap','自动换行']]) switcher(style,k,name);
        hint('文字会自动缩小以适应文字框。放大字号时可同时拉高文字框。');
      } else hint(e.kind==='qr'?'四周已包含静区，保持留白。内容多时请拉大二维码。':'Code 128 · 请用英文、数字或英文符号，建议宽度至少 30 mm。');
      const affix=row(); edit(affix,'prefix','前缀 · 仅此元素'); edit(affix,'suffix','后缀 · 仅此元素');
      if(!e.bind) hint('文字、二维码和条形码都能共享取值。设为共享后，点另一个元素，在「独立内容」中选择相同字段即可。');
    } else if(e.kind==='icon') icons(true);
    else if(e.kind==='image') {
      const format=row();selectBox(format,'fit','缩放方式',{contain:'完整显示',cover:'居中裁剪',stretch:'拉伸填满'});
      button(format,'replace','替换图片',()=>pick(true));
      range(row(),'threshold','黑白阈值',0,255,e.threshold);
      const style=row();switcher(style,'invert','反色');switcher(style,'dither','灰阶抖动');
      hint('白色透明。调高阈值让更多像素变黑；照片可开启抖动。只保留本机灰度缩略图。');
    } else {
      const r=row(); number(r,'stroke','线宽 · 点',1,16);
      if(e.style) {
        const styles={solid:'实线',dash:'虚线',dot:'点线'};
        if(['rect','line','table'].includes(e.kind)) styles.band='错列线';
        selectBox(r,'style','线型',styles);
      }
      if(e.kind==='rect') number(r,'radius','圆角 · 点',0,100);
      if(e.fill) selectBox(row(),'fill','填充',{none:'透明',white:'白色',black:'黑色'});
      if(e.kind==='line') button(row(),'arrow','箭头',()=>change(()=>{e.arrow=!e.arrow;
        if(e.arrow) {const dim=e.turn%2?'w':'h';e[dim]=Math.max(e[dim],22);D.fit(e,doc);}
      }),e.arrow);
      if(e.kind==='table') {const layout=row(); number(layout,'rows','行数',1,16);number(layout,'cols','列数',1,16);}
      hint(e.kind==='table'?'添加文字或字段放入表格。可先锁定表格，避免误移。':'8 点 = 1 mm。长横线或边框建议用错列线，减少单行发热。');
    }
    button(row(),'arrange','位置、尺寸与图层顺序  ›',()=>mode('move'));
  };
})();
