/* V1 is a single resizable design. V2 stores ordered pages with their own
 * paper settings, never workspace IDs, devices, calibration tables or paths. */
(() => {
  'use strict';
  const D=PawDesign, format='pawprint-p1-template', bundle=format+'s', limit=12*1024*1024;
  const bytes=s=>new TextEncoder().encode(s).length;
  const oversized=()=>Error('文件超过 12 MiB，请减少图片或分批导出');
  // Bundles deduplicate images, but every imported design can be opened and
  // stored separately. Bound the expanded work, not the number of saved items.
  function addImage(used,pic) {
    used+=pic.data.length;
    if(used>4*limit) throw Error('图片展开后超过 48 MiB，请分批处理');
    return used;
  }
  const validName=s=>typeof s==='string'&&s.trim()&&s.length<=30&&!/[\x00-\x1f]/.test(s);
  const settings='w h light density speed standardDensity standardSpeed lightDensity lightSpeed qualityVersion gap100 shiftDots contentScale offsetX offsetY alignedWith'.split(' ');
  function snapshot(pages) {
    return pages.map(({name,cfg})=>({name,cfg:{...Object.fromEntries(settings.map(k=>[k,cfg[k]])),design:D.copy(cfg.design)}}));
  }
  const cover=item=>item.pages?.find(p=>p.cfg.design.items.length)?.cfg||item;
  const int=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
  function validPaper(c) {
    return c&&Object.keys(c).length===settings.length+1&&settings.every(k=>Object.hasOwn(c,k))&&
      c.w===c.design?.w&&c.h===c.design?.h&&typeof c.light==='boolean'&&c.qualityVersion===1&&
      int(c.standardDensity,1,15)&&int(c.lightDensity,1,6)&&int(c.standardSpeed,1,5)&&int(c.lightSpeed,1,5)&&
      c.density===(c.light?c.lightDensity:c.standardDensity)&&c.speed===(c.light?c.lightSpeed:c.standardSpeed)&&
      int(c.gap100,0,1000)&&int(c.shiftDots,-24,24)&&Number.isFinite(c.contentScale)&&c.contentScale>=.65&&c.contentScale<=1.35&&
      Number.isFinite(c.offsetX)&&Number.isFinite(c.offsetY)&&typeof c.alignedWith==='string'&&
      (!c.alignedWith||/^\d\dx\d\d:-?\d{1,2}:-?\d{1,2}:\d{3}:\d{3}$/.test(c.alignedWith));
  }
  function validPages(pages) {
    if(!Array.isArray(pages)||!int(pages.length,1,12)) return false;
    const names=new Set();let nonempty=false;
    for(const row of pages) {
      const {name,cfg}=row||{};
      if(!validName(name)||name!==name.trim()||names.has(name)||Object.keys(row).length!==2||!validPaper(cfg)) return false;
      const d=D.restore(cfg.design);
      if(!d||!same(d,cfg.design)) return false;
      names.add(name);nonempty||=d.items.length>0;
    }
    return nonempty;
  }
  // Keep the artwork pool last: JSON visits the designs before the pool.
  function pack(payload) {
    const artwork=[],index=new Map();
    return JSON.stringify({...payload,artwork},(key,v)=>{
      if(key!=='pic') return v;
      const tag=v.w+':'+v.h+':'+v.data;
      if(!index.has(tag)) {index.set(tag,artwork.length);artwork.push(v);}
      return index.get(tag);
    });
  }
  function encode(name,design) {
    return encodeTemplate({name,design});
  }
  function encodeTemplate(item) {
    return encodeMany([item],x=>x,true);
  }
  // Read records one at a time. Do not materialize an entire photo library
  // before discovering that it cannot fit in a single export.
  function encodeMany(refs,load=x=>x,single=false) {
    const templates=[],artwork=[],pool=new Map();let size=0,expanded=0,version=1;
    for(const ref of refs) {
      const {name,design,pages}=load(ref);
      if(!validName(name)||(pages!==undefined?!validPages(pages):!design?.items.length)) throw Error('有模板无法读取，请检查名称和画布');
      const item=pages?{name,pages:snapshot(pages)}:{name,design:D.copy(design)};
      if(pages) version=2;
      const docs=item.pages?item.pages.map(p=>p.cfg.design):[item.design];
      for(const doc of docs) for(const e of doc.items) if(e.kind==='image') {
        const pic=e.pic,key=pic.w+':'+pic.h+':'+pic.data;
        expanded=addImage(expanded,pic);
        if(!pool.has(key)) {
          pool.set(key,artwork.length);artwork.push(pic);size+=bytes(JSON.stringify(pic));
        }
        e.pic=pool.get(key);
      }
      // Keep the standalone one-page file's design and items at their old paths.
      if(single&&item.pages?.length===1) {
        const [{name,cfg:{design,...cfg}}]=item.pages;
        item.design={...design,page:{name,cfg}};delete item.pages;
      }
      size+=bytes(JSON.stringify(item));
      if(size>limit) throw oversized();
      templates.push(item);
    }
    if(!templates.length) throw Error('请先选择模板');
    const text=JSON.stringify(single?{format,version,...templates[0],artwork}:{format:bundle,version,templates,artwork});
    if(bytes(text)>limit) throw oversized();
    return text;
  }
  // Compare to the typed model, not JSON property order. Reject, rather than
  // silently drop or clip, anything we couldn't reproduce on the next save.
  function same(clean,raw) {
    if(clean===raw) return true;
    if(!clean||!raw||typeof clean!=='object'||typeof raw!=='object'||Array.isArray(clean)!==Array.isArray(raw)) return false;
    const keys=Object.keys(clean);
    return keys.length===Object.keys(raw).length&&keys.every(k=>Object.prototype.hasOwnProperty.call(raw,k)&&same(clean[k],raw[k]));
  }
  function decodeMany(content,budget) {
    if(typeof content!=='string'||!content) throw Error('模板文件为空');
    if(content.length>limit||bytes(content)>limit) throw oversized();
    const invalid=Error('模板数据不完整或格式错误，未导入');
    let raw;
    try { raw=JSON.parse(content.replace(/^\uFEFF/,'')); } catch (_) { throw invalid; }
    if(![format,bundle].includes(raw?.format)) throw Error('请选择爪印工坊导出的模板或模板包');
    if(![1,2].includes(raw.version)) throw Error('不支持此模板版本，请检查应用更新');
    const many=raw.format===bundle,{artwork,version,format:kind,...body}=raw;
    const entries=many?raw.templates:[body];
    if(Object.keys(raw).length!==(many?4:5)||!Array.isArray(entries)||!entries.length||
       !Array.isArray(artwork)||artwork.length>entries.length*D.limit*(version===1?1:12)||!artwork.every(PawArt.valid)) throw invalid;
    const used=new Set();let expanded=budget?.expanded||0;
    function expand(design) {
      if(design?.v!==2||!Array.isArray(design.items)||design.items.length>D.limit) throw invalid;
      for(const e of design.items) {
        if(!e||typeof e.kind!=='string') throw invalid;
        if(e.kind==='image') {
          if(!Number.isInteger(e.pic)||!artwork[e.pic]) throw invalid;
          expanded=addImage(expanded,artwork[e.pic]);
          used.add(e.pic);e.pic=artwork[e.pic];
        }
      }
    }
    let hasPages=false;
    const results=entries.map(entry=>{
      const {name,design}=entry||{};
      if(!validName(name)||Object.keys(entry).length!==2) throw invalid;
      let pages=entry.pages;
      if(!many&&version===2&&design?.page) {
        const {page,...doc}=design;
        if(Object.keys(page).length!==2||!page.cfg||Object.hasOwn(page.cfg,'design')) throw invalid;
        pages=[{name:page.name,cfg:{...page.cfg,design:doc}}];
      }
      if(pages!==undefined) {
        if(version!==2||!Array.isArray(pages)||!int(pages.length,1,12)) throw invalid;
        for(const p of pages) expand(p?.cfg?.design);
        if(!validPages(pages)) throw invalid;
        hasPages=true;return {name:name.trim(),pages};
      }
      expand(design);
      const clean=D.restore(design);
      if(!clean?.items.length||!same(clean,design)) throw invalid;
      return {name:name.trim(),design:clean};
    });
    if(used.size!==artwork.length||(version===2&&!hasPages)) throw invalid;
    if(budget) budget.expanded=expanded;
    return results;
  }
  function decode(content) {
    const list=decodeMany(content);
    if(list.length!==1) throw Error('此文件包含多个模板');
    return list[0];
  }
  window.PawPortable={pack,encode,encodeTemplate,encodeMany,decode,decodeMany,limit,bytes,snapshot,validPages,cover};
})();
