/* A confirmed batch owns only immutable print payloads, never live editor objects. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id);

  function selection({boards,printId},mode,text) {
    const numbers=boards.map((_,i)=>i+1);
    if(mode==='all') return numbers;
    if(mode==='current') return numbers.filter(n=>boards[n-1].id===printId);
    const chosen=new Set(),limit=boards.length;
    for(const part of text.normalize('NFKC').split(/[,、;]/)) {
      const match=/^\s*(\d+)(?:\s*[-–—~至]\s*(\d+))?\s*$/.exec(part);
      if(!match) throw new Error('请输入页码，如 1-3，5');
      const a=Number(match[1]),b=Number(match[2]??a);
      if(a<1||b<1||a>limit||b>limit) throw new Error(`页码超出范围：仅有第 1 至 ${limit} 页`);
      if(a>b) throw new Error('连续范围请从小到大填写');
      for(let n=a;n<=b;n++) chosen.add(n);
    }
    return numbers.filter(n=>chosen.has(n));
  }

  window.PawQueue=({boards,prepare,context,confirmAction,deviceSheet,toast,post,busy,feed})=>{
    const mode=$('rangeMode'),input=$('pageNumbers'),summary=$('rangeSummary');
    let batch=null,waiting=null,finishing=null,serial=0,revision=0,version=boards.version();

    // A range belongs to one revision of the workspace and one submission.
    function resetRange() {
      version=boards.version();revision++;mode.value='current';input.value='';
    }
    function selected(state) {
      if(version!==boards.version()) resetRange();
      const numbers=selection(state,mode.value,input.value);
      if(!boards.printable()&&(mode.value==='current'||numbers.some(n=>state.boards[n-1].id===boards.id())))
        throw Error('请先保存当前画布，或明确选择其他已保存页');
      return numbers;
    }

    function note(text='',problem=false) {
      $('queueInfo').hidden=!text;
      $('queueStatus').textContent=text;
      $('queueStatus').classList.toggle('problem',problem);
      $('stopQueue').hidden=!batch||batch.stopped||batch.index+1===batch.pages.length;
    }
    function refresh() {
      const state=boards.state(),{copies,sending}=context();
      mode.disabled=input.disabled=sending;
      let numbers=[],error='';
      try { numbers=selected(state); }
      catch(e) {error=e.message;}
      input.hidden=mode.value!=='custom';
      const current=state.boards.findIndex(b=>b.id===state.printId)+1;
      const preview=boards.printable()?`预览 ${current}/${state.boards.length} · `:'';
      summary.textContent=error||`${preview}出纸 ${numbers.join(' → ')} · 共 ${numbers.length*copies} 张`;
      summary.classList.toggle('problem',!!error);
      input.setAttribute('aria-invalid',String(!!error));
      return numbers;
    }
    function change() { version=boards.version();revision++;if(!batch) note();refresh(); }
    mode.onchange=change;input.oninput=change;
    function range() {
      let pages=[];
      try {pages=selected(boards.state());} catch (_) { /* Invalid input is not a range. */ }
      return {mode:mode.value,pages};
    }
    function setRange(value) {
      if(context().sending) throw Error('请等待打印结束');
      const next=['all','current'].includes(value)?value:'custom';
      selection(boards.state(),next,value); // Validate before changing either control.
      mode.value=next;if(next==='custom') input.value=value;change();
    }

    function check(forceConfirm=false,remote=null) {
      if(context().sending||context().status==='connecting'||!remote&&document.hidden) return;
      const probe=remote?.probe;
      note();
      const numbers=probe?[1]:refresh();
      if(!numbers.length) return toast(summary.textContent);
      const saved=boards.state(),{session,epoch,status,dpi,width}=context(),before=revision,edit=boards.version();
      const copies=probe?1:context().copies;
      const pages=[],errors=[];
      // Encode every page once, before any part of this batch can reach Android.
      for(const number of numbers) {
        const row=saved.boards[number-1];
        try {
          const {payload,report}=probe?{payload:probe,report:{}}:prepare(row.cfg,copies);
          const {w,h}=payload;
          if(report.error) errors.push(`第 ${number} 页：${report.error}`);
          else if((dpi&&dpi!==203)||(width&&w*8>(width>96?width:width*8))) {
            errors.push(`第 ${number} 页：打印机分辨率或纸宽不匹配`);
          } else pages.push({number,name:probe?'轻量测试':row.name,payload,heavy:report.heavy,warning:report.warning||report.borderRisk});
        } catch (_) {errors.push(`第 ${number} 页：标签生成失败，请检查画布`);}
      }
      if(errors.length) {
        note(errors.join('；'),true);toast(errors[0]);return;
      }
      if(status!=='ready') return remote?false:deviceSheet();
      // A remote job always has a unique queue identity, even for one page.
      const queued=!!remote||saved.boards.length>1;
      if(queued&&(!session||serial+pages.length>32767)) return toast('请重新连接 P1 后确认打印');
      const heavy=pages.some(p=>p.heavy),dark=pages.some(p=>p.payload.density>10);
      const start=()=>{
        const now=context(),latest=boards.state();
        if(now.sending||now.status!=='ready'||session!==now.session||epoch!==now.epoch||document.hidden||
            revision!==before||edit!==boards.version()||!probe&&copies!==now.copies||saved.boards!==latest.boards||saved.printId!==latest.printId||remote&&!remote.valid()) {
          return toast('连接、页面或打印范围已改变，请重新确认');
        }
        resetRange();
        if(!queued) {
          busy(true);
          post('print',{...pages[0].payload,session,epoch,job:0,pageKey:0});
          return;
        }
        batch={session,epoch,copies,pages,index:0,stopped:false,remote};
        send();return true;
      };
      if(pages.length===1&&!heavy&&!forceConfirm) return start();
      const description=pages.map(({number,name,payload:p,heavy,warning})=>
        `第 ${number} 页 · ${name} · ${p.w} × ${p.h} mm · ${p.light?'轻印':'标准'} · 浓度 ${p.density} / 速度 ${p.speed}`+
        (p.density>10?' · 高浓度':'')+(heavy?' · 大面积黑色':'')+(warning?' · '+warning:''));
      const mixed=new Set(pages.map(p=>p.payload.w+'x'+p.payload.h)).size>1;
      const lines=[`${pages.length} 页，每页 ${copies} 张，共 ${copies*pages.length} 张。按以下顺序打印已保存版本：`,...description];
      if(mixed) lines.push('含多种纸型，请确认已装纸张适用。需换纸时请分批打印。');
      if(heavy) lines.push('建议减少黑色填充，先试印一张。');
      if(heavy||dark) lines.push('若出现过打印时突然关机，请取消，先开启轻印模式。');
      if(remote) return {start,description:probe?`打印 1 张 ${probe.w} × ${probe.h} mm 轻量测试页，不使用画布内容。`:lines.join('\n')};
      confirmAction(heavy?'确认大面积黑色打印':pages.length>1?'确认打印顺序':'确认打印',lines.join('\n'),
        heavy||dark?'继续打印':`打印 ${copies*pages.length} 张`,start);
      return true;
    }

    const matches=(evt,key)=>!!key&&evt.session===key.session&&evt.job===key.job&&evt.pageKey===key.pageKey;
    const page=()=>batch.pages[batch.index];
    function stop(message='已停止后续打印') {
      revision++;
      if(!batch||batch.stopped) return;
      batch.stopped=true;
      note(`${message}。第 ${page().number} 页已提交，请核对出纸。`,true);
    }
    $('stopQueue').onclick=()=>stop();
    document.addEventListener('visibilitychange',()=>{ if(document.hidden) stop(); });
    window.addEventListener('pagehide',()=>stop());

    function end(text,problem=false,outcome=problem?'unknown':'completed') {
      clearTimeout(waiting?.timer);
      finishing=context().status==='printing'?waiting:null;
      const remote=batch.remote;
      batch=waiting=null;
      busy(false);note(text,problem);toast(text);
      remote?.finish(outcome);
    }
    function expired() {
      if(Date.now()<waiting.deadline) return false;
      end(`第 ${page().number} 页回执超时，已停止后续打印，请核对出纸。`,true);
      post('sync');return true;
    }
    function send() {
      const {session,epoch,copies,index,pages}=batch;
      const job=-(++serial),pageKey=2*serial,timeout=41000+14000*copies;
      const ticket=waiting={job,pageKey,session,deadline:Date.now()+timeout,success:false};
      ticket.timer=setTimeout(()=>{if(waiting===ticket) expired();},timeout);
      busy(true);
      note(`正在打印第 ${page().number} 页 · ${index+1}/${pages.length}`);
      post(batch.remote?.probe?'probe':'print',{...page().payload,session,epoch,job,pageKey});
    }
    function result(evt) {
      if(!matches(evt,waiting)||expired()) return;
      if(evt.ok!==true) {
        $('lastJob').open=true;
        end(`第 ${page().number} 页：${evt.message||'未收到成功回执'}。已停止后续打印。`,true,/未知|超时|未收到/.test(evt.message)?'unknown':'failed');
        return;
      }
      waiting.success=true;
      if(!batch.stopped) note(`第 ${page().number} 页已收到回执，等待设备就绪…`);
    }
    function state(evt) {
      const {session,status,epoch}=context();
      if(UNAVAILABLE.has(status)) revision++;
      if(Number.isInteger(evt.queued)) serial=Math.max(serial,evt.queued);
      if(status!=='printing') finishing=null;
      if(!batch) return;
      if(session!==batch.session||UNAVAILABLE.has(status)) {
        end(`连接已改变，已停止后续打印。请核对第 ${page().number} 页出纸。`,true);return;
      }
      if(epoch!==batch.epoch||document.hidden||batch.remote&&!batch.remote.valid()) stop();
      // A sync or ready preceding success cannot release a second page.
      if(status!=='ready'||!matches(evt,waiting)||!waiting.success||expired()) return;
      clearTimeout(waiting.timer);
      feed();
      if(batch.stopped) return end(`已停止后续打印，已收到第 ${page().number} 页回执。`,false,'stopped');
      if(++batch.index===batch.pages.length) return end(`打印完成 · ${batch.pages.length} 页，共 ${batch.pages.length*batch.copies} 张`);
      send();
    }
    const UNAVAILABLE=new Set(['offline','connecting']);
    function progress(evt) {
      if(matches(evt,waiting)&&!batch.stopped&&!waiting.success&&batch.copies>1)
        note(`第 ${page().number} 页 · 第 ${evt.copy}/${batch.copies} 张`);
    }
    return {check,range,setRange,refresh,stop,state,result,progress,active:()=>!!batch,
      accepts:evt=>matches(evt,waiting||finishing),
      reset:()=>{serial=0;finishing=null;},
      error:message=>{if(batch)end(`第 ${page().number} 页：${message}，已停止后续打印`,true);}};
  };
})();
