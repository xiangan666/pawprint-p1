/* The scale belongs to this photo only; neither paper presets nor A/B
 * compensation are inputs to the measurement. Only gap100 can be committed. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const format=gap100=>(gap100/100).toFixed(2);
  const decimal=field=>field.value.trim().replace(',','.');
  const hint='照片只在本机处理，确认前不会更改间隙。';

  function annotate(view,{boxes,samples}) {
    const ctx=view.getContext('2d'),size=Math.max(view.width,view.height),radius=Math.max(10,size*.032);
    ctx.strokeStyle='#009f72'; ctx.lineWidth=Math.max(2,size*.004);
    for(const box of boxes) {
      ctx.beginPath(); ctx.moveTo(...box[0]);
      for(const p of box.slice(1)) ctx.lineTo(...p);
      ctx.closePath(); ctx.stroke();
    }
    ctx.font=`bold ${radius*1.15}px sans-serif`; ctx.textAlign='center'; ctx.textBaseline='middle';
    samples.forEach((mm,i)=>{
      const [a,b]=boxes[i].slice(2),[c,d]=boxes[i+1];
      // Keep the centre of each visible gap unobstructed.
      const [x,y]=b.map((v,j)=>(.8*(v+c[j])+.2*(a[j]+d[j]))/2);
      ctx.beginPath(); ctx.arc(x,y,radius,0,Math.PI*2); ctx.fillStyle='#bb3859'; ctx.fill();
      ctx.fillStyle='white'; ctx.fillText(String(i+1),x,y);
      const item=document.createElement('li'),n=document.createElement('b');
      n.textContent=String(i+1); item.append(n,` ${mm.toFixed(2)} mm`); $('gapSamples').append(item);
    });
    const spread=Math.max(...samples)-Math.min(...samples);
    $('gapConsistency').textContent=`${boxes.length} 张贴纸 · ${samples.length} 条间隙一致，最大差 ${spread.toFixed(2)} mm`;
  }

  window.PawGapPanel=({native,post,showSheet,closeSheet,toast,active,context,current,commit})=>{
    const field=$('gap100'),height=$('gapHeight'),view=$('gapPhoto'),input=$('gapFile');
    let request=Date.now(),ticket=null;
    function message(text,problem=false) {
      $('gapStatus').textContent=text;
      $('gapStatus').classList.toggle('problem',problem);
    }
    function clear() {
      const old=ticket;ticket=null;
      if(old) {
        clearTimeout(old.timer); clearTimeout(old.resumeTimer);
        old.src=null;
        old.reader?.abort(); old.image?.removeAttribute('src');
      }
      view.width=view.height=1;
      input.value=height.value=''; $('gapChoose').disabled=height.disabled=false;
      $('gapSetup').hidden=false; $('gapReview').hidden=$('gapApply').disabled=true;
      for(const id of ['gapSamples','gapConsistency','gapPrevious','gapSuggestion','gapStatus']) $(id).textContent='';
    }
    function reset(text,problem=false) {
      const value=height.value;
      clear(); height.value=value; message(text,problem);
      $('gapPanel').closest('.sheet').scrollTop=0;
    }
    function checkContext() {
      if(ticket&&ticket.key!==context()) {
        clear(); message('纸型、间隙或设备已改变，请重新测量。',true);
      }
    }
    function valid(t) {
      if(!t||t!==ticket||!active()) return false;
      checkContext();
      if(t!==ticket) return false;
      if(Date.now()>=t.deadline) { reset('本次测量已过期，请重新选图。',true); return false; }
      if(Number(decimal(height))!==t.mm) { reset('实测高度已改变，请重新选图。',true); return false; }
      return true;
    }
    function refresh() {
      field.value=format(current()); checkContext();
    }
    field.onchange=()=>{
      const value=decimal(field);
      if(!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(value)||Number(value)>10) {
        toast('间隙范围为 0–10 mm，最多两位小数');
      } else {
        const gap100=Math.round(Number(value)*100);
        if(gap100!==current()) commit(gap100);
      }
      refresh();
    };
    field.onkeydown=e=>{ if(e.key==='Enter') field.blur(); };
    $('gapOpen').onclick=()=>{clear(); showSheet('gapPanel','不干胶间隙测量'); message(hint);};
    $('gapAgain').onclick=()=>reset(hint);
    $('gapChoose').onclick=()=>{
      if(ticket||!active()||document.hidden) return;
      const value=decimal(height),mm=Number(value);
      if(!/^\d+(?:\.\d+)?$/.test(value)||mm<20||mm>60) {
        message('请先填写单张实测走纸高度，范围为 20–60 mm。',true); height.focus(); return;
      }
      const t=ticket={id:++request,key:context(),mm,phase:'picking',deadline:Date.now()+120000};
      t.timer=setTimeout(()=>{if(ticket===t) reset('本次测量已过期，请重新选图。',true);},120000);
      height.disabled=$('gapChoose').disabled=true;
      message('等待选择照片…');
      try {
        if(native) post('pickGap',{request:t.id});
        else input.click();
      } catch (_) {reset('打开选图器失败，请重新选择。',true);}
    };
    async function decode(t,src) {
      t.phase='decoding'; message('正在核对贴纸边缘和间隙…');
      const image=t.image=new Image(); image.src=src;
      try {
        await image.decode();
        if(!valid(t)||document.hidden) return;
        const scale=Math.min(1,1280/Math.max(image.naturalWidth,image.naturalHeight));
        view.width=Math.round(image.naturalWidth*scale); view.height=Math.round(image.naturalHeight*scale);
        const ctx=view.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(image,0,0,view.width,view.height);
        const result=PawGap.measure(ctx.getImageData(0,0,view.width,view.height),t.mm);
        if(!valid(t)) return;
        annotate(view,result);
        $('gapPrevious').textContent=`当前 ${format(current())} mm`;
        $('gapSuggestion').textContent=`建议 ${format(result.gap100)} mm`;
        t.gap100=result.gap100; t.phase='review';
        $('gapSetup').hidden=true; $('gapReview').hidden=$('gapApply').disabled=false;
        message(`按单张实测高度 ${t.mm} mm 估算。确认后只修改间隙。`);
        $('gapPanel').closest('.sheet').scrollTop=0;
      } catch (e) {
        if(valid(t)) reset(e instanceof DOMException?'照片解码失败，请重新选图。':e.message,true);
      } finally {
        image.removeAttribute('src'); t.image=null;
      }
    }
    function selected(t,src) {
      // Android can deliver the picker result just before visibility resumes.
      // Allow only a short handoff, never render or enable apply in background.
      if(!document.hidden) return decode(t,src);
      t.phase='resuming'; t.src=src; t.resumeBy=Date.now()+2000;
      t.resumeTimer=setTimeout(()=>{if(ticket===t) reset('页面已离开，请重新选图。',true);},2000);
    }
    function reply(evt) {
      const t=ticket;
      if(!native||t?.phase!=='picking'||evt.request!==t.id||!valid(t)) return;
      if(evt.error||!evt.jpeg) return reset(evt.error||'已取消选图，间隙未改变。',true);
      selected(t,'data:image/jpeg;base64,'+evt.jpeg);
    }
    input.oncancel=()=>{if(!native&&ticket?.phase==='picking') reset('已取消选图，间隙未改变。');};
    input.onchange=()=>{
      const t=ticket,file=input.files[0]; input.value='';
      if(native||t?.phase!=='picking'||!valid(t)) return;
      if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>24000000)
        return reset('请选择不超过 24 MB 的 JPEG、PNG 或 WebP 照片。',true);
      t.phase='reading';
      const reader=t.reader=new FileReader();
      reader.onload=()=>{t.reader=null;if(valid(t)) selected(t,reader.result);};
      reader.onerror=()=>{if(valid(t)) reset('照片读取失败，请重新选图。',true);};
      reader.readAsDataURL(file);
    };
    $('gapApply').onclick=()=>{
      const t=ticket;
      if(t?.phase!=='review'||!valid(t)||document.hidden) return;
      if(!commit(t.gap100)) return reset('间隙未保存，已保留原值。请检查本机存储后重新测量。',true);
      closeSheet(); refresh(); toast(`不干胶间隙已设为 ${format(current())} mm`);
    };
    document.addEventListener('visibilitychange',()=>{
      if(!active()) return;
      const t=ticket;
      if(document.hidden) {
        if(t&&t.phase!=='picking') reset('页面已离开，请重新选图。',true);
      } else if(valid(t)&&t.phase==='resuming') {
        if(Date.now()>=t.resumeBy) return reset('页面已离开，请重新选图。',true);
        clearTimeout(t.resumeTimer); decode(t,t.src); t.src=null;
      }
    });
    window.addEventListener('pagehide',()=>{if(active()) closeSheet();});
    return {reply,refresh,checkContext,clear};
  };
})();
