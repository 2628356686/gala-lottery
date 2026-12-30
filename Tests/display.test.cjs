const test=require('node:test'),assert=require('node:assert/strict');const C=require('../Web/core.js'),D=require('../Web/display-layout.js');
test('old backups gain valid shared layouts and retain their roster/results',()=>{
 const state=C.initial();delete state.display;const roster=state.roster,records=state.records;C.validate(state);
 assert.deepEqual(state.display,D.defaults());assert.equal(state.roster,roster);assert.equal(state.records,records);
 const other=C.initial();state.display.card.items[0].x=0;assert.notEqual(other.display.card.items[0].x,0);
});
test('layout backups round trip and HTML content is escaped',()=>{
 const s=C.initial();s.display.card.items.push({id:'symbol-test',type:'symbol',x:0,y:0,w:120,h:40,font:30,color:'#AABBCC',bold:false,align:'left',symbol:'<img onerror=alert(1)>',visible:true,round:false});
 C.validate(s);const restored=C.validate(JSON.parse(JSON.stringify(s)));assert.deepEqual(restored.display,s.display);
 const html=D.render({name:'<script>',department:'研发',code:'001'},'wheel',s.display);assert.ok(html.includes('&lt;img'));assert.ok(!html.includes('<script>'));
});
test('separate legacy layouts migrate to the card design used identically by both modes',()=>{
 const s=C.initial();s.display.card.items[1].font=55;
 s.display.wheel={items:[]};s.display.wheelList={items:[]};
 const expected=JSON.parse(JSON.stringify(s.display.card));C.validate(s);
 assert.deepEqual(s.display,{showTag:false,card:expected});
 const person={name:'张三',department:'研发部',code:'001'};
 assert.deepEqual(D.sizes.card,D.sizes.wheel);
 assert.equal(D.render(person,'card',s.display),D.render(person,'wheel',s.display));
 assert.deepEqual(C.validate(JSON.parse(JSON.stringify(s))).display,s.display);
});

test('外派组、出差和请假可按展示设置追加部门标识',()=>{
 const config=D.defaults();
 const person={name:'甲',department:'工程部',specialSituation:'外派组'};
 assert.equal(D.department(person,config),'工程部');
 assert.equal(D.department({name:'乙',department:'研发部',specialSituation:'出差'},config),'研发部');
 assert.equal(D.department({name:'丙',department:'工程部',specialSituation:'请假'},config),'工程部');
 config.showTag=true;
 assert.equal(D.department(person,config),'工程部-外派');
 assert.equal(D.department({name:'乙',department:'研发部',specialSituation:' 出差 '},config),'研发部-出差');
 assert.equal(D.department({name:'丙',department:'工程部',specialSituation:'请假'},config),'工程部-请假');
 assert.equal(D.department({...person,specialSituation:'外出培训'},config),'工程部');
 assert.equal(D.department({name:'丁',department:'',specialSituation:'出差'},config),'');
 assert.match(D.render(person,'card',config),/工程部-外派/);
 assert.match(D.render({name:'乙',department:'研发部',specialSituation:'出差'},'card',config),/研发部-出差/);
 assert.match(D.render({name:'丙',department:'工程部',specialSituation:'请假'},'wheel',config),/工程部-请假/);
 const deptEl={dataset:{kind:'department'},textContent:''};
 D.update({querySelectorAll:()=>[deptEl]},{name:'乙',department:'研发部',specialSituation:'出差'},config);
 assert.equal(deptEl.textContent,'研发部-出差');
 const previousSite=globalThis.LotterySite;
 try{
  globalThis.LotterySite={tag:'驻场组',suffix:'驻场'};
  assert.equal(D.department({name:'甲',department:'工程部',specialSituation:'驻场组'},config),'工程部-驻场');
  assert.equal(D.department({name:'乙',department:'研发部',specialSituation:'出差'},config),'研发部-出差');
  assert.equal(D.department({name:'丙',department:'工程部',specialSituation:'请假'},config),'工程部-请假');
 }finally{
  if(previousSite===undefined)delete globalThis.LotterySite;
  else globalThis.LotterySite=previousSite;
 }
});
test('invalid sizes, colors, types and duplicate IDs are rejected',()=>{
 for(const modify of [d=>d.card.items[0].x=-1,d=>d.card.items[0].w=999,d=>d.card.items[0].font=NaN,d=>d.card.items[0].color='red;position:fixed',d=>d.card.items[0].type='script',d=>d.card.items.push({...d.card.items[0]})]){const d=D.defaults();modify(d);assert.throws(()=>D.validate(d));}
});

test('legacy 360x220 layouts migrate once to the full card coordinate space',()=>{
 const old=D.defaults();
 old.card.items[0].y=8; old.card.items[1].y=88; old.card.items[2].y=154; old.card.items[3].y=185;
 const migrated=D.validate(old);
 assert.deepEqual(migrated.card.items.map(p=>p.y),[48,128,194,225]);
 assert.deepEqual(D.validate(migrated).card.items.map(p=>p.y),[48,128,194,225]);
});

test('department and employee number defaults are readable on live cards',()=>{
 const d=D.defaults();
 assert.equal(d.card.items.find(p=>p.type==='department').font,30);
 assert.equal(d.card.items.find(p=>p.type==='code').font,28);
 const old=D.defaults();
 old.card.items.find(p=>p.type==='department').font=25;
 old.card.items.find(p=>p.type==='code').font=23;
 const upgraded=D.validate(old);
 assert.equal(upgraded.card.items.find(p=>p.type==='department').font,30);
 assert.equal(upgraded.card.items.find(p=>p.type==='code').font,28);
});
