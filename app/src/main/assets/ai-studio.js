/* Explicit on-device tools. These use the real editor model and rasterizer,
 * not screenshots of generated mockups. They never send a bridge request. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id),D=PawDesign,clip=PawExchange.clip;
  window.PawAiStudio=({boards,make,render,icon,chat,toast,format,canEdit,propose,added,mode})=>{
    const {pop,action,caption}=chat,{button}=format;
    const active=()=>boards.list().find(b=>b.id===boards.id());
    function draw(b) {const c=make('canvas','');render(c,b.cfg);return c;}
    function card() {
      const b=active(),box=$('aiBoardCard');box.replaceChildren();
      const chip=make('button','board-link'),desc=make('span',''),has=b.cfg.design.items.length;
      const sample=has?draw(b):icon('label-art');
      desc.append(make('b','',chat.current().studio?(has?'直接改字':'快速打样'):'打开标签工坊'),
        make('small','',`${b.name}  ·  ${b.cfg.w} × ${b.cfg.h} mm  ·  ${has} 层`));
      chip.append(sample,desc,icon('next'));chip.onclick=()=>{
        if(!canEdit()) return;
        if(!chat.current().studio) mode(true);
        else if(has) edit();else layout();
      };box.append(chip);
    }
    function edit() {
      if(!canEdit()) return toast('请先处理当前请求');
      const b=active(),version=boards.version(),rows=[{id:b.id,name:b.name,design:D.copy(b.cfg.design)}];
      const body=pop('直接改字 · 本机'),form=make('div','local-form'),fields=new Map(),inputRows=[];
      body.append(caption(`${b.name} · 以下修改不调用模型。共享字段会同步到同名图层，先预览再应用。`),form);
      rows[0].design.items.forEach((e,i)=>{
        if(!['text','qr','bar'].includes(e.kind)||e.bind&&fields.has(e.bind)) return;
        const group=rows[0].design.items.filter(v=>v===e||e.bind&&v.bind===e.bind);
        if(e.bind) fields.set(e.bind,true);
        const label=make('label','',e.bind?`共享 · ${e.bind}（${group.length} 层）`:`第 ${i+1} 层 · ${D.kinds[e.kind]}`);
        const input=make('textarea','ai-textarea');input.rows=2;input.maxLength=320;input.value=e.value;
        input.disabled=group.some(v=>v.locked||v.hidden);
        if(input.disabled) label.append(' · 请先解锁并显示');
        label.append(input);form.append(label);inputRows.push({input,e,i});
      });
      if(!inputRows.length) body.append(caption('当前画布没有文字或码。可以先打样生成一张新标签。'),action('快速打样','label-art',()=>layout()));
      else body.append(action('预览改字效果','expand',()=>{
        const ops=inputRows.filter(r=>r.input.value!==r.e.value).map(({input,i})=>({op:'set',board:b.id,id:`${b.id}:e${i+1}`,props:{value:input.value}}));
        if(!ops.length) return toast('还没有修改文字');
        try {
          const result=PawAiOps.apply(rows,JSON.stringify({ops}));
          propose({version,rows,chosen:[b],direct:false,local:true},result);
        } catch(e) {toast(e.message);}
      },'ai-solid wide'));
    }
    function layout(text='') {
      if(!canEdit()) return toast('请先处理当前请求');
      const b=active(),version=boards.version(),body=pop('快速打样 · 本机'),lines=text.split('\n').map(s=>s.trim().replace(/^[#>* -]+/,'' )).filter(Boolean);
      const inputs=['主标题','副标题（可选）'].map((title,i)=>{
        const label=make('label','',title),input=make('input','');input.maxLength=i?64:36;
        input.value=clip(lines[i]??(text?'':['山野来信','手冲咖啡  /  100 g'][i]),input.maxLength);label.append(input);body.append(label);return input;
      });
      body.append(caption(`按 ${b.cfg.w} × ${b.cfg.h} mm 新建可编辑画布，不覆盖原稿。点选排版，再点底部按钮。`));
      const gallery=make('div','style-gallery');let selected=0,choices=[];
      const apply=action('添加为新画布','plus',()=>{
        if(!inputs[0].value.trim()) return toast('请填写主标题');
        try {boards.addLayout(choices[selected],version);chat.hide();added();}catch(e){toast(e.message);}
      },'ai-solid wide');body.append(gallery,apply);
      function update() {
        const {w,h}=b.cfg,W=w*8,H=h*8,top=inputs[0].value.trim(),sub=inputs[1].value.trim();
        gallery.replaceChildren();choices=[];
        ['留白','票根','黑标'].forEach((style,n)=>{
          const d=D.blank(w,h),push=(kind,p)=>d.items.push(D.element(d,kind,p)),width=W-36;
          const height=Math.round(H*(sub?.38:.55)),y=Math.round((H-height)/2-(sub?H*.11:0));
          if(n===1) {
            push('rect',{x:7,y:7,w:W-14,h:H-14,radius:14,stroke:2});
            if(sub) push('line',{x:16,y:y+height+1,w:W-32,h:3,stroke:2,style:'dash'});
          }
          push('text',{x:18,y,w:width,h:height,value:top||'主标题',bold:true,face:n===1?'serif':'sans',reverse:n===2,size:Math.round(Math.min(height*.85,width/Math.max(1,top.length)))});
          if(sub) push('text',{x:18,y:y+height+8,w:width,h:Math.round(H*.19),value:sub,bold:false,face:n===2?'mono':'sans',size:Math.round(Math.min(H*.145,width/sub.length))});
          choices.push(d);const tile=make('button','');tile.append(draw({cfg:{...b.cfg,design:d}}),make('span','',style));
          tile.setAttribute('aria-pressed',n===selected);tile.onclick=()=>{selected=n;for(const x of gallery.children) x.setAttribute('aria-pressed',x===tile);};gallery.append(tile);
        });
        apply.disabled=!top;
      }
      inputs.forEach(input=>input.oninput=update);update();
    }
    function compare(source,after) {
      const card=make('div','ai-comparison'),name=source.name;
      const base=draw(source),next=make('canvas',''),report=render(next,{...source.cfg,design:after.design});
      const head=make('strong','',name);head.append(make('small','',`${source.cfg.w} × ${source.cfg.h} mm`));card.append(head);
      for(const [canvas,label] of [[base,'原稿'],[next,'修改后']]) {
        const b=button(name+' · '+label,null,()=>{
          const body=pop(name+' · '+label),big=make('canvas','zoom-label');big.width=canvas.width;big.height=canvas.height;
          big.getContext('2d').drawImage(canvas,0,0);body.append(big);
        },'compare-tile');b.append(canvas,make('small','',label));card.append(b);
      }
      if(report.error||report.warning) card.append(make('strong','warn',report.error||report.warning));
      return card;
    }
    function targets(rows,focus) {
      const list=$('aiTargetList');list.replaceChildren();
      const b=rows.length===1?rows[0]:null;
      if(!b?.cfg.design.items.length) return;
      list.append(make('strong','','点名图层 · 可多选'),caption('作为修改重点；仍发送这张画布的完整图层。'));
      const grid=make('div','layer-picks');
      b.cfg.design.items.forEach((e,i)=>{
        const id=`${b.id}:e${i+1}`,name=D.describe(e),tag=make('button','',`${i+1} · ${name}`);
        tag.setAttribute('aria-pressed',focus.has(id));tag.onclick=()=>{
          if(focus.has(id)) focus.delete(id);else focus.add(id);tag.setAttribute('aria-pressed',focus.has(id));
        };grid.append(tag);
      });list.append(grid);
    }
    return {draw,edit,layout,card,compare,targets};
  };
})();
