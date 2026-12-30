/* Lottery model. No network, dependencies, or preset winners. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LotteryCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const D = typeof module === 'object' && module.exports ? require('./display-layout.js') : globalThis.DisplayLayout;
  const S = typeof module === 'object' && module.exports ? require('./shortcuts.js') : globalThis.LotteryShortcuts;
  const defaultConfetti = () => ({ duration: 4500, density: 100, coverage: 100 });
  const defaultTiming = () => ({ cardStyle: 'deal', cardInterval: 1200, cardRollStopInterval: 0, wheelHold: 2400 });
  const site = globalThis.LotterySite || {};
  const branding = () => ({company:'年会抽奖',english:'LUCKY DRAW',mark:'奖',caption:'幸运抽奖',year:'好运',...site.brand});
  function roundForRoute(state,route) {
    if (!/^round-([1-9]|1[0-9]|20)$/.test(route)) return;
    return state.rounds[Number(route.slice(6))-1];
  }
  function initial() {
    const rounds = site.rounds ? JSON.parse(JSON.stringify(site.rounds)) :
      Array.from({length:6}, (_,i)=>({id:'round-'+(i+1),name:'第 '+(i+1)+' 轮',count:1,guest:'',prize:'',mode:'card'}));
    return { version: 1, revision: 0, title: site.title || '年会抽奖', theme: site.theme || '好运相伴', brand: branding(),
      roster: [], rounds, records: [], demo: false, display: D.defaults(),
      timing: defaultTiming(), confetti: defaultConfetti(), shortcuts: S.defaults() };
  }
  function parseDelimited(text) {
    text = text.replace(/^\uFEFF/, '');
    const first = text.split(/\r?\n/)[0] || '';
    const delimiter = first.includes('\t') ? '\t' : ',';
    const rows = []; let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"') {
        if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
        else if (!quoted && cell.length) cell += c;
        else quoted = !quoted;
      } else if (c === delimiter && !quoted) { row.push(cell); cell = ''; }
      else if ((c === '\n' || c === '\r') && !quoted) {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); if (row.some(x => x.trim())) rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (quoted) throw new Error('文本中有未闭合的引号，请检查 CSV 格式。');
    row.push(cell); if (row.some(x => x.trim())) rows.push(row);
    return rows;
  }
  function normalizeRows(rows, mapping, hasHeader) {
    const people = [], seen = new Set(); let duplicates = 0, skipped = 0;
    for (const row of rows.slice(hasHeader ? 1 : 0)) {
      const get = k => mapping[k] >= 0 ? String(row[mapping[k]] ?? '').trim() : '';
      const name = get('name'), department = get('department'), code = get('code');
      if (!name) { skipped++; continue; }
      const id = code ? 'code:' + code : 'person:' + JSON.stringify([name, department]);
      if (seen.has(id)) { duplicates++; continue; }
      const avatar = mapping.avatar >= 0 ? get('avatar') : '';
      if (avatar && !validAvatar(avatar)) throw new Error('头像需要使用 Excel 内嵌图片或有效的图片数据，请勿选择头像链接、文件路径列。');
      const specialSituation = cleanSpecialSituation(get('specialSituation'));
      seen.add(id);
      people.push({ id, name, department, code, ...(avatar ? { avatar } : {}),
        ...(specialSituation ? { specialSituation } : {}) });
    }
    if (people.length > 10000) throw new Error('单场名单最多支持 10,000 人。');
    return { people, duplicates, skipped };
  }
  function cleanSpecialSituation(value) {
    const text = value.trim();
    if (text.length > 300) throw new Error('特殊情况最多填写 300 个字符。');
    return text;
  }
  function setSpecialSituation(state, id, value) {
    const specialSituation = cleanSpecialSituation(value);
    const index = state.roster.findIndex(person => person.id === id);
    if (index < 0) throw new Error('该成员已不在当前名单中，请刷新后重试。');
    const current = state.roster[index];
    if ((current.specialSituation || '') === specialSituation) return state;
    const roster = state.roster.slice();
    const person = { ...current };
    if (specialSituation) person.specialSituation = specialSituation;
    else delete person.specialSituation;
    roster[index] = person;
    return { ...state, roster };
  }
  function validAvatar(value) {
    return typeof value === 'string' && value.length <= 24000 && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
  }
  function eligible(state) {
    const won = new Set(state.records.flatMap(r => r.winners.map(p => p.id)));
    return state.roster.filter(p => !won.has(p.id));
  }
  function removePerson(state, id) {
    if (state.records.length) throw new Error('已有开奖结果，名单已锁定，不能删除成员。');
    if (!state.roster.some(p => p.id === id)) throw new Error('该成员已不在当前名单中，请刷新后重试。');
    return { ...state, roster: state.roster.filter(p => p.id !== id) };
  }
  function randomInt(max, crypto) {
    if (!Number.isInteger(max) || max < 1) throw new Error('随机范围错误。');
    const limit = Math.floor(4294967296 / max) * max;
    const v = new Uint32Array(1);
    do { crypto.getRandomValues(v); } while (v[0] >= limit);
    return v[0] % max;
  }
  function progress(state, roundId) {
    const round = state.rounds.find(r => r.id === roundId);
    const count = state.records.find(r => r.roundId === roundId)?.winners.length || 0;
    return { count, remaining: Math.max(0, (round?.count || 0) - count), complete: !!round && count >= round.count };
  }
  function draw(state, roundId, crypto) {
    const round = state.rounds.find(r => r.id === roundId);
    if (!round) throw new Error('未找到此轮奖项。');
    const previous = state.records.find(r => r.roundId === roundId), status = progress(state, roundId);
    if (status.complete || (round.mode !== 'wheel' && previous)) throw new Error('此轮已经开奖，不能重复抽取。');
    const pool = eligible(state);
    if (pool.length < status.remaining) throw new Error('剩余未中奖人数不足，无法抽取本轮。');
    const count = round.mode === 'wheel' ? 1 : round.count, time = new Date().toISOString();
    for (let i = 0; i < count; i++) {
      const j = i + randomInt(pool.length - i, crypto);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return { id: previous?.id || 'draw-' + Date.now() + '-' + state.revision, roundId,
      roundName: round.name, prize: round.prize, time: previous?.time || time,
      winners: [...(previous?.winners || []), ...pool.slice(0, count).map(({ specialSituation: _, ...p }) => ({ ...p, wonAt: time }))] };
  }
  function validate(state) {
    const fail = () => { throw new Error('备份格式不正确或数据不完整，未导入。'); };
    const str = x => typeof x === 'string' && x.length <= 300;
    if (!state || state.version !== 1 || !Number.isInteger(state.revision) || state.revision < 0 ||
      !str(state.title) || !str(state.theme) || typeof state.demo !== 'boolean' ||
      !Array.isArray(state.roster) || state.roster.length > 10000 || !Array.isArray(state.rounds) ||
      state.rounds.length < 1 || state.rounds.length > 20 || !Array.isArray(state.records)) fail();
    if (state.brand === undefined) state.brand = branding();
    for (const [key,max] of Object.entries({company:60,english:40,mark:2,caption:80,year:4})) {
      const value=state.brand?.[key];
      if (!str(value) || value.length>max || !value.trim()) fail();
    }
    if (state.display === undefined) state.display = D.defaults();
    if (state.timing === undefined) state.timing = defaultTiming();
    const timing = state.timing;
    const integerInRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
    if (!timing || !integerInRange(timing.cardInterval, 0, 10000) || !integerInRange(timing.wheelHold, 0, 30000)) fail();
    // Older saves used a zero deal interval to select rolling with a simultaneous stop.
    if (timing.cardStyle === undefined && timing.cardRollStopInterval === undefined) {
      timing.cardStyle = timing.cardInterval === 0 ? 'roll' : 'deal';
      timing.cardInterval ||= defaultTiming().cardInterval;
      timing.cardRollStopInterval = 0;
    }
    if (!['deal', 'roll'].includes(timing.cardStyle) || timing.cardInterval === 0 ||
      !integerInRange(timing.cardRollStopInterval, 0, 10000)) fail();
    // The previous settings allowed a 30-second wheel hold; keep old archives usable within the new limit.
    timing.wheelHold = Math.min(10000, timing.wheelHold);
    if (state.confetti === undefined) state.confetti = defaultConfetti();
    const confetti = state.confetti;
    const coverage = confetti?.coverage === undefined ? 100 : confetti.coverage;
    if (!confetti || !Number.isInteger(confetti.duration) || confetti.duration < 0 || confetti.duration > 10000 ||
      !Number.isInteger(confetti.density) || confetti.density < 0 || confetti.density > 600 ||
      !Number.isInteger(coverage) || coverage < 20 || coverage > 100) fail();
    confetti.coverage = coverage;
    state.shortcuts = S.validate(state.shortcuts);
    // Earlier versions saved separate wheel layouts; keep the card layout as the shared design.
    state.display = D.validate(state.display);
    const ids = new Map();
    for (const p of state.roster) {
      if (!p || !str(p.id) || !p.id || !str(p.name) || !p.name || !str(p.department) || !str(p.code) || ids.has(p.id)) fail();
      if (p.specialSituation !== undefined && !str(p.specialSituation)) fail();
      ids.set(p.id, p);
      if (p.avatar !== undefined && !validAvatar(p.avatar)) fail();
    }
    const rounds = new Map();
    for (const r of state.rounds) {
      if (!r || !str(r.id) || !r.id || rounds.has(r.id) || !str(r.name) || !r.name ||
        !str(r.guest) || !str(r.prize) || !Number.isInteger(r.count) || r.count < 1 || r.count > 30) fail();
      // Older backups did not contain a mode; preserve their card behavior.
      if (r.mode === undefined) r.mode = 'card';
      if (!['card', 'wheel'].includes(r.mode)) fail();
      rounds.set(r.id, r);
    }
    const seen = new Set(), done = new Set();
    for (const r of state.records) {
      if (!r || typeof r !== 'object') fail();
      const round = rounds.get(r.roundId);
      if (!r || !str(r.id) || !round || done.has(r.roundId) || !str(r.roundName) || !str(r.prize) ||
        !str(r.time) || !Number.isFinite(Date.parse(r.time)) || !Array.isArray(r.winners) || r.winners.length < 1 ||
        r.winners.length > round.count || (round.mode !== 'wheel' && r.winners.length !== round.count)) fail();
      done.add(r.roundId);
      for (const p of r.winners) {
        const source = p && ids.get(p.id);
        if (!source || seen.has(p.id) || ['id','name','department','code'].some(k => source[k] !== p[k])) fail();
        if (p.avatar !== undefined && (p.avatar !== source.avatar || !validAvatar(p.avatar))) fail();
        if (p.wonAt !== undefined && (!str(p.wonAt) || !Number.isFinite(Date.parse(p.wonAt)))) fail();
        seen.add(p.id);
      }
    }
    return state;
  }
  function csvCell(v) {
    let s = String(v ?? '');
    // Neutralize spreadsheet formulas, including values with leading whitespace.
    if (/^[\s]*[=+@-]/.test(s) || /^[\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function resultsCSV(state) {
    const rows = [['奖项','奖品','姓名','部门','工号','开奖时间','模式']];
    for (const r of state.records) for (const p of r.winners)
      rows.push([r.roundName, r.prize, p.name, p.department, p.code, new Date(p.wonAt || r.time).toLocaleString('zh-CN'), state.demo ? '演示' : '正式']);
    return '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  }
  function hostViewResults(state, currentRoundId, revealedCount) {
    const situations = new Map(state.roster.filter(person => person.specialSituation)
      .map(person => [person.id, person.specialSituation]));
    const rounds = state.records.flatMap(record => {
      const visible = record.roundId === currentRoundId && revealedCount !== undefined
        ? record.winners.slice(0, revealedCount) : record.winners;
      if (!visible.length) return [];
      return [{ id: record.roundId, name: record.roundName, prize: record.prize, time: record.time,
        winners: visible.map(({ id, name, department }) => {
          const specialSituation = situations.get(id);
          return { name, department, ...(specialSituation ? { specialSituation } : {}) };
        }) }];
    });
    return { title: state.title, currentRoundId, rounds };
  }
  function looksLikeSiteConfig(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
    if (Array.isArray(data.roster) || Array.isArray(data.records)) return false;
    return ['host', 'web', 'gameHost', 'activityId', 'gameTemplate', 'games'].some(k => Object.hasOwn(data, k));
  }
  function nonWinnersCSV(state) {
    const rows = [['序号','姓名','部门','工号'], ...eligible(state).map((p, i) => [i + 1, p.name, p.department, p.code])];
    return '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  }
  return { initial, roundForRoute, parseDelimited, normalizeRows, validAvatar, eligible, removePerson, setSpecialSituation, randomInt, progress, draw, validate, looksLikeSiteConfig, resultsCSV, nonWinnersCSV, hostViewResults };
});
