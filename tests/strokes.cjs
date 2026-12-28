const assert=require('node:assert/strict');

// Match the independently generated symbol, including its entire white rim,
// in the final label. A decoder can sometimes read even a damaged quiet zone.
function hasIntactSymbol(rows,modules,bar) {
  const pad=bar?10:4;
  for(let unit=bar?1:2;unit*(modules[0].length+2*pad)<=rows[0].length;unit++) {
    const blank='0'.repeat(unit*pad);
    const code=modules.map(row=>blank+[...row].map(x=>x.repeat(unit)).join('')+blank);
    const start=bar?Math.floor(rows.length*.66):pad*unit;
    const end=bar?start:rows.length-(pad+code.length)*unit;
    for(let y=start;y<=end;y++) {
      const x=rows[y].indexOf(code[0]);
      if(x<0) continue;
      if(bar) return true;
      const white='0'.repeat(code[0].length);
      let ok=true;
      for(let dy=-pad*unit;dy<(code.length+pad)*unit;dy++) {
        if(!rows[y+dy].startsWith(code[Math.floor(dy/unit)]||white,x)) { ok=false; break; }
      }
      if(ok) return true;
    }
  }
  return false;
}

async function checkStrokes(page,decode) {
  const modules=await page.evaluate(()=>{
    const {number}=JSON.parse(PawAndroid.read()).label;
    const qr=qrcode(0,'M'); qr.addData(number,'Alphanumeric'); qr.make();
    const n=qr.getModuleCount(),bars=document.createElement('canvas');
    JsBarcode(bars,number,{format:'CODE128',width:1,height:1,displayValue:false,margin:0});
    const strip=bars.getContext('2d').getImageData(0,0,bars.width,1).data;
    return {qr:Array.from({length:n},(_,y)=>Array.from({length:n},(_,x)=>qr.isDark(y,x)?'1':'0').join('')),
      bar:[Array.from({length:bars.width},(_,x)=>strip[x*4]?'0':'1').join('')]};
  });
  const stocks=[{w:48,h:30},{w:30,h:20},{w:40,h:25,contentScale:.9},
    {w:48,h:30,calibration:{x:44,y:-3,pw:320,ph:240}},
    {w:48,h:30,contentScale:.85,calibration:{x:-12,y:6,pw:375,ph:233}}];
  const peaks=[];
  let checked=0;
  for(const template of ['cat','grid','bar','minimal']) for(const light of [false,true]) for(const stock of stocks) {
    const cfg={template,light,...stock},key=JSON.stringify(cfg);
    const {rows,error,warning}=await page.evaluate(cfg=>{
      const raw=document.createElement('canvas'),view=cfg.calibration?document.createElement('canvas'):raw;
      const info=PawLabel.render(raw,JSON.parse(PawAndroid.read()).label,cfg);
      if(cfg.calibration) PawCalibration.preview(raw,view,cfg.calibration);
      const w=view.width,h=view.height,pixels=view.getContext('2d').getImageData(0,0,w,h).data;
      const rows=[];
      for(let y=0,i=0;y<h;y++) {
        let row='';
        for(let x=0;x<w;x++,i+=4) row+=pixels[i]?'0':'1';
        rows.push(row);
      }
      return {rows,...info};
    },cfg);
    assert.equal(error,'',key); assert.doesNotMatch(warning,/超出/,key);
    const w=rows[0].length,h=rows.length,ink=rows.filter(row=>row.includes('1'));
    const l=Math.min(...ink.map(r=>r.indexOf('1'))),r=w-1-Math.max(...ink.map(r=>r.lastIndexOf('1')));
    const t=rows.indexOf(ink[0]),b=h-1-rows.lastIndexOf(ink.at(-1));
    assert.ok(Math.min(l,r,t,b)>=3 && Math.abs(l-r)<=1 && Math.abs(t-b)<=1,`${key}: ${[l,r,t,b]}`);
    assert.equal(decode(rows.join(''),w,h,template),'ZC-2026-001',key);
    assert.ok(hasIntactSymbol(rows,template==='bar'?modules.bar:modules.qr,template==='bar'),`quiet zone: ${key}`);
    checked++;
    if(template==='minimal') continue;
    const bands=[rows.slice(t,t+4),rows.slice(h-b-4,h-b).reverse()];
    // Ignore the solid rounded corners. The two long edges must be equivalent,
    // and even their middle columns need at least two black dots each.
    for(const band of bands) for(let x=l+20;x<w-r-20;x++) {
      assert.ok(band.reduce((n,row)=>n+Number(row[x]),0)>=2,`gap at ${x}: ${key}`);
    }
    // Grid dividers meet the bottom (not the top). Only allow extra ink
    // where there is an actual continuous vertical rule above the joint.
    for(let i=0;i<4;i++) for(let x=l+20;x<w-r-20;x++) {
      const top=bands[0][i][x],bottom=bands[1][i][x];
      if(top===bottom) continue;
      assert.ok(template==='grid' && bottom==='1' && rows.slice(h-b-14,h-b-4).every(row=>row[x]==='1'),
        `asymmetric edge at ${x},${i}: ${key}`);
    }
    for(const row of rows.slice(t+20,h-b-20)) {
      assert.ok(row.startsWith('11',l)&&row.startsWith('11',w-r-2),`side: ${key}`);
    }
    const loads=bands.flat().map(row=>row.split('1').length-1);
    assert.ok(Math.max(...loads)<(w-l-r)*(light?.58:.7),`edge load: ${key}`);
    if(stock===stocks[0] && template==='cat') peaks.push(Math.max(...loads));
  }
  assert.ok(peaks[1]<peaks[0]);
  const details=await page.evaluate(()=>{
    const label=JSON.parse(PawAndroid.read()).label;
    function sample(options={}) {
      const c=document.createElement('canvas');
      const info=PawLabel.render(c,label,{w:48,h:30,template:'cat',...options});
      const p=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let ink=0,l=c.width,t=c.height;
      for(let y=0,i=0;y<c.height;y++) for(let x=0;x<c.width;x++,i+=4) if(!p[i]) {
        if(x>=22 && x<218 && y>=65 && y<220) ink++;
        l=Math.min(x,l); t=Math.min(y,t);
      }
      return {ink,l,t,...info};
    }
    const baseline=sample(),light=sample({light:true});
    const proto=CanvasRenderingContext2D.prototype,stroke=proto.strokeText;
    let unstyled;
    try {
      proto.strokeText=()=>{};
      unstyled=[sample().ink,sample({light:true}).ink];
    } finally { proto.strokeText=stroke; }
    return {baseline,light,unstyled,shift:sample({offsetX:.375,offsetY:-.25}),
      large:sample({contentScale:1.35}),far:sample({offsetX:123456.75})};
  });
  const {baseline,light,unstyled,shift,large,far}=details;
  assert.ok(baseline.ink>unstyled[0] && light.ink>unstyled[1],JSON.stringify(details));
  assert.deepEqual([shift.l-baseline.l,shift.t-baseline.t],[3,-2]);
  assert.match(large.warning,/超出/); assert.match(large.error,/码区/); assert.match(far.error,/移出纸面/);
  console.log(`${checked} final rasters: intact symbols, quiet zones, balanced ink bounds, unbroken edges and stronger text: OK`);
  console.log('48x30 cat edge peaks (standard/light):',peaks,'text dots:',[baseline.ink,light.ink],'without extra strokes:',unstyled);
}

module.exports={checkStrokes};
