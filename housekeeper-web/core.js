// housekeeper 網頁版核心邏輯(無 DOM,可在 Node 測試)。
// 對應 iOS 版的 Item.swift:類別、位置、剩餘天數、狀態顏色。
(function () {
  const CATEGORIES = ['蔬菜', '水果', '肉類', '乳製品', '飲料', '調味料', '藥品', '保養品', '日用品', '其他'];
  const LOCATIONS = [
    { name: '冷藏', tempC: 4 }, { name: '冷凍', tempC: -18 }, { name: '常溫', tempC: null },
    { name: '櫃子', tempC: null }, { name: '藥箱', tempC: null },
  ];

  // 估算保存天數(包裝沒有標示時的粗略值,使用者可修改):[類別][位置] -> 天數,'*' 為預設
  const SHELF_DAYS = {
    蔬菜: { 冷藏: 5, 冷凍: 240, '*': 3 }, 水果: { 冷藏: 7, 冷凍: 240, '*': 4 },
    肉類: { 冷藏: 3, 冷凍: 90, '*': 1 }, 乳製品: { 冷藏: 7, 冷凍: 60, '*': 2 },
    飲料: { 冷藏: 14, '*': 180 }, 調味料: { 冷藏: 180, '*': 365 },
    藥品: { '*': 365 }, 保養品: { '*': 365 }, 日用品: { '*': 365 }, 其他: { 冷凍: 90, '*': 30 },
  };

  const pad = n => String(n).padStart(2, '0');
  const fmtDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; // 本地日期
  const todayStr = (now = new Date()) => fmtDate(now);

  function parseDay(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return null;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3]), d = new Date(t);
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? t : null;
  }
  function addDays(s, n) {
    const t = parseDay(s); if (t === null) return null;
    const d = new Date(t + n * 86400000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  function addMonths(s, n) {
    const t = parseDay(s); if (t === null) return null;
    const d = new Date(t), y = d.getUTCFullYear(), mo = d.getUTCMonth() + n, day = d.getUTCDate();
    const lastDay = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
    const r = new Date(Date.UTC(y, mo, Math.min(day, lastDay)));
    return `${r.getUTCFullYear()}-${pad(r.getUTCMonth() + 1)}-${pad(r.getUTCDate())}`;
  }

  // 距離到期還有幾天(今天到期 = 0,已過期為負)
  function daysLeft(expiry, today) {
    const a = parseDay(expiry), b = parseDay(today);
    return a === null || b === null ? null : Math.round((a - b) / 86400000);
  }

  // 狀態分級:expired 已過期、urgent 3 天內(含今天)、soon 7 天內、ok 安全
  function status(days) {
    if (days === null) return 'ok';
    return days < 0 ? 'expired' : days <= 3 ? 'urgent' : days <= 7 ? 'soon' : 'ok';
  }

  function suggestExpiry(category, location, purchase) {
    const t = SHELF_DAYS[category] || SHELF_DAYS['其他'];
    const days = t[location] !== undefined ? t[location] : t['*'];
    return { date: addDays(purchase, days), days };
  }

  // 開封後建議的保守保存天數(冷藏/常溫;冷凍與無明確規則的類別為 null)。僅供估算,以包裝標示為準。
  const OPENED_DAYS = { 乳製品: 5, 飲料: 7, 調味料: 90, 肉類: 2, 蔬菜: 3, 水果: 3, 藥品: 30, 保養品: 180 };
  // custom:該物品自訂的開封後天數(例如保久乳 7 天),優先於類別預設,且冷凍也適用
  const okOpenDays = v => { const n = Math.round(Number(v)); return v !== '' && v !== null && v !== undefined && n >= 1 && n <= 365 ? n : null; };
  function openedDays(category, location, custom) { return okOpenDays(custom) || (location === '冷凍' ? null : (OPENED_DAYS[category] || null)); }
  // 標示開封:到期日只會提前、不會延後;回傳 { item, changed, days } 或 null(不適用/已開封)
  function openItem(item, today) {
    const days = openedDays(item.category, item.location, item.openDays);
    if (!days || item.done || item.openedAt) return null;
    const cap = addDays(today, days), changed = cap < item.expiry;
    return { days, changed, item: Object.assign({}, item, { openedAt: today, expiryBeforeOpen: item.expiry, expiry: changed ? cap : item.expiry, estimated: changed ? true : item.estimated }) };
  }
  // 牛奶種類快速選項:鮮奶(冷藏、開封 5 天)、保久乳(預設冷藏、未開封也可常溫;開封後 7 天)。天數為保守估計,以包裝為準
  const MILK_TYPES = { 鮮奶: { location: '冷藏', shelf: 7, openDays: 5 }, 保久乳: { location: '冷藏', shelf: 180, openDays: 7 } };
  function milkPreset(type, purchase) {
    const m = MILK_TYPES[type]; if (!m) return null;
    return { name: type, category: '乳製品', location: m.location, openDays: m.openDays, expiry: addDays(purchase, m.shelf), estimated: true };
  }
  // 數量多於 1 時只開封其中 1 個:拆成「開封的 1 個」與「沒開的其餘」,其餘到期日不變。
  // splitFrom 讓「常買」統計不會把拆出來的那個算成又買一次。回傳 { opened, rest(數量 1 時為 null), changed, days } 或 null
  function openOne(item, today, id) {
    const r = openItem(item, today); if (!r) return null;
    if (!(item.quantity > 1)) return { opened: r.item, rest: null, changed: r.changed, days: r.days };
    return { opened: Object.assign(r.item, { id: id || newId(), quantity: 1, splitFrom: item.id }), rest: Object.assign({}, item, { quantity: item.quantity - 1 }), changed: r.changed, days: r.days };
  }
  function unopenItem(item) {
    if (!item.openedAt) return item;
    const r = Object.assign({}, item, { expiry: item.expiryBeforeOpen || item.expiry }); delete r.openedAt; delete r.expiryBeforeOpen; return r;
  }

  // 移到冷凍:保守的冷凍保存天數(僅供估算)。已過期、已處理、已開封、已在冷凍或不適用的類別回傳 null
  const FREEZE_DAYS = { 肉類: 90, 蔬菜: 120, 水果: 120, 乳製品: 30, 其他: 60 };
  // 品名看得出不適合直接冷凍:帶殼蛋與熟蛋、罐頭、乾貨零食、冷凍後會出水變質的生菜/瓜果/根莖與乳品甜點
  // (生菜、黃瓜、蘿蔔、芹菜、生高麗菜、熟馬鈴薯、熟蛋、酸奶油、卡士達、美乃滋:K-State Extension「Foods that Do Not Freeze Well」)
  const NO_FREEZE = /蛋(?![糕餅塔捲黃麵餃果])|罐頭|罐裝|泡麵|餅乾|洋芋片|零食|生菜|萵苣|沙拉|黃瓜|西瓜|芹菜|豆芽|(?<![胡紅])蘿蔔(?!糕)|高麗菜|馬鈴薯|優格|優酪|養樂多|乳酸|酸奶|布丁|鮮奶油|美乃滋|涼麵|茶碗蒸|豆花|愛玉|仙草|飼料|生魚片|油條|(?<![\d一二兩三四五六七八九十半])罐$/;
  const BREAD = /麵包|吐司|土司|貝果|饅頭|包子/;
  // 「其他」類什麼都有:只有冷藏中的(熟食、剩菜等)和麵包類才提供;肉與乳製品不在冷藏的多半是耐放包裝品,也不提供
  function canFreeze(item) {
    const name = String(item.name || ''), at = item.location;
    if (!FREEZE_DAYS[item.category] || at === '冷凍' || at === '藥箱' || NO_FREEZE.test(name)) return false;
    if (item.category === '其他') return at === '冷藏' || BREAD.test(name);
    return !['肉類', '乳製品'].includes(item.category) || at === '冷藏';
  }
  function freezeItem(item, today) {
    const days = FREEZE_DAYS[item.category];
    if (!canFreeze(item) || item.done || item.openedAt || daysLeft(item.expiry, today) < 0) return null;
    const expiry = addDays(today, days);
    return { days, item: Object.assign({}, item, { location: '冷凍', tempC: -18, expiryBeforeFreeze: item.expiry, locationBeforeFreeze: item.location, tempCBeforeFreeze: item.tempC, expiry: expiry > item.expiry ? expiry : item.expiry, estimated: true }) };
  }
  function unfreezeItem(item) {
    if (!item.locationBeforeFreeze) return item;
    const r = Object.assign({}, item, { location: item.locationBeforeFreeze, tempC: item.tempCBeforeFreeze === undefined ? null : item.tempCBeforeFreeze, expiry: item.expiryBeforeFreeze || item.expiry });
    // 冷凍期間才開封的:放回原位置後仍是開封過的,開封天數照算,「復原開封」要回到冷凍前的到期日(不是冷凍的長天數)
    if (r.openedAt) {
      const days = openedDays(r.category, r.location, r.openDays), cap = days ? addDays(r.openedAt, days) : item.expiry;
      r.expiryBeforeOpen = r.expiry;
      if (cap < r.expiry) r.expiry = cap;
    }
    delete r.locationBeforeFreeze; delete r.expiryBeforeFreeze; delete r.tempCBeforeFreeze; return r;
  }

  // 冷凍到冷凍前的到期日都過了才拿出來:是要解凍來吃,不是按錯。照舊日期會立刻顯示過期,改用解凍估算(同編輯表單改位置)。
  // 回傳 { item, days };日期還沒過(單純復原)或不適用回傳 null
  function thawItem(item, today) {
    const back = item.locationBeforeFreeze, before = item.expiryBeforeFreeze;
    if (!back || !before || item.done || daysLeft(before, today) >= 0) return null;
    const next = Object.assign({}, item, { location: back, tempC: item.tempCBeforeFreeze === undefined ? null : item.tempCBeforeFreeze });
    delete next.locationBeforeFreeze; delete next.expiryBeforeFreeze; delete next.tempCBeforeFreeze;
    if (!thawCap(item, next, today)) return null;
    const r = applyEdit(item, next, today);
    return { item: r, days: THAW_DAYS[r.category] };
  }

  // 一鍵冷凍:未過期、距今 within 天內到期且可冷凍的物品。回傳 { items, changed(原始快照) }
  function freezeSoon(items, today, within = 2) {
    const changed = [], out = items.map(i => {
      // 解凍過的不用一鍵冷凍:剛按完「解凍」橫幅又建議凍回去很怪,再冷凍也會掉品質(仍可在表單裡手動冷凍)
      if (i.done || i.thawedAt || daysLeft(i.expiry, today) > within) return i;
      const r = freezeItem(i, today); if (!r) return i;
      changed.push(i); return r.item;
    });
    return { items: out, changed };
  }

  // 一鍵冷凍後的提示:列出品名,使用者才知道要把哪幾樣實際拿去冷凍
  function freezeText(changed) {
    const names = changed.slice(0, 3).map(i => `「${i.name}」`).join('、');
    return `已移到冷凍：${names}${changed.length > 3 ? ` 等 ${changed.length} 項` : ''}（到期日為估算）`;
  }

  // 讀入本機/雲端資料時的防呆:丟掉壞掉的項目(非物件、缺名稱或日期無效),避免整頁畫面壞掉
  function cleanState(s) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.items)) return null;
    const ok = i => i && typeof i === 'object' && typeof i.id === 'string' && typeof i.name === 'string' && i.name && parseDay(i.expiry) !== null;
    const items = s.items.filter(ok).map(i => Object.assign({ quantity: 1, category: '其他', location: '冷藏', done: false }, i));
    return { state: Object.assign({}, s, { items, shopping: Array.isArray(s.shopping) ? s.shopping.filter(x => x && typeof x === 'object' && typeof x.name === 'string') : [] }), dropped: s.items.length - items.length };
  }
  function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  // 驗證並正規化表單資料;回傳 { item, errors }
  function makeItem(f, today, id) {
    const errors = [];
    const name = String(f.name || '').trim();
    if (!name) errors.push('請輸入物品名稱');
    if (name.length > 40) errors.push('名稱最多 40 字');
    const qty = Math.round(Number(f.quantity));
    if (!(qty >= 1 && qty <= 99)) errors.push('數量需介於 1 到 99');
    if (parseDay(f.expiry) === null) errors.push('請填寫有效的到期日');
    const purchase = f.purchase || today;
    if (parseDay(purchase) === null) errors.push('購買日格式錯誤');
    if (f.mfg && parseDay(f.mfg) === null) errors.push('製造日期格式錯誤');
    if (f.mfg && parseDay(f.expiry) !== null && parseDay(f.mfg) > parseDay(f.expiry)) errors.push('製造日期不能晚於到期日');
    let temp = f.tempC === '' || f.tempC === null || f.tempC === undefined ? null : Number(f.tempC);
    if (temp !== null && !(temp >= -50 && temp <= 60)) errors.push('存放溫度需介於 -50 到 60 °C');
    if (errors.length) return { item: null, errors };
    return {
      errors, item: {
        id: id || newId(), name, category: CATEGORIES.includes(f.category) ? f.category : '其他',
        location: LOCATIONS.some(l => l.name === f.location) ? f.location : '冷藏', quantity: qty,
        mfg: f.mfg || null, expiry: f.expiry, estimated: !!f.estimated, purchase, tempC: temp,
        notes: String(f.notes || '').slice(0, 300), openDays: okOpenDays(f.openDays), openedAt: parseDay(f.openedAt) !== null ? f.openedAt : null, expiryBeforeOpen: parseDay(f.expiryBeforeOpen) !== null ? f.expiryBeforeOpen : null, done: false, doneAt: null, createdAt: Date.now(),
        // 表單沒有這一欄:沒帶就不放這個鍵,applyEdit 才會沿用舊值
        ...(parseDay(f.thawedAt) !== null ? { thawedAt: f.thawedAt } : {}),
      },
    };
  }

  // 從冷凍移到冷藏/常溫(解凍)後的保守天數;只列食品類別。肉類取「解凍後 1–2 天內用完」的下限
  // (University of Illinois Extension:https://extension.illinois.edu/meat-safety/thawing),其餘是常識性保守估計
  const THAW_DAYS = { 肉類: 1, 蔬菜: 3, 水果: 3, 乳製品: 3, 其他: 2 };
  // 使用者在編輯表單把冷凍品改放別處、又沒自己改到期日時,到期日最晚到哪天;不適用回傳 null
  function thawCap(old, next, today) {
    if (!today || old.done || old.location !== '冷凍' || !['冷藏', '常溫'].includes(next.location) || next.expiry !== old.expiry) return null;
    return THAW_DAYS[next.category] ? addDays(today, THAW_DAYS[next.category]) : null;
  }

  // 編輯表單儲存:next 是 makeItem 的結果。處理狀態與建立時間沿用舊的;
  // 位置或到期日有改才放棄「復原冷凍」;開封中的物品若手動改了到期日,「復原開封」不可蓋掉新日期
  // 開封中沒改到期日、但改了「開封後幾天」或類別:從開封日重算到期日,但不超過開封前的到期日。
  // 新類別沒有開封規則(例如「其他」)就維持原日期,不把到期日往後延
  function applyEdit(old, next, today) {
    const r = Object.assign({}, old, next, { done: old.done, doneAt: old.doneAt, createdAt: old.createdAt });
    if (next.location !== old.location || next.expiry !== old.expiry) { delete r.locationBeforeFreeze; delete r.expiryBeforeFreeze; delete r.tempCBeforeFreeze; }
    // 移出冷凍時自己把日期改短到一週內,也是解凍(剛買進來當天的修改多半是選錯位置,不算)
    if (!old.done && old.location === '冷凍' && ['冷藏', '常溫'].includes(next.location) && THAW_DAYS[next.category]
      && today && old.purchase < today && next.expiry < old.expiry && next.expiry <= addDays(today, 7)) r.thawedAt = today;
    const thaw = thawCap(old, next, today);
    if (thaw) {
      r.thawedAt = today;
      // 冷凍期間開封的:凍著的時候開封天數不走,從解凍當天起算(從開封日算會一解凍就顯示過期)
      const days = r.openedAt ? openedDays(r.category, r.location, r.openDays) : null, opened = days ? addDays(today, days) : thaw;
      const cap = opened < thaw ? opened : thaw;
      if (r.openedAt && !(r.expiryBeforeOpen && r.expiryBeforeOpen < thaw)) r.expiryBeforeOpen = thaw < r.expiry ? thaw : r.expiry; // 「復原開封」不可回到冷凍的長天數
      if (cap < r.expiry) { r.expiry = cap; r.estimated = true; }
    }
    else if (r.openedAt && next.expiry !== old.expiry) r.expiryBeforeOpen = next.expiry;
    else if (r.openedAt && !old.done) {
      const days = openedDays(r.category, r.location, r.openDays);
      const recount = okOpenDays(next.openDays) !== okOpenDays(old.openDays) || (!!days && next.category !== old.category && days !== openedDays(old.category, r.location, r.openDays));
      if (!recount) return r;
      const base = r.expiryBeforeOpen || old.expiry, cap = days ? addDays(r.openedAt, days) : base;
      r.expiryBeforeOpen = base; r.expiry = cap < base ? cap : base;
      if (cap < base) r.estimated = true;
    }
    return r;
  }

  // 編輯表單開著的期間,同一項可能被別台裝置或另一個分頁改過:使用者沒動的欄位沿用目前的值,
  // 才不會用開表單時的舊內容蓋回去。opened:開表單當下的 makeItem 結果;next:儲存時的;current:目前的物品。
  // 互相牽動的欄位(位置與溫度、到期日與估算標記)有一個改過就整組用表單的
  const FORM_GROUPS = [['name'], ['category'], ['quantity'], ['location', 'tempC'], ['purchase'], ['mfg'], ['expiry', 'estimated'], ['notes'], ['openDays']];
  function keepUntouched(opened, next, current) {
    const r = Object.assign({}, next);
    if (!opened) return r;
    for (const g of FORM_GROUPS) if (g.every(k => next[k] === opened[k])) for (const k of g) if (current[k] !== undefined) r[k] = current[k];
    return r;
  }

  const sortByExpiry = items => [...items].sort((a, b) => (a.expiry < b.expiry ? -1 : a.expiry > b.expiry ? 1 : a.name.localeCompare(b.name)));

  const SORTS = { expiry: '到期日', name: '名稱', added: '最近新增' };
  function sortItems(items, mode) {
    if (mode === 'name') return [...items].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant') || (a.expiry < b.expiry ? -1 : a.expiry > b.expiry ? 1 : 0));
    if (mode === 'added') return [...items].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || a.name.localeCompare(b.name));
    return sortByExpiry(items);
  }

  function filterItems(items, { location = '', query = '', status: st = '', today: t = null, expiry = '', estimated = false } = {}) {
    // 空格分開的多個詞要全部符合(「冷凍 雞」);位置名稱也可以直接打
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = i => { const hay = [i.name, i.category, i.location, i.notes || ''].map(v => String(v || '').toLowerCase()); return words.every(w => hay.some(h => h.includes(w))); };
    return items.filter(i => (!location || i.location === location) && (!st || !t || status(daysLeft(i.expiry, t)) === st) && (!expiry || i.expiry === expiry) && (!estimated || !!i.estimated) && hit(i));
  }

  function summarize(items, today) {
    const s = { expired: 0, urgent: 0, soon: 0, ok: 0 };
    for (const i of items) if (!i.done) s[status(daysLeft(i.expiry, today))]++;
    return s;
  }

  // 分頁標題:已過期 + 快到期(urgent)的數量放在前面,例如「(3) housekeeper」;0 項時維持原名
  function titleFor(s, base = 'housekeeper') { const n = (s.expired || 0) + (s.urgent || 0); return n > 0 ? `(${n > 99 ? '99+' : n}) ${base}` : base; }


  // ---- 已處理紀錄:依處理時間新到舊排序(無 doneAt 者排後面、依到期日新到舊);清除 N 天前的舊紀錄 ----
  function sortDone(items) {
    return items.slice().sort((a, b) => {
      const x = Number.isFinite(a.doneAt) ? a.doneAt : -Infinity, y = Number.isFinite(b.doneAt) ? b.doneAt : -Infinity;
      if (x !== y) return y - x;
      return String(b.expiry).localeCompare(String(a.expiry));
    });
  }
  // 只清有 doneAt 且早於 today 往前 days 天的已處理項目;沒有 doneAt 的舊資料與未處理者一律保留
  function pruneDone(items, days, today) {
    const cutoff = parseDay(addDays(today, -days)); const kept = [], removed = [];
    for (const i of items) {
      const old = i.done && Number.isFinite(i.doneAt) && parseDay(todayStr(new Date(i.doneAt))) < cutoff;
      (old ? removed : kept).push(i);
    }
    return { kept, removed };
  }

  // 兩邊狀態合併:updatedAt 較新者勝(用於本機與雲端同步)
  function pickNewer(local, remote) {
    if (!remote) return local;
    if (!local) return remote;
    return (remote.updatedAt || 0) > (local.updatedAt || 0) ? remote : local;
  }

  // 收到雲端資料時該做什麼:'adopt' 採用雲端、'push' 把本機較新的資料補傳、'keep' 不動
  // 本機是空的、雲端有資料時不自動覆蓋(新裝置可能只動過設定),寧可保守
  function syncAction(local, remote) {
    const size = s => ((s && s.items) || []).length + ((s && s.shopping) || []).length;
    if (!remote) return local && local.updatedAt ? 'push' : 'keep';
    const r = remote.updatedAt || 0, l = (local && local.updatedAt) || 0;
    if (r > l) return cleanState(remote) ? 'adopt' : 'keep';
    return l > r && (size(local) || !size(remote)) ? 'push' : 'keep';
  }
  // 內容比較:不看 updatedAt 與欄位順序(雲端存取後順序可能不同)
  const stable = v => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',')}}` : JSON.stringify(v));
  const SETTINGS = { reminderDays: 3, reminderHour: 9 };
  const content = s => {
    const c = cleanState(s) || { state: { items: [], shopping: [] } };
    const byId = a => [...a].sort((x, y) => (String(x.id) < String(y.id) ? -1 : 1));
    return Object.assign({}, c.state, { items: byId(c.state.items), shopping: byId(c.state.shopping), settings: Object.assign({}, SETTINGS, c.state.settings), updatedAt: 0 });
  };
  const sameContent = (a, b) => stable(content(a)) === stable(content(b));

  // 兩台裝置都改過:以上次同步的內容(base)為準,逐項合併。只有一邊改的用那一邊;一邊刪、另一邊沒動就刪;
  // 一邊刪、另一邊有改就保留;兩邊都改同一項,取整包 updatedAt 較新的那邊。沒有 base 時等於聯集(寧可多留不可遺失)
  function mergeStates(base, local, remote) {
    const l = cleanState(local).state, r = cleanState(remote).state, b = (base && cleanState(base)) ? cleanState(base).state : null;
    const localWins = (l.updatedAt || 0) >= (r.updatedAt || 0);
    const pick = (was, mine, theirs) => {
      if (stable(mine) === stable(theirs)) return mine;
      if (was !== undefined && stable(mine) === stable(was)) return theirs;
      if (was !== undefined && stable(theirs) === stable(was)) return mine;
      if (mine === undefined) return theirs;
      if (theirs === undefined) return mine;
      return localWins ? mine : theirs;
    };
    const list = key => {
      const map = a => new Map((a || []).map(x => [x.id, x]));
      const bm = map(b && b[key]), lm = map(l[key]), rm = map(r[key]);
      return [...new Set([...rm.keys(), ...lm.keys()])].map(id => pick(bm.get(id), lm.get(id), rm.get(id))).filter(x => x !== undefined);
    };
    const settings = {}, bs = Object.assign({}, SETTINGS, b && b.settings), ls = Object.assign({}, SETTINGS, l.settings), rs = Object.assign({}, SETTINGS, r.settings);
    for (const k of Object.keys(Object.assign({}, rs, ls))) settings[k] = pick(bs[k], ls[k], rs[k]);
    const rest = localWins ? Object.assign({}, r, l) : Object.assign({}, l, r);
    return Object.assign(rest, { items: list('items'), shopping: list('shopping'), settings, updatedAt: Math.max(l.updatedAt || 0, r.updatedAt || 0) + 1 });
  }

  // 讀到雲端內容後的決定。base 是這台裝置上次確認與雲端一致的內容(沒有就是 null);
  // edited 表示本次開頁在讀到雲端前就改過資料。回傳 action:'same'|'keep'|'adopt'|'push'|'merge'
  function syncPlan(base, local, remote, edited = false) {
    if (!remote || !cleanState(remote)) return { action: syncAction(local, remote) };
    if (sameContent(local, remote)) return { action: 'same' };
    if (base) {
      if (sameContent(local, base)) return { action: 'adopt', state: cleanState(remote).state };
      if (sameContent(remote, base)) return { action: 'push' };
      return { action: 'merge', state: mergeStates(base, local, remote) };
    }
    // 沒同步紀錄(新裝置或剛更新版本):本機沒動過且雲端較新才整包採用,其他情況取聯集
    if (!edited && (!(local && local.updatedAt) || (remote.updatedAt || 0) > local.updatedAt)) return { action: 'adopt', state: cleanState(remote).state };
    return { action: 'merge', state: mergeStates(null, local, remote) };
  }
  // 本機修改的時間戳一定比目前的大,裝置時鐘落後時才不會被當成舊資料
  const nextStamp = (prev, now = Date.now()) => Math.max(now, (prev || 0) + 1);

  // 採用雲端資料,但同 id 的物件沿用原本那一個(就地更新),讓開著的表單與「復原」鈕仍指向清單裡的物品
  function adoptState(current, incoming) {
    const reuse = (olds, news) => {
      const m = new Map((olds || []).map(x => [x.id, x]));
      return (news || []).map(n => {
        const o = m.get(n.id); if (!o) return n;
        m.delete(n.id); for (const k of Object.keys(o)) delete o[k];
        return Object.assign(o, n);
      });
    };
    return Object.assign({}, incoming, { items: reuse(current.items, incoming.items), shopping: reuse(current.shopping, incoming.shopping) });
  }

  // 同一裝置開了兩個分頁:另一個分頁寫入 localStorage 的原始字串比目前新才採用,否則回傳 null
  function fromOtherTab(current, raw) {
    let s; try { s = JSON.parse(raw); } catch (e) { return null; }
    const c = cleanState(s);
    return c && (c.state.updatedAt || 0) > ((current && current.updatedAt) || 0) ? adoptState(current, c.state) : null;
  }

  // 設定欄位的「提前幾天提醒」:空白或超出 0~60 時維持原值(空白字串轉數字是 0,不可直接用)
  function reminderDaysFrom(value, fallback) {
    const n = String(value).trim() === '' ? NaN : Math.round(Number(value));
    return n >= 0 && n <= 60 ? n : fallback;
  }

  // ---- 存檔失敗的說明:Artifact 的 downloads 能力以 code 區分原因 ----
  function saveErrorText(code, name = '') {
    if (code === 'declined') return '已取消，沒有儲存。';
    if (code === 'rate_limited') return '沒有儲存：請先處理跳出的儲存視窗，或稍等一下再試。';
    if (code === 'rejected_extension' || code === 'extension_not_enabled') return /\.ics$/.test(name)
      ? '這個頁面不能下載行事曆檔（.ics）。打開本頁時上方仍會提醒，也可以用下面的「複製清單」貼到行事曆或備忘錄。'
      : '沒有儲存：這個頁面不開放下載這種檔案。';
    if (['unavailable', 'host_unavailable', 'not_granted', 'capability_disabled', 'capability_removed', 'transform_error'].includes(code)) return '沒有儲存：這裡無法下載檔案，請改用瀏覽器開啟本頁再試。';
    return '沒有儲存成功，請再試一次。';
  }

  // ---- 雲端容量:整份清單存成一個 db 文件,上限 256 KiB;快滿時提醒清舊紀錄 ----
  const CLOUD_LIMIT = 256 * 1024;
  const cloudBytes = state => new TextEncoder().encode(JSON.stringify(state)).length;
  const cloudLevel = bytes => (bytes > CLOUD_LIMIT ? 'over' : bytes > CLOUD_LIMIT * 0.8 ? 'near' : 'ok');
  function syncText(ok, bytes, retrying = false) {
    const level = cloudLevel(bytes);
    if (ok) return level === 'ok' ? '已同步到雲端' : '已同步到雲端，但容量快滿了：建議備份後清除舊的「已處理」紀錄';
    if (level === 'over') return '資料太多，雲端存不下（仍保存在這個裝置）：請備份後清除舊的「已處理」紀錄';
    return '雲端同步失敗，資料仍保存在這個裝置' + (retrying ? '，稍後自動重試' : '');
  }
  // 瀏覽器存不了(封鎖網站資料、空間滿)時,不能再說「已儲存在這個裝置」;雲端確認收到的訊息照舊
  const statusText = (msg, localOk) => (localOk || msg.startsWith('已同步到雲端') ? msg : '這個裝置存不了資料，關掉頁面可能遺失：請到「設定」匯出備份');
  // 雲端失敗後隔多久自動再試(毫秒);null 表示不排程。依 db 的錯誤碼:寫法/容量/權限問題重試也不會成功,
  // 其他(含未知代碼)視為暫時性;連續失敗拉長間隔,試完後等使用者回到頁面或恢復連線
  const SYNC_FINAL = ['invalid_argument', 'transform_error', 'quota_exceeded', 'revoked', 'not_granted', 'capability_disabled', 'capability_removed'];
  const SYNC_WAITS = [3000, 30000, 120000, 300000];
  function syncRetryDelay(code, attempt, jitter = Math.random()) {
    if (SYNC_FINAL.includes(code) || !(attempt >= 0 && attempt < SYNC_WAITS.length)) return null;
    return SYNC_WAITS[attempt] + Math.round(jitter * 2000);
  }

  // ---- iCalendar 匯出:每個未處理物品一個全天事件 + 提前提醒 ----
  const icsEscape = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  function fold(line) {
    const enc = new TextEncoder(); let out = '', cur = '', bytes = 0, first = true;
    for (const ch of line) {
      const n = enc.encode(ch).length, limit = first ? 73 : 72;
      if (bytes + n > limit) { out += cur + '\r\n '; cur = ''; bytes = 0; first = false; }
      cur += ch; bytes += n;
    }
    return out + cur;
  }
  function toICS(items, { reminderDays = 3, reminderHour = 9, now = new Date() } = {}) {
    const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`;
    const minutes = reminderDays * 1440 - reminderHour * 60; // 事件從 00:00 開始,提醒落在「前 n 天的 H 點」
    const trigger = minutes > 0 ? `-PT${minutes}M` : `PT${-minutes}M`;
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//housekeeper//TW//', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
    for (const i of items) {
      if (i.done || parseDay(i.expiry) === null) continue;
      const d = i.expiry.replace(/-/g, ''), e = addDays(i.expiry, 1).replace(/-/g, '');
      lines.push('BEGIN:VEVENT', `UID:${i.id}@housekeeper`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${e}`,
        `SUMMARY:${icsEscape(`${i.name} 到期`)}`,
        `DESCRIPTION:${icsEscape(`${i.category}・${i.location}・數量 ${i.quantity}${i.notes ? '\n' + i.notes : ''}`)}`,
        'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(`${i.name} 即將到期`)}`, `TRIGGER:${trigger}`, 'END:VALARM', 'END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.map(fold).join('\r\n') + '\r\n';
  }

  // ---- 統計:處理結果以「處理當下是否已過期」判定(過期才吃完/丟掉 = 浪費;使用者按「丟掉」的未過期物品也算)----
  function stats(items, today) {
    const active = items.filter(i => !i.done), done = items.filter(i => i.done);
    const wasted = done.filter(i => i.outcome === 'wasted').length;
    const byCategory = {};
    for (const i of active) byCategory[i.category] = (byCategory[i.category] || 0) + (i.quantity || 1);
    const cats = Object.entries(byCategory).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    // 最常浪費的品項(同名合併,忽略大小寫,至多 5 筆)
    const wm = new Map();
    for (const i of done.filter(x => x.outcome === 'wasted')) { const k = String(i.name).trim().toLowerCase(), e = wm.get(k) || { name: String(i.name).trim(), count: 0 }; e.count++; wm.set(k, e); }
    const topWasted = [...wm.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 5);
    // 最近 4 週(含本週,每週 7 天,以處理時間 doneAt 換算成台灣當地日期的天數差)
    const weeks = [0, 1, 2, 3].map(n => ({ weeksAgo: 3 - n, used: 0, wasted: 0 }));
    for (const i of done) {
      if (!Number.isFinite(i.doneAt)) continue;
      const ago = daysLeft(todayStr(new Date(i.doneAt)), today) * -1, w = Math.floor(ago / 7);
      if (ago < 0 || w > 3) continue;
      weeks[3 - w][i.outcome === 'wasted' ? 'wasted' : 'used']++;
    }
    // 連續幾天沒有浪費:自最近一次 wasted 的處理日起算;從沒浪費過則自最早一筆處理日起算(無處理紀錄 → null)
    const dayOf = i => todayStr(new Date(i.doneAt));
    const stamped = done.filter(i => Number.isFinite(i.doneAt));
    let cleanDays = null;
    if (stamped.length) {
      const bad = stamped.filter(i => i.outcome === 'wasted').map(dayOf).sort().pop();
      const first = stamped.map(dayOf).sort()[0];
      cleanDays = Math.max(0, daysLeft(bad || first, today) * -1);
    }
    return { cleanDays, lastWasted: stamped.some(i => i.outcome === 'wasted'), topWasted, weeks, activeCount: active.length, doneCount: done.length, wasted, used: done.length - wasted,
      wasteRate: done.length ? wasted / done.length : null, categories: cats,
      expiredNow: active.filter(i => daysLeft(i.expiry, today) < 0).length };
  }

  // 提醒橫幅文字:expired 已過期筆數、soon 在提醒天數內(未過期)筆數;沒有要提醒的回傳空字串
  // 「12/3」;跨年份才帶年
  function shortDay(day, today) {
    const [y, m, d] = String(day).split('-').map(Number);
    return `${String(day).slice(0, 4) === String(today).slice(0, 4) ? '' : y + '/'}${m}/${d}`;
  }

  function bannerText(expired, soon, days) {
    const within = days > 0 ? `在 ${days} 天內到期` : '今天到期';
    if (expired) return `有 ${expired} 項已過期${soon ? `，另有 ${soon} 項快到期` : ''}，請盡快處理`;
    return soon ? `有 ${soon} 項${within}` : '';
  }
  // 已處理列的說明:何時處理、算不算浪費(與統計同口徑:沒有 outcome 的舊資料算用完)
  function doneNote(item, today) {
    const what = item.outcome === 'wasted' ? (tossedEarly(item) ? '丟掉' : '過期才處理') : '用完';
    if (!Number.isFinite(item.doneAt)) return what;
    const [y, m, d] = todayStr(new Date(item.doneAt)).split('-').map(Number);
    return `${y === Number(String(today).slice(0, 4)) ? '' : y + '/'}${m}/${d} ${what}`;
  }

  // ---- 購物清單:吃完的物品可加入補貨;未買的同名項目合併數量 ----
  function makeShopItem(f, id, now = Date.now()) {
    const name = String(f.name || '').trim().slice(0, 40);
    if (!name) return null;
    const qty = Math.round(Number(f.quantity));
    return Object.assign({ id: id || newId(), name, category: CATEGORIES.includes(f.category) ? f.category : '其他',
      location: LOCATIONS.some(l => l.name === f.location) ? f.location : '冷藏',
      quantity: qty >= 1 && qty <= 99 ? qty : 1, bought: !!f.bought, addedAt: Number.isFinite(f.addedAt) ? f.addedAt : now },
      // placed:位置是使用者自己打的,清單上要顯示,放入清單時照它估到期日
      f.placed && LOCATIONS.some(l => l.name === f.location) ? { placed: true } : null);
  }
  // 貼上來的清單:去掉自己分享出去的標題與類別行、勾選框與項目符號、價格,只留品名那部分
  const PRICE = /(?:NT)?[$＄]\s?\d+(?:,\d{3})*(?:\.\d+)?|[ \t]+\d{1,5}[ \t]*元(?=[ \t]*(?:[,，、;；\r\n]|$))/g;
  const LIST_MARK = /^\s*(?:(?:[-*•・]\s*)?(?:\[[ xX✓✔]?\]|[□▢☐☑☒✅✓✔]️?)|・)\s*/;
  const LIST_TITLE = /^\s*【[^】]*清單】\s*$/;
  // 分享出去的「快到期清單」每一列(expiringText 的格式):品名、數量、位置、到期日、是否估算
  const SHARED_ROW = /^\s*・\s*(.+?)(?:\s*[\u00d7x](\d{1,2}))?\s*[(\uff08](冷藏|冷凍|常溫|櫃子|藥箱)[,\uff0c]\s*(\d{4}-\d{2}-\d{2})(\s*估算)?[,\uff0c]\s*(?:過期 ?\d+ ?天|今天到期|\d+ ?天後到期)[)\uff09]\s*$/;
  // 照存放位置分段寫的清單:單獨一行「冷凍」「【冷藏】」或行首「冰箱:」是位置,不是品名。
  // 記成 \u0001位置\u0001 的記號(位置空白=段落結束);單獨一行的位置詞,後面沒有東西就仍當品名(可能是要買冰箱)
  const PLACE = '(冷藏室|冷凍庫|冷凍室|冷藏|冷凍|冰箱|常溫|櫥櫃|櫃子|藥櫃|藥箱)\u5340?';
  const PLACE_HEAD = new RegExp(`^\\s*(?:[\\u3010\\[(\\uff08]\\s*${PLACE}\\s*[\\u3011\\])\\uff09]\\s*[:\\uff1a]?|${PLACE}\\s*([:\\uff1a])?)\\s*$`);
  const PLACE_LEAD = new RegExp(`^\\s*(?:\\u3010\\s*${PLACE}\\s*\\u3011\\s*[:\\uff1a]?|${PLACE}\\s*[:\\uff1a]|(冷藏室|冷凍庫|冷凍室|冷藏|冷凍|常溫)\\s*[,\\uff0c\\u3001;\\uff1b])\\s*(?=\\S)`);
  const PLACE_MARK = /^\u0001([^\u0001]*)\u0001(.*)$/;
  function markPlaces(lines) {
    let open = false, used = false;
    return lines.map((line, i) => {
      const head = PLACE_HEAD.exec(line);
      if (head && (!/^\s*[^:\uff1a\u3010\[(\uff08]+$/.test(line) || (lines[i + 1] || '').trim())) { open = true; used = false; return `\u0001${head[1] || head[2]}\u0001`; }
      const lead = PLACE_LEAD.exec(line);
      if (lead) { used = true; return `\u0001${lead[1] || lead[2] || lead[3]}\u0001${line.slice(lead[0].length)}`; }
      if (line.trim()) { used = true; return line; }
      if (open && used) { open = false; return '\u0001\u0001'; }
      return line;
    });
  }
  // 自己分享出去的列,品名結尾像數量(「雞蛋10入」「衛生紙(12包)」)時補上 x1,貼回來才不會被當成買了 10 個
  const looksCounted = name => normalizeCount(name) !== name || /[x×*X]\s*\d{1,4}$/.test(name) || /\d\s*(?:個|瓶|包|盒|顆|條|片|袋|罐|杯|箱|組|入|把|支|根|串|束|塊)?$/.test(name) && !/[A-Za-z]\d+$/.test(name);
  const keepName = (name, qty) => (qty ? `${name} x${qty}` : looksCounted(name) ? `${name} x1` : name);
  // full:保留到期日與位置(一次新增用);否則只留品名與數量(購物清單用)
  const sharedRow = (line, full) => line.replace(SHARED_ROW, (_, name, qty, loc, date, est) => `${keepName(name, qty)}${full ? ` ${date}${est ? ' \u4f30\u7b97' : ''} @${loc}` : ''}`);
  // 分享的購物清單列「□ 品名 ×2 @冷凍」
  const SHOP_ROW = /^(.+?)(?:\s*\u00d7(\d{1,2}))?(\s+@(?:冷藏|冷凍|常溫|櫃子|藥箱))?\s*$/;
  function listLines(text, full = false) {
    const lines = String(text || '').split(/\r\n|\r|\n/);
    // 類別行只在看得出是分享出去的清單時才略過,手打的「飲料」仍算一項
    const shared = lines.some(l => /^\s*(?:【購物清單】|□)/.test(l));
    // 標題和「□」都在,才確定是這個 App 分享的格式(別人手打的勾選清單仍照一般規則讀數量)
    const ours = lines.some(l => /^\s*【購物清單】\s*$/.test(l));
    return lines.filter(l => !LIST_TITLE.test(l) && !(shared && CATEGORIES.includes(l.trim())))
      .map(l => {
        if (SHARED_ROW.test(l)) return sharedRow(l, full);
        const bare = l.replace(LIST_MARK, '').replace(PRICE, '');
        return ours && /^\s*□/.test(l) ? bare.replace(SHOP_ROW, (_, name, qty, loc) => keepName(name, qty) + (loc || '')) : bare;
      });
  }
  // 單行輸入框貼多行文字時瀏覽器會把換行吃掉、黏成一串:先整理成用頓號分隔的一行
  function pasteToLine(text) {
    return markPlaces(listLines(text)).map(l => l.replace(PLACE_MARK, '$2').replace(/^\s*(?:\d{1,2}[、．）]|\d{1,2}[.)](?=\s))(?!\d)/, '').trim()).filter(Boolean).join('、');
  }

  // 「鮮奶2瓶 蛋一盒」:只用空格隔開時,每一段都是「品名+數量」才分項;有一段不是就整行不動
  const COUNT_END = new RegExp('(?:(?<![\\d十])(?:\\d{1,2}|[一二兩三四五六七八九十]{1,3})\\s*(?:個|瓶|包|盒|顆|條|片|袋|罐|杯|箱|組|入|把|支|根|串|束|塊)|\\s*[x×*X]\\s?\\d{1,2})(?=\\s+|$)', 'g');
  function splitCounted(line) {
    const tail = new RegExp(`\\s+(?:[@\uff20]\\s*)?(?:${LOC_WORD})$`).exec(line);
    const body = tail ? line.slice(0, tail.index) : line, out = []; let from = 0;
    // 「2瓶鮮奶 1盒蛋」「鮮奶2瓶 1盒蛋」:每一段本身就是「數量+中文品名」或「中文品名+數量」(中間沒有空格),
    // 而且至少一段的數量寫在前面,才照空格分項
    const words = body.trim().split(/\s+/);
    const front = w => !NOT_COUNT.test(w) && /^\p{Script=Han}/u.test((NUM_PREFIX.exec(w) || [])[3] || '');
    const back = w => {
      const m = [...w.matchAll(COUNT_END)].pop(), name = m ? w.slice(0, m.index) : '';
      return /\p{Script=Han}/u.test(name) && !/\d$|\d[-\/.x×]\d|[@＠]/.test(name);
    };
    if (words.length > 1 && words.some(front) && words.every(w => front(w) || back(w))) {
      return words.map(x => x + (tail ? tail[0] : ''));
    }
    for (const m of body.matchAll(COUNT_END)) {
      const name = body.slice(from, m.index).trim(), end = m.index + m[0].length;
      // 品名要有中文,不能像日期、尺寸或指定位置
      if (!/\p{Script=Han}/u.test(name) || /\d$|\d[-\/.x×]\d|[@＠]/.test(name)) return [line];
      out.push(body.slice(from, end).trim()); from = end;
    }
    // 最後的位置詞套用到每一項
    return out.length > 1 && !body.slice(from).trim() ? out.map(x => x + (tail ? tail[0] : '')) : [line];
  }
  // 購物清單輸入框:一次可打多樣(頓號、逗號分隔),數量寫法與批次輸入相同。
  // 認不準的整段當品名、數量 1,不丟掉使用者打的字
  function parseShopInput(text) {
    const out = [];
    for (let raw of joinShopTraits(pasteToLine(text).split(/[,\uff0c\u3001;\uff1b]+/).flatMap(x => splitCounted(spaceLoc(halfWidth(x).trim()))))) {
      const full = normalizeCount(halfWidth(raw).trim());
      // 「鮮奶2瓶 冷藏」：位置詞不算品名，另外記成存放位置（清單列上看得到）
      const tail = new RegExp(`\\s+(?:[@＠]\\s*)?(${LOC_WORD})$`).exec(full);
      const line = tail ? full.slice(0, tail.index) : full;
      const m = /^(.*?)\s*[x×*X]\s*(\d{1,4})\s*[^\s\d]{0,2}$/.exec(line)
        || /^(.*?\D)\s*(?<!\d)(\d{1,2})\s*(?:個|瓶|包|盒|顆|條|片|袋|罐|杯|箱|組|入|把|支|根|串|束|塊)$/.exec(line)
        || /^(.*?[^\sA-Za-z\d\-.\/])\s+(\d{1,2})$/.exec(line);
      const name = m ? m[1].trim() : '', qty = m ? +m[2] : 0;
      const item = name && qty >= 1 && qty <= 99 && !/[\/.\-:]$/.test(name) ? { name, quantity: qty } : { name: tail ? raw.replace(new RegExp(`\\s+(?:[@\uff20]\\s*)?(?:${LOC_WORD})$`), '') : raw, quantity: 1 };
      out.push(tail ? Object.assign(item, { location: locName(tail[1]), placed: true }) : item);
    }
    return out.slice(0, 50);
  }

  // 「鮮奶，2瓶，冷藏」：只有數量或溫層的片段是在講前一樣。冰箱、櫃子單獨出現可能是要買的東西，不併
  function joinShopTraits(pieces) {
    const count = new RegExp(`^(?:[x\u00d7*X]\\s*\\d{1,2}|(?:\\d{1,2}|${CN_NUM})\\s*${END_MEASURE})$`);
    // 前一樣已經寫了數量就不併
    const counted = new RegExp(`(?:[x\\u00d7*X]\\s*\\d+|\\s\\d{1,2}|(?:\\d|${CN_NUM})\\s*${END_MEASURE})(?:\\s+\\S*[冷常][藏凍溫])?$`);
    const place = /^(?:[@\uff20]\s*)?\u653e?(冷藏室|冷凍庫|冷凍室|冷藏|冷凍|常溫)$/;
    const out = [];
    for (const piece of pieces) {
      const raw = piece.trim(); if (!raw) continue;
      const prev = out[out.length - 1], loc = place.exec(raw);
      if (prev && !prev.loc && loc) prev.loc = loc[1];
      else if (prev && !prev.count && count.test(raw) && !counted.test(prev.name)) prev.count = raw;
      else out.push({ name: raw });
    }
    // 位置詞要放在最後面，數量才讀得到
    return out.map(x => {
      const tail = new RegExp(`\\s+(?:[@\uff20]\\s*)?(?:${LOC_WORD})$`).exec(x.name);
      const name = tail ? x.name.slice(0, tail.index) : x.name;
      return [name, x.count, tail ? tail[0].trim() : x.loc].filter(Boolean).join(' ');
    });
  }

  // 回傳新陣列(忽略大小寫)且尚未買的項目合併數量(上限 99)
  function addShopping(list, f, now = Date.now()) {
    const it = makeShopItem(f, undefined, now); if (!it) return { list, added: null, merged: false };
    const k = s => s.replace(/\s+/g, '').toLowerCase(), key = k(it.name), hit = list.find(x => !x.bought && k(x.name) === key);
    if (hit) return { list: list.map(x => (x === hit ? Object.assign({}, x, { quantity: Math.min(99, x.quantity + it.quantity) }, it.placed ? { location: it.location, placed: true } : null) : x)), added: hit, merged: true };
    return { list: [...list, it], added: it, merged: false };
  }
  // 購物清單項目的數量加減(限 1–99);沒有變化時回傳原陣列,呼叫端可據此不寫入
  function stepShopping(list, id, delta) {
    const hit = list.find(x => x.id === id); if (!hit) return list;
    const q = Math.min(99, Math.max(1, (Math.round(+hit.quantity) || 1) + delta));
    return q === hit.quantity ? list : list.map(x => (x === hit ? Object.assign({}, x, { quantity: q }) : x));
  }
  // 未買的在前(新加入的在上),已買的在後
  const sortShopping = list => [...list].sort((a, b) => (a.bought - b.bought) || (b.addedAt - a.addedAt));
  // 依類別分組(類別順序同 CATEGORIES,未知類別放最後);組內未買在前。全部已買的組排到後面
  function groupShopping(list) {
    const map = new Map();
    for (const x of sortShopping(list)) { const k = CATEGORIES.includes(x.category) ? x.category : '其他'; if (!map.has(k)) map.set(k, []); map.get(k).push(x); }
    const idx = k => { const i = CATEGORIES.indexOf(k); return i < 0 ? 999 : i; };
    return [...map.entries()].map(([category, items]) => ({ category, items, pending: items.filter(i => !i.bought).length }))
      .sort((a, b) => ((a.pending === 0) - (b.pending === 0)) || (idx(a.category) - idx(b.category)));
  }
  // 只有品名時(手動輸入、常買快選)的類別/位置:先看以前的紀錄,再依品名猜;都沒有回傳 {}
  function shopDefaults(name, items) {
    const g = recallItem(items, name, '') || guessCategory(name);
    return g ? { category: g.category, location: g.location } : {};
  }
  // 依品名、類別、位置估算到期日:上次同樣類別與位置的保存天數 > 品名專屬天數 > 類別估算
  function estimateExpiry(name, category, location, purchase, items = []) {
    const h = recallItem(items, name, purchase);
    if (h && h.expiry && h.category === category && h.location === location) return h.expiry;
    const g = guessCategory(name);
    return g && g.days && g.category === category && g.location === location ? addDays(purchase, g.days) : suggestExpiry(category, location, purchase).date;
  }
  // 買好後轉成物品表單的預填值。到期日一律標為估算
  function shopToForm(s, today, items = []) {
    // 其他/冷藏 是沒分類時的預設值(舊清單裡手動加的鮮奶也是),重新判斷,避免鮮奶被估成 30 天
    const d = s.category === '其他' && s.location === '冷藏' ? shopDefaults(s.name, items) : {};
    const category = d.category || s.category, location = s.placed ? s.location : d.location || s.location; // 自己打的位置優先
    const h = recallItem(items, s.name, today), same = !!h && h.category === category && h.location === location;
    const l = LOCATIONS.find(x => x.name === location);
    const expiry = estimateExpiry(s.name, category, location, today, items);
    // rough:沒有紀錄、品名也認不出類別,到期日只是通用天數,介面要特別提醒
    const rough = !h && category === '其他' && location === '冷藏' && !guessCategory(s.name);
    return { name: s.name, category, location, quantity: s.quantity, purchase: today, expiry, estimated: true, openDays: same ? h.openDays : '', tempC: same ? h.tempC : l && l.tempC !== null ? l.tempC : '', rough };
  }

  // 已買好的購物清單項目一次放入庫存(到期日依類別估算,標為估算);回傳新物品與剩餘清單
  function shopBoughtToItems(shopping, today, history = []) {
    const items = [], rest = [], moved = [], rough = [];
    for (const s of shopping || []) {
      if (!s.bought) { rest.push(s); continue; }
      const f = shopToForm(s, today, history), r = makeItem(f, today);
      if (r.item) { items.push(r.item); moved.push(s); if (f.rough) rough.push(r.item.name); } else rest.push(s);
    }
    return { items, shopping: rest, moved, rough };
  }

  function shopPutText(count, rough = []) {
    if (!rough.length) return `已放入 ${count} 項（到期日為估算）`;
    return `已放入 ${count} 項（到期日為估算）。認不出類別：${rough.slice(0, 2).join('、')}${rough.length > 2 ? ` 等 ${rough.length} 項` : ''}，請對照包裝改日期`;
  }

  // ---- 文字分享:快到期清單、購物清單(可貼到 LINE / 備忘錄)----
  const STATUS_TAG = { expired: '已過期', urgent: '快到期', soon: '一週內', ok: '安全' };
  function expiringText(items, today, days = 7) {
    const rows = items.filter(i => !i.done && daysLeft(i.expiry, today) !== null && daysLeft(i.expiry, today) <= days)
      .sort((a, b) => (a.expiry < b.expiry ? -1 : a.expiry > b.expiry ? 1 : a.name.localeCompare(b.name)));
    if (!rows.length) return '';
    const lines = rows.map(i => { const d = daysLeft(i.expiry, today), w = d < 0 ? `過期 ${-d} 天` : d === 0 ? '今天到期' : `${d} 天後到期`;
      return `・${i.name}${i.quantity > 1 ? ' ×' + i.quantity : ''}（${i.location}，${i.expiry}${i.estimated ? ' 估算' : ''}，${w}）`; });
    return `【${today} 快到期清單】\n${lines.join('\n')}`;
  }
  function shoppingText(list) {
    const todo = (list || []).filter(x => !x.bought); if (!todo.length) return '';
    const out = ['【購物清單】'];
    for (const g of groupShopping(todo)) { out.push(g.category); for (const x of g.items) out.push(`□ ${x.name}${x.quantity > 1 ? ' ×' + x.quantity : ''}${x.placed ? ' @' + x.location : ''}`); }
    return out.join('\n');
  }

  // ---- CSV 匯出(Excel/Google 試算表可開;加 BOM 避免中文亂碼;開頭為 = + - @ 的欄位加單引號防公式注入)----
  function toCSV(items, today) {
    const q = v => { let s = v == null ? '' : String(v); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const rows = [['名稱', '類別', '位置', '數量', '購買日', '到期日', '剩餘天數', '狀態', '到期日為估算', '已處理', '處理結果', '處理日', '備註', '製造日期', '存放溫度', '開封後天數', '開封日', '開封前到期日', '冷凍前位置', '冷凍前到期日', '冷凍前溫度', '開封拆出', '解凍日']];
    for (const i of items) {
      const d = daysLeft(i.expiry, today);
      rows.push([i.name, i.category, i.location, i.quantity, i.purchase || '', i.expiry || '', d === null ? '' : d, i.done ? '已處理' : (STATUS_TAG[status(d)] || ''), i.estimated ? '是' : '', i.done ? '是' : '', i.done ? (i.outcome === 'wasted' ? '浪費' : '用完') : '', i.done && Number.isFinite(i.doneAt) ? todayStr(new Date(i.doneAt)) : '', i.notes || '', i.mfg || '', Number.isFinite(i.tempC) ? i.tempC : '', i.openDays || '', i.openedAt || '', i.openedAt ? i.expiryBeforeOpen || '' : '', i.locationBeforeFreeze || '', i.locationBeforeFreeze ? i.expiryBeforeFreeze || '' : '', i.locationBeforeFreeze && Number.isFinite(i.tempCBeforeFreeze) ? i.tempCBeforeFreeze : '', i.splitFrom ? '是' : '', i.thawedAt || '']);
    }
    return '\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
  }

  // ---- CSV 匯入:讀回 toCSV 匯出的格式(或自製試算表,至少要有「名稱」「到期日」欄);逐列驗證、現有清單已有幾筆同名同位置同到期日就略過檔案裡幾筆 ----
  function parseCSVRows(text) {
    const rows = []; let row = [], cur = '', inQ = false;
    const s = String(text).replace(/^﻿/, '');
    for (let k = 0; k < s.length; k++) {
      const c = s[k];
      if (inQ) { if (c === '"') { if (s[k + 1] === '"') { cur += '"'; k++; } else inQ = false; } else cur += c; }
      else if (c === '"') inQ = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && s[k + 1] === '\n') k++; row.push(cur); cur = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
      else cur += c;
    }
    row.push(cur); if (row.some(x => x !== '')) rows.push(row);
    return rows;
  }
  // 檔案位元組轉文字:先當 UTF-8,不合法時改試 Big5(繁中版 Excel 另存「CSV」的預設編碼)
  function decodeCSV(bytes) {
    for (const enc of ['utf-8', 'big5']) { try { return new TextDecoder(enc, { fatal: true }).decode(bytes); } catch (e) { /* 試下一種 */ } }
    return new TextDecoder('utf-8').decode(bytes);
  }
  // 試算表存檔常把日期改成 2026/12/1;也接受民國年(115/12/1)。認不得的原樣回傳,交給後續驗證擋下
  // 另外認全形數字、「2026年12月1日」、「20261201」、帶時間的儲存格;只有年月算到月底(與批次輸入一致)
  function looseDate(s) {
    const t = dropWeekday(halfWidth(s).trim(), '').replace(/\s+(?:[上下]午\s*)?\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?$/i, '');
    const year = y => (y.length === 3 ? +y + 1911 : +y);
    let m = /^(?:民國)?(\d{3,4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(t) || /^(?:民國)?(\d{3,4})(年)(\d{1,2})月(\d{1,2})[日號]$/.exec(t) || /^(20\d{2})()(\d{2})(\d{2})$/.exec(t);
    if (m) return `${year(m[1])}-${pad(+m[3])}-${pad(+m[4])}`;
    m = /^(20\d{2})[-/.](\d{1,2})$/.exec(t) || /^(?:民國)?(\d{3,4})年(\d{1,2})月$/.exec(t);
    if (m) return monthEnd(year(m[1]), +m[2]) || s;
    m = /^(\d{1,2})[-/.](20\d{2})$/.exec(t);
    return (m && monthEnd(+m[2], +m[1])) || s;
  }
  // 數量欄常被寫成「2盒」「兩瓶」「120」:認得出就收,超過 99 記為 99,認不出記 1(adjusted 讓介面講清楚)。
  // 0 代表手上沒有,原樣交給驗證略過
  function csvQuantity(cell) {
    const t = halfWidth(cell).trim();
    if (!t) return { value: 1, adjusted: false };
    const m = /^(\d+|[一兩二三四五六七八九十]{1,3})\s*(?:個|瓶|包|盒|顆|條|片|袋|罐|杯|箱|組|入|把|支|根|串|束|塊)?$/.exec(t);
    const n = m ? cnNumber(m[1]) : Math.round(Number(t));
    if (n === 0) return { value: 0, adjusted: false };
    if (n >= 1) return { value: Math.min(99, n), adjusted: n > 99 };
    return { value: 1, adjusted: true };
  }
  const CSV_ROWS = 2000;
  // 匯入結果的說明:略過幾列、哪些欄位改用了預設值、有沒有超過列數上限
  function csvText(r) {
    const names = r.adjusted.slice(0, 3).join('、');
    return `已匯入 ${r.items.length} 項物品`
      + (r.duplicates ? `，${r.duplicates} 項與現有清單重複而略過` : '')
      + (r.skipped ? `，${r.skipped} 列資料無效而略過（需有名稱與有效到期日，數量不可為 0）` : '') + '。'
      + (r.adjusted.length ? `有 ${r.adjusted.length} 項的數量或購買日讀不懂，請核對：${names}${r.adjusted.length > 3 ? ' 等' : ''}（讀不懂的數量記 1、超過 99 記 99、購買日記今天）。` : '')
      + (r.truncated ? `一次最多讀 ${CSV_ROWS} 列，後面 ${r.truncated} 列沒有匯入。` : '');
  }
  function parseCSV(text, today, existing = []) {
    const rows = parseCSVRows(text);
    if (!rows.length) return { ok: false, error: '檔案是空的', items: [], skipped: 0, duplicates: 0 };
    const head = rows[0].map(h => h.trim()), col = n => head.indexOf(n);
    if (col('名稱') < 0 || col('到期日') < 0) return { ok: false, error: '這不像是 housekeeper 的 CSV（需要「名稱」和「到期日」欄）', items: [], skipped: 0, duplicates: 0 };
    const get = (r, n) => { const k = col(n); return k < 0 ? '' : String(r[k] || '').replace(/^'(?=[=+\-@\t\r])/, '').trim(); };
    // 用「筆數」比對(待處理與已處理分開算):清單裡有幾筆同樣的,就略過檔案裡幾筆。
    // 分兩批登記的同品項、處理過多次的紀錄都會保留;同一份檔案重複匯入不會翻倍
    const keyOf = i => [i.name, i.location, i.expiry].join('|'), pendingLeft = new Map(), doneLeft = new Map();
    for (const i of existing) { const m = i.done ? doneLeft : pendingLeft; m.set(keyOf(i), (m.get(keyOf(i)) || 0) + 1); }
    const items = [], adjusted = []; let skipped = 0, duplicates = 0;
    const now = Date.now(), body = rows.slice(1, CSV_ROWS + 1);
    for (const [n, r] of body.entries()) {
      const done = get(r, '已處理') === '是';
      // 選填欄位打錯(日期認不得、製造日晚於到期日、溫度超出範圍)只丟掉那一格,不要整列略過
      const expiry = looseDate(get(r, '到期日')), day = n => { const v = looseDate(get(r, n)); return parseDay(v) === null ? null : v; };
      const made = day('製造日期'), temp = halfWidth(get(r, '存放溫度')), openedAt = day('開封日');
      const qty = csvQuantity(get(r, '數量')), bought = day('購買日'), badBought = !bought && !!get(r, '購買日');
      const res = makeItem({ name: get(r, '名稱'), category: get(r, '類別'), location: get(r, '位置'), quantity: qty.value, purchase: bought || today, expiry, estimated: get(r, '到期日為估算') === '是', notes: get(r, '備註'),
        mfg: made && !(parseDay(made) > parseDay(expiry)) ? made : null, tempC: temp !== '' && Number(temp) >= -50 && Number(temp) <= 60 ? temp : null,
        openDays: get(r, '開封後天數'), openedAt, expiryBeforeOpen: openedAt && day('開封前到期日'), thawedAt: day('解凍日') }, today);
      if (!res.item) { skipped++; continue; }
      // 「復原冷凍」要的資料:只有還在冷凍、原位置與原到期日都讀得懂才帶回(試算表裡改過位置就不算)
      const was = get(r, '冷凍前位置'), wasExpiry = day('冷凍前到期日'), wasTemp = halfWidth(get(r, '冷凍前溫度'));
      if (res.item.location === '冷凍' && was !== '冷凍' && LOCATIONS.some(l => l.name === was) && wasExpiry) {
        Object.assign(res.item, { locationBeforeFreeze: was, expiryBeforeFreeze: wasExpiry, tempCBeforeFreeze: wasTemp !== '' && Number(wasTemp) >= -50 && Number(wasTemp) <= 60 ? Number(wasTemp) : null });
      }
      // CSV 不帶 id,這裡只需要「是開封時拆出來的」這件事(「常買」不重複算)
      if (get(r, '開封拆出') === '是') res.item.splitFrom = 'csv';
      const key = keyOf(res.item), pool = done ? doneLeft : pendingLeft, left = pool.get(key) || 0;
      if (left) { pool.set(key, left - 1); duplicates++; continue; }
      if (done) {
        // 沒有處理日就留空,不要假裝是今天處理的(會灌水本週統計、打斷無浪費天數)
        const day = looseDate(get(r, '處理日')), t = parseDay(day);
        res.item.done = true; res.item.doneAt = t === null ? null : new Date(day + 'T12:00:00').getTime(); res.item.outcome = get(r, '處理結果') === '浪費' ? 'wasted' : 'used';
      }
      res.item.createdAt = now - body.length + 1 + n; // CSV 不帶建立時間:照檔案順序,後面的列較新
      items.push(res.item);
      if (qty.adjusted || badBought) adjusted.push(res.item.name);
    }
    return { ok: true, items, skipped, duplicates, adjusted, truncated: Math.max(0, rows.length - 1 - CSV_ROWS) };
  }

  // ---- JSON 備份:匯出/匯入,匯入時逐筆驗證,壞資料略過並回報 ----
  function exportBackup(state, now = Date.now()) {
    return JSON.stringify({ app: 'housekeeper', version: 1, exportedAt: now, settings: state.settings, items: state.items, shopping: state.shopping || [] }, null, 2);
  }
  function parseBackup(text, today) {
    let data; try { data = JSON.parse(text); } catch (e) { return { ok: false, error: '檔案不是有效的 JSON', items: [], skipped: 0 }; }
    if (!data || data.app !== 'housekeeper' || !Array.isArray(data.items)) return { ok: false, error: '這不是 housekeeper 的備份檔', items: [], skipped: 0 };
    const items = []; let skipped = 0;
    for (const raw of data.items) {
      const r = raw && typeof raw === 'object' ? makeItem(raw, today, typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 40) : undefined) : { item: null };
      if (!r.item) { skipped++; continue; }
      r.item.done = !!raw.done; r.item.doneAt = raw.done && Number.isFinite(raw.doneAt) ? raw.doneAt : null;
      r.item.createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : r.item.createdAt;
      if (typeof raw.splitFrom === 'string' && raw.splitFrom) r.item.splitFrom = raw.splitFrom.slice(0, 40);
      if (LOCATIONS.some(l => l.name === raw.locationBeforeFreeze) && parseDay(raw.expiryBeforeFreeze) !== null) { // 保留「復原冷凍」
        r.item.locationBeforeFreeze = raw.locationBeforeFreeze; r.item.expiryBeforeFreeze = raw.expiryBeforeFreeze;
        r.item.tempCBeforeFreeze = Number.isFinite(raw.tempCBeforeFreeze) ? raw.tempCBeforeFreeze : null;
      }
      if (raw.done && (raw.outcome === 'wasted' || raw.outcome === 'used')) r.item.outcome = raw.outcome;
      items.push(r.item);
    }
    const s = data.settings || {}, d = Math.round(Number(s.reminderDays)), h = Math.round(Number(s.reminderHour));
    const shopping = (Array.isArray(data.shopping) ? data.shopping : []).map(x => (x && typeof x === 'object' ? makeShopItem(x, typeof x.id === 'string' && x.id ? x.id.slice(0, 40) : undefined) : null)).filter(Boolean);
    return { ok: true, items, skipped, shopping, settings: { reminderDays: d >= 0 && d <= 60 ? d : 3, reminderHour: h >= 0 && h <= 23 ? h : 9 } };
  }
  // 匯入合併:同 id 以匯入檔為準,其餘保留
  function mergeItems(current, incoming) {
    const map = new Map(current.map(i => [i.id, i]));
    for (const i of incoming) map.set(i.id, i);
    return [...map.values()];
  }

  // ---- 匯入的影響與復原:先算出會新增、覆蓋哪些,復原時只動這些,匯入後的其他變更保留 ----
  // 空值與缺欄位視為相同(舊資料沒有的欄位,匯入後會補成 null/false/空字串,不算有變)
  const sig = o => JSON.stringify(Object.keys(o).sort().filter(k => ![null, undefined, '', false].includes(o[k])).map(k => [k, o[k]]));
  function mergeDiff(current, incoming) {
    const old = new Map((current || []).map(i => [i.id, i])), added = [], replaced = [];
    let revived = 0;
    for (const n of new Map((incoming || []).map(i => [i.id, i])).values()) {
      const o = old.get(n.id);
      if (!o) added.push(n);
      else if (sig(o) !== sig(n)) { replaced.push(o); if (o.done && !n.done) revived++; }
    }
    // 內容相同的沿用原物件;只套用新增與有變的
    const touched = new Set([...added, ...replaced].map(i => i.id));
    return { list: mergeItems(current || [], (incoming || []).filter(i => touched.has(i.id))), added: added.map(i => i.id), replaced, revived };
  }
  function undoMerge(list, diff) {
    const gone = new Set(diff.added);
    return restoreItems(list.filter(i => !gone.has(i.id)), diff.replaced);
  }
  function restoreText(items, shop, settingsChanged, skipped = 0) {
    const parts = [];
    if (items.added.length) parts.push(`新增 ${items.added.length} 項`);
    if (items.replaced.length) parts.push(`用備份覆蓋 ${items.replaced.length} 項${items.revived ? `（其中 ${items.revived} 項已處理的變回待處理）` : ''}`);
    if (shop.added.length + shop.replaced.length) parts.push(`購物清單變更 ${shop.added.length + shop.replaced.length} 項`);
    if (settingsChanged) parts.push('套用備份的提醒設定');
    const bad = skipped ? `略過 ${skipped} 筆無效資料。` : '';
    return (parts.length ? `已還原：${parts.join('、')}。` : '備份內容和目前清單相同，沒有變更。') + bad;
  }
  // 範例資料:清單裡同名同位置的待處理物品已經有了就不重複加
  function newSamples(items, today) { return sampleItems(today).filter(s => !findDuplicate(items, s.name, s.location)); }

  // ---- 拍照辨識:組 prompt、驗證 Claude 回傳的 JSON(不信任輸入,逐欄檢查)----
  // 照片超過 Claude 的上限(20 MB、單邊 10,000 px、6400 萬像素)會被拒收:回傳要縮成的尺寸,不必縮回傳 null
  function photoResize(width, height, bytes, max = 2000) {
    const w = Number(width), h = Number(height);
    if (!(w > 0 && h > 0)) return null;
    if (!(bytes > 20e6 || w > 10000 || h > 10000 || w * h > 64e6)) return null;
    const k = Math.min(1, max / Math.max(w, h));
    return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
  }
  function scanPrompt(today) {
    return `你是家庭物品到期管理的助手。圖片是食品、藥品或日用品的包裝照片。請讀出資訊,只回傳一個 JSON 物件,不要其他文字:
{"name": 品名(繁體中文,最多 20 字,不含品牌廣告詞), "category": 從 ${CATEGORIES.join('、')} 擇一, "location": 建議存放位置,從 ${LOCATIONS.map(l => l.name).join('、')} 擇一, "expiry": 包裝上印的有效日期/保存期限,格式 YYYY-MM-DD,看不到就填 null, "mfg": 製造日期 YYYY-MM-DD 或 null, "keep": 包裝只印保存期限長度(例如「6個月」「2年」,不含開封後的天數)時原樣填入,否則 null, "quantity": 圖中同樣的商品數量(整數,預設 1)}
今天是 ${today}。民國年請換算成西元;只有年月時取該月最後一天。看不清楚的欄位填 null,不要猜測日期。`;
  }
  // history:以前的物品。看不到日期時的估算和手動新增一致(上次保存天數 > 品名專屬天數 > 類別)
  function parseScan(raw, today, history = []) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : '';
    if (!name) return null;
    const category = CATEGORIES.includes(raw.category) ? raw.category : '其他';
    const loc = LOCATIONS.some(l => l.name === raw.location) ? raw.location : '冷藏';
    const q = Math.round(Number(raw.quantity));
    // 模型偶爾回 2026/12/05、115.12.5、2027-05 之類的寫法:認得出就收,不要丟掉真的日期改用估算
    const okDay = v => { const d = typeof v === 'string' ? looseDate(v) : null; return parseDay(d) !== null ? d : null; };
    let expiry = okDay(raw.expiry), mfg = okDay(raw.mfg);
    if (mfg && expiry && mfg > expiry) mfg = null;
    // 只印製造日期和保存期限長度:到期日由這裡算,不讓模型自己推
    const keep = typeof raw.keep === 'string' ? new RegExp(`^${SHELF_LEN}$`).exec(raw.keep.trim()) : null;
    if (!expiry && keep && mfg && mfg <= today) expiry = shelfEnd(keep[1], keep[2], mfg);
    let estimated = false;
    if (!expiry) { expiry = estimateExpiry(name, category, loc, today, history); estimated = true; }
    const l = LOCATIONS.find(x => x.name === loc);
    return { name, category, location: loc, quantity: q >= 1 && q <= 99 ? q : 1, expiry, mfg: mfg || '', purchase: today, estimated, readDate: !estimated, tempC: l && l.tempC !== null ? l.tempC : '' };
  }

  // 多件商品一次辨識(購物照、冰箱照、收據):回傳陣列,轉成「一次新增多項」的文字行讓使用者確認
  function scanMultiPrompt(today, { receipt = false } = {}) {
    const extra = receipt ? `\n這張是購物收據:只列需要管理保存期限的食品、藥品、日用品;略過價格、金額、折扣、稅額、塑膠袋、會員、贈品與非商品的行;把縮寫還原成常見品名(例如「無糖豆漿1L」→ 無糖豆漿);收據上沒有有效日期,expiry 一律填 null,mfg 也填 null。` : '';
    return `你是家庭物品到期管理的助手。圖片裡有多件食品、藥品或日用品(可能是購物戰利品、冰箱內部或收據)。請列出看得出來的每一項,只回傳一個 JSON 陣列,不要其他文字,最多 15 項:
[{"name": 品名(繁體中文,最多 20 字), "category": 從 ${CATEGORIES.join('、')} 擇一, "location": 建議存放位置,從 ${LOCATIONS.map(l => l.name).join('、')} 擇一, "expiry": 包裝上清楚可見的有效日期 YYYY-MM-DD,看不到就填 null, "mfg": 包裝上清楚可見的製造日期 YYYY-MM-DD,看不到就填 null, "keep": 包裝只印保存期限長度(例如「6個月」,不含開封後的天數)時原樣填入,否則 null, "quantity": 整數,預設 1}]
今天是 ${today}。民國年請換算成西元;不要猜測日期;同樣的商品合併成一項並填數量。${extra}`;
  }
  function parseScanMulti(raw, today, history = []) {
    const arr = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.items) ? raw.items : null);
    if (!arr) return [];
    const out = [];
    for (const x of arr.slice(0, 15)) { const r = parseScan(x, today, history); if (r) out.push(r); }
    return out;
  }
  // 轉成文字行後類別會不見:另外記下辨識到的類別,批次新增遇到認不出的品名時沿用
  const nameKey = s => String(s || '').replace(/[\s\n,\uff0c、;\uff1b]+/g, '').toLowerCase();
  function scanHints(list, hints = {}) {
    for (const r of list || []) if (r.category !== '其他') hints[nameKey(r.name)] = r.category;
    return hints;
  }
  function scanToBulkText(list) {
    return (list || []).map(r => [r.name.replace(/[\n,，、;；]/g, ' ').trim(), r.quantity > 1 ? 'x' + r.quantity : '', r.mfg && r.mfg <= r.purchase ? '製造 ' + r.mfg : '', r.readDate ? r.expiry : '', '@' + r.location].filter(Boolean).join(' ')).join('\n');
  }

  // 編輯既有物品時拍照:只更新包裝上讀得到的日期;名稱、數量、位置等照舊,估算值不蓋掉原本的到期日。
  // 回傳 { set: 要改的表單欄位, message }
  function scanFill(old, r, today = todayStr()) {
    const set = {};
    if (r.mfg) set.mfg = r.mfg;
    const other = r.name && r.name !== old.name ? `照片認出的是「${r.name}」，名稱沒有更動。` : '';
    const done = msg => {
      if (set.mfg && (set.expiry || old.expiry) < set.mfg) delete set.mfg;
      return { set, message: msg + other };
    };
    if (!r.readDate) return done('看不到包裝上的到期日，原本的到期日沒有更動。');
    const frozen = !!old.locationBeforeFreeze;
    // 開封、冷凍後的到期日是另外算的:包裝日期不能把它往後延,冷凍中也不能縮短
    if (r.expiry !== old.expiry && (frozen || (old.openedAt && r.expiry > old.expiry))) return done(`包裝日期是 ${shortDay(r.expiry, today)}，但這項${frozen ? '已冷凍' : '已開封'}，到期日維持原樣。`);
    set.expiry = r.expiry; set.estimated = false;
    return done(r.expiry === old.expiry ? '包裝日期和原本的到期日一樣。' : `到期日已改成包裝上的 ${shortDay(r.expiry, today)}，按儲存才會生效。`);
  }

  // Claude 呼叫失敗時給使用者看的話。task:'scan' 拍照、'recipe' 想菜色。
  // gone:'all' 這次開頁不能再用 Claude;'images' 只有傳照片不能用;'' 可以稍後再試
  const AI_GONE = ['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'];
  function aiError(err, task) {
    const code = (err && err.code) || '', scan = task === 'scan';
    const instead = scan ? '請手動輸入。' : '';
    if (AI_GONE.includes(code)) return { gone: 'all', message: (code === 'not_granted' ? '你沒有允許這個頁面使用 Claude。' : '這裡目前不能使用 Claude。') + instead };
    if (code === 'images_unavailable') return { gone: 'images', message: '這裡目前不能傳照片給 Claude。' + instead };
    const text = {
      rate_limited: err && err.reason === 'usage_limit' ? '你的 Claude 用量已達上限，額度恢復後再試。' : '太頻繁了，請稍後再試。',
      session_expired: '登入已過期，請重新整理頁面再試。',
      upstream_error: '連線或服務暫時有問題，請稍後再試。',
      image_rejected: '這張圖片無法使用（格式不支援或檔案太大），換一張試試。',
      invalid_json: scan ? '沒有讀出內容，請拍清楚一點再試。' : '這次的回覆讀不出來，再試一次看看。',
      refused: scan ? 'Claude 沒有處理這張照片，換一張試試。' : 'Claude 這次沒有回答，換掉一些食材再試。',
      cancelled: '已取消。',
    }[code];
    return { gone: '', message: text || (scan ? '辨識失敗，請手動輸入。' : '想不出來，請稍後再試。') };
  }

  // 新增時偵測重複:同名(忽略空白與大小寫)、未處理、同位置的物品
  // 手動改到期日後「估算值」要不要留著:多半是照包裝填的,所以取消;改回原值就恢復。
  // before 是開始編輯日期欄當下的 { value, estimated, manual };manual 表示使用者自己動過勾選框,尊重他的選擇
  function estAfterTyping(before, value) { return !!before.estimated && (!!before.manual || value === before.value); }

  // 日期合理性(軟提醒,不擋存檔):到期日早於購買日、已過期超過一年(可能年份打錯)、距今超過 5 年
  function dateWarnings(item, today) {
    const w = [], e = parseDay(item.expiry), p = parseDay(item.purchase), t = parseDay(today);
    if (e === null || t === null) return w;
    const d = Math.round((e - t) / 86400000);
    if (p !== null && e < p) w.push('到期日早於購買日');
    if (p !== null && p > t) w.push('購買日在今天之後');
    if (d < -365) w.push('到期日已是一年多前，年份是否打錯');
    if (d > 365 * 5) w.push('到期日超過 5 年後，年份是否打錯');
    return w;
  }

  function findDuplicate(items, name, location) {
    const k = s => String(s || '').replace(/\s+/g, '').toLowerCase(), n = k(name);
    if (!n) return null;
    return (items || []).find(i => !i.done && k(i.name) === n && i.location === location) || null;
  }

  // 購物清單提醒「家裡其實還有」:同名(忽略空白與大小寫)、未處理、還沒過期的庫存,不分位置。沒有回傳 null
  function onHand(items, name, today) {
    const k = s => String(s || '').replace(/\s+/g, '').toLowerCase(), n = k(name);
    const hits = n ? (items || []).filter(i => !i.done && k(i.name) === n && daysLeft(i.expiry, today) >= 0) : [];
    if (!hits.length) return null;
    const first = hits.reduce((a, b) => (b.expiry < a.expiry ? b : a));
    return { quantity: hits.reduce((sum, i) => sum + (i.quantity || 1), 0), batches: hits.length, expiry: first.expiry, estimated: !!first.estimated };
  }
  function onHandText(h, today) {
    if (!h) return '';
    return `家裡還有 ${h.quantity} 份（${h.batches > 1 ? '最早 ' : ''}${shortDay(h.expiry, today)} 到期${h.estimated ? '，估算' : ''}）`;
  }

  // 一次新增(含收據辨識)前的提醒:清單裡已經有同名同位置的未處理物品。只提醒不擋,多半是又買了一批
  function stockedHits(incoming, items) {
    const hits = new Map();
    for (const n of incoming || []) { const d = findDuplicate(items, n.name, n.location); if (d) hits.set(d.id, d); }
    return [...hits.values()];
  }
  function stockedText(hits, today) {
    if (!hits.length) return '';
    const names = hits.slice(0, 3).map(i => `${i.name}（${i.location}，${shortDay(i.expiry, today)} 到期）`).join('、');
    return `清單裡已經有：${names}${hits.length > 3 ? ` 等 ${hits.length} 項` : ''}。如果是同一批，把那一行刪掉；另一批照常加入。`;
  }

  // 處理物品:all=false 且數量>1 時只用掉一個(數量減 1,仍留在清單);否則整筆標記已處理並記錄 outcome
  function finishItem(item, today, { all = true, now = Date.now() } = {}) {
    if (!all && item.quantity > 1) return { item: Object.assign({}, item, { quantity: item.quantity - 1 }), done: false };
    const wasted = daysLeft(item.expiry, today) < 0;
    return { item: Object.assign({}, item, { done: true, doneAt: now, outcome: wasted ? 'wasted' : 'used' }), done: true };
  }

  // 已處理 → 放回待處理。doneMark 記下處理資訊,按錯還原時可原樣放回
  function reopenItem(item) { const r = Object.assign({}, item, { done: false, doneAt: null }); delete r.outcome; return r; }
  const doneMark = item => Object.assign({ done: true, doneAt: item.doneAt === undefined ? null : item.doneAt }, item.outcome ? { outcome: item.outcome } : {});

  // 按「用完」後的提示:過期的東西會自動算成浪費,要講清楚才改得回來
  const finishedText = item => (item.outcome === 'wasted' ? `「${item.name}」記為${tossedEarly(item) ? '丟掉' : '過期才處理'}` : `已處理「${item.name}」`);
  // 還沒過期就壞掉丟掉:一樣算浪費(估算的到期日常比實際長,只靠日期判斷會少算)
  const discardItem = (item, now = Date.now()) => Object.assign({}, item, { done: true, doneAt: now, outcome: 'wasted' });
  // 只有其中 1 個壞掉:拆出丟掉的那個(算一筆浪費),其餘照舊。splitFrom 讓「常買」不重複計算。
  // 回傳 { tossed, rest };數量 1 時整筆丟掉,rest 為 null
  function discardOne(item, id, now = Date.now()) {
    if (!(item.quantity > 1)) return { tossed: discardItem(item, now), rest: null };
    return { tossed: Object.assign(discardItem(item, now), { id: id || newId(), quantity: 1, splitFrom: item.id }), rest: Object.assign({}, item, { quantity: item.quantity - 1 }) };
  }
  // 復原「丟 1 個」(提示條可能停很久,兩邊都可能已經變了):丟掉的那筆已刪除或改回待處理就不動(回傳 null);
  // 原本那筆還在就把數量加回去、移除丟掉紀錄(tossed: null),否則讓丟掉的那筆回到待處理
  function undoDiscardOne(original, tossed) {
    if (!tossed || !tossed.done) return null;
    if (original && !original.done && original.quantity < 99) return { original: Object.assign({}, original, { quantity: original.quantity + 1 }), tossed: null };
    return { original: original || null, tossed: reopenItem(tossed) };
  }
  // 浪費且處理日沒超過到期日 = 提早丟掉的,文字不能寫「過期才處理」
  function tossedEarly(item) { return item.outcome === 'wasted' && Number.isFinite(item.doneAt) && todayStr(new Date(item.doneAt)) <= item.expiry; }

  // 批次處理已過期物品:回傳 { items: 新陣列, changed: 被處理的原物品快照(供復原) };全部記為 wasted
  function finishExpired(items, today, now = Date.now(), outcome = 'wasted') {
    const changed = [];
    const out = items.map(i => {
      if (i.done || daysLeft(i.expiry, today) === null || daysLeft(i.expiry, today) >= 0) return i;
      changed.push(i); const d = finishItem(i, today, { now }).item; return outcome === 'used' ? Object.assign({}, d, { outcome: 'used' }) : d;
    });
    return { items: out, changed };
  }
  // 備份提醒:至少 5 項物品,且距上次備份(沒備份過則距首次使用/上次按「稍後」)超過 days 天
  function backupDue(lastBackup, since, count, today, days = 30) {
    if (count < 5) return false;
    // 取兩者較晚的:備份過的人按「稍後再說」(只改起算日)也要延後
    const ref = [lastBackup, since].filter(d => parseDay(d) !== null).sort().pop();
    if (!ref) return false;
    return daysLeft(ref, today) <= -days;
  }
  function removeItem(items, id) { return items.filter(i => i.id !== id); }
  function removeShopping(list, pred) { const removed = []; const out = []; list.forEach((x, i) => { if (pred(x)) removed.push({ item: x, idx: i }); else out.push(x); }); return { shopping: out, removed }; }
  function restoreShopping(list, removed) { const a = list.slice(); for (const r of removed) { if (a.some(x => x.id === r.item.id)) continue; a.splice(Math.max(0, Math.min(r.idx, a.length)), 0, r.item); } return a; }
  function reinsertItem(items, item, idx) { if (items.some(i => i.id === item.id)) return items; const a = items.slice(); a.splice(Math.max(0, Math.min(idx, a.length)), 0, item); return a; }
  function restoreItems(items, snapshots) { const m = new Map(snapshots.map(i => [i.id, i])); return items.map(i => m.get(i.id) || i); }

  // 常用名稱(含已處理的),最近新增的在前,去重(忽略大小寫與空白)
  function knownNames(items, limit = 50, shopping = []) {
    const seen = new Set(), out = [];
    const sh = (shopping || []).map(x => ({ name: x.name, createdAt: x.addedAt }));
    for (const i of [...(items || []), ...sh].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))) {
      const k = String(i.name || '').replace(/\s+/g, '').toLowerCase(); if (!k || seen.has(k)) continue;
      seen.add(k); out.push(i.name); if (out.length >= limit) break;
    }
    return out;
  }
  // 最常買的名稱:依出現次數(同次數取最近新增),忽略大小寫與空白;至少出現 minCount 次
  function frequentNames(items, limit = 6, minCount = 2) {
    const m = new Map();
    for (const i of items || []) {
      const k = String(i.name || '').replace(/\s+/g, '').toLowerCase(); if (!k || i.splitFrom) continue;
      const e = m.get(k) || { name: i.name, n: 0, last: 0 }; e.n++;
      if ((i.createdAt || 0) >= e.last) { e.last = i.createdAt || 0; e.name = i.name; } m.set(k, e);
    }
    return [...m.values()].filter(e => e.n >= minCount).sort((a, b) => b.n - a.n || b.last - a.last).slice(0, limit).map(e => e.name);
  }
  // 購物清單快選:常買品名中,目前沒有「待買」同名項目、且庫存裡沒有未處理同名物品者
  function shopSuggestions(items, shopping, limit = 6) {
    const k = s => String(s || '').replace(/\s+/g, '').toLowerCase();
    const pending = new Set((shopping || []).filter(x => !x.bought).map(x => k(x.name)));
    const stocked = new Set((items || []).filter(i => !i.doneAt && !i.done).map(i => k(i.name)));
    return frequentNames(items, 50).filter(n => !pending.has(k(n)) && !stocked.has(k(n))).slice(0, limit);
  }
  // 購物清單裡是否已有同名的待買項目(忽略空白與大小寫,與 addShopping 合併規則相同)
  function pendingOnList(shopping, name) {
    const k = s => String(s || '').replace(/\s+/g, '').toLowerCase(), n = k(name);
    return !!n && (shopping || []).some(x => !x.bought && k(x.name) === n);
  }
  // 依過去同名物品預填:類別、位置、溫度、開封天數,以及「上次從購買到期的天數」套到今天(標為估算)
  function recallItem(items, name, today, shopping = []) {
    const k = s => String(s || '').replace(/\s+/g, '').toLowerCase(), n = k(name); if (!n) return null;
    const same = [...(items || [])].filter(i => k(i.name) === n).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    // 解凍過的那筆,「購買→到期」含冷凍的好幾個月,不能當下次的保存天數:優先用沒解凍過的紀錄
    let hit = same.find(i => !i.thawedAt) || same[0];
    // 開封、移到冷凍是買回來之後的事:下次購買要用原本的位置與到期日
    if (hit) hit = unfreezeItem(unopenItem(hit));
    if (!hit) {
      const sh = (shopping || []).filter(x => k(x.name) === n).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0))[0];
      return sh ? { name: sh.name, category: sh.category, location: sh.location, quantity: sh.quantity || 1, tempC: '', openDays: '', shelfDays: null, expiry: null } : null;
    }
    let span = daysLeft(hit.expiry, hit.purchase), location = hit.location, tempC = hit.tempC === null || hit.tempC === undefined ? '' : hit.tempC;
    // 只有解凍過的紀錄:類別照舊,位置與天數改用一般估算(品名認得出冷凍品就仍放冷凍)
    const generic = !!hit.thawedAt;
    if (generic) {
      const g = guessCategory(hit.name), known = !!g && g.category === hit.category;
      if (known) location = g.location;
      const l = LOCATIONS.find(x => x.name === location);
      tempC = l && l.tempC !== null ? l.tempC : '';
      span = known && g.days ? g.days : suggestExpiry(hit.category, location, today || todayStr()).days;
    }
    const ok = span !== null && span >= 1 && span <= 3650;
    return { name: hit.name, category: hit.category, location, quantity: hit.quantity || 1, tempC,
      openDays: hit.openDays || '', shelfDays: ok ? span : null, expiry: ok ? addDays(today, span) : null, generic };
  }

  // 依品名關鍵字猜類別與常見存放位置(新增物品時的建議,使用者可改)。找不到回傳 null。
  const NAME_HINTS = [
    // 容易被後面的字誤判的詞放最前面(例:雞蛋含「雞」、牛油果含「牛」、豬油含「豬」、山藥含「藥」)
    // 名字帶「油」「藥」但不能吃、也不是人用藥的東西,要擋在調味料與藥品規則之前
    ['藥品', '藥箱', ['綠油精', '白花油', '萬金油', '清涼油']],
    ['保養品', '櫃子', ['精油', '指甲油', '護甲油', '指緣油', '髮油', '按摩油', '護膚油', '護唇油', '身體油', '嬰兒油', '美容油', '潔顏油', '洗臉油', '刮鬍油', '頭皮油', '荷荷巴油', '玫瑰果油', '牙間刷']],
    ['日用品', '櫃子', ['機油', '潤滑油', '煤油', '燈油', '去漬油', '針車油', '護木油', '齒輪油', '煞車油', '蟑螂藥', '老鼠藥', '螞蟻藥', '黏鼠板', '滅火器', '乾燥劑', '除臭劑', '樟腦丸', '蠟燭', '打火機', '膠水', '墨水匣']],
    ['蔬菜', '冷藏', ['山藥'], 10],
    ['蔬菜', '冷藏', ['牛蒡', '牛番茄', '牛蕃茄', '雞腿菇']],
    // 地瓜葉是葉菜,不能跟著地瓜放 10 天;生魚片當天吃
    ['蔬菜', '冷藏', ['地瓜葉'], 4],
    // 油條是當天的早餐,不是油;米苔目、河粉、粄條是生鮮米食
    ['其他', '常溫', ['油條'], 1],
    ['其他', '常溫', ['乾河粉', '乾粄條'], 180],
    ['其他', '冷藏', ['米苔目', '河粉', '粄條'], 2],
    ['肉類', '冷藏', ['生魚片'], 1],
    // 煮好的菜與湯:名字裡有蛋、蘿蔔、地瓜、泡菜、酸菜,但只能放幾天
    ['其他', '常溫', ['八寶粥']],
    ['其他', '冷藏', ['番茄炒蛋', '蕃茄炒蛋', '蛋花湯', '蘿蔔湯', '地瓜粥', '南瓜粥', '泡菜鍋', '泡菜豬肉', '酸菜魚', '酸菜白肉', '酸辣湯', '獅子頭', '關東煮', '炒麵', '腸粉', '菜脯蛋'], 3],
    ['飲料', '冷藏', ['珍珠奶茶', '手搖'], 1],
    ['調味料', '常溫', ['烤肉醬', '柚子醬', '番茄糊', '蕃茄糊']],
    ['乳製品', '冷藏', ['奶酪'], 5],
    // 名字帶著蚵、魚、雞、鴨、奶油,其實是蔬菜;小白菜要在高麗菜/白菜那列(10 天)之前
    ['蔬菜', '冷藏', ['小白菜', '奶油白菜', '蚵白菜', '蚵仔白菜', '魚腥草', '雞肉絲菇', '鴨兒芹', '雞毛菜'], 4],
    ['肉類', '冷藏', ['魚豆腐'], 3],
    // 糕餅:名字裡有肉桂、油麵(奶油麵包)、蘋果,不是調味料、生麵或水果
    ['其他', '常溫', ['奶油麵包', '肉桂捲', '肉桂卷'], 4],
    ['其他', '冷藏', ['蘋果派', '紅豆餅', '車輪餅'], 3],
    ['其他', '常溫', ['龍鬚糖'], 14],
    // 名字裡帶著蔬菜、茶、鹽、酒、蘋果,其實是別類的東西
    ['日用品', '櫃子', ['便當盒', '便當袋', '沙拉脫', '菜瓜布']],
    ['藥品', '藥箱', ['咳嗽', '止咳', '喉糖漿', '枇杷膏', '人工淚液']],
    ['調味料', '常溫', ['番茄醬', '蕃茄醬', '沙茶', '沙拉醬', '美乃滋', '料理米酒', '料理酒', '壽司醋', '涼麵醬', '滷包', '滷味包']],
    ['飲料', '常溫', ['無酒精', '蘋果西打', '冬瓜茶', '冬瓜露', '蘆筍汁', '玉米茶', '玉米鬚茶', '薑茶', '薑母茶']],
    ['調味料', '常溫', ['果醬', '草莓醬', '藍莓醬', '味精']],
    // 炸物、熟肉、熟蛋:名字裡有地瓜、肉、蛋,但已經煮過,放不久
    ['其他', '冷藏', ['地瓜球'], 1],
    ['肉類', '冷藏', ['滷肉', '控肉', '焢肉', '白切肉', '蒜泥白肉'], 3],
    ['其他', '冷藏', ['滷蛋', '溫泉蛋', '溏心蛋', '糖心蛋', '水煮蛋', '蒸蛋', '粽'], 3],
    // 名字裡有蛋、薑、草莓,其實是火鍋料或甜點
    ['肉類', '冷藏', ['蛋餃'], 3],
    ['其他', '冷藏', ['撞奶', '大福'], 2],
    ['其他', '常溫', ['玉米脆片', '玉米片', '爆米花']],
    ['調味料', '常溫', ['豆腐乳', '巧克力醬', '辣椒醬', '辣椒油', '辣椒粉', '椰子油', '干貝醬', '煉乳']],
    ['乳製品', '冷藏', ['巧克力牛奶', '巧克力鮮奶', '調味乳'], 7],
    ['藥品', '藥箱', ['膠原蛋白', '維生素', 'B群', '葉酸', '鈣片', '鼻噴', '紗布']],
    ['其他', '冷藏', ['滴雞精']],
    ['藥品', '藥箱', ['生理食鹽水', '碘酒', '酒精', '優碘', '雙氧水', 'OK繃', 'ok繃', 'Ok繃']],
    ['其他', '常溫', ['壽司米', '壽司海苔', '乾香菇']],
    // 帶著「沙拉、漢堡、披薩」但不是即食品;乾貨類的蝦米、蘿蔔乾也不是生鮮
    ['調味料', '常溫', ['沙拉油', '披薩醬']],
    ['蔬菜', '冷藏', ['沙拉筍'], 5],
    ['肉類', '冷藏', ['沙拉米', '沙拉火腿']],
    ['肉類', '冷藏', ['漢堡排', '漢堡肉'], 2],
    ['乳製品', '冷藏', ['披薩起司', '披薩乳酪']],
    ['其他', '常溫', ['漢堡麵包', '漢堡包'], 4],
    ['其他', '冷藏', ['蝦米', '蝦皮', '蘿蔔乾', '菜脯', '魚乾'], 90],
    ['其他', '冷藏', ['紅豆湯', '綠豆湯', '花生湯'], 3],
    ['其他', '常溫', ['麻糬'], 2],
    ['其他', '常溫', ['果凍', '飼料', '狗糧', '貓糧']],
    ['日用品', '櫃子', ['貓砂']],
    ['水果', '冷藏', ['香水梨', '香水鳳梨', '香水檸檬']],
    ['保養品', '櫃子', ['香水']],
    // 熟食、即食品放不久:超商鮮食以當天或隔天為準;剩菜熟食冷藏 3 天(USDA 建議 3–4 天,取保守值)
    ['其他', '冷藏', ['飯糰', '飯捲', '飯卷', '便當', '壽司', '三明治', '涼麵', '沙拉', '漢堡', '披薩'], 1],
    ['其他', '冷藏', ['茶碗蒸'], 2],
    ['其他', '冷藏', ['剩菜', '剩飯', '剩湯', '熟食', '滷味', '滷菜', '味噌湯', '紫菜湯'], 3],
    ['其他', '常溫', ['紫菜']],
    ['其他', '冷藏', ['佛跳牆', '米糕'], 3],
    ['其他', '常溫', ['發糕'], 3],
    ['藥品', '藥箱', ['退熱貼']],
    ['其他', '冷凍', ['蔥油餅', '抓餅']],
    ['肉類', '冷藏', ['藥燉', '藥膳'], 3],
    ['藥品', '藥箱', ['魚油', '葉黃素']],
    ['日用品', '櫃子', ['藥皂']],
    // 乾貨、零食、糕餅:名字裡有肉、魚、蝦、水果、奶、蛋,但不是生鮮
    ['其他', '常溫', ['肉鬆', '魚鬆', '肉乾', '果乾', '葡萄乾', '莓乾', '蝦味先', '牛奶糖', '牛軋糖', '糖果', '巧克力', '蛋捲', '蛋白粉', '乳清蛋白', '能量棒', '蛋白棒', '奶粉', '麵粉', '鬆餅粉', '太白粉', '喉糖', '口香糖', '肉紙', '米果', '蜜餞', '話梅', '冬瓜糖', '蘇打餅', '瓜子', '葵花子', '仙貝', '魷魚絲', '柴魚片', '筍乾', '昆布', '米餅', '吉利丁']],
    ['其他', '常溫', ['鳳梨酥', '太陽餅', '桃酥', '月餅', '綠豆椪', '蛋黃酥', '芋頭酥', '柿餅'], 14],
    ['其他', '冷藏', ['蛋餅', '茶葉蛋', '蘿蔔糕', '豆花', '愛玉', '仙草'], 3],
    ['調味料', '常溫', ['肉桂', '蘋果醋', '蜂蜜']],
    ['飲料', '常溫', ['果汁', '檸檬汁', '葡萄汁', '莓汁', '柳丁汁', '柳橙汁', '橙汁', '番茄汁', '燕麥奶', '杏仁奶', '豆奶', '米漿']],
    ['乳製品', '冷藏', ['養樂多', '乳酸'], 14],
    ['肉類', '冷藏', ['貢丸', '火鍋料', '甜不辣', '黑輪', '米血', '燒賣', '小籠包'], 3],
    ['蔬菜', '冷藏', ['木耳', '蓮藕', '竹筍', '苦瓜', '秋葵', '四季豆', '毛豆', '冬瓜', '櫛瓜', '蘆筍', '茭白筍', '筊白筍', '荷蘭豆', '豌豆', '過貓', '海帶', '敏豆', '皇帝豆']],
    ['水果', '冷藏', ['牛油果', '酪梨', '火龍果', '雞蛋果', '榴槤', '山竹', '葡萄柚', '龍眼']],
    ['調味料', '常溫', ['豬油', '牛油', '雞粉', '雞精', '花生油', '沙拉油', '苦茶油', '魚露', '蠔油', '蝦醬', '豆瓣', '牛肉醬', '雞湯塊']],
    ['其他', '冷凍', ['水餃', '餛飩', '湯圓', '冰淇淋', '冰棒', '雪糕', '元宵', '冷凍食品', '鍋貼']],
    ['蔬菜', '冷藏', ['麵腸'], 3],
    ['蔬菜', '冷藏', ['豆腐', '豆干', '豆乾', '豆皮', '豆包'], 5],
    ['其他', '冷藏', ['鮮麵', '生麵', '油麵', '麵條', '餃子皮', '餛飩皮', '春捲皮', '潤餅皮', '年糕', '粿'], 5],
    ['其他', '冷藏', ['納豆'], 14],
    ['其他', '冷藏', ['蛋糕', '泡芙', '蛋塔', '提拉米蘇', '布朗尼'], 3],
    ['其他', '冷藏', ['蛋'], 21],
    ['其他', '常溫', ['麵包', '吐司', '土司', '貝果', '饅頭', '包子', '可頌', '馬芬', '瑪芬', '司康', '銅鑼燒'], 4],
    ['其他', '常溫', ['泡麵', '餅乾', '零食', '罐頭', '洋芋片', '麥片', '糙米', '白米', '米粉', '冬粉', '義大利麵', '堅果', '開心果', '海苔', '薑餅', '核桃', '腰果', '杏仁果', '杏仁粉', '杏仁片', '夏威夷豆', '牛軋', '羊羹', '王子麵', '科學麵', '可可粉']],
    ['藥品', '藥箱', ['藥', '普拿疼', '退燒', '感冒', '止痛', '維他命', '益生菌', '快篩', '眼藥', '消炎', '貼布', '口罩']],
    ['保養品', '櫃子', ['洗面乳', '乳液', '面膜', '精華', '防曬', '化妝水', '卸妝', '護手霜', '洗髮', '沐浴', '牙膏', '漱口水', '保濕', '口紅', '粉底', '染髮', '護唇膏', '身體乳', '牙線', '凡士林', '潤唇膏', '護脣膏']],
    ['日用品', '櫃子', ['衛生紙', '洗衣', '洗碗', '洗潔', '電池', '垃圾袋', '漂白', '柔軟精', '衛生棉', '尿布', '濕紙巾', '保鮮膜', '鋁箔', '洗手乳', '肥皂', '香皂', '牙刷', '刮鬍刀', '蚊香', '殺蟲', '芳香劑', '濾心', '濾芯', '隱形眼鏡', '棉花棒', '面紙', '紙巾', '抹布', '除濕', '暖暖包', '燈泡', '防蚊', '保險套', '烘焙紙', '小蘇打', '檸檬酸', '奶嘴']],
    // 以下為保守的冷藏天數估計(參考 USDA FoodKeeper 的一般範圍,以包裝與食材狀態為準);要放在同類別的一般列之前
    ['蔬菜', '冷藏', ['泡菜', '榨菜', '醃菜', '酸菜'], 30],
    ['乳製品', '冷藏', ['鮮奶油'], 10],
    ['乳製品', '冷藏', ['牛奶', '鮮奶', '鮮乳', '羊奶'], 7],
    ['乳製品', '冷藏', ['優格', '優酪'], 10],
    ['肉類', '冷藏', ['絞肉', '肉末', '魚', '蝦', '蟹', '花枝', '透抽', '蛤', '海鮮', '鮭', '牡蠣', '蚵', '蜆', '干貝', '小卷'], 2],
    ['肉類', '冷藏', ['雞', '豬', '牛排', '羊', '鴨', '排骨', '肉片', '肉絲', '里肌', '蹄膀'], 3],
    ['水果', '冷藏', ['草莓', '藍莓', '葡萄', '荔枝', '桑葚', '桑椹'], 5],
    ['蔬菜', '冷藏', ['高麗菜', '白菜', '蘿蔔', '馬鈴薯', '洋蔥', '南瓜', '地瓜', '玉米', '花椰'], 10],
    ['蔬菜', '冷藏', ['青江菜', '菠菜', '空心菜', '小白菜', '萵苣', '生菜', '芹菜', '韭菜', '韭黃', '芥藍', '芥蘭', '豆苗', '山蘇', '芝麻葉', '豆芽', '茼蒿', '大陸妹', '水蓮', '川七', '苜蓿芽', '菜'], 4],
    ['乳製品', '冷藏', ['牛奶', '鮮奶', '優格', '優酪', '起司', '乳酪', '奶油', '鮮奶油', '保久乳', '布丁']],
    ['肉類', '冷藏', ['雞', '豬', '牛', '羊', '鴨', '肉', '排骨', '火腿', '香腸', '培根', '熱狗', '臘腸', '魚', '蝦', '蟹', '花枝', '透抽', '蛤', '海鮮', '鮭']],
    ['水果', '冷藏', ['文旦', '蘋果', '香蕉', '葡萄', '芭樂', '柳丁', '柳橙', '橘', '柑', '西瓜', '木瓜', '芒果', '鳳梨', '草莓', '藍莓', '奇異果', '檸檬', '梨', '桃', '李', '柚', '荔枝', '蓮霧', '百香果', '棗子', '蜜棗', '枇杷', '金桔', '雪蓮果', '釋迦', '柿子', '哈密瓜', '香瓜', '水果']],
    ['蔬菜', '冷藏', ['菜', '蔥', '蒜', '薑', '菇', '蘿蔔', '番茄', '蕃茄', '黃瓜', '小黃瓜', '玉米', '地瓜', '馬鈴薯', '洋蔥', '高麗', '花椰', '青椒', '茄子', '豆芽', '南瓜', '絲瓜', '豆腐', '九層塔', '甜椒', '彩椒', '辣椒', '芋頭']],
    // 乾貨放在肉類、蔬菜之後:「蚵仔麵線」是鮮食,不是乾麵線
    ['其他', '常溫', ['麵線', '燕麥', '穀片', '薏仁', '紅棗', '枸杞']],
    ['飲料', '常溫', ['舒跑', '椰奶', '高粱', '沙士', '能量飲', '茶', '咖啡', '汽水', '可樂', '果汁', '豆漿', '掛耳', '氣泡水', '礦泉水', '運動飲料', '啤酒', '酒', '威士忌', '伏特加', '琴酒', '白蘭地']],
    ['調味料', '常溫', ['醬油', '醋', '鹽', '糖', '油', '醬', '胡椒', '味噌', '味醂', '麻油', '香料', '咖哩', '高湯', '芥末', '泡打粉', '香草精', '八角']],
    ['其他', '常溫', ['花生', '芝麻']],
  ];
  // 米和乾豆只認「名字結尾」:糯米腸、糯米椒、小米辣、紅豆麵包不是乾貨
  const DRY_GRAIN = /^米$|(?:紫|黑|糯|小|香|五穀|十穀|胚芽|蓬萊|越光)米$|(?<!蜜)(?:紅豆|綠豆|黃豆|黑豆|花豆)$/;
  // 名字以「飯」結尾的是煮好的飯(咖哩飯、油飯原本因「咖哩、油」被當調味料估一年):當剩菜熟食,冷藏 3 天
  const COOKED_RICE = /飯$/;
  // 用蔬果做成的東西(地瓜粉、芒果乾、酪梨油、水果茶)不能照生鮮估:關鍵字比到蔬菜/水果後,再看名字結尾。
  // 依序比對;結果 null 表示寧可不認(湯包可能是沖泡包,也可能是小籠湯包)。九層塔、豆乾不算
  const MADE_FROM = [
    [/湯包$/, null],
    [/(?:蒜|蒜頭|薑|薑黃|辣椒|洋蔥|胡椒)[粉汁]$|[油醬]$/, { category: '調味料', location: '常溫' }],
    [/濃湯$|(?<!九層)塔$/, { category: '其他', location: '冷藏', days: 3 }],
    [/[酒茶汁]$/, { category: '飲料', location: '常溫' }],
    [/冰$/, { category: '其他', location: '冷凍' }],
    [/[粉籽糖]$|(?<!豆)乾$|花生$|糖葫蘆$/, { category: '其他', location: '常溫' }],
  ];
  // 寵物食品:名字裡常有肉、魚、奶,但不能照生鮮估(貓肉泥原本當肉類放 3 天)。熱狗、熊貓餅乾不算
  const PET_FOOD = /寵物|化毛|潔牙骨|飼料|犬糧|(?:幼犬|幼貓)(?!.*(?:墊|窩|籠))|(?<!熱)狗(?:罐|糧|食(?!譜)|零食|肉乾|肉泥|鮮食|餅乾|點心)|(?<!熊)貓(?:罐|糧|食(?!譜)|零食|肉乾|肉泥|鮮食|餅乾|點心|條|草)/;
  const PET_SUPPLY = /砂|洗|巾|尿|墊|梳|藥|碗|玩具/; // 寵物用品不是食品,交給後面的一般規則
  // 臘味、烏魚子是醃製乾燥品,比生鮮肉耐放;只認名字結尾的食材本身,炒好的菜與蘿蔔糕不算
  const CURED = /(?:臘肉|臘腸|臘味|肝腸|烏魚子)(?:禮盒)?$/;
  const COOKED_WORD = /炒|蒸|煮|燉|湯|煲/;
  const CANNED = { category: '其他', location: '常溫', days: 365 };
  const PACK_SIZE = /[\d.]+(?:公斤|公克|毫升|公升|ml|kg|g|l|斤|包|袋|瓶|罐|盒)?$/i;
  function guessCategory(name) {
    const n = String(name || '').replace(/\s+/g, ''); if (!n) return null;
    if (/^冷凍|冷凍$/.test(n) && n.length > 2) { // 「冷凍雞胸肉」→ 肉類放冷凍;猜不到類別則歸其他
      const g = guessCategory(n.replace(/冷凍/g, '')); return { category: g ? g.category : '其他', location: '冷凍' };
    }
    if (PET_FOOD.test(n) && !PET_SUPPLY.test(n)) return /鮮食|生食|生肉/.test(n) ? { category: '其他', location: '冷藏', days: 3 } : { category: '其他', location: '常溫', days: 180 };
    const bare = n.replace(PACK_SIZE, '');
    // 現做/冷藏豆漿、米漿放不久;保久包裝仍照一般飲料(天數為保守估計,以包裝為準)
    if (/(?:豆漿|米漿)$/.test(bare) && !/保久|鋁箔|利樂/.test(n)) return { category: '飲料', location: '冷藏', days: 3 };
    // 未開罐的罐頭:高酸性食品建議 12–18 個月,取保守的一年(Clemson HGIC 3505)
    if (/罐頭$/.test(bare)) return Object.assign({}, CANNED);
    // 參考 FoodSafety.gov 冷藏表的硬質香腸 2–3 週;烏魚子取 30 天,皆以包裝為準
    if (CURED.test(bare) && !COOKED_WORD.test(bare)) return { category: '肉類', location: '冷藏', days: /烏魚子/.test(bare) ? 30 : 21 };
    if (DRY_GRAIN.test(n.replace(/[\d.]+(?:公斤|公克|台斤|kg|g|斤|包|袋)?$/i, ''))) return { category: '其他', location: '常溫', days: 180 };
    if (COOKED_RICE.test(n.replace(/[\d.]+(?:公斤|公克|kg|g|包|盒|碗)?$/i, ''))) return { category: '其他', location: '冷藏', days: 3 };
    for (const [category, location, words, days] of NAME_HINTS) {
      if (!words.some(w => n.includes(w))) continue;
      if (category === '蔬菜' || category === '水果') {
        const base = n.replace(PACK_SIZE, ''), made = MADE_FROM.find(([re]) => re.test(base));
        if (made) return made[1] && Object.assign({}, made[1]);
      }
      // 「鮪魚罐、玉米罐」是罐頭,不能照生鮮估
      if (/罐$/.test(bare) && ['肉類', '蔬菜', '水果'].includes(category)) return Object.assign({}, CANNED);
      return days ? { category, location, days } : { category, location };
    }
    return null;
  }

  // 一次新增多項:每行(或以逗號、頓號分隔)一個品名,可加數量(「鮮奶 x2」「雞蛋 2盒」);
  // 依品名猜類別/位置/保存天數,全部標為估算。同名會合併數量。回傳 { items, skipped }
  // 「11/20」「11月20日」「2026-11-20」→ YYYY-MM-DD;沒寫年份時取今天起 30 天前以後的最近一次
  function bulkDate(y, mo, d, today) {
    const tt = parseDay(today); if (tt === null) return null;
    if (y) { const s = `${y}-${pad(+mo)}-${pad(+d)}`; return parseDay(s) !== null ? s : null; }
    const yr = new Date(tt).getUTCFullYear();
    for (const yy of [yr - 1, yr, yr + 1]) { // 去年也要看:1 月初打「12/30」是剛過期,不是一年後
       const s = `${yy}-${pad(+mo)}-${pad(+d)}`, t = parseDay(s); if (t !== null && t >= tt - 30 * 86400000) return s; }
    return null;
  }
  // 從行尾取出到期日:「12/3」「12月3號」「115/12/3」(民國)「20261203」,前面可有「有效期限:」,外面可有括號
  const DATE_LABEL = '(?:有效期限|有效日期|有效期至|有效期|有效至|保存期限|保存期|保存至|保存到|賞味期限|賞味期|過期日期|過期日|到期日|效期|期限|到期|best before|use by|exp(?:iry)?\\.?)';
  const DATE_TAIL = new RegExp(`^(.*?)\\s*[(\\uff08【]?\\s*(?:${DATE_LABEL}\\s*[:\\uff1a]?\\s*)?(?:(?:民國)?\\s*(?<!\\d)(\\d{4}|1\\d{2})[-/.年])?(?<!\\d)(\\d{1,2})[-/.月](\\d{1,2})[日號]?\\s*(?:前|止|到期|過期)?\\s*[)\\uff09】]?$`, 'i');
  const DATE_SOLID = new RegExp(`^(.*?)(?:\\s+|${DATE_LABEL}\\s*[:\\uff1a]?\\s*)(20\\d{2})(\\d{2})(\\d{2})$`, 'i');
  // 只標年月(藥品、保養品常見):「2027/05」「2027年5月」「115年5月」,與拍照辨識相同,取該月最後一天
  const DATE_MONTH = new RegExp(`^(.*?)(?:\\s+|${DATE_LABEL}\\s*[:\\uff1a]?\\s*)(?:(?:民國)?(1\\d{2})年(\\d{1,2})月|(20\\d{2})[-/.年](\\d{1,2})月?|(\\d{1,2})[-/.](20\\d{2}))\\s*(?:到期|過期)?$`, 'i');
  // 年份寫在最後(進口品、美式或歐式):只有看得出哪個是月、哪個是日才認,「05/12/2026」不猜
  const DATE_YEAR_LAST = new RegExp(`^(.*?)(?:\\s+|${DATE_LABEL}\\s*[:\\uff1a]?\\s*)(\\d{1,2})([-/.])(\\d{1,2})\\3(20\\d{2})\\s*(?:到期|過期)?$`, 'i');
  function yearLast(a, b, y) {
    const md = a <= 12 && (b > 12 || a === b) ? [a, b] : b <= 12 && a > 12 ? [b, a] : null;
    const s = md && `${y}-${pad(md[0])}-${pad(md[1])}`;
    return s && parseDay(s) !== null ? s : null;
  }
  // 口語日期:一定要跟品名隔開(空格或「到期日:」之類的標籤),免得切到品名
  const DATE_REL = new RegExp(`^(.*?)(?:\\s+|${DATE_LABEL}\\s*[:\\uff1a]?\\s*)(今天|明天|大後天|後天|(\\d{1,3}|[一二兩三四五六七八九十]{1,3})天後|(?:還有|剩下|剩)(\\d{1,3}|[一二兩三四五六七八九十]{1,3})天)\\s*(?:到期|過期)?$`, 'i');
  // 星期寫法,同樣要和品名隔開:「週五」=今天起最近的週五;「這週五」=本週(週一起算,可能已過);「下週五」=下一週;「週末」取週六
  const DATE_WEEK = new RegExp(`^(.*?)(?:\\s+|${DATE_LABEL}\\s*[:\\uff1a]?\\s*)(這|本|下)?(?:個)?(?:(?:週|周|星期|禮拜)([一二三四五六日天])|(週末|周末))\\s*(?:到期|過期)?$`, 'i');
  const weekIndex = day => (new Date(parseDay(day)).getUTCDay() + 6) % 7; // 週一=0 … 週日=6
  const weekdayName = day => (parseDay(day) === null ? '' : '一二三四五六日'[weekIndex(day)]);
  function weekDate(prefix, ch, today) {
    const now = weekIndex(today), to = ch ? '一二三四五六日'.indexOf(ch === '天' ? '日' : ch) : 5;
    if (prefix === '下') return addDays(today, 7 - now + to);
    if (!ch) return addDays(today, Math.max(0, to - now)); // 週日打「週末」就是今天
    return addDays(today, prefix ? to - now : (to - now + 7) % 7);
  }
  // 「兩週後」「剩3個月」「半年後」「月底」「下個月底」「明年底」:同樣要和品名隔開。
  // 沒寫「後/剩」的「6個月」「1年」常是適用月齡或規格,「下個月」指哪天不明,都不認
  const SPAN_N = '(\\d{1,3}|半|[一二兩三四五六七八九十]{1,3})';
  const SPAN_UNIT = '(週|周|(?:個)?(?:星期|禮拜)|個月|年)';
  const DATE_SPAN = new RegExp(`^(.*?)(?:\\s+(?:到|至)?|${DATE_LABEL}\\s*[:\\uff1a]?\\s*)(?:(?:再|過)?${SPAN_N}${SPAN_UNIT}後|(?:還有|剩下|剩)${SPAN_N}${SPAN_UNIT}|(這個|這|本|下個|下)?月底|(今|明|20\\d{2})?(年)底)\\s*(?:到期|過期)?$`, 'i');
  function spanDate(n, unit, today) {
    if (n === '半') return unit === '年' ? addMonths(today, 6) : unit === '個月' ? addDays(today, 15) : null;
    const k = cnNumber(n); if (!(k >= 1)) return null;
    if (unit === '年') return k <= 20 ? addMonths(today, k * 12) : null;
    if (unit === '個月') return k <= 120 ? addMonths(today, k) : null;
    return k <= 104 ? addDays(today, k * 7) : null;
  }
  // 日期前的標籤與分隔符號(「鮮奶 到 12/5」「鮮奶: 12/5」「鮮奶 - 12/5」)不是品名的一部分;數字後的符號保留,交給後面的「認不準就略過」
  const stripSep = s => s.replace(/(?<=[^\d\s])\s*(?:[:\uff1a\u2192\u2013\u2014-]|->)+$/, '').trim();
  const stripLabel = s => stripSep(stripSep(s.trim()).replace(new RegExp(`\\s*${DATE_LABEL}\\s*(?:到|至)?\\s*[:\\uff1a]?$`, 'i'), '').replace(/(?:\s+(?:到|至)|(?<=[^\s簽報周])到)$/, ''));
  // 日期寫在品名前面:要有「效期/到期」之類的字或完整年份才認(「1/2 高麗菜」可能是半顆)
  const LEAD_MD = '(?:(?:20\\d{2}|1\\d{2})[-/.])?\\d{1,2}[-/.月]\\d{1,2}[日號]?';
  const DATE_LEAD = new RegExp(`^(?:${DATE_LABEL}\\s*[:\\uff1a]?\\s*(${LEAD_MD})|(${LEAD_MD})\\s*(?:到期|過期)|(20\\d{2}[-/.]\\d{1,2}[-/.]\\d{1,2}))\\s+(\\D.*)$`, 'i');
  const dateLast = s => { const m = DATE_LEAD.exec(s); return m ? `${m[4]} ${m[1] || m[2] || m[3]}` : s; };
  function monthEnd(y, mo) {
    if (!(mo >= 1 && mo <= 12)) return null;
    return `${y}-${pad(mo)}-${pad(new Date(Date.UTC(y, mo, 0)).getUTCDate())}`;
  }
  // 全形的數字、斜線、乘號、空格換成半形(中文輸入法全形模式、貼上的文字);其他全形字不動
  function halfWidth(text) {
    return String(text || '').replace(/[\uFF10-\uFF19\uFF0F\uFF58\uFF38\uFF0A]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
      .replace(/\u3000/g, ' ').replace(/(\d)([\uFF0E\uFF0D])(?=\d)/g, (_, d, p) => d + (p === '\uFF0E' ? '.' : '-'));
  }
  // 日期後面常附星期(「12/20(日)」「12/20 週日」),不拿掉會整串黏在品名裡。
  // 括號寫法一律拿掉;沒括號的要和那個日期的星期相符才拿掉(「高麗菜 1/2 週五」的 1/2 是半顆)
  const DAY_NOTE = /((?:(20\d{2}|1\d{2})[-/.年])?(?<!\d)(\d{1,2})[-/.月](\d{1,2})[日號]?|(?<!\d)(20\d{2})(\d{2})(\d{2}))(?:\s*[(（]\s*(?:週|周|星期|禮拜)?[一二三四五六日天]\s*[)）]|\s*(?:週|周|星期|禮拜)([一二三四五六日天])(?=$|[\s,，、;；)）]|到期|過期|前|止))/gm;
  function dropWeekday(text, today) {
    return String(text || '').replace(DAY_NOTE, (all, date, y, mo, d, y8, mo8, d8, bare) => {
      if (!bare) return date;
      const year = y8 || (y && (y.length === 3 ? +y + 1911 : y)), month = +(mo8 || mo), day = +(d8 || d);
      // 沒寫年份時,用和讀到期日一樣的方式推年份
      const full = year ? `${year}-${pad(month)}-${pad(day)}` : (splitDate(`x ${month}/${day}`, today) || {}).date;
      const want = bare === '天' ? '日' : bare;
      return weekdayName(full) === want ? date : all;
    });
  }
  // 只寫幾號:要有「到期/期限/到」這類字才認(「5號電池」是尺寸),也要和品名隔開
  const DATE_DAY = new RegExp(`^(.*?)(?:(?:\\s+(?:\u5230|\u81f3)\\s*|(?<![\\s\\d\u7c3d\u5831\u5468])\u5230|${DATE_LABEL}\\s*(?:\u5230|\u81f3)?\\s*[:\\uff1a]?\\s*)(\\d{1,2})[\u865f\u65e5]\\s*(?:\u524d|\u6b62|\u5230\u671f|\u904e\u671f)?|\\s+(\\d{1,2})[\u865f\u65e5]\\s*(?:\u6b62|\u5230\u671f|\u904e\u671f)|(?<![\\d\\s])(\\d{1,2})[\u865f\u65e5]\\s*(?:\u5230\u671f|\u904e\u671f))$`, 'i');
  // 本月的那一天;已經過了超過 3 天才算下個月(剛過的寧可顯示過期,不要晚估一個月)。
  // 月初也一樣:12/1 打「30號」是昨天(11/30),不是 12/30
  function dayOnly(d, today) {
    if (parseDay(today) === null) return null;
    const y = +today.slice(0, 4), m = +today.slice(5, 7);
    const last = `${m === 1 ? y - 1 : y}-${pad(m === 1 ? 12 : m - 1)}-${pad(d)}`, ago = daysLeft(last, today);
    if (ago !== null && ago >= -3) return last;
    const next = +today.slice(8, 10) - d > 3;
    const s = `${y + (next && m === 12 ? 1 : 0)}-${pad(next ? m % 12 + 1 : m)}-${pad(d)}`;
    return parseDay(s) !== null ? s : null;
  }
  // 寫明是到期日、但沒有這一天(4/31到期、平年的 29號到期):整行請使用者改,不能把日期留在品名裡改用估算
  const SAYS_EXPIRY = new RegExp(`${DATE_LABEL}|(?:前|止|到期|過期)\\s*[)\\uff09】]?$`, 'i');
  function noSuchDay(text, today) {
    if (parseDay(today) === null) return false;
    const tm = DATE_THIS.exec(text);
    if (tm) return !thisMonth(tm[2], tm[3], today);
    const c = DATE_CAL.exec(text);
    if (c) return !!(c[4] || c[5]) && !calDate(c[2], c[3], c[4] || c[5], c[6], today);
    const s = DATE_SOLID.exec(text);
    if (s) return +s[3] >= 1 && +s[3] <= 12 && !bulkDate(s[2], s[3], s[4], today);
    const t = DATE_TAIL.exec(text);
    if (t) return SAYS_EXPIRY.test(text) && !bulkDate(t[2] && t[2].length === 3 ? +t[2] + 1911 : t[2], t[3], t[4], today);
    const d = DATE_DAY.exec(text);
    return !!d && !/月$/.test(stripLabel(d[1])) && !dayOnly(+(d[2] || d[3] || d[4]), today);
  }
  // 因為日期有問題而沒加入的行,講出原因
  function dateProblemText(problems) {
    return [['buy', '購買日要是今天以前的日期'], ['day', '沒有這一天']].map(([why, label]) => {
      const rows = (problems || []).filter(p => p.why === why);
      return rows.length ? `${label}，沒有加入：${rows.slice(0, 3).map(p => p.raw).join('、')}${rows.length > 3 ? ` 等 ${rows.length} 行` : ''}` : '';
    }).filter(Boolean).join('\n');
  }
  // 「明年3月5日」「明年12/30」「明年3月」「明年6月底」「12月底」:同樣要和品名隔開。
  // 寫了今年/明年就照那一年;只寫「3月底」的年份推法和沒寫年份的月日相同
  const DATE_CAL = new RegExp(`^(.*?)(?:\\s+(?:\u5230|\u81f3)?|${DATE_LABEL}\\s*[:\\uff1a]?\\s*)(?:(\u4eca\u5e74|\u660e\u5e74|\u5f8c\u5e74)\\s*(\\d{1,2})(?:\u6708(?:\u4efd)?(?:(\\d{1,2})[\u65e5\u865f]?|\u5e95)?|[/.](\\d{1,2})[\u65e5\u865f]?)|(\\d{1,2})\u6708\u5e95)\\s*(?:(?:\u4e4b|\u4ee5)?\u524d(?:\\s*(?:\u8981|\u5f97)?(?:\u559d|\u5403|\u7528)\u5b8c)?|\u6b62|\u5230\u671f|\u904e\u671f)?$`, 'i');
  function calDate(yearWord, month, day, endMonth, today) {
    const y = +today.slice(0, 4), mo = +(month || endMonth);
    if (!(mo >= 1 && mo <= 12)) return null;
    if (yearWord) {
      const year = y + ['\u4eca\u5e74', '\u660e\u5e74', '\u5f8c\u5e74'].indexOf(yearWord);
      return day ? bulkDate(year, mo, day, today) : monthEnd(year, mo);
    }
    return [y - 1, y, y + 1].map(yy => monthEnd(yy, mo)).find(d => daysLeft(d, today) >= -30) || null;
  }
  // 「本月20日」「這個月20號到期」:寫明是本月,過了就照實顯示過期。「下個月5號」是下一個月的那天
  const DATE_THIS = new RegExp(`^(.*?)(?:\\s+(?:\u5230|\u81f3)?|(?<![\\s\u7c3d\u5831\u5468])\u5230|${DATE_LABEL}\\s*(?:\u5230|\u81f3)?\\s*[:\\uff1a]?)\\s*(\u672c|\u9019\u500b|\u9019|\u4e0b\u500b|\u4e0b)\u6708\\s*(\\d{1,2})[\u65e5\u865f]\\s*(?:(?:\u4e4b|\u4ee5)?\u524d|\u6b62|\u5230\u671f|\u904e\u671f)?$`, 'i');
  const thisMonth = (word, d, today) => {
    // \u4e0b = 下
    const first = `${today.slice(0, 8)}01`, s = `${(word[0] === '\u4e0b' ? addMonths(first, 1) : first).slice(0, 8)}${pad(+d)}`;
    return parseDay(s) !== null ? s : null;
  };
  // 語音輸入常打成國字:「十二月二十日」「本月二十號」「二十號到期」換成數字,後面照一般日期讀。
  // 要有「日/號」而且寫在一段的結尾,品名裡的「三月一號米」不動
  const CN_DAY = '(\u4e09\u5341\u4e00?|\u4e8c?\u5341[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d]?|[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d])';
  const CN_MONTH_DAY = new RegExp(`(\u5341[\u4e00\u4e8c]?|[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d])\u6708${CN_DAY}([\u65e5\u865f])(?=$|[\\s,\\uff0c\u3001;\\uff1b)\\uff09@]|\u5230\u671f|\u904e\u671f|\u524d|\u6b62)`, 'gm');
  const CN_DAY_ONLY = new RegExp(`(?<=(?:\u672c|\u9019\u500b|\u9019|\u4e0b\u500b|\u4e0b)\u6708|\\s)${CN_DAY}([\u65e5\u865f])(?=\\s*(?:\u5230\u671f|\u904e\u671f))|(?<=(?:\u672c|\u9019\u500b|\u9019|\u4e0b\u500b|\u4e0b)\u6708)${CN_DAY}([\u65e5\u865f])`, 'g');
  const cnDates = text => text
    .replace(CN_MONTH_DAY, (_, m, d, unit) => `${cnNumber(m)}\u6708${cnNumber(d)}${unit}`)
    .replace(CN_DAY_ONLY, (_, d1, u1, d2, u2) => `${cnNumber(d1 || d2)}${u1 || u2}`);
  function splitDate(text, today) {
    const tm = DATE_THIS.exec(text);
    if (tm) {
      const name = stripLabel(tm[1]), date = parseDay(today) === null ? null : thisMonth(tm[2], tm[3], today);
      return name && date ? { name, date } : null;
    }
    const cal = DATE_CAL.exec(text);
    if (cal) {
      const name = stripLabel(cal[1]); if (!name || parseDay(today) === null) return null;
      const date = calDate(cal[2], cal[3], cal[4] || cal[5], cal[6], today);
      return date ? { name, date } : null;
    }
    const rel = DATE_REL.exec(text);
    if (rel) {
      const name = stripLabel(rel[1]), fixed = { 今天: 0, 明天: 1, 後天: 2, 大後天: 3 }[rel[2]];
      const days = fixed !== undefined ? fixed : cnNumber(rel[3] || rel[4]);
      return name && days >= 0 && days <= 999 && parseDay(today) !== null ? { name, date: addDays(today, days) } : null;
    }
    const wk = DATE_WEEK.exec(text);
    if (wk) {
      const name = stripLabel(wk[1]);
      return name && parseDay(today) !== null ? { name, date: weekDate(wk[2], wk[3], today) } : null;
    }
    const sp = DATE_SPAN.exec(text);
    if (sp) {
      const name = stripLabel(sp[1]); if (!name || parseDay(today) === null) return null;
      const year = +today.slice(0, 4), month = +today.slice(5, 7);
      let date;
      if (sp[2] || sp[4]) date = spanDate(sp[2] || sp[4], sp[3] || sp[5], today);
      else if (sp[8]) date = `${/^20/.test(sp[7] || '') ? sp[7] : year + (sp[7] === '明' ? 1 : 0)}-12-31`;
      else {
        const next = /^下/.test(sp[6] || '') ? 1 : 0;
        date = monthEnd(year + (next && month === 12 ? 1 : 0), next ? month % 12 + 1 : month);
      }
      return date ? { name, date } : null;
    }
    const mm = DATE_MONTH.exec(text);
    if (mm) {
      const name = stripLabel(mm[1]), date = monthEnd(mm[2] ? +mm[2] + 1911 : +(mm[4] || mm[7]), +(mm[3] || mm[5] || mm[6]));
      return name && date ? { name, date } : null;
    }
    const yl = DATE_YEAR_LAST.exec(text);
    if (yl) {
      const name = stripLabel(yl[1]), date = yearLast(+yl[2], +yl[4], yl[5]);
      return name && date ? { name, date } : null;
    }
    const m = DATE_SOLID.exec(text) || DATE_TAIL.exec(text);
    if (!m) {
      const dd = DATE_DAY.exec(text); if (!dd) return null;
      const name = stripLabel(dd[1]), date = dayOnly(+(dd[2] || dd[3] || dd[4]), today);
      return name && date && !/\u6708$/.test(name) ? { name, date } : null; // 「下下個月 5號」這類不猜
    }
    const name = stripLabel(m[1]); if (!name) return null;
    const year = m[2] && m[2].length === 3 ? +m[2] + 1911 : m[2];
    const date = bulkDate(year, m[3], m[4], today);
    return date ? { name, date } : null;
  }
  // 包裝上只印保存期限的長度(「製造日期 2026/11/1 保存期限6個月」)。一定要有「保存/賞味」字樣;
  // 「開封後冷藏保存7天」前面不是空格,不會比到(那是開封後的天數)
  const SHELF_WORDS = '(?:保存期限|保存期間|保存天數|保存期|賞味期限|賞味期間)';
  const SHELF_LEN = '(\\d{1,3}|半|[一二兩三四五六七八九十]{1,3})\\s*(天|週|周|個星期|個禮拜|個月|年)';
  const SHELF_BODY = `${SHELF_WORDS}\\s*(?:為|:|\\uff1a)?\\s*${SHELF_LEN}`;
  const SHELF_SPAN = new RegExp(`(?<![^\\s(\\uff08])${SHELF_BODY}(?![^\\s)\\uff09])`);
  const SHELF_ONLY = new RegExp(`^[(\\uff08]?\\s*${SHELF_BODY}\\s*[)\\uff09]?$`);
  // from 起算的到期日;長度不合理回傳 null
  function shelfEnd(n, unit, from) {
    if (unit === '天') { const k = cnNumber(n); return k >= 1 ? addDays(from, k) : null; }
    return spanDate(n, unit.replace(/^個(?=星期|禮拜)/, ''), from);
  }
  function takeShelf(line) {
    const m = SHELF_SPAN.exec(line);
    if (!m || shelfEnd(m[1], m[2], '2000-01-01') === null) return { span: null, line };
    return { span: [m[1], m[2]], line: `${line.slice(0, m.index)} ${line.slice(m.index + m[0].length)}`.replace(/[(（]\s*[)）]/g, ' ').replace(/\s+/g, ' ').trim() };
  }

  // 一行打了好幾組「品名 日期」(「牛奶 12/20 雞蛋 12/30」):拆開,不然前一組會黏進品名。
  // 整行都是這個形狀才拆;品名位置出現日期標籤、位置詞就不拆
  const PAIR_DATE = '(?:(?:20\\d{2}|1\\d{2})[-/.])?\\d{1,2}(?:[/.]\\d{1,2}|月\\d{1,2}[日號]?)';
  const PAIR_QTY = '(?:\\s*[x×*X]\\s*\\d{1,2}|\\s+\\d{1,2}[瓶盒包袋罐杯箱顆個條])?';
  const PAIR = `[^\\d\\s]*[\\u4e00-\\u9fff][^\\d\\s]*${PAIR_QTY}\\s+${PAIR_DATE}${PAIR_QTY}`;
  const PAIRS = new RegExp(`^${PAIR}(?:\\s+${PAIR})+$`);
  const NOT_PAIR_NAME = /^(?:製造|生產|出廠|購|買|開封|有效|保存|賞味|效期|期限|到期|過期|至|到|exp)|^(?:放)?(?:冷藏|冷凍|常溫|冰箱|櫥櫃|櫃子|藥櫃|藥箱)|(?:日期|期限|效期|到期|製造|購買|購入|開封|買的?)$/i;
  function splitPairs(line) {
    if (!PAIRS.test(line)) return [line];
    const found = line.match(new RegExp(PAIR, 'g'));
    return found.some(x => NOT_PAIR_NAME.test(x.split(/\s+/)[0])) ? [line] : found;
  }

  // 「製造日期 12/1」「12/3 買的」不是到期日:分開記成製造日期、購買日。
  // 「製造」「購買」這類短詞要和品名隔開(「日本製造」是品名)
  const ANY_DATE = '(?:(?:(?:民國)?(?:20\\d{2}|1\\d{2})[-/.年])?(?<!\\d)\\d{1,2}[-/.月]\\d{1,2}[日號]?(?:[-/.]20\\d{2})?|(?<!\\d)20\\d{6}|(?<!\\d)\\d{1,2}[-/.]20\\d{2})(?![\\d/.-])';
  const APART = '(?<![^\\s(\\uff08])'; // 前面是開頭、空格或左括號
  const otherDate = (long, short) => new RegExp(`(?:(?:${long})|${APART}(?:${short}))\\s*[:\\uff1a]?\\s*(${ANY_DATE})`, 'i');
  const otherDateAfter = words => new RegExp(`${APART}(${ANY_DATE})\\s*(?:${words})(?![^\\s)\\uff09])`, 'i');
  const MFG_DATE = [otherDate('製造日期|製造日|生產日期|出廠日期', '製造|mfg\\.?|mfd\\.?'), otherDateAfter('製造')];
  const BUY_DATE = [otherDate('購買日期|購買日|購入日期|購入日', '購買|購入'), otherDateAfter('購買|購入|買的|買')];
  // 沒讀成製造/購買日的(日期寫法不明、未來的日期)和開封日:整行略過讓使用者改,不能默默當到期日
  const NOT_EXPIRY = [otherDate('製造日期|製造日|生產日期|出廠日期|購買日期|購買日|購入日|開封日', '製造|mfg\\.?|mfd\\.?|購買|購入|開封'), otherDateAfter('製造|購買|購入|買的|買|開封')];
  // 已經發生的日子:沒寫年份取今天以前最近的一次;只有年月算當月 1 號;未來的日期回傳 null
  // maxAgo:沒寫年份時最多回推幾天
  function pastDay(text, today, maxAgo = 366) {
    const t = text.replace(/[日號]$/, '');
    let m, s = null;
    if ((m = /^(?:民國)?(20\d{2}|1\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})$/.exec(t) || /^(20\d{2})(\d{2})(\d{2})$/.exec(t))) s = `${m[1].length === 3 ? +m[1] + 1911 : m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
    else if ((m = /^(\d{1,2})([-/.])(\d{1,2})\2(20\d{2})$/.exec(t))) s = yearLast(+m[1], +m[3], m[4]);
    else if ((m = /^(\d{1,2})[-/.](20\d{2})$/.exec(t))) s = `${m[2]}-${pad(+m[1])}-01`;
    else if ((m = /^(\d{1,2})[-/.月](\d{1,2})$/.exec(t))) {
      const y = +today.slice(0, 4);
      s = [y, y - 1].map(yy => `${yy}-${pad(+m[1])}-${pad(+m[2])}`).find(d => parseDay(d) !== null && d <= today && -daysLeft(d, today) <= maxAgo) || null;
    }
    return s && parseDay(s) !== null && s <= today ? s : null;
  }
  // 沒寫年份的購買日如果得回推超過 300 天(12 月初打「12/30 買」),多半是打錯,不當成去年買的
  function takePast(line, patterns, today) {
    const maxAgo = patterns === BUY_DATE ? 300 : 366;
    for (const re of patterns) {
      const m = re.exec(line), date = m && pastDay(m[1], today, maxAgo);
      if (date) return { date, line: `${line.slice(0, m.index)} ${line.slice(m.index + m[0].length)}`.replace(/[(\uff08]\s*[)\uff09]/g, ' ').replace(/\s+/g, ' ').trim() };
    }
    return { date: null, line };
  }

  // 「鮮奶 昨天買」「昨天買的鮮奶」:購買日往前推
  const BUY_AGO = new RegExp(`(?<![^\\s(\\uff08])(\u4eca\u5929|\u6628\u5929|\u524d\u5929)(?:\u525b)?(?:\u8cb7\u7684|\u8cb7|\u8cfc\u5165)(?![^\\s)\\uff09])|^(\u4eca\u5929|\u6628\u5929|\u524d\u5929)(?:\u525b)?\u8cb7\u7684\\s*(?=\\S)`);
  function takeAgo(line, today) {
    const m = BUY_AGO.exec(line); if (!m || parseDay(today) === null) return { date: null, line };
    const date = addDays(today, -{ '\u4eca\u5929': 0, '\u6628\u5929': 1, '\u524d\u5929': 2 }[m[1] || m[2]]);
    return { date, line: `${line.slice(0, m.index)} ${line.slice(m.index + m[0].length)}`.replace(/[(\uff08]\s*[)\uff09]/g, ' ').replace(/\s+/g, ' ').trim() };
  }

  // 品名和日期分兩行(照著包裝打、從別處貼上):「鮮奶↵有效期限 12/20」「製造日期↵2026.12.01」接回同一行。
  // 沒有任何標籤的日期行,要寫了年份而且還沒過才接(「12/3」單獨一行常是分段用的日期標題)
  const LONE_DATE = `(?:${ANY_DATE}|20\\d{2}[-/.年]\\d{1,2}月?(?![\\d/.-]))`;
  const MFG_WORD = '製造日期|製造日|生產日期|出廠日期|製造|mfg\\.?|mfd\\.?';
  const BUY_WORD = '購買日期|購買日|購入日期|購入日|購買|購入';
  const BARE_DATE = new RegExp(`^${LONE_DATE}\\s*(?:前|止|到期|過期)?$`, 'i');
  // 行尾是標籤、日期在下一行:長的標籤可以接在品名後面,「製造」「購買」這類短詞要自己一行
  const LABEL_END = new RegExp(`(?:(?:^|.)(?:${DATE_LABEL}|製造日期|製造日|生產日期|出廠日期|購買日期|購買日|購入日期|購入日)|^(?:製造|mfg\\.?|mfd\\.?|購買|購入))\\s*[:\\uff1a]?$`, 'i');
  const DATE_LINE = new RegExp(`^[(\\uff08【]?\\s*(?:(${MFG_WORD})|(${BUY_WORD})|(${DATE_LABEL}))?\\s*[:\\uff1a]?\\s*(${LONE_DATE})\\s*(製造|購買|購入|買的|買|前|止|到期|過期)?\\s*[)\\uff09】]?$`, 'i');
  function joinDateLines(lines, today) {
    const paired = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim(), next = (lines[i + 1] || '').trim();
      if (LABEL_END.test(line) && BARE_DATE.test(next)) { paired.push(`${line} ${next}`); i++; } else paired.push(line);
    }
    const out = [];
    for (const line of paired) {
      const m = DATE_LINE.exec(line), prev = out[out.length - 1];
      // 「保存期限 6個月」自己一行:接在上一個單一品項後面
      if (SHELF_ONLY.test(line) && prev && !/\u0001$/.test(prev) && !/[,\uff0c\u3001;\uff1b]/.test(prev) && !SHELF_SPAN.test(prev)) { out[out.length - 1] = `${prev} ${line.replace(/^[(\uff08]\s*|\s*[)\uff09]$/g, '')}`; continue; }
      // 上一行要是單一品項:空行、另一個日期行、一行多樣(不知道是誰的日期)都不接
      if (m && prev && !/\u0001$/.test(prev) && !DATE_LINE.test(prev) && !LABEL_END.test(prev) && !/[,\uff0c\u3001;\uff1b]/.test(prev) && fitsItem(prev, line, m, today)) out[out.length - 1] = `${prev} ${line}`;
      else out.push(line);
    }
    return out;
  }
  function fitsItem(prev, line, m, today) {
    const after = m[5] || '';
    if (m[1] || after === '製造') return !MFG_DATE.some(re => re.test(prev)) && !!takePast(line, MFG_DATE, today).date;
    if (m[2] || /^(?:購|買)/.test(after)) return !BUY_DATE.some(re => re.test(prev)) && !!takePast(line, BUY_DATE, today).date;
    if (!m[3] && !after && !(/20\d{2}/.test(m[4]) && (splitDate(`x ${m[4]}`, today) || {}).date >= today)) return false;
    const rest = takePast(takePast(prev, MFG_DATE, today).line, BUY_DATE, today).line;
    return !new RegExp(LONE_DATE).test(rest) && !splitDate(rest, today);
  }

  // 中文數量與寫在前面的數量:「鮮奶兩瓶」→「鮮奶 2瓶」、「兩瓶鮮奶」「2盒雞蛋」→「鮮奶 x2」。
  // 一定要接量詞才算(三明治、五花肉、九層塔是品名);「一條根」「四個月…」「五片裝…」也不是數量
  const MEASURE = '(?:個|瓶|包|盒|顆|條|片|袋|罐|杯|箱|組|入|把|支|根)';
  // 只在行尾認的量詞:放行首會誤切品名(「一串心」)
  const END_MEASURE = '(?:個|瓶|包|盒|顆|條|片|袋|罐|杯|箱|組|入|把|支|根|串|束|塊)';
  const CN_NUM = '(?:[二兩三四五六七八九]?十[一二三四五六七八九]?|[一二兩三四五六七八九])';
  // 行尾只換中文數字(阿拉伯數字原本的規則就認得);行首兩種都換,但「入」多半是包裝規格(3入組衛生紙)
  const NUM_SUFFIX = new RegExp(`(?<![一二兩三四五六七八九十第])\\s*(${CN_NUM})(${END_MEASURE})(?=\\s|$)`);
  const NUM_PREFIX = new RegExp(`^(${CN_NUM}|\\d{1,2})(?!入)(${MEASURE})(?![月裝入])\\s*(\\D.*)$`);
  const NOT_COUNT = /^(?:[一二兩三\d]條根|三支雨傘|三杯)/; // 以數字開頭的商品名
  function cnNumber(s) {
    if (/^\d+$/.test(s)) return +s;
    const d = c => (c === '兩' ? 2 : '一二三四五六七八九'.indexOf(c) + 1);
    const t = s.indexOf('十');
    return t < 0 ? d(s) : (t ? d(s[0]) : 1) * 10 + (s[t + 1] ? d(s[t + 1]) : 0);
  }
  // 打=12 個:「雞蛋一打」「半打啤酒」。上限 8 打(數量最多 99);打火機、打拋豬等品名不算
  const DOZEN = '(半|[一兩二三四五六七八]|(?<!\\d)[1-8])打';
  const DOZEN_SUFFIX = new RegExp(`(?<![十第])\\s*${DOZEN}(?=\\s|$)`);
  const DOZEN_PREFIX = new RegExp(`^${DOZEN}(?![火拋包蠟掃字印氣])\\s*(\\D.*)$`);
  const dozens = n => (n === '半' ? 6 : cnNumber(n) * 12);
  // 「鮮奶(2瓶)」「豆腐(兩盒)」:括號裡的少量數字是買了幾個;「魚油(90顆)」「衛生紙(6入)」是包裝規格,不動
  const PAREN_COUNT = new RegExp(`\\s*[(\\uff08]\\s*(${CN_NUM}|\\d{1,2})\\s*(瓶|包|盒|顆|條|袋|罐|杯|箱|組|個|支|根|把|串|束|塊)\\s*[)\\uff09](?=\\s|$)`);
  function normalizeCount(text) {
    const counted = /[x×*X]\s*\d{1,4}(?!\d)/.test(text); // 已經寫了 x3,括號裡的是包裝規格
    const line = text.replace(PAREN_COUNT, (all, n, unit, at) => (!counted && at > 0 && cnNumber(n) >= 1 && cnNumber(n) <= 12 ? ` ${n}${unit}` : all));
    const ds = DOZEN_SUFFIX.exec(line);
    if (ds && ds.index > 0) return `${line.slice(0, ds.index)} x${dozens(ds[1])}${line.slice(ds.index + ds[0].length)}`;
    const dp = DOZEN_PREFIX.exec(line);
    if (dp && !/[x×*X]\s*\d/.test(dp[2])) return `${dp[2]} x${dozens(dp[1])}`;
    const m = NUM_SUFFIX.exec(line);
    if (m && m.index > 0) return `${line.slice(0, m.index)} ${cnNumber(m[1])}${m[2]}${line.slice(m.index + m[0].length)}`;
    const p = NOT_COUNT.test(line) ? null : NUM_PREFIX.exec(line);
    // 後面已經寫了 x2 之類的數量就不重複換
    return p && !/[x×*X]\s*\d/.test(p[3]) ? `${p[3]} x${cnNumber(p[1])}` : line;
  }
  // 品名結尾留著像日期、但指哪天不確定的寫法:到期日其實是估算的,預覽要講清楚。
  // 「5號」(電池尺寸)、「6個月」(適用月齡)太容易誤報,不列
  const VAGUE_DATE = /\s(?:下個?月|下(?:個)?(?:週|周|星期|禮拜)|明年(?:\d{1,2}月)?|\d{1,2}日|\d{1,3}天內|\d{1,2}[-/.]\d{1,2}[-/.]20\d{2})$/;
  function unreadDateText(items, today) {
    const odd = (items || []).filter(i => i.estimated && VAGUE_DATE.test(i.name));
    if (!odd.length) return '';
    return `沒有讀成到期日（先用估算）：${odd.slice(0, 3).map(i => i.name).join('、')}${odd.length > 3 ? ` 等 ${odd.length} 項` : ''}。請改寫成明確日期，例如「${shortDay(addDays(today, 7), today)}」。`;
  }

  // 「一次新增」預覽的每一列:品名數量、位置類別(另有製造/購買日才寫)、到期日與顏色分級
  function previewRows(items, today) {
    return (items || []).map(i => {
      const about = [i.location, i.category];
      if (i.mfg) about.push(`${shortDay(i.mfg, today)} 製造`);
      if (i.purchase !== today) about.push(`${shortDay(i.purchase, today)} 購買`);
      const days = daysLeft(i.expiry, today);
      return {
        title: `${i.name} \u00d7${i.quantity}`, about: about.join('\u30fb'),
        date: `${shortDay(i.expiry, today)} \u9031${weekdayName(i.expiry)}`,
        note: [days < 0 ? '\u5df2\u904e\u671f' : '', i.estimated ? '\u4f30\u7b97' : ''].filter(Boolean).join('\u30fb'),
        level: status(days),
      };
    });
  }

  // 預覽裡按了「不加」的項目不加入;改到那一行的內容(合併鍵變了)就算新的一項
  const keptItems = (parsed, off) => parsed.items.filter(i => !off.has(parsed.keys.get(i.id)));

  // 只寫了製造日期:到期日是從購買日估的,放了一陣子的東西會估得太晚,要講清楚
  function mfgOnlyText(items) {
    const only = (items || []).filter(i => i.mfg && i.estimated);
    if (!only.length) return '';
    return `只有製造日期：${only.slice(0, 3).map(i => i.name).join('、')}${only.length > 3 ? ` 等 ${only.length} 項` : ''}。到期日是估算，請對照包裝；有標有效日期請一起打上。`;
  }

  // 逗號隔開的「鮮奶,2瓶,冷藏,12/20」:只有數量、位置、日期的片段是在講前一樣,不是另一樣東西
  const ONLY_COUNT = new RegExp(`(^|\\s)(?:[x\u00d7*X]\\s*\\d{1,2}|(?:\\d{1,2}|${CN_NUM})\\s*${END_MEASURE})(?=\\s|$)`, 'g');
  function traitsOf(piece, today) {
    let rest = `x ${piece}`.replace(new RegExp(`\\s[@\uff20]?\\s*\u653e?(?:${LOC_WORD})(?=\\s|$)`, 'g'), '').replace(ONLY_COUNT, '$1').trim();
    rest = takePast(takePast(rest, MFG_DATE, today).line, BUY_DATE, today).line;
    rest = takeShelf(rest).line.trim();
    rest = rest.replace(/(?<=[\d\u865f\u65e5])\s*(?:\u4e4b|\u4ee5)?\u524d?\s*(?:\u8981|\u5f97)?(?:\u559d|\u5403|\u7528)\u5b8c$/, ' \u524d');
    const dated = splitDate(rest, today);
    return { only: (dated ? dated.name : rest).trim() === 'x', date: !!dated };
  }
  // 一行好幾樣、前面還有別樣沒寫日期時,單獨的日期不知道是誰的:標成 orphan 留給使用者改
  function foldTraits(pieces, today) {
    const out = [];
    for (const piece of pieces) {
      const raw = (piece || '').trim(); if (!raw) continue;
      const t = traitsOf(raw, today), prev = out[out.length - 1];
      if (!t.only || !prev || prev.orphan) { out.push({ raw, date: t.date }); continue; }
      if (t.date && (prev.date || out.slice(0, -1).some(o => !o.date && !o.orphan))) { out.push({ raw, orphan: true }); continue; }
      prev.raw = `${prev.raw} ${raw}`; prev.date = prev.date || t.date;
    }
    return out;
  }

  // history:以前的物品,同名的沿用上次的類別、位置與保存天數;hints:拍照辨識到的類別(scanHints)
  // 位置的口語寫法
  const LOC_ALIAS = { 冷藏室: '冷藏', 冰箱: '冷藏', 冷凍庫: '冷凍', 冷凍室: '冷凍', 櫥櫃: '櫃子', 藥櫃: '藥箱' };
  const LOC_WORD = ['冷藏室', '冷凍庫', '冷凍室', '冷藏', '冷凍', '冰箱', '常溫', '櫥櫃', '櫃子', '藥櫃', '藥箱'].join('|');
  const locName = w => LOC_ALIAS[w] || w;
  // 「水餃2包冷凍」:數量後面直接接位置,補一個空格讓數量和位置都讀得到。
  // 位置詞後面還有字就不動(「2包冷凍食品」是品名)
  const spaceLoc = text => text.replace(new RegExp(`((?:\\d{1,2}|${CN_NUM})\\s*${END_MEASURE})(?=(?:${LOC_WORD})(?=[\\s,\\uff0c\\u3001;\\uff1b]|$))`, 'gm'), '$1 ');
  // 行尾的「x2」「x2個」(一次新增用)。後面兩個字以內當單位,但「明天」「週五」「月底」是日期,不能吃掉
  const X_COUNT = /^(.*?)\s*[x×*X]\s*(\d{1,4})\s*(?![^\s\d]?[\u5929\u9031\u5468\u5e95\u672b])[^\s\d]{0,2}$/;
  const BULK_MAX = 50; // 一次新增的上限
  function parseBulk(text, today, history = [], hints = {}) {
    const unknown = new Set();
    const map = new Map(), skipped = [], parts = [], dateProblems = [];
    // 沒加入的內容要能留給使用者改:held 是略過的、over 是超過一次上限的,都帶著段落的位置
    const held = [], over = [];
    const keep = (raw, place) => (place ? `${place}\uff1a${raw}` : raw);
    let at = '';
    const skip = raw => { skipped.push(raw); held.push(keep(raw, at)); };
    const badDate = (raw, why) => { skip(raw); dateProblems.push({ raw, why }); };
    let section = '';
    for (const line of joinDateLines(markPlaces(listLines(dropWeekday(cnDates(spaceLoc(halfWidth(text))), today), true)), today)) {
      const mark = PLACE_MARK.exec(line);
      if (mark && !mark[2]) { section = mark[1]; continue; }
      const place = mark ? mark[1] : section;
      for (const { raw, orphan } of foldTraits((mark ? mark[2] : line).replace(/^[ \t]*\d{1,2}[、）．](?!\d)/, '').split(/[\n\r,，、;；]+|(?<=[瓶盒包袋罐杯箱顆個條片組入把支根串束塊打]|[x×]\s?\d{1,2})\s*(?:跟|和|與|及|還有|以及)\s*(?=[^\s\d])/), today)) for (const pair of splitPairs(raw.trim())) for (const one of splitCounted(pair)) parts.push({ raw: one, place, orphan });
    }
    for (let { raw, place, orphan } of parts) {
      raw = raw.replace(/^[\s\-•*·●]*\d+[.)](?!\d)\s*/, '').replace(/^[\s\-•*·●]+/, '').trim(); if (!raw) continue;
      let qty = 1, name = raw, m, given = null, forceLoc = null;
      at = place;
      if (orphan) { skip(raw); continue; }
      const lm = name.match(new RegExp(`\\s*[@\uff20]\\s*(${LOC_WORD})\\s*`));
      if (lm) { forceLoc = locName(lm[1]); name = (name.slice(0, lm.index) + ' ' + name.slice(lm.index + lm[0].length)).trim(); }
      // 沒打 @ 但單獨隔開寫了位置(「豆腐 12/3 冷凍」):當作指定位置,否則日期會跟著黏在品名裡
      const word = !lm && name.match(new RegExp(`\\s+\u653e?(${LOC_WORD})(?=\\s|$)`));
      if (word) { forceLoc = locName(word[1]); name = (name.slice(0, word.index) + name.slice(word.index + word[0].length)).trim(); }
      // 分享來的清單裡標「估算」的日期,貼回後仍標估算(寫在行裡,沒加入而留下的行也不會弄丟)
      const est = /\s\u4f30\u7b97(?=\s|$)/.test(name);
      if (est) name = name.replace(/\s\u4f30\u7b97(?=\s|$)/, '').trim();
      const made = takePast(name, MFG_DATE, today);
      let bought = takePast(made.line, BUY_DATE, today);
      if (!bought.date) bought = takeAgo(bought.line, today);
      const shelf = takeShelf(bought.line);
      name = shelf.line;
      name = name.replace(/(?<=[\d\u865f\u65e5])\s*[\u4ee5\u4e4b]\u524d(?=\s|$)/, ' \u524d').replace(/(?<=\u9031[\u4e00-\u516d\u65e5\u5929\u672b])\s*(?:[\u4ee5\u4e4b])?\u524d(?:\s*(?:\u8981|\u5f97)?(?:\u559d|\u5403|\u7528)\u5b8c)?(?=\s|$)/, ''); // 「12/20以前」當「12/20前」;「週五前」當「週五」
      name = name.replace(/(?<=[\d\u865f\u65e5])\s*(?:\u4e4b?\u524d)?\s*(?:\u8981|\u5f97)?(?:\u559d|\u5403|\u7528)\u5b8c$/, ' \u524d').trim(); // 「12/20前喝完」當「12/20前」
      // 包裝上的「請於12/20前食用」「2026.12.20前飲用完畢」
      const eatBy = name.replace(/(?<=[\d\u865f\u65e5])\s*(?:\u4e4b|\u4ee5)?\u524d\s*(?:\u8acb)?(?:\u98df\u7528|\u98f2\u7528|\u4f7f\u7528|\u559d|\u5403|\u7528)(?:\u5b8c\u7562|\u5b8c)?$/, ' \u524d');
      if (eatBy !== name) name = eatBy.replace(/(?:\u8acb|\u5efa\u8b70)?(?:\u65bc|\u5728)\s*(?=\d[\d\-/.\u5e74\u6708]*\d[\u865f\u65e5]? \u524d$)/, '');
      // 「月底前」「明天前」「3天後以前」「3天內」「2週內」「這週內」:最後期限當到期日(空格隔開才處理,免得切到品名)
      name = name.replace(/(\s(?:這個|這|本|下個|下)?月底|\s(?:今|明|20\d{2})?年底|\s(?:今天|明天|大後天|後天)|\s(?:\d{1,3}|[一二兩三四五六七八九十]{1,3})(?:天|週|周|個月)後)\s*(?:之前|以前|前)(?:\s*(?:要|得)?(?:喝|吃|用)完)?(?=\s|$)/, '$1');
      name = name.replace(/(\s(?:\d{1,3}|[一二兩三四五六七八九十]{1,3})(?:天|週|周|個月))\s*內(?:\s*(?:要|得)?(?:喝|吃|用)完)?(?=\s|$)/, '$1後').replace(/\s(?:這|本)(?:個)?(?:週|周|星期|禮拜)內(?:\s*(?:要|得)?(?:喝|吃|用)完)?(?=\s|$)/, ' 這週日');
      if (NOT_EXPIRY.some(re => re.test(name))) {
        if (BUY_DATE.some(re => re.test(name))) badDate(raw, 'buy'); else skip(raw);
        continue;
      }
      // 日期後面又寫數量(「鮮奶 12/3 x2」「鮮奶 12/3 2瓶」):先把數量拿掉,日期才在結尾
      name = dateLast(normalizeCount(name));
      let counted = false;
      if ((m = name.match(X_COUNT)) || (m = name.match(/^(.*?)\s+(\d{1,2})\s*(?:個|瓶|包|盒|顆|條|片|袋|罐|杯|箱|組|入|把|支|根|串|束|塊)$/))) { name = m[1]; qty = +m[2]; counted = true; }
      let dated = splitDate(name, today);
      if (dated) { name = dated.name; given = dated.date; }
      if (!counted && (m = name.match(X_COUNT))) { name = m[1]; qty = +m[2]; counted = true; }
      // 要在下面抓數量之前檢查,不然「2/30」的 30 會先被當成數量
      if (!given && noSuchDay(name, today)) { badDate(raw, 'day'); continue; }
      // 緊接在英文字母後、又沒有單位的數字是品名的一部分(維他命B12、輔酵素Q10),不是數量
      if (!counted && (m = name.match(/^(.*?\D)\s*(\d{1,2})\s*(個|瓶|包|盒|顆|條|片|袋|罐|杯|箱|組|入|把|支|根|串|束|塊)?$/)) && (m[3] || !/[A-Za-z]\d+$/.test(name))) {
        name = m[1].trim(); qty = +m[2];
        // 「鮮奶 12/5 2」(試算表貼上常見):拿掉數量後日期才在結尾
        if (!dated && (dated = splitDate(name, today))) { name = dated.name; given = dated.date; }
      }
      name = name.trim().replace(/(?<=[^\d\s])\s*[:\uff1a]$/, '');
      if (!name || /[\d]\s*[\/.\-:]\s*$|[\/.\-:]$/.test(name) || name.length > 40 || !(qty >= 1 && qty <= 99)) { skip(raw); continue; }
      // 只寫保存期限長度:有製造日期就推得出到期日;沒有只能從購買日起算,仍標估算。明寫的到期日優先
      let fromShelf = null;
      if (shelf.span && !given) {
        const end = shelfEnd(shelf.span[0], shelf.span[1], made.date || bought.date || today);
        if (made.date) given = end; else fromShelf = end;
      }
      // 同名但到期日或指定的存放位置不同,是兩批東西,分開記(併在一起會弄丟其中一個日期)
      const key = [name.replace(/\s+/g, '').toLowerCase(), given || '', forceLoc || place, made.date || '', bought.date || '', fromShelf || ''].join('|'), prev = map.get(key);
      if (prev) { prev.quantity = Math.min(99, prev.quantity + qty); if (est) prev.estimated = true; continue; }
      if (map.size >= BULK_MAX) { over.push(keep(raw, place)); continue; }
      const past = recallItem(history, name, today), hint = hints[nameKey(name)];
      const guessed = past || guessCategory(name) || (hint ? { category: hint, location: '冷藏' } : null);
      let g = guessed || { category: '其他', location: '冷藏' };
      // 品名自己寫的位置優先;其次是段落標題。口語的「冰箱」包含冷凍庫:猜得出是冷凍品就仍放冷凍
      const want = forceLoc || (place === '\u51b0\u7bb1' && g.location === '冷凍' ? '冷凍' : place && locName(place));
      if (want && want !== g.location) g = { category: g.category, location: want };
      const loc = LOCATIONS.find(l => l.name === g.location);
      const purchase = bought.date || today;
      const exp = given || fromShelf || estimateExpiry(name, g.category, g.location, purchase, history);
      const r = makeItem({ name, category: g.category, location: g.location, quantity: qty, purchase, mfg: made.date && !(given && made.date > given) ? made.date : null, expiry: exp, estimated: !given || est, tempC: loc && loc.tempC !== null ? loc.tempC : '' }, today);
      if (r.item) { map.set(key, r.item); if (!guessed && !given && !fromShelf) unknown.add(r.item.id); } else skip(raw);
    }
    // unknown:認不出類別又沒寫日期的 id,到期日只是通用估算,介面要特別提醒
    // left:沒加入的內容,可原樣放回文字框。略過的行之間空一行,免得單獨的日期行被接到上一行
    const left = [held.join('\n\n'), over.join('\n')].filter(Boolean).join('\n\n');
    // keys:每一項的合併鍵。id 每次解析都換,預覽裡按掉的項目靠它認
    const keys = new Map([...map].map(([k, v]) => [v.id, k]));
    return { items: [...map.values()], keys, skipped, over, left, unknown, dateProblems };
  }

  // ---- 一次新增的草稿:手機切去別的 App 後頁面可能整個重載,打好的清單要接得回來 ----
  const DRAFT_DAYS = 7;
  // raw 是存在本機的 JSON 字串;壞掉、空白或超過 DRAFT_DAYS 天回傳 null
  function readDraft(raw, today) {
    let d; try { d = JSON.parse(raw); } catch (e) { return null; }
    if (!d || typeof d.text !== 'string' || !d.text.trim()) return null;
    const age = daysLeft(today, d.day);
    if (age === null || age < 0 || age > DRAFT_DAYS) return null;
    const hints = {};
    if (d.hints && typeof d.hints === 'object') for (const [k, v] of Object.entries(d.hints)) if (CATEGORIES.includes(v)) hints[k] = v;
    const off = Array.isArray(d.off) ? d.off.filter(k => typeof k === 'string').slice(0, 100) : [];
    return { text: d.text.slice(0, 5000), day: d.day, hints, left: d.left === true, off };
  }
  // 相對寫法(明天、週五)是從「今天」算的,隔天接回來時要提醒
  function draftText(draft, today) {
    const what = draft.left ? '上次沒加入的內容' : '還沒加入的內容';
    return draft.day === today ? `接回${draft.left ? '' : '剛才'}${what}。`
      : `接回 ${shortDay(draft.day, today)} ${what}；「明天」「週五」這類寫法會改從今天算，請看下面的預覽。`;
  }
  // 超過一次上限的部分,在預覽裡講明
  function overText(over) {
    const n = (over || []).length;
    return n ? `一次最多加入 ${BULK_MAX} 項，後面 ${n} 項這次不會加入；內容會留著，可以再加一次。` : '';
  }
  // 單筆表單改用「一次新增多項」時,把已填的品名、數量、自己填的到期日、位置帶成一行
  function formToBulkLine(f, today, history = []) {
    const name = String(f.name || '').trim(); if (!name) return '';
    const qty = Math.round(Number(f.quantity));
    let line = name + (qty > 1 && qty <= 99 ? ` x${qty}` : '');
    if (!f.estimated && parseDay(f.expiry) !== null) line += ` ${f.expiry}`;
    const got = parseBulk(line, today, history).items;
    if (got.length === 1 && LOCATIONS.some(l => l.name === f.location) && got[0].location !== f.location) line += ` @${f.location}`;
    return line;
  }
  // 帶過來的那一行接在草稿後面;已經有同樣的行就不重複
  function appendLine(text, line) {
    const cur = String(text || '').replace(/\s+$/, '');
    if (!line || cur.split('\n').some(l => l.trim() === line)) return cur;
    // 前面是照位置分段寫的:先空一行結束段落,接上去的品項才不會被算進最後那個位置
    const gap = markPlaces(cur.split('\n')).some(l => /^\u0001[^\u0001]+\u0001$/.test(l)) ? '\n\n' : '\n';
    return cur ? `${cur}${gap}${line}` : line;
  }

  // 一次新增按「復原」後文字框該放什麼:打過的內容整份回來。current 是這時文字框或草稿裡的字,
  // left 是當初沒加入而留下的部分(original 裡本來就有,不重複放);之後另外打的接在後面
  function undoneDraft(original, left, current) {
    const first = String(original || '').trim(), rest = String(left || '').trim();
    let more = String(current || '').trim();
    if (rest && (more === rest || more.startsWith(rest + '\n'))) more = more.slice(rest.length).trim();
    if (!more || more === first || more.startsWith(first + '\n')) return more || first;
    return first ? `${first}\n\n${more}` : more;
  }

  // ---- 快到期食材想菜色(需 sample 能力;只送品名與剩餘天數,不送其他資料) ----
  const FOOD_CATS = ['蔬菜', '水果', '肉類', '乳製品', '其他'];
  // 寵物食品、嬰兒奶品與副食品不拿來幫全家想菜色(熱狗、熊貓造型等不受影響)
  const NOT_COOKABLE = /飼料|寵物|化毛|潔牙骨|(?<!熱)狗(?:罐|糧|食|零食|肉乾|肉泥|鮮食)|(?<!熊)貓(?:罐|糧|食|零食|肉泥|鮮食|條|草)|母乳|配方奶|奶粉|副食品/;
  function recipeCandidates(items, today, within = 3, max = 8) {
    const seen = new Set(), out = [];
    for (const i of items.filter(x => !x.done && FOOD_CATS.includes(x.category) && x.location !== '藥箱' && x.location !== '櫃子' && !NOT_COOKABLE.test(x.name) && !PET_FOOD.test(x.name))
      .map(x => ({ x, d: daysLeft(x.expiry, today) })).filter(o => o.d >= 0 && o.d <= within).sort((a, b) => a.d - b.d)) {
      const k = String(i.x.name).trim().toLowerCase(); if (!k || seen.has(k)) continue; seen.add(k);
      out.push({ name: String(i.x.name).trim().slice(0, 20), daysLeft: i.d, location: i.x.location });
      if (out.length >= max) break;
    }
    return out;
  }
  // avoid:「換一批」時帶入已經建議過的菜名,免得又拿到同樣的幾道
  function recipePrompt(list, today, avoid = []) {
    const lines = list.map(c => `- ${c.name}(${c.daysLeft === 0 ? '今天到期' : c.daysLeft + ' 天後到期'},放${c.location})`).join('\n');
    return `你是台灣家庭的料理助手。以下食材快到期,請想 3 道簡單家常菜,盡量一次用掉越多越好,其他只可再用常見調味料與家裡一定有的基本食材(油、鹽、醬油、蛋、米)。今天是 ${today}。
${lines}
只回傳 JSON 陣列,不要其他文字:[{"title": 菜名(繁體中文,最多 16 字), "uses": 用到上面清單中的食材名稱陣列, "minutes": 預估分鐘數(整數), "how": 做法一兩句話(最多 80 字)}]
食材若已有異味或外觀不對請不要建議食用;不要編造清單以外的食材當主料。` + (avoid.length ? `\n這些已經建議過了,請換不一樣的做法:${avoid.slice(-12).join('、')}` : '');
  }
  function parseRecipes(raw, list) {
    const arr = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.recipes) ? raw.recipes : null); if (!arr) return [];
    const names = new Set(list.map(c => c.name)); const out = [];
    for (const r of arr) {
      if (!r || typeof r !== 'object') continue;
      const title = typeof r.title === 'string' ? r.title.trim().slice(0, 30) : '', how = typeof r.how === 'string' ? r.how.trim().slice(0, 160) : '';
      if (!title || !how) continue;
      const uses = (Array.isArray(r.uses) ? r.uses : []).filter(u => typeof u === 'string' && names.has(u.trim())).map(u => u.trim());
      if (!uses.length) continue;
      const m = Math.round(Number(r.minutes));
      out.push({ title, uses: [...new Set(uses)], minutes: m >= 1 && m <= 240 ? m : null, how });
      if (out.length >= 5) break;
    }
    return out;
  }

  // 範例資料(使用者按「載入範例」才會加入)
  function sampleItems(today) {
    const mk = (name, category, location, quantity, off, estimated = false) => makeItem({ name, category, location, quantity, expiry: addDays(today, off), purchase: addDays(today, -3), estimated, tempC: location === '冷藏' ? 4 : location === '冷凍' ? -18 : '' }, today).item;
    return [mk('鮮奶', '乳製品', '冷藏', 2, 2), mk('雞胸肉', '肉類', '冷凍', 3, 45, true), mk('青江菜', '蔬菜', '冷藏', 1, -1, true),
      mk('優格', '乳製品', '冷藏', 4, 6), mk('感冒藥水', '藥品', '藥箱', 1, 120), mk('洗面乳', '保養品', '櫃子', 1, 300), mk('橄欖油', '調味料', '常溫', 1, 200)];
  }

  // 未來 n 天(含今天)每天到期的未處理物品數;已過期者另計 overdue
  function upcoming(items, today, n = 14) {
    const days = Array.from({ length: n }, (_, k) => ({ date: addDays(today, k), count: 0, names: [] })); let overdue = 0, later = 0;
    for (const i of items) { if (i.done) continue; const d = daysLeft(i.expiry, today); if (d < 0) overdue++; else if (d < n) { days[d].count++; days[d].names.push(i.name); } else later++; }
    return { days, overdue, later };
  }

  const api = { thawItem, overText, dateProblemText, mfgOnlyText, readDraft, draftText, formToBulkLine, appendLine, undoneDraft, keptItems, csvText, keepUntouched, estAfterTyping, photoResize, unreadDateText, previewRows, scanFill, aiError, pasteToLine, weekdayName, pendingOnList, onHand, onHandText, stockedHits, stockedText, reopenItem, doneMark, finishedText, shortDay, saveErrorText, CLOUD_LIMIT, cloudBytes, cloudLevel, syncText, statusText, syncRetryDelay, bannerText, doneNote, cleanState, upcoming, CATEGORIES, LOCATIONS, SHELF_DAYS, todayStr, fmtDate, parseDay, addDays, addMonths, daysLeft, status, suggestExpiry, makeItem, sortByExpiry, SORTS, sortItems, filterItems, summarize, titleFor, sortDone, pruneDone, pickNewer, syncAction, sameContent, mergeStates, syncPlan, nextStamp, adoptState, fromOtherTab, reminderDaysFrom, toICS, stats, exportBackup, parseBackup, mergeItems, mergeDiff, undoMerge, restoreText, newSamples, makeShopItem, parseShopInput, addShopping, stepShopping, sortShopping, groupShopping, shopDefaults, estimateExpiry, shopToForm, shopBoughtToItems, shopPutText, expiringText, shoppingText, toCSV, parseCSV, decodeCSV, applyEdit, dateWarnings, backupDue, findDuplicate, knownNames, frequentNames, shopSuggestions, recallItem, guessCategory, parseBulk, finishItem, discardItem, discardOne, undoDiscardOne, finishExpired, restoreItems, removeItem, reinsertItem, removeShopping, restoreShopping, MILK_TYPES, milkPreset, OPENED_DAYS, openedDays, okOpenDays, openItem, openOne, unopenItem, freezeItem, canFreeze, freezeText, freezeSoon, unfreezeItem, FREEZE_DAYS, scanPrompt, parseScan, scanMultiPrompt, parseScanMulti, scanHints, scanToBulkText, recipeCandidates, recipePrompt, parseRecipes, sampleItems, newId };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.HK = api;
})();
