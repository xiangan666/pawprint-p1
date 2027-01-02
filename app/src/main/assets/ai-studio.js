/* Explicit on-device tools. These use the real editor model and rasterizer,
 * not screenshots of generated mockups. They never send a bridge request. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id),D=PawDesign,clip=PawExchange.clip;
  window.PawAiStudio=({boards,make,borderConfig,icon,chat,toast,format,canEdit,propose,added,mode})=>{
    const {pop,action,caption}=chat,{button}=format;
    const active=()=>boards.list().find(b=>b.id===boards.id());
    function draw(b) {const c=make('canvas','');PawBorders.preview(c,borderConfig(b.cfg));return c;}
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
      body.append(caption(`按 ${b.cfg.w} × ${b.cfg.h} mm 预览实际印区。外框上下各留至少 1 mm，添加时不覆盖原稿。`));
      const gallery=make('div','style-gallery'),status=caption('');let selected=0,choices=[],stamp;
      const apply=action('添加为新画布','plus',()=>{
        if(!inputs[0].value.trim()) return toast('请填写主标题');
        if(stamp!==PawBorders.signature(borderConfig(active().cfg))) return toast('打印设置已改变，请重新打样');
        if(!choices[selected]?.design) return;
        try {boards.addLayout(choices[selected].design,version);chat.hide();added();}catch(e){toast(e.message);}
      },'ai-solid wide');body.append(gallery,status,apply);
      function select(n) {
        selected=n;
        for(const [i,x] of Array.from(gallery.children).entries()) x.setAttribute('aria-pressed',i===n);
        apply.disabled=!inputs[0].value.trim()||!choices[n].design;
        status.textContent=choices[n].error||'';status.hidden=!status.textContent;
      }
      function update() {
        const cfg=borderConfig(b.cfg),top=inputs[0].value.trim(),sub=inputs[1].value.trim();
        stamp=PawBorders.signature(cfg);
        gallery.replaceChildren();choices=[];
        ['留白','票根','黑标'].forEach((style,n)=>{
          const tile=make('button','');
          try {
            const design=PawBorders.layout(`${top||'主标题'}\n${sub}`,cfg,['plain','ticket','black'][n]);
            tile.append(draw({cfg:{...b.cfg,design}}));choices.push({design});
          } catch(e) {tile.append(make('small','','需调整'));choices.push({error:e.message});}
          tile.append(make('span','',style));tile.onclick=()=>select(n);gallery.append(tile);
        });
        select(selected);
      }
      inputs.forEach(input=>input.oninput=update);update();
    }
    function compare(source,after) {
      const card=make('div','ai-comparison'),name=source.name;
      const base=draw(source),next=make('canvas',''),report=PawBorders.preview(next,{...borderConfig(source.cfg),design:after.design});
      const head=make('strong','',name);head.append(make('small','',`${source.cfg.w} × ${source.cfg.h} mm`));card.append(head);
      for(const [canvas,label] of [[base,'原稿'],[next,'修改后']]) {
        const b=button(name+' · '+label,null,()=>{
          const body=pop(name+' · '+label),big=make('canvas','zoom-label');big.width=canvas.width;big.height=canvas.height;
          big.getContext('2d').drawImage(canvas,0,0);body.append(big);
        },'compare-tile');b.append(canvas,make('small','',label));card.append(b);
      }
      if(report.error||report.borderRisk||report.warning) card.append(make('strong','warn',report.error||report.borderRisk||report.warning));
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
