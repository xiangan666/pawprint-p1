/* Saved pages and the edit session never share mutable config objects. Document
 * edits replace designs; the designer owns its own mutable copy. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id),D=PawDesign;
  const clone=b=>({...b,cfg:{...b.cfg,design:D.copy(b.cfg.design)}});
  const limit=12;
  const paperKeys='light density speed standardDensity standardSpeed lightDensity lightSpeed qualityVersion gap100 shiftDots contentScale offsetX offsetY alignedWith'.split(' ');
  window.PawBoards=({initial,config,get,activate,save,toast,make,showSheet,closeSheet,confirmAction,archive,render})=>{
    let committed=initial.boards?.map(b=>({...b,cfg:config(b.cfg)}))||[{id:'b1',name:'画布 1',cfg:get()}];
    let printId=initial.printId||'b1',activeId=printId,pages=committed.map(clone),dirty=new Set(),clipboard,history,future,serial=Date.now(),revision=0;
    const current=()=>pages.find(b=>b.id===activeId);
    const sync=()=>{current().cfg=get();};
    const stored=id=>committed.find(b=>b.id===id);
    const pending=()=>dirty.size>0;
    const printable=()=>activeId===printId&&!dirty.has(activeId);
    const list=()=>{sync();return pages;};
    function state(boards=committed,id=printId) {
      return {boards,printId:id,cfg:boards.find(b=>b.id===id).cfg};
    }
    // Settings are independently committed, never along with draft contents.
    function settingsState() {
      const row=stored(activeId),cfg=get();
      if(!row||row.cfg.w!==cfg.w||row.cfg.h!==cfg.h) return state();
      const next={...row.cfg};for(const key of paperKeys) next[key]=cfg[key];
      return state(committed.map(b=>b===row?{...b,cfg:next}:b));
    }
    function accept(state) {committed=state.boards;printId=state.printId;}
    function refresh() {
      const tabs=$('boardTabs');tabs.replaceChildren();
      $('boardCount').textContent=pages.length;
      for(const b of pages) {
        const button=make('button','',b.name);button.dataset.board=b.id;
        button.setAttribute('aria-pressed',b.id===activeId);button.title=b.name;
        button.onclick=()=>select(b.id);tabs.append(button);
      }
      const now=tabs.querySelector('[aria-pressed=true]');tabs.scrollLeft=now.offsetLeft-tabs.offsetLeft-(tabs.clientWidth-now.clientWidth)/2;
      const choices=committed.map(b=>new Option(b.name,b.id,false,b.id===printId));
      if(activeId!==printId) {
        const missing=new Option(`${current().name} · 需保存`,'',false,true);missing.disabled=true;
        choices.forEach(o=>o.selected=false);choices.unshift(missing);
      }
      $('printBoard').replaceChildren(...choices);
      $('pasteBoard').disabled=!clipboard;
      mark();
    }
    function mark() {
      $('draftNotice').hidden=printable()&&!pending();$('save').classList.toggle('dirty',pending());
      $('draftNotice').textContent=printable()?'其他画布有未保存的修改 · 返回编辑':'当前画布未保存 · 返回编辑并保存';
      for(const button of $('boardTabs').children) button.classList.toggle('dirty',dirty.has(button.dataset.board));
      $('aiUndo').hidden=!history;
    }
    function touch(ids=[activeId]) {
      sync();revision++;history=future=null;ids.forEach(id=>dirty.add(id));mark();
    }
    function select(id,force=false) {
      if(!pages.some(b=>b.id===id)) return false;
      if(!force&&activeId===id) return true;
      if(!force) sync();
      activeId=id;revision++;
      if(stored(id)&&id!==printId) {
        const data=state(committed,id);
        if(save(data)) accept(data);
      }
      activate(current().cfg);sync();refresh();return true;
    }
    function commit() {
      sync();const data=state(pages.map(clone),activeId);
      if(!save(data)) return false;
      accept(data);dirty.clear();history=future=null;revision++;refresh();return true;
    }
    function drawPreview(b) {
      const c=make('canvas','board-sample');render(c,b.cfg);return c;
    }
    function review() {
      sync();const before=revision;
      const items=pages.filter(b=>dirty.has(b.id)),removed=committed.filter(b=>!pages.some(p=>p.id===b.id));
      const summary=$('saveSummary');summary.replaceChildren();
      for(const b of items) {
        const row=make('div','board-row');row.append(drawPreview(b),make('strong','',b.name),make('small','',`${b.cfg.w} × ${b.cfg.h} mm`));summary.append(row);
      }
      for(const b of removed) summary.append(make('p','remove-note','将删除：'+b.name));
      $('saveQuestion').textContent=pending()?`保存 ${items.length} 张画布${removed.length?'，删除 '+removed.length+' 张':''}？打印页将显示「${current().name}」。`:'画布已保存。';
      $('saveConfirm').disabled=!pending();$('saveConfirm').onclick=()=>{
        if(before!==revision) {toast('编辑稿已改变，请重新确认');return review();}
        if(commit()) {closeSheet();toast('已保存，打印预览已更新');}
      };
      showSheet('workspaceSave','保存画布');
    }
    function discard() {
      pages=committed.map(clone);dirty.clear();history=future=null;select(printId,true);
    }
    function add(source,layout) {
      if(pages.length>=limit) return toast('最多 12 张画布');
      sync();const base=source?.cfg||get();
      const name=PawExchange.names(pages)(source?PawExchange.clip(source.name,26)+' 副本':`画布 ${pages.length+1}`);
      let id;do {id='b'+(++serial).toString(36);} while(stored(id)||pages.some(b=>b.id===id));
      const design=layout|| (source?D.copy(base.design):D.blank(base.w,base.h));
      pages.push({id,name,cfg:{...base,design,designId:'',recordId:'',loose:!!source||!!layout}});
      touch([id]);select(id,true);return id;
    }
    function move(id,position) {
      const i=pages.findIndex(b=>b.id===id);
      if(i<0||!Number.isInteger(position)||position<1||position>pages.length) throw Error('页码不在范围内');
      if(i===position-1) return;
      pages.splice(position-1,0,pages.splice(i,1)[0]);touch(pages.map(b=>b.id));refresh();
    }
    function operate(kind,id,value) {
      sync();const b=pages.find(p=>p.id===id);
      if(!b&&kind!=='new'&&kind!=='paste') throw Error('找不到该画布');
      if(kind==='copy') {clipboard=clone(b);refresh();return;}
      const prev={pages:pages.map(clone),dirty:new Set(dirty),activeId};
      if(['new','duplicate','paste'].includes(kind)) {
        if(pages.length===limit) throw Error('最多 12 张画布');
        if(kind==='paste'&&!clipboard) throw Error('请先复制画布');
        add(kind==='paste'?clipboard:kind==='duplicate'?b:null);
      } else if(kind==='rename') {
        if(typeof value!=='string'||!value.trim()||value.length>30||/[\x00-\x1f]/.test(value)||pages.some(p=>p!==b&&p.name===value.trim())) throw Error('请填写不重复的画布名称');
        b.name=value.trim();touch([id]);refresh();
      } else if(kind==='move') move(id,value);
      else if(kind==='remove') {
        if(pages.length===1) throw Error('至少保留一张画布');
        pages=pages.filter(p=>p!==b);touchAfterRemove(id);
        if(id===activeId) select(pages[0].id,true);else refresh();
      } else if(kind==='resize') {
        const {w,h}=value;
        if(!Number.isInteger(w)||!Number.isInteger(h)||w<30||w>48||h<20||h>60) throw Error('纸张范围：宽 30–48、高 20–60 mm');
        b.cfg={...b.cfg,w,h,design:D.resize(b.cfg.design,w,h),loose:true,offsetX:0,offsetY:0,shiftDots:0,alignedWith:''};
        if(id===activeId) activate(b.cfg);
        touch([id]);refresh();
      } else throw Error('未识别的画布操作');
      history=prev;future=null;mark();
    }
    function manage() {
      sync();const list=$('boardList');list.replaceChildren();
      for(const b of pages) {
        const row=make('div','board-row'),use=make('button','board-thumb'),name=make('input',''),remove=make('button','remove-note','删除');
        use.append(drawPreview(b));use.title='切换到 '+b.name;use.setAttribute('aria-label',use.title);
        use.setAttribute('aria-pressed',activeId===b.id);use.onclick=()=>{closeSheet();select(b.id);};
        name.value=b.name;name.maxLength=30;name.setAttribute('aria-label','重命名 '+b.name);
        name.onchange=()=>{
          const text=name.value.trim();name.value=b.name;
          if(text===b.name) return;
          if(!text||pages.some(p=>p.name===text)) return toast('请填写不重复的画布名称');
          b.name=name.value=text;touch([b.id]);refresh();
        };
        remove.disabled=pages.length<2;remove.onclick=()=>confirmAction('移除画布',`移除「${b.name}」及本次修改？保存后才从打印页删除。`,'移除',()=>{
          sync();pages=pages.filter(p=>p!==b);touchAfterRemove(b.id);
          if(activeId===b.id) select(pages[0].id,true);else refresh();
        },manage);
        const pos=pages.indexOf(b)+1,arrows=make('div','move-page');
        for(const n of [-1,1]) {
          const button=make('button','',n===1?'↓':'↑');button.disabled=pos+n<1||pos+n>pages.length;
          button.setAttribute('aria-label',(n===1?'下移':'上移')+b.name);
          button.onclick=()=>{const top=document.querySelector('.sheet').scrollTop;move(b.id,pos+n);manage();document.querySelector('.sheet').scrollTop=top;};arrows.append(button);
        }
        row.append(make('small','',String(pos)),use,name,arrows,remove);list.append(row);
      }
      $('revertBoards').disabled=!pending();showSheet('boardPanel',`管理画布 · ${pages.length} / ${limit}`);
    }
    function touchAfterRemove(id) {
      revision++;history=future=null;if(stored(id)) dirty.add(id);else dirty.delete(id);
    }
    // Fresh IDs prevent page selection and paper adjustments in a working copy
    // from updating any of the previously committed pages before Save.
    function applyTemplate(item,version) {
      if(version!==revision||!PawPortable.validPages(item.pages)) return false;
      const next=item.pages.map(({name,cfg})=>{
        let id;do {id='b'+(++serial).toString(36);} while(stored(id)||pages.some(p=>p.id===id));
        return {id,name,cfg:config({...cfg,designId:item.id,recordId:'',loose:false})};
      });
      pages=next;dirty=new Set(next.map(p=>p.id));history=future=null;
      return select(next[0].id,true);
    }
    function applyAI(boards,version) {
      if(version!==revision) return false;
      sync();const prev={pages:pages.map(clone),dirty:new Set(dirty)};
      const changes=new Map(boards.map(b=>[b.id,b.design]));
      pages=pages.map(b=>changes.has(b.id)?{...b,cfg:{...b.cfg,design:D.copy(changes.get(b.id)),loose:true}}:b);
      for(const id of changes.keys()) dirty.add(id);
      history=prev;future=null;revision++;if(changes.has(activeId)) activate(current().cfg);refresh();return true;
    }
    function addLayout(design,version) {
      const next=D.restore(design);
      if(!next||version!==revision||next.w!==get().w||next.h!==get().h) throw Error('画布已变更，请重新打样');
      if(pages.length>=limit) throw Error('已达 12 张画布上限');
      sync();const prev={pages:pages.map(clone),dirty:new Set(dirty),activeId};
      add(null,next);history=prev;mark();
    }
    // Only one alternate snapshot. Layer-only edits must preserve current
    // paper settings and selection; structural edits also restore the page.
    function travel(redo) {
      const before=redo?future:history;
      if(!before) return false;
      sync();const reverse={pages:pages.map(clone),dirty:new Set(dirty)};
      if(before.activeId) {
        reverse.activeId=activeId;
        pages=before.pages;activeId=before.activeId;
        if(stored(activeId)&&printId!==activeId) {const next=state(committed,activeId);if(save(next)) accept(next);}
      } else pages=pages.map((b,i)=>({...b,cfg:{...b.cfg,design:before.pages[i].cfg.design,loose:before.pages[i].cfg.loose}}));
      dirty=before.dirty;history=redo?reverse:null;future=redo?null:reverse;
      revision++;activate(current().cfg);refresh();return true;
    }
    const undoAI=()=>travel(false),redoAI=()=>travel(true);
    $('save').onclick=review;$('saveCancel').onclick=closeSheet;
    $('fileBoard').onclick=$('saveToShelf').onclick=()=>archive(false);
    $('fileTemplate').onclick=$('saveToTemplates').onclick=()=>archive(true);
    $('manageBoards').onclick=manage;
    $('newLabel').onclick=()=>add();$('appendBoard').onclick=()=>{closeSheet();add();};
    $('duplicateBoard').onclick=()=>{sync();closeSheet();add(current());};
    $('copyBoard').onclick=()=>{sync();clipboard=clone(current());$('pasteBoard').disabled=false;toast('已复制「'+clipboard.name+'」');};
    $('pasteBoard').onclick=()=>{if(clipboard) add(clipboard);};
    $('revertBoards').onclick=()=>confirmAction('放弃全部修改','将恢复所有已保存画布，未保存的新画布也会被移除。','放弃修改',discard,manage);
    function preview(id) {
      if(!stored(id)) return false;
      if(id!==printId) {
        const data=state(committed,id);
        if(!save(data)) {refresh();return false;}
        accept(data);
      }
      // A restored template or pending deletion may have no matching draft.
      select(id);refresh();return true;
    }
    $('printBoard').onchange=()=>preview($('printBoard').value);
    refresh();
    return {list,state,settingsState,accept,pending,printable,touch,review,commit,discard,select,preview,applyAI,addLayout,undoAI,refresh,applyTemplate,
      operate,version:()=>revision,id:()=>activeId,printed:()=>stored(printId),dirty:()=>dirty.has(activeId),canUndo:()=>!!history,redoAI,canRedo:()=>!!future};
  };
})();
