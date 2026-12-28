/* A portable, self-contained template. No printer settings, paths, old drafts,
 * or remote resources are allowed across this boundary. */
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
    if(!validName(name)||!design.items.length) throw Error('请为模板命名并添加元素');
    const content=pack({format,version:1,name,design});
    if(bytes(content)>limit) throw oversized();
    return content;
  }
  // Read records one at a time. Do not materialize an entire photo library
  // before discovering that it cannot fit in a single export.
  function encodeMany(refs,load=x=>x) {
    const templates=[],artwork=[],pool=new Map();let size=0,expanded=0;
    for(const ref of refs) {
      const {name,design}=load(ref);
      if(!validName(name)||!design?.items.length) throw Error('有模板无法读取，请取消选择后重试');
      const doc=D.copy(design);
      for(const e of doc.items) if(e.kind==='image') {
        const pic=e.pic,key=pic.w+':'+pic.h+':'+pic.data;
        expanded=addImage(expanded,pic);
        if(!pool.has(key)) {
          pool.set(key,artwork.length);artwork.push(pic);size+=bytes(JSON.stringify(pic));
        }
        e.pic=pool.get(key);
      }
      const item={name,design:doc};size+=bytes(JSON.stringify(item));
      if(size>limit) throw oversized();
      templates.push(item);
    }
    if(!templates.length) throw Error('请先选择模板');
    const text=JSON.stringify({format:bundle,version:1,templates,artwork});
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
    if(raw.version!==1) throw Error('不支持此模板版本，请检查应用更新');
    const many=raw.format===bundle,{artwork}=raw;
    const entries=many?raw.templates:[{name:raw.name,design:raw.design}];
    if(Object.keys(raw).length!==(many?4:5)||!Array.isArray(entries)||!entries.length||
       !Array.isArray(artwork)||artwork.length>entries.length*D.limit||!artwork.every(PawArt.valid)) throw invalid;
    const used=new Set();let expanded=budget?.expanded||0;
    const results=entries.map(entry=>{
      const {name,design}=entry||{};
      if(!validName(name)||Object.keys(entry).length!==2||design?.v!==2||
          !Array.isArray(design.items)||!design.items.length||design.items.length>D.limit) throw invalid;
      for(const e of design.items) {
        if(!e||typeof e.kind!=='string') throw invalid;
        if(e.kind==='image') {
          if(!Number.isInteger(e.pic)||!artwork[e.pic]) throw invalid;
          expanded=addImage(expanded,artwork[e.pic]);
          used.add(e.pic);e.pic=artwork[e.pic];
        }
      }
      const clean=D.restore(design);
      if(!clean||!same(clean,design)) throw invalid;
      return {name:name.trim(),design:clean};
    });
    if(used.size!==artwork.length) throw invalid;
    if(budget) budget.expanded=expanded;
    return results;
  }
  function decode(content) {
    const list=decodeMany(content);
    if(list.length!==1) throw Error('此文件包含多个模板');
    return list[0];
  }
  window.PawPortable={pack,encode,encodeMany,decode,decodeMany,limit,bytes};
})();
