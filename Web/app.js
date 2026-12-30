/* Local-only event controller. Open index.html in Edge or Chrome. */
(() => {
  'use strict';
  const C = window.LotteryCore, S = window.LotteryShortcuts;
  const KEY = window.LotterySite?.key || 'lottery-v1', LOCK = KEY + '-lock';
  const $ = id => document.getElementById(id);
  const escape = s => String(s ?? '').replace(/[&<>"']/g, x => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[x]));
  let state = C.initial(), storageProblem = false, corrupted = false;
  let selected, rolling = false, tick = null, startedAt = 0, previewRows = [], previewResult = null;
  let sound = false, volume = .35, audioContext, music = null, musicURL = null, toastTimer, lockTimer;
  let pendingConfirm = null, requiredPhrase = '';
  let readingRoster = false;
  let pptControlled = !!window.__LOTTERY_PPT_CONTROLLED__;
  let revealing = false, wheelPool = [], wheelRotation = 0, wheelRaf = 0, wheelHoldTimer = null, wheelFlyTimer = null;
  let wheelObserver = null, pendingWinner = null, wheelPhase = '', latestWheelWinner = '';
  const wheelSpeed = .42, wheelSettleDuration = 2400;
  let cardRevealTimer = null, cardRevealed = 0;
  let cardDeckObserver = null;
  let confettiTimer;
  let hostViewActive = false, lastHostResults = '';
  let shortcutDraft = null, recordingShortcut = '', lastNativeShortcuts = '';
  const owner = Date.now() + '-' + Math.random().toString(36).slice(2);
  const displayEditor=window.createDisplayEditor({getState:()=>state,save:display=>{const next=clone(state);next.display=display;return commit(next);},ask,notify});
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) state = C.validate(JSON.parse(raw));
    localStorage.setItem(KEY + '-check', '1'); localStorage.removeItem(KEY + '-check');
  } catch (e) {
    storageProblem = true;
    try { corrupted = !!localStorage.getItem(KEY); } catch (_) {}
  }
  selected = state.rounds.find(r => !C.progress(state, r.id).complete)?.id || state.rounds[0].id;
  function raiseToast() {
    const toast=$('toast');
    if(toast.hidden)return;
    if(typeof toast.showPopover==='function'){
      if(toast.matches(':popover-open'))toast.hidePopover();
      toast.showPopover();
    }else{
      const dialogs=[...document.querySelectorAll('dialog[open]')];
      (dialogs.at(-1)||document.body).appendChild(toast);
    }
  }
  function notify(message) {
    $('toast').textContent = message; $('toast').hidden = false;raiseToast();
    clearTimeout(toastTimer); toastTimer = setTimeout(() => {
      const toast=$('toast');if(typeof toast.hidePopover==='function'&&toast.matches(':popover-open'))toast.hidePopover();
      toast.hidden=true;
    }, 4800);
  }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function ask({ title='确认操作', message, phrase='', confirmText='确认继续', danger=false }) {
    if (pendingConfirm) return Promise.resolve(false);
    $('confirmTitle').textContent=title; $('confirmMessage').textContent=message;
    requiredPhrase=phrase; $('confirmPhraseLabel').hidden=!phrase;
    $('confirmPhraseHint').textContent=phrase ? '请输入“' + phrase + '”确认' : '';
    $('confirmPhraseInput').value=''; $('confirmAccept').textContent=confirmText;
    $('confirmAccept').disabled=!!phrase;
    $('confirmAccept').className=danger?'danger-button filled':'dark-button';
    $('confirmSymbol').textContent=danger?'!':'↗';
    $('confirmDialog').showModal();
    raiseToast();
    if(phrase) $('confirmPhraseInput').focus(); else $('confirmCancel').focus();
    return new Promise(resolve => pendingConfirm=resolve);
  }
  function resolveConfirm(accepted) {
    if(accepted && requiredPhrase && $('confirmPhraseInput').value.trim()!==requiredPhrase)return;
    const resolve=pendingConfirm;pendingConfirm=null;requiredPhrase='';$('confirmDialog').close();
    if(resolve)resolve(accepted);
  }
  function currentRound() { return state.rounds.find(r => r.id === selected); }
  function currentRecord() { return state.records.find(r => r.roundId === selected); }
  function displayPerson(person) {
    const source = person?.id ? state.roster.find(item => item.id === person.id) : null;
    return source ? { ...source, ...person, ...(source.specialSituation ? { specialSituation: source.specialSituation } : {}) } : person;
  }
  function busy() { return rolling || revealing; }
  function commit(next, force = false) {
    try {
      if (corrupted && !force) throw new Error('本机存档异常，已保留原存档。请恢复有效备份，或清空记录重新初始化。');
      const raw = localStorage.getItem(KEY);
      if (!force && raw) {
        const latest = C.validate(JSON.parse(raw));
        if (latest.revision !== state.revision) {
          state = latest; render(); throw new Error('另一窗口已更新活动。已载入最新记录，请仅保留一个抽奖窗口。');
        }
      }
      next.revision = state.revision + 1;
      C.validate(next);
      localStorage.setItem(KEY, JSON.stringify(next));
      state = next; storageProblem = false; corrupted = false; render(); return true;
    } catch (e) {
      notify(e.message || '无法保存到本机，未执行本次操作。'); return false;
    }
  }
  function table(headers, rows) {
    if (!rows.length) return '<div class="table-empty">暂无数据</div>';
    return '<table><thead><tr>' + headers.map(x => '<th>' + escape(x) + '</th>').join('') + '</tr></thead><tbody>' +
      rows.map(row => '<tr>' + row.map(x => '<td title="' + escape(x) + '">' + escape(x) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
  }
  const brandFields=['company','english','mark','year','caption'];
  function render() {
    const b=state.brand;
    $('brandCompany').textContent=b.company;
    $('brandEnglish').textContent=b.english;
    $('brandMark').textContent=b.mark;
    $('brandYear').textContent=b.year;
    document.title=b.caption;
    if(window.__LOTTERY_DESKTOP__) window.chrome.webview.postMessage({type:'caption',value:b.caption});
    const tag=window.LotterySite?.tag || '外派组';
    const suffix=window.LotterySite?.suffix || '外派';
    $('tagOption').value=tag;
    $('tagLabel').textContent=tag+'、出差、请假显示“部门-'+suffix+'/出差/请假”';
    if (!state.rounds.some(r => r.id === selected)) selected = state.rounds.find(r => !C.progress(state,r.id).complete)?.id || state.rounds[0].id;
    const r = currentRound(), rec = currentRecord(), pool = C.eligible(state), progress = C.progress(state,selected), wheel = r.mode === 'wheel';
    const deckVisible = !wheel && state.timing.cardStyle === 'deal' && busy();
    $('cardDeckDock').hidden=!deckVisible;
    $('cardDeckDock').parentElement.classList.toggle('deck-active',deckVisible);
    document.body.classList.toggle('wheel-mode',wheel && !!state.roster.length);
    $('eventTitle').textContent = state.title; $('theme').textContent = state.theme;
    $('demoBanner').hidden = !state.demo;
    $('saveStatus').textContent = storageProblem ? '本机存储异常' : '本机自动保存';
    $('totalCount').innerHTML = state.roster.length + '<small> 人</small>';
    $('wonCount').textContent = state.roster.length - pool.length;
    $('eligibleCount').textContent = pool.length;
    $('roundList').innerHTML = state.rounds.map((round, i) => {
      const status = C.progress(state,round.id), done = status.complete;
      return '<button class="round-button ' + (selected === round.id ? 'active' : '') + '" data-round="' + escape(round.id) + '"' +
        (busy() ? ' disabled' : '') + '><span class="round-number">' + String(i + 1).padStart(2, '0') + '</span><span><strong>' + escape(round.name) +
        '</strong><small>' + (round.mode==='wheel' ? '转盘 · '+status.count+'/'+round.count+' 人' : round.count+' 人 · 卡片') + '</small></span>' + (done ? '<span class="done">✓</span>' : '') + '</button>';
    }).join('');
    const active=$('roundList').querySelector('.active');
    if(active && active.offsetHeight)active.scrollIntoView({block:'nearest'});
    $('roundTitle').textContent = r.name;
    $('footerRule').textContent = state.rounds.length + '轮好运 · 每人限中一次';
    const btn = $('drawButton'); btn.disabled = false; btn.classList.toggle('stop', rolling);
    $('nextButton').hidden = busy() || !progress.complete || state.rounds.every(x => C.progress(state,x.id).complete);
    $('nextButton').disabled = pptControlled || busy();
    $('nextRoundHint').hidden = $('nextButton').hidden;
    $('nextRoundHint').classList.toggle('is-locked',pptControlled);
    $('nextRoundHint').tabIndex=pptControlled?0:-1;
    $('nextRoundHint').setAttribute('aria-label',pptControlled?'请返回 PPT，点击对应奖项进入下一轮':'进入下一轮');
    $('nextRoundTooltip').hidden=!pptControlled;
    $('stageStatus').classList.toggle('is-complete', progress.complete && !busy() && state.roster.length > 0);
    syncShortcuts();
    if(wheel && state.roster.length) renderWheel(rec);
    if (rolling) {
      btn.textContent = '停止并揭晓';
      const stopKey = S.active(state.shortcuts, 'draw');
      const stopHint = stopKey ? '按 ' + S.label(stopKey) + ' 或点击停止' : '点击停止';
      $('stageStatus').textContent = wheel ? '转盘正在旋转 · ' + stopHint + '，本次揭晓 1 人' : '好运正在流转 · ' + stopHint;
    } else if (revealing) {
      btn.textContent = '正在揭晓…'; btn.disabled = true;
      if (wheel) $('stageStatus').textContent = wheelPhase==='settling' ? '转盘正在减速' : '幸运定格 · 稍后加入本轮中奖名单';
      else { renderCardReveal(rec); $('stageStatus').textContent = '正在逐张揭晓 · '+cardRevealed+' / '+r.count+' 人'; }
    } else if (!state.roster.length) {
      btn.innerHTML = '导入参与名单 <span>↗</span>';
      $('stageStatus').textContent = '导入名单，让好运开场';
      $('stage').className = 'stage';
      $('stage').innerHTML = '<div class="empty-stage"><span class="empty-symbol">' + escape(state.brand.year) + '</span><h2>下一份幸运，属于谁？</h2><p>导入参与名单，开启年会幸运时刻<br>也可先载入演示名单，熟悉现场操作</p></div>';
    } else if (progress.complete) {
      btn.textContent = '本轮已揭晓 ✓'; btn.disabled = true;
      $('stageStatus').textContent = '恭喜以上 ' + rec.winners.length + ' 位伙伴';
      if(!wheel) makeCards(rec.winners, 'revealed');
    } else {
      const shortage = pool.length < progress.remaining;
      btn.textContent = shortage ? '剩余人数不足' : wheel ? (progress.count ? '抽取下一位' : '启动转盘') : '开始抽奖'; btn.disabled = shortage || storageProblem;
      $('stageStatus').textContent = storageProblem ? '存储异常，请到活动管理恢复备份或重新初始化' : shortage ? '本轮还需 ' + progress.remaining + ' 人，当前仅剩 ' + pool.length + ' 人未中奖' : wheel ? '已揭晓 ' + progress.count + ' / ' + r.count + ' 人 · 再启动 ' + progress.remaining + ' 次完成本轮' : '等待好运';
      if(!wheel) makeCards(Array.from({ length: r.count }, () => ({ name: '待揭晓', department: 'GOOD LUCK', code: '' })), 'ready');
    }
    $('manageButton').disabled = busy(); $('presentButton').textContent = document.body.classList.contains('presentation') ? '退出大屏' : '大屏模式';
    if ($('manager').open) renderManager();
    syncHostResults();
  }
  function hostResults() {
    let revealedCount;
    if (revealing) {
      if (currentRound()?.mode === 'wheel') {
        if (wheelPhase === 'settling') revealedCount = Math.max(0, (currentRecord()?.winners.length || 0) - 1);
      } else revealedCount = cardRevealed;
    }
    return C.hostViewResults(state, selected, revealedCount);
  }
  function syncHostResults() {
    if (!hostViewActive) return;
    const results = hostResults();
    const serialized = JSON.stringify(results);
    if (serialized === lastHostResults) return;
    window.chrome.webview.postMessage({ type: 'host-view-results', results });
    lastHostResults = serialized;
  }
  function makeCards(people, mode) {
    cardDeckObserver?.disconnect();
    $('stage').removeAttribute('data-card-reveal');
    $('stage').removeAttribute('data-wheel-round'); wheelObserver?.disconnect();
    const n = people.length, columns = n === 1 ? 1 : n <= 3 ? n : n <= 8 ? 4 : n <= 15 ? 5 : 6;
    $('stage').className = 'stage grid ' + mode + (n === 1 ? ' single' : n <= 3 ? ' few' : '');
    $('stage').style.setProperty('--columns', columns);
    $('stage').innerHTML = people.map((p, i) => '<div class="person-card designed-card" style="animation-delay:' + i * 25 + 'ms">' + DisplayLayout.person(displayPerson(p),'card',state.display) + '</div>').join('');
  }
  function cardBack() {
    return '<div class="lottery-card-back" aria-label="待发出的抽奖卡片"><span>✦</span><strong>' + escape(state.brand.year) + '</strong><small>共赴新程 · 好运将至</small></div>';
  }
  function positionCardDeck() {
    const stage=$('stage'),dock=$('cardDeckDock'),cards=stage.querySelectorAll('.person-card');
    if(dock.hidden)return;
    const area=stage.getBoundingClientRect(),anchor=dock.getBoundingClientRect();
    const deckX=anchor.left-area.left+anchor.width/2-12;
    const deckY=anchor.top-area.top+anchor.height/2;
    cards.forEach((card,i)=>{
      const maxWidth=Math.min(260,anchor.width/1.5),maxHeight=Math.max(24,anchor.height-44);
      const scale=Math.min(maxWidth/card.offsetWidth,maxHeight/card.offsetHeight);
      const offset=(i%5-2)*2;
      const x=deckX-card.offsetLeft-card.offsetWidth/2+offset;
      const y=deckY-card.offsetTop-card.offsetHeight/2+offset;
      card.style.setProperty('--deck-transform',`translate(${x}px,${y}px) scale(${scale}) rotate(${offset*.7}deg)`);
    });
  }
  function prepareCardDeck(count, gather) {
    makeCards(Array.from({length:count},()=>({name:'',department:'',code:''})), 'card-gathering');
    const stage=$('stage'),cards=stage.querySelectorAll('.person-card');
    cards.forEach((card,i)=>{
      card.classList.add('card-waiting');card.style.animationDelay=(650+i%5*75)+'ms';card.style.zIndex=String(count-i);
      card.style.setProperty('--shuffle-direction',i%2===0?-1:1);
      card.innerHTML=cardBack();
    });
    positionCardDeck();
    if(gather){
      const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      cards.forEach((card,i)=>card.animate([{transform:'none'},{transform:card.style.getPropertyValue('--deck-transform')}],{duration:reduced?0:520,delay:reduced?0:i*5,easing:'cubic-bezier(.4,0,.2,1)'}));
    }
    cardDeckObserver ||= new ResizeObserver(positionCardDeck);cardDeckObserver.observe(stage);cardDeckObserver.observe($('cardDeckDock'));
  }
  function dealCard(card,person,index) {
    card.getAnimations().forEach(animation=>animation.cancel());
    const from=card.style.getPropertyValue('--deck-transform');
    card.innerHTML=DisplayLayout.person(displayPerson(person),'card',state.display)+cardBack();
    card.classList.remove('card-waiting');card.classList.add('card-shown');card.style.zIndex=String(100+index);
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration=reduced?0:Math.min(550,Math.max(240,state.timing.cardInterval*.8));
    card.animate([{transform:from},{transform:'none'}],{duration,easing:'cubic-bezier(.2,.75,.25,1)'});
    card.querySelector('.display-person').animate([{opacity:0},{opacity:1}],{duration:duration*.6,delay:duration*.35,fill:'backwards'});
    const back=card.querySelector('.lottery-card-back');
    back.animate([{opacity:1},{opacity:0}],{duration:duration*.6,fill:'forwards'}).onfinish=()=>back.remove();
  }
  function renderCardReveal(record) {
    if (!record) return;
    const stage=$('stage');
    const dealing = state.timing.cardStyle === 'deal';
    if (stage.dataset.cardReveal!==record.id) {
      if (dealing) {
        if(!stage.classList.contains('card-gathering')||stage.querySelectorAll('.person-card').length!==record.winners.length)prepareCardDeck(record.winners.length,false);
        stage.querySelectorAll('.person-card').forEach(card=>card.getAnimations().forEach(animation=>animation.cancel()));
        stage.classList.replace('card-gathering','card-revealing');
      }
      stage.dataset.cardReveal=record.id;stage.dataset.shown='0';
    }
    const cards=stage.querySelectorAll('.person-card');
    for(let i=Number(stage.dataset.shown);i<cardRevealed;i++){
      if (dealing) dealCard(cards[i],record.winners[i],i);
      else {
        DisplayLayout.update(cards[i], displayPerson(record.winners[i]), state.display);
        cards[i].classList.add('card-shown');
      }
    }
    stage.dataset.shown=String(cardRevealed);
  }
  function revealCards(interval) {
    const finish = () => {
      clearInterval(tick);
      revealing = false;
      releaseLock();
      render();
      revealSound();
      fireConfetti();
    };
    const advance=()=>{
      if(!revealing || currentRound().mode==='wheel')return;
      cardRevealed++;render();playTone(659.25,.18,0,'triangle',.25);
      if (cardRevealed < currentRecord().winners.length) cardRevealTimer = setTimeout(advance, interval);
      else if (state.timing.cardStyle === 'deal') cardRevealTimer = setTimeout(finish, 600);
      else finish();
    };
    advance();
  }
  function avatarMarkup(p) {
    return '<span class="person-avatar"><img alt="" '+(C.validAvatar(p.avatar)?'src="'+p.avatar+'"':'hidden')+'><span '+(C.validAvatar(p.avatar)?'hidden':'')+'>'+escape(p.name?.slice(0,1)||'幸')+'</span></span>';
  }
  const rosterCollator = new Intl.Collator('zh-CN-u-co-pinyin', { numeric:true, sensitivity:'base' });
  let rosterSortKey = '', rosterDescending = false;
  function rosterHeader(label, key) {
    const active = key === rosterSortKey;
    const direction = rosterDescending ? 'descending' : 'ascending';
    const next = !active ? '升序排列' : rosterDescending ? '恢复原顺序' : '降序排列';
    const icon = !active ? '↕' : rosterDescending ? '↓' : '↑';
    return `<th scope="col"${active ? ' aria-sort="'+direction+'"' : ''}>
      <button type="button" data-roster-sort="${key}" title="${next}" aria-label="${label}，点击${next}">${label}<span aria-hidden="true">${icon}</span></button></th>`;
  }
  function peopleTable(people, editable = false) {
    const locked=state.records.length>0 || busy();
    const reason=state.records.length?'已有开奖结果，名单已锁定，不能删除成员。':'正在抽奖或揭晓结果，暂时不能删除成员。';
    const action=p=>editable?'<td><span class="person-delete-wrap"'+(locked?' tabindex="0" title="'+reason+'" aria-label="'+reason+'"':'')+'><button type="button" class="danger-button person-delete" data-remove-person="'+escape(p.id)+'" aria-label="删除'+escape(p.name)+(p.code?'（'+escape(p.code)+'）':'')+'"'+(locked?' disabled':' title="从本场参与名单中删除该成员"')+'>删除</button></span></td>':'';
    const situation = person => {
      const value = escape(person.specialSituation || '');
      if (!editable) return `<td>${value}</td>`;
      return `<td><input class="special-situation-input" type="text" list="specialSituationOptions" maxlength="300"
        data-special-situation="${escape(person.id)}" aria-label="${escape(person.name)}的特殊情况"
        value="${value}" placeholder="选择或输入"${busy() ? ' disabled' : ''}></td>`;
    };
    const headers = [['姓名','name'], ['头像'], ['部门','department'], ['工号','code'], ['特殊情况','specialSituation']];
    if (editable) headers.push(['操作']);
    const heading = headers.map(([label,key]) => editable && key ? rosterHeader(label,key) : `<th>${label}</th>`).join('');
    const rows = people.map(p => `<tr><td>${escape(p.name)}</td><td>${avatarMarkup(p)}</td>
      <td>${escape(p.department)}</td><td>${escape(p.code)}</td>${situation(p)}${action(p)}</tr>`);
    return `<table><thead><tr>${heading}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
  }
  function renderWheel(rec) {
    const stage=$('stage'), round=currentRound();
    if(stage.dataset.wheelRound!==selected) {
      cardDeckObserver?.disconnect();
      wheelObserver?.disconnect(); wheelRotation=0;
      stage.className='stage wheel-stage'; stage.dataset.wheelRound=selected;
      stage.innerHTML='<div class="wheel-arena"><div class="wheel-rig"><canvas id="wheelCanvas" width="1200" height="1200" role="img" aria-label="待抽奖名单转盘"></canvas><div class="wheel-pointer"></div><div class="wheel-hub"><small>' + escape(state.brand.year) + '</small><strong>幸运转盘</strong><span>GOOD LUCK</span></div></div><div class="wheel-spotlight" id="wheelSpotlight" hidden><span class="spotlight-kicker">幸运定格 · 恭喜中奖</span><strong id="spotlightName"></strong><span id="spotlightDetails"></span><small>即将加入本轮中奖名单</small></div></div><aside class="wheel-winners"><div class="wheel-list-top"><div><small>LUCKY WINNERS</small><h2>本轮中奖名单</h2></div><strong id="wheelProgress"></strong></div><ol id="wheelWinnerList" aria-label="本轮中奖名单"></ol><div class="wheel-empty-list" id="wheelEmptyList">每次启动抽取一人<br>幸运将在这里逐一汇集</div></aside>';
      wheelObserver=new ResizeObserver(resizeWheel);wheelObserver.observe(stage.querySelector('.wheel-arena'));
      wheelObserver.observe($('wheelWinnerList'));
    }
    if(!busy()) wheelPool=C.eligible(state);
    const visible=(rec?.winners || []).filter(p=>p.id!==pendingWinner?.id);
    stage.querySelector('.wheel-winners').classList.toggle('few-winners',round.count<=3);
    stage.querySelector('.wheel-winners').classList.toggle('solo-winner',round.count===1);
    $('wheelProgress').textContent=visible.length+' / '+round.count;
    $('wheelWinnerList').innerHTML=visible.map((p,i)=>{
      const department=DisplayLayout.department(displayPerson(p),state.display);
      const departmentMarkup=department?'<span class="winner-department">'+escape(department)+'</span>':'';
      const code=p.code?'<span class="winner-code">'+escape(p.code)+'</span>':'';
      const details=[departmentMarkup,code].filter(Boolean).join('<span aria-hidden="true">·</span>');
      return '<li class="'+(p.id===latestWheelWinner?'latest':'')+'"><span class="winner-order">'+String(i+1).padStart(2,'0')+'</span><div><div class="winner-name-line">'+avatarMarkup(p)+'<strong>'+escape(p.name)+'</strong></div>'+(details?'<small class="winner-details">'+details+'</small>':'')+'</div><span class="winner-check">✓</span></li>';
    }).join('');
    $('wheelEmptyList').hidden=visible.length>0;
    $('wheelSpotlight').hidden=!pendingWinner || wheelPhase==='settling';
    $('wheelSpotlight').className='wheel-spotlight'+(wheelPhase==='flying'?' flying':'');
    if(pendingWinner)$('wheelSpotlight').innerHTML='<span class="spotlight-kicker">幸运定格 · 恭喜中奖</span>'+DisplayLayout.person(displayPerson(pendingWinner),'wheel',state.display)+'<small>即将加入本轮中奖名单</small>';
    resizeWheel(); drawWheelCanvas(); setWheelRotation(wheelRotation);
  }
  function resizeWheel() {
    const arena=$('stage').querySelector('.wheel-arena'),rig=$('stage').querySelector('.wheel-rig');
    if(!arena||!rig)return;
    const size=Math.max(100,Math.min(arena.clientWidth-28,arena.clientHeight-22));
    const list=$('wheelWinnerList');
    if(list.clientHeight && list.closest('.few-winners') && window.innerWidth>760){
      // Wrapped departments may need more space even after sizing the rows in CSS.
      list.style.removeProperty('--winner-fit');
      let scale=1;
      for(let i=0;i<3 && list.scrollHeight>list.clientHeight;i++){
        scale*=.98*list.clientHeight/list.scrollHeight;
        list.style.setProperty('--winner-fit',scale);
      }
    }
    rig.style.width=size+'px';rig.style.height=size+'px';
  }
  function drawWheelCanvas() {
    const canvas=$('wheelCanvas');if(!canvas)return;
    const ctx=canvas.getContext('2d'),size=1200,c=size/2,r=560,n=wheelPool.length;
    ctx.clearRect(0,0,size,size);
    if(!n){ctx.beginPath();ctx.arc(c,c,r,0,Math.PI*2);ctx.fillStyle='#7e2631';ctx.fill();return;}
    const angle=Math.PI*2/n,colors=['#b44b48','#dfb97a','#8b2635','#c47759','#722336','#e4c595'];
    const highlight=pendingWinner && wheelPhase!=='settling' ? wheelPool.findIndex(p=>p.id===pendingWinner.id) : -1;
    const order=Array.from({length:n},(_,i)=>i);if(highlight>=0){order.splice(highlight,1);order.push(highlight);}
    for(const i of order){
      const start=-Math.PI/2+i*angle,end=start+angle,mid=(start+end)/2,active=i===highlight;
      ctx.save();ctx.translate(c+(active?Math.cos(mid)*16:0),c+(active?Math.sin(mid)*16:0));
      ctx.beginPath();ctx.moveTo(0,0);ctx.arc(0,0,active?r+8:r,start,end);ctx.closePath();
      ctx.fillStyle=active?'#fff0bc':colors[i%colors.length];ctx.fill();
      ctx.strokeStyle=active?'#fff7d4':'rgba(255,237,202,.3)';ctx.lineWidth=active?4:1;ctx.stroke();
      ctx.rotate(mid);ctx.font='500 '+Math.max(7,Math.min(26,(2*Math.PI*(r-35)/n)*.73))+'px "Microsoft YaHei", sans-serif';
      ctx.fillStyle=active||[1,5].includes(i%colors.length)?'#5a1926':'#fff0cd';ctx.textBaseline='middle';
      if(Math.cos(mid)<0){ctx.rotate(Math.PI);ctx.textAlign='left';ctx.fillText(wheelPool[i].name,-r+25,0,r*.65);}else{ctx.textAlign='right';ctx.fillText(wheelPool[i].name,r-25,0,r*.65);}
      ctx.restore();
    }
    ctx.beginPath();ctx.arc(c,c,r+2,0,Math.PI*2);ctx.strokeStyle='#e9c78d';ctx.lineWidth=7;ctx.stroke();
    canvas.setAttribute('aria-label','待抽奖名单转盘，共'+n+'人');
  }
  function setWheelRotation(degrees) {
    wheelRotation=degrees;const canvas=$('wheelCanvas');if(!canvas)return;
    canvas.style.transform='rotate('+degrees+'deg)';
  }
  function spinWheel() {
    let previous=performance.now();
    function frame(now){if(!rolling)return;const dt=Math.min(now-previous,80);previous=now;setWheelRotation(wheelRotation+dt*wheelSpeed);wheelRaf=requestAnimationFrame(frame);}
    wheelRaf=requestAnimationFrame(frame);
    tick=setInterval(()=>{if(!music)playTone(240,.045,0,'triangle',.18);},280);
  }
  function revealWheel(winner) {
    cancelAnimationFrame(wheelRaf);
    const index=wheelPool.findIndex(p=>p.id===winner.id),step=360/wheelPool.length;
    const targetMod=(360-(index+.5)*step)%360,start=wheelRotation;
    const distance=360+((targetMod-((start%360+360)%360)+360)%360),begin=performance.now(),duration=wheelSettleDuration;
    // Match the running speed at t=0, then slow continuously to zero at the winner.
    const exponent=wheelSpeed*duration/distance;
    function frame(now){
      if(!revealing)return;
      const t=Math.min(1,(now-begin)/duration);setWheelRotation(start+distance*(1-Math.pow(1-t,exponent)));
      if(t<1){wheelRaf=requestAnimationFrame(frame);return;}
      wheelPhase='spotlight';render();revealSound();fireConfetti();
      wheelHoldTimer=setTimeout(()=>{
        if(!revealing)return;wheelPhase='flying';render();
        wheelFlyTimer=setTimeout(()=>{latestWheelWinner=winner.id;pendingWinner=null;wheelPhase='';revealing=false;wheelRotation=0;releaseLock();render();
          const list=$('wheelWinnerList');
          if(list && list.scrollHeight>list.clientHeight)list.scrollTo({top:list.scrollHeight,behavior:'smooth'});
        },480);
      },state.timing.wheelHold);
    }
    wheelRaf=requestAnimationFrame(frame);
  }
  function acquireLock() {
    try {
      const previous = JSON.parse(localStorage.getItem(LOCK) || 'null');
      if (previous && previous.owner !== owner && previous.expires > Date.now()) throw new Error('另一窗口正在抽奖，请只保留一个操作窗口。');
      localStorage.setItem(LOCK, JSON.stringify({ owner, expires: Date.now() + 20000 }));
      const latest = JSON.parse(localStorage.getItem(LOCK));
      if (latest.owner !== owner) throw new Error('活动正在其他窗口操作。');
      lockTimer = setInterval(() => {
        try { localStorage.setItem(LOCK, JSON.stringify({ owner, expires: Date.now() + 20000 })); } catch (_) { abortRoll('保存连接异常，请核对已保存的中奖记录。'); }
      }, 5000);
      return true;
    } catch (e) { notify(e.message); return false; }
  }
  function releaseLock() {
    clearInterval(lockTimer);
    try { const lock = JSON.parse(localStorage.getItem(LOCK) || 'null'); if (lock?.owner === owner) localStorage.removeItem(LOCK); } catch (_) {}
  }
  function stopAudio() { if (music) { music.pause(); music.currentTime = 0; } }
  function silenceWebAudio(reset = false) {
    if (reset) stopAudio();
    else music?.pause();
    if (audioContext) {
      audioContext.close().catch(() => {});
      audioContext = undefined;
    }
  }
  function setSound(enabled, {reset = false} = {}) {
    sound = enabled;
    const button = $('soundButton');
    button.textContent = '音效 · ' + (sound ? '开' : '关');
    button.setAttribute('aria-pressed', String(sound));
    if (!enabled) silenceWebAudio(reset);
    if (pptControlled) {
      window.chrome?.webview?.postMessage(enabled
        ? {type:'ppt-music-start', volume, restart:reset}
        : {type:reset ? 'ppt-music-stop' : 'ppt-music-pause'});
      return;
    }
    if (!enabled) return;
    if (rolling && music) music.play().catch(() => {});
    else playTone(660,.15);
  }
  function abortRoll(message) { clearInterval(tick);cancelAnimationFrame(wheelRaf);clearTimeout(wheelHoldTimer);clearTimeout(wheelFlyTimer);clearTimeout(cardRevealTimer);cardRevealed=0;rolling=false;revealing=false;pendingWinner=null;wheelPhase='';releaseLock();stopAudio();render();if(message)notify(message); }
  function playTone(freq, duration, delay = 0, type = 'sine', gain = .12) {
    if (!sound || pptControlled) return;
    try {
      audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
      if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
      const osc = audioContext.createOscillator(), amp = audioContext.createGain(), time = audioContext.currentTime + delay;
      osc.type = type; osc.frequency.setValueAtTime(freq, time);
      amp.gain.setValueAtTime(0, time); amp.gain.linearRampToValueAtTime(volume * gain, time + .008);
      amp.gain.exponentialRampToValueAtTime(.0001, time + duration);
      osc.connect(amp); amp.connect(audioContext.destination); osc.start(time); osc.stop(time + duration + .02);
    } catch (_) {}
  }
  function revealSound() { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => playTone(f, .65, i * .12, 'triangle', .4)); }
  function clearConfetti() {
    clearTimeout(confettiTimer);
    $('confetti').replaceChildren();
  }
  function fireConfetti() {
    clearConfetti();
    const { duration, density, coverage } = state.confetti;
    if (!duration || !density || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const count = Math.max(1, Math.round(65 * density / 100));
    const scale = duration / 4500;
    const coverageScale = coverage / 100;
    const layer = $('confetti');
    layer.style.inset = (100 - coverage) / 2 + '%';
    const colors = ['#e7bc75', '#fff0c0', '#d76c4d'];
    const pieces = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const piece = document.createElement('i');
      const band = i % 3;
      const column = Math.floor(i / 3);
      const columns = Math.ceil((count - band) / 3);
      const left = (column + Math.random()) / columns * 100;
      const top = (band + Math.random()) * 28 - 8;
      const drift = (left - 50) * .15 + (Math.random() - .5) * 12;
      piece.style.left = left + '%';
      piece.style.top = top + '%';
      piece.style.background = colors[(column + band) % colors.length];
      piece.style.setProperty('--confetti-drift', drift * coverageScale + 'vw');
      piece.style.setProperty('--confetti-fall', (108 - top) * coverageScale + 'vh');
      piece.style.animationDelay = Math.random() * 800 * scale + 'ms';
      piece.style.animationDuration = (2200 + Math.random() * 1200) * scale + 'ms';
      pieces.append(piece);
    }
    layer.append(pieces);
    confettiTimer = setTimeout(clearConfetti, duration);
  }
  function startRoll() {
    if (!state.roster.length) { openManager('people'); return; }
    if (busy() || C.progress(state,selected).complete || storageProblem) return;
    if (!window.crypto?.getRandomValues) { notify('当前浏览器不支持安全随机抽取，请使用新版 Edge 或 Chrome。'); return; }
    const pool = C.eligible(state), round = currentRound();
    if (pool.length < C.progress(state,selected).remaining) { notify('剩余未中奖人数不足。'); return; }
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw || C.validate(JSON.parse(raw)).revision !== state.revision) { notify('活动数据发生变化，请刷新后再操作。'); return; }
    } catch (_) { notify('无法读取本机存档，请先恢复备份。'); return; }
    if (!acquireLock()) return;
    clearConfetti();
    cardRevealed = 0;
    wheelPool=pool;latestWheelWinner='';rolling = true; startedAt = performance.now(); render();
    if(round.mode==='wheel')spinWheel();
    else if (state.timing.cardStyle === 'roll') {
      makeCards(pool.slice(0,round.count),'rolling');
      const cards=$('stage').querySelectorAll('.person-card');let frame=0;
      const animate=()=>{
        const used = new Set(currentRecord()?.winners.slice(0, cardRevealed).map(person => person.id));
        for (let i = cardRevealed; i < cards.length; i++) {
          let person;
          do { person = pool[Math.floor(Math.random() * pool.length)]; } while (used.has(person.id));
          used.add(person.id);
          DisplayLayout.update(cards[i], displayPerson(person), state.display);
        }
        if (rolling && frame++ % 3 === 0 && !music) playTone(200+(frame%4)*50,.045,0,'triangle',.18);
      };
      animate();tick=setInterval(animate,95);
    }
    else {
      prepareCardDeck(round.count,true);
      let frame = 0;
      tick=setInterval(()=>{if(!music)playTone(200+(frame++%4)*50,.045,0,'triangle',.18);},260);
    }
    if (!pptControlled && music && sound) { music.volume = volume; music.play().catch(() => notify('音乐未能播放，可在设置中重新选择音频。')); }
    else playTone(392, .2, 0, 'triangle', .25);
  }
  function stopRoll() {
    if (!rolling || performance.now() - startedAt < 550) return;
    const wheel = currentRound().mode === 'wheel';
    const rollingCards = !wheel && state.timing.cardStyle === 'roll';
    const interval = rollingCards ? state.timing.cardRollStopInterval : state.timing.cardInterval;
    if (!rollingCards || interval === 0) clearInterval(tick);
    stopAudio();
    try {
      const lock = JSON.parse(localStorage.getItem(LOCK) || 'null');
      if (!lock || lock.owner !== owner || lock.expires <= Date.now()) throw new Error('本轮操作锁已失效，未生成开奖结果，请重新开始。');
      const result = C.draw(state, selected, window.crypto), next = clone(state);
      const existing=next.records.findIndex(r=>r.roundId===selected);
      if(existing<0)next.records.push(result);else next.records[existing]=result;
      rolling = false;
      if(wheel){
        cancelAnimationFrame(wheelRaf);pendingWinner=result.winners[result.winners.length-1];revealing=true;wheelPhase='settling';
        if(commit(next)){revealWheel(pendingWinner);return;}
        revealing=false;pendingWinner=null;wheelPhase='';render();
      }else if(interval===0){
        if(commit(next)){revealSound();fireConfetti();}else render();
      }else {
        cardRevealed=0;revealing=true;
        if(commit(next)){revealCards(interval);return;}
        revealing=false;render();
      }
    } catch (e) { clearTimeout(cardRevealTimer);cardRevealed=0;rolling = false;revealing=false;pendingWinner=null;wheelPhase='';cancelAnimationFrame(wheelRaf);render();notify(e.message); }
    clearInterval(tick);
    releaseLock();
  }
  function toggleDraw() { if ($('drawButton').disabled) return; rolling ? stopRoll() : startRoll(); }
  function nextRound() {
    if ($('nextButton').disabled || busy()) return;
    const next = state.rounds.find(r => !C.progress(state,r.id).complete);
    if (next) { clearConfetti(); selected = next.id; render(); }
  }
  function openManager(tab = 'people') { if (busy()) return; renderManager(); switchTab(tab); $('manager').showModal();raiseToast(); }
  function showActivityId(visible){
    const button=$('toggleGameId');
    $('gameActivity').type=visible?'text':'password';
    button.title=visible?'隐藏活动 ID':'显示活动 ID';
    button.setAttribute('aria-label',button.title);
    button.setAttribute('aria-pressed',String(visible));
  }
  $('toggleGameId').onclick=()=>showActivityId($('gameActivity').type==='password');
  function switchTab(tab) {
    showActivityId(false);
    document.querySelectorAll('[data-tab]').forEach(b => { b.classList.toggle('active', b.dataset.tab === tab); b.setAttribute('aria-selected', b.dataset.tab === tab ? 'true' : 'false'); });
    document.querySelectorAll('[data-panel]').forEach(p => p.hidden = p.dataset.panel !== tab);
    if(tab==='display')displayEditor.open();
    if (tab === 'shortcuts') {
      if (!shortcutDraft) shortcutDraft = clone(state.shortcuts);
      renderShortcutEditor();
    } else if (recordingShortcut) {
      recordingShortcut = '';
      renderShortcutEditor();
    }
    if (tab === 'history' && window.__LOTTERY_DESKTOP__) window.chrome?.webview?.postMessage({ type: 'host-view-networks' });
  }
  function renderPeople() {
    const query = $('searchPeople').value.trim().toLowerCase();
    const rows = state.roster.filter(p => [p.name, p.department, p.code, p.specialSituation].join(' ').toLowerCase().includes(query));
    // Sort the filtered copy before applying the display limit. Keep empty fields last.
    if (rosterSortKey) rows.sort((a,b) => {
      const left = a[rosterSortKey] || '', right = b[rosterSortKey] || '';
      if (!left || !right) return Number(!left) - Number(!right);
      return rosterCollator.compare(left,right) * (rosterDescending ? -1 : 1);
    });
    $('exportRoster').disabled = !state.roster.length;
    $('rosterHeading').textContent = '当前名单 · ' + state.roster.length + ' 人' + (state.demo ? '（演示）' : '');
    $('peopleTable').innerHTML = peopleTable(rows.slice(0,300),true);
    if (rows.length > 300) $('peopleTable').insertAdjacentHTML('beforeend','<div class="table-empty">仅展示前300人，可通过搜索查找；全部人员均参与抽奖。</div>');
  }
  function renderManager() {
    const locked = state.records.length > 0;
    $('rosterLocked').hidden = !locked;
    ['rosterFile','demoButton','pasteInput','parsePaste','applyImport'].forEach(id => $(id).disabled = locked);
    renderPeople();
    $('awardEditor').innerHTML = state.rounds.map(awardRow).join('');
    refreshAwards();
    const history = state.records.flatMap(r => r.winners.map(p => [r.roundName,p.name,p.department,p.code,new Date(p.wonAt||r.time).toLocaleString('zh-CN')]));
    $('historyTable').innerHTML = table(['奖项','姓名','部门','工号','开奖时间'],history);
    $('exportCSV').disabled = !state.records.length;
    for(const k of brandFields) $(k+'Input').value=state.brand[k];
    $('titleInput').value = state.title; $('themeInput').value = state.theme;
    $('cardStyle').value = state.timing.cardStyle;
    $('cardRevealInterval').value=state.timing.cardInterval;
    $('cardRollStopInterval').value = state.timing.cardRollStopInterval;
    $('wheelSpotlightHold').value=state.timing.wheelHold;
    $('confettiDuration').value = state.confetti.duration;
    $('confettiDensity').value = state.confetti.density;
    $('confettiCoverage').value = state.confetti.coverage;
  }
  function syncShortcuts() {
    const config = state.shortcuts;
    const fullKeys = ['fullscreen', 'fullscreenAlt'].map(id => S.active(config, id)).filter(Boolean);
    const buttons = [
      ['drawButton', '开始或停止抽奖', [S.active(config, 'draw')]],
      ['soundButton', '播放或暂停音效', [S.active(config, 'sound')]],
      ['presentButton', '切换大屏模式', [S.active(config, 'present')]],
      ['fullscreenButton', '切换全屏', fullKeys]
    ];
    for (const [id, action, keys] of buttons) {
      const button = $(id), active = keys.filter(Boolean);
      if (active.length) {
        button.title = action + '（' + active.map(S.label).join(' / ') + '）';
        button.setAttribute('aria-keyshortcuts', active.map(S.ariaLabel).join(' '));
      } else {
        button.removeAttribute('title');
        button.removeAttribute('aria-keyshortcuts');
      }
    }
    const native = window.__LOTTERY_DESKTOP__ && window.chrome?.webview;
    const json = JSON.stringify(fullKeys);
    if (native && json !== lastNativeShortcuts) {
      native.postMessage({ type: 'shortcut-settings', fullscreen: fullKeys });
      lastNativeShortcuts = json;
    }
  }
  function renderShortcutEditor() {
    if (!shortcutDraft) return;
    const rows = $('shortcutRows');
    const focused = rows.contains(document.activeElement) && document.activeElement.dataset.recordShortcut;
    $('shortcutsEnabled').checked = shortcutDraft.enabled;
    rows.innerHTML = S.ids.map(id => {
      const action = S.actions[id][0], item = shortcutDraft.bindings[id], recording = recordingShortcut === id;
      return '<tr><th scope="row">' + action + '</th><td><button type="button" class="light-button shortcut-key" data-record-shortcut="' + id +
        '" aria-label="设置' + action + '：' + S.label(item.key) + '" aria-pressed="' + recording + '">' +
        (recording ? '请按新按键…' : S.label(item.key)) + '</button></td><td><label class="shortcut-switch">' +
        '<input type="checkbox" aria-label="启用' + action + '" data-enable-shortcut="' + id + '"' + (item.enabled ? ' checked' : '') +
        '> 启用</label></td></tr>';
    }).join('');
    if (focused) rows.querySelector('[data-record-shortcut="' + focused + '"]')?.focus();
  }
  function guessMapping() {
    const header = previewRows[0].map(v => String(v).trim().toLowerCase());
    const find = words => header.findIndex(v => words.includes(v));
    const realName = find(['真实姓名']);
    const name = realName >= 0 ? realName : find(['姓名','员工姓名','名字','name','员工名称']), department = find(['部门','部门名称','department','dept']), code = find(['工号','员工工号','编号','员工编号','id','code']);
    $('hasHeader').checked = name >= 0;
    const options = ['<option value="-1">不导入此列</option>'].concat(header.map((v,i) => '<option value="' + i + '">第' + (i+1) + '列 · ' + escape(v.slice(0,25) || '空') + '</option>')).join('');
    ['mapName','mapAvatar','mapDepartment','mapCode','mapSpecialSituation'].forEach(id => $(id).innerHTML = options);
    $('mapName').value = name >= 0 ? name : 0;
    $('mapDepartment').value = department;
    $('mapCode').value = code;
    $('mapSpecialSituation').value = find(['特殊情况']);
    $('mapAvatar').value = find(['头像','avatar','照片']);
  }
  function showPreview(rows) {
    if (state.records.length) { notify('已有开奖结果，名单已锁定。'); return; }
    if (!rows.length) { notify('文件里没有可读取的内容。'); return; }
    if (rows.length > 10001) { notify('名单超过10,000人，请精简后再导入。'); return; }
    const width = Math.max(...rows.slice(0,50).map(r => r.length));
    if (width > 100) { notify('列数过多，请仅保留姓名、部门和工号等必要信息。'); return; }
    const start=window.RosterImport.headerIndex(rows);
    previewRows = start>0?rows.slice(start):rows; guessMapping(); $('importPreview').hidden = false; updatePreview();
  }
  function updatePreview() {
    try {
      const mapping = { name:Number($('mapName').value),avatar:Number($('mapAvatar').value),department:Number($('mapDepartment').value),code:Number($('mapCode').value), specialSituation:Number($('mapSpecialSituation').value) };
      const chosen = Object.values(mapping).filter(i => i >= 0);
      if (mapping.name < 0) throw new Error('请选择姓名列。');
      if (new Set(chosen).size !== chosen.length) throw new Error('每个导入字段需选择不同的列。');
      previewResult = C.normalizeRows(previewRows, mapping, $('hasHeader').checked);
      const { people, duplicates, skipped } = previewResult;
      $('previewTable').innerHTML = peopleTable(people.slice(0,5));
      $('importSummary').textContent = '将导入 ' + people.length + ' 人；去除重复项 ' + duplicates + ' 条，跳过空姓名 ' + skipped + ' 条。' + (people.some(p => !p.code) ? ' 未填工号的同名同部门人员会合并，建议补齐唯一工号。' : '');
      $('applyImport').disabled = !people.length || !!state.records.length;
      $('importSummary').textContent += ' 已读取头像 '+people.filter(p=>p.avatar).length+' 人；缺部门 '+people.filter(p=>!p.department).length+' 人，缺工号 '+people.filter(p=>!p.code).length+' 人。';
    } catch (e) { previewResult = null; $('importSummary').textContent = e.message; $('applyImport').disabled = true; }
  }
  async function readRoster(file) {
    if (!file || readingRoster) return;
    readingRoster=true; previewResult=null; $('importPreview').hidden=true; $('applyImport').disabled=true;
    try {
      if (state.records.length) throw new Error('已有开奖结果，名单已锁定。');
      if (file.size > 12 * 1024 * 1024) throw new Error('名单文件不能超过12MB。');
      const bytes = await file.arrayBuffer();
      if (/\.xlsx?$/i.test(file.name)) {
        if (!window.XLSX) throw new Error('Excel组件缺失，请保留整个程序文件夹，或使用CSV导入。');
        const book = XLSX.read(bytes, { type:'array', cellDates:false, sheetRows:10032, bookFiles:true });
        const imported=await window.RosterImport.read(book,XLSX);
        showPreview(imported.rows);
        notify('已读取“'+imported.sheetName+'”，含 '+imported.avatarCount+' 张内嵌头像。请核对姓名、头像、部门、工号和特殊情况。');
      } else {
        let content;
        try { content = new TextDecoder('utf-8', { fatal:true }).decode(bytes); }
        catch (_) { content = new TextDecoder('gb18030').decode(bytes); }
        showPreview(C.parseDelimited(content));
      }
    } catch (e) { notify(e.message || '文件读取失败，请检查文件格式。'); }
    $('rosterFile').value = '';
    readingRoster=false;
  }
  function download(content, filename, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
  const timestamp = () => new Date().toISOString().replace(/[:.]/g,'-').slice(0,19);
  function activityBackupFilename(ts = timestamp()) { return '年会抽奖_活动数据备份_' + ts + '.json'; }
  function siteBackupFilename(ts = timestamp()) { return '年会抽奖_本机站点与游戏配置_' + ts + '.json'; }
  function exportBackup(ts = timestamp()) { download(JSON.stringify(state,null,2), activityBackupFilename(ts), 'application/json;charset=utf-8'); }
  async function importBackup(file) {
    if (!file) return;
    try {
      if (busy()) throw new Error('正在抽奖或揭晓结果，请稍后再恢复备份。');
      if (file.size > 15 * 1024 * 1024) throw new Error('备份文件过大。');
      const parsed = JSON.parse(await file.text());
      if (C.looksLikeSiteConfig(parsed)) throw new Error('这不是活动数据备份文件（检测到本机站点与游戏配置），请改用“恢复站点与游戏配置”。');
      const next = C.validate(parsed);
      if (!await ask({title:'恢复活动数据备份？',message:'将替换本机当前的活动信息、参与名单、奖项、展示与快捷键设置和中奖记录（不影响本机站点与游戏配置）。建议先导出当前备份，再继续恢复。',confirmText:'确认恢复'})) return;
      if (commit(next,true)) { selected = state.rounds.find(r => !C.progress(state,r.id).complete)?.id || state.rounds[0].id; shortcutDraft = null; previewRows = []; $('importPreview').hidden = true; render(); notify('活动数据备份已恢复。'); }
    } catch (e) { notify(e.message || '备份读取失败，当前数据未改变。'); }
    $('backupFile').value = '';
  }
  async function loadDemo() {
    if (state.records.length) { notify('请先清空本场中奖记录。'); return; }
    if (state.roster.length && !await ask({title:'切换到演示名单？',message:'将用200人的虚拟名单替换当前参与名单，用于彩排操作。正式活动前，请重新导入员工名单。',confirmText:'载入演示名单'})) return;
    const next = clone(state);
    const surnames = ['陈','李','张','王','刘','林','黄','杨','周','吴','赵','徐','孙','马','朱','胡','郭','何','高','罗'];
    const names = ['明远','嘉宁','子涵','思齐','宇轩','晓岚','景行','雨桐','文博','思源'];
    next.roster = Array.from({length:200},(_,i) => ({ id:'demo:' + i,name:surnames[i%surnames.length]+names[Math.floor(i/surnames.length)],department:['技术部','销售部','项目部','制造部','职能部门'][i%5],code:'DEMO' + String(i+1).padStart(3,'0') }));
    next.demo = true;
    if (commit(next)) { $('importPreview').hidden = true; notify('已载入200人演示名单，正式活动前请替换。'); }
  }
  async function fullscreen() {
    if(window.__LOTTERY_DESKTOP__ && window.chrome?.webview){window.chrome.webview.postMessage({type:'toggle-fullscreen'});return;}
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
    catch (_) { notify('可直接按浏览器 F11 进入全屏。'); }
  }
  function presentation() { document.body.classList.toggle('presentation'); render(); }
  $('drawButton').addEventListener('click',toggleDraw);
  $('nextButton').addEventListener('click',nextRound);
  $('roundList').addEventListener('click',e => { const button = e.target.closest('[data-round]'); if (button && !busy()) { clearConfetti(); selected=button.dataset.round; render(); } });
  $('manageButton').addEventListener('click',() => openManager());
  $('closeManager').addEventListener('click',() => $('manager').close());
  $('manager').addEventListener('close', () => {
    showActivityId(false);
    shortcutDraft = null; recordingShortcut = ''; $('shortcutFeedback').textContent = '';
  });
  ['manager','confirmDialog'].forEach(id=>$(id).addEventListener('close',raiseToast));
  document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click',() => switchTab(button.dataset.tab)));
  $('parsePaste').addEventListener('click',() => { try { showPreview(C.parseDelimited($('pasteInput').value)); } catch(e) { notify(e.message); } });
  ['mapName','mapAvatar','mapDepartment','mapCode','mapSpecialSituation','hasHeader'].forEach(id => $(id).addEventListener('change',updatePreview));
  $('rosterFile').addEventListener('change',e => readRoster(e.target.files[0]));
  $('applyImport').addEventListener('click',async () => {
    if (!previewResult?.people.length || state.records.length) return;
    if (state.roster.length && !await ask({title:'替换参与名单？',message:'将用预览中的 ' + previewResult.people.length + ' 人替换当前名单。请确认导入预览中的各列正确。',confirmText:'确认替换'})) return;
    const next = clone(state); next.roster = previewResult.people; next.demo = false;
    if (commit(next)) { $('importPreview').hidden = true; $('pasteInput').value = ''; previewRows = []; notify('名单导入成功，共 ' + state.roster.length + ' 人。'); }
  });
  $('demoButton').addEventListener('click',loadDemo);
  $('searchPeople').addEventListener('input',renderPeople);
  $('peopleTable').addEventListener('change', e => {
    const input = e.target.closest('[data-special-situation]');
    if (!input || busy()) return;
    try {
      const next = C.setSpecialSituation(state, input.dataset.specialSituation, input.value);
      if (next === state) input.value = input.value.trim();
      else if (commit(next)) notify('特殊情况已保存。');
      else renderPeople();
    } catch (error) {
      notify(error.message);
      renderPeople();
    }
  });
  $('peopleTable').addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing || !e.target.matches('[data-special-situation]')) return;
    e.preventDefault();
    e.target.blur();
  });
  $('peopleTable').addEventListener('click',async e => {
    const sort = e.target.closest('[data-roster-sort]');
    if (sort) {
      const key = sort.dataset.rosterSort;
      const same = key === rosterSortKey;
      rosterSortKey = same && rosterDescending ? '' : key;
      rosterDescending = same && !rosterDescending;
      renderPeople();
      $('peopleTable').scrollTop = 0;
      $('peopleTable').querySelector(`[data-roster-sort="${key}"]`).focus({preventScroll:true});
      return;
    }
    const button=e.target.closest('[data-remove-person]');
    if (!button || button.disabled) return;
    if (busy() || state.records.length) { notify('抽奖已开始，名单已锁定，不能删除成员。'); return; }
    const id=button.dataset.removePerson, person=state.roster.find(p=>p.id===id);
    if (!person) { renderPeople(); return; }
    const description=[person.name,person.department,person.code].filter(Boolean).join(' · ');
    if (!await ask({title:'删除参与成员？',message:'确认从本场名单中删除“'+description+'”？该成员将不再参与抽奖，原 Excel 文件不会改变。',confirmText:'确认删除',danger:true})) return;
    try {
      // Recheck after the asynchronous confirmation; a different window may have started a draw.
      if (busy()) throw new Error('正在抽奖，不能删除成员。');
      const next=C.removePerson(clone(state),id);
      if (commit(next)) notify('已删除“'+person.name+'”，当前名单共 '+state.roster.length+' 人。');
    } catch(error) { notify(error.message); }
  });
  $('exportRoster').addEventListener('click', async () => {
    const button = $('exportRoster');
    button.disabled = true;
    const filename = (state.demo ? '演示_' : '') + '年会参与名单_' + timestamp() + '.xlsx';
    try {
      const data = await window.RosterExport.workbook(state.roster, window.XLSX);
      download(data, filename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    } catch (error) {
      notify('导出参与名单失败：' + error.message);
    } finally {
      button.disabled = !state.roster.length;
    }
  });
  $('templateButton').addEventListener('click',() => download('\uFEFF姓名,头像,部门,工号,特殊情况\r\n张三,,技术部,HJ001,出差\r\n李四,,销售部,HJ002,\r\n','名单模板_请替换示例人员.csv','text/csv;charset=utf-8'));
  function awardRow(r) {
      const roundLocked=state.records.some(rec=>rec.roundId===r.id);
      return '<div class="award-row" data-award="' + escape(r.id) + '">' +
        '<div class="award-tools"><span class="award-handle" draggable="true" title="拖动排序">⠿ <b></b></span>'+
        '<button data-move="-1" aria-label="上移">↑</button><button data-move="1" aria-label="下移">↓</button>'+
        (window.__LOTTERY_DESKTOP__?'<button data-copy-round>复制 PPT 参数</button>':'')+
        (roundLocked?'<span>已开始 · 已锁定</span>':'<button data-remove>删除</button>')+'</div>'+
        [['name','奖项名称','text',r.name],['count','人数','number',r.count],['guest','抽奖嘉宾','text',r.guest],['prize','奖品（待定可空）','text',r.prize]].map(([key,label,type,value]) =>
          '<label>' + label + '<input data-key="' + key + '" type="' + type + '" value="' + escape(value) + '"' + (key === 'count' ? ' min="1" max="30" step="1"' : ' maxlength="80"') + (roundLocked ? ' disabled' : '') + '></label>').join('') +
        '<label>抽奖模式<select data-key="mode"'+(roundLocked?' disabled':'')+'><option value="card"'+(r.mode!=='wheel'?' selected':'')+'>卡片模式</option><option value="wheel"'+(r.mode==='wheel'?' selected':'')+'>转盘模式</option></select></label>' +
        '<p class="award-mode-note">'+(roundLocked?'已开始 · 设置已锁定':'卡片：一次抽满本轮；转盘：每次抽取一人。')+'</p></div>';
  }
  const editor=$('awardEditor');
  function refreshAwards(){
    const rows=Array.from(editor.children);
    $('awardCount').textContent='共 '+rows.length+' / 20 轮';
    $('addAward').disabled=rows.length>=20;
    rows.forEach((row,i)=>{
      row.querySelector('b').textContent='第 '+(i+1)+' 轮';
      row.querySelector('[data-move="-1"]').disabled=i===0;
      row.querySelector('[data-move="1"]').disabled=i===rows.length-1;
      const remove=row.querySelector('[data-remove]');
      if(remove)remove.disabled=rows.length===1;
    });
  }
  $('addAward').onclick=()=>{
    if(editor.children.length>=20)return;
    const id='award-'+crypto.randomUUID();
    editor.insertAdjacentHTML('beforeend',awardRow({id,name:'新增奖项',count:1,guest:'',prize:'',mode:'card'}));
    refreshAwards();
    const input=editor.lastElementChild.querySelector('input');
    input.focus();input.select();
  };
  function moveAward(row,target){
    if(!target||row===target)return;
    const after=row.compareDocumentPosition(target)&Node.DOCUMENT_POSITION_FOLLOWING;
    editor.insertBefore(row,after?target.nextElementSibling:target);
    refreshAwards();
    row.scrollIntoView({block:'nearest'});
  }
  editor.onclick=async e=>{
    const row=e.target.closest('[data-award]');
    if(!row)return;
    if(e.target.hasAttribute('data-copy-round')){
      const rows=Array.from(editor.children);
      if(rows.length!==state.rounds.length||rows.some((item,i)=>item.dataset.award!==state.rounds[i].id)){
        notify('轮次有变动，请先保存奖项设置，再复制 PPT 参数。');return;
      }
      window.chrome.webview.postMessage({type:'copy-ppt',option:'--round',value:'round-'+(rows.indexOf(row)+1)});
      return;
    }
    if(e.target.dataset.move)moveAward(row,e.target.dataset.move==='1'?row.nextElementSibling:row.previousElementSibling);
    if(e.target.hasAttribute('data-remove')&&editor.children.length>1&&await ask({
      title:'删除这轮奖项？',message:'将移除“'+row.querySelector('input').value+'”，保存奖项设置后生效。',confirmText:'删除',danger:true
    })){row.remove();refreshAwards();}
  };
  let dragged=null;
  editor.ondragstart=e=>{
    if(!e.target.closest('.award-handle'))return;
    dragged=e.target.closest('[data-award]');
    e.dataTransfer.setData('text/plain',dragged.dataset.award);
    e.dataTransfer.effectAllowed='move';
    dragged.classList.add('moving');
  };
  editor.ondragover=e=>{if(dragged)e.preventDefault();};
  editor.ondrop=e=>{
    if(!dragged)return;
    e.preventDefault();
    moveAward(dragged,e.target.closest('[data-award]'));
  };
  editor.ondragend=()=>{dragged?.classList.remove('moving');dragged=null;};
  $('saveAwards').addEventListener('click',() => {
    try {
      const next=clone(state);
      next.rounds=Array.from(editor.children,row=>{
        const id=row.dataset.award;
        if(state.records.some(rec=>rec.roundId===id))return state.rounds.find(r=>r.id===id);
        const round={id};
        row.querySelectorAll('[data-key]').forEach(input=>round[input.dataset.key]=input.dataset.key==='count'?Number(input.value):input.value.trim());
        if(!round.name||!Number.isInteger(round.count)||round.count<1||round.count>30)
          throw new Error('请填写奖项名称，并将每轮人数设为1–30之间的整数。');
        return round;
      });
      if(commit(next))notify('奖项设置已保存。');
    }catch(e){notify(e.message);}
  });
  $('saveSettings').addEventListener('click',() => {
    const next = clone(state); next.title=$('titleInput').value.trim(); next.theme=$('themeInput').value.trim();
    for(const k of brandFields) next.brand[k]=$(k+'Input').value.trim();
    if(brandFields.some(k=>!next.brand[k])) {notify('请填全公司和窗口展示信息。');return;}
    if (!next.title || !next.theme) { notify('请填写活动名称和主题。'); return; }
    if (commit(next)) notify('活动信息已保存。');
  });
  $('shortcutsEnabled').addEventListener('change', e => { shortcutDraft.enabled = e.target.checked; });
  $('shortcutRows').addEventListener('change', e => {
    const id = e.target.dataset.enableShortcut;
    if (id) shortcutDraft.bindings[id].enabled = e.target.checked;
  });
  $('shortcutRows').addEventListener('click', e => {
    const id = e.target.closest('[data-record-shortcut]')?.dataset.recordShortcut;
    if (!id) return;
    recordingShortcut = recordingShortcut === id ? '' : id;
    $('shortcutFeedback').textContent = recordingShortcut ? '正在设置：' + S.actions[id][0] : '已取消录入。';
    renderShortcutEditor();
  });
  $('resetShortcuts').addEventListener('click', () => {
    recordingShortcut = '';
    shortcutDraft = S.defaults();
    renderShortcutEditor();
    $('shortcutFeedback').textContent = '已填入默认设置，点击「保存快捷键」后生效。';
  });
  $('saveShortcuts').addEventListener('click', () => {
    if (recordingShortcut) { $('shortcutFeedback').textContent = '请先按下新按键，或按 Esc 取消录入。'; return; }
    try {
      const next = clone(state);
      next.shortcuts = S.validate(shortcutDraft);
      if (commit(next)) {
        shortcutDraft = clone(state.shortcuts);
        renderShortcutEditor();
        $('shortcutFeedback').textContent = '快捷键已保存。';
        notify('快捷键已保存。');
      }
    } catch (error) { $('shortcutFeedback').textContent = error.message; }
  });
  $('exportCSV').addEventListener('click',() => download(C.resultsCSV(state), (state.demo?'演示_':'') + '年会中奖名单_' + timestamp() + '.csv','text/csv;charset=utf-8'));
  $('saveTiming').addEventListener('click',()=>{
    const deal = $('cardRevealInterval'), roll = $('cardRollStopInterval'), wheel = $('wheelSpotlightHold');
    if (!deal.validity.valid || !roll.validity.valid || !wheel.validity.valid) {
      notify('发牌间隔为 1–10000 毫秒，滚动停牌间隔和转盘停留时间为 0–10000 毫秒，均填写整数。');
      return;
    }
    const next = clone(state);
    next.timing = { cardStyle: $('cardStyle').value, cardInterval: deal.valueAsNumber,
      cardRollStopInterval: roll.valueAsNumber, wheelHold: wheel.valueAsNumber };
    if(commit(next))notify('开奖节奏已保存。');
  });
  $('saveConfetti').addEventListener('click', () => {
    const duration = $('confettiDuration'), density = $('confettiDensity'), coverage = $('confettiCoverage');
    if (!duration.validity.valid || !density.validity.valid || !coverage.validity.valid) {
      notify('礼花时长为 0–10000 毫秒，密度为 0–600%，覆盖范围为 20–100%，均填写整数。');
      return;
    }
    const next = clone(state);
    next.confetti = { duration: duration.valueAsNumber, density: density.valueAsNumber, coverage: coverage.valueAsNumber };
    if (commit(next)) {
      clearConfetti();
      notify('礼花设置已保存。');
    }
  });
  $('exportNonWinners').addEventListener('click',() => {
    if (!state.roster.length) { notify('尚未导入参与名单。'); return; }
    if (!C.eligible(state).length) { notify('所有参与人员均已中奖，暂无未中奖名单。'); return; }
    download(C.nonWinnersCSV(state), (state.demo?'演示_':'') + '年会未中奖名单_' + timestamp() + '.csv','text/csv;charset=utf-8');
  });
  ['historyBackup','exportBackup'].forEach(id => $(id).addEventListener('click',() => exportBackup()));
  $('backupFile').addEventListener('change',e => importBackup(e.target.files[0]));
  $('resetResults').addEventListener('click',async () => {
    if (!await ask({title:'清空本场中奖记录？',message:'所有轮次的中奖记录将被清空，全员重新具备抽奖资格。参与名单和奖项会保留。请先下载完整备份。',phrase:'清空',confirmText:'确认清空',danger:true})) return;
    const next = clone(state); next.records = [];
    if (commit(next,corrupted)) { selected=state.rounds[0].id; render(); notify('中奖记录已清空；名单和奖项保留。'); }
  });
  $('soundButton').addEventListener('click',() => setSound(!sound));
  $('volume').addEventListener('input',e => {
    volume=Number(e.target.value)/100;
    if(music) music.volume=volume;
    if(pptControlled) window.chrome?.webview?.postMessage({type:'ppt-music-volume',volume});
  });
  $('musicFile').addEventListener('change',e => {
    const file=e.target.files[0]; if(!file)return;
    stopAudio(); if(musicURL) URL.revokeObjectURL(musicURL);
    musicURL=URL.createObjectURL(file); music=new Audio(musicURL); music.loop=true; music.volume=volume;
    $('musicName').textContent=file.name;
    music.addEventListener('error',()=>notify('此音频格式无法播放，请换用 MP3 或 WAV。'));
  });
  $('clearMusic').addEventListener('click',() => { stopAudio(); if(musicURL) URL.revokeObjectURL(musicURL); music=null; musicURL=null; $('musicFile').value=''; $('musicName').textContent='未选择 · 使用内置音效'; });
  $('presentButton').addEventListener('click',presentation); $('fullscreenButton').addEventListener('click',fullscreen);
  $('startupFullscreenButton').addEventListener('click',fullscreen);
  $('dismissStartup').addEventListener('click',()=>$('startupBar').hidden=true);
  document.addEventListener('fullscreenchange',() => {
    $('fullscreenButton').textContent=document.fullscreenElement?'退出全屏 ↙':'全屏 ↗';
    if(document.fullscreenElement)$('startupBar').hidden=true;
  });
  document.addEventListener('keydown',e => {
    if (e.defaultPrevented || e.isComposing || $('confirmDialog').open) return;
    if ($('manager').open) {
      if (!recordingShortcut) return;
      if (['Shift','Control','Alt','Meta'].includes(e.key)) return;
      e.preventDefault();
      if (e.repeat) return;
      const id = recordingShortcut, key = S.fromEvent(e);
      if (e.key === 'Escape') {
        $('shortcutFeedback').textContent = '已取消录入。';
      } else if (key) {
        shortcutDraft.bindings[id].key = key;
        $('shortcutFeedback').textContent = '已录入 ' + S.label(key) + '，保存后生效。';
      } else {
        $('shortcutFeedback').textContent = '这个按键不支持，请换一个按键，或按 Esc 取消录入。';
        return;
      }
      recordingShortcut = '';
      renderShortcutEditor();
      return;
    }
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
    const action = S.match(state.shortcuts, e);
    if (!action) return;
    e.preventDefault();
    if (e.repeat) return;
    if (action === 'draw') toggleDraw();
    if (action === 'sound') setSound(!sound);
    if (action === 'fullscreen' || action === 'fullscreenAlt') fullscreen();
    if (action === 'present') presentation();
  });
  window.addEventListener('storage',e => {
    if(e.key!==KEY || !e.newValue)return;
    try { const next=C.validate(JSON.parse(e.newValue)); if(next.revision!==state.revision){ if(busy())abortRoll(); state=next; if(!state.rounds.some(r=>r.id===selected))selected=state.rounds[0].id; render(); notify('活动已在另一窗口更新。请仅保留一个抽奖窗口。'); } } catch(_){notify('另一窗口的存档异常，请先备份。');}
  });
  $('confirmCancel').addEventListener('click',()=>resolveConfirm(false));
  $('confirmAccept').addEventListener('click',()=>resolveConfirm(true));
  $('confirmDialog').addEventListener('cancel',e=>{e.preventDefault();resolveConfirm(false);});
  $('confirmPhraseInput').addEventListener('input',()=>$('confirmAccept').disabled=$('confirmPhraseInput').value.trim()!==requiredPhrase);
  $('confirmPhraseInput').addEventListener('keydown',e=>{if(e.key==='Enter'&&!$('confirmAccept').disabled){e.preventDefault();resolveConfirm(true);}});
  window.addEventListener('pagehide',()=>{clearInterval(tick);clearTimeout(cardRevealTimer);clearConfetti();releaseLock();});
  setInterval(() => $('clock').textContent=new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit'}),1000);
  render();

  if(window.__LOTTERY_DESKTOP__ && window.chrome?.webview){
    const host=window.chrome.webview;
    const gameRows=$('gameRows');
    function addGame({name='',id=''}={}){
      if(gameRows.children.length>=60){notify('最多添加 60 款游戏。');return;}
      const row=document.createElement('div');
      row.className='game-row';
      row.innerHTML='<label>游戏名称<input maxlength="40" placeholder="游戏名称"></label>'+
        '<label>入口 ID<input maxlength="64" placeholder="例如 mls" spellcheck="false"></label>'+
        '<button class="light-button" data-test>测试连接</button><button class="light-button" data-copy>复制 PPT 参数</button>'+
        '<button class="danger-button" data-delete>删除</button>';
      const [title,key]=row.querySelectorAll('input');
      title.value=name;key.value=id;
      row.querySelector('[data-test]').onclick=()=>gameAction('game-test',key.value.trim());
      row.querySelector('[data-copy]').onclick=()=>{
        const id=key.value.trim();
        if(!/^[a-zA-Z0-9_-]{1,64}$/.test(id)){notify('请先填写有效的入口 ID。');return;}
        host.postMessage({type:'copy-ppt',option:'--game',value:id});
      };
      row.querySelector('[data-delete]').onclick=()=>{
        if(gameRows.children.length===1){notify('请至少保留一款游戏。');return;}
        row.remove();notify('已移除，保存游戏配置后生效。');
      };
      gameRows.appendChild(row);
      return title;
    }
    function gameAction(type,id){
      showActivityId(false);
      const gameHost=$('gameHost').value.trim(), activityId=$('gameActivity').value.trim();
      const gameTemplate=$('gameTemplate').value.trim();
      const games=Array.from(gameRows.children,row=>{
        const [name,key]=row.querySelectorAll('input');
        return {name:name.value.trim(),id:key.value.trim()};
      });
      if(games.some(g=>!g.name||!/^[a-zA-Z0-9_-]{1,64}$/.test(g.id)))return notify('请填写游戏名称和有效的入口 ID。');
      if(new Set(games.map(g=>g.id.toLowerCase())).size!==games.length)return notify('游戏入口 ID 不能重复。');
      host.postMessage({type,gameId:id??games[0].id,config:{gameHost,activityId,gameTemplate,games}});
    }
    $('saveGame').onclick=()=>gameAction('game-save');
    $('addGame').onclick=()=>addGame()?.focus();
    $('resetGameUrl').onclick=()=>{
      $('gameHost').value='hd.36683.com';
      $('gameTemplate').value='https://{host}/screen/{gameId}/index?hdid={activityId}';
    };
    $('startupBar').hidden=true;
    $('dualBackupCard').hidden=false;
    $('siteBackupSection').hidden=false;
    $('exportSiteBackup').onclick=()=>host.postMessage({type:'site-config-export',timestamp:timestamp(),dual:false});
    $('exportBothBackups').onclick=()=>{
      const ts=timestamp();
      exportBackup(ts);
      host.postMessage({type:'site-config-export',timestamp:ts,dual:true});
    };
    $('siteBackupFile').addEventListener('change',async e=>{
      const file=e.target.files[0];
      if(!file)return;
      try {
        if(busy())throw new Error('正在抽奖或揭晓结果，请稍后再恢复配置。');
        if(file.size>1024*1024)throw new Error('本机站点与游戏配置文件超过 1 MB 限制，未恢复。');
        const raw=await file.text();
        let parsed;
        try { parsed=JSON.parse(raw); }
        catch(_) { throw new Error('配置文件不是有效的 JSON 格式，未恢复。'); }
        if(parsed && typeof parsed==='object' && !Array.isArray(parsed) && Array.isArray(parsed.roster) && Array.isArray(parsed.records) &&
          !['host','web','gameHost','activityId','gameTemplate','games'].some(k => Object.hasOwn(parsed, k)))
          throw new Error('这不是本机站点与游戏配置文件（检测到活动数据备份），请改用“恢复活动数据备份”。');
        if(!await ask({
          title:'恢复本机站点与游戏配置？',
          message:'将用此文件替换本机 Data/site.json（包含本地域名、存档键、部门标识及游戏配置），不会改动当前活动名单和中奖记录。\n\n恢复后游戏配置立即生效；如果本地域名、存档键或站点默认配置有变更，请重启程序使其完全生效。',
          confirmText:'确认恢复'
        }))return;
        host.postMessage({type:'site-config-restore',raw});
      } catch(err) {
        notify(err.message || '配置读取失败，当前配置未改变。');
      } finally {
        $('siteBackupFile').value='';
      }
    });
    const hostViewNetwork = $('hostViewNetwork'), hostViewToggle = $('hostViewToggle');
    $('hostViewPanel').hidden = false;
    hostViewToggle.addEventListener('click', () => {
      hostViewToggle.disabled = true;
      $('hostViewStatus').textContent = hostViewActive ? '正在关闭…' : '正在开启…';
      host.postMessage(hostViewActive ? { type: 'host-view-toggle', enabled: false }
        : { type: 'host-view-toggle', enabled: true, ip: hostViewNetwork.value, results: hostResults() });
    });
    $('hostViewCopy').addEventListener('click', () => {
      const address = $('hostViewAddress');
      address.focus(); address.select();
      if (document.execCommand('copy')) notify('手机查阅链接已复制。');
      else notify('链接已选中，请按 Ctrl+C 复制。');
    });
    $('hostViewRotate').addEventListener('click', async () => {
      if (!await ask({ title: '更换手机查阅链接？', message: '更换后，旧链接和二维码会立即失效。', confirmText: '更换链接' })) return;
      $('hostViewRotate').disabled = true;
      hostViewToggle.disabled = true;
      host.postMessage({ type: 'host-view-rotate' });
    });
    function renderHostView(message) {
      const previous = hostViewNetwork.value;
      hostViewActive = Boolean(message.address);
      hostViewNetwork.replaceChildren(...message.networks.map(network => new Option(`${network.name} · ${network.ip}`, network.ip)));
      const selectedNetwork = hostViewActive ? new URL(message.address).hostname : previous;
      if (message.networks.some(network => network.ip === selectedNetwork)) hostViewNetwork.value = selectedNetwork;
      hostViewNetwork.disabled = hostViewActive || !message.networks.length;
      hostViewToggle.textContent = hostViewActive ? '关闭手机查阅' : '开启手机查阅';
      hostViewToggle.disabled = !hostViewActive && !message.networks.length;
      $('hostViewStatus').textContent = message.error || (hostViewActive ? '手机查阅已开启' : message.networks.length ? '手机查阅已关闭' : '暂未找到局域网地址，请连接会场网络后重新打开此页。');
      $('hostViewLink').hidden = !hostViewActive;
      $('hostViewAddress').value = message.address || '';
      if (message.qr) $('hostViewQr').src = message.qr;
      else $('hostViewQr').removeAttribute('src');
      $('hostViewRotate').disabled = !hostViewActive;
      if (message.notice) notify(message.notice);
      lastHostResults = '';
      syncHostResults();
    }
    const back=document.createElement('button');back.className='quiet';back.textContent='返回 PPT';
    const nextSlide = document.createElement('button');
    nextSlide.className = 'quiet';
    nextSlide.textContent = '下一页 PPT';
    document.querySelector('.top-actions').append(back, nextSlide);
    const report=()=>host.postMessage({type:'status',roundId:selected,roundName:currentRound().name,mode:currentRound().mode,busy:busy(),sound,rosterCount:state.roster.length,wonCount:state.roster.length-C.eligible(state).length,pptControlled,presentation:document.body.classList.contains('presentation')});
    back.onclick=()=>{
      if(busy()){notify('请先停止抽奖并等待揭晓，再返回 PPT。');return;}
      clearConfetti();
      setSound(false,{reset:true});
      report();
      host.postMessage({type:'return-ppt'});
    };
    nextSlide.onclick = () => {
      if (busy()) { notify('请先停止抽奖并等待揭晓，再切换 PPT。'); return; }
      nextSlide.disabled = true;
      back.disabled = true;
      host.postMessage({type:'next-ppt-slide'});
    };
    host.addEventListener('message',e=>{
      const m=e.data;
      if(m.type==='game-config'){
        $('gameTab').hidden=false;
        gameRows.replaceChildren();
        m.config.games.forEach(addGame);
        $('gameHost').value=m.config.gameHost;
        $('gameActivity').value=m.config.activityId;
        $('gameTemplate').value=m.config.gameTemplate;
      }
      if(m.type==='game-result'||m.type==='ppt-copy-result'||m.type==='site-config-restore-result')notify(m.message);
      if(m.type==='site-config-export-result'){
        if(!m.ok){notify(m.message || '导出本机站点与游戏配置失败。');return;}
        const ts=m.timestamp || timestamp();
        const trigger=()=>{
          download(m.json, siteBackupFilename(ts), 'application/json;charset=utf-8');
          notify(m.dual ? '已导出两份备份：活动数据备份、本机站点与游戏配置（请妥善保管私有配置）。' : '已导出本机站点与游戏配置（含私有信息请勿外传）。');
        };
        if(m.dual)setTimeout(trigger, 180);
        else trigger();
      }
      if (m.type === 'next-ppt-slide-result') {
        nextSlide.disabled = false;
        back.disabled = false;
        if (m.error) notify(m.error);
        else {
          clearConfetti();
          setSound(false, {reset:true});
          report();
        }
      }
      if(m.type==='game-blocked') notify('请先停止抽奖并等待揭晓，再进入游戏。');
      if(m.type==='host-view-state') renderHostView(m);
      if(m.type==='fullscreen-state'){$('fullscreenButton').textContent=m.value?'退出全屏 ↙':'全屏 ↗';}
      if(m.type==='ppt-music-error' && pptControlled && sound){setSound(false,{reset:true});notify('抽奖音乐未能播放，请检查程序文件后再试。');report();}
      if(m.type==='launch' || m.type==='select-round'){
        let ok=false;
        if(busy())notify('当前正在抽奖，请先停止并等待揭晓，再点击 PPT 的奖项按钮。');
        else if(m.roundId==null || C.roundForRoute(state,m.roundId)){
          clearConfetti();
          if (m.roundId == null && pptControlled) setSound(false,{reset:true});
          pptControlled=m.roundId!=null;
          if(pptControlled){selected=C.roundForRoute(state,m.roundId).id;silenceWebAudio(true);setSound(true,{reset:true});}
          if(pendingConfirm)resolveConfirm(false);
          document.querySelectorAll('dialog[open]').forEach(d=>d.close());
          document.body.classList.add('presentation');render();ok=true;
        }
        else notify('PPT 指定的轮次不存在，请检查奖项设置。');
        host.postMessage({type:'route-result',requested:m.roundId,selected,ok});report();
      }
    });
    if(!state.roster.length&&!state.records.length)loadDemo();
    setInterval(report,1000);host.postMessage({type:'ready',results:hostResults()});report();
  }

  if(storageProblem) notify('本机存储不可用或存档异常。请恢复备份，或清空记录重新初始化；当前不能开奖。');
})();
