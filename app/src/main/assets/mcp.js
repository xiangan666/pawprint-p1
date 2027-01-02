/* The transport owns credentials, leases and session IDs. No direct native
 * methods, JS names, file names or selectors are ever supplied by a client. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const fail=(message,code='invalid')=>{throw Object.assign(Error(message),{code});};
  const check=(ok,...error)=>{if(!ok) fail(...error);};
  const safeError=e=>({ok:false,code:typeof e?.code==='string'?e.code:'invalid',
    error:e?.constructor===Error&&/^[^\r\n\/\\]{1,180}$/u.test(e.message)&&/[\u4e00-\u9fa5]/u.test(e.message)?e.message:'请求失败，请检查参数和当前页面'});
  // Validate the same small subset of JSON Schema we advertise. Layer-specific
  // property types, group membership and references are checked by PawAiOps.
  function validate(s,v) {
    if(s.type==='object') return v&&typeof v==='object'&&!Array.isArray(v)&&(!s.properties||
      s.required.every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>Object.hasOwn(s.properties,k)&&validate(s.properties[k],v[k])));
    if(s.type==='array') return Array.isArray(v)&&v.length>=s.minItems&&v.length<=s.maxItems&&v.every(x=>validate(s.items,x))&&(!s.uniqueItems||new Set(v).size===v.length);
    if(s.type==='string') return typeof v==='string'&&v.trim()&&v.length<=s.maxLength&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]/u.test(v)&&(!s.enum||s.enum.includes(v))&&(!s.pattern||new RegExp(s.pattern,'u').test(v));
    if(s.type==='boolean') return typeof v==='boolean';
    return Number.isFinite(v)&&(s.type==='number'||Number.isInteger(v))&&v>=s.minimum&&v<=s.maximum;
  }
  window.PawMcp=env=>{
    const {post,native,boards,get,confirmAction,closeSheet,toast}=env;
    const entries=new Map(),tools=[],tickets=new Map();
    let pending=null,running=false,starting=0,serial=Date.now(),fingerprint='',revision=0,recording=null;
    const online=()=>running&&native.mcpForeground()&&!document.hidden;
    function version() {
      const {cfg,copies,autoUpdates,designs,saved,profile,session,epoch,status}=get();
      const value=JSON.stringify([boards.version(),boards.id(),boards.state().printId,session,epoch,status,
        cfg.w,cfg.h,cfg.density,cfg.speed,cfg.light,cfg.gap100,cfg.offsetX,cfg.offsetY,cfg.contentScale,cfg.shiftDots,
        profile,copies,env.queue.range(),autoUpdates,recording,env.ai.app.parts.names(),...([designs,saved].map(list=>list.map(d=>[d.id,d.name,d.key])))]);
      if(value!==fingerprint) {fingerprint=value;revision++;}
      return 'v'+revision;
    }
    const context=()=>{
      const {tab,session,epoch,status,sending}=get();
      return JSON.stringify([version(),tab,session,epoch,status,sending]);
    };
    function register(name,description,spec,run,mode='write') {
      if(mode==='write') spec={version:{type:'string',maxLength:64,description:'使用最近一次 status 或成功调用返回的 version'},...spec};
      const inputSchema={type:'object',properties:{},required:[],additionalProperties:false};
      for(const [key,shape] of Object.entries(spec)) {
        if(!key.endsWith('?')) inputSchema.required.push(key);
        inputSchema.properties[key.replace(/\?$/,'')]=shape;
      }
      tools.push({name,description,inputSchema});entries.set(name,{run,mode,inputSchema});
    }
    function finish(t,state) {
      if(!t||!['pending_confirmation','submitted'].includes(t.state)) return;
      clearTimeout(t.timer);t.state=state;t.run=null;
      if(pending===t) pending=null;
    }
    function invalidate(t,state='expired') {
      const close=pending===t&&t.shown&&get().sheet==='confirm';
      finish(t,state);if(close) closeSheet();
    }
    function still(t) {
      const {sheet,sending,editing}=get();
      return pending===t&&t.alive()&&Date.now()<t.deadline&&performance.now()<t.until&&t.context===context()&&
        (!sheet||t.shown&&sheet==='confirm')&&!sending&&!editing;
    }
    function review() {
      const t=pending;if(!t) return;
      if(!still(t)||t.shown&&!online()) return invalidate(t);
      if(t.shown||!online()) return;
      t.shown=true;
      confirmAction('来自同机 MCP 的请求','MCP · '+t.question,'确认执行',()=>{
        // closeSheet clears the callback before invoking it. Claim the ticket
        // before running any effect, not after a possibly reentrant UI update.
        if(!still(t)||!online()) {invalidate(t);return toast('请求已过期，未执行');}
        const run=t.run;finish(t,'submitted');
        try {
          const result=run();
          if(result!=='submitted') finish(t,result||'completed');
          if(t.state==='completed') toast('MCP 请求已完成');
        } catch (_) {finish(t,'failed');toast('请求未完成，请检查当前状态');}
      },()=>finish(t,'rejected'));
    }
    function ticket(e,id) {
      const t=tickets.get(id);check(t&&t.owner===e.client,'找不到本会话的请求','not_found');return t;
    }
    function execute(e) {
      const leased=()=>running&&native.mcpValid(e.request);
      if(!leased()) return;
      let staged=null;
      try {
        if(pending&&!still(pending)) invalidate(pending);
        const entry=entries.get(e.tool),args=JSON.parse(e.args);
        check(entry&&validate(entry.inputSchema,args),'不支持的工具、参数缺失或值越界');
        const {sheet,sending,editing,transfer}=get();
        if(entry.mode==='write') {
          const choosing=e.tool==='printer_connect'&&sheet==='devices';
          check(!pending&&(!sheet||choosing)&&!editing&&!sending&&!transfer,'请先处理手机上的操作或等待打印完成','busy');
          check(args.version===version(),'目标已变化，请先重新读取状态','stale');
          delete args.version;
        }
        function guard() {check(leased(),'请求已过期','expired');}
        const confirm=(question,run)=>{
          guard();check(!pending&&!staged&&!get().sheet,'有操作等待处理','busy');
          if(tickets.size>=48) {
            const old=[...tickets.values()].find(t=>!['submitted','pending_confirmation'].includes(t.state));
            check(old,'等待中的任务过多','busy');tickets.delete(old.ticket);
          }
          const ticket='r'+(++serial).toString(36),owner=e.client;
          staged={ticket,owner,state:'pending_confirmation',question,run,context:context(),deadline:Date.now()+120000,until:performance.now()+120000,
            alive:()=>running&&tickets.has(ticket)&&native.mcpAlive(owner)};
          return {ticket,state:staged.state,wait:'请在两分钟内回到爪印工坊确认，之后用 result 查询；请勿重发'};
        };
        // Background calls must be checked again immediately before applying
        // expensive candidates; pending operations get no lease until replied.
        const track={valid:()=>staged?.state==='submitted'&&staged.alive()&&online(),finish:state=>finish(staged,state)};
        guard();const data=entry.run(args,{guard,confirm,track,ticket:id=>ticket(e,id),recording});
        const response=JSON.stringify({ok:true,...data,version:version()});guard();
        if(!native.mcpReply(e.request,response)||!staged) return;
        tickets.set(staged.ticket,staged);pending=staged;
        staged.timer=setTimeout(()=>{if(pending===staged) invalidate(staged);},120000);
        review();
      } catch (error) {
        if(leased()) native.mcpReply(e.request,JSON.stringify(safeError(error)));
      }
    }
    const id={type:'string',maxLength:64};
    register('result','查询本会话确认单。submitted 尚未确认出纸；unknown 须核对实物，不能自动重试。',{ticket:id},(a,c)=>({state:c.ticket(a.ticket).state}),'read');
    register('cancel','仅撤销本会话尚未确认的请求；已经提交的纸张不能撤回。',{ticket:id},(a,c)=>{
      const t=c.ticket(a.ticket);check(t.state==='pending_confirmation','该操作已不再等待确认');invalidate(t,'cancelled');return {state:t.state};
    },'control');
    PawMcpTools({...env,register,check,online});
    function update(message) {
      $('mcpConnection').hidden=!running;$('mcpStart').hidden=running;
      $('mcpHint').textContent=running?'服务已开启 · 限本机':'已关闭 · 允许同机 DSH 编辑';
      $('mcpStatus').textContent=message||(running?`已开启 · ${tools.length} 个工具 · 仅本机可用`:'服务已关闭。开启后仅允许同一部手机上的授权客户端连接。');
      for(const id of ['mcpStart','mcpRotate','mcpStop','mcpToken']) $(id).disabled=!!starting;
    }
    function control(action) {
      if(typeof native?.mcpValid!=='function') return toast('请在新版 Android 应用中使用');
      if(starting) return;
      if(action==='mcpStop'||action==='mcpRotate') reset();
      starting=++serial;update('正在处理…');
      post(action,{request:starting,...(action==='mcpStart'?{tools:JSON.stringify({tools})}:{})});
      const token=starting;
      setTimeout(()=>{if(starting===token){starting=0;update('未收到服务状态，请返回后重新查看');}},10000);
    }
    function reset() {
      running=false;if(pending) invalidate(pending);tickets.clear();fingerprint='';
    }
    for(const id of ['mcpStart','mcpRotate','mcpStop','mcpToken']) $(id).onclick=()=>control(id);
    $('toMcp').addEventListener('click',()=>{if(typeof native?.mcpValid==='function') post('mcpStatus',{request:++serial});});
    document.addEventListener('visibilitychange',review);
    window.addEventListener('pagehide',reset);
    function event(e) {
      if(e.type==='mcpCall') {execute(e);return;}
      if(e.request&&starting&&e.request!==starting) return;
      if(e.request===starting) starting=0;
      if(!e.running) reset();else running=true;
      if(typeof e.recording==='boolean') recording=e.recording;
      $('mcpAddress').textContent=running?'http://127.0.0.1:'+e.port+'/mcp':'';
      update(e.error);review();
    }
    return {event,review,logs:enabled=>{recording=enabled;}};
  };
})();
