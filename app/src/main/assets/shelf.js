/* Keep the draft small. Each saved document is immutable, and only root is
 * replaced in place. Losing power during a batch cannot expose half a batch. */
(() => {
  'use strict';
  const D=PawDesign,P=PawPortable,browserKey='pawprint.p1.workspace';
  function unpack(text) {
    const db=JSON.parse(text);
    function expand(d) {
      if(!Array.isArray(d?.items)) return;
      for(const e of d.items) if(e?.kind==='image'&&Number.isInteger(e.pic)) e.pic=db.artwork?.[e.pic];
    }
    function expandTemplate(item) {
      expand(item?.design);
      if(item?.pages===undefined) return;
      if(!Array.isArray(item.pages)||item.pages.length>12) throw Error();
      for(const p of item.pages) expand(p?.cfg?.design);
      if(!P.validPages(item.pages)) throw Error();
    }
    expandTemplate(db);expand(db.cfg?.design);
    if(db.boards!==undefined) {
      const ids=new Set();
      if(!Array.isArray(db.boards)||!db.boards.length||db.boards.length>12) throw Error();
      for(const row of db.boards) {
        const c=row?.cfg;
        if(!/^b[0-9a-z]{1,24}$/.test(row?.id)||ids.has(row.id)||typeof row.name!=='string'||!row.name.trim()||row.name.length>30) throw Error();
        ids.add(row.id);expand(c?.design);
        if(!D.restore(c?.design)||c.w!==c.design.w||c.h!==c.design.h) throw Error();
      }
      if(!ids.has(db.printId)) throw Error();
    }
    if(Array.isArray(db.designs)) for(const entry of db.designs) expandTemplate(entry);
    if(Array.isArray(db.saved)) for(const entry of db.saved) expand(entry?.cfg?.design);
    delete db.artwork;
    return db;
  }
  function keywords(item) {
    const terms=[item.name];
    for(const {name,cfg} of item.pages||[{cfg:item.cfg||item}]) {
      if(name) terms.push(name);
      for(const e of cfg.design.items) terms.push(D.resolve(e),e.bind,D.describe(e));
    }
    return terms.join(' ').toLowerCase();
  }
  window.PawShelf=native=>{
    const files=typeof native?.shelfGet==='function';
    const nonce=Date.now().toString(36)+Math.random().toString(36).slice(2)+'z';
    let serial=0,blocked=false,indices=[],templates,records;
    const check=ok=>{if(!ok) throw Error('本机标签库读取失败');};
    const discard=key=>{try {native.shelfRemove(key);} catch (_) { /* already unreferenced */ }};
    function raw() {return files?native.shelfGet('root'):native?native.read():localStorage.getItem(browserKey)||'';}
    function read() {
      try {
        const root=raw();check(root!==null);
        if(!root||root==='{}') {check(!native?.buildNumber);return {};}
        const db=unpack(root);
        check(db.shelf===2&&db.build===PawUpgrade.build&&Array.isArray(db.boards)&&db.cfg&&D.restore(db.cfg.design)&&
          db.boards.every(b=>b.cfg.qualityVersion===1&&b.cfg.template==='custom')&&!('label' in db));
        if(!files) {check(Array.isArray(db.saved)&&Array.isArray(db.designs));return db;}
        check(Array.isArray(db.indices));
        const designs=[],saved=[],keys=new Set();
        for(const key of db.indices) {
          check(/^i[a-z0-9]+$/.test(key));
          const page=JSON.parse(native.shelfGet(key));
          check(Array.isArray(page));
          for(const ref of page) {
            check(ref?.id&&typeof ref.name==='string'&&typeof ref.search==='string'&&/^[td][a-z0-9]+$/.test(ref.key)&&!keys.has(ref.key));
            keys.add(ref.key);
            (ref.key.startsWith('t')?designs:saved).push(ref);
          }
        }
        indices=db.indices;templates=designs;records=saved;
        return {...db,designs,saved};
      } catch (_) {
        // A bad index is not an empty library. Never replace it with the defaults.
        blocked=true;return {readFailed:true,autoUpdates:false};
      }
    }
    function load(ref) {
      if(!ref.key) return ref;
      const item=unpack(native.shelfGet(ref.key));
      const doc=ref.key.startsWith('t')?P.cover(item).design:item.cfg?.design;
      check(item.id===ref.id&&item.name===ref.name&&D.restore(doc));
      if(ref.pageCount) check(item.pages?.length===ref.pageCount);
      return item;
    }
    function save({designs,saved,...state},verify=false) {
      check(!blocked);
      state.shelf=2;state.build=PawUpgrade.build;
      if(!files) {
        const text=P.pack({...state,designs,saved});
        if(native) { if(!native.save(text)) throw Error(); }
        else localStorage.setItem(browserKey,text);
        if(verify) check(raw()===text);
        return {designs,saved};
      }
      const created=[],obsolete=[];
      function write(prefix,text) {
        const key=prefix+nonce+(serial++).toString(36);
        if(!native.shelfPut(key,text)) throw RangeError();
        created.push(key);if(verify) check(native.shelfGet(key)===text);return key;
      }
      function prepare(list,old,prefix) {
        if(old===list) return list;
        const retain=new Set(list);
        for(const item of old||[]) if(!retain.has(item)) obsolete.push(item.key);
        return list.map(item=>{
          if(item.key) return item;
          const d=(item.cfg||P.cover(item)).design;
          const count=item.pages?item.pages.reduce((n,p)=>n+p.cfg.design.items.length,0):d.items.length;
          return {key:write(prefix,P.pack(item)),id:item.id,name:item.name,w:d.w,h:d.h,count,pageCount:item.pages?.length,search:keywords(item)};
        });
      }
      let next=indices,published=false;
      try {
        if(designs!==templates||saved!==records) {
          designs=prepare(designs,templates,'t');saved=prepare(saved,records,'d');
          const refs=designs.concat(saved);next=[];
          for(let i=0;i<refs.length;i+=48) next.push(write('i',JSON.stringify(refs.slice(i,i+48))));
          obsolete.push(...indices);
        }
        const text=P.pack({...state,indices:next});
        if(!native.shelfPut('root',text)) throw RangeError();
        published=true;
        if(verify) check(raw()===text);
      } catch (failure) {
        // Until the journal restores the old root, the new files may be live.
        if(!published) created.forEach(discard);
        throw failure;
      }
      indices=next;templates=designs;records=saved;
      obsolete.forEach(discard);
      return {designs,saved};
    }
    return {read,load,save,raw,matches:(item,q)=>!q||(item.search??keywords(item)).includes(q)};
  };
  window.PawUnpack=unpack;
})();
