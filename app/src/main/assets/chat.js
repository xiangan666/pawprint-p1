/* Only text, preferences and small UI metadata persist. No files, layer
 * snapshots, commands, credentials, or storage of temporary conversations. */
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
  const personas=[['通用','sparkles',''],['写作','ic-edit','像专业编辑一样协助构思、撰写和润色，尽量保留作者原有语气。'],
    ['翻译','languages','根据语境翻译，默认中英互译，优先给出自然准确的译文。'],['编程','coding','帮助分析、编写、调试代码，必要时给出可运行的最小示例及测试方法。'],
    ['学习','compass','用具体例子循序渐进地讲解；根据对方水平提问，帮助自我检验。'],['自定义','tune','']];
  const ideas=[
    ['ic-edit','帮我写作','改写与润色','帮我把这段话改得自然、简洁，给出两个版本：\n',1],
    ['languages','翻译文本','地道的表达','请翻译以下内容，并标出容易误解的表达：\n',2],
    ['coding','一起编程','读懂与调试','帮我解释这段代码，指出问题并给出修改示例：\n',3],
    ['compass','学点新知','从例子讲起','请用一个生活中的例子解释这个概念，再出两道练习题：',4],
    ['ic-bloom','自由创作','故事与灵感','围绕一封没有寄出的信，构思三种不同风格的小说开头。',0],
    ['filetext','总结要点','读长文与笔记','请分段总结附件，提炼关键结论和可执行的下一步。',0],
    ['layout','比较方案','列出取舍','用表格对比以下方案的优劣、适用场景和成本：\n',0],
    ['ic-chat','练习口语','模拟场景','模拟一次出国旅行时的英语对话，每轮只问一个问题，并纠正我的表达。',4]
  ];
  const studioIdeas=[['ic-bloom','手绘元素','画花并收藏','画一朵小花，加到画布并存入元素库'],['layers','统一版式','批量调标题','把选中画布的标题统一加粗并水平居中，保留其他元素'],
    ['label-art','咖啡标签','从空白开始','在空白画布设计一张手冲咖啡标签，写上「耶加雪菲」和「浅烘焙」'],['ic-print','打印参数','速度与浓度','把打印速度调到 2，浓度设为 8'],
    ['ic-edit','替换文字','只改一行','请把指定文字改成「春日限定」，保持位置和样式不变'],['picture','检查可读性','排版建议','检查当前画布哪些地方可能影响打印可读性。请先给建议，不要改稿。'],
    ['layout','添加边框','细线圆角','在画布内沿添加细线圆角边框，四边留 1 毫米。'],['filetext','整理图层','清晰结构','列出这张画布上每个图层的内容和用途，标出共享字段。']];
  window.PawPreferences=data=>{
    const settings={format:2,stream:true,summary:false,expand:true,follow:true,turns:6,autoCompact:true,threshold:75,theme:'浅色',font:16,system:'',library:[]};
    for(const k of ['stream','summary','expand','follow','autoCompact']) if(typeof data[k]==='boolean') settings[k]=data[k];
    if([60,75,90].includes(data.threshold)) settings.threshold=data.threshold;
    if([0,3,6,12,20].includes(data.turns)) settings.turns=data.turns;
    if(['浅色','深色','跟随系统'].includes(data.theme)) settings.theme=data.theme;
    if([15,16,18,20].includes(data.font)) settings.font=data.font;
    if(typeof data.system==='string'&&data.system.length<=8000) settings.system=data.system;
    if(Array.isArray(data.library)) settings.library=data.library.filter(p=>typeof p?.name==='string'&&p.name.length<=32&&typeof p.text==='string'&&p.text.length<=8000).slice(0,24);
    return settings;
  };
  window.PawThreadMeta=(meta,length)=>{
    const t={draft:'',name:'',pin:meta.pin===true,persona:Number.isInteger(meta.persona)&&personas[meta.persona]?meta.persona:0,studio:meta.studio===true,custom:'',system:null,
      memory:PawMemory.read(meta.memory,length),prior:PawMemory.read(meta.prior,length)};
    for(const [k,n] of [['name',40],['draft',32000],['custom',2000],['system',8000]]) if(typeof meta[k]==='string') t[k]=PawExchange.clip(meta[k],n);
    return t;
  };
  window.PawChat=env=>{
    const {native,make,icon,toast,reset,refresh,format,canEdit,retry,exportChat,toLabel}=env;
    const {button,copy,markdown,thoughts}=format,clip=PawExchange.clip,memory=PawMemory;
    const storage=PawLocal(native,'aichats'),prefs=PawLocal(native,'aiprefs');
    const empty=()=>({items:[],...PawThreadMeta({},0)});
    let threads=[empty()],index=0,temporary,blocked=false,prefsBlocked=false,timer,group=0;
    const settings=PawPreferences({});
    try {
      const s=prefs.get();if(s) {
        const data=JSON.parse(s);
        if(data.format!==2) throw Error();Object.assign(settings,PawPreferences(data));
      }
    } catch {prefsBlocked=true;pawLog('PREF_ERROR');}
    try {
      const text=storage.get();if(text) {
        const data=JSON.parse(text);
        if(data.format!==2||!Array.isArray(data.meta)||!Number.isInteger(data.index)||!Array.isArray(data.threads)||!data.threads[data.index]||data.threads.length>24) throw Error();
        const loaded=data.threads.map((items,i)=>{
          if(!Array.isArray(items)||items.length>60||!items.every(m=>['user','assistant'].includes(m?.role)&&typeof m.text==='string'&&m.text.length<=262144)) throw Error();
          return {items,...PawThreadMeta(data.meta[i],items.length)};
        });
        threads=loaded;index=data.index;
      }
    } catch {blocked=true;pawLog('CHAT_READ_ERROR');}
    const current=()=>temporary||threads[index];
    const title=t=>t.name||clip((t.items.find(m=>m.role==='user')?.text||t.draft||'新对话').trim().replace(/\s+/g,' '),26);
    const input=$('aiPrompt'),box=$('aiScroll'),options=$('aiOptions');
    function save() {
      clearTimeout(timer);timer=null;if(blocked) return;
      try {
        storage.set(JSON.stringify({format:2,threads:threads.map(t=>t.items),index,meta:threads.map(({items,...rest})=>rest)}));return true;
      } catch {pawLog('CHAT_SAVE_ERROR');toast('对话未写入本机，请导出长对话并清理空间');return false;}
    }
    function flush() {if(timer) save();}
    function draft(value) {
      input.value=value;current().draft=value;fit();clearTimeout(timer);
      if(!temporary) timer=setTimeout(save,800);
    }
    function fill(text,replace=false) {
      const combined=replace||!input.value?text:input.value+'\n'+text;
      if(combined.length>input.maxLength) return toast('输入较长，请改用文本附件');
      draft(combined);hide();input.focus();input.setSelectionRange(input.value.length,input.value.length);
    }
    function fit() {
      input.style.height='auto';if(input.value) input.style.height=input.scrollHeight+'px';
    }
    function expand(on) {
      $('aiRequest').classList.toggle('expanded',on);$('aiExpand').setAttribute('aria-pressed',on);
      $('aiExpand').setAttribute('aria-label',on?'收起输入框':'展开输入框');fit();
    }
    $('aiExpand').onclick=()=>{expand(!$('aiRequest').classList.contains('expanded'));input.focus();};
    input.oninput=()=>draft(input.value);input.addEventListener('blur',flush);
    addEventListener('pagehide',flush);document.addEventListener('visibilitychange',()=>{if(document.hidden) flush();});
    function visuals() {
      const sheet=$('backdrop');sheet.dataset.theme=settings.theme;sheet.style.setProperty('--answer-size',settings.font+'px');
      sheet.classList.toggle('night',settings.theme==='深色'||settings.theme==='跟随系统'&&dark.matches);
    }
    const dark=matchMedia('(prefers-color-scheme: dark)');dark.addListener(visuals);visuals();
    function updatePrefs() {
      visuals();refresh();
      try {if(prefsBlocked) throw Error();prefs.set(JSON.stringify(settings));return true;} catch {pawLog('PREF_ERROR');toast('偏好仅在本次运行生效');return false;}
    }
    function hide() {
      $('aiDrawer').hidden=$('aiOverlay').hidden=true;$('aiHistory').setAttribute('aria-expanded','false');$('aiSearch').value='';
      $('aiPopBody').replaceChildren();document.querySelector('.sheetHead').inert=false;
      for(const node of $('aiPanel').children) node.inert=false;
    }
    function modal(id,focus) {
      $('toast').hidden=true;options.open=false;document.querySelector('.sheetHead').inert=true;
      for(const node of $('aiPanel').children) node.inert=node.id!==id;
      $(id).hidden=false;$(focus).focus({preventScroll:true});
    }
    function pop(title) {
      hide();$('aiPopTitle').textContent=title;modal('aiOverlay','aiPopClose');$('aiPopBody').scrollTop=0;return $('aiPopBody');
    }
    function action(label,symbol,fn,cls='menu-item') {return button(label,symbol,fn,cls,label);}
    const caption=text=>make('p','ai-caption',text);
    const toggle=(label,key)=>{
      const row=make('label','ai-toggle'),check=make('input','');check.type='checkbox';check.checked=settings[key];check.onchange=()=>{settings[key]=check.checked;updatePrefs();};
      row.append(make('span','',label),check);return row;
    };
    function choices(label,key,values,suffix='') {
      const wrap=make('div','ai-choices');wrap.append(make('strong','',label));
      for(const v of values) {
        const b=make('button','',String(v)+suffix);b.setAttribute('aria-pressed',settings[key]===v);
        b.onclick=()=>{settings[key]=v;updatePrefs();for(const x of wrap.querySelectorAll('button')) x.setAttribute('aria-pressed',x===b);};wrap.append(b);
      }return wrap;
    }
    $('aiPrefs').onclick=()=>{
      const body=pop('对话偏好');
      body.append(caption(env.modelInfo()),action('模型与思考强度','tune',()=>{hide();$('aiConfigure').click();}),
        action('系统提示词','filetext',()=>env.systemPrompt()),
        toggle('流式显示回复','stream'),toggle('请求思考摘要 · Responses','summary'),
        caption('仅展示接口公开返回的思考内容。若中转站不支持流式或摘要，可关闭后重新发送。'),
        toggle('自动展开思考内容','expand'),toggle('跟随新内容滚动','follow'),choices('携带最近对话','turns',[0,3,6,12,20],' 轮'),
        caption('仅发送完整问答，不带思考和附件原文。0 轮为单次提问，也不带摘要。切换模式沿用本会话正文与摘要。'),
        action('压缩上下文','layers',compression),toggle('自动压缩上下文','autoCompact'),
        choices('外观','theme',['浅色','深色','跟随系统']),choices('阅读字号','font',[15,16,18,20]),
        action('导出本次对话 · Markdown','ic-export',download),action('打开提示词库','bookmark',prompts));
    };
    function markMemory() {
      const t=current(),b=$('aiMemory');b.hidden=!t.memory||!canEdit();
      b.textContent=t.memory?(settings.turns?`已压缩 ${t.memory.count} 轮`:'摘要已暂停'):'';
    }
    function saveMemory(next) {
      memory.put(current(),next);if(!temporary) save();markMemory();refresh();
    }
    function compression(proposal=null) {
      if(!canEdit()) return toast('请先完成当前请求');
      const t=current(),m=t.memory,preview=proposal?.text?proposal:null,rows=memory.manual(t),all=memory.pairs(t);
      const body=pop(preview?'核对压缩摘要':'压缩上下文'),card=make('div','memory-card');
      const data=preview||m;
      card.append(make('strong','',preview?`将压缩 ${data.count} 轮`:m?`已压缩 ${m.count} 轮 · ${m.via}`:`${all.length} 轮完整问答`),
        make('small','',data?`原文 ${data.before} 字符 → 摘要 ${data.text.length} 字符`:'只整理后续发送的上下文，不删除原消息。'));
      body.append(card);
      if(!settings.turns) body.append(caption('当前携带 0 轮，摘要不会发送。可在对话偏好中调整。'));
      if(data) {
        const field=make('textarea','ai-textarea memory-text');field.rows=6;field.maxLength=memory.limit;field.value=data.text;
        field.setAttribute('aria-label','上下文摘要');
        const apply=action(preview?'使用这份摘要':'保存修改','tick',()=>{
          const text=field.value.trim();if(!text) return toast('请输入摘要内容');
          saveMemory({...data,text,via:text===data.text?data.via:'编辑'});compression();
        },'ai-solid wide');
        apply.disabled=!preview;field.oninput=()=>{apply.disabled=!field.value.trim()||!preview&&field.value.trim()===data.text;};
        body.append(field,apply);
        if(preview) {body.append(caption(`保留最近 ${all.length-rows.length} 轮原文。摘要可能遗漏细节，可编辑后再使用；关闭即放弃。`));return;}
        body.append(action('撤销上次压缩或编辑','reset',()=>{t.memory=t.prior;t.prior=null;if(!temporary) save();refresh();compression();}));
        if(t.prior) body.append(action('清除摘要，恢复原文上下文','trash',()=>{t.memory=t.prior=null;if(!temporary) save();refresh();compression();}));
      }
      if(rows.length) {
        body.append(caption(`可再压缩 ${rows.length} 轮，保留最近 ${all.length-rows.length} 轮完整问答。只使用聊天正文，无思考或附件原件。`),
          action('立即压缩 · 本机','layers',()=>compression(memory.compact(t,rows))),
          action('用当前模型生成摘要','sparkles',()=>{
            const confirm=pop('用当前模型压缩？');confirm.append(caption(env.modelInfo()),
              caption(`将已有摘要和待压缩的 ${rows.length} 轮正文另发给当前模型，可能计费。不附加画布或文件，生成后先让你核对。`),
              action('确认请求摘要','ic-send',env.summarize,'ai-solid wide'));
          }));
      }else body.append(caption('还没有可压缩的新问答。完成一轮对话后就能手动压缩。'));
      body.append(toggle('自动压缩上下文','autoCompact'),choices('输入预算触发点','threshold',[60,75,90],'%'),
        caption('发送前扣除最大输出，按本机估算的输入占比或历史上限触发。自动采用本机摘录，不额外请求模型。可随时核对、编辑或撤销摘要。原聊天仍按每组最近 60 条保留。'));
    }
    $('aiMemory').onclick=()=>compression();
    function download() {
      const t=current();if(!t.items.length) return toast('还没有可导出的消息');
      const text='# '+title(t)+'\n\n'+t.items.map(m=>`## ${m.role==='user'?'我':'AI'}${m.time?' · '+new Date(m.time).toLocaleString('zh-CN'):''}\n\n${m.text}`+PawSources.export(m)).join('\n\n');
      exportChat(text);
    }
    function prompts() {
      const body=pop('提示词库');body.append(caption('点选后填入输入框，你可以继续编辑，不会自动发送。'));
      for(const [section,rows] of [['日常与专业',ideas],['工坊与打印',studioIdeas]]) {
        body.append(make('h4','',section));
        for(const row of rows) body.append(action(row[1]+' · '+row[2],row[0],()=>useIdea(row,rows===studioIdeas)));
      }
    }
    function useIdea(row,studio) {
      if(!canEdit()) return toast('请先完成当前请求');
      if(!env.mode(studio)) return;
      if(!studio) {current().persona=row[4];roles();}refresh();fill(row[3]);
    }
    function welcome() {
      const t=current();$('aiWelcome').hidden=!!t.items.length||blocked;
      const studio=t.studio;
      $('aiKicker').textContent=temporary?'临时对话':studio?'小爪 · 设计室':'小爪 AI';
      $('aiGreeting').textContent=studio?'一起做张标签':'今天，聊点什么？';
      $('aiIntro').textContent=studio?'写下想法，预览改稿效果。':'写作、学习，还是一起想办法？';
      $('ideaTitle').textContent=studio?'工坊灵感':'从这里开始';
      const list=$('aiIdeas');list.replaceChildren();
      for(const row of (studio?studioIdeas:ideas).slice(group*4,group*4+4)) {
        const b=make('button',''),tag=make('span','');tag.append(make('b','',row[1]),make('small','',row[2]));b.append(icon(row[0]),tag);
        b.onclick=()=>useIdea(row,studio);list.append(b);
      }
    }
    $('aiShuffle').onclick=()=>{group=1-group;welcome();};
    function persona() {return personas[current().persona];}
    function roles() {
      const list=$('aiPersonas');list.replaceChildren(make('strong','','回答风格'));
      const grid=make('div','ai-role-grid');list.append(grid);
      personas.forEach(([name,symbol],i)=>{
        const b=action(name,symbol,()=>{current().persona=i;save();roles();refresh();if(i!==5) options.open=false;},'role-choice');
        b.setAttribute('aria-pressed',current().persona===i);grid.append(b);
      });
      if(current().persona===5) {
        const edit=make('textarea','ai-textarea');edit.maxLength=2000;edit.value=current().custom;edit.placeholder='角色、语气、回答格式等，只在此会话使用';edit.setAttribute('aria-label','自定义指令');
        edit.oninput=()=>{current().custom=edit.value;clearTimeout(timer);timer=setTimeout(save,800);};edit.onblur=flush;list.append(edit);
      }
    }
    function scroll() {box.scrollTop=$('aiWelcome').hidden||$('aiFeedback').textContent?box.scrollHeight:0;jump();}
    const near=()=>box.scrollHeight-box.scrollTop-box.clientHeight<74;
    function jump() { $('aiLatest').hidden=!$('aiWelcome').hidden||near(); }
    box.onscroll=jump;$('aiLatest').onclick=scroll;
    addEventListener('resize',()=>{if(!$('aiPanel').hidden) {fit();jump();}});
    function more(m,i) {
      const body=pop('消息操作'),user=m.role==='user';
      body.append(action('复制全文','ic-copy-chat',()=>{copy(m.text);hide();}),
        action('引用到输入框','quote',()=>fill('> '+m.text.split('\n').join('\n> ')+'\n\n')),
        action('从这里开启分支','fork',()=>branch(i+1)),
        action('用这段文字制作标签','label-art',()=>toLabel(m.text)),
        action('删除这条消息','trash',()=>{
          if(!canEdit()) return toast('请先完成当前请求');
          const confirm=pop('确认删除？');confirm.append(caption('仅移除本机的这条消息，不影响已经应用的画布修改。'),
            action('确认删除','trash',()=>{const t=current();memory.cut(t,i);const j=user?i+1:i-1;
              if(!m.local&&!m.unpaired&&t.items[j]?.role===(user?'assistant':'user')) t.items[j]={...t.items[j],unpaired:true};
              t.items.splice(i,1);hide();save();paint();refresh();},'menu-item warn'));
        },'menu-item warn'));
      if(!user&&m.reasoning) body.append(action('复制思考内容','brain',()=>{copy(m.reasoning);hide();}));
    }
    function bubble(m,i) {
      const user=m.role==='user',el=make('article','bubble '+m.role),text=make('div','message-text');
      if(!user) {
        const head=make('div','reply-head');head.append(icon('sparkles'),make('strong','',m.local?'工坊记录':m.model||'小爪 AI'));
        if(m.time) head.append(make('small','',new Date(m.time).toTimeString().slice(0,5)));el.append(head);
        if(m.reasoning) el.append(thoughts(m.reasoning,settings.expand&&i===current().items.length-1));
        if(m.noSummary) el.append(make('small','no-thought','接口未返回可展示的思考内容'));
        markdown(text,m.text);
      } else {
        if(m.attach) el.append(make('small','attach-note',m.attach));text.textContent=m.text;
      }
      el.append(text);
      if(!user&&m.web) PawSources.render(m,el,text,{make,pop,action,caption,hide,post:env.post,copy});
      const bar=make('div','message-bar');
      if(!user&&m.info) bar.append(make('small','',m.info));
      bar.append(button(user?'复制问题':'复制回复','ic-copy-chat',()=>copy(m.text),'mini copy-reply'));
      if(user) bar.append(button('编辑后重问','ic-edit',()=>branch(i,m.text)));
      else if(!m.local&&!m.unpaired&&current().items[i-1]?.role==='user') bar.append(button('重新生成','repeat',()=>branch(i-1,current().items[i-1].text,true)));
      bar.append(button('引用','quote',()=>fill('> '+m.text.split('\n').join('\n> ')+'\n\n')),button('更多消息操作','ic-chat-more',()=>more(m,i)));
      el.append(bar);return el;
    }
    function header() {
      if(!$('aiPanel').hidden) $('sheetTitle').textContent=temporary?'临时对话':current().items.length?title(current()):'小爪 AI';
    }
    function paint() {
      header();const list=$('aiMessages');list.replaceChildren();
      if(blocked) list.append(make('p','remove-note','对话记录读取失败，已暂停写入。'));
      current().items.forEach((m,i)=>list.append(bubble(m,i)));
      input.value=current().draft;welcome();roles();fit();scroll();if(!$('aiDrawer').hidden) renderThreads();
    }
    function choose(t,temp=false,hit=-1) {
      $('toast').hidden=true;flush();reset();temporary=temp?t:null;if(!temp) index=threads.indexOf(t);
      group=0;hide();expand(false);save();paint();refresh();
      if(hit>=0) {
        const target=$('aiMessages').querySelectorAll('article')[hit];
        if(target) {target.scrollIntoView({block:'center'});target.classList.add('found');}
      }
    }
    function create(temp=false) {
      if(temp) return choose(empty(),true);
      const blank=threads.find(t=>!t.items.length&&!t.draft&&!t.name&&!t.pin&&!t.custom&&t.system===null);
      if(blank) {Object.assign(blank,empty());return choose(blank);}
      if(threads.length>=24) return toast('已达 24 个会话，请先删除旧对话');
      const t=empty();threads.push(t);choose(t);
    }
    function branch(end,text='',again=false) {
      if(!canEdit()) return toast('请先完成当前请求');
      if(!temporary&&threads.length>=24) return toast('已达 24 个会话，请先删除一个会话');
      const t=current(),question=t.items[end],b={...t,name:clip(title(t),30)+' · 分支',pin:false,draft:text,items:t.items.slice(0,end)};
      memory.cut(b,end);
      if(!temporary) threads.push(b);
      choose(b,!!temporary);if(!text) return;
      input.focus();
      if(again&&!question?.attach&&!t.studio) retry();
      else toast(question?.attach?'已保留问题，请重新选择附件或画布':'已在分支中打开，原对话不变');
    }
    function renderThreads() {
      const list=$('aiThreads');list.replaceChildren();const query=$('aiSearch').value.trim().toLowerCase();
      for(const t of [...threads].sort((a,b)=>Number(b.pin)-Number(a.pin))) {
        const hit=query?t.items.findIndex(m=>m.text.toLowerCase().includes(query)):-1;
        if(query&&hit<0&&!title(t).toLowerCase().includes(query)&&!t.draft.toLowerCase().includes(query)) continue;
        const row=make('div',current()===t?'thread current':'thread'),select=make('button','thread-name'),del=make('button','remove-note');
        const text=make('span',''),sub=make('small','');text.append(make('b','',title(t)),sub);
        if(hit>=0) {
          const s=t.items[hit].text,pos=s.toLowerCase().indexOf(query);
          sub.append(s.slice(Math.max(0,pos-6),pos),make('mark','',s.slice(pos,pos+query.length)),s.slice(pos+query.length,pos+query.length+30));
        } else sub.textContent=(t.draft?'草稿 · ':'')+`${t.items.length} 条消息`+(t.studio?' · 工坊':'');
        select.append(text);del.append(icon('trash'));del.setAttribute('aria-label','删除对话');
        select.setAttribute('aria-pressed',current()===t);select.onclick=()=>choose(t,false,hit);
        const pin=button(t.pin?'取消置顶':'置顶对话','pin',()=>{t.pin=!t.pin;save();renderThreads();});pin.setAttribute('aria-pressed',t.pin);
        const edit=button('重命名对话','ic-edit',()=>{
          const field=make('input','');field.maxLength=40;field.value=title(t);field.setAttribute('aria-label','对话名称');
          const finish=()=>{if(field.value.trim()) t.name=field.value.trim();save();header();renderThreads();};
          field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing) finish();};
          row.replaceChildren(field,action('完成','tick',finish));field.focus();field.select();
        });
        del.onclick=()=>{
          if(!del.classList.contains('confirm')) {
            del.classList.add('confirm');del.textContent='确认删除';del.setAttribute('aria-label','确认删除');
            setTimeout(()=>{del.classList.remove('confirm');del.replaceChildren(icon('trash'));del.setAttribute('aria-label','删除对话');},3500);return;
          }
          const active=threads[index];threads.splice(threads.indexOf(t),1);if(!threads.length) threads.push(empty());
          index=Math.max(0,threads.indexOf(active));if(t===active&&!temporary) {choose(threads[index]);drawer();}else {save();renderThreads();}
        };
        row.append(pin,select,edit,del);list.append(row);
      }
      if(!list.children.length) list.append(caption('没有找到匹配的对话'));
      $('threadCount').textContent=`仅存本机 · ${threads.length} / 24 个对话 · 每个保留最近 60 条`;
    }
    function drawer() {hide();renderThreads();modal('aiDrawer','aiHide');$('aiHistory').setAttribute('aria-expanded','true');}
    $('aiSearch').oninput=renderThreads;$('aiHistory').onclick=drawer;$('aiHide').onclick=$('aiPopClose').onclick=hide;
    for(const id of ['aiDrawer','aiOverlay']) $(id).onclick=e=>{if(e.target===$(id)) hide();};
    $('aiCreate').onclick=$('aiNew').onclick=()=>create();$('aiTemp').onclick=()=>create(true);
    function add(role,text,extra={},follow=true) {
      const thread=current();thread.items.push({role,text:clip(text,262144),time:Date.now(),...extra});
      const trimmed=thread.items.length>60;
      if(trimmed) {memory.shift(thread,thread.items.length-60);thread.items.splice(0,thread.items.length-60);}
      if(!temporary) {threads.splice(index,1);threads.unshift(thread);index=0;save();}
      if(trimmed) {if(!$('aiPanel').hidden) paint();}
      else if(!$('aiPanel').hidden) {
        header();$('aiWelcome').hidden=true;
        const list=$('aiMessages');list.append(bubble(thread.items[thread.items.length-1],thread.items.length-1));if(follow) scroll();else jump();
      }
    }
    function leave() {flush();temporary=null;hide();expand(false);input.value='';$('aiMessages').replaceChildren();}
    return {paint,compression,markMemory,saveMemory,add,scroll,jump,near,hide,flush,leave,save,settings,persona,current,roles,pop,action,caption,expand,draft,fill,prompts,
      updatePrefs,isTemp:()=>!!temporary,welcome:()=>{group=0;welcome();},back:()=>{
        if(!$('aiDrawer').hidden||!$('aiOverlay').hidden) {hide();return true;}
        if(options.open) {options.open=false;return true;}
        if($('aiRequest').classList.contains('expanded')) {expand(false);return true;}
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
      if(b.closest('.panel-head')) {moved=false;return;}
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
