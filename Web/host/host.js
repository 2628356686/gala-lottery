'use strict';
const $ = id => document.getElementById(id);
const batch = $('batch'), connection = $('connection');
const sessionKey = 'lottery-host-view-token';
const scanned = location.hash.slice(1);
let token = /^[a-f0-9]{32}$/i.test(scanned) ? scanned : '';
try {
  if (token) sessionStorage.setItem(sessionKey, token);
  else token = sessionStorage.getItem(sessionKey) || '';
} catch (_) { /* The QR link still works when storage is unavailable. */ }
let snapshot, lastPayload = '', manualBatch = '';

const exportAll = $('exportAll');
const exportHint = $('exportHint').textContent;

function csvCell(value) {
  let text = String(value ?? '');
  if (/^\s*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

exportAll.addEventListener('click', () => {
  if (exportAll.disabled || !snapshot?.rounds.length) return;
  const rows = [['奖项', '奖品', '姓名', '部门', '特殊情况']];
  for (const round of snapshot.rounds) {
    for (const winner of round.winners) {
      rows.push([round.name, round.prize, winner.name, winner.department, winner.specialSituation]);
    }
  }
  const csv = '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  const now = new Date();
  const stamp = [now.getFullYear(), now.getMonth()+1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()]
    .map(n => String(n).padStart(2, '0')).join('');
  const link = document.createElement('a');
  try {
    link.href = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
    link.download = '中奖名单_全部批次_' + stamp + '.csv';
    document.body.append(link);
    link.click();
    $('exportHint').textContent = '已请求下载 ' + (rows.length-1) + ' 人的名单。如未下载，请用系统浏览器打开此页。';
  } catch {
    $('exportHint').textContent = '无法下载，请用系统浏览器打开此页后重试。';
  } finally {
    link.remove();
    if (link.href) setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }
});

function render() {
  $('exportHint').textContent = exportHint;
  if (!snapshot) return;
  $('eventTitle').textContent = snapshot.title;
  const rounds = snapshot.rounds.slice().reverse();
  const selected = rounds.find(round => round.id === manualBatch)
    || rounds.find(round => round.id === snapshot.currentRoundId) || rounds[0];
  const options = rounds.length ? rounds.map(round => new Option(round.name, round.id))
    : [new Option('暂无已揭晓批次', '')];
  batch.replaceChildren(...options);
  batch.disabled = !selected;
  $('batchContent').hidden = !selected;
  $('empty').hidden = Boolean(selected);
  if (!selected) return;
  batch.value = selected.id;
  $('batchTitle').textContent = selected.name;
  $('winnerCount').textContent = `已揭晓 ${selected.winners.length} 人`;
  $('prize').hidden = !selected.prize;
  $('prize').textContent = selected.prize;
  $('winners').replaceChildren(...selected.winners.map((winner, index) => {
    const item = document.createElement('li');
    const order = document.createElement('span');
    order.className = 'order';
    order.textContent = String(index + 1).padStart(2, '0');
    const person = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = winner.name;
    person.append(name);
    if (winner.department) {
      const department = document.createElement('small');
      department.textContent = winner.department;
      person.append(department);
    }
    if (winner.specialSituation) {
      item.classList.add('has-special-situation');
      const situation = document.createElement('small');
      situation.className = 'winner-special-situation';
      situation.textContent = winner.specialSituation;
      person.append(situation);
    }
    item.append(order, person);
    return item;
  }));
}

batch.addEventListener('change', () => { manualBatch = batch.value; render(); });

async function refresh() {
  const request = new AbortController();
  const timeout = setTimeout(() => request.abort(), 4500);
  try {
    const response = await fetch('/api/winners', { headers: { Authorization: `Bearer ${token}` }, signal: request.signal });
    if (response.status === 403) {
      snapshot = undefined;
      exportAll.disabled = true;
      $('winners').replaceChildren();
      $('eventTitle').textContent = '';
      $('batchContent').hidden = true;
      $('empty').hidden = true;
      batch.replaceChildren(new Option('请重新扫码', ''));
      batch.disabled = true;
      connection.textContent = '链接已失效，请重新扫描电脑上的二维码。';
      return;
    }
    if (!response.ok) throw new Error('Results unavailable');
    const payload = await response.text();
    if (payload !== lastPayload) {
      snapshot = JSON.parse(payload);
      lastPayload = payload;
      render();
    }
    exportAll.disabled = !snapshot.rounds.length;
    if (connection.textContent !== '已连接 · 自动更新') connection.textContent = '已连接 · 自动更新';
  } catch (_) {
    exportAll.disabled = true;
    const message = snapshot ? '连接中断，显示上次同步的名单。正在重连…' : '暂未连上，请确认手机与电脑连接同一局域网。';
    if (connection.textContent !== message) connection.textContent = message;
  } finally { clearTimeout(timeout); }
  setTimeout(refresh, 1000);
}

if (token) refresh();
else connection.textContent = '请扫描桌面程序里的主持人查阅二维码。';