/* AI 打样与旧稿复核只生成候选。纸型、校准、草稿和保存仍由工坊持有。 */
(() => {
  'use strict';
  const D=PawDesign,$=id=>document.getElementById(id);
  function preview(canvas,cfg) {
    const raw=cfg.calibration?document.createElement('canvas'):canvas;
    const report=PawRaster.render(raw,{},cfg);
    if(cfg.calibration) PawCalibration.preview(raw,canvas,cfg.calibration);
    return report;
  }
  function candidate(cfg,previousDesign=null) {
    const result=PawRaster.safeBorders(cfg,previousDesign);
    if(result.error||result.changed) return result; // 调整过的外框已完成整图检查。
    const report=PawRaster.render(document.createElement('canvas'),{},cfg);
    if(report.error||!previousDesign&&report.borderRisk) return {...result,error:report.error||report.borderRisk};
    return result;
  }
  function layout(text,cfg,style='ticket') {
    if(typeof text!=='string'||!text.trim()||!['plain','ticket','black'].includes(style)) throw Error('请填写打样文字并选择版式。');
    const [name,subtitle='']=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    if(name.length>320||subtitle.length>320) throw Error('打样文字过长，请缩短标题。');
    const d=D.blank(cfg.w,cfg.h),W=d.w*8,H=d.h*8,ticket=style==='ticket',black=style==='black';
    const add=(kind,props)=>d.items.push(D.element(d,kind,props));
    const width=W-36,height=Math.round(H*(subtitle?.38:.55)),y=Math.round((H-height)/2-(subtitle?H*.11:0));
    if(ticket) {
      add('rect',{x:8,y:8,w:W-16,h:H-16,radius:14,stroke:2});
      if(subtitle) add('line',{x:16,y:y+height+1,w:W-32,h:3,stroke:2,style:'dash'});
    }
    add('text',{x:18,y,w:width,h:height,value:name,bold:true,face:ticket?'serif':'sans',reverse:black,
      size:Math.round(Math.min(height*.85,width/name.length))});
    if(subtitle) add('text',{x:18,y:y+height+8,w:width,h:Math.round(H*.19),value:subtitle,bold:false,face:black?'mono':'sans',
      size:Math.round(Math.min(H*.145,width/subtitle.length))});
    const check=candidate({...cfg,design:d});
    if(check.error) throw Error(check.error);
    return check.design;
  }

  // 打印设置和校准可能独立于编辑稿修订号变化，不能套用已经失效的预览。
  function signature(cfg) {
    const {w,h,light,calibration,contentScale,offsetX,offsetY,shiftDots}=cfg;
    return JSON.stringify([w,h,light,calibration,contentScale,offsetX,offsetY,shiftDots]);
  }
  function review({boards,borderConfig,closeSheet,changeTab,toast,get}) {
    const image=$('full'),note=$('borderNote'),choice=$('borderChoice'),done=$('borderDone');
    const review=$('borderReview'),download=$('download'),dimensions=$('dimensions');
    let lastUndo=null;
    return (source,risk,printPage)=>{
      const original=image.src,version=boards.version(),id=boards.id(),config=signature(source);
      const valid=()=>!$('preview').hidden&&version===boards.version()&&id===boards.id()&&signature(borderConfig(get()))===config;
      const message=text=>{note.textContent=text;note.hidden=!text;};
      function reset() {
        image.src=original;review.hidden=!risk;choice.hidden=true;dimensions.hidden=false;
        download.hidden=!boards.printable();message(risk);
        done.hidden=!(lastUndo===version&&boards.canUndo());
      }
      reset();
      $('borderCancel').onclick=reset;
      const stale='画布或打印参数已改变，请关闭后重新预览。';
      review.onclick=()=>{
        if(!valid()) return message(stale);
        if(printPage&&boards.pending()) return message('有未保存的画布。请先保存，或在画布里预览并调整当前编辑稿。');
        const result=candidate(source);
        if(result.error||!result.changed) return message(result.error||'请在画布中手动调整外框。');
        const canvas=document.createElement('canvas');
        preview(canvas,{...source,design:result.design});image.src=canvas.toDataURL();
        choice.hidden=false;review.hidden=done.hidden=download.hidden=dimensions.hidden=true;
        message('调整预览 · 上下各留至少 1 mm，轻印长线使用错列。只改外框，尚未保存。');
        $('borderApply').onclick=()=>{
          if(choice.hidden||!valid()||!boards.applyAI([{id,design:result.design}],version)) return message(stale);
          lastUndo=boards.version();choice.hidden=true;done.hidden=false;
          message('已调整编辑稿，尚未保存。保存后才会更新打印页。');
        };
      };
      $('borderEdit').onclick=()=>{closeSheet();changeTab('edit');};
      $('borderUndo').onclick=()=>{
        if(lastUndo!==boards.version()||!boards.canUndo()) return message(stale);
        boards.undoAI();lastUndo=null;closeSheet();changeTab('edit');toast('已撤销外框调整');
      };
    };
  }
  window.PawBorders=Object.freeze({layout,candidate,preview,signature,review});
})();
