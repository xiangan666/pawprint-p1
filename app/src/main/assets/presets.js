/* Ready-to-edit layers. The wide grid is 384 × 240 dots; square and tall
 * labels stack two such rows instead of stretching or rotating the artwork. */
(() => {
  'use strict';
  const names={pantry:'厨房收纳',buddy:'童趣姓名贴',brew:'茶饮杯贴',price:'价格吊牌',
    gift:'礼物寄语',trip:'行李寄存',card:'扫码名片',care:'易碎提醒'};
  const daily=Object.keys(names),stories=new Map(PawStories.map(story=>[story.id,story]));
  for(const {id,name} of PawStories) names[id]=name;
  const classic={cat:'猫咪工牌',grid:'经典表格',bar:'条码档案',minimal:'简约大字'};
  const sample={name:'无线机械键盘',number:'ZC-2026-001',dept:'设计部',owner:'林小满',place:'A 座 302',title:'固定资产',code:''};
  const catalog=[...PawStories,...[...daily,...Object.keys(classic)].map(id=>({
    id,name:names[id]||classic[id],theme:daily.includes(id)?'日常':'经典',tags:({gift:'蝴蝶结 手绘',trip:'行李箱 手绘 旅行',price:'条码'})[id]||''
  }))];

  // These are examples only. Do not change the legacy document migration or
  // substitute a shorter number in an existing label to make its code fit.
  function example(id,w,h) {
    const d=PawDesign.fromStock(id,w,h,id==='bar'?{...sample,number:'260801'}:sample);
    // Leave a blank dot above and below the name across CJK font baselines.
    if(id==='grid'&&h===21) {
      const name=d.items.find(e=>e.kind==='text'&&e.value===sample.name);
      name.size=Math.min(name.size,18);
    }
    if(id==='bar') {
      // Frame the description, not the barcode: leave both ends of every
      // scan line blank, even for readers that start at the edge of the page.
      const frame=d.items.find(e=>e.kind==='rect');
      frame.h=d.items.find(e=>e.kind==='bar').y-frame.y-2;
      const summary=d.items.filter(e=>e.kind==='text'&&e.y<frame.y+frame.h).pop();
      summary.y=Math.min(summary.y,frame.y+frame.h-2*frame.stroke-2-summary.h);
    }
    for(const e of d.items) if(e.kind==='text'&&e.size<12) {
      e.size=12;
      // At 30 mm the three-character column heading just exceeds 36 dots
      // with font hinting. Use one dot of padding on each side of the cell.
      if(id==='grid'&&e.w===36) {e.x--;e.w+=2;}
      if(e.h<14) { e.y-=Math.round((14-e.h)/2);e.h=14;PawDesign.fit(e,d); }
    }
    return d;
  }

  function make(id,w=48,h=30) {
    if(stories.has(id)) return PawStoryDesign(stories.get(id),w,h);
    if(Object.prototype.hasOwnProperty.call(classic,id)) return example(id,w,h);
    const doc=PawDesign.blank(w,h),tall=w<h*1.1;
    const sx=w/48,sy=h/(tall?60:30),s=Math.min(sx,sy*1.12);
    // Round edges, not widths, so neighbouring boxes keep their shared edge.
    function add(kind,[x,y,width,height],props={}) {
      let l=Math.round(x*sx),t=Math.round(y*sy);
      let dx=Math.round((x+width)*sx)-l,dy=Math.round((y+height)*sy)-t;
      if(kind==='icon'||kind==='qr'||kind==='oval') {
        const side=Math.min(dx,dy);
        l+=Math.round((dx-side)/2); t+=Math.round((dy-side)/2); dx=dy=side;
      }
      doc.items.push(PawDesign.element(doc,kind,{x:l,y:t,w:dx,h:dy,...props}));
    }
    // Text boxes use [left, top, width, height, type size].
    const text=(value,box,style)=>add('text',box,{value,bind:'',size:box[4]*s,...style});
    const icon=(icon,box)=>add('icon',box,{icon});
    const line=(box,style='solid',turn=0)=>add('line',box,{style,turn,stroke:3*s});
    const frame=radius=>add('rect',tall?[14,18,356,444]:[14,14,356,212],{style:'band',radius:radius*s,stroke:3*s});
    // Keep the proportions of the two single-stroke illustrations.
    function sketch([cx,cy,width,height],stroke,points) {
      const dx=width*s/sx,dy=height*s/sy;
      add('pen',[cx-dx/2,cy-dy/2,dx,dy],{stroke:stroke*s,points});
    }

    switch(id) {
      case 'pantry':
        frame(28);
        icon('storage',tall?[118,53,148,127]:[157,26,70,60]);
        line(tall?[48,112,65,8]:[58,52,83,8]);
        line(tall?[271,112,65,8]:[243,52,83,8]);
        text('烘焙工具',tall?[31,193,322,99,72]:[31,85,322,76,63]);
        text('刮刀 · 量杯 · 蛋抽',tall?[33,312,318,65,35]:[33,165,318,44,29],{bold:false});
        break;

      case 'buddy':
        icon('cat',tall?[95,42,194,171]:[22,52,123,132]);
        icon('star',tall?[44,38,50,50]:[13,20,34,35]);
        icon('paw',tall?[276,173,56,56]:[112,179,39,39]);
        add('rect',tall?[89,356,206,73]:[173,139,178,54],{radius:48*s,stroke:4*s});
        text('小豆包',tall?[24,230,336,107,91]:[154,47,216,84,66]);
        text('向日葵班',tall?[103,361,178,63,38]:[184,143,156,46,30]);
        break;

      case 'brew':
        icon('leaf',tall?[24,34,58,58]:[23,21,45,45]);
        text('小满茶铺',tall?[94,31,144,65,32]:[78,21,158,45,27],{align:'left'});
        text('A07',tall?[253,28,109,70,45]:[266,17,95,53,37],{reverse:true,face:'mono'});
        text('桂花乌龙',tall?[20,149,344,110,78]:[20,72,344,80,64]);
        line(tall?[24,305,336,8]:[24,156,336,8],'dash');
        text('大杯',tall?[19,343,88,77,34]:[19,171,88,51,29]);
        line(tall?[109,353,8,57]:[109,180,8,33],'solid',1);
        text('三分甜',tall?[121,343,112,77,34]:[121,171,112,51,29]);
        line(tall?[237,353,8,57]:[237,180,8,33],'solid',1);
        icon('snow',tall?[253,363,37,37]:[255,180,33,33]);
        text('少冰',tall?[293,343,70,77,34]:[293,171,70,51,29]);
        break;

      case 'price': {
        const sku={value:'620813',bind:'货号'};
        const align=tall?'center':'left';
        text('帆布提袋',tall?[22,34,340,80,57]:[24,15,172,53,40],{align});
        text('本白 / 中号',tall?[22,113,340,54,33]:[24,69,172,40,26],{align,bold:false});
        text('¥ 39',tall?[22,177,340,115,101]:[201,14,159,96,75],{align:tall?'center':'right'});
        add('bar',tall?[16,322,352,74]:[16,122,352,62],sku);
        text(sku.value,tall?[22,401,340,58,34]:[22,185,340,43,28],{bind:sku.bind,face:'mono'});
        break;
      }

      case 'gift':
        // One editable ribbon stroke: two loops and flowing tails.
        sketch(tall?[192,121,190,124]:[192,50,110,67],tall?8:6,[
          146,980,232,944,300,878,354,785,424,586,500,439,
          398,268,299,138,208,51,125,13,68,22,22,75,2,159,10,253,45,333,98,391,180,432,290,452,500,439,
          602,268,701,138,792,51,875,13,932,22,978,75,998,159,990,253,955,333,902,391,820,432,710,452,500,439,
          576,586,646,785,700,878,768,944,854,980]);
        line(tall?[32,110,51,8]:[42,42,77,8]);
        line(tall?[301,110,51,8]:[265,42,77,8]);
        text('愿你常欢喜',tall?[22,215,340,90,64]:[22,87,340,76,58],{face:'serif'});
        text('Just for you',tall?[62,326,260,70,45]:[73,166,238,53,37],{face:'serif',italic:true});
        break;

      case 'trip':
        frame(16);
        line(tall?[23,285,338,9]:[243,24,9,192],'dash',tall?0:1);
        icon('pin',tall?[68,52,49,49]:[52,44,39,39]);
        text('行李寄存',tall?[123,44,194,65,43]:[96,39,127,49,29],{align:'left'});
        text('A-17',tall?[28,125,328,123,112]:[24,89,213,107,83],{face:'mono'});
        sketch(tall?[110,374,92,77]:[309,85,80,67],7,[
          325,224,325,86,343,31,391,4,609,4,657,31,675,86,675,224,
          907,224,967,251,998,316,998,905,967,968,907,998,93,998,
          33,968,2,905,2,316,33,251,93,224,275,224,275,998,275,224,725,224,725,998]);
        text('2 件',tall?[164,321,160,105,61]:[252,135,112,58,39]);
        break;

      case 'card':
        icon('flower',tall?[35,47,82,82]:[75,15,50,50]);
        text('枝上',tall?[127,21,213,78,65]:[18,65,164,71,63]);
        text('花艺工作室',tall?[127,100,213,52,34]:[18,137,164,37,27],{bold:false});
        text('扫码联系',tall?[32,402,320,53,34]:[18,181,164,42,28]);
        add('qr',tall?[14,153,356,248]:[184,18,188,204],{value:'示例名片：请替换为联系方式',bind:''});
        break;

      case 'care':
        add('oval',tall?[87,26,210,210]:[14,32,152,176],{stroke:7*s});
        icon('fragile',tall?[119,58,146,146]:[39,60,102,120]);
        text('易碎品',tall?[26,244,332,110,90]:[173,40,199,85,63]);
        text('轻拿轻放',tall?[95,364,194,68,39]:[178,136,189,61,36],{reverse:true});
        break;
    }
    return doc;
  }
  window.PawPresets={names,make,daily,classic,catalog,sample};
})();
