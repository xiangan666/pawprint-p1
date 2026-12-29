/* Separate, bounded text history. No screenshots, layer snapshots or API configuration. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  window.PawLocal=(native,key)=>({
    get:()=>{
      if(!native?.shelfGet) return localStorage.getItem('pawprint.'+key);
      const text=native.shelfGet(key);
      // Native distinguishes a missing file ('') from a failed read (null).
      if(text===null) throw Error('本机存储读取失败');
      return text;
    },
    set:text=>{
      if(native?.shelfPut) {if(!native.shelfPut(key,text)) throw Error('本机存储写入失败');}
      else localStorage.setItem('pawprint.'+key,text);
    }
  });
  window.PawChat=({native,make,icon,toast,reset,refresh})=>{
    const storage=PawLocal(native,'aichats');let threads=[[]],index=0,blocked=false;
    try {
      const text=storage.get();
      if(text) {
        const data=JSON.parse(text);
        if(!Number.isInteger(data.index)||!Array.isArray(data.threads)||!data.threads[data.index]||data.threads.length>24||
          !data.threads.every(t=>Array.isArray(t)&&t.length<=60&&t.every(m=>['user','assistant'].includes(m?.role)&&typeof m.text==='string'&&m.text.length<=4096))) throw Error();
        ({threads,index}=data);
      }
    } catch {blocked=true;}
    const title=t=>PawExchange.clip(t[0]?.text||'新对话',24);
    const input=$('aiPrompt'),box=$('aiScroll'),options=$('aiOptions');
    function fit() {
      input.style.height='auto';
      if(input.value) input.style.height=input.scrollHeight+'px';
    }
    input.oninput=fit;
    const ideas=[['ic-bloom','画一朵小花，收藏到元素库','画一朵小花，加到画布并存入元素库'],
      ['layout','统一选中画布的标题样式','把选中画布的标题统一加粗'],
      ['tune','调整打印速度和浓度','把打印速度调到 2，浓度设为 8']];
    for(const [image,label,prompt] of ideas) {
      const b=make('button','');b.append(icon(image),make('span','',label),icon('ic-suggest'));
      b.onclick=()=>{input.value=prompt;fit();input.focus();};$('aiIdeas').append(b);
    }
    function copy(text,button) {
      const field=make('textarea','chat-copy-source');field.value=text;field.readOnly=true;
      document.body.append(field);field.select();
      try {
        if(!document.execCommand('copy')) throw Error();
        button.replaceChildren(icon('tick'));button.setAttribute('aria-label','已复制');
        setTimeout(()=>{button.replaceChildren(icon('ic-copy-chat'));button.setAttribute('aria-label','复制回复');},1700);
      } catch {toast('请长按回复选择文字复制');} finally {field.remove();}
    }
    function paint() {
      if(!$('aiPanel').hidden) $('sheetTitle').textContent=threads[index].length?title(threads[index]):'工坊助手';
      const list=$('aiMessages');list.replaceChildren();
      if(blocked) list.append(make('p','remove-note','对话记录读取失败，已暂停写入。'));
      $('aiWelcome').hidden=!!threads[index].length||blocked;
      for(const m of threads[index]) {
        const bubble=make('div','bubble '+m.role,m.text);
        if(m.role==='assistant') {
          const button=make('button','copy-reply');button.setAttribute('aria-label','复制回复');button.append(icon('ic-copy-chat'));
          button.onclick=()=>copy(m.text,button);bubble.append(button);
        }
        list.append(bubble);
      }
      fit();scroll();
      if(!$('aiDrawer').hidden) renderThreads();
    }
    function jump() { $('aiLatest').hidden=!$('aiWelcome').hidden||box.scrollHeight-box.scrollTop-box.clientHeight<76; }
    function scroll() {box.scrollTop=$('aiWelcome').hidden||$('aiFeedback').textContent?box.scrollHeight:0;jump();}
    box.onscroll=jump;$('aiLatest').onclick=scroll;
    addEventListener('resize',()=>{if(!$('aiPanel').hidden) {fit();if(document.activeElement===input) scroll();else jump();}});
    function save() {
      if(!blocked) try {storage.set(JSON.stringify({threads,index}));} catch {toast('对话未写入本机，请检查存储空间');}
    }
    function hide() {
      $('aiDrawer').hidden=true;$('aiHistory').setAttribute('aria-expanded','false');$('aiSearch').value='';
      document.querySelector('.sheetHead').inert=false;
      for(const node of $('aiPanel').children) node.inert=false;
    }
    function choose(i) {
      reset();index=i;hide();$('aiPrompt').value='';save();paint();refresh();
    }
    function create() {
      const blank=threads.findIndex(t=>!t.length);
      if(blank!==-1) return choose(blank);
      if(threads.length>=24) return toast('已达 24 个会话，请先删除旧对话');
      threads.unshift([]);choose(0);
    }
    function renderThreads() {
      const box=$('aiThreads');box.replaceChildren();
      const query=$('aiSearch').value.trim().toLowerCase();
      threads.forEach((t,i)=>{
        if(query&&!t.some(m=>m.text.toLowerCase().includes(query))&&!title(t).toLowerCase().includes(query)) return;
        const row=make('div',index===i?'thread current':'thread'),button=make('button','thread-name'),del=make('button','remove-note');
        const text=make('span','');text.append(make('b','',title(t)),make('small','',t.length?`${t.length} 条消息`:'还没有消息'));
        button.append(icon('ic-chat'),text);del.append(icon('trash'));del.setAttribute('aria-label','删除对话');
        button.setAttribute('aria-pressed',index===i);button.onclick=()=>choose(i);
        del.onclick=()=>{
          if(!del.classList.contains('confirm')) {
            del.classList.add('confirm');del.textContent='确认删除';del.setAttribute('aria-label','确认删除');
            setTimeout(()=>{del.classList.remove('confirm');del.replaceChildren(icon('trash'));del.setAttribute('aria-label','删除对话');},3500);return;
          }
          const existing=threads[index];threads.splice(i,1);if(!threads.length) threads.push([]);
          const next=threads.indexOf(existing);if(next<0) return choose(0);
          index=next;save();renderThreads();
        };
        row.append(button,del);box.append(row);
      });
      if(!box.children.length) box.append(make('p','hint','没有找到匹配的对话'));
      $('threadCount').textContent=`仅存本机 · ${threads.length} / 24 个对话`;
    }
    function drawer() {
      options.open=false;renderThreads();
      document.querySelector('.sheetHead').inert=true;
      for(const node of $('aiPanel').children) node.inert=node!==$('aiDrawer');
      $('aiDrawer').hidden=false;$('aiHistory').setAttribute('aria-expanded','true');
      $('aiHide').focus({preventScroll:true});
    }
    $('aiSearch').oninput=renderThreads;
    $('aiHistory').onclick=drawer;$('aiHide').onclick=hide;
    $('aiDrawer').onclick=e=>{if(e.target===$('aiDrawer')) hide();};
    $('aiCreate').onclick=$('aiNew').onclick=create;
    function add(role,text) {
      const thread=threads[index];thread.push({role,text:PawExchange.clip(text,4096)});
      if(thread.length>60) thread.splice(0,thread.length-60);
      threads.splice(index,1);threads.unshift(thread);index=0;save();paint();
    }
    function context() {
      const history=[];let remaining=12000;
      for(const m of threads[index].slice(-12).reverse()) {remaining-=m.text.length;if(remaining<0) break;history.unshift(m);}
      return history;
    }
    return {paint,context,add,scroll,hide,back:()=>{
      if(!$('aiDrawer').hidden) {hide();return true;}
      if(options.open) {options.open=false;return true;}
      return false;
    }};
  };
  window.PawFloat=open=>{
    const b=$('aiFloat');let start,moved=false,pos;
    function move(x,y) {
      const left=Math.max(5,Math.min(x,innerWidth-53)),top=Math.max(6,Math.min(y,innerHeight-58));
      b.style.left=left+'px';b.style.top=top+'px';b.style.right='auto';pos={x:left,y:top};
    }
    b.onpointerdown=e=>{
      if(!e.isPrimary||e.button!==0) return;
      const rect=b.getBoundingClientRect();moved=false;
      start={x:e.clientX,y:e.clientY,l:rect.left,t:rect.top,id:e.pointerId};b.setPointerCapture(e.pointerId);
    };
    b.onpointermove=e=>{
      if(start?.id!==e.pointerId) return;
      const dx=e.clientX-start.x,dy=e.clientY-start.y;
      if(!moved&&Math.hypot(dx,dy)<6) return;
      moved=true;move(start.l+dx,start.t+dy);
    };
    b.onpointerup=b.onpointercancel=()=>{start=null;};
    b.onclick=e=>{if(!moved||!e.detail) open();moved=false;};
    addEventListener('resize',()=>{if(pos) move(pos.x,pos.y);});
  };
})();
