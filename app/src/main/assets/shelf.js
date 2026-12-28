/* Keep the draft small. Each saved document is immutable, and only root is
 * replaced in place. Losing power during a batch cannot expose half a batch. */
(() => {
  'use strict';
  const D=PawDesign,P=PawPortable,legacyKey='pawprint.p1.v1';
  function unpack(text) {
    const db=JSON.parse(text);
    function expand(d) {
      if(!Array.isArray(d?.items)) return;
      for(const e of d.items) if(e?.kind==='image'&&Number.isInteger(e.pic)) e.pic=db.artwork?.[e.pic];
    }
    expand(db.design);expand(db.cfg?.design);
    if(Array.isArray(db.designs)) for(const entry of db.designs) expand(entry?.design);
    if(Array.isArray(db.saved)) for(const entry of db.saved) expand(entry?.cfg?.design);
    delete db.artwork;
    return db;
  }
  function keywords(item) {
    const doc=item.design||item.cfg.design;
    return [item.name,...doc.items.flatMap(e=>[D.resolve(e),e.bind,D.describe(e)])].join(' ').toLowerCase();
  }
  window.PawShelf=native=>{
    const files=typeof native?.shelfGet==='function';
    const nonce=Date.now().toString(36)+Math.random().toString(36).slice(2)+'z';
    let serial=0,blocked=false,indices=[],templates,records;
    const check=ok=>{if(!ok) throw Error('本机标签库读取失败');};
    const discard=key=>{try {native.shelfRemove(key);} catch (_) { /* already unreferenced */ }};
    function read() {
      try {
        const root=files?native.shelfGet('root'):'';
        check(root!==null);
        if(!root) return unpack((native?native.read():localStorage.getItem(legacyKey))||'{}');
        const db=unpack(root);
        check(db.shelf===1&&db.cfg&&D.restore(db.cfg.design)&&Array.isArray(db.indices));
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
      const doc=ref.key.startsWith('t')?item.design:item.cfg?.design;
      check(item.id===ref.id&&item.name===ref.name&&D.restore(doc));
      return item;
    }
    function save({designs,saved,...state}) {
      check(!blocked);
      if(!files) {
        const raw=P.pack({...state,designs,saved});
        if(native) { if(!native.save(raw)) throw Error(); }
        else localStorage.setItem(legacyKey,raw);
        return {designs,saved};
      }
      const created=[],obsolete=[];
      function write(prefix,text) {
        const key=prefix+nonce+(serial++).toString(36);
        if(!native.shelfPut(key,text)) throw RangeError();
        created.push(key);return key;
      }
      function prepare(list,old,prefix) {
        if(old===list) return list;
        const retain=new Set(list);
        for(const item of old||[]) if(!retain.has(item)) obsolete.push(item.key);
        return list.map(item=>{
          if(item.key) return item;
          const d=item.design||item.cfg.design;
          return {key:write(prefix,P.pack(item)),id:item.id,name:item.name,w:d.w,h:d.h,count:d.items.length,search:keywords(item)};
        });
      }
      let next=indices;
      try {
        if(designs!==templates||saved!==records) {
          designs=prepare(designs,templates,'t');saved=prepare(saved,records,'d');
          const refs=designs.concat(saved);next=[];
          for(let i=0;i<refs.length;i+=48) next.push(write('i',JSON.stringify(refs.slice(i,i+48))));
          obsolete.push(...indices);
        }
        if(!native.shelfPut('root',P.pack({...state,shelf:1,indices:next}))) throw RangeError();
      } catch (failure) {created.forEach(discard);throw failure;}
      indices=next;templates=designs;records=saved;
      obsolete.forEach(discard);
      return {designs,saved};
    }
    return {read,load,save,matches:(item,q)=>!q||(item.search??keywords(item)).includes(q)};
  };
})();
