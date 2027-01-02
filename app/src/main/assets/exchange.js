/* Stage each template (including all its pages) until the user confirms. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id),P=PawPortable;
  const clip=(s,n)=>s.slice(0,n).replace(/[\ud800-\udbff]$/,'');
  function names(list) {
    const used=new Set(list.map(e=>e.name)),next=new Map();
    return value=>{
      const base=clip(value,30);let name=base,n=next.get(base)||2;
      while(used.has(name)) {
        const suffix=' '+n++;name=clip(base,30-suffix.length)+suffix;
      }
      next.set(base,n);used.add(name);return name;
    };
  }
  function pager(id,list,page,go,size=8) {
    const target=$(id),pages=Math.max(1,Math.ceil(list.length/size));
    page=Math.min(page,pages-1);target.replaceChildren();target.hidden=pages===1;
    if(pages>1) {
      function button(label,index) {
        const b=document.createElement('button');b.textContent=label;b.disabled=index<0||index>=pages;
        b.onclick=()=>go(index);return b;
      }
      target.append(button('上一页',page-1),`${page+1} / ${pages} · ${list.length} 项`,button('下一页',page+1));
    }
    return list.slice(page*size,(page+1)*size);
  }
  function exchange({native,post,toast,make,showSheet,confirmAction,promptDesign,ready,library,load,commit}) {
    let seq=Date.now(),task=null;
    function exportFile(name,build) {
      if(task) return toast('请先结束上一次文件操作');
      if(!name) return toast('请填写模板名称');
      confirmAction('导出可编辑模板',`将「${name}」保存为 .paw.json 文件，包含各页名称、文字、码内容、图片缩略图、隐藏图层及模板内的打印参数。分享前请核对。`,'选择位置',()=>{
        try {
          const content=build();
          if(native) {
            const request=++seq,msg=JSON.stringify({action:'exportTemplate',request,name,content});
            if(msg.length>16*1024*1024) throw Error('内容较大，请减少图片或分批导出');
            task={request,writing:true};native.post(msg);
          } else {
            const a=make('a','');a.download=name+'.paw.json';
            a.href=URL.createObjectURL(new Blob([content],{type:'application/json'}));a.click();
            setTimeout(()=>URL.revokeObjectURL(a.href),30000);
          }
        } catch(error) {task=null;toast(error.message||'导出失败，请检查模板');}
      });
    }
    function preview(id,item) {
      const cfg=P.cover(item),{design}=cfg;
      const info=PawLabel.render($(id),{},{template:'custom',design,w:design.w,h:design.h,light:!!cfg.light});
      const details=item.pages?`${item.pages.length} 张画布（含打印参数）：`+item.pages.map(({name,cfg})=>`${name} ${cfg.w} × ${cfg.h} mm`).join('、'):
        `${design.w} × ${design.h} mm · ${design.items.length} 个元素`;
      return details+(info.error||info.warning?' · '+(info.error||info.warning):'');
    }
    function clearReview() {
      $('importAll').onclick=$('importSubmit').onclick=null;
      $('importList').replaceChildren();$('importPages').replaceChildren();
      $('invalidFiles').querySelector('pre').textContent='';$('batchPreview').width=1;
      $('batchInfo').textContent='';
    }
    function review({entries,errors,files}) {
      const unique=names(library());let copies=0;
      for(const item of entries) {
        const suggestion=unique(item.name);item.copy=suggestion!==item.name?item.name:'';item.name=suggestion;
        if(item.copy) copies++;
      }
      if(files===1&&entries.length===1&&!errors.length) {
        const {name,copy}=entries[0];
        promptDesign({name,heading:'预览导入的模板',preview:true,submit:'导入模板',
          help:preview('importPreview',entries[0])+'。'+(copy?`「${copy}」已重名，将另存一份。`:'')+'只加入我的模板，不替换画布。',
          accept:chosen=>{
            if(library().some(t=>t.name===chosen)) return toast('已有同名模板，请更换名称');
            commit([{...entries[0],name:chosen}]);
          }});
        return;
      }
      const failed=$('invalidFiles');failed.hidden=!errors.length;failed.open=!entries.length;
      failed.querySelector('summary').textContent=`未通过的文件 ${errors.length} 个 · 查看原因`;
      failed.querySelector('pre').textContent=errors.join('\n');
      $('batchHelp').textContent=`${files} 个文件 · 可导入 ${entries.length} 个模板 · ${copies} 个重名副本。`+
        (entries.length?'点名称预览，勾选后确认。不会替换已有模板或画布。':'未保存任何模板。');
      $('batchPreview').hidden=$('batchInfo').hidden=$('importAll').parentElement.hidden=$('importSubmit').hidden=!entries.length;
      const selected=new Set(entries);
      function count() {
        $('importSubmit').disabled=!selected.size;
        $('importAll').textContent=selected.size===entries.length?'全不选':'全选';
        $('importCount').textContent=`已选 ${selected.size} / ${entries.length}`;
      }
      let page=0;
      function show(index) {
        page=index;
        const rows=pager('importPages',entries,index,i=>{show(i);$('batchPreview').scrollIntoView({block:'center'});});
        const list=$('importList');list.replaceChildren();
        for(const item of rows) {
          const row=make('div','import-row'),b=make('button','',item.name+(item.pages?` · ${item.pages.length} 张`:'')+(item.copy?' · 重名副本':''));
          const box=make('input','');box.type='checkbox';box.checked=selected.has(item);box.setAttribute('aria-label','导入 '+item.name);
          box.onchange=()=>{if(box.checked) selected.add(item);else selected.delete(item);count();};
          b.onclick=()=>{
            for(const btn of list.querySelectorAll('button')) btn.setAttribute('aria-pressed',String(b===btn));
            $('batchInfo').textContent=(item.copy?item.copy+' → ':'')+item.name+' · '+preview('batchPreview',item);
          };
          row.append(box,b);list.append(row);
        }
        list.querySelector('button')?.click();count();
      }
      $('importAll').onclick=()=>{
        if(selected.size===entries.length) selected.clear();else entries.forEach(item=>selected.add(item));
        show(page);
      };
      $('importSubmit').onclick=()=>{if(selected.size) commit(entries.filter(item=>selected.has(item)));};
      show(0);showSheet('batchForm','预览导入');
    }
    function reply(evt) {
      if(!task||task.request!==evt.request) return;
      const current=task;
      if(!evt.more) task=null;
      if(current.writing) return toast(evt.error||'可编辑模板已导出');
      if(!ready()||current.abandoned) {current.abandoned=true;return;}
      current.files++;
      if(current.files===1&&!evt.more&&evt.error&&!evt.name) return toast(evt.error);
      try {
        if(evt.error) throw Error(evt.error);
        if(typeof evt.content!=='string') throw Error('模板文件为空');
        const size=P.bytes(evt.content);
        if(size+current.size>2*P.limit) throw Error('本次导入超过 24 MiB，请分批选择');
        const records=P.decodeMany(evt.content,current);
        current.size+=size;records.forEach(entry=>current.entries.push(entry));
      } catch (err) {
        const name=String(evt.name||`文件 ${current.files}`).replace(/[\x00-\x1f]/g,' ');
        current.errors.push(`${name}：${err.message}`);
      }
      if(!evt.more) review(current);
    }
    function begin() {
      task={request:++seq,files:0,entries:[],errors:[],size:0};return task.request;
    }
    $('importTemplate').onclick=()=>{
      if(task) return toast('请先结束上一次文件操作');
      if(native) post('importTemplate',{request:begin()});
      else { $('templateFile').value='';$('templateFile').click(); }
    };
    $('templateFile').onchange=async()=>{
      const files=Array.from($('templateFile').files);if(!files.length||task) return;
      const request=begin();
      for(const [i,file] of files.entries()) {
        const evt={request,name:file.name,more:i+1<files.length};
        if(file.size>P.limit) evt.error='单个文件不能超过 12 MiB';
        else try {evt.content=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());}
        catch (_) {evt.error='无法读取，请选择 UTF-8 文件';}
        reply(evt);
      }
      $('templateFile').value='';
    };
    return {reply,clearReview,busy:()=>!!task,leave:()=>{if(task&&!task.writing) task.abandoned=true;},
      single:item=>exportFile(item.name,()=>P.encodeTemplate(item)),
      batch:refs=>exportFile(`爪印模板包-${refs.length}份`,()=>P.encodeMany(refs,load))};
  }
  window.PawExchange={exchange,names,pager,clip};
})();
