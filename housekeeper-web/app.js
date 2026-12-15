// housekeeper 網頁版介面。資料先存本機(localStorage),有 db 時同步到雲端(私人、跨裝置)。
(function () {
  const $ = id => document.getElementById(id);
  const today = () => HK.todayStr();
  const DEFAULT = () => ({ items: [], shopping: [], settings: { reminderDays: 3, reminderHour: 9 }, updatedAt: 0 });

  // ---------- 儲存 ----------
  const LS = 'housekeeper.state.v1';
  function loadLocal() { try { const s = JSON.parse(localStorage.getItem(LS)); const c = HK.cleanState(s); if (c) return c.state; } catch (e) { /* 略過 */ } return null; }
  let localOk = true; // 最近一次寫本機有沒有成功
  function saveLocal() {
    let ok = true;
    try { localStorage.setItem(LS, JSON.stringify(state)); } catch (e) { ok = false; }
    if (ok !== localOk) { localOk = ok; showSync(); if (!ok) announce($('sync').textContent); }
  }
  function showSync() {
    const t = HK.statusText(syncMsg, localOk), e = $('sync');
    e.textContent = t; e.classList.toggle('warn', t !== syncMsg);
  }
  // 一開頁就試寫一次:網站資料被封鎖時,不必等到第一次儲存才知道
  function probeLocal() {
    try { localStorage.setItem('housekeeper.probe', '1'); localStorage.removeItem('housekeeper.probe'); } catch (e) { localOk = false; }
  }

  let state = loadLocal() || DEFAULT();
  state.settings = Object.assign(DEFAULT().settings, state.settings); if (!Array.isArray(state.shopping)) state.shopping = [];
  let cloud = null, cloudDoc = null, failed = false, writing = false, dirty = false, timer = null, syncMsg = '已儲存在這個裝置';
  // 雲端同步:讀到雲端內容(ready)之前絕不寫入;base 是上次確認與雲端一致的內容,用來分辨哪一邊改過
  const LSB = 'housekeeper.base.v1';
  let ready = false, edited = false, base = null, uid = null;
  const sent = new Set(); // 本頁寫出去的版本,收到回音時不可當成別台裝置的修改

  const clone = x => JSON.parse(JSON.stringify(x));
  function setBase(doc) {
    base = clone(doc);
    try { localStorage.setItem(LSB, JSON.stringify({ uid, state: base })); } catch (e) { /* 存不下:下次開頁視為沒有同步紀錄 */ }
  }
  function loadBase() {
    try {
      const x = JSON.parse(localStorage.getItem(LSB));
      // 比本機資料還新代表本機沒存成功或被清掉,不能拿來判斷「本機刪了什麼」
      if (x && x.uid === uid && x.state && x.state.updatedAt <= state.updatedAt) return x.state;
    } catch (e) { /* 略過 */ }
    return null;
  }

  function setSync(t) { syncMsg = t; showSync(); }
  // 失敗後的自動重試:上傳失敗重傳;監聽被終止就重新訂閱(官方型別:終止後只有重新訂閱能恢復)
  let attempt = 0, retryTimer = null, listening = false, gone = false, slow = null;
  function scheduleRetry(code) {
    clearTimeout(retryTimer);
    const wait = HK.syncRetryDelay(code, attempt);
    if (wait === null) return false;
    attempt++; retryTimer = setTimeout(retryCloud, wait); return true;
  }
  function retryCloud() {
    clearTimeout(retryTimer);
    if (!cloudDoc) return;
    if (!listening && !gone) listen();
    if (failed) { dirty = true; flush(); }
  }
  function commit() {
    state.updatedAt = HK.nextStamp(state.updatedAt); saveLocal(); render();
    if (!ready) edited = true;
    if (cloudDoc) { dirty = true; clearTimeout(timer); timer = setTimeout(flush, 600); setSync(ready ? '同步中…' : '已儲存在這個裝置，連上雲端後同步'); }
  }
  function takeState(next) {
    const before = state.settings;
    state = HK.adoptState(state, clone(next)); state.settings = Object.assign(DEFAULT().settings, state.settings);
    saveLocal(); render(); refreshShop(); refreshSettings(before);
  }
  // 設定面板開著時內容從別處更新:沒動過的欄位要跟上,否則按「完成」會把舊值寫回去
  function refreshSettings(before) {
    if ($('setWrap').hidden) return;
    for (const [id, key] of [['sDays', 'reminderDays'], ['sHour', 'reminderHour']]) if ($(id).value === String(before[key])) $(id).value = state.settings[key];
  }
  // 把讀到的雲端內容併進本機;回傳是否需要上傳
  function absorb(remote) {
    if (remote && sent.has(remote.updatedAt)) setBase(remote);
    const plan = HK.syncPlan(base, state, remote, edited);
    ready = true; edited = false;
    if (plan.action === 'adopt' || plan.action === 'merge') takeState(plan.state);
    // 本機時間戳不可比 base 舊(loadBase 靠這點判斷本機有沒有存成功)
    if (plan.action === 'same' && remote.updatedAt > state.updatedAt) { state.updatedAt = remote.updatedAt; saveLocal(); }
    if (plan.action === 'adopt' || plan.action === 'same') setBase(remote);
    return plan.action === 'push' || plan.action === 'merge';
  }
  async function flush() {
    if (writing || !dirty || !cloudDoc || !ready) return;
    writing = true; let bytes = HK.cloudBytes(state);
    try {
      // 寫入前先讀一次:離線很久或放著沒動的分頁,才不會整包蓋掉別台裝置的修改
      const snap = await cloudDoc.get();
      if (snap.metadata && snap.metadata.fromCache) throw new Error('offline');
      const remote = snap.exists ? snap.data() : null;
      if (remote) absorb(remote);
      dirty = false;
      if (!remote || !HK.sameContent(state, remote)) {
        const doc = clone(state); bytes = HK.cloudBytes(doc); sent.add(doc.updatedAt);
        await cloudDoc.set(doc); setBase(doc);
        if (!HK.sameContent(state, doc)) dirty = true; // 寫入途中又有變更
      }
      failed = false; attempt = 0; clearTimeout(retryTimer); setSync(HK.syncText(true, bytes));
    } catch (e) { failed = true; dirty = false; setSync(HK.syncText(false, bytes, scheduleRetry(e && e.code))); }
    writing = false; if (dirty) flush();
  }
  async function initCloud() {
    try {
      if (!(window.claude && window.claude.use)) return;
      const db = await window.claude.use('db'), user = await window.claude.use('user');
      uid = user && user.id ? await user.id() : null;
      if (!db || !uid) return;
      cloud = db; cloudDoc = db.collection('data/users/' + uid).doc('state');
      base = loadBase();
      listen();
    } catch (e) { /* 沒有雲端:維持本機模式 */ }
  }
  function listen() {
    listening = true;
    // 連不上時監聽可能一直沒有回應也不報錯:10 秒後先講清楚,監聽留著
    clearTimeout(slow); slow = setTimeout(() => setSync('還連不上雲端，資料先存在這個裝置'), 10000);
    cloudDoc.onSnapshot(snap => {
      // 快取或自己尚未確認的寫入都不能當成雲端現況
      if (snap.metadata && (snap.metadata.hasPendingWrites || snap.metadata.fromCache)) return;
      clearTimeout(slow);
      if (absorb(snap.exists ? snap.data() : null)) { dirty = true; flush(); }
      else if (dirty) flush();
      else if (!failed) { attempt = 0; setSync(HK.syncText(true, HK.cloudBytes(state))); } // 上傳失敗的訊息要留著
    }, e => {
      clearTimeout(slow); listening = false;
      gone = HK.syncRetryDelay(e && e.code, 0) === null; // 權限被收回之類:不再訂閱
      setSync(scheduleRetry(e && e.code) ? '雲端暫時連不上，資料保存在這個裝置，稍後自動重試' : '雲端不可用，資料保存在這個裝置');
    });
  }

  // 同一裝置的另一個分頁改了資料:跟上,免得這個分頁下次儲存把對方的變更整包蓋掉
  window.addEventListener('storage', e => {
    if (e.key !== LS || !e.newValue) return;
    const next = HK.fromOtherTab(state, e.newValue); if (!next) return;
    const before = state.settings; // adoptState 回傳新物件,舊的設定仍在
    state = next; state.settings = Object.assign(DEFAULT().settings, state.settings); render(); refreshShop(); refreshSettings(before);
  });

  // ---------- 清單 ----------
  let histAll = false, locFilter = '', query = '', stFilter = '', dayFilter = '', estOnly = false, sortMode = 'expiry';
  // 很窄的手機放不下完整提示字(aria-label 不受影響)
  const narrow = matchMedia('(max-width: 360px)'), searchHint = $('search').placeholder;
  const fitHint = () => { $('search').placeholder = narrow.matches ? '搜尋' : searchHint; };
  narrow.addEventListener('change', fitHint); fitHint();
  try { const s = localStorage.getItem('hk-sort'); if (HK.SORTS[s]) sortMode = s; } catch (e) {}
  const currentFilters = () => ({ location: locFilter, query, status: stFilter, today: today(), expiry: dayFilter, estimated: estOnly });
  function clearFilters() { locFilter = query = stFilter = dayFilter = ''; estOnly = false; $('search').value = ''; render(); }
  // 只列到期日是估算的物品,方便拿著包裝逐一核對;回傳取消鈕的 data-fk 給焦點用
  function showEstimated() { estOnly = true; clearTimeout(countTimer); locFilter = query = stFilter = dayFilter = ''; $('search').value = ''; render(); return 'bn:estx'; }
  const STATUS_LABEL = { expired: '已過期', urgent: '快到期', soon: '一週內', ok: '安全' };
  const GROUP_LABEL = { expired: '已過期', urgent: '三天內', soon: '這一週', ok: '之後' };

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }

  function badge(days) {
    const st = HK.status(days), b = el('div', 'badge ' + st);
    if (days < 0) { b.append(el('b', '', String(-days)), el('small', '', '天前')); }
    else if (days === 0) { b.append(el('b', '', '今'), el('small', '', '天到期')); }
    else { b.append(el('b', '', String(days)), el('small', '', '天後')); }
    return b;
  }

  // 「已處理」按還原:原本的處理日與用完/浪費紀錄會被清掉,按錯了要退得回來(再按用完會記成今天)
  function reopen(item) {
    const before = HK.doneMark(item);
    replaceItem(item, HK.reopenItem(item)); commit();
    snack(`「${item.name}」放回待處理清單`, '復原', () => { if (item.done) return; Object.assign(item, before); commit(); return `row:${item.id}:undo`; });
  }

  function rowFor(item, mode) {
    const days = HK.daysLeft(item.expiry, today()), li = el('li', 'row' + (mode === 'done' ? '' : ' s-' + HK.status(days)));
    li.append(mode === 'done' ? (() => { const b = el('div', 'badge ok'); b.append(el('b', '', '✓'), el('small', '', '已處理')); return b; })() : badge(days));
    const info = el('button', 'info'); info.type = 'button';
    info.append(el('div', 'nm', item.name + (item.quantity > 1 ? ` ×${item.quantity}` : '')));
    info.append(el('div', 'meta', `${item.location}・${item.category}`));
    info.append(el('div', 'meta', `${item.expiry.replace(/-/g, '/')} 到期${item.estimated ? '（估算）' : ''}${item.openedAt ? '・已開封' : ''}`));
    if (mode === 'done') info.append(el('div', 'meta' + (item.outcome === 'wasted' ? ' wasted' : ''), HK.doneNote(item, today())));
    info.onclick = () => openForm(item);
    const fkey = (btn, kind) => { btn.dataset.fk = `row:${item.id}:${kind}`; };
    fkey(info, 'info');
    li.append(info);
    if (mode === 'done') {
      const acts = el('div', 'acts'), undo = el('button', '', '還原'), del = el('button', 'danger', '刪除');
      undo.onclick = () => reopen(item);
      del.onclick = () => { if (del.dataset.arm) { removeItem(item); } else { del.dataset.arm = '1'; del.textContent = '確定？'; del.setAttribute('aria-label', `確定刪除 ${item.name}？再按一次`); setTimeout(() => { del.dataset.arm = ''; del.textContent = '刪除'; del.setAttribute('aria-label', `${item.name} 刪除`); }, 2500); } };
      fkey(undo, 'undo'); fkey(del, 'del'); undo.setAttribute('aria-label', `${item.name} 還原`); del.setAttribute('aria-label', `${item.name} 刪除`); acts.append(undo, del); li.append(acts);
    } else {
      const d = el('button', 'done-btn', '用完'); d.title = '標記為已用完/已處理'; fkey(d, 'use'); d.setAttribute('aria-label', `${item.name} 用完`);
      const canOpen = !item.openedAt && days >= 0 && HK.openedDays(item.category, item.location, item.openDays);
      d.onclick = () => { Object.assign(item, HK.finishItem(item, today()).item); commit(); offerRestock(item); };
      if (item.quantity > 1) {
        const one = el('button', 'done-btn', '用 1 個'); one.title = `數量 ${item.quantity} → ${item.quantity - 1}`; fkey(one, 'one'); one.setAttribute('aria-label', `${item.name} 用 1 個`);
        one.onclick = () => { Object.assign(item, HK.finishItem(item, today(), { all: false }).item); commit(); snack(`「${item.name}」用掉 1 個，剩 ${item.quantity}`, '復原', () => { item.quantity = Math.min(99, item.quantity + 1); commit(); }); };
        const acts = el('div', 'acts'); acts.append(one, d); li.append(acts);
      } else if (canOpen) {
        const op = el('button', 'done-btn', '開封'); op.title = `標示已開封，約 ${canOpen} 天內吃完`; op.setAttribute('aria-label', `${item.name} 標示開封`); fkey(op, 'open');
        op.onclick = () => doOpen(item);
        const acts = el('div', 'acts'); acts.append(op, d); li.append(acts);
      } else li.append(d);
    }
    return li;
  }

  // 重繪會換掉按鈕:記住焦點在哪一顆(data-fk),重繪後放回去,鍵盤操作才不會跳回頁首
  const focusKey = () => (document.activeElement && document.activeElement.dataset.fk) || '';
  const byKey = (key, root = document) => (key ? root.querySelector(`[data-fk="${CSS.escape(key)}"]`) : null);
  function refocus(key) { const e = byKey(key); if (e && e !== document.activeElement) e.focus({ preventScroll: true }); }
  const rowsOf = list => [...list.querySelectorAll(':scope > li.row')];
  // 焦點在某一列時,記下清單與第幾列:按鈕或整列消失(用完、開封、刪除)時才有地方可放
  function rowFocus() {
    const li = document.activeElement && document.activeElement.closest('#list > li.row, #histList > li.row');
    return li ? { list: li.parentNode.id, idx: rowsOf(li.parentNode).indexOf(li), key: focusKey() } : null;
  }
  function refocusRow(at) {
    if (!at) return;
    const list = $(at.list);
    // 順序:原本那顆按鈕 → 同一物品的列 → 遞補到原位置的那一列 → 新增按鈕
    const rows = rowsOf(list), next = rows[Math.min(at.idx, rows.length - 1)];
    const target = byKey(at.key, list) || byKey(at.key.replace(/:[a-z]+$/, ':info'), list) || (next && next.querySelector('.info')) || byKey(at.key.replace(/:[a-z]+$/, ':info'), $('list')) || addBtn(); // 最後一個:跟著物品回到待處理清單
    if (target) target.focus({ preventScroll: true });
  }

  let renderedDay = '', histBefore = null; // histBefore:搜尋自動展開前,「已處理」原本是否開著
  const addBtn = () => [$('addWide'), $('fab')].find(b => getComputedStyle(b).display !== 'none');
  const focusLost = () => !document.activeElement || document.activeElement === document.body;
  function render() {
    // 一件物品都沒有(第一次使用、全刪光):摘要、搜尋、位置列沒有東西可看,收起來並清掉篩選
    const blank = !state.items.length;
    if (blank) { locFilter = query = stFilter = dayFilter = ''; estOnly = false; $('search').value = ''; }
    for (const e of [$('stats'), $('search').parentNode, $('chips')]) e.hidden = blank;
    const at = rowFocus(), fk = at ? '' : focusKey();
    // 焦點在橫幅或「已處理」下方的按鈕上:按完按鈕可能就沒了,要另找地方放
    const inExtra = !!(document.activeElement && document.activeElement.closest('#banner, #histMore'));
    const t = renderedDay = today(), active = state.items.filter(i => !i.done), done = state.items.filter(i => i.done);
    // 頁首:日期與今天最該先處理的一件
    const now = new Date(), first = HK.sortByExpiry(active)[0], firstDays = first ? HK.daysLeft(first.expiry, t) : null;
    $('todayLine').textContent = `${now.getMonth() + 1} 月 ${now.getDate()} 日 星期${'日一二三四五六'[now.getDay()]}` + (first && firstDays <= 3 ? ` ・ ${firstDays < 0 ? `「${first.name}」已過期，請檢查` : `先用掉「${first.name}」`}` : '');
    // 摘要
    const s = HK.summarize(state.items, t), stats = $('stats'); stats.textContent = '';
    for (const k of ['expired', 'urgent', 'soon', 'ok']) { const d = el('button', 'stat ' + k); d.type = 'button'; d.setAttribute('aria-pressed', String(stFilter === k)); d.setAttribute('aria-label', `${s[k]} ${STATUS_LABEL[k]}，點一下只看這類`); d.append(el('b', '', String(s[k])), el('span', '', STATUS_LABEL[k])); d.dataset.fk = 'stat:' + k; d.onclick = () => { stFilter = stFilter === k ? '' : k; render(); }; stats.append(d); }
    try { document.title = HK.titleFor(s); } catch (e) {}
    // 提醒橫幅:已過期,或在「提醒天數」內
    const need = active.filter(i => HK.daysLeft(i.expiry, t) <= state.settings.reminderDays), bad = active.filter(i => HK.daysLeft(i.expiry, t) < 0).length;
    const bn = $('banner'); bn.textContent = '';
    if (need.length) { const b = el('div', 'banner' + (bad ? ' bad' : ''), HK.bannerText(bad, need.length - bad, state.settings.reminderDays)); if (bad) { const all = el('button', 'ghost', `全部標為已處理（${bad}）`); all.dataset.fk = 'bn:all'; all.type = 'button'; all.onclick = () => { const r = HK.finishExpired(state.items, t); state.items = r.items; commit(); snack(`已處理 ${r.changed.length} 項過期物品`, '復原', () => { state.items = HK.restoreItems(state.items, r.changed); commit(); }); }; const ate = el('button', 'ghost', '其實吃掉了'); ate.dataset.fk = 'bn:ate'; ate.type = 'button'; ate.title = '已過期但其實都吃掉了：記為用完，不算浪費'; ate.onclick = () => { const r = HK.finishExpired(state.items, t, Date.now(), 'used'); state.items = r.items; commit(); snack(`已將 ${r.changed.length} 項記為吃掉了`, '復原', () => { state.items = HK.restoreItems(state.items, r.changed); commit(); }); }; b.append(' ', all, ' ', ate); } const fz = HK.freezeSoon(state.items, t); if (fz.changed.length) { const fb = el('button', 'ghost', `可冷凍的先冷凍（${fz.changed.length}）`); fb.dataset.fk = 'bn:freeze'; fb.type = 'button'; fb.title = `移到冷凍（到期日為保守估算）：${fz.changed.map(i => i.name).join('、')}`; fb.onclick = () => { const r = HK.freezeSoon(state.items, t); state.items = r.items; commit(); snack(HK.freezeText(r.changed), '復原', () => { state.items = HK.restoreItems(state.items, r.changed); commit(); }); }; b.append(' ', fb); } const cp = el('button', 'ghost', '複製清單'); cp.dataset.fk = 'bn:copy'; cp.type = 'button'; cp.title = '複製 7 天內到期的物品（文字）'; cp.onclick = () => copyText(HK.expiringText(state.items, t, 7), '快到期清單'); b.append(' ', cp); if (sampleFn && HK.recipeCandidates(state.items, t).length) { const rc = el('button', 'ghost', '想菜色'); rc.dataset.fk = 'bn:recipe'; rc.type = 'button'; rc.title = '請 Claude 用快到期的食材想幾道家常菜（會使用你的 Claude 額度）'; rc.onclick = openRecipes; b.append(' ', rc); } bn.append(b); }
    if (HK.backupDue(lsGet('hk-backup'), lsGet('hk-backup-since'), state.items.length, t)) { const b = el('div', 'banner', '已經一個月沒備份了，下載一份備份檔比較安心。'); const go = el('button', 'ghost', '現在備份'); go.dataset.fk = 'bn:backup'; go.type = 'button'; go.onclick = () => $('sBackup').click(); const later = el('button', 'ghost', '稍後再說'); later.dataset.fk = 'bn:later'; later.type = 'button'; later.onclick = () => { lsSet('hk-backup-since', t); render(); }; b.append(' ', go, ' ', later); bn.append(b); }
    if (dayFilter) { const b = el('div', 'banner', `只看 ${HK.shortDay(dayFilter, today())} 到期的物品`), x = el('button', 'ghost', '取消篩選'); x.type = 'button'; x.dataset.fk = 'bn:dayx'; x.onclick = () => { dayFilter = ''; render(); }; b.append(' ', x); bn.append(b); }
    if (estOnly) { const n = active.filter(i => i.estimated).length, b = el('div', 'banner', n ? `只看到期日是估算的物品（${n}）。包裝上有日期的，點開改成包裝上的日期。` : '沒有估算到期日的物品了。'), x = el('button', 'ghost', '取消篩選'); x.type = 'button'; x.dataset.fk = 'bn:estx'; x.onclick = () => { estOnly = false; render(); }; b.append(' ', x); bn.append(b); }
    // 位置篩選
    const chips = $('chips'); chips.textContent = '';
    for (const name of ['全部', ...HK.LOCATIONS.map(l => l.name)]) {
      const n = name === '全部' ? active.length : active.filter(i => i.location === name).length;
      if (name !== '全部' && !n && locFilter !== name) continue;
      const c = el('button', 'chip', `${name} ${n}`); c.type = 'button'; c.setAttribute('aria-pressed', String((name === '全部' ? '' : name) === locFilter));
      c.dataset.fk = 'chip:' + name; c.onclick = () => { locFilter = name === '全部' ? '' : name; render(); }; chips.append(c);
    }
    // 清單
    const list = $('list'); list.textContent = '';
    const shown = HK.sortItems(HK.filterItems(active, currentFilters()), sortMode);
    // 有打關鍵字時,「已處理」紀錄也一起找(只套關鍵字與位置;狀態、到期日是待處理物品的條件)
    const searching = !!query.trim(), doneShown = searching ? HK.filterItems(done, { query, location: locFilter }) : done;
    const doneHint = searching && doneShown.length ? `下面的「已處理」紀錄有 ${doneShown.length} 筆符合。` : '';
    if (!shown.length) {
      const li = el('li', 'empty');
      if (!state.items.length) {
        li.append(emptyArt('new'), el('h2', '', '還沒有任何物品'), el('div', '', '記下冰箱和家裡會到期的東西，到期前會提醒你。'));
        const a = el('div', 'actions'), add = el('button', 'primary', '新增第一個物品'), sample = el('button', '', '載入範例看看');
        add.onclick = () => openForm(null); sample.onclick = () => { loadSample(); const x = $('list').querySelector('.info'); if (x && focusLost()) x.focus({ preventScroll: true }); }; a.append(add, sample); li.append(a);
      } else li.append(emptyArt(active.length ? 'search' : 'done'), el('h2', '', active.length ? '沒有符合的物品' : '目前沒有待處理的物品'), el('div', '', active.length ? (estOnly && !active.some(i => i.estimated) ? '估算的到期日都核對過了。' : dayFilter ? `${HK.shortDay(dayFilter, today())} 沒有到期的物品。` : stFilter ? `目前的條件下沒有「${STATUS_LABEL[stFilter]}」的物品。` : doneHint ? '待處理清單裡沒有。' : '換個關鍵字或位置試試。') : '全部都處理完了！'));
      if (active.length) {
        const a = el('div', 'actions'), clear = el('button', '', '清除搜尋與篩選'); clear.type = 'button';
        clear.onclick = () => { clearFilters(); const x = $('list').querySelector('.info'); if (x) x.focus({ preventScroll: true }); }; a.append(clear); li.append(a);
      }
      if (doneHint) li.insertBefore(el('div', '', doneHint), li.querySelector('.actions'));
      list.append(li);
    } else {
      // 依到期日排序時分段(分級與上方摘要相同)
      let group = '';
      for (const i of shown) {
        const st = HK.status(HK.daysLeft(i.expiry, t));
        if (sortMode === 'expiry' && st !== group) { group = st; list.append(el('li', 'grp ' + st, GROUP_LABEL[st])); }
        list.append(rowFor(i, 'active'));
      }
    }
    // 已處理
    const hist = $('hist');
    hist.hidden = !doneShown.length; $('histSum').textContent = searching ? `已處理（符合 ${doneShown.length} / ${done.length}）` : `已處理（${done.length}）`;
    // 開始找到時展開一次(之後使用者收起就不再硬開),清掉關鍵字後回到原本的開合狀態
    if (searching && doneShown.length && histBefore === null) { histBefore = hist.open; hist.open = true; }
    else if (!searching && histBefore !== null) { hist.open = histBefore; histBefore = null; }
    const hl = $('histList'); hl.textContent = '';
    const sortedDone = HK.sortDone(doneShown), HCAP = 20, vis = histAll ? sortedDone : sortedDone.slice(0, HCAP);
    for (const i of vis) hl.append(rowFor(i, 'done'));
    const hm = $('histMore'); hm.textContent = '';
    if (sortedDone.length > HCAP && !histAll) { const b = el('button', 'ghost', `顯示全部 ${sortedDone.length} 筆`); b.type = 'button'; b.dataset.fk = 'hist:more'; b.onclick = () => { histAll = true; render(); }; hm.append(b); }
    const oldN = searching ? 0 : HK.pruneDone(state.items, 90, t).removed.length; // 清除是整批的,搜尋中不放,免得以為只清符合的
    if (oldN) { const b = el('button', 'ghost', `清除 90 天前的紀錄（${oldN}）`); b.type = 'button'; b.dataset.fk = 'hist:prune'; b.onclick = () => { const r = HK.pruneDone(state.items, 90, today()); state.items = r.kept; commit(); snack(`已清除 ${r.removed.length} 筆舊紀錄`, '復原', () => { state.items = HK.mergeItems(state.items, r.removed); commit(); }); }; hm.append(b); }
    showSync();
    const left = state.shopping.filter(x => !x.bought).length; $('btnShop').textContent = left ? `購物清單 ${left}` : '購物清單';
    refocus(fk); refocusRow(at);
    if (inExtra && focusLost()) { const e = $('list').querySelector('.info') || addBtn(); if (e) e.focus({ preventScroll: true }); }
  }

  // 空狀態插圖(內嵌 SVG,色彩跟隨 token)
  function emptyArt(kind) {
    const w = el('div', 'empty-art'); w.setAttribute('aria-hidden', 'true');
    const check = kind === 'done';
    w.innerHTML = '<svg viewBox="0 0 96 96" width="84" height="84" fill="none" stroke-linecap="round" stroke-linejoin="round">'
      + '<rect x="22" y="10" width="52" height="76" rx="10" stroke="currentColor" stroke-width="3" opacity=".55"/>'
      + '<path d="M22 40h52" stroke="currentColor" stroke-width="3" opacity=".35"/>'
      + '<path d="M30 24v8" stroke="currentColor" stroke-width="3" opacity=".55"/>'
      + (check ? '<circle cx="48" cy="63" r="12" stroke="var(--ok, #2f9e6b)" stroke-width="3.5"/><path d="M42 63l5 5 8-10" stroke="var(--ok, #2f9e6b)" stroke-width="3.5"/>'
        : '<path d="M38 63h20M48 53v20" stroke="var(--accent, currentColor)" stroke-width="3.5"/>')
      + '</svg>';
    return w;
  }

  function loadSample() {
    const add = HK.newSamples(state.items, today());
    if (!add.length) { snack('範例已經在清單裡了'); return; }
    state.items.push(...add); commit();
    const ids = new Set(add.map(i => i.id));
    snack(`已加入 ${add.length} 項範例`, '復原', () => { state.items = state.items.filter(i => !ids.has(i.id)); commit(); }, UNDO_MS);
  }


  // ---------- 面板關閉 ----------
  // 點面板外的空白處關閉:按下與放開都要在空白處(在欄位裡拖曳選字、滑到外面才放開不算)
  let downOn = null;
  document.addEventListener('pointerdown', e => { downOn = e.target; }, true);
  function onBackdrop(id, close) { const w = $(id); w.addEventListener('click', e => { if (e.target === w && downOn === w) close(); }); }
  // 打到一半誤點空白處或按 Esc:面板留著,要按提示條的「放棄」(或面板的「取消」)才丟掉
  function guardDiscard(close) { snack('還有沒儲存的內容', '放棄', close); $('snack').dataset.guard = '1'; }
  const dropGuard = () => { const box = $('snack'); if (box.dataset.guard) { box.hidden = true; delete box.dataset.guard; } };

  // ---------- 購物清單 ----------
  let snackTimer = null, snackFrom = null;
  const UNDO_MS = 15000; // 整批匯入類的復原:要先看一下結果才知道要不要退,停久一點
  // 記住焦點是從哪裡移進提示條的,按完提示條上的按鈕才回得去
  $('snack').addEventListener('focusin', e => { const p = e.relatedTarget; if (!$('snack').contains(p)) snackFrom = p ? { el: p, key: p.dataset.fk } : null; });
  const listKeys = () => [...$('list').querySelectorAll('.info')].map(b => b.dataset.fk);
  // 提示條按鈕:收起提示條、做事,再把焦點放到復原回來的那一列,或原本的位置
  function runSnack(action) {
    const box = $('snack'), had = box.contains(document.activeElement), from = snackFrom, before = new Set(listKeys());
    box.hidden = true; const want = action(); // 動作可回傳想聚焦的 data-fk
    if (!had || (!box.hidden && box.contains(document.activeElement))) return;
    const w = openWrap(), back = listKeys().find(k => !before.has(k));
    // 文字輸入框不自動回去,免得手機又彈出鍵盤
    const usable = e => e && document.contains(e) && e !== document.body && !e.matches('textarea, input:not([type=checkbox])') && e.getClientRects().length && (!w || w.contains(e));
    const target = [!w && typeof want === 'string' && byKey(want), !w && byKey(back), from && byKey(from.key), from && from.el].find(usable) || (w ? w.querySelector('.sheet') : $('list').querySelector('.info') || addBtn());
    if (target) target.focus({ preventScroll: true });
  }
  // 播報給螢幕報讀:先清空再填,同樣的字連續出現兩次也會再唸
  let sayTimer = null;
  function announce(text) { const a = $('announce'); a.textContent = ''; clearTimeout(sayTimer); sayTimer = setTimeout(() => { a.textContent = text; }, 100); }
  function snack(text, actionLabel, action, ms = 6000) {
    announce(actionLabel ? `${text}。可按「${actionLabel}」` : text);
    const box = $('snack'); box.textContent = ''; clearTimeout(snackTimer);
    delete box.dataset.guard; box.append(el('span', '', text));
    if (actionLabel) { const b = el('button', 'ghost', actionLabel); b.type = 'button'; b.onclick = () => runSnack(action); box.append(b); }
    box.hidden = false; armSnack(box, ms);
  }
  // 游標停在提示條上或鍵盤焦點在裡面時先不收,免得「復原」在要按的時候消失(觸控裝置的 hover 會黏住,不採計)
  function armSnack(box, ms = 6000) {
    snackTimer = setTimeout(() => {
      if (box.contains(document.activeElement) || (matchMedia('(hover:hover)').matches && box.matches(':hover'))) armSnack(box);
      else box.hidden = true;
    }, ms);
  }
  // 複製文字到剪貼簿;沙盒擋住時改開一個文字框讓使用者手動複製
  async function copyText(text, label) {
    if (!text) { snack('沒有可複製的內容'); return; }
    try { await navigator.clipboard.writeText(text); snack(`已複製${label}，可貼到 LINE 或備忘錄`); return; } catch (e) { /* 改用手動複製 */ }
    const box = $('snack'); clearTimeout(snackTimer); box.textContent = ''; delete box.dataset.guard;
    const ta = el('textarea'); ta.readOnly = true; ta.value = text; ta.rows = Math.min(8, text.split('\n').length); ta.setAttribute('aria-label', label + '（請全選後複製）'); ta.style.width = 'min(360px,70vw)';
    const ok = el('button', 'ghost', '關閉'); ok.type = 'button'; ok.onclick = () => runSnack(() => {});
    box.append(ta, ok); box.hidden = false; ta.focus(); ta.select(); announce(`無法自動複製，請手動複製${label}`);
  }
  function removeItem(item) {
    const idx = state.items.findIndex(i => i.id === item.id); if (idx < 0) return;
    state.items = HK.removeItem(state.items, item.id); commit();
    snack(`已刪除「${item.name}」`, '復原', () => { state.items = HK.reinsertItem(state.items, item, idx); commit(); });
  }
  function addToShopping(f) {
    const r = HK.addShopping(state.shopping, f.category ? f : Object.assign(HK.shopDefaults(f.name, state.items), f)); if (!r.added) return false;
    state.shopping = r.list; commit(); return r;
  }
  function offerRestock(item, text = HK.finishedText(item)) {
    const box = $('snack');
    const bought = HK.unfreezeItem(item); // 補貨放回原本買來時的位置
    snack(text, '加入購物清單', () => { const r = addToShopping({ name: item.name, category: item.category, location: bought.location, quantity: item.quantity }); if (r) snack(r.merged ? `購物清單裡的「${item.name}」數量增加了` : `已加入購物清單：${item.name}`); });
    const u = el('button', 'ghost', '復原'); u.type = 'button';
    u.onclick = () => runSnack(() => { item.done = false; item.doneAt = null; delete item.outcome; commit(); });
    // 過期才按「用完」但其實是在期限內吃掉的(晚點才記):一鍵改記,不用去「已處理」裡編輯
    if (item.outcome === 'wasted') {
      const ok = el('button', 'ghost', '不算浪費'); ok.type = 'button'; ok.title = '其實有好好用掉：改記為用完';
      ok.onclick = () => runSnack(() => { if (!item.done) return; item.outcome = 'used'; commit(); offerRestock(item, `「${item.name}」改記為用完`); });
      box.append(ok);
      announce(`${text}。可按「加入購物清單」、「復原」或「不算浪費」`);
    }
    box.append(u);
  }
  const refreshShop = () => { if (!$('shopWrap').hidden) showShop(); }; // 提示條的復原:面板已關就不要再打開
  function showShop() {
    const fk = focusKey(), act = document.activeElement;
    const inShop = !$('shopWrap').hidden && !!act.closest('#shopBody, #shopQuick');
    const shopRows = () => [...$('shopBody').querySelectorAll('li.shoprow')], quicks = () => [...$('shopQuick').children];
    const rowAt = inShop ? shopRows().indexOf(act.closest('li.shoprow')) : -1, quickAt = inShop ? quicks().indexOf(act) : -1;
    const body = $('shopBody'); body.textContent = '';
    const list = HK.sortShopping(state.shopping);
    const sq = $('shopQuick'); sq.textContent = ''; const sg = HK.shopSuggestions(state.items, state.shopping);
    sq.hidden = !sg.length;
    for (const n of sg) { const b = el('button', '', '+ ' + n); b.type = 'button'; b.dataset.fk = 'quick:' + n; b.onclick = () => { addToShopping({ name: n, quantity: 1 }); showShop(); }; sq.append(b); }
    if (!list.length) body.append(el('p', 'note', '清單是空的。東西用完時按「加入購物清單」，或在下面直接輸入要買的東西。'));
    else {
      for (const g of HK.groupShopping(state.shopping)) {
      body.append(el('h3', 'shopgrp', `${g.category}\uff08${g.pending ? g.pending + ' 待買' : '都買好了'}\uff09`));
      const ul = el('ul', 'list shoplist');
      for (const x of g.items) {
        const li = el('li', 'row shoprow' + (x.bought ? ' bought' : '')), lab = el('label', 'shopname'), cb = el('input'); cb.type = 'checkbox'; cb.checked = x.bought; cb.dataset.fk = 'shop:' + x.id;
        cb.setAttribute('aria-label', `買好了：${x.name}`);
        cb.onchange = () => { x.bought = cb.checked; commit(); showShop(); };
        const t = el('span', 'nm', x.name + (x.quantity > 1 ? ` ×${x.quantity}` : '')), words = el('span', 'words'); words.append(t); lab.append(cb, words); li.append(lab);
        const have = x.bought ? '' : HK.onHandText(HK.onHand(state.items, x.name, today()), today());
        if (x.placed) { const p = el('span', 'have', `放${x.location}`); p.id = 'place-' + x.id; words.append(p); cb.setAttribute('aria-describedby', p.id); }
        if (have) { const h = el('span', 'have', have); h.id = 'have-' + x.id; cb.setAttribute('aria-describedby', x.placed ? `place-${x.id} ${h.id}` : h.id); words.append(h); }
        const acts = el('div', 'acts');
        if (x.bought) {
          const put = el('button', '', '放入清單'); put.title = '轉成要追蹤到期日的物品'; put.setAttribute('aria-label', `${x.name} 放入清單`); put.dataset.fk = `shop:${x.id}:put`;
          put.onclick = () => { $('shopWrap').hidden = true; shopFrom = x.id; openForm(null, HK.shopToForm(x, today(), state.items)); };
          acts.append(put);
        }
        // 還沒買的可以直接改數量,不用移除後重打
        else for (const [kind, sign, delta, word, limit] of [['less', '\u2212', -1, '減', 1], ['more', '+', 1, '加', 99]]) {
          const b = el('button', 'step', sign); b.type = 'button'; b.dataset.fk = `shop:${x.id}:${kind}`; b.setAttribute('aria-label', `${x.name} 數量${word} 1`);
          b.setAttribute('aria-disabled', String(x.quantity === limit)); // 不用 disabled,鍵盤焦點才不會掉
          b.onclick = () => {
            const next = HK.stepShopping(state.shopping, x.id, delta); if (next === state.shopping) return;
            state.shopping = next; commit(); showShop(); announce(`${x.name} 數量 ${next.find(y => y.id === x.id).quantity}`);
          };
          acts.append(b);
        }
        const del = el('button', 'ghost', '移除'); del.setAttribute('aria-label', `移除${x.name}`); del.dataset.fk = `shop:${x.id}:del`;
        del.onclick = () => { const r = HK.removeShopping(state.shopping, y => y.id === x.id); state.shopping = r.shopping; commit(); showShop(); snack(`已移除「${x.name}」`, '復原', () => { state.shopping = HK.restoreShopping(state.shopping, r.removed); commit(); refreshShop(); }); };
        acts.append(del); li.append(acts); ul.append(li);
      }
      body.append(ul);
      }
      const bar = el('div', 'btns'); // 清單層級的動作排成一列,放不下再換行
      if (list.some(x => !x.bought)) { const cp = el('button', '', '複製待買清單'); cp.type = 'button'; cp.onclick = () => copyText(HK.shoppingText(state.shopping), '購物清單'); bar.append(cp); }
      if (list.some(x => x.bought)) { const c = el('button', '', '清除已買的'); c.type = 'button'; c.onclick = () => { const r = HK.removeShopping(state.shopping, x => x.bought); state.shopping = r.shopping; commit(); showShop(); snack(`已清除 ${r.removed.length} 項已買的`, '復原', () => { state.shopping = HK.restoreShopping(state.shopping, r.removed); commit(); refreshShop(); }); }; bar.append(c); }
      if (list.some(x => x.bought)) { const ab = el('button', 'primary', `已買的全部放入清單（${list.filter(x => x.bought).length}）`); ab.type = 'button'; ab.title = '到期日依上次紀錄或品名估算，之後可再編輯';
        ab.onclick = () => { const r = HK.shopBoughtToItems(state.shopping, today(), state.items); if (!r.items.length) return; const prevShop = state.shopping; state.items.push(...r.items); state.shopping = r.shopping; commit(); showShop(); render();
          snack(HK.shopPutText(r.items.length, r.rough), '復原', () => { const ids = new Set(r.items.map(i => i.id)); state.items = state.items.filter(i => !ids.has(i.id)); state.shopping = HK.restoreShopping(state.shopping, r.moved.map(x => ({ item: x, idx: prevShop.indexOf(x) }))); commit(); refreshShop(); }); };
        bar.append(ab); }
      if (bar.children.length) body.append(bar);
    }
    $('shopWrap').hidden = false;
    refocus(fk);
    // 原本的按鈕不見了(移除、清除):遞補到同一位置的項目;不跳進輸入框,免得手機彈出鍵盤
    if (inShop && !$('shopWrap').contains(document.activeElement)) {
      const rows = shopRows(), row = rows[Math.min(rowAt, rows.length - 1)], q = quicks();
      const target = (rowAt >= 0 && row && row.querySelector('input')) || (quickAt >= 0 && q[Math.min(quickAt, q.length - 1)]) || $('shopWrap').querySelector('.sheet');
      target.setAttribute('tabindex', target.matches('.sheet') ? '-1' : '0'); target.focus({ preventScroll: true });
    }
  }
  let shopFrom = null;
  $('btnShop').onclick = () => { $('snack').hidden = true; showShop(); };
  $('shopClose').onclick = () => { $('shopWrap').hidden = true; };
  onBackdrop('shopWrap', () => { $('shopWrap').hidden = true; });
  // 貼上多行清單(例如家人傳來的購物清單):單行輸入框會把換行吃掉,改成頓號分隔再貼入
  $('shopName').onpaste = e => {
    const text = e.clipboardData ? e.clipboardData.getData('text') : '';
    if (!/[\r\n]/.test(text)) return;
    const line = HK.pasteToLine(text); e.preventDefault(); if (!line) return;
    const inp = e.target;
    inp.setRangeText(line, inp.selectionStart, inp.selectionEnd, 'end');
  };
  $('shopAdd').onsubmit = e => {
    e.preventDefault(); const inp = $('shopName'), list = HK.parseShopInput(inp.value); if (!list.length) { inp.focus(); return; }
    for (const x of list) addToShopping(x);
    inp.value = ''; showShop(); $('shopName').focus();
    const had = list.filter(x => HK.onHand(state.items, x.name, today())).map(x => x.name);
    announce(`已加入購物清單：${list.map(x => x.name + (x.quantity > 1 ? ` ${x.quantity} 份` : '') + (x.placed ? `，放${x.location}` : '')).join('、')}${had.length ? `。家裡還有：${had.join('、')}` : ''}`);
  };

  // ---------- 表單 ----------
  let editing = null;
  const selOpts = (sel, arr) => { sel.textContent = ''; for (const v of arr) sel.append(new Option(v, v)); };
  const NEW_CAT = '其他'; // 認不出品名時不要默默歸成某一類(與一次新增、購物清單一致)
  selOpts($('fCat'), HK.CATEGORIES); selOpts($('fLoc'), HK.LOCATIONS.map(l => l.name));

  function setQuick() {
    const q = $('quick'); q.textContent = '';
    const opts = [['+3天', d => HK.addDays(d, 3)], ['+1週', d => HK.addDays(d, 7)], ['+2週', d => HK.addDays(d, 14)], ['+1個月', d => HK.addMonths(d, 1)], ['+3個月', d => HK.addMonths(d, 3)], ['+半年', d => HK.addMonths(d, 6)], ['+1年', d => HK.addMonths(d, 12)]];
    for (const [label, fn] of opts) { const b = el('button', '', label); b.type = 'button'; b.onclick = () => { $('fExpiry').value = fn($('fPurchase').value || today()); $('fEst').checked = false; autoExp = ''; }; q.append(b); }
    const est = el('button', '', '依類別估算'); est.type = 'button';
    est.onclick = () => { const r = HK.suggestExpiry($('fCat').value, $('fLoc').value, $('fPurchase').value || today()); $('fExpiry').value = autoExp = r.date; $('fEst').checked = true; };
    q.append(est);
  }
  setQuick();
  // 乳製品:鮮奶 / 保久乳 快速選項
  (function () {
    const q = $('milkQuick');
    for (const type of Object.keys(HK.MILK_TYPES)) {
      const b = el('button', '', type); b.type = 'button'; b.title = `開封後約 ${HK.MILK_TYPES[type].openDays} 天內吃完`;
      b.onclick = () => {
        const p = HK.milkPreset(type, $('fPurchase').value || today());
        if (!$('fName').value.trim() || Object.keys(HK.MILK_TYPES).includes($('fName').value.trim())) $('fName').value = p.name;
        $('fCat').value = p.category; $('fLoc').value = p.location; $('fLoc').onchange();
        $('fOpenDays').value = p.openDays; $('fExpiry').value = p.expiry; $('fEst').checked = true; autoExp = autoOpen = ''; autoPlaced = false; syncOpened();
      };
      q.append(b);
    }
    $('fCat').addEventListener('input', () => { catTouched = true; });
    $('fCat').onchange = () => { $('milkRow').hidden = $('fCat').value !== '乳製品'; };
  })();

  $('fLoc').onchange = () => { const l = HK.LOCATIONS.find(x => x.name === $('fLoc').value); $('fTemp').value = l && l.tempC !== null ? l.tempC : ''; };
  $('qMinus').onclick = () => { $('fQty').value = Math.max(1, (+$('fQty').value || 1) - 1); };
  $('qPlus').onclick = () => { $('fQty').value = Math.min(99, (+$('fQty').value || 1) + 1); };

  // 錯誤/再確認訊息放在儲存鈕上方;表單很長,從中段的按鈕觸發時要捲進畫面
  const formError = text => { const e = $('formErrs'); e.textContent = text; e.scrollIntoView({ block: 'nearest' }); };
  let catTouched = false;
  let opened = ''; // 開啟表單當下的內容,用來判斷有沒有還沒儲存的修改
  const formValues = () => JSON.stringify([...$('formWrap').querySelectorAll('input:not([type=file]), select, textarea')].map(x => (x.type === 'checkbox' ? x.checked : x.value)));
  const dismissForm = () => { if ($('formWrap').hidden) return; if (scanCtl || formValues() !== opened) guardDiscard(closeForm); else closeForm(); };
  const dismissBulk = () => { if ($('bulkWrap').hidden) return; if (bulkCtl || $('bulkText').value.trim()) guardDiscard(closeBulk); else closeBulk(); };
  // 程式自動帶入、使用者還沒改過的值:換品名時要清掉,換類別/位置/購買日時要重算
  let autoExp = '', autoOpen = '', autoPlaced = false;
  let openedItem = null, openedOutcome = ''; // 開表單當下的內容:用來分辨使用者改了哪些欄位
  function openForm(item, pre) {
    autoExp = pre ? pre.expiry : ''; autoOpen = pre && pre.openDays ? String(pre.openDays) : ''; autoPlaced = false;
    estPicked = dateBefore = null; catTouched = false; editing = item; $('fSave').dataset.dupOk = ''; $('fSave').dataset.dateOk = ''; $('scanThumb').hidden = true; if (!pre) shopFrom = null; $('formErrs').textContent = ''; $('formTitle').textContent = item ? '編輯物品' : '新增物品';
    $('fName').value = item ? item.name : ''; $('fCat').value = item ? item.category : NEW_CAT; $('fQty').value = item ? item.quantity : 1;
    $('fLoc').value = item ? item.location : '冷藏'; $('fTemp').value = item ? (item.tempC === null ? '' : item.tempC) : 4;
    $('fPurchase').value = item ? item.purchase : today(); $('fMfg').value = item && item.mfg ? item.mfg : '';
    $('fExpiry').value = item ? item.expiry : ''; $('fEst').checked = item ? item.estimated : false; $('fNotes').value = item ? item.notes || '' : ''; $('fOpenDays').value = item && item.openDays ? item.openDays : '';
    if (pre) { $('fName').value = pre.name; $('fCat').value = pre.category; $('fQty').value = pre.quantity; $('fLoc').value = pre.location; $('fTemp').value = pre.tempC; $('fPurchase').value = pre.purchase; $('fExpiry').value = pre.expiry; $('fEst').checked = true; $('fOpenDays').value = pre.openDays || ''; }
    stopScan(); $('scanBox').hidden = !sampleFn || noPhotos; $('scanMsg').textContent = item ? EDIT_HINT : SCAN_HINT;
    $('outcomeRow').hidden = !(item && item.done); $('fOutcome').value = item && item.outcome === 'wasted' ? 'wasted' : 'used';
    $('recallMsg').hidden = !(pre && pre.rough); $('recallMsg').textContent = pre && pre.rough ? `認不出「${pre.name}」的類別，到期日是暫估 ${HK.daysLeft(pre.expiry, today())} 天，請對照包裝修改` : ''; const dl = $('nameList'); dl.textContent = ''; for (const n of HK.knownNames(state.items, 50, state.shopping)) dl.append(new Option(n, n));
    const fq = $('freqNames'); fq.textContent = ''; const fn = item ? [] : HK.frequentNames(state.items);
    for (const n of fn) { const b = el('button', '', n); b.type = 'button'; b.onclick = () => { $('fName').value = n; $('fName').dispatchEvent(new Event('change')); }; fq.append(b); } fq.hidden = !fn.length;
    $('fCat').onchange(); syncOpened(); syncFreeze(); syncRestock(); syncDiscard();
    $('fDelete').hidden = !item; $('fDelete').textContent = '刪除'; $('fDelete').dataset.arm = '';
    $('bulkFromForm').hidden = !!item || !!pre; $('formWrap').hidden = false; opened = formValues(); openedItem = item ? readForm().item : null; openedOutcome = $('fOutcome').value; if (!item) setTimeout(() => $('fName').focus(), 50);
  }
  // 輸入已用過的名稱:帶入上次的類別/位置/保存天數(只在新增、且到期日還沒填時)
  // 打完品名直接按下面的按鈕時,change 在按下瞬間就觸發;立刻帶入建議會讓版面下移,放開時已經不在按鈕上,
  // 那一下就沒反應。所以按著按鈕時先記著,等點擊成立(在按鈕自己的處理之前)或放開後才帶入
  let held = false, nameLater = false;
  const flushName = () => { held = false; if (!nameLater) return; nameLater = false; applyName(); };
  document.addEventListener('mousedown', e => { held = !!(e.target.closest && e.target.closest('button, label, input[type=checkbox]')); }, true);
  document.addEventListener('click', flushName, true);
  document.addEventListener('mouseup', () => setTimeout(flushName, 0), true);
  $('fName').addEventListener('change', () => { if (held) nameLater = true; else applyName(); });
  function applyName() {
    if (editing) return;
    if (autoExp && $('fExpiry').value === autoExp) { $('fExpiry').value = ''; $('fEst').checked = false; }
    if (autoOpen && $('fOpenDays').value === autoOpen) $('fOpenDays').value = '';
    autoExp = autoOpen = ''; $('recallMsg').hidden = true;
    const r = HK.recallItem(state.items, $('fName').value, today(), state.shopping);
    if (!r) {
      const g = !catTouched && HK.guessCategory($('fName').value);
      if (!g) { if (autoPlaced) { $('fCat').value = NEW_CAT; $('fLoc').value = '冷藏'; $('fLoc').onchange(); $('fCat').onchange(); autoPlaced = false; } syncOpened(); return; }
      autoPlaced = true;
      $('fCat').value = g.category; $('fLoc').value = g.location; $('fLoc').onchange(); $('fCat').onchange();
      let extra = '';
      if (g.days && !$('fExpiry').value) { $('fExpiry').value = autoExp = HK.addDays($('fPurchase').value || today(), g.days); $('fEst').checked = true; extra = `，保存約 ${g.days} 天（估算，以包裝為準）`; }
      const m0 = $('recallMsg'); m0.textContent = `依品名猜是「${g.category}」，放${g.location}${extra}（可自行修改）`; m0.hidden = false; syncOpened(); return;
    }
    $('fCat').value = r.category; $('fLoc').value = r.location; $('fTemp').value = r.tempC; $('fCat').onchange(); autoPlaced = true;
    if (r.openDays && !$('fOpenDays').value) $('fOpenDays').value = autoOpen = String(r.openDays);
    const m = $('recallMsg');
    if (r.expiry && !$('fExpiry').value) { $('fExpiry').value = autoExp = r.expiry; $('fEst').checked = true; m.textContent = r.generic ? `上次那份解凍過\uff0c保存天數改用一般估算（約 ${r.shelfDays} 天），請對照包裝確認` : `已依上次帶入（保存約 ${r.shelfDays} 天，標為估算），請對照包裝確認`; }
    else m.textContent = '已依上次帶入類別與位置';
    m.hidden = false; syncOpened();
  }
  function reestimate() {
    if (editing || !autoExp || $('fExpiry').value !== autoExp) return;
    const next = HK.estimateExpiry($('fName').value, $('fCat').value, $('fLoc').value, $('fPurchase').value || today(), state.items);
    if (!next || next === autoExp) return;
    $('fExpiry').value = autoExp = next; $('fEst').checked = true;
    const m = $('recallMsg'); m.textContent = '到期日已依目前的類別、位置與購買日重新估算，請對照包裝確認'; m.hidden = false;
  }
  for (const id of ['fCat', 'fLoc']) $(id).addEventListener('change', () => { autoPlaced = false; reestimate(); });
  $('fPurchase').addEventListener('change', reestimate);
  // 自己打到期日(多半照著包裝):取消「估算值」勾選。使用者親手勾過的就不動
  // estPicked:親手勾選當下的到期日(null 表示沒動過);之後程式換了估算日期就不再算數
  let estPicked = null, dateBefore = null;
  const snapDate = () => { const value = $('fExpiry').value; dateBefore = { value, estimated: $('fEst').checked, manual: estPicked === value }; };
  $('fEst').addEventListener('change', () => { estPicked = $('fExpiry').value; });
  $('fExpiry').addEventListener('focus', snapDate);
  $('fExpiry').addEventListener('blur', () => { dateBefore = null; });
  $('fExpiry').addEventListener('input', () => {
    autoExp = '';
    if (!dateBefore) return;
    $('fEst').checked = HK.estAfterTyping(dateBefore, $('fExpiry').value);
    if (dateBefore.manual) estPicked = $('fExpiry').value;
  });
  function syncOpened() {
    const row = $('openedRow'), b = $('fOpen'), m = $('openedMsg');
    const it = editing, od = HK.okOpenDays($('fOpenDays').value), many = !!it && it.quantity > 1, n = it && HK.openedDays(it.category, it.location, od); row.hidden = !it || it.done || !(it.openedAt || n);
    if (row.hidden) return;
    if (it.openedAt) { b.textContent = '復原開封'; m.textContent = `${HK.shortDay(it.openedAt, today())} 開封\uff0c改類別或下面的開封天數會重算到期日`; }
    else { b.textContent = many ? '開封 1 個' : '已開封：縮短到期日'; m.textContent = `開封後約 ${n} 天內吃完${od ? '（你設定的天數）' : '（保守估計，以包裝為準）'}${many ? '，其餘的到期日不變' : ''}`; }
  }
  function syncDiscard() {
    const it = editing; $('discardRow').hidden = !it || it.done; if ($('discardRow').hidden) return;
    const many = it.quantity > 1; $('fDiscardOne').hidden = !many;
    $('fDiscard').textContent = many ? `全部丟掉\uff08${it.quantity} 個\uff09` : '壞了\uff0c丟掉';
  }
  // 只丟壞掉的那 1 個:其餘留在清單,丟掉的那個另記一筆浪費
  $('fDiscardOne').onclick = () => {
    const it = applyForm(); if (!it) return;
    if (!(it.quantity > 1)) return discardAll(it); // 表單裡剛把數量改成 1
    closeForm();
    const r = HK.discardOne(it); replaceItem(it, r.rest); state.items.push(r.tossed); commit();
    const what = HK.daysLeft(it.expiry, today()) < 0 ? '1 個記為過期才處理' : '丟掉 1 個';
    snack(`「${it.name}」${what}\uff0c剩 ${it.quantity} 個`, '復原', () => {
      const o = state.items.find(x => x.id === it.id), t = state.items.find(x => x.id === r.tossed.id), u = HK.undoDiscardOne(o, t); if (!u) return;
      if (o && u.original) replaceItem(o, u.original);
      if (u.tossed) replaceItem(t, u.tossed); else state.items = HK.removeItem(state.items, t.id);
      commit();
    });
  };
  $('fDiscard').onclick = () => { const it = applyForm(); if (it) discardAll(it); }; // 先存下表單裡改過的內容
  function discardAll(it) {
    const key = `row:${it.id}:info`, idx = rowsOf($('list')).findIndex(li => byKey(key, li));
    closeForm();
    Object.assign(it, HK.discardItem(it)); commit(); offerRestock(it);
    // 這一列移到「已處理」了:面板關閉的焦點還原找不到它,改放到遞補的那一列
    if (idx >= 0) setTimeout(() => { if (focusLost() || !document.activeElement.getClientRects().length) refocusRow({ list: 'list', idx, key }); }, 0);
  }
  // 快用完但還沒用完,或事後想補買:不必先按「用完」就能放進購物清單。只加入清單,不動表單內容
  function syncRestock() {
    $('restockRow').hidden = !editing; if (!editing) return;
    const on = HK.pendingOnList(state.shopping, $('fName').value);
    $('fRestock').setAttribute('aria-disabled', String(on)); // 不用 disabled,鍵盤焦點才不會掉
    $('restockMsg').textContent = on ? '購物清單裡已經有了' : '';
  }
  $('fRestock').onclick = () => {
    const name = $('fName').value.trim();
    if (!editing || !name || HK.pendingOnList(state.shopping, name)) return;
    // 冷凍過的,下次買回來還是放原本的位置
    const location = editing.locationBeforeFreeze && $('fLoc').value === '冷凍' ? editing.locationBeforeFreeze : $('fLoc').value;
    if (!addToShopping({ name, category: $('fCat').value, location, quantity: 1 })) return;
    syncRestock(); $('restockMsg').textContent = '已加入購物清單'; announce(`已加入購物清單：${name}`);
  };
  $('fName').addEventListener('input', () => { if (editing) syncRestock(); });
  function syncFreeze() {
    const row = $('freezeRow'), it = editing, r = it && !it.done ? (it.locationBeforeFreeze ? { undo: true } : HK.freezeItem(it, today())) : null;
    row.hidden = !r; if (!r) return;
    const thaw = r.undo ? HK.thawItem(it, today()) : null;
    $('fFreeze').textContent = thaw ? '解凍' : r.undo ? '復原冷凍' : '移到冷凍保存';
    $('freezeMsg').textContent = thaw ? `放回${thaw.item.location}\uff0c到期日估為 ${HK.shortDay(thaw.item.expiry, today())}` : r.undo ? `原本放${it.locationBeforeFreeze}` : `冷凍約可放 ${r.days} 天（保守估計，以食材狀態為準）` + (it.thawedAt ? `\u3002${HK.shortDay(it.thawedAt, today())} 解凍過\uff1a冷藏解凍的才適合再冷凍\uff0c口感會變差` : '');
  }
  // 還原/復原類的結果會「少掉」欄位(例如 locationBeforeFreeze),只用 Object.assign 蓋不掉,要整個換掉
  const replaceItem = (it, next) => { const copy = Object.assign({}, next); for (const k of Object.keys(it)) delete it[k]; Object.assign(it, copy); };
  $('fFreeze').onclick = () => {
    const undo = !!(editing && editing.locationBeforeFreeze), it = applyForm(); if (!it) return; // 先存下表單裡改過的內容
    closeForm();
    if (undo) { thawOrUndo(it); return; }
    const r = HK.freezeItem(it, today()); if (!r) { commit(); snack(`已儲存「${it.name}」`); return; }
    replaceItem(it, r.item); commit();
    snack(`「${it.name}」移到冷凍，到期日改為 ${HK.shortDay(it.expiry, today())}（估算）`, '復原', () => { replaceItem(it, HK.unfreezeItem(it)); commit(); });
  };
  // 解凍(冷凍前日期已過)用解凍估算,放錯位置只是改正的人可以改回冷凍前日期;其餘照原樣復原
  function thawOrUndo(it) {
    const t = HK.thawItem(it, today()), back = HK.unfreezeItem(it);
    replaceItem(it, t ? t.item : back); commit();
    if (!t) return;
    const to = it.expiry, at = it.location;
    snack(`「${it.name}」解凍\uff0c到期日改為 ${HK.shortDay(to, today())}（估算）`, '用冷凍前日期', () => {
      if (it.expiry !== to || it.location !== at) return; // 之後又改過就不蓋
      Object.assign(it, { expiry: back.expiry, estimated: back.estimated }); delete it.thawedAt; // 只是放錯位置,不算解凍
      if (it.openedAt) it.expiryBeforeOpen = back.expiryBeforeOpen;
      commit(); return `row:${it.id}:info`;
    }, UNDO_MS);
  }
  $('fOpenDays').oninput = syncOpened;
  $('fOpen').onclick = () => {
    const undo = !!(editing && editing.openedAt), it = applyForm(); if (!it) return;
    closeForm();
    if (undo) { replaceItem(it, HK.unopenItem(it)); commit(); return; }
    if (!doOpen(it)) { commit(); snack(`已儲存「${it.name}」`); }
  };
  function doOpen(it) {
    const r = HK.openOne(it, today()); if (!r) return false;
    if (!r.rest) {
      replaceItem(it, r.opened); commit();
      snack(r.changed ? `「${it.name}」開封，到期日改為 ${HK.shortDay(it.expiry, today())}` : `「${it.name}」已標示開封，原到期日更早，不變`, '復原', () => { replaceItem(it, HK.unopenItem(it)); commit(); });
    } else {
      replaceItem(it, r.rest); state.items.push(r.opened); commit();
      snack(`「${it.name}」開封 1 個（${HK.shortDay(r.opened.expiry, today())} 到期），其餘 ${it.quantity} 個不變`, '復原', () => {
        const o = state.items.find(x => x.id === r.opened.id); if (!o || o.done) return;
        state.items = HK.removeItem(state.items, o.id); it.quantity = Math.min(99, it.quantity + 1); commit();
      });
    }
    return true;
  }
  // 拍照辨識(需 sample 能力且 images 可用,否則整個區塊隱藏)
  let sampleFn = null, scanCtl = null, noPhotos = false; // noPhotos:這次開頁不能再傳照片
  async function initScan() {
    try {
      if (!(window.claude && window.claude.use)) return;
      const sm = await window.claude.use('sample'); if (!sm) return;
      const lim = await sm.limits().catch(() => null); if (!lim || !lim.images) return;
      sampleFn = sm; $('scanFile').accept = lim.images.mediaTypes.join(','); $('scanBox').hidden = false; $('bulkScanBox').hidden = false; $('bulkScanFile').accept = lim.images.mediaTypes.join(','); render();
    } catch (e) { /* 沒有就維持手動輸入 */ }
  }
  // 失敗訊息;若這次開頁不能再用,把入口收起來(訊息留在原地),焦點交給 back
  function aiFailed(err, task, msg, btn, back) {
    const r = HK.aiError(err, task); msg.textContent = r.message;
    if (!r.gone) return;
    const held = document.activeElement === btn || focusLost();
    if (r.gone === 'all') sampleFn = null;
    noPhotos = true; btn.hidden = true; $('bulkReceipt').parentElement.hidden = true; render();
    if (held && back) back.focus();
  }
  let thumbUrl = null;
  const SCAN_LABEL = '📷 拍照/選圖辨識', BULK_LABEL = '📷 拍照辨識多件商品';
  const SCAN_HINT = $('scanMsg').textContent, EDIT_HINT = '拍下包裝上的日期，只會更新到期日與製造日期（會使用你的 Claude 額度）。';
  function stopScan() { if (!scanCtl) return; scanCtl.abort(); scanCtl = null; $('scanBtn').textContent = SCAN_LABEL; $('scanMsg').textContent = ''; }
  function stopBulkScan() { if (!bulkCtl) return; bulkCtl.abort(); bulkCtl = null; $('bulkScan').textContent = BULK_LABEL; $('bulkScanMsg').textContent = ''; }
  let draftLeft = false; // 草稿是「上次沒加入的行」
  const closeBulk = () => { dropGuard(); stopBulkScan(); dropDraft(); draftLeft = false; $('bulkWrap').hidden = true; }; // 取消、放棄、加入都算處理完了(沒加入的行另外存回)
  const DRAFT = 'hk-bulk-draft';
  const dropDraft = () => { try { localStorage.removeItem(DRAFT); } catch (e) {} };
  function saveDraft() {
    const text = $('bulkText').value;
    if (!text.trim()) bulkOff.clear();
    if (text.trim()) lsSet(DRAFT, JSON.stringify({ text, day: today(), hints: scanHints, left: draftLeft, off: [...bulkOff] })); else dropDraft();
  }
  function showThumb(f) {
    try { if (thumbUrl) URL.revokeObjectURL(thumbUrl); thumbUrl = URL.createObjectURL(f); const t = $('scanThumb'); t.src = thumbUrl; t.hidden = false; } catch (e) { /* 預覽失敗不影響辨識 */ }
  }
  // 超大照片先縮小再送;瀏覽器解不開就原樣送出,由辨識端回報
  async function fitPhoto(f) {
    try {
      const bmp = await createImageBitmap(f);
      try {
        const size = HK.photoResize(bmp.width, bmp.height, f.size); if (!size) return f;
        const c = document.createElement('canvas'); c.width = size.width; c.height = size.height;
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); // 透明底轉 JPEG 會變黑
        return await new Promise(ok => c.toBlob(b => ok(b || f), 'image/jpeg', 0.9));
      } finally { bmp.close(); }
    } catch (e) { return f; }
  }
  $('scanBtn').onclick = () => { if (scanCtl) { scanCtl.abort(); return; } $('scanFile').click(); };
  $('scanFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f || !sampleFn) return;
    const msg = $('scanMsg'), btn = $('scanBtn'); const ctl = scanCtl = new AbortController(); showThumb(f); btn.textContent = '辨識中…（再按一次取消）'; msg.textContent = '正在讀取包裝…';
    try {
      const img = await fitPhoto(f);
      if (scanCtl !== ctl) return;
      if (ctl.signal.aborted) throw { code: 'cancelled' };
      const raw = await sampleFn.json(HK.scanPrompt(today()), { images: [img], modelTier: 'quick', signal: ctl.signal });
      if (scanCtl !== ctl) return; // 表單已關閉或換了:丟掉這次結果
      const r = HK.parseScan(raw, today(), state.items);
      if (!r) { msg.textContent = '沒有認出品名，請手動輸入。'; return; }
      if (editing) {
        const f = HK.scanFill(editing, r, today());
        if (f.set.mfg) $('fMfg').value = f.set.mfg;
        if (f.set.expiry) { $('fExpiry').value = f.set.expiry; $('fEst').checked = f.set.estimated; syncOpened(); }
        msg.textContent = f.message; return;
      }
      // 辨識結果取代整份表單:先前依品名自動帶入的開封天數與說明不再適用
      if (autoOpen && $('fOpenDays').value === autoOpen) $('fOpenDays').value = '';
      autoOpen = ''; $('recallMsg').hidden = true;
      $('fName').value = r.name; $('fCat').value = r.category; $('fQty').value = r.quantity; $('fLoc').value = r.location; $('fTemp').value = r.tempC;
      $('fMfg').value = r.mfg; $('fExpiry').value = r.expiry; $('fEst').checked = r.estimated; $('fCat').onchange(); autoExp = r.estimated ? r.expiry : ''; autoPlaced = false; syncOpened();
      msg.textContent = r.readDate ? '已填入，請對照包裝確認日期。' : '包裝日期看不到，到期日是估算的，請自行確認。';
    } catch (err) { if (scanCtl === ctl) aiFailed(ctl.signal.aborted ? { code: 'cancelled' } : err, 'scan', msg, btn, $('fName')); }
    finally { if (scanCtl === ctl) { scanCtl = null; btn.textContent = SCAN_LABEL; } }
  };

  let bulkCtl = null, scanHints = {}; // 這次面板裡拍照辨識到的類別
  let bulkSaid = ''; // 目前畫面上的預覽摘要與提醒
  let bulkOff = new Set(); // 預覽裡按了「不加」的項目(合併鍵)
  const bulkParse = () => HK.parseBulk($('bulkText').value, today(), state.items, scanHints);
  $('bulkScan').onclick = () => { if (bulkCtl) { bulkCtl.abort(); return; } $('bulkScanFile').click(); };
  $('bulkScanFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f || !sampleFn) return;
    const msg = $('bulkScanMsg'), btn = $('bulkScan'); const ctl = bulkCtl = new AbortController(); btn.textContent = '辨識中…（再按一次取消）'; msg.textContent = '正在看照片裡有哪些東西…';
    try {
      const img = await fitPhoto(f);
      if (bulkCtl !== ctl) return;
      if (ctl.signal.aborted) throw { code: 'cancelled' };
      const raw = await sampleFn.json(HK.scanMultiPrompt(today(), { receipt: $('bulkReceipt').checked }), { images: [img], modelTier: 'quick', signal: ctl.signal });
      if (bulkCtl !== ctl) return;
      const list = HK.parseScanMulti(raw, today(), state.items);
      if (!list.length) { msg.textContent = '沒有認出商品，請換一張或手動輸入。'; return; }
      $('bulkText').value = HK.appendLine($('bulkText').value.trim(), HK.scanToBulkText(list)); HK.scanHints(list, scanHints); saveDraft(); bulkSync();
      msg.textContent = `認出 ${list.length} 項，已加到上方文字框，請檢查後再加入（沒看到日期的會用品名估算）。`;
    } catch (err) { if (bulkCtl === ctl) aiFailed(ctl.signal.aborted ? { code: 'cancelled' } : err, 'scan', msg, btn, $('bulkText')); }
    finally { if (bulkCtl === ctl) { bulkCtl = null; btn.textContent = BULK_LABEL; } }
  };

  // 快到期食材想菜色(沿用 sample;只送品名與剩餘天數)
  let recipeCtl = null, recipeSeen = [];
  async function openRecipes(again) {
    const list = HK.recipeCandidates(state.items, today()); if (!list.length || !sampleFn) return;
    if (again !== true) recipeSeen = []; // 點擊事件物件也會傳進來,只認 true
    $('recipeWrap').hidden = false;
    $('recipeUse').textContent = '用到：' + list.map(c => c.name + (c.daysLeft === 0 ? '（今天）' : `（${c.daysLeft}天）`)).join('、');
    const out = $('recipeOut'), btn = $('recipeAgain'); const hadFocus = document.activeElement === btn; out.textContent = '正在想菜色…'; btn.disabled = true;
    if (recipeCtl) recipeCtl.abort(); const ctl = recipeCtl = new AbortController();
    try {
      const raw = await sampleFn.json(HK.recipePrompt(list, today(), recipeSeen), { modelTier: 'quick', signal: ctl.signal });
      if (recipeCtl !== ctl) return; // 面板關掉或又按了一次:丟掉舊結果
      const rs = HK.parseRecipes(raw, list); out.textContent = '';
      if (!rs.length) { out.textContent = '這次沒想出合適的菜色，再試一次看看。'; return; }
      recipeSeen.push(...rs.map(r => r.title));
      for (const r of rs) {
        const d = el('div', 'rcp'); d.append(el('b', '', r.title + (r.minutes ? `・約 ${r.minutes} 分鐘` : '')), el('div', 'note', '用到：' + r.uses.join('、')), el('div', '', r.how)); out.append(d);
      }
      out.append(el('div', 'note', '食譜由 Claude 提供，僅供參考；食材若有異味或外觀不對請勿食用。'));
    } catch (err) { if (ctl.signal.aborted || recipeCtl !== ctl) return; aiFailed(err, 'recipe', out, btn, $('recipeClose')); }
    finally { if (recipeCtl === ctl) { recipeCtl = null; btn.disabled = false; btn.hidden = !sampleFn; if (hadFocus && focusLost() && !$('recipeWrap').hidden) btn.focus(); } }
  }
  const closeRecipes = () => { if (recipeCtl) recipeCtl.abort(); recipeCtl = null; $('recipeWrap').hidden = true; };
  $('recipeClose').onclick = closeRecipes; $('recipeAgain').onclick = () => openRecipes(true);
  onBackdrop('recipeWrap', closeRecipes);

  // 一次新增多項
  // 預覽逐項列出到期日,加入前就能看出日期有沒有讀對。要注意的事放在清單上面,項目多時才看得到
  const bulkSync = () => {
    const r = bulkParse(), lines = [], kept = HK.keptItems(r, bulkOff);
    const odd = kept.filter(i => r.unknown.has(i.id));
    if (odd.length) {
      const days = [...new Set(odd.map(i => HK.daysLeft(i.expiry, today())))].join('、');
      lines.push(`認不出類別：${odd.slice(0, 3).map(i => i.name).join('、')}${odd.length > 3 ? ` 等 ${odd.length} 項` : ''}，暫估 ${days} 天，可能不準。知道日期請接在後面，例如「${odd[0].name} ${HK.shortDay(HK.addDays(today(), 7), today())}」。`);
    }
    const unread = HK.unreadDateText(kept, today()); if (unread) lines.push(unread);
    const mfgOnly = HK.mfgOnlyText(kept); if (mfgOnly) lines.push(mfgOnly);
    const have = HK.stockedText(HK.stockedHits(kept, state.items), today()); if (have) lines.push(have);
    const over = HK.overText(r.over); if (over) lines.push(over);
    const wrong = HK.dateProblemText(r.dateProblems); if (wrong) lines.push(wrong);
    const rest = r.skipped.filter(x => !r.dateProblems.some(p => p.raw === x));
    if (rest.length) lines.push(`略過無法辨識的：${rest.slice(0, 3).join('、')}${rest.length > 3 ? ` 等 ${rest.length} 行` : ''}`);
    // 只讓摘要與提醒被螢幕報讀播報;清單每打一字就重唸太吵。內容沒變就不重填,同理
    const dropped = r.items.length - kept.length;
    const count = r.items.length ? `將加入 ${kept.length} 項${dropped ? `（另有 ${dropped} 項不加）` : ''}` : '';
    const said = [count, ...lines].join('\n');
    if (said !== bulkSaid) {
      bulkSaid = said; const msg = $('bulkMsg'); msg.textContent = '';
      if (count) msg.append(el('p', 'bulkcount', count));
      for (const t of lines) msg.append(el('p', 'bulkwarn', t));
    }
    const list = $('bulkPrev'); list.textContent = ''; list.hidden = !r.items.length;
    HK.previewRows(r.items, today()).forEach((row, n) => {
      const key = r.keys.get(r.items[n].id), off = bulkOff.has(key);
      const li = el('li', off ? 'off' : ''), what = el('div', 'what'), when = el('div', `when ${row.level}`);
      what.append(el('b', '', row.title), el('small', '', row.about));
      when.append(el('span', '', row.date)); if (row.note) when.append(el('small', '', row.note));
      const toggle = el('button', 'ghost', off ? '加回' : '不加'); toggle.type = 'button';
      toggle.setAttribute('aria-label', `${off ? '加回' : '不加'} ${row.title}`);
      // 清單整個重畫,焦點放回同一列的鈕
      toggle.onclick = () => { if (off) bulkOff.delete(key); else bulkOff.add(key); saveDraft(); bulkSync(); list.querySelectorAll('button')[n].focus(); };
      li.append(what, when, toggle); list.append(li);
    });
    $('bulkSave').disabled = !kept.length;
  };
  $('bulkFromForm').onclick = () => {
    const line = HK.formToBulkLine({ name: $('fName').value, quantity: $('fQty').value, expiry: $('fExpiry').value, estimated: $('fEst').checked, location: $('fLoc').value }, today(), state.items);
    closeForm(); openBulk(line);
  };
  function openBulk(line = '') {
    const draft = HK.readDraft(lsGet(DRAFT), today()); draftLeft = !!draft && draft.left;
    $('bulkText').value = HK.appendLine(draft ? draft.text : '', line); scanHints = draft ? draft.hints : {}; bulkOff = new Set(draft ? draft.off : []);
    $('bulkDraft').hidden = !draft; $('bulkDraftMsg').textContent = draft ? HK.draftText(draft, today()) : '';
    saveDraft();
    $('bulkScanMsg').textContent = ''; $('bulkScanBox').hidden = !sampleFn || noPhotos; bulkSync(); $('bulkWrap').hidden = false; setTimeout(() => $('bulkText').focus(), 50);
  }
  $('bulkOpen').onclick = () => openBulk();
  $('bulkClear').onclick = () => { $('bulkText').value = ''; scanHints = {}; bulkOff.clear(); draftLeft = false; $('bulkDraft').hidden = true; saveDraft(); bulkSync(); $('bulkText').focus(); announce('已清空'); };
  $('bulkText').oninput = () => { saveDraft(); bulkSync(); };
  $('bulkCancel').onclick = closeBulk;
  onBackdrop('bulkWrap', () => dismissBulk());
  $('bulkSave').onclick = () => {
    const r = bulkParse(), kept = HK.keptItems(r, bulkOff); if (!kept.length) return;
    const typed = $('bulkText').value, savedOn = today(), typedHints = scanHints, typedOff = [...bulkOff];
    state.items.push(...kept); closeBulk(); commit();
    // 沒加入的行存回草稿,不跟著面板一起消失
    const missed = r.skipped.length + r.over.length, hints = scanHints;
    bulkOff.clear();
    if (missed) lsSet(DRAFT, JSON.stringify({ text: r.left, day: today(), hints, left: true }));
    const ids = new Set(kept.map(i => i.id));
    const guessed = kept.filter(i => i.estimated).length;
    snack(`已加入 ${kept.length} 項${guessed ? `（${guessed === kept.length ? '' : `其中 ${guessed} 項`}到期日為估算）` : ''}${missed ? `，另有 ${missed} 項沒加入` : ''}`, '復原', () => { state.items = state.items.filter(i => !ids.has(i.id)); commit(); bringBack(typed, r.left, typedHints, typedOff, savedOn, ids.size); }, UNDO_MS);
    noteHiddenBulk(kept);
    // 有估算日期:給一個直接去核對的入口(清單列出所有估算項目)
    // 有沒加入的行時改給「修改沒加入的」(估算日期仍可從統計核對),提示條才不會擠四顆按鈕
    if (missed) {
      const fix = el('button', 'ghost', '修改沒加入的'); fix.type = 'button';
      // 本機儲存不能用時,內容從這裡帶回去
      fix.onclick = () => runSnack(() => { openBulk(); if (!$('bulkText').value) { $('bulkText').value = r.left; scanHints = hints; draftLeft = true; bulkSync(); } });
      $('snack').append(fix);
      const labels = [...$('snack').querySelectorAll('button')].map(b => `「${b.textContent}」`).join('或');
      announce(`${$('snack').querySelector('span').textContent}。可按${labels}`);
    } else if (guessed) { const check = el('button', 'ghost', '核對日期'); check.type = 'button'; check.onclick = () => runSnack(showEstimated); $('snack').append(check); }
  };
  // 復原一次新增:打的字也要回來,不然得整份重打
  function bringBack(typed, left, hints, off, day, n) {
    const open = !$('bulkWrap').hidden, saved = open ? null : HK.readDraft(lsGet(DRAFT), today());
    const text = HK.undoneDraft(typed, left, open ? $('bulkText').value : saved ? saved.text : '');
    const merged = { ...hints, ...(open ? scanHints : saved ? saved.hints : {}) };
    const show = () => { $('bulkText').value = text; scanHints = merged; bulkOff = new Set(off); draftLeft = false; saveDraft(); bulkSync(); };
    if (open) { show(); announce('已復原\uff0c打的內容放回文字框了'); return; }
    lsSet(DRAFT, JSON.stringify({ text, day, hints: merged, left: false, off }));
    snack(`已復原 ${n} 項\uff0c打的內容還留著`, '回去修改', () => { openBulk(); if (!$('bulkText').value) show(); }, UNDO_MS); // 本機儲存不能用時從這裡帶回去
  }
  // 一次新增的物品有被目前的搜尋或篩選擋住的:在同一個提示條補上件數與「顯示」(「復原」照舊)
  function noteHiddenBulk(added) {
    const hidden = added.length - HK.filterItems(added, currentFilters()).length;
    if (!hidden) return;
    const box = $('snack'), show = el('button', 'ghost', '顯示'); show.type = 'button';
    show.onclick = () => runSnack(() => { clearFilters(); const key = `row:${added[0].id}:info`, row = byKey(key); if (row) row.scrollIntoView({ block: 'center' }); return key; });
    box.querySelector('span').textContent += (hidden === added.length ? '，目前的篩選看不到它們' : `，目前的篩選看不到其中 ${hidden} 項`);
    box.append(show);
    announce(`${box.querySelector('span').textContent}。可按「復原」或「顯示」`);
  }
  const closeForm = () => { dropGuard(); stopScan(); $('formWrap').hidden = true; editing = null; shopFrom = null; };
  $('fab').onclick = () => openForm(null);
  $('addWide').onclick = () => openForm(null);
  $('fCancel').onclick = closeForm;
  onBackdrop('formWrap', () => dismissForm());
  const readForm = () => HK.makeItem({ name: $('fName').value, category: $('fCat').value, location: $('fLoc').value, quantity: $('fQty').value, tempC: $('fTemp').value, purchase: $('fPurchase').value, mfg: $('fMfg').value, expiry: $('fExpiry').value, estimated: $('fEst').checked, notes: $('fNotes').value, openDays: $('fOpenDays').value, openedAt: editing && editing.openedAt, expiryBeforeOpen: editing && editing.expiryBeforeOpen }, today(), editing ? editing.id : undefined);
  // 把表單內容存進正在編輯的物品(就地更新,讓「復原」鈕仍指向同一物件)
  function saveEdit(next) {
    if (!state.items.includes(editing)) state.items.push(editing); // 編輯途中在別台裝置被刪掉:以這次儲存為準
    const m = HK.applyEdit(editing, HK.keepUntouched(openedItem, next, editing), today()); for (const k of Object.keys(editing)) delete editing[k]; Object.assign(editing, m);
    return editing;
  }
  function applyForm() {
    if (!editing) return null;
    const r = readForm();
    if (r.errors.length) { formError(r.errors.join('、')); return null; }
    return saveEdit(r.item);
  }
  $('fSave').onclick = () => {
    const r = readForm();
    if (r.errors.length) { formError(r.errors.join('、')); return; }
    { const dw = HK.dateWarnings(r.item, today()), key = dw.join('|') + r.item.expiry;
      if (dw.length && $('fSave').dataset.dateOk !== key) { formError(dw.join('、') + '。確定的話再按一次儲存。'); $('fSave').dataset.dateOk = key; return; } }
    if (!editing && $('fSave').dataset.dupOk !== r.item.name + '|' + r.item.location) {
      const dup = HK.findDuplicate(state.items, r.item.name, r.item.location);
      if (dup) { formError(`「${dup.name}」已在${dup.location}（${HK.shortDay(dup.expiry, today())} 到期）。若是另一批，再按一次儲存。`); $('fSave').dataset.dupOk = r.item.name + '|' + r.item.location; return; }
    }
    $('fSave').dataset.dupOk = '';
    const added = !editing;
    let thawed = null; // 移出冷凍而提前到期日的物品:同樣要講一聲,放錯位置只是改正的人可以改回
    let shifted = null; // 改了開封天數或類別、到期日跟著重算的物品:要講一聲,表單上看到的還是舊日期
    if (editing) {
      const before = editing.expiry, was = { location: editing.location, thawedAt: editing.thawedAt, estimated: editing.estimated, expiryBeforeOpen: editing.expiryBeforeOpen }, it = saveEdit(editing.done && $('fOutcome').value !== openedOutcome ? Object.assign(r.item, { outcome: $('fOutcome').value }) : r.item);
      if (was.location === '冷凍' && it.location !== '冷凍' && it.expiry < before && r.item.expiry === before) thawed = { it, before, was, to: it.expiry };
      else if (it.openedAt && it.expiry !== before && it.expiry !== r.item.expiry) shifted = it;
    }
    else { state.items.push(r.item); if (shopFrom) state.shopping = state.shopping.filter(x => x.id !== shopFrom); }
    closeForm(); commit();
    if (added) noteHidden(r.item);
    if (thawed) {
      const { it, before, was, to } = thawed;
      snack(`「${it.name}」移出冷凍\uff0c到期日改為 ${HK.shortDay(to, today())}（解凍估算）`, '維持原日期', () => {
        if (it.expiry !== to) return; // 之後又改過就不蓋
        Object.assign(it, { expiry: before, estimated: was.estimated });
        if (was.thawedAt) it.thawedAt = was.thawedAt; else delete it.thawedAt;
        if (it.openedAt) it.expiryBeforeOpen = was.expiryBeforeOpen;
        commit(); return `row:${it.id}:info`;
      }, UNDO_MS);
    }
    if (shifted) snack(`「${shifted.name}」依開封天數\uff0c到期日改為 ${HK.shortDay(shifted.expiry, today())}`);
  };
  // 剛新增的物品被目前的搜尋或篩選擋住時,清單看起來像沒存到:講一聲並提供「顯示」
  function noteHidden(item) {
    if (HK.filterItems([item], currentFilters()).length) return;
    snack(`已新增「${item.name}」，目前的篩選看不到它`, '顯示', () => {
      clearFilters();
      const row = byKey(`row:${item.id}:info`); if (row) row.scrollIntoView({ block: 'center' });
      return `row:${item.id}:info`;
    });
  }
  $('fDelete').onclick = () => {
    const b = $('fDelete');
    if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = '再按一次確認刪除'; return; }
    const gone = editing; closeForm(); removeItem(gone);
  };

  // ---------- 設定 ----------
  for (let h = 0; h < 24; h++) $('sHour').append(new Option(`${String(h).padStart(2, '0')}:00`, h));
  { const sel = $('sortSel'); for (const [k, v] of Object.entries(HK.SORTS)) sel.append(new Option('排序：' + v, k)); sel.value = sortMode;
    sel.onchange = () => { sortMode = HK.SORTS[sel.value] ? sel.value : 'expiry'; try { localStorage.setItem('hk-sort', sortMode); } catch (e) {} render(); }; }
  $('btnSettings').onclick = () => { $('sDays').value = state.settings.reminderDays; $('sHour').value = state.settings.reminderHour; $('exportMsg').textContent = ''; $('setWrap').hidden = false; };
  $('sClose').onclick = () => {
    const days = HK.reminderDaysFrom($('sDays').value, state.settings.reminderDays), hour = +$('sHour').value;
    $('setWrap').hidden = true;
    if (days === state.settings.reminderDays && hour === state.settings.reminderHour) return; // 沒改就不更新時間戳,避免蓋掉雲端
    state.settings.reminderDays = days; state.settings.reminderHour = hour; commit();
  };
  onBackdrop('setWrap', () => $('sClose').click());
  $('sSample').onclick = () => { $('sClose').click(); loadSample(); }; // 先照「完成」收掉設定,改過的提醒天數才不會丟
  $('sCopy').onclick = () => { $('sClose').click(); copyText(HK.expiringText(state.items, today(), 7), '快到期清單'); };
  $('sExport').onclick = async () => {
    const h = +$('sHour').value;
    const ics = HK.toICS(state.items, { reminderDays: HK.reminderDaysFrom($('sDays').value, state.settings.reminderDays), reminderHour: h }), msg = $('exportMsg');
    if (!state.items.some(i => !i.done)) { msg.textContent = '目前沒有待處理的物品可匯出。'; return; }
    const name = 'housekeeper-expiry.ics';
    try { await saveFile(name, ics, 'text/calendar'); msg.textContent = `已匯出 ${name}，用行事曆 App 開啟即可加入提醒。`; }
    catch (e) { msg.textContent = HK.saveErrorText(e && e.code, name); }
  };

  // 備份/還原
  const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  if (!lsGet('hk-backup-since')) lsSet('hk-backup-since', today());
  // Claude 頁面裡只能走 downloads 能力:拿不到就當失敗(<a download> 在沙盒裡沒作用,卻會誤報成功)
  async function saveFile(name, text, type) {
    const data = new Blob([text], { type });
    if (window.claude && window.claude.use) {
      const dl = await window.claude.use('downloads');
      if (!dl) throw { code: 'unavailable' };
      return dl.save({ filename: name, data });
    }
    const a = el('a'); a.href = URL.createObjectURL(data); a.download = name; document.body.append(a); a.click(); a.remove();
  }
  // 橫幅的「現在備份」在設定面板外按:訊息改用提示條,不然看不到有沒有成功
  function backupSay(text) { $('backupMsg').textContent = text; if ($('setWrap').hidden) snack(text); }
  $('sBackup').onclick = async () => {
    const name = 'housekeeper-backup-' + today() + '.json';
    try { await saveFile(name, HK.exportBackup(state), 'application/json'); lsSet('hk-backup', today()); render(); backupSay(`已備份 ${state.items.length} 項物品。`); }
    catch (e) { backupSay(HK.saveErrorText(e && e.code, name)); }
  };
  $('sCsv').onclick = async () => {
    const name = 'housekeeper-items-' + today() + '.csv';
    try { await saveFile(name, HK.toCSV(state.items, today()), 'text/csv'); $('backupMsg').textContent = `已匯出 ${state.items.length} 項物品為 CSV（可用試算表開啟）。`; }
    catch (e) { $('backupMsg').textContent = HK.saveErrorText(e && e.code, name); }
  };
  $('sCsvIn').onclick = () => $('sCsvFile').click();
  $('sCsvFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const msg = $('backupMsg');
    if (f.size > 5e6) { msg.textContent = '檔案太大，不像是物品清單。'; return; }
    const r = HK.parseCSV(HK.decodeCSV(await f.arrayBuffer()), today(), state.items);
    if (!r.ok) { msg.textContent = r.error + '。'; return; }
    const diff = HK.mergeDiff(state.items, r.items);
    msg.textContent = HK.csvText(r);
    if (!diff.added.length) return;
    state.items = diff.list; commit();
    snack(`已匯入 ${diff.added.length} 項`, '復原', () => { state.items = HK.undoMerge(state.items, diff); commit(); msg.textContent = '已復原這次匯入。'; }, UNDO_MS);
  };
  $('sRestore').onclick = () => $('sFile').click();
  $('sFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const msg = $('backupMsg');
    if (f.size > 5e6) { msg.textContent = '檔案太大，不像是備份檔。'; return; }
    const r = HK.parseBackup(await f.text(), today());
    if (!r.ok) { msg.textContent = r.error + '。'; return; }
    const items = HK.mergeDiff(state.items, r.items), shop = HK.mergeDiff(state.shopping, r.shopping);
    const before = Object.assign({}, state.settings), settingsChanged = Object.keys(r.settings).some(k => r.settings[k] !== before[k]);
    msg.textContent = HK.restoreText(items, shop, settingsChanged, r.skipped);
    if (!settingsChanged && ![items, shop].some(d => d.added.length || d.replaced.length)) return; // 沒變就不更新時間戳,避免蓋掉雲端
    const showSettings = () => { $('sDays').value = state.settings.reminderDays; $('sHour').value = state.settings.reminderHour; };
    state.items = items.list; state.shopping = shop.list; Object.assign(state.settings, r.settings);
    showSettings(); commit(); // 面板還開著:欄位要跟上,否則按「完成」會把舊值寫回去
    snack('已從備份還原', '復原', () => {
      state.items = HK.undoMerge(state.items, items); state.shopping = HK.undoMerge(state.shopping, shop);
      if (settingsChanged) { Object.assign(state.settings, before); showSettings(); }
      commit(); msg.textContent = '已復原，回到還原備份之前的內容。';
    }, UNDO_MS);
  };

  // 統計
  function showStats() {
    const s = HK.stats(state.items, today()), body = $('statBody'); body.textContent = '';
    if (!state.items.length) { body.append(el('p', 'note', '還沒有資料。新增物品、處理幾項之後，這裡會顯示浪費率與類別分佈。')); }
    else {
      const big = el('div', 'big');
      for (const [v, l] of [[String(s.activeCount), '待處理'], [String(s.doneCount), '已處理'], [s.wasteRate === null ? '—' : Math.round(s.wasteRate * 100) + '%', '浪費率']]) { const d = el('div'); d.append(el('b', '', v), el('span', '', l)); big.append(d); }
      body.append(big);
      body.append(el('p', 'note', s.doneCount ? `已處理的 ${s.doneCount} 項中，${s.used} 項是用完、${s.wasted} 項是浪費（過期才處理或壞掉丟掉）。` : '浪費率 = 過期才處理或壞掉丟掉的比例，處理過物品後才會出現。'));
      const est = state.items.filter(i => !i.done && i.estimated).length;
      if (est) { const b = el('button', 'estgo', `核對估算的到期日（${est} 項）`); b.type = 'button'; b.onclick = () => { lastFocus.delete($('statWrap')); $('statWrap').hidden = true; showEstimated(); const x = byKey('bn:estx'); if (x) x.focus(); }; body.append(b); }
      if (s.cleanDays !== null) body.append(el('p', 'note', s.cleanDays === 0 ? (s.lastWasted ? '今天有東西浪費掉了，明天重新累積無浪費的天數。' : '今天開始累積無浪費的天數。') : `已連續 ${s.cleanDays} 天沒有浪費${s.lastWasted ? '（自上次浪費起算）' : ''}，繼續保持！`));
      if (s.doneCount) {
        body.append(el('h2', '', '最近 4 週處理'));
        const wk = el('div', 'bars'), wmax = Math.max(1, ...s.weeks.map(w => w.used + w.wasted));
        for (const w of s.weeks) {
          const r = el('div', 'bar'), st = el('div', 'stack'), n = w.used + w.wasted;
          st.style.width = n ? Math.max(4, n / wmax * 100) + '%' : '0';
          if (w.used) { const u = el('i'); u.style.flex = String(w.used); st.append(u); }
          if (w.wasted) { const x = el('i', 'w'); x.style.flex = String(w.wasted); st.append(x); }
          const sw = el('div', 'stackwrap'); sw.append(st);
          r.append(el('span', '', w.weeksAgo ? w.weeksAgo + ' 週前' : '本週'), sw, el('em', '', String(n)));
          r.title = `吃完/用完 ${w.used} 項、浪費 ${w.wasted} 項`; wk.append(r);
        }
        wk.setAttribute('role', 'img'); wk.setAttribute('aria-label', '最近 4 週處理數量：' + s.weeks.map(w => (w.weeksAgo ? w.weeksAgo + ' 週前' : '本週') + ' ' + (w.used + w.wasted) + ' 項（浪費 ' + w.wasted + '\uff09').join('、'));
        body.append(wk);
        const lg = el('p', 'note legend'); lg.innerHTML = '<span class="dot"></span>用完 <span class="dot w"></span>浪費'; body.append(lg);
      }
      if (s.topWasted.length) {
        body.append(el('h2', '', '最常浪費'));
        const tw = el('div', 'bars names'), tmax = s.topWasted[0].count;
        for (const c of s.topWasted) { const r = el('div', 'bar'), i = el('i'); i.style.width = Math.max(4, c.count / tmax * 100) + '%'; i.style.background = 'var(--expired)'; r.append(el('span', '', c.name), i, el('em', '', String(c.count))); tw.append(r); }
        body.append(tw);
      }
      const up = HK.upcoming(state.items, today(), 14);
      if (up.days.some(d => d.count)) {
        body.append(el('h2', '', '未來 14 天到期'));
        const strip = el('div', 'upstrip'), um = Math.max(...up.days.map(d => d.count));
        strip.setAttribute('role', 'group'); /* 裡面有按鈕,用 img 會讓螢幕報讀看不到它們 */ strip.setAttribute('aria-label', '未來 14 天每日到期數：' + up.days.filter(d => d.count).map(d => `${HK.shortDay(d.date, today())} ${d.count} 項`).join('、'));
        up.days.forEach((d, k) => { const col = el(d.count ? 'button' : 'div', 'upcol' + (k === 0 ? ' today' : '')), b = el('i'); if (d.count) { col.type = 'button'; col.setAttribute('aria-label', `${HK.shortDay(d.date, today())} 到期 ${d.count} 項，點一下只看這天`); col.onclick = () => { dayFilter = d.date; lastFocus.delete($('statWrap')); $('statWrap').hidden = true; render(); const x = byKey('bn:dayx'); if (x) x.focus(); }; } b.style.height = d.count ? Math.max(8, d.count / um * 56) + 'px' : '2px'; b.title = `${HK.shortDay(d.date, today())}：${d.count} 項` + (d.names.length ? '\uff08' + d.names.slice(0, 5).join('、') + '\uff09' : ''); col.append(el('em', '', d.count ? String(d.count) : ''), b, el('span', '', String(+d.date.slice(8)))); strip.append(col); });
        body.append(strip);
        body.append(el('p', 'note', '數字是當天到期的件數，最左邊是今天，點一下可在清單只看那天。' + (up.overdue ? `另有 ${up.overdue} 項已過期。` : '')));
      }
      body.append(el('h2', '', '待處理的類別（依數量）'));
      if (s.categories.length) { const bars = el('div', 'bars'), max = s.categories[0].count; for (const c of s.categories) { const r = el('div', 'bar'), i = el('i'); i.style.width = Math.max(4, c.count / max * 100) + '%'; r.append(el('span', '', c.name), i, el('em', '', String(c.count))); bars.append(r); } body.append(bars); }
      else body.append(el('p', 'note', '目前沒有待處理的物品。'));
    }
    $('statWrap').hidden = false;
  }
  $('btnStats').onclick = showStats; $('statClose').onclick = () => { $('statWrap').hidden = true; };
  onBackdrop('statWrap', () => { $('statWrap').hidden = true; });

  // 對話框焦點管理:開啟時移入、Tab 不跳出、關閉時還原到原本的按鈕
  const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select,textarea,[tabindex]:not([tabindex="-1"])';
  const openWrap = () => [...document.querySelectorAll('.sheetwrap')].find(w => !w.hidden);
  const lastFocus = new Map();
  for (const w of document.querySelectorAll('.sheetwrap')) {
    new MutationObserver(() => {
      if (!w.hidden) {
        if (!lastFocus.has(w)) {
          // 從另一個面板開過來(放入清單、一次新增多項):記那個面板原本的來源,關閉時才回得去
          const from = document.activeElement, other = from.closest('.sheetwrap');
          lastFocus.set(w, (other && other !== w && other.hidden && lastFocus.get(other)) || from);
        }
        const sheet = w.querySelector('.sheet'); sheet.setAttribute('tabindex', '-1');
        setTimeout(() => { if (!w.hidden && !w.contains(document.activeElement)) { const f = [...sheet.querySelectorAll(FOCUSABLE)].filter(x => x.offsetParent !== null)[0]; (f || sheet).focus(); } }, 60);
      } else {
        let p = lastFocus.get(w); lastFocus.delete(w);
        if (p && !document.contains(p)) p = byKey(p.dataset.fk); // 儲存後清單重畫過:找同一顆的新按鈕
        if (!p && w.id === 'recipeWrap') p = $('banner').querySelector('button'); // 不能再用 Claude 時「想菜色」鈕已收掉
        if (p && p.focus) p.focus();
      }
    }).observe(w, { attributes: true, attributeFilter: ['hidden'] });
  }
  document.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return; const w = openWrap(); if (!w) return;
    const visible = root => [...root.querySelectorAll(FOCUSABLE)].filter(x => x.offsetParent !== null);
    const f = visible(w); if (!f.length) return;
    // 對話框開著時提示條(復原)也要 Tab 得到:接在對話框最後一個控制項之後
    const extra = $('snack').hidden ? [] : visible($('snack')), all = f.concat(extra);
    const i = all.indexOf(document.activeElement), last = all.length - 1;
    let to = null;
    if (i < 0) { if (!w.contains(document.activeElement)) to = 0; else if (e.shiftKey && document.activeElement.matches('.sheet')) to = last; }
    else if (extra.length && (i >= f.length || (i === f.length - 1 && !e.shiftKey) || (i === 0 && e.shiftKey))) to = (i + (e.shiftKey ? last : 1)) % all.length;
    else if (e.shiftKey && i === 0) to = last;
    else if (!e.shiftKey && i === last) to = 0;
    if (to !== null) { e.preventDefault(); all[to].focus(); }
  });
  // 中文輸入法選字中的 Esc 只是取消組字,不可關掉面板
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) { dismissForm(); $('shopWrap').hidden = true; dismissBulk(); if (!$('setWrap').hidden) $('sClose').click(); $('statWrap').hidden = true; if (!$('recipeWrap').hidden) closeRecipes(); } });
  // 桌機快捷鍵:/ 搜尋、n 新增(輸入中或對話框開著時不觸發)
  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target, typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
    if (typing || document.querySelector('.sheetwrap:not([hidden])')) return;
    if (e.key === '/' && state.items.length) { e.preventDefault(); $('search').focus(); }
    else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); openForm(null); }
  });
  let countTimer = null;
  $('search').addEventListener('input', e => {
    query = e.target.value; render();
    // 停下打字後才報筆數,免得每個字都插話
    clearTimeout(countTimer); countTimer = setTimeout(() => { if (!query.trim()) return; const n = HK.filterItems(state.items.filter(i => !i.done), currentFilters()).length, d = HK.filterItems(state.items.filter(i => i.done), { query, location: locFilter }).length; announce(`符合 ${n} 項${d ? `，已處理紀錄另有 ${d} 筆` : ''}`); }, 700);
  });
  // 頁面開著過夜:回到畫面或每分鐘檢查日期,換日就重算剩餘天數
  const refreshDay = () => { if (renderedDay !== today()) render(); };
  setInterval(refreshDay, 60000);
  // 切到背景前立刻上傳尚未送出的變更;連線恢復時重試失敗的上傳
  // 回到頁面或恢復連線:自動重試的次數歸零,馬上再試
  const comeBack = () => { if (failed || (cloudDoc && !listening && !gone)) { attempt = 0; retryCloud(); } };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { refreshDay(); comeBack(); } else if (dirty) { clearTimeout(timer); flush(); } });
  window.addEventListener('online', comeBack);
  window.__hk = { state: () => state, commit };
  probeLocal(); render(); initCloud(); initScan();
})();
