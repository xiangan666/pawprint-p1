/* Network tools are opt-in. Never turn links in ordinary model text into actions. */
(() => {
  'use strict';
  const names={gpt:'GPT 原生',deepseek:'DeepSeek 原生',search:'DeepSeek 独立搜索'};
  const states={done:'已返回搜索信息',partial:'部分搜索失败',failed:'搜索失败',unconfirmed:'接口未确认搜索'};
  function valid(row) {
    if(typeof row?.url!=='string'||row.url.length>2048||/[\s\\\u0000-\u001f\u202a-\u202e]/.test(row.url)) return false;
    try {const u=new URL(row.url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&/^[a-z0-9.-]+\.[a-z]{2,63}$/.test(u.hostname)&&!u.hostname.endsWith('.local');}catch{return false;}
  }
  const rows=m=>Array.isArray(m.sources)?m.sources.filter(valid).slice(0,16):[];
  const title=m=>`${names[m.web]||'联网'} · ${states[m.searchStatus]||states.unconfirmed}`;
  window.PawSources={
    export:m=>m.web?'\n\n'+[title(m),...rows(m).map((r,i)=>`[${i+1}] ${r.cited?'引用':'参考'} ${r.title||''} ${r.url}`)].join('\n\n'):'',
    render(m,el,text,{make,pop,action,caption,hide,post,copy}) {
      const list=rows(m),line=make('div','source-line');line.append(caption(title(m)));
      const inspect=(r,i)=>{
        const body=pop((r.cited?'引用':'参考资料')+' '+(i+1));
        body.append(make('h4','',String(r.title||new URL(r.url).hostname)),make('pre','file-preview',r.url),caption('外部网页未经核实。打开后由浏览器访问完整地址。'),
          action('在浏览器中打开','compass',()=>{hide();post('aiSource',{url:r.url});}),action('复制网址','ic-copy-chat',()=>copy(r.url)));
      };
      if(list.length) line.append(action(`来源 ${list.length}`,'compass',()=>{
        const body=pop('搜索来源');body.append(caption('「引用」来自接口标注；「参考」不代表已逐条引用。'));
        list.forEach((r,i)=>body.append(action(`[${i+1}] ${r.cited?'引用':'参考'} · ${r.title||new URL(r.url).hostname}`,null,()=>inspect(r,i)),caption(new URL(r.url).hostname)));
      },'source-btn'));
      list.forEach((r,i)=>{if(r.cited) line.append(action(`[${i+1}]`,null,()=>inspect(r,i),'source-btn'));});el.append(line);
    }
  };
  window.PawChatTools=({chat,get,make,toast,choose,network,manage,send})=>{
    const {pop,action,caption,hide,settings}=chat;
    function providers() {
      const c=get();if(!c?.profiles?.length) return manage();
      const body=pop('切换供应商');body.append(caption('切换后，下一问会按偏好携带本会话正文和摘要。若不希望跨服务共享，请先新建对话。'));
      for(const p of c.profiles) body.append(action((c.profile===p.id?'✓ ':'')+p.name+' · '+p.model,'sparkles',()=>{hide();if(c.profile!==p.id) choose(p.id);}),caption(p.host+' · '+p.protocol));
      body.append(action('管理连接与搜索密钥','tune',()=>{hide();manage();}));
    }
    function web() {
      const body=pop('联网搜索'),c=get();
      body.append(caption('仅当前普通对话。原生搜索由所选接口决定是否调用，可能额外计费；切换会话或进入工坊即关闭。'));
      for(const [id,label,info] of [['','关闭联网','不启用搜索工具'],['gpt',names.gpt,'Responses 或支持搜索的 Chat 模型'],['deepseek',names.deepseek,'需模型端支持 deepseek_web_search'],['search',names.search,'仅确认的关键词发给 DeepSeek，资料再随问题发给当前模型。']]) {
        const b=action((network.get()===id?'✓ ':'')+label,id?'compass':'x',()=>{network.set(id);hide();});b.dataset.web=id;
        if(id==='gpt'&&c?.protocol==='MESSAGES'||id==='search'&&!c?.hasSearchKey) b.disabled=true;
        body.append(b,caption(info+(id==='search'&&!c?.hasSearchKey?' 请先配置独立密钥。':'')));
      }
      body.append(action('管理连接与搜索密钥','tune',()=>{hide();manage();}));
    }
    function confirmQuery(prompt) {
      const body=pop('确认搜索词'),box=make('textarea','prompt-field');box.id='webQuery';box.maxLength=1000;box.rows=4;box.value=PawExchange.clip(prompt,1000);
      body.append(caption('仅下方文字将发送至 api.deepseek.com 搜索；请移除隐私。原问题、所选附件和检索资料会发给当前模型。'),box,
        action('搜索并发送','compass',()=>{const q=box.value.trim();if(!q) return toast('请输入搜索词');hide();send(q);}));
    }
    function system(global=false) {
      const t=chat.current(),temporary=chat.isTemp(),body=pop('系统提示词');
      const edit=make('textarea','prompt-field'),name=make('input','prompt-field');edit.id='systemText';edit.rows=6;edit.placeholder='填写指令，留空使用内置助手';edit.maxLength=8000;
      edit.value=global?settings.system:t.system??settings.system;name.id='systemName';name.maxLength=32;name.placeholder='模板名（同名会更新）';
      function apply(kind) {
        if(kind==='default') {settings.system=edit.value.trim();chat.updatePrefs();}
        else {t.system=kind==='reset'?null:edit.value.trim();if(!temporary) chat.save();}
        pawLog('SYSTEM');hide();toast(kind==='default'?'已设置默认指令，会话专用指令优先':kind==='reset'?'已恢复跟随默认':'当前会话已更新');
      }
      body.append(caption('只用于普通对话，和回答风格一同发送。工坊、压缩与 Ubuntu 使用各自指令。'),caption(global?'编辑默认指令':t.system===null?'当前跟随默认':'本会话有专用指令'),edit,
        action('用于当前会话','ic-chat',()=>apply('thread')),action('当前会话跟随默认','reset',()=>apply('reset')));
      if(!temporary) body.append(action('设为默认指令','tune',()=>apply('default')),name,action('保存为模板','bookmark',()=>{
        const n=name.value.trim(),text=edit.value.trim();if(!n||!text) return toast('请填写指令和模板名');
        const others=settings.library.filter(p=>p.name!==n);if(others.length>=24) return toast('最多保存 24 份模板');
        settings.library=[{name:n,text},...others];chat.updatePrefs();draw();
      }));
      else body.append(caption('临时会话不写入专用指令或模板。'));
      const library=make('div','prompt-templates');body.append(library);
      function draw(){library.replaceChildren();for(const p of settings.library) {
        const row=make('div','');row.append(action(p.name,'filetext',()=>{edit.value=p.text;name.value=p.name;edit.focus();}));
        if(!temporary) row.append(action('删除',null,()=>{const b=pop('删除模板？');b.append(caption(p.name),action('确认删除','trash',()=>{settings.library=settings.library.filter(x=>x!==p);chat.updatePrefs();system(global);}));}));
        library.append(row);
      }}draw();
    }
    return {providers,web,confirmQuery,system,names};
  };
})();
