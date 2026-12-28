/* Build the sample book from the shipped, offline renderer. No PDF or image
 * library is needed beyond Playwright's Chromium and a Chinese system font. */
const {chromium}=require('playwright');
const path=require('node:path');
const fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const picks=['meow','away','savegame','lucky','relic','hug','campcard','shutter','party'];
const descriptions={
  萌宠局:'给家里的小家伙办张证，顺手登一则喵城新闻。',
  出逃记:'从星期五出发，下一站可以是海边，也可以是月球。',
  摸鱼办:'把今天的进度存好，明天再打这一关。',
  好运社:'抽一签，把好事藏进今天的口袋。',
  食验室:'给冷冻时间盖个章，也给最后一杯布丁划块领地。',
  心意铺:'夹进礼物的那句话，换成你们才懂的暗号。',
  成长营:'第一次自己上台、掉一颗乳牙，都值得贴一张。',
  手帐馆:'为一段回忆、一盆植物或一场梦编个号。',
  庆祝日:'从开学到毕业，从一支蜡烛到新年倒数。',
  日常:'把收纳、饮品、行李和小礼物交代清楚。',
  '日常与经典':'两款日常提醒，四种可以继续改的经典版式。'
};

function collect() {
  const cv=document.createElement('canvas');
  const samples=PawPresets.catalog.map(({id,name,theme},i)=>{
    const design=PawPresets.make(id,48,30);
    const r=PawLabel.render(cv,{},{template:'custom',design,w:48,h:30,light:false});
    if(r.error||r.warning||cv.width!==384||cv.height!==240) throw Error(name+': '+(r.error||r.warning||'size'));
    return {id,name,theme,n:i+1,layers:design.items.length,url:cv.toDataURL()};
  });
  const ctx=cv.getContext('2d');cv.width=cv.height=96;
  const groups=Object.entries(PawArt.groups).map(([title,keys])=>({title,icons:keys.map(key=>{
    ctx.clearRect(0,0,96,96);PawArt.icon(ctx,key,96,96);
    return {key,name:PawArt.icons[key],url:cv.toDataURL()};
  })}));
  return {samples,groups,version:document.querySelector('#version').textContent};
}

const styles=`
@page{size:864px 1200px;margin:0}
*{box-sizing:border-box;margin:0;padding:0}
body{font:20px/1.4 'Noto Sans CJK SC','Microsoft YaHei',sans-serif;color:#402b2b;--red:#b93352;--green:#21685c;
  -webkit-print-color-adjust:exact;print-color-adjust:exact}
article{width:864px;height:1200px;padding:32px 36px;position:relative;background:#fff8ee;break-after:page}
article:last-child{break-after:auto}
a{color:inherit;text-decoration:none}img{display:block}b{color:var(--red)}
header,footer,figcaption,.head,.brand,nav a,.toc{display:flex;align-items:center;gap:12px}
header,footer,.head,.toc{justify-content:space-between}header{height:42px} .brand{font-weight:700}
.brand img{width:38px;background:#ffcfca;padding:5px;border-radius:12px;transform:rotate(-9deg)}
.brand span,small,.no{font:bold 16px/1.4 monospace;letter-spacing:1px;color:var(--green)}
header a,.tag{border-radius:24px;background:#ffe2df;color:var(--red);font-size:19px;font-weight:700;padding:7px 17px}
.head{margin:18px 0 26px;height:82px}h1{font-size:44px;line-height:1.23;letter-spacing:2px}
p{color:#765553;font-size:19px;margin-top:6px}.head img{width:72px;transform:rotate(7deg)}
.samples,nav,.photos{display:grid;grid-template-columns:repeat(2,384px);gap:12px 24px}
figure>img,.photos img{width:384px;height:240px;border-radius:7px;box-shadow:0 3px 0 #e4d1bf,0 7px 18px #76452913}
figcaption{font-weight:700;font-size:23px;height:55px;white-space:nowrap}
.no{background:#dbefe6;padding:4px 10px;border-radius:8px}figcaption span{margin-left:auto;font-size:18px;font-weight:500;color:#765553}
footer{position:absolute;bottom:26px;left:36px;right:36px;height:55px;padding-top:14px;border-top:2px dashed #d6bda6;font-size:18px;color:#684b42}
footer a{color:var(--red);font-weight:700}footer small{font-size:19px}
.cover h1{font-size:60px;margin-top:35px}.cover p{font-size:24px;margin-top:9px}
.photos{margin:23px 0 25px}.photos img:first-child{transform:rotate(-2deg)}.photos img:last-child{transform:rotate(2deg)}
.toc{margin-bottom:16px}.toc h2{font-size:28px}.toc span{color:var(--green);font-size:18px}
nav{gap:9px 24px}nav a{height:62px;background:white;padding:0 16px;border-radius:13px;font-weight:700;font-size:23px}
nav img{width:39px}nav span{margin-left:auto;font-size:18px;color:#72544d;font-weight:400}nav small{font-size:19px;margin-left:6px}
.help{background:#fbe4da;padding:15px 18px;border-radius:16px;margin-top:23px;line-height:1.8}
.icons{display:grid;grid-template-columns:repeat(5,1fr);gap:12px 16px;margin:10px 0 17px}
.icons div{background:white;border-radius:15px;text-align:center;padding:10px;font-weight:700;height:110px}
.icons img{width:58px;margin:auto auto 5px}.group{color:var(--green);font-size:22px}
.poster{width:1272px;height:1200px;background:linear-gradient(142deg,#ffefde,#fff7ed 48%,#e1f3eb)}
.poster .samples{grid-template-columns:repeat(3,384px);gap:14px 24px}
.poster .head{margin:20px 0 30px}.poster h1{font-size:54px}.poster .head img{width:92px}
.poster .head p{font-size:23px;letter-spacing:1px}.poster figcaption{justify-content:center}
.poster figcaption b{background:#ffdeda;padding:3px 11px;border-radius:10px;font-size:18px}
.poster figure:nth-child(even) b{background:#cfeade;color:var(--green)}.poster footer{font-size:21px;bottom:16px}
`;
const fmt=(i,n=2)=>String(i).padStart(n,'0');
const wrap=content=>`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>爪印工坊 · 创意标签图鉴</title><style>${styles}</style><body>${content}</body></html>`;

function compose({samples,groups,version}) {
  const symbols=groups.flatMap(g=>g.icons);
  const icon=key=>`<img alt="" src="${symbols.find(s=>s.key===key).url}">`;
  const themes=[...new Set(samples.map(t=>t.theme))];
  const marks=['boss','train','game','clover','coffee','mail','trophy','camera','cake','storage','tag','paw'];
  const illustrated=[[groups[0]],groups.slice(1,3),groups.slice(3)];
  const firstIcons=2+samples.length/6,total=firstIcons+illustrated.length-1;
  const brand=`<div class="brand">${icon('paw')}爪印工坊 <span>PAWPRINT P1　${version}</span></div>`;
  const picture=t=>`<img alt="${t.name}" src="${t.url}">`;
  const title=(name,sub,key)=>`<div class="head"><div><h1>${name}</h1><p>${sub}</p></div>${icon(key)}</div>`;
  const sheet=(num,body,note)=>`<article id="p${num}" class="${num===1?'cover':''}">
    <header>${brand}${num===1?'<div class="tag">创意标签图鉴</div>':'<a href="#p1">返回目录</a>'}</header>
    ${body}<footer><span>${note}</span><small>${fmt(num)} / ${total}</small></footer></article>`;
  const index=themes.map(theme=>({theme,count:samples.filter(t=>t.theme===theme).length,
    page:2+Math.floor(samples.findIndex(t=>t.theme===theme)/6)}));
  const toc=[...index,{theme:'图标索引',count:symbols.length,page:firstIcons}].map(({theme,count,page},i)=>
    `<a href="#p${page}">${icon(marks[i])}${theme}<span>${count} ${page===firstIcons?'枚':'款'}</span><small>P.${fmt(page)}</small></a>`).join('');
  const select=id=>samples.find(t=>t.id===id);
  let book=sheet(1,`<h1>今天，<b>贴点什么？</b></h1>
    <p>${samples.length} 款可编辑模板　/　${symbols.length} 枚独立图标　/　48 × 30 mm 样张</p>
    <div class="photos">${picture(select('biscuit'))}${picture(select('luna'))}</div>
    <div class="toc"><h2>从一件小事开始</h2><span>点分类跳转，也可以搜索名称</span></div><nav>${toc}</nav>
    <div class="help"><b>整张用</b>　模板 → 创意模板 → 搜索样张下方的名称 → 套用模板<br>
    <b>拆开用</b>　画布 → 元素 → 模板拆件 → 勾选需要的图层 → 加入画布</div>`,
    '样张为标准模式的黑白点阵示意；实际尺寸和出纸效果请在应用内确认。');
  for(let i=0;i<samples.length;i+=6) {
    const items=samples.slice(i,i+6),theme=[...new Set(items.map(t=>t.theme))].join('与');
    const cards=items.map(t=>`<figure>${picture(t)}<figcaption><div class="no">${fmt(t.n,3)}</div>${t.name}<span>${t.layers} 层</span></figcaption></figure>`);
    book+=sheet(2+i/6,title(theme,descriptions[theme],marks[themes.indexOf(items[5].theme)])+
      `<div class="samples">${cards.join('')}</div>`,'48 × 30 mm　/　标准模式　　　只想借一部分？点模板预览里的「只取元素」。');
  }
  illustrated.forEach((page,i)=>{
    const sections=page.map(g=>`<div class="group">${g.title}　${g.icons.length} 枚</div><div class="icons">`+
      g.icons.map(s=>`<div>${icon(s.key)}${s.name}</div>`).join('')+'</div>').join('');
    book+=sheet(firstIcons+i,title('图标索引','画布 → 元素 → 图标，按下方分类找到你喜欢的那一枚。',page[0].icons[0].key)+sections,
      '点选画布里的图标，在「属性」中换一个，原来的位置和大小会保留。');
  });
  const favorites=picks.map(select);
  assert.deepEqual(favorites.map(t=>t.theme),themes.slice(0,9));
  const poster=`<article class="poster"><header>${brand}<div class="tag">九个新主题 · 每组精选一款</div></header>
    ${title('今天，<b>贴点什么？</b>',`${samples.length} 款可编辑模板　 /　 ${symbols.length} 枚图标　 /　 文字、插画、边框都能拆开用`,'boss')}
    <div class="samples">${favorites.map(t=>`<figure>${picture(t)}<figcaption><b>${t.theme}</b>${t.name}</figcaption></figure>`).join('')}</div>
    <footer><span>画布 → 元素 → 模板拆件</span><span>48 × 30 mm　/　标准模式样张</span></footer></article>`;
  return {book:wrap(book),poster:wrap(poster),total};
}

async function layout(page,html) {
  await page.setContent(html);
  await page.evaluate(async()=>{
    await document.fonts.ready;
    await Promise.all(Array.from(document.images,img=>img.decode()));
    for(const a of document.links) if(!document.querySelector(a.hash)) throw Error('Invalid link: '+a.hash);
    for(const f of document.querySelectorAll('article')) {
      const foot=f.querySelector('footer');
      if(f.scrollWidth>f.clientWidth||foot.previousElementSibling.getBoundingClientRect().bottom>foot.getBoundingClientRect().top)
        throw Error('Page overflow: '+(f.id||f.className));
    }
  });
}

(async()=>{
  const browser=await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    const app=await browser.newPage();await app.goto(pathToFileURL(path.join(root,'app/src/main/assets/index.html')).href);
    const data=await app.evaluate(collect);await app.close();
    const {book,poster,total}=compose(data),base=path.join(root,'build','PawPrint-P1-'+data.version);
    fs.mkdirSync(path.dirname(base),{recursive:true});
    const page=await browser.newPage({viewport:{width:864,height:1200}});
    await layout(page,book);
    assert.equal(await page.locator('figure').count(),data.samples.length);
    assert.equal(await page.locator('.icons div').count(),data.groups.flatMap(g=>g.icons).length);
    await page.pdf({path:base+'-catalog.pdf',preferCSSPageSize:true,printBackground:true,tagged:true,outline:true});
    if(process.env.SCREENSHOTS) {
      fs.mkdirSync(process.env.SCREENSHOTS,{recursive:true});
      for(const i of [1,2,21,22,23,24]) await page.locator('#p'+i).screenshot({path:path.join(process.env.SCREENSHOTS,`catalog-${i}.png`)});
    }
    await page.setViewportSize({width:1272,height:1200});await layout(page,poster);
    await page.screenshot({path:base+'-picks.png'});
    console.log(`${data.samples.length} templates, ${total} catalogue pages, ${picks.length} highlights: ${base}`);
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
