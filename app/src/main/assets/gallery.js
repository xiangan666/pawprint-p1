/* The template shelf and the parts picker use exactly the same catalogue and
 * paper-specific layer factory. Neither browsing nor sampling edits a draft. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id),D=PawDesign,P=PawPresets;
  const featured=['meow','away','relic','lucky','savegame','hug','message','biscuit','catpost','moonbun','campcard','party'];
  const themes=['全部',...new Set(P.catalog.map(t=>t.theme))];
  const ordered=[...featured.map(id=>P.catalog.find(t=>t.id===id)),...P.catalog.filter(t=>!featured.includes(t.id))];
  const index=new Map();
  function caption(e) {
    if(e.kind==='line'&&e.style==='dash') return '虚线 · 撕线';
    if(e.kind==='line'&&e.style==='dot') return '点线';
    if(e.kind==='rect'&&e.fill==='none') return e.radius?'圆角边框':'矩形边框';
    if(e.kind==='bar') return '条形码 · '+e.value;
    if(e.kind==='qr') return '二维码 · '+e.value;
    return D.describe(e);
  }
  function keywords(story,{w,h}) {
    // Some decorations only appear on one orientation (e.g. the oracle star).
    const cached=index.get(story.id);
    if(!cached||cached.w!==w||cached.h!==h) {
      const words=[story.name,story.theme,story.tags];
      for(const e of P.make(story.id,w,h).items) {
        words.push(caption(e),e.value,e.bind,D.kinds[e.kind]);
        if(e.kind==='bar') words.push('条码','Code 128');
        if(e.kind==='qr') words.push('扫码','QR');
        if(e.reverse) words.push('反白');
      }
      index.set(story.id,{w,h,text:words.join(' ').toLowerCase()});
    }
    return index.get(story.id).text;
  }
  window.PawGallery=({make,icon,draw,getCfg,showSheet,applyDesign,insert})=>{
    function browser(host,parts) {
      const prefix=parts?'parts':'story';
      const search=make('input',''),lucky=make('button','draw-story','抽一张');
      search.type='search';search.id=prefix+'Search';search.placeholder='搜模板、插画或文字';
      search.setAttribute('aria-label',parts?'搜索可拆模板':'搜索内置模板');
      lucky.id=prefix+'Lucky';lucky.prepend(icon('star'));
      const row=make('div','story-search'),filters=make('div','story-themes'),info=make('div','story-count');
      const summary=make('span',''),clear=make('button','','清除筛选');summary.setAttribute('role','status');
      const grid=make('div','templates'),pages=make('div','pager');
      grid.id=parts?'partTemplates':'templates';pages.id=prefix+'Pages';
      filters.setAttribute('role','group');filters.setAttribute('aria-label','模板分类');
      row.append(search,lucky);info.append(summary,clear);host.append(row,filters,info,grid,pages);
      let theme='全部',page=0,matches=[],previous;
      for(const name of themes) {
        const b=make('button','',name);b.dataset.theme=name;filters.append(b);
        b.onclick=()=>{theme=name;page=0;render();};
      }
      function show(story) {
        previous=story;
        const cfg=getCfg(),design=P.make(story.id,cfg.w,cfg.h);
        if(parts) return takeApart(story,design);
        const r=draw($('storyPaper'),{...cfg,design});
        const tips=r.error||r.warning||'';
        $('storySummary').textContent=`${story.theme} · ${cfg.w} × ${cfg.h} mm · ${design.items.length} 个可编辑元素`+(tips?' · '+tips:'');
        $('takeApart').onclick=()=>takeApart(story,design);
        $('useStory').onclick=()=>applyDesign(design);
        $('anotherStory').hidden=matches.length<2;$('anotherStory').onclick=random;
        showSheet('storyPreview',story.name);
      }
      function random() {
        const pool=matches.length>1?matches.filter(t=>t!==previous):matches;
        if(pool.length) show(pool[Math.floor(Math.random()*pool.length)]);
      }
      function render() {
        const terms=search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const cfg=getCfg();
        matches=ordered.filter(t=>(theme==='全部'||t.theme===theme)&&terms.every(word=>keywords(t,cfg).includes(word)));
        for(const b of filters.children) b.setAttribute('aria-pressed',String(b.dataset.theme===theme));
        lucky.disabled=!matches.length;clear.hidden=theme==='全部'&&!terms.length;
        summary.textContent=`${matches.length} 款 · ${cfg.w} × ${cfg.h} mm`+(clear.hidden?(parts?' · 点开选元素':' · 点开预览'):'');
        grid.replaceChildren();
        const rows=PawExchange.pager(pages.id,matches,page,i=>{page=i;render();host.parentElement.scrollTop=0;},12);
        if(!rows.length) grid.append(make('p','empty','没有找到这款模板，换个关键词或清除筛选试试。'));
        for(const story of rows) {
          const {id,name,theme}=story;
          const btn=make('button',''),thumb=make('canvas','');btn.dataset.template=id;
          btn.dataset.tint=themes.indexOf(theme)%5;
          const design=P.make(id,cfg.w,cfg.h);
          if(parts) paper(thumb,design,design.items);else draw(thumb,{...cfg,design});
          btn.append(thumb,make('span','',name));btn.onclick=()=>show(story);grid.append(btn);
        }
      }
      search.oninput=()=>{page=0;render();};
      search.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing) search.blur();};
      clear.onclick=()=>{theme='全部';search.value='';page=0;render();};
      lucky.onclick=random;
      return render;
    }
    // Use canvas coordinates, before printer calibration, for element previews.
    function paper(canvas,design,items) {
      const {w,h}=design;
      PawLabel.render(canvas,{},{template:'custom',design:{...design,items},w,h,light:getCfg().light});
    }
    function takeApart(story,design) {
      const {items}=design,selected=new Set(),tiles=[],toggles=[];
      const scratch=make('canvas',''),list=$('partsList');list.replaceChildren();
      $('partTitle').textContent=story.name;
      const decor=e=>!['icon','text','qr','bar'].includes(e.kind);
      const selection=()=>items.filter(e=>selected.has(e)); // not the order of taps
      function refresh() {
        for(const [e,b] of tiles) b.setAttribute('aria-pressed',String(selected.has(e)));
        for(const [group,b] of toggles) b.textContent=group.every(e=>selected.has(e))?'取消这组':'选这组';
        $('partCount').textContent=selected.size?`已选 ${selected.size} / ${items.length} 层`:`原图 · ${items.length} 层`;
        $('insertParts').disabled=!selected.size;
        $('insertParts').textContent=selected.size?`加入画布 (${selected.size})`:'加入画布';
        $('allParts').textContent=selected.size===items.length?'清空':'全选';
        paper($('partsPaper'),design,selected.size?selection():items);
      }
      function toggle(group) {
        const remove=group.every(e=>selected.has(e));
        for(const e of group) if(remove) selected.delete(e);else selected.add(e);
        refresh();
      }
      $('insertParts').onclick=()=>insert(selection());
      $('allParts').onclick=()=>toggle(items);
      const ornaments=items.filter(decor);
      $('decorOnly').disabled=!ornaments.length;
      $('decorOnly').onclick=()=>{selected.clear();toggle(ornaments);};
      for(const [title,kinds] of [['插画',['icon']],['文字',['text']],['二维码与条码',['qr','bar']],
        ['边框与形状',['rect','oval','diamond','triangle','table']],['线条',['line']],['手绘装饰',['pen']]]) {
        const group=items.filter(e=>kinds.includes(e.kind));if(!group.length) continue;
        const header=make('div','part-group'),grid=make('div','part-grid');
        header.append(make('strong','',`${title} · ${group.length}`));
        if(group.length>1) {
          const b=make('button','');b.onclick=()=>toggle(group);header.append(b);toggles.push([group,b]);
        }
        list.append(header,grid);
        for(const e of group) {
          const btn=make('button',''),thumb=make('canvas',''),i=items.indexOf(e);
          btn.dataset.part=i;btn.dataset.kind=e.kind;btn.setAttribute('aria-label',`第 ${i+1} 层，${caption(e)}`);
          paper(scratch,design,[e]);thumb.width=e.w;thumb.height=e.h;
          thumb.getContext('2d').drawImage(scratch,e.x,e.y,e.w,e.h,0,0,e.w,e.h);
          btn.append(thumb,make('span','',`${i+1} · ${caption(e)}`));
          btn.onclick=()=>toggle([e]);tiles.push([e,btn]);grid.append(btn);
        }
      }
      refresh();showSheet('storyParts','模板拆件');
    }
    const render=browser($('builtinLibrary'),false),pick=browser($('partsGallery'),true);
    function openParts() {pick();showSheet('partsGallery','从模板里挑元素');}
    $('changeStory').onclick=openParts;
    return {render,openParts};
  };
})();
