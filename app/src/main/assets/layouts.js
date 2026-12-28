/* Paper theatre. Compose native PawDesign elements, never flatten the label.
 * Positions are on a 384 × 240 grid, with a second 384 × 384 composition
 * for square/portrait stock. Tall paper gives the illustrations extra space. */
(() => {
  'use strict';
  const {round,min,max}=Math;
  const left={align:'left'},right={align:'right'},serif={face:'serif'},mono={face:'mono'},
    quiet={bold:false},reverse={reverse:true};
  window.PawStoryDesign=({layout,icon,a,b,c,d},w,h)=>{
    const doc=PawDesign.blank(w,h),tall=w/h<1.22,H=tall?384:240;
    const sx=w/48,sy=h*8/H,s=min(sx,sy*1.12);
    // Rounding both edges keeps perforations, columns and dividers aligned.
    function add(kind,[x,y,width,height],options={},square=false) {
      let l=round(x*sx),t=round(y*sy),dx=round((x+width)*sx)-l,dy=round((y+height)*sy)-t;
      if(square) {
        const side=min(dx,dy);
        l+=round((dx-side)/2); t+=round((dy-side)/2); dx=dy=side;
      }
      doc.items.push(PawDesign.element(doc,kind,{x:l,y:t,w:dx,h:dy,...options}));
    }
    const box=(wide,stack)=>tall&&stack?stack:wide;
    const text=(value,size,wide,stack,style)=>add('text',box(wide,stack),{value,size:max(13,round(size*s)),...style});
    const pic=(key,wide,stack)=>add('icon',box(wide,stack),{icon:key},true);
    const hero=(wide,stack)=>pic(icon,wide,stack);
    const shape=(kind,pos,stroke=3,style='solid',fill='none',radius=0,square=false)=>
      add(kind,pos,{stroke:stroke*s,style,fill,radius:radius*s},square);
    const rect=(pos,r=0,stroke=3,style=pos[2]>190?'band':'solid')=>shape('rect',pos,stroke,style,'none',r);
    const frame=(r=18,style='band',stroke=3,gap=12)=>rect([gap,gap,384-2*gap,H-2*gap],r,stroke,style);
    const circle=(pos,stroke=3,style='solid')=>shape('oval',pos,stroke,style,'none',0,true);
    const dot=(x,y,diameter=9)=>shape('oval',[x-diameter/2,y-diameter/2,diameter,diameter],1,'solid','black',0,true);
    const rule=(x,y,len,style=len>194?'band':'solid',stroke=3)=>add('line',[x,y-4,len,8],{stroke:stroke*s,style});
    const upright=(x,y,len,style='solid',stroke=3)=>add('line',[x-4,y,8,len],{stroke:stroke*s,turn:1,style});
    function pen(pos,points,stroke=4) { add('pen',pos,{points,stroke:stroke*s}); }
    function spark(x,y,n=20) {
      pen([x-n/2,y-n/2,n,n],[500,0,620,365,1000,500,620,635,500,1000,380,635,0,500,380,365,500,0],3);
    }
    function rays(x,y,n=24) {
      pen([x,y,n,n],[0,420,435,845,390,0,650,800,1000,240],4);
    }
    function wave(x,y,width,height,count=5) {
      const p=[];
      for(let i=0;i<=count*12;i++) p.push(round(i*1000/(count*12)),round(500+498*Math.sin(i*Math.PI/6)));
      pen([x,y,width,height],p,3);
    }
    function corners(x,y,width,height,n=25) {
      for(const l of [0,1]) for(const t of [0,1]) {
        const u=l*1000,v=t*1000;
        pen([x+l*(width-n),y+t*(height-n),n,n],[1000-u,v,u,v,u,1000-v],5);
      }
    }
    function teeth(x,y,width,count=14) {
      const p=[];
      for(let i=0;i<=count*2;i++) p.push(round(i*500/count),i%2*1000);
      pen([x,y,width,14],p,2.5);
    }
    function slashes(y) {
      for(let i=0;i<17;i++) pen([25+i*20,y,14,18],[0,1000,1000,0],5);
    }
    function strip(y) {
      for(let i=0;i<14;i++) shape('rect',[26+24*i,y,18,10],1,'solid','black',2);
    }
    function accent(y,mid=154) {
      rule(32,y,mid-46); rule(398-mid,y,mid-46);
      dot(mid-5,y,7);dot(389-mid,y,7);
    }
    function medal(pos,inner) {
      circle(pos,4);circle([pos[0]+9,pos[1]+9,pos[2]-18,pos[3]-18],3,'dot');
      hero(inner);
    }
    switch(layout) {
      case 'badge': {
        frame(23);rect([153,21,78,12],6,3);dot(33,29);dot(351,29);
        rect(box([27,43,138,128],[109,43,166,133]),15,3,'dash');
        hero([34,48,124,118],[120,47,144,124]);
        text(a,33,[174,45,181,45],[28,180,328,44]);
        text(b,56,[174,93,181,67],[24,225,336,61]);
        text(c,28,[174,169,181,41],[28,290,328,33]);
        text(d,22,[31,179,130,34],[108,327,168,34],{...reverse,...mono});
        if(tall) {spark(67,95,32);spark(312,146,26);} break;
      }
      case 'wanted':
        frame(2,'dash');frame(0,'band',2,21);accent(51,101);
        text(a,40,[98,26,188,53],null,serif);
        corners(...box([40,84,111,116],[116,85,152,130]),16);
        hero([46,90,99,104],[124,90,136,120]);
        text(b,43,[159,79,191,54],[36,218,312,58],serif);
        text(c,23,[159,134,191,31],[35,278,314,33]);
        text(d,25,[158,173,191,34],[98,317,188,36],reverse);break;
      case 'chat': {
        const y=tall?156:116;
        // Staggered borders occupy two stroke widths. Keep a blank dot even
        // when the first row of a CJK text box is inked after rounding.
        rect(box([143,13,226,130],[32,15,320,126]),32,5);
        if(tall) pen([82,134,62,31],[438,0,0,1000,1000,0],5);
        else pen([124,91,29,28],[775,0,0,1000,1000,790],5);
        text(a,45,[151,28,210,56],[46,29,292,56]);
        text(b,32,[150,85,212,44],[46,85,292,45]);
        hero([10,55,122,154],[37,166,173,191]);rays(tall?202:36,tall?167:26);
        text(c,29,[158,151,126,38],[216,211,144,46]);
        text(d,24,[283,152,88,36],[222,264,132,47],reverse);
        wave(tall?220:160,y+(tall?175:87),tall?129:195,10);break;
      }
      case 'news':
        rule(16,15,352,'dash');text(a,42,[18,21,224,50],[23,24,216,58],{...serif,...left});
        text('EXTRA',26,[247,28,116,34],[247,33,115,39],{...mono,...reverse});
        rule(16,tall?91:76,352);rule(16,tall?97:82,352,'dot',2);
        hero([18,91,108,123],[113,103,158,119]);
        if(!tall) upright(137,97,112);else {rule(31,157,71,'dash');rule(282,157,71,'dash');}
        text(b,47,[151,85,216,60],[20,223,344,57],serif);
        text(c,25,[150,145,219,34],[20,284,344,38]);
        text(d,25,[150,179,219,34],[20,326,344,37],quiet);
        rule(16,H-16,352,'dash');break;
      case 'alert':
        slashes(14);slashes(H-32);
        hero([15,53,132,134],[111,43,162,129]);
        text(a,26,[153,46,133,36],[38,185,172,40],reverse);
        text(d,22,[286,46,91,36],[214,186,124,40],mono);
        text(b,54,[151,87,221,68],[15,232,354,68]);
        text(c,29,[152,158,219,40],[20,306,344,37]);break;
      case 'bill': {
        teeth(19,11,346);teeth(19,H-25,346);
        hero([53,31,54,54],[143,34,98,97]);
        text(a,37,[115,35,226,48],[20,136,344,54]);
        const y=tall?202:92;
        rule(26,y,332,'dash');rule(26,y+68,332,'dot');
        text(b,34,[28,y+8,151,52],null,left);text(c,38,[183,y+8,171,52],null,right);
        text(d,31,[24,166,336,48],[24,282,336,57],serif);break;
      }
      case 'meter': {
        const y=tall?201:96,level=Math.ceil(parseInt(b)/20);
        hero([22,16,73,72],[114,16,156,112]);
        text(a,39,[104,19,172,63],[19,132,206,55]);
        text(b,42,[271,18,100,66],[232,126,127,68],mono);
        rect([29,y,307,74],12,5);rect([341,y+20,15,34],5,4);
        for(let i=0;i<5;i++) {
          const pos=[43+57*i,y+14,50,46];
          if(i<level) {shape('rect',pos,3,'solid','black',5);if(i===4) break;}
          else rect(pos,5,3,'dash');
        }
        text(c,30,[21,178,233,48],[23,300,222,48]);text(d,26,[263,183,97,38],[253,302,109,43],reverse);break;
      }
      case 'parcel': {
        // Keep vertical rules out of the entire Code 128 scan line. A scanner
        // can mistake even a distant frame for part of the start pattern.
        const y=tall?92:62,bottom=tall?219:146;
        rect([12,12,360,bottom-12],7);
        text(a,30,[24,22,169,33],[22,31,169,50],reverse);
        text('EXPRESS',24,[200,19,150,36],[198,31,157,50],{...mono,...right});
        rule(14,y,356);upright(126,y,bottom-y);
        hero([28,66,85,74],[22,103,91,103]);
        text(b,35,[140,69,218,34],[136,106,218,57],left);
        text(c,24,[140,105,219,27],[136,169,221,43],left);
        rule(14,H-12,356,'dot');const bind='包裹号';
        add('bar',box([19,151,346,41],[19,232,346,76]),{value:d,bind});
        text(d,24,[61,194,262,28],[41,313,302,44],{bind,...mono});break;
      }
      case 'secret':
        hero([61,14,80,70],[31,17,98,87]);
        text(a,36,[15,84,175,45],[135,14,215,47]);
        text(b,30,[12,131,180,41],[142,64,200,42],reverse);
        text(c,23,[10,175,184,45],[20,323,344,49]);
        // A QR may use the entire square at an exact module-size boundary.
        // Leave room for the corner strokes outside it on both axes.
        corners(...box([195,24,180,192],[78,112,228,209]),19);
        add('qr',box([204,36,162,168],[91,121,202,191]),{value:d},true);break;
      case 'switch': {
        const y=tall?238:114,x=tall?53:162;
        frame(35);hero([21,31,124,123],[119,24,146,103]);
        text(a,27,[26,162,121,41],[27,130,330,38]);
        text(b,49,[151,34,206,68],[22,171,340,59]);
        rect([x,y,183,56],28,4);
        shape('oval',[x+9,y+8,40,40],2,'solid','black',0,true);
        text('OFF',32,[x+61,y+4,102,48],null,mono);
        text(c,21,[151,177,89,35],[249,243,99,46]);
        text(d,21,[246,177,108,35],[38,302,308,51]);break;
      }
      case 'award': {
        frame(12,'band',3);frame(5,'dot',2,21);
        for(const x of [39,345]) {spark(x,39,17);spark(x,H-39,17);}
        text(a,38,[55,26,274,47],[55,30,274,53],serif);
        const x=tall?192:104,y=tall?141:125,dy=32*min(sx/sy,1);
        for(const dir of [-1,1]) pen([x+(dir<0?-36:3),y+dy,33,73-dy],[310,0,0,1000,500,760,1000,970,760,0],4);
        shape('oval',[x-50,y-50,100,100],4,'solid','white',0,true);
        hero([69,90,70,70],[157,106,70,70]);
        text(b,43,[162,78,183,54],[37,222,310,56]);
        text(c,25,[158,134,190,34],[37,277,310,37]);
        text(d,22,[159,171,179,31],[39,316,306,35],serif);break;
      }
      case 'passport':
        frame(7,'dash',4);text(a,42,[21,22,342,53],[24,30,336,61],serif);
        rule(31,tall?99:79,322,'dot');
        medal(box([26,87,126,126],[123,109,138,130]),box([48,109,82,82],[146,132,92,84]));
        text(b,42,[157,88,199,53],[19,245,346,51]);
        text(c,24,[155,141,204,36],[19,297,346,33]);
        text(d,22,[174,180,167,31],[101,332,182,31],{...mono,...reverse});break;
      case 'rail': {
        frame(13);
        if(tall) {rule(15,253,354,'dash');dot(16,253,15);dot(368,253,15);}
        else {upright(271,15,210,'dash');dot(271,16,15);dot(271,224,15);}
        text(a,32,[22,28,238,43],[34,33,316,55],serif);
        const y=tall?111:89;
        text(b,37,[23,y,108,53],[23,y,135,64]);text(c,40,[173,y,88,53],[224,y,137,64]);
        pic('arrow',[134,y+9,35,36],[164,y+6,56,47]);
        rule(31,tall?188:151,tall?322:220,'dot');
        text(d,23,[25,166,235,43],[21,196,342,46],mono);
        hero([279,43,84,88],[65,263,102,98]);text('单程',30,[280,142,80,55],[181,283,124,55],reverse);break;
      }
      case 'boarding': {
        const y=tall?178:85;
        frame(18);hero([22,25,58,48],[116,28,152,90]);
        text(a,33,[79,24,190,47],[34,119,316,50]);
        text('PASS',26,[271,29,86,36],[31,279,102,55],{...mono,...reverse});
        text(b,41,[22,y,137,61],[20,y,140,64],mono);text(c,42,[221,y,138,61],[224,y,139,64],mono);
        pic('arrow',[162,y+9,57,45]);
        rule(20,tall?255:157,344,'dash');
        if(!tall) text('SEAT',22,[32,166,88,42],null,mono);
        text(d,30,[125,166,222,45],[134,279,222,55]);break;
      }
      case 'land': {
        const y=tall?188:125;
        text(a,35,[23,14,187,43],[24,14,336,49],serif);
        text(c,24,[215,23,149,38],[22,323,340,43]);
        hero([119,59,147,96],[112,66,160,150]);
        pen([13,y-34,tall?95:118,61],[0,900,300,390,460,670,730,0,1000,1000],4);
        pen([tall?276:251,y-43,tall?95:119,70],[0,1000,410,0,620,500,740,290,1000,820],4);
        spark(58,y-48,18);dot(322,y-57);spark(288,y-51,15);
        text(b,36,[12,154,360,43],[14,263,356,54]);
        text(d,22,[104,199,176,32],[114,224,156,34],reverse);break;
      }
      case 'post': {
        const stamp=box([228,20,139,140],[106,18,172,160]);
        rect(stamp,4,6,'dot');rect(box([239,31,117,118],[118,30,148,136]),0,2);
        hero([249,40,97,99],[127,36,130,123]);
        text(a,35,[21,18,197,52],[20,182,344,46],{...serif,...left});
        text(b,31,[21,79,202,40],[20,243,344,48],left);
        text(c,28,[21,128,201,35],[20,295,344,42],left);
        rule(22,tall?236:71,tall?179:165,'dot');
        for(let i=0;i<3;i++) wave(tall?34:23,(tall?71:177)+i*15,tall?92:162,12,3);
        text(d,28,[210,172,158,48],[214,335,154,40],serif);break;
      }
      case 'key':
        frame(63,'band',4);circle([25,H/2-11,22,22],5);
        hero([51,28,63,61],[105,26,174,116]);
        text(a,34,[115,25,204,49],[60,135,264,44],serif);
        text(d,24,[62,107,71,44],[67,215,69,49],reverse);
        text(b,94,[136,79,190,96],[140,181,198,111],mono);
        text(c,26,[46,177,297,37],[50,300,284,44]);break;
      case 'route': {
        const y=tall?179:99;
        text(a,33,[36,12,312,46],[24,26,336,55]);
        hero([151,60,82,81],[112,91,160,141]);
        pic('pin',[27,y-13,51,51]);pic('pin',[306,y-13,51,51]);
        rule(79,y+11,tall?45:66,'dash');rule(tall?260:239,y+11,tall?45:66,'dash');
        spark(126,tall?105:75,22);spark(272,tall?99:67,16);
        text(b,40,[15,141,131,56],[23,235,139,58]);text(c,40,[238,141,131,56],[222,235,139,58]);
        text(d,26,[39,195,306,39],[36,303,312,55],serif);break;
      }
      case 'film':
        frame(4,'band',3);strip(22);strip(H-32);rule(16,42,352,'dot');rule(16,H-42,352,'dot');
        corners(...box([23,59,120,122],[99,56,186,140]),19);
        hero([31,68,104,104],[117,65,150,123]);
        text(a,23,[151,52,108,32],[42,208,135,41],reverse);
        text(c,22,[267,52,94,32],[188,208,150,41],mono);
        text(b,40,[151,87,210,57],[21,249,342,49],serif);
        text(d,26,[151,143,210,44],[29,301,326,34],mono);break;
      case 'flag': {
        const y=tall?185:70;
        pen([23,26,341,98],[0,1000,0,0,448,0,531,280,1000,280,922,530,1000,810,531,810,448,520,0,520],4);
        text(a,29,[30,31,142,41]);text(d,22,[207,59,122,38]);
        hero([39,95,95,122],[107,126,170,117]);
        if(tall) {spark(69,158,29);spark(318,201,24);}else rays(128,90,20);
        text(b,40,[142,y+50,229,56],[15,250,354,60]);
        text(c,28,[145,y+111,216,42],[22,317,340,42]);break;
      }
      case 'punch': {
        const y=tall?213:101;
        hero([22,16,76,69],[123,19,138,104]);
        text(a,35,[100,15,260,44],[27,125,330,45]);
        text(b,24,[105,60,247,34],[20,174,344,34]);
        for(let i=0;i<5;i++) circle([20+70*i,y,63,66],3,'dash');
        text(c,27,[14,179,231,41],[17,288,350,43]);
        text(d,23,[246,181,126,38],[117,336,150,35],reverse);break;
      }
      case 'game': {
        frame(35,'band',5);
        const y=tall?304:174;
        rect([33,26,318,y-38],12,3);
        hero([45,68,84,80],[100,74,184,119]);
        text(a,25,[49,35,155,33],[48,33,160,42],left);
        text(d,23,[213,35,119,33],[209,33,124,42],{...mono,...right});
        text(b,34,[134,68,205,46],[42,192,300,46]);
        text(c,24,[130,115,211,35],[42,243,300,40]);
        pen([47,y-4,44,44],[0,500,1000,500,500,500,500,0,500,1000],11);
        rule(148,y+20,36,'solid',7);rule(201,y+20,36,'solid',7);
        dot(292,y+27,23);dot(328,y+9,23);break;
      }
      case 'seal': {
        frame(3,'dash',4);slashes(23);slashes(H-41);
        hero([30,46,106,108],[132,49,124,122]);
        text(a,41,[142,51,214,50],[32,171,320,53]);
        text(b,30,[145,103,206,43],[28,229,328,43],serif);
        text(c,24,[148,151,203,37],[28,280,328,47]);
        text(d,24,[33,157,100,34],[26,61,96,41],reverse);
        if(tall) spark(307,124,32);break;
      }
      case 'tape': {
        frame(15,'band',4);
        for(const x of [28,356]) for(const y of [28,H-28]) dot(x,y,7);
        text(a,26,[43,23,139,44],[43,24,139,66],left);
        hero([183,23,51,43],[182,23,61,66]);text(d,23,[244,27,93,34],[251,33,85,44],reverse);
        const y=tall?105:72;
        rect([34,y,316,tall?114:77],51,4);
        const mid=y+(tall?57:38);
        for(const x of [77,307]) {
          circle([x-28,mid-28,56,56],5);circle([x-18,mid-18,36,36],6,'dash');dot(x,mid,10);
        }
        text(b,39,[110,y+10,164,56],[109,y+25,166,65],serif);
        text(c,25,[49,151,284,36],[34,236,316,54]);
        pen([85,H-48,214,36],[0,1000,110,0,890,0,1000,1000],3);
        for(const x of [131,192,253]) dot(x,H-29);break;
      }
      case 'progress': {
        frame(13);const y=tall?240:133;
        text(a,27,[29,22,232,33],null,left);
        for(let i=0;i<3;i++) dot(298+i*23,37,11);
        rule(16,61,352);
        hero([39,66,75,61],[104,69,176,102]);
        text(b,51,[118,63,218,65],[31,171,322,64],mono);
        rect([36,y,312,32],6,3);
        for(let i=0;i<10;i++) {
          if(10*i>=parseInt(b)) continue;
          const width=round(min(1,(parseInt(b)-10*i)/10)*22);
          shape('rect',[46+i*30,y+7,width,18],1,'solid','black',2);
        }
        text(c,25,[25,175,200,41],[24,278,336,38]);
        text(d,24,[232,175,126,41],[104,321,176,39],reverse);break;
      }
      case 'file': {
        pen([16,18,352,53],[0,1000,0,0,421,0,524,790,1000,790],4);
        text(a,24,[24,25,147,34]);
        rect([16,61,352,H-78],7,4);
        hero([27,84,99,108],[98,76,188,129]);
        text(b,41,[141,76,210,60],[22,211,340,63]);
        rule(tall?37:148,tall?282:141,tall?310:193,'dot');
        text(c,26,[130,152,102,42],[34,299,132,50]);
        text(d,23,[235,153,118,40],[182,302,155,44],reverse);break;
      }
      case 'review': {
        frame(24,'dash');
        hero([36,24,72,66],[97,22,190,123]);
        text(a,34,[111,33,230,49],[22,147,340,50]);
        const y=tall?198:90;
        for(let i=0;i<5;i++) pic('star',[76+49*i,y,39,39]);
        text(b,35,[22,135,157,44],[15,243,354,48]);
        text(c,25,[180,135,182,44],[23,292,338,36]);
        text(d,22,[98,182,188,32],[98,330,188,33],{...serif,...reverse});break;
      }
      case 'oracle': {
        frame(11,'band',4);corners(21,21,342,H-42,31);
        text(a,28,[113,25,158,39],[120,32,144,43],{...serif,...reverse});
        text(b,76,[93,68,198,84],[59,132,266,107],serif);
        hero([38,80,53,58],[132,79,120,53]);
        if(!tall) pic('star',[302,88,41,42]);
        else {spark(67,114,29);spark(322,120,26);}
        text(c,26,[29,153,326,34],[31,254,322,46],serif);
        text(d,21,[111,188,162,28],[93,304,198,46]);break;
      }
      case 'bottle': {
        hero([11,47,151,156],[76,20,232,152]);
        spark(tall?70:40,tall?102:27,21);spark(tall?308:127,tall?51:42,17);dot(tall?294:22,tall?123:56);
        text(d,22,[167,19,198,36],[39,181,306,33],mono);
        text(a,42,[157,58,215,60],[30,216,324,53],serif);
        text(b,28,[158,122,213,41],[29,273,326,40]);
        rect(box([181,176,167,48],[99,319,186,53]),23);
        text(c,28,[188,179,154,41],[104,325,176,41]);break;
      }
      case 'date': {
        rect([15,25,354,H-40],17,4);
        for(const x of [66,318]) shape('rect',[x-8,12,16,41],3,'solid','white',8);
        text(d,23,[88,34,208,35],[87,38,210,42]);rule(17,tall?86:73,350,'dash');
        text(b,117,[24,76,173,126],[46,91,292,133],serif);
        hero([239,75,79,66],[133,220,118,58]);
        text(a,27,[200,143,153,37],[96,280,192,38],reverse);
        text(c,24,[194,182,162,32],[31,321,322,35]);break;
      }
      case 'weather': {
        text(a,32,[18,17,231,48],null,left);
        text('24 H',25,[254,21,108,39],null,mono);rule(20,66,344,'dot');
        hero([16,74,147,144],[64,76,256,133]);
        text(b,44,[166,73,199,62],[33,213,318,58]);
        text(c,27,[183,137,163,37],[98,279,188,42],reverse);
        text(d,24,[165,180,203,42],[17,326,350,46],serif);break;
      }
      case 'charm': {
        frame(39,'band',3);frame(28,'dot',3,22);
        for(const x of [50,334]) {spark(x,50,21);spark(x,H-50,21);}
        hero([154,26,76,60],[113,39,158,119]);
        const y=tall?170:85;
        text(a,56,[53,y,130,68],null,serif);text(b,56,[201,y,130,68],null,serif);
        shape('diamond',[184,y+25,16,19],2,'solid','black');
        text(c,25,[40,159,181,41],[38,245,308,48],serif);
        text(d,23,[227,162,93,35],[125,305,134,39],reverse);break;
      }
      case 'prize': {
        const x=tall?192:86,y=tall?118:119,n=tall?176:135;
        circle([x-n/2,y-n/2,n,n],5);hero([42,66,87,86],[134,47,116,121]);
        const side=n*min(sx,sy);
        wave(x-side*.385/sx,y+side*.21/sy,side*.77/sx,10,3);
        rays(tall?78:30,tall?47:22,23);spark(tall?290:156,tall?64:51,29);spark(tall?92:33,y+n*.49,18);
        text(a,28,[165,22,204,41],[33,217,318,40]);
        text(b,48,[162,64,211,61],[35,258,314,54],serif);
        text(c,25,[160,128,213,44],[19,312,346,32]);
        text(d,24,[179,179,174,40],[105,345,174,32],reverse);break;
      }
      case 'order':
        text(a,32,[21,22,209,45],null,left);text(d,39,[237,16,123,56],null,{...reverse,...mono});
        rule(19,81,346,'dash');
        hero([18,91,121,131],[93,95,198,129]);
        text(b,68,[145,91,223,78],[21,234,342,76]);
        text(c,27,[145,174,221,43],[27,316,330,50]);break;
      case 'recipe': {
        frame(17);text(a,41,[33,22,318,53],[30,20,324,55],serif);rule(14,79,356,'dash');
        hero([32,87,116,90],[73,88,238,116]);
        text(b,28,[158,84,177,40],[48,209,288,42]);
        rule(tall?64:154,tall?257:131,tall?256:188,'dot');
        text(c,28,[158,134,177,41],[48,260,288,43]);
        text(d,24,[99,181,186,35],[99,318,186,38],reverse);break;
      }
      case 'jar': {
        frame(70,'band',3);accent(tall?98:54,120);
        hero([147,20,90,74],[108,28,168,118]);
        text(a,45,[29,95,326,53],[25,154,334,65],serif);
        text(b,27,[42,153,163,33],[39,224,306,42]);
        text(d,22,[208,153,126,33],[117,266,150,37],reverse);
        text(c,23,[40,187,304,30],[37,309,310,45],quiet);break;
      }
      case 'note': {
        const y=tall?161:75;
        for(let i=0;i<(tall?11:7);i++) circle([14,20+31*i,15,15],3);
        upright(42,12,H-24,'dot');hero([281,13,81,71],[129,14,196,95]);
        text(a,34,[60,23,210,49],[61,110,300,46],{...left,...serif});
        text(b,34,[60,y+8,295,47],null,left);rule(60,y+62,296,'dot');
        if(tall) rule(60,y+114,296,'dot');
        text(c,25,[60,142,294,41],[60,276,294,40],left);rule(60,H-57,296,'dot');
        text(d,24,[161,H-52,193,37],null,{...right,...serif});break;
      }
      case 'band': {
        for(const y of [16,H-30]) {wave(21,y,342,12,11);}
        upright(24,39,H-78,'dot');upright(360,39,H-78,'dot');
        hero([38,65,111,114],[105,45,174,107]);
        text(a,25,[153,33,196,44],[32,157,320,37],serif);
        text(b,41,[149,79,202,52],[30,200,324,58]);
        text(c,26,[149,131,202,39],[41,261,302,38]);
        text(d,23,[175,172,150,34],[112,303,160,40],reverse);break;
      }
      case 'coupon': {
        frame(17);frame(13,'dot',2,21);
        for(const y of [34,H-34]) for(const x of [37,347]) dot(x,y);
        if(tall) {rule(25,261,334,'dash');hero([110,35,164,118]);}
        else {upright(246,23,194,'dash');hero([259,51,88,98]);}
        text(a,40,[31,46,205,53],[34,157,316,52],serif);
        text(b,26,[30,109,209,39],[28,209,328,44]);
        text(c,23,[58,158,151,39],[46,284,141,41],reverse);
        text(d,34,[251,144,104,57],[205,279,138,55],mono);break;
      }
      case 'cinema': {
        frame(4);strip(23);strip(H-33);const y=tall?264:0;
        if(tall) rule(20,y,344,'dash');else upright(258,37,166,'dash');
        hero([271,54,84,86],[91,41,202,115]);
        text(a,28,[35,47,190,43],[94,159,196,39],{...serif,...reverse});
        text(b,40,[25,93,221,61],[36,204,312,51]);
        text(c,25,[33,154,204,48],[33,277,162,51],mono);
        text(d,26,[266,147,91,48],[184,277,167,51]);break;
      }
      case 'ribbon': {
        const y=tall?113:57;
        for(const x of [33,298]) {
          rule(x,y-5,53);rule(x,y+5,53);
          spark(x===33?100:284,y,14);
        }
        hero([132,12,120,89],[97,19,190,162]);
        text(a,43,[18,98,348,54],[19,186,346,61],serif);
        text(b,28,[23,152,338,38],[22,251,340,50]);
        text(c,23,[22,192,155,38],[33,312,138,47],serif);
        shape('diamond',[185,tall?328:202,14,15],2,'solid','black');
        text(d,23,[202,192,162,38],[205,312,152,47],serif);break;
      }
      case 'check': {
        const y=tall?180:73;
        hero([16,19,89,57],[89,18,206,100]);
        text(a,34,[101,20,265,49],[24,121,336,48],serif);
        for(const [i,line] of [b,c,d].entries()) {
          const t=y+i*(tall?62:49);
          rect([42,t+10,31,31],5);text(line,29,[92,t+1,258,45],null,left);
          rule(92,t+48,244,'dot',2);
        }break;
      }
      case 'botanic': {
        const y=tall?200:33;
        hero([24,41,136,139],[87,25,210,144]);
        spark(40,tall?77:31);spark(tall?309:134,tall?118:47,16);
        text(d,24,[26,184,132,39],[92,169,200,36],serif);
        if(!tall) upright(175,33,174,'dot');else rule(38,212,308,'dot');
        text(a,28,[190,34,177,41],[29,y+20,326,40]);
        text(b,43,[185,83,187,61],[22,y+61,340,61],serif);
        text(c,22,[183,157,188,41],[25,y+129,334,39]);break;
      }
      case 'bookplate': {
        frame(0,'band',3);frame(0,'dot',2,21);
        const pos=box([35,50,121,121],[113,32,158,140]);
        medal(pos,box([55,70,81,81],[139,55,106,94]));
        text(a,43,[163,44,184,55],[30,178,324,58],serif);
        text(b,28,[166,101,186,43],[28,238,328,42]);
        text(c,24,[44,177,296,36],[30,284,324,37],serif);
        text(d,21,[178,146,159,31],[107,323,170,32],reverse);break;
      }
      default: throw Error('未知版式：'+layout);
    }
    return doc;
  };
})();
