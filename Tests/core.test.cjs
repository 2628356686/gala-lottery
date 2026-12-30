const test=require('node:test');const assert=require('node:assert/strict');
const C=require('../Web/core.js');const crypto=require('node:crypto').webcrypto;
const avatar='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
test('imports four fields, keeps missing departments/codes, and deduplicates employee IDs',()=>{
 const rows=[['真实姓名','头像','部门','工号'],['甲',avatar,'研发部','001'],['重复',avatar,'研发部','001'],['乙','','','']];
 const result=C.normalizeRows(rows,{name:0,avatar:1,department:2,code:3},true);
 assert.equal(result.people.length,2);assert.equal(result.duplicates,1);assert.equal(result.people[0].avatar,avatar);
 assert.equal(result.people[0].code,'001');assert.equal(result.people[1].department,'');
});
test('old states without avatars remain valid; avatars survive draws and backup round trips',()=>{
 const s=C.initial();s.roster=[{id:'a',name:'甲',department:'部',code:'001'}];s.rounds[0].count=1;
 C.validate(s);s.roster[0].avatar=avatar;s.records=[C.draw(s,s.rounds[0].id,crypto)];
 assert.equal(C.validate(JSON.parse(JSON.stringify(s))).records[0].winners[0].avatar,avatar);
 s.records[0].winners[0].avatar='data:image/svg+xml;base64,AAAA';assert.throws(()=>C.validate(s));
});
test('rejects scripts, remote paths and oversized portraits during import',()=>{
 for(const bad of ['javascript:alert(1)','https://example.com/a.jpg','data:image/svg+xml;base64,AAAA','data:image/png;base64,'+'A'.repeat(24001)])
  assert.throws(()=>C.normalizeRows([['甲',bad]],{name:0,avatar:1,department:-1,code:-1},false));
});
test('deletes only the selected identity before drawing, without mutating the original state',()=>{
 const s=C.initial();s.roster=[{id:'code:01',name:'同名',department:'甲部',code:'01',avatar},{id:'code:02',name:'同名',department:'乙部',code:'02',avatar}];
 const next=C.removePerson(s,'code:02');
 assert.equal(s.roster.length,2);assert.deepEqual(next.roster,[s.roster[0]]);C.validate(next);
 assert.throws(()=>C.removePerson(next,'code:02'));
});
test('any saved draw locks deletion for winners and non-winners alike',()=>{
 const s=C.initial();s.rounds[0].count=1;s.roster=[{id:'a',name:'甲',department:'',code:''},{id:'b',name:'乙',department:'',code:''}];
 s.records=[C.draw(s,s.rounds[0].id,crypto)];
 for(const person of s.roster)assert.throws(()=>C.removePerson(s,person.id),/名单已锁定/);
 assert.equal(s.roster.length,2);
});
test('non-winner exports exclude saved winners across card and partial wheel rounds by identity',()=>{
 const s=C.initial();s.rounds[0].count=1;s.rounds[1].mode='wheel';s.rounds[1].count=2;
 s.roster=[{id:'01',name:'同名',department:'甲部',code:'HJ001'},{id:'02',name:'同名',department:'乙部',code:'HJ002'},{id:'03',name:'丙',department:'',code:''},{id:'04',name:'丁',department:'财务部',code:'HJ004'}];
 const before=JSON.stringify(s);assert.equal(C.parseDelimited(C.nonWinnersCSV(s)).length,5);assert.equal(JSON.stringify(s),before);
 const record=(round,person)=>({id:'test-'+round.id,roundId:round.id,roundName:round.name,prize:'',time:new Date().toISOString(),winners:[person]});
 s.records=[record(s.rounds[0],s.roster[0]),record(s.rounds[1],s.roster[3])];C.validate(s);
 assert.deepEqual(C.parseDelimited(C.nonWinnersCSV(s)),[['序号','姓名','部门','工号'],['1','同名','乙部','HJ002'],['2','丙','','']]);
});
test('non-winner CSV handles empty lists, special characters and spreadsheet formulas',()=>{
 const s=C.initial();assert.deepEqual(C.parseDelimited(C.nonWinnersCSV(s)),[['序号','姓名','部门','工号']]);
 s.roster=[{id:'1',name:'=1+1',department:'研发,"一组"\n分部',code:'0001'}];
 const csv=C.nonWinnersCSV(s);assert.ok(csv.startsWith('\uFEFF'));
 assert.deepEqual(C.parseDelimited(csv)[1],['1',"'=1+1",'研发,"一组"\n分部','0001']);
 s.rounds[0].count=1;s.records=[C.draw(s,s.rounds[0].id,crypto)];
 assert.equal(C.parseDelimited(C.nonWinnersCSV(s)).length,1);
});
test('old backups receive timing defaults and custom timing survives backup restore',()=>{
 const s=C.initial();delete s.timing;const roster=s.roster,records=s.records;
 C.validate(s);assert.deepEqual(s.timing,{cardStyle:'deal',cardInterval:1200,cardRollStopInterval:0,wheelHold:2400});assert.equal(s.roster,roster);assert.equal(s.records,records);
 s.timing={cardInterval:800,wheelHold:5200};
 assert.deepEqual(C.validate(s).timing,{cardStyle:'deal',cardInterval:800,cardRollStopInterval:0,wheelHold:5200});
 s.timing={cardInterval:0,wheelHold:5200};
 assert.deepEqual(C.validate(s).timing,{cardStyle:'roll',cardInterval:1200,cardRollStopInterval:0,wheelHold:5200});
 s.timing={cardStyle:'roll',cardInterval:800,cardRollStopInterval:450,wheelHold:5200};
 assert.deepEqual(C.validate(JSON.parse(JSON.stringify(s))).timing,s.timing);
 for(const timing of [null,{}, {cardInterval:-1,wheelHold:2400},{cardInterval:10001,wheelHold:2400},{cardInterval:800.5,wheelHold:2400},{cardInterval:800,wheelHold:-1},{cardInterval:800,wheelHold:30001},{cardInterval:'800',wheelHold:2400}]){s.timing=timing;assert.throws(()=>C.validate(s));}
});
test('timing accepts millisecond boundaries and upgrades longer legacy wheel holds',()=>{
 for (const value of [0,1,100,10000]) {
  const s=C.initial();s.timing={cardStyle:'roll',cardInterval:Math.max(1,value),cardRollStopInterval:value,wheelHold:value};
  assert.deepEqual(C.validate(JSON.parse(JSON.stringify(s))).timing,s.timing);
 }
 for (const invalid of [{cardStyle:'wheel'}, {cardInterval:0}, {cardRollStopInterval:-1},
   {cardRollStopInterval:10001}, {cardRollStopInterval:0.5}, {cardRollStopInterval:'0'}]) {
  const s=C.initial();Object.assign(s.timing,invalid);assert.throws(()=>C.validate(s));
 }
 const s=C.initial();s.timing.wheelHold=30000;assert.equal(C.validate(s).timing.wheelHold,10000);
});
test('confetti settings migrate old backups, retain saved values and validate limits', () => {
  const state = C.initial();
  delete state.confetti;
  assert.deepEqual(C.validate(state).confetti, { duration: 4500, density: 100, coverage: 100 });
  state.confetti = { duration: 3500, density: 180 };
  assert.deepEqual(C.validate(state).confetti, { duration: 3500, density: 180, coverage: 100 });
  for (const confetti of [{ duration: 0, density: 0, coverage: 20 }, { duration: 10000, density: 600, coverage: 100 }]) {
    state.confetti = confetti;
    assert.deepEqual(C.validate(JSON.parse(JSON.stringify(state))).confetti, confetti);
  }
  for (const confetti of [null, {}, { duration: 10001, density: 100 }, { duration: 4500, density: 601 },
    { duration: -1, density: 100 }, { duration: 4500, density: -1 }, { duration: 4500, density: 2.5 },
    { duration: 4500, density: 100, coverage: 19 }, { duration: 4500, density: 100, coverage: 101 },
    { duration: 4500, density: 100, coverage: 45.5 }]) {
    state.confetti = confetti;
    assert.throws(() => C.validate(state), /备份格式不正确/);
  }
});

test('host view groups by draw and only shares revealed names and departments', () => {
 const previous = { name: '甲', department: '研发', code: '001', avatar };
 const first = { name: '乙', department: '制造', code: '002' };
 const unrevealed = { name: '丙', department: '销售', code: '003' };
 const state = { title: '年会', roster: [], records: [
  { roundId: 'round-1', roundName: '四等奖', winners: [previous] },
  { roundId: 'round-2', roundName: '三等奖', winners: [first, unrevealed] }
 ] };
 assert.deepEqual(C.hostViewResults(state, 'round-2', 0).rounds.map(round => round.id), ['round-1']);
 const live = C.hostViewResults(state, 'round-2', 1);
 assert.equal(live.currentRoundId, 'round-2');
 assert.deepEqual(live.rounds.map(round => round.winners), [[{ name: '甲', department: '研发' }], [{ name: '乙', department: '制造' }]]);
 assert.equal(C.hostViewResults(state, 'round-2').rounds[1].winners.length, 2);
 assert.deepEqual(C.hostViewResults({ ...state, records: [] }, 'round-1').rounds, []);
});

test('special situations import, stay editable after a draw, and only appear in revealed host results', () => {
 const state = C.initial();
 const { people } = C.normalizeRows([
  ['姓名', '部门', '工号', '特殊情况'], ['甲', '工程部', '001', ' 外派组 '], ['乙', '制造部', '002', '']
 ], { name: 0, department: 1, code: 2, specialSituation: 3 }, true);
 state.roster = people;
 assert.equal(people[0].specialSituation, '外派组');
 assert.equal(people[1].specialSituation, undefined);
 const round = state.rounds[0];
 round.count = 2;
 const record = C.draw(state, round.id, { getRandomValues: value => { value[0] = 0; } });
 state.records = [record];
 assert.ok(record.winners.every(winner => !Object.hasOwn(winner, 'specialSituation')));
 assert.deepEqual(C.hostViewResults(state, round.id, 0).rounds, []);
 assert.deepEqual(C.hostViewResults(state, round.id, 1).rounds[0].winners, [
  { name: '甲', department: '工程部', specialSituation: '外派组' }
 ]);
 const edited = C.setSpecialSituation(state, people[0].id, ' 外出培训 ');
 assert.strictEqual(edited.records, state.records);
 const restored = C.validate(JSON.parse(JSON.stringify(edited)));
 assert.equal(C.hostViewResults(restored, round.id).rounds[0].winners[0].specialSituation, '外出培训');
 const cleared = C.setSpecialSituation(restored, people[0].id, '');
 assert.equal(C.hostViewResults(cleared, round.id).rounds[0].winners[0].specialSituation, undefined);
});

test('generic event and existing backups support editable branding',()=>{
 const s=C.initial();
 assert.ok(s.rounds.every(r=>!r.guest && r.count===1));
 delete s.brand;
 const restored=C.validate(s);
 assert.equal(restored.brand.caption,'幸运抽奖');
 restored.brand.company='示例企业';
 assert.equal(C.validate(JSON.parse(JSON.stringify(restored))).brand.company,'示例企业');
 restored.brand.mark='123';
 assert.throws(()=>C.validate(restored));
});

test('PPT follows saved positions while records follow stable round IDs',()=>{
 const s=C.initial();
 s.roster=[{id:'a',name:'A',department:'',code:'1'}];
 s.rounds[0].count=1;
 s.records=[C.draw(s,s.rounds[0].id,crypto)];
 s.rounds=Array.from({length:20},(_,i)=>({...s.rounds[0],id:'round-'+(20-i)}));
 C.validate(s);
 assert.equal(C.roundForRoute(s,'round-20').id,s.records[0].roundId);
 assert.equal(C.roundForRoute(s,'round-1').id,'round-20');
 for(const route of ['round-0','round-01','round-21'])assert.equal(C.roundForRoute(s,route),undefined);
 s.rounds=s.rounds.slice(-1);
 assert.equal(C.roundForRoute(s,'round-2'),undefined);
 C.validate(s);
 s.rounds=[];assert.throws(()=>C.validate(s));
});

test('roster export preserves text and anchors images after missing avatars',async()=>{
 const X=require('../Web/vendor/xlsx.full.min.js');
 require('../Web/roster-export.js');
 const exportBook=globalThis.RosterExport.workbook;
 await assert.rejects(exportBook([],X),/尚未导入/);
 const first={name:'样例甲',code:'001',specialSituation:'=1+1'};
 for(const withImage of [false,true]){
  const bytes=await exportBook([first,{name:'样例乙',department:'示例组',...(withImage?{avatar}:{})}],X);
  const book=X.read(bytes,{type:'array',bookFiles:true});
  const sheet=book.Sheets['成员名单'];
  assert.equal(sheet.E2.v,'001');
  assert.equal(sheet.F2.v,'=1+1');
  assert.equal(sheet.F2.f,undefined);
  assert.equal(sheet.D3.v,'示例组');
  const drawing=book.files['xl/drawings/drawing1.xml'];
  assert.equal(!!drawing,withImage);
  if(withImage){
   assert.match(new TextDecoder().decode(drawing.content),/<xdr:row>2<\/xdr:row>/);
   assert.equal(Buffer.from(book.files['xl/media/avatar2.png'].content).toString('base64'),avatar.split(',')[1]);
  }
 }
});

test('looksLikeSiteConfig distinguishes site/game configs from activity backups',()=>{
 assert.equal(C.looksLikeSiteConfig(C.initial()),false);
 assert.equal(C.looksLikeSiteConfig({host:'lottery.local',web:{key:'demo-v1'}}),true);
 assert.equal(C.looksLikeSiteConfig({gameHost:'example.com',activityId:'',games:[{id:'g1',name:'测试'}]}),true);
 assert.equal(C.looksLikeSiteConfig(null),false);
 assert.equal(C.looksLikeSiteConfig([]),false);
 assert.equal(C.looksLikeSiteConfig({unrelated:true}),false);
});
