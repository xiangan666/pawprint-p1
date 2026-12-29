(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const levels=new Map([['none','关闭'],['minimal','极低'],['low','低'],['medium','中'],['high','高'],['xhigh','超高'],['max','最高']]);
  function thinking(config) {
    if(!config?.configured) return '';
    if(config.reasoningSupported===false) return '不支持思考';
    if(config.protocol==='MESSAGES') return Number.isInteger(config.budget)&&config.budget>0?'预算 '+config.budget:'思考 自动';
    return '思考 '+(levels.get(config.effort)||'自动');
  }
  window.PawAiPanel=env=>{
    const {boards,make,icon,render,showSheet,closeSheet,post,toast,native}=env;
    const app=PawStudioAI(env);
    let seq=Date.now(),configId,config,currentJob,review,selection,opened=false;
    const chat=PawChat({...env,reset,refresh});
    const feedback=(msg,bad=false)=>{
      $('aiFeedback').textContent=msg;$('aiFeedback').classList.toggle('problem',bad);
      if(bad&&opened) chat.scroll();
    };
    function setup(edit) {
      if(!native) return toast('请在 Android 版中配置中转站');
      if(configId) return;
      configId=++seq;if(opened) refresh();post('aiConfig',{request:configId,edit});
    }
    function draw(b) {
      const canvas=make('canvas','');render(canvas,b.cfg);return canvas;
    }
    function refresh() {
      const count=selection.size,vision=$('aiImages').checked;
      const single=count===1&&selection.has(boards.id());
      $('aiScope').textContent=!count?'不附画布':single?'当前画布':`${count} 张画布`;
      $('aiImageCount').textContent=count&&vision?'截图':'';
      $('aiMode').textContent=!count?'':$('aiDirect').checked?'直接编辑':'先预览';
      $('aiOptions').querySelector('summary').setAttribute('aria-label',
        ['附带内容与编辑选项',...['aiScope','aiImageCount','aiMode'].map(id=>$(id).textContent)].filter(Boolean).join('，'));
      $('aiNone').setAttribute('aria-pressed',!count);$('aiCurrent').setAttribute('aria-pressed',single);
      $('aiAll').setAttribute('aria-pressed',!single&&count===boards.list().length);
      $('aiImages').disabled=!count;
      $('aiPrivacy').textContent=(config?.endpoint?`发送到 ${config.endpoint}。`:'')+'包含近期对话、工坊状态和相关库名称。'+(count?`附带已选画布图层（含隐藏文字和码值）${vision?'及截图':''}，不附原图。`:'本次不附带画布内容。');
      const effort=thinking(config),model=config?.configured?config.model:'选择模型';
      $('aiModel').textContent=model;$('aiEffort').textContent=effort;$('aiEffort').hidden=!effort;
      const label=effort?`${model}，${effort}，更改模型与思考强度`:'选择模型与思考强度';
      $('aiConfigure').title=label;$('aiConfigure').setAttribute('aria-label',label);
      $('aiConfigure').disabled=!!configId||!!currentJob||!!review;
      $('aiRequest').hidden=!!review;$('aiOptions').hidden=!!currentJob;$('aiPrompt').disabled=!!currentJob;
      $('aiDecision').hidden=!review;
      $('aiUndo').hidden=!boards.canUndo()||!!currentJob||!!review;
      $('aiTools').hidden=!!review||!!currentJob||($('aiUndo').hidden&&!boards.pending());
      $('aiRequest').classList.toggle('waiting',!!currentJob);
      $('aiSend').classList.toggle('stop',!!currentJob);
      $('aiSend').setAttribute('aria-label',currentJob?'取消':!config?.configured?'设置 AI':'发送');
      $('aiSend').replaceChildren(icon(currentJob?'ic-stop':!config?.configured?'tune':'ic-send'));
      $('aiSend').disabled=!!configId;
      for(const b of $('aiTiles').children) b.setAttribute('aria-pressed',selection.has(b.dataset.id));
    }
    function tilesForBoards() {
      const ids=boards.list().map(b=>b.id);
      selection=new Set([...selection].filter(id=>ids.includes(id)));
      const tiles=$('aiTiles');tiles.replaceChildren();
      for(const b of boards.list()) {
        const button=make('button','');button.dataset.id=b.id;
        button.append(draw(b),make('span','',b.name));
        button.onclick=()=>{if(selection.has(b.id)) selection.delete(b.id);else selection.add(b.id);refresh();};
        tiles.append(button);
      }
    }
    function open() {
      if(opened) return;
      opened=true;$('toast').hidden=true;selection=new Set([boards.id()]);feedback('');tilesForBoards();
      showSheet('aiPanel','工坊助手');chat.paint();if(native) setup(false);refresh();
    }
    function cancel() {
      const job=currentJob;currentJob=null;
      if(job) post('aiCancel',{request:job.request});
    }
    function reset() {
      cancel();review=null;chat.hide();$('aiOptions').open=false;$('aiDiff').replaceChildren();feedback('');
      if(opened) {selection=new Set([boards.id()]);tilesForBoards();}
    }
    function leave() {
      opened=false;configId=0;reset();$('aiTiles').replaceChildren();
    }
    function send() {
      if(currentJob) {cancel();chat.add('assistant','已取消，本次修改未应用');feedback('');return refresh();}
      if(configId||review||!opened) return;
      if(!config?.configured) return setup(true);
      const prompt=$('aiPrompt').value.trim();if(!prompt) return feedback('请先写下修改要求或问题',true);
      try {
        const chosen=boards.list().filter(b=>selection.has(b.id));
        const rows=chosen.map(b=>({id:b.id,name:b.name,design:PawDesign.copy(b.cfg.design)}));
        const devices=env.candidates();
        const {system,text}=PawAiOps.prepare(rows,prompt,{history:chat.context(),studio:app.studio(prompt,devices),guide:app.guide});
        const images=$('aiImages').checked?chosen.map(b=>({id:b.id,png:draw(b).toDataURL('image/png')})):[];
        const {endpoint,model}=config,request=++seq;
        const payload={request,endpoint,model,system,text,images};
        if(new Blob([JSON.stringify({action:'aiAsk',...payload})]).size>3*1024*1024) throw Error('所选内容超过 3 MiB，请减少画布数量');
        currentJob={request,chosen,rows,prompt,devices,version:boards.version(),direct:$('aiDirect').checked};
        $('aiPrompt').value='';$('aiDiff').replaceChildren();$('aiOptions').open=false;
        chat.add('user',prompt);feedback('正在等待模型回复…');refresh();chat.scroll();post('aiAsk',payload);
      } catch(err) {currentJob=null;feedback(err.message,true);refresh();}
    }
    function commit(plan) {
      if(plan.version!==boards.version()) throw Error('画布已改变，请重新发送');
      const name=plan.part?app.parts.save(plan.part):'';
      if(plan.changes.length&&!boards.applyAI(plan.changes,plan.version)) throw Error('编辑稿已过期');
      tilesForBoards();return [plan.changes.length?`已更新 ${plan.changes.length} 张编辑稿，尚未保存`:'',name?'已收藏「'+name+'」':''].filter(Boolean).join(' · ');
    }
    function reply(evt) {
      if(evt.type==='aiConfig') {
        if(evt.request!==configId) return;
        configId=0;config=evt;
        if(opened) {feedback(evt.error||'',!!evt.error);refresh();}
        else if(evt.error) toast(evt.error);
        return;
      }
      if(!opened||!currentJob||evt.request!==currentJob.request) return;
      const job=currentJob;currentJob=null;
      try {
        if(evt.error) throw Error(evt.error);
        if(job.version!==boards.version()) throw Error('画布已改变，请重新选择后发送');
        if(document.hidden) throw Error('应用不在前台，未执行操作');
        const result=PawAiOps.apply(job.rows,evt.content,true);feedback('');
        if(result.action) {
          const outcome=app.run(result.action,new Set(job.rows.map(b=>b.id)),job.prompt,job.devices);
          if(opened) {
            if(['select','preview','duplicate','paste','new','remove','undoAI'].includes(result.action.op)||result.action.value==='undoAI') selection=new Set([boards.id()]);
            tilesForBoards();refresh();
          }
          chat.add('assistant',outcome);return;
        }
        const changes=[];
        for(const [i,b] of result.boards.entries()) {
          if(JSON.stringify(job.rows[i].design)===JSON.stringify(b.design)) continue;
          const source=job.chosen[i],diff=make('div','ai-comparison');
          const before=draw(source),after=make('canvas','');
          const report=render(after,{...source.cfg,design:b.design});
          diff.append(make('strong','',b.name),before,after,make('small','','原稿'),make('small','','修改后'));
          before.setAttribute('aria-label',b.name+' · 原稿');after.setAttribute('aria-label',b.name+' · 修改后');
          if(report.error||report.warning) diff.append(make('strong','remove-note',report.error||report.warning));
          $('aiDiff').append(diff);changes.push(b);
        }
        let note='';
        if(changes.length||result.part) {
          const plan={changes,part:result.part,version:job.version};
          if(job.direct) note=commit(plan);
          else {review=plan;note=`待确认：${changes.length} 张画布${plan.part?'，收藏「'+plan.part.name+'」':''}`;}
        }
        chat.add('assistant',[result.message,note].filter(Boolean).join('\n')||'画布没有变化');
      } catch(err) { $('aiDiff').replaceChildren();feedback(err.message,true);if(!opened) toast(err.message);else tilesForBoards(); }
      if(opened) {
        refresh();chat.scroll();
        if(review&&$('aiDiff').childElementCount) $('aiScroll').scrollTop=$('aiMessages').offsetHeight;
      }
    }
    PawFloat(open);$('aiOpen').onclick=open;$('aiConfigure').onclick=$('aiSettings').onclick=()=>setup(true);
    $('aiNone').onclick=()=>{selection.clear();refresh();};
    $('aiDone').onclick=()=>{$('aiOptions').open=false;};
    function fitTray() {
      if(!$('aiOptions').open) return;
      const room=$('aiRequest').getBoundingClientRect().top-document.querySelector('.sheetHead').getBoundingClientRect().bottom;
      $('aiOptions').style.setProperty('--tray-height',Math.max(110,Math.floor(room)-12)+'px');
    }
    $('aiOptions').ontoggle=()=>{if($('aiOptions').open) {document.querySelector('.ai-tray-content').scrollTop=0;fitTray();}};
    addEventListener('resize',fitTray);
    if(window.ResizeObserver) new ResizeObserver(fitTray).observe($('aiRequest'));
    $('aiScroll').addEventListener('click',()=>{$('aiOptions').open=false;});
    $('aiToEdit').onclick=()=>{closeSheet();env.changeTab('edit');};
    $('aiCurrent').onclick=()=>{selection=new Set([boards.id()]);refresh();};
    $('aiAll').onclick=()=>{selection=new Set(boards.list().map(b=>b.id));refresh();};
    $('aiImages').onchange=$('aiDirect').onchange=refresh;$('aiSend').onclick=send;
    $('aiPrompt').onfocus=()=>{$('aiOptions').open=false;chat.scroll();};
    $('aiAccept').onclick=()=>{
      if(!review) return;
      try {chat.add('assistant',commit(review));feedback('');} catch(e) {feedback(e.message,true);}
      review=null;refresh();chat.scroll();
    };
    $('aiReject').onclick=()=>{review=null;$('aiDiff').replaceChildren();chat.add('assistant','已取消修改');feedback('');refresh();};
    $('aiUndo').onclick=()=>{boards.undoAI();tilesForBoards();$('aiDiff').replaceChildren();chat.add('assistant','已撤销画布修改');refresh();};
    return {reply,leave,back:chat.back};
  };
})();
