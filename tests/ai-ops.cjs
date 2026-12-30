'use strict';
// Run with `node tests/ai-ops.cjs`. No browser, bridge, services or user data.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ctx=vm.createContext({atob,btoa,TextEncoder},{codeGeneration:{strings:false,wasm:false}});
ctx.window=ctx;
for(const file of ['lib/qrcode','label','pals','curios','art','design','portable','stories','layouts','presets','ai-ops']) {
  const filename=path.join(__dirname,'../app/src/main/assets',file+'.js');
  vm.runInContext(fs.readFileSync(filename,'utf8'),ctx,{filename});
}
const {PawDesign:D,PawPortable:P,PawAiOps:A,PawPresets:presets}=ctx;
const json=JSON.stringify,plain=value=>JSON.parse(json(value));
const board=(i,d=D.blank(48,30))=>({id:'b'+i,name:'画布 '+i,design:d});
const pic={w:4,h:2,data:btoa('Demo')};
const pathData=[12,90,1000,43,351,506];
const make=(d,kind,props={})=>d.items.push(D.element(d,kind,props));
const add=(kind,props,board='b1')=>({op:'add',board,kind,props});
const set=(id,props,board='b1')=>({op:'set',board,id,props});
const run=(boards,ops,message='')=>A.apply(boards,json({message,ops}));
const chinese=e=>e.name==='Error'&&/[\u4e00-\u9fff]/.test(e.message)&&e.message.length<100;
function reject(boards,ops) {
  const before=json(boards);
  assert.throws(()=>run(boards,ops),chinese);
  assert.equal(json(boards),before);
}
function reopens(boards) {
  for(const {design:d,name} of boards) {
    assert.deepEqual(plain(D.restore(plain(d))),plain(d));
    if(d.items.length) assert.deepEqual(plain(P.decode(P.encode(name,d)).design),plain(d));
  }
}
function sample() {
  const b=board(1),d=b.design;
  make(d,'text',{value:'V1',bind:'编号',x:0,y:0});
  make(d,'qr',{value:'V1',bind:'编号'});
  make(d,'image',{pic});make(d,'pen',{points:pathData});
  return [b,board(2),board(3)];
}

test('prepare sends only selected layer metadata; image and pen sources stay local',()=>{
  const boards=sample(),before=json(boards),prompt='检查 "{}" \n图层 📐';
  const {text,system}=A.prepare(boards,prompt),info=JSON.parse(text);
  assert.equal(info.prompt,prompt);
  assert.equal(info.boards.length,3);
  assert.deepEqual(info.boards.map(b=>b.id),['b1','b2','b3']);
  assert.equal(info.boards[0].w,384);assert.equal(info.boards[0].h,240);
  assert.equal(info.boards[0].items[0].bind,'编号');
  const [, ,image,pen]=info.boards[0].items;
  assert.equal(image.id,'b1:e3');assert.equal(image.threshold,140);assert.equal(pen.pointCount,3);
  for(const s of ['"pic"','"data"','"points"',pic.data,json(pathData)]) assert.ok(!(text+system).includes(s));
  for(const k of Object.keys(D.kinds)) assert.ok(system.includes(k));
  assert.equal(json(boards),before);
});

test('observation, no-ops and result isolation, including nested data',()=>{
  const boards=sample();
  // The editor appends flags and groups rather than re-creating the layer.
  for(const e of boards[0].design.items.slice(1,3)) {e.group=1;e.locked=true;}
  const before=json(boards);
  for(const body of [{message:'建议增加留白'},{message:'含 \\"ops\\": [{}] 的例子',ops:[]},
    {ops:[set('b1:e1',{value:'V1',locked:false}),{op:'order',board:'b1',id:'b1:e2',index:1},
      {op:'field',board:'b1',name:'编号',value:'V1'},set('b1:e4',{points:pathData})]}]) {
    const r=A.apply(boards,json(body));assert.equal(r.count,0);assert.equal(r.message,body.message||'');
    assert.equal(json(r.boards),before);
    r.boards[0].design.items[2].pic.data='';r.boards[0].design.items[3].points[0]=11;
    assert.equal(json(boards),before);
  }
});

test('all 12 kinds, cross-board copies, stable references, aliases and absolute order',()=>{
  const boards=sample(),before=json(boards),ops=[
    {op:'delete',board:'b1',id:'b1:e2'},set('b1:e1',{value:'V2',face:'serif',size:25}),
    set('b1:e3',{threshold:0,fit:'cover',dither:true,invert:true,turn:2}),
    {op:'copy',board:'b1',to:'b2',id:'b1:e3',as:'photo',props:{x:18,y:16,w:80,h:50,threshold:255,fit:'stretch'}},
    set('b1:e4',{points:[0,1000,500,0],stroke:16}),
    {...add('text',{value:'V3',x:0,y:0,w:240,h:34,bold:false,align:'right',face:'mono',italic:true,underline:true,reverse:true,wrap:true},'b2'),as:'title'},
    add('qr',{w:92,value:'中文\n内容'},'b2'),add('bar',{value:'AS-001'},'b2'),
    add('line',{style:'band',arrow:true,turn:1,w:12,h:120},'b2'),add('rect',{radius:100,fill:'white'},'b2'),
    add('oval',{fill:'black',style:'dash'},'b2'),add('triangle',{fill:'none',style:'dot'},'b2'),
    add('diamond',{stroke:1},'b2'),add('table',{rows:1,cols:16,style:'band'},'b2'),
    add('icon',{icon:'rocket'},'b2'),add('pen',{points:[500,1000]},'b2'),
    {op:'order',board:'b2',id:'photo',index:11},set('photo',{x:21},'b2'),set('title',{value:'标题'},'b2'),
    {op:'copy',board:'b1',id:'b1:e4',props:{x:3,y:2}},
    {op:'copy',board:'b1',id:'b1:e1',to:'b2',props:{x:1,y:2}}
  ];
  const r=run(boards,ops,'完成'),[a,b,c]=plain(r.boards),items=b.design.items;
  assert.equal(r.count,ops.length);assert.equal(r.message,'完成');
  assert.deepEqual(items.slice(0,12).map(e=>e.kind).sort(),Object.keys(D.kinds).sort());
  assert.equal(items[0].value,'标题');assert.equal(items[1].h,92);
  assert.deepEqual(items[11].pic,pic);assert.equal(items[11].x,21);assert.equal(items[11].invert,true);
  assert.equal(items[12].bind,'');assert.equal(items[12].value,'V2');
  assert.equal(a.design.items[1].threshold,0);assert.deepEqual(a.design.items[3].points,[0,1000,500,0]);
  assert.notEqual(r.boards[0].design.items[2].points,r.boards[0].design.items[3].points);
  assert.deepEqual(c,plain(boards[2]));assert.equal(json(boards),before);reopens(r.boards);
});

test('shared fields adopt, propagate, rename and detach per board, including codes',()=>{
  const boards=sample();make(boards[1].design,'text',{value:'other',bind:'编号'});
  const r=run(boards,[add('bar',{bind:'编号'}),set('b1:e2',{value:'2026'}),
    {op:'field',board:'b1',name:'编号',value:'042',rename:'序号'},set('b1:e1',{bind:'',prefix:'号：'}),
    add('text',{bind:'序号',value:'043',suffix:'件'}),set('b1:e2',{w:80})]);
  const a=r.boards[0].design.items;
  assert.equal(D.resolve(a[0]),'号：042');assert.equal(a[1].value,'043');assert.equal(a[1].h,80);
  assert.equal(a[4].bind,'序号');assert.equal(a[4].value,'043');assert.equal(D.resolve(a[5]),'043件');
  assert.equal(r.boards[1].design.items[0].value,'other');reopens(r.boards);
  reject(r.boards,[set('b1:e2',{value:'中文'})]);
  reject(r.boards,[set('b1:e5',{prefix:'编号'})]);
  reject(boards,[add('text',{bind:'新名称'}),{op:'field',board:'b1',name:'编号',rename:'新名称'}]);
  reject(boards,[{op:'field',board:'b1',name:'新名称',value:'a'}]);
});

test('group flags, lock boundaries and automatic singleton cleanup survive reload',()=>{
  const boards=sample(),group={op:'group',board:'b1',ids:['b1:e2','b1:e4']};
  const locked=run(boards,[group,set('b1:e2',{locked:true,hidden:true})]).boards;
  assert.equal(locked[0].design.items[3].locked,true);assert.equal(locked[0].design.items[3].hidden,true);
  reopens(locked);
  for(const op of [set('b1:e4',{stroke:2}),set('b1:e2',{locked:false,hidden:false,w:120}),
    set('b1:e1',{value:'synced'}),{op:'field',board:'b1',name:'编号',value:'sync'},
    {op:'delete',board:'b1',id:'b1:e2'},{op:'order',board:'b1',id:'b1:e4',index:0}]) reject(locked,[op]);
  const unlock=set('b1:e4',{locked:false,hidden:false});
  const r=run(locked,[unlock,{op:'ungroup',board:'b1',id:'b1:e2'},group,{op:'delete',board:'b1',id:'b1:e4'}]);
  assert.equal(r.count,4);assert.ok(r.boards[0].design.items.every(e=>!e.group&&!e.locked&&!e.hidden));
  reopens(r.boards);
});

test('strict JSON, duplicate keys, invalid types, boundaries, scope and transactional failure',()=>{
  const boards=sample(),before=json(boards);
  for(const s of [null,{},'null','[]','true','{}','{"ops":[]}','{"ops":null}','{"message":false}',
    '{"message":"x","other":0}','{"message":"x","__proto__":{}}','```json\n{"message":"ok"}\n```',
    '{"message":"x","ops":[],"o\\u0070s":[]}',
    '{"ops":[{"op":"add","board":"b1","kind":"text","props":{"x":0,"x":1}}]}',
    '{"ops":[{"op":"add","board":"b1","kind":"text","props":{"x":1e999}}]}',
    json({message:'x'.repeat(2001)}),json({message:'x'}).padEnd(131073)]) assert.throws(()=>A.apply(boards,s),chinese);
  const badProps=[{},{id:'change'},{kind:'rect'},{group:3},{pic},{url:'example'},{script:'x'},{constructor:'x'},
    JSON.parse('{"__proto__":{"x":1}}'),{prototype:'x'},{value:{}},{value:null},{value:'x'.repeat(321)},
    {value:'\ud800'},{prefix:'x'.repeat(33)},{suffix:true},{bind:'  名字'},{bind:'x'.repeat(25)},
    {bold:'false'},{wrap:0},{locked:1},{hidden:'true'},{face:'comic'},{align:'start'},{size:5},{size:161},
    {turn:4},{x:-1},{x:200},{y:239},{y:'1'},{w:1},{h:241},{w:20.5},{points:pathData}];
  const badOps=[null,[],{},...badProps.map(p=>set('b1:e1',p)),set('b2:e1',{x:1}),set('b1:e1',{x:1},'b2'),
    set('b1:e2',{w:88,h:92}),set('b1:e3',{pic}),set('b1:e3',{threshold:256}),set('b1:e3',{fit:'url'}),
    set('b1:e3',{dither:1}),set('b1:e4',{stroke:17}),add('image',{pic}),add('unknown'),add('constructor'),
    add('pen'),...[[1],[1,2,4],[0,1001],[-1,0],[1,'0'],[1.5,2],Array(2402).fill(0)].map(points=>add('pen',{points})),
    add('icon',{icon:'unknown'}),add('line',{arrow:1}),add('table',{rows:17}),add('rect',{radius:101}),
    add('diamond',{style:'band'}),add('oval',{fill:'red'}),add('bar',{value:'中文'}),add('qr',{value:' '}),
    {op:'copy',board:'b1',id:'b1:e3',to:'b4'},{op:'copy',board:'b1',id:'b1:e3',props:{src:'data'}},
    {op:'delete',board:'b1',id:'b1:e9'},{op:'order',board:'b1',id:'b1:e1',index:4},
    {op:'group',board:'b1',ids:['b1:e1','b1:e1']},{op:'delete',board:'b1',id:'b1:e1',value:'x'},
    {op:'print',board:'b1'},{op:'__proto__',board:'b1'},add('text',{},'b4')];
  for(const op of badOps) reject(boards,[add('icon',{},'b2'),op]);
  reject(boards,[{op:'delete',board:'b1',id:'b1:e1'},set('b1:e1',{value:'gone'})]);
  reject(boards,[{...add('icon'),as:'same'},{...add('text'),as:'same'}]);
  assert.equal(json(boards),before);
});

test('all 960 layers in 12 selected canvases can change; reject overflow and invalid drafts',()=>{
  const boards=Array.from({length:12},(_,i)=>board(i+1));
  for(const b of boards) for(let i=0;i<D.limit;i++) make(b.design,'text',{value:'原文'});
  const {text}=A.prepare(boards,'全部改字'),ops=JSON.parse(text).boards.flatMap(b=>b.items.map(e=>set(e.id,{value:'新值'},b.id)));
  const r=run(boards,ops);assert.equal(r.count,960);reopens(r.boards);
  assert.ok(r.boards.every(b=>b.design.items.every(e=>e.value==='新值')));
  reject(boards,[...ops,ops[0]]);reject(boards,[add('rect')]);
  const bad=board(13);make(bad.design,'image',{pic});bad.design.items[0].pic={...pic,data:'not valid'};
  for(const list of [[],[...boards,board(13)],[board(1),board(1)],[bad],[board(1,D.blank(49,30))]]) {
    assert.throws(()=>A.prepare(list,'查看'),chinese);reject(list,[add('icon')]);
  }
  for(const prompt of [null,'  ','x'.repeat(4097)]) assert.throws(()=>A.prepare(boards,prompt),chinese);
});

test('every bundled preset remains editable and round-trips through the real portable codec',()=>{
  for(const {id} of presets.catalog) {
    const boards=[board(1,presets.make(id)),board(2,presets.make(id,30,60))];
    const {text}=A.prepare(boards,'加上印记');
    assert.ok(JSON.parse(text).boards.every(b=>b.items.length>0));
    const result=run(boards,boards.map(b=>add('icon',{icon:'cat'},b.id)));
    reopens(result.boards);
  }
});

test('studio adapter handles common editing replies while preserving strict transactions',()=>{
  const b=board('zy7');make(b.design,'text',{value:'标题'});
  const id=b.id+':e1',before=json(b);
  const {system,text}=A.prepare([b],'改字',{focus:[id],history:[],studio:{},guide:''});
  assert.ok(system.includes(id));assert.deepEqual(JSON.parse(text).focus,[id]);
  const op=set(id,{value:'手冲咖啡'},b.id);
  for(const body of [json({ops:[op]}),'```json\n'+json({ops:[op]})+'\n```',
    '这是方案：\n```JSON\n'+json({ops:[op]})+'\n```\n请确认',
    json({operations:[{op:'update',layerId:'e1',changes:{text:'手冲咖啡'}}]}),
    json({op:'set',id,value:'手冲咖啡'}),json([set(id,{value:'手冲咖啡',w:380},b.id)])]) {
    const r=A.decode([b],body);assert.equal(r.count,1);assert.equal(r.boards[0].design.items[0].value,'手冲咖啡');
    assert.equal(!!r.adapted,body!==json({ops:[op]}));reopens(r.boards);assert.equal(json(b),before);
  }
  assert.equal(A.decode([b],'普通建议：先确认副标题。').plain,true);
  for(const body of ['{"ops":[],"o\\u0070s":[]}',json({op:'set',id,props:{value:'一',text:'二'}}),
    json({op:'set',id,board:'b2',value:'a'}),json({ops:[op,{op:'set',id,props:{x:-300}}]}),
    json({op:'set',id,changes:{pic:'x'}}),json({op:'set',id,properties:{width:801}}),
    json({op:'set',id,changes:{value:'A'},action:{op:'print'}}),
    '```json\n'+json({ops:[op]})+'\n```\n```json\n{}\n```',
    '```json\n{"op":"set","id":"e1","props":{"value":"同名","value":"重复"}}\n```']) {
    assert.throws(()=>A.decode([b],body),chinese);assert.equal(json(b),before);
  }
  assert.throws(()=>A.decode([b,board(2)],json({op:'set',id:'e1',value:'a'})),chinese);
});
