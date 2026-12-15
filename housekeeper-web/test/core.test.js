const test = require('node:test');
const assert = require('node:assert');
const HK = require('../core');

const T = '2026-10-29';
const form = (o = {}) => Object.assign({ name: '牛奶', category: '乳製品', location: '冷藏', quantity: 1, expiry: '2026-11-05', purchase: T }, o);

test('daysLeft:今天為 0、已過期為負、跨月跨年正確', () => {
  assert.strictEqual(HK.daysLeft('2026-10-29', T), 0);
  assert.strictEqual(HK.daysLeft('2026-10-30', T), 1);
  assert.strictEqual(HK.daysLeft('2026-10-26', T), -3);
  assert.strictEqual(HK.daysLeft('2027-01-01', T), 64);
  assert.strictEqual(HK.daysLeft('2024-03-01', '2024-02-28'), 2); // 閏年
  assert.strictEqual(HK.daysLeft('bad', T), null);
});

test('status 分級邊界:-1 過期、0 與 3 緊急、4 與 7 即將、8 安全', () => {
  assert.deepStrictEqual([-5, -1, 0, 3, 4, 7, 8, 100].map(HK.status), ['expired', 'expired', 'urgent', 'urgent', 'soon', 'soon', 'ok', 'ok']);
  assert.strictEqual(HK.status(null), 'ok');
});

test('日期運算:addDays 與 addMonths(月底、閏年、跨年)', () => {
  assert.strictEqual(HK.addDays('2026-12-31', 1), '2027-01-01');
  assert.strictEqual(HK.addDays('2026-03-01', -1), '2026-02-28');
  assert.strictEqual(HK.addMonths('2026-01-31', 1), '2026-02-28');
  assert.strictEqual(HK.addMonths('2024-01-31', 1), '2024-02-29');
  assert.strictEqual(HK.addMonths('2026-11-15', 3), '2027-02-15');
  assert.strictEqual(HK.addDays('2026-02-30', 1), null);
});

test('parseDay 拒絕不存在的日期與錯誤格式', () => {
  assert.strictEqual(HK.parseDay('2026-02-29'), null);
  assert.strictEqual(HK.parseDay('2026-2-9'), null);
  assert.strictEqual(HK.parseDay(''), null);
  assert.ok(HK.parseDay('2028-02-29') !== null);
});

test('makeItem:正常資料會正規化並補預設值', () => {
  const { item, errors } = HK.makeItem(form({ name: '  鮮奶  ', tempC: '4', category: '不存在', location: '火星' }), T);
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(item.name, '鮮奶');
  assert.strictEqual(item.category, '其他');
  assert.strictEqual(item.location, '冷藏');
  assert.strictEqual(item.tempC, 4);
  assert.strictEqual(item.done, false);
  assert.ok(item.id.length >= 8);
});

test('makeItem 驗證:名稱、數量、日期、溫度、製造日期', () => {
  const bad = o => HK.makeItem(form(o), T).errors;
  assert.ok(bad({ name: '   ' }).length);
  assert.ok(bad({ name: 'x'.repeat(41) }).length);
  assert.ok(bad({ quantity: 0 }).length);
  assert.ok(bad({ quantity: 100 }).length);
  assert.ok(bad({ expiry: '' }).length);
  assert.ok(bad({ expiry: '2026-13-01' }).length);
  assert.ok(bad({ tempC: 99 }).length);
  assert.ok(bad({ mfg: '2026-12-01' }).length);              // 製造日期晚於到期日
  assert.deepStrictEqual(bad({ mfg: '2026-10-01', tempC: '' }), []);
  assert.strictEqual(HK.makeItem(form({ tempC: '' }), T).item.tempC, null);
});

test('編輯時沿用原本的 id', () => {
  assert.strictEqual(HK.makeItem(form(), T, 'abc123').item.id, 'abc123');
});

test('suggestExpiry:依類別與位置估算,冷凍比冷藏久', () => {
  const fridge = HK.suggestExpiry('肉類', '冷藏', T), freezer = HK.suggestExpiry('肉類', '冷凍', T);
  assert.strictEqual(fridge.days, 3);
  assert.strictEqual(freezer.date, HK.addDays(T, 90));
  assert.strictEqual(HK.suggestExpiry('藥品', '藥箱', T).days, 365);
  assert.strictEqual(HK.suggestExpiry('未知', '冷藏', T).days, 30);
});

test('sortByExpiry:依到期日排序且不改動原陣列', () => {
  const a = [{ name: 'b', expiry: '2026-11-02' }, { name: 'a', expiry: '2026-10-30' }, { name: 'c', expiry: '2026-10-30' }];
  const s = HK.sortByExpiry(a);
  assert.deepStrictEqual(s.map(x => x.name), ['a', 'c', 'b']);
  assert.strictEqual(a[0].name, 'b');
});

test('filterItems:位置與關鍵字(名稱/類別/備註)', () => {
  const items = HK.sampleItems(T);
  assert.ok(HK.filterItems(items, { location: '冷凍' }).every(i => i.location === '冷凍'));
  assert.strictEqual(HK.filterItems(items, { query: '牛' }).length, 0);
  assert.strictEqual(HK.filterItems(items, { query: '鮮奶' }).length, 1);
  assert.ok(HK.filterItems(items, { query: '乳製品' }).length >= 2);
  assert.strictEqual(HK.filterItems(items, {}).length, items.length);
});

test('summarize 只計算未處理的物品', () => {
  const items = HK.sampleItems(T);
  const s = HK.summarize(items, T);
  assert.strictEqual(s.expired + s.urgent + s.soon + s.ok, items.length);
  assert.strictEqual(s.expired, 1);
  items[2].done = true; // 過期的青江菜吃完了
  assert.strictEqual(HK.summarize(items, T).expired, 0);
});

test('pickNewer:較新的 updatedAt 勝出,缺值時用另一邊', () => {
  const a = { updatedAt: 5, v: 'a' }, b = { updatedAt: 9, v: 'b' };
  assert.strictEqual(HK.pickNewer(a, b), b);
  assert.strictEqual(HK.pickNewer(b, a), b);
  assert.strictEqual(HK.pickNewer(a, null), a);
  assert.strictEqual(HK.pickNewer(null, b), b);
  assert.strictEqual(HK.pickNewer(a, { updatedAt: 5, v: 'tie' }), a);
});

test('toICS:格式、全天事件、跳脫字元、略過已處理項目', () => {
  const items = [HK.makeItem(form({ name: '牛奶, 低脂;特價', notes: '第一行\n第二行' }), T, 'id1').item, Object.assign(HK.makeItem(form({ name: '吃完了' }), T, 'id2').item, { done: true })];
  const ics = HK.toICS(items, { reminderDays: 3, reminderHour: 9, now: new Date(Date.UTC(2026, 9, 29, 1, 2, 3)) });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  assert.strictEqual((ics.match(/BEGIN:VEVENT/g) || []).length, 1);
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261105'));
  assert.ok(ics.includes('DTEND;VALUE=DATE:20261106'));
  assert.ok(ics.includes('DTSTAMP:20261029T010203Z'));
  assert.ok(ics.includes('TRIGGER:-PT3780M')); // 3 天 − 9 小時 = 63 小時
  assert.ok(!ics.includes('吃完了'));
  const unfolded = ics.replace(/\r\n /g, '');
  assert.ok(unfolded.includes('SUMMARY:牛奶\\, 低脂\\;特價 到期'));
  assert.ok(unfolded.includes('\\n第二行'));
});

test('toICS:當天提醒使用正值 TRIGGER;每行不超過 75 位元組', () => {
  const long = HK.makeItem(form({ name: '很長的名稱'.repeat(7), notes: '備註'.repeat(60) }), T, 'id3').item;
  const ics = HK.toICS([long], { reminderDays: 0, reminderHour: 9 });
  assert.ok(ics.includes('TRIGGER:PT540M'));
  const enc = new TextEncoder();
  for (const line of ics.split('\r\n')) assert.ok(enc.encode(line).length <= 75, line);
});

test('sampleItems 都是有效資料,且包含各種狀態', () => {
  const items = HK.sampleItems(T);
  assert.ok(items.length >= 5 && items.every(Boolean));
  const kinds = new Set(items.map(i => HK.status(HK.daysLeft(i.expiry, T))));
  assert.deepStrictEqual([...kinds].sort(), ['expired', 'ok', 'soon', 'urgent'].sort());
});

test('stats:浪費率與類別分佈', () => {
  const mk = (n, cat, o) => Object.assign(HK.makeItem(form({ name: n, category: cat }), T, n).item, o);
  const items = [mk('a', '蔬菜', {}), mk('b', '蔬菜', { quantity: 2 }), mk('c', '肉類', {}), mk('d', '乳製品', { done: true, outcome: 'wasted' }), mk('e', '乳製品', { done: true, outcome: 'used' }), mk('f', '乳製品', { done: true })];
  const s = HK.stats(items, T);
  assert.strictEqual(s.activeCount, 3); assert.strictEqual(s.doneCount, 3); assert.strictEqual(s.wasted, 1); assert.strictEqual(s.used, 2);
  assert.ok(Math.abs(s.wasteRate - 1 / 3) < 1e-9);
  assert.deepStrictEqual(s.categories[0], { name: '蔬菜', count: 3 });
  assert.strictEqual(HK.stats([], T).wasteRate, null);
});

test('stats:最常浪費品項與最近 4 週趨勢', () => {
  const at = d => new Date(d + 'T12:00:00').getTime();
  const D = HK.todayStr(new Date('2026-10-31T12:00:00'));
  const mk = (n, o) => Object.assign(HK.makeItem(form({ name: n }), D, n + Math.random()).item, { done: true }, o);
  const items = [mk('牛奶', { outcome: 'wasted', doneAt: at('2026-10-30') }), mk('牛奶', { outcome: 'wasted', doneAt: at('2026-10-20') }), mk('鮮奶', { outcome: 'wasted', doneAt: at('2026-10-10') }),
    mk('蛋', { outcome: 'used', doneAt: at('2026-10-31') }), mk('舊', { outcome: 'wasted', doneAt: at('2026-08-01') }), mk('無時間', { outcome: 'used' })];
  const s = HK.stats(items, D);
  assert.deepStrictEqual(s.topWasted[0], { name: '牛奶', count: 2 });
  assert.strictEqual(s.weeks.length, 4);
  assert.deepStrictEqual(s.weeks[3], { weeksAgo: 0, used: 1, wasted: 1 });
  assert.strictEqual(s.weeks[2].wasted, 1); assert.strictEqual(s.weeks[1].wasted, 0); assert.strictEqual(s.weeks[0].wasted, 1);
});

test('備份:匯出再匯入內容一致;壞資料略過;非備份檔回報錯誤', () => {
  const a = HK.makeItem(form({ name: '牛奶' }), T, 'x1').item, b = Object.assign(HK.makeItem(form({ name: '雞蛋' }), T, 'x2').item, { done: true, doneAt: 5, outcome: 'wasted' });
  const st = { items: [a, b], settings: { reminderDays: 5, reminderHour: 8 } };
  const r = HK.parseBackup(HK.exportBackup(st), T);
  assert.ok(r.ok); assert.strictEqual(r.skipped, 0); assert.strictEqual(r.items.length, 2);
  assert.deepStrictEqual(r.items[0], a); assert.deepStrictEqual(r.items[1], b); assert.deepStrictEqual(r.settings, { reminderDays: 5, reminderHour: 8 });
  const bad = JSON.stringify({ app: 'housekeeper', items: [a, { name: '' }, null, 3] });
  const r2 = HK.parseBackup(bad, T); assert.strictEqual(r2.items.length, 1); assert.strictEqual(r2.skipped, 3);
  assert.strictEqual(HK.parseBackup('nope', T).ok, false); assert.strictEqual(HK.parseBackup('{"items":[]}', T).ok, false);
});

test('mergeItems:同 id 以匯入為準', () => {
  const a = { id: '1', name: 'old' }, b = { id: '2', name: 'k' }, a2 = { id: '1', name: 'new' };
  const m = HK.mergeItems([a, b], [a2]); assert.strictEqual(m.length, 2); assert.strictEqual(m.find(i => i.id === '1').name, 'new');
});

test('購物清單:新增、同名合併、排序、轉成物品預填', () => {
  let r = HK.addShopping([], { name: ' 鮮奶 ', category: '乳製品', quantity: 2 }, 100);
  assert.strictEqual(r.list.length, 1); assert.strictEqual(r.list[0].name, '鮮奶'); assert.strictEqual(r.merged, false);
  r = HK.addShopping(r.list, { name: '鮮奶', quantity: 3 }, 200);
  assert.strictEqual(r.list.length, 1); assert.strictEqual(r.list[0].quantity, 5); assert.strictEqual(r.merged, true);
  assert.strictEqual(HK.addShopping(r.list, { name: '  ' }).added, null);
  const bought = r.list.map(x => Object.assign({}, x, { bought: true }));
  r = HK.addShopping(bought, { name: '鮮奶', quantity: 1 }, 300); // 已買的不合併
  assert.strictEqual(r.list.length, 2);
  assert.strictEqual(HK.sortShopping(r.list)[0].bought, false);
  const f = HK.shopToForm(HK.makeShopItem({ name: '雞胸肉', category: '肉類', location: '冷凍', quantity: 2 }), T);
  assert.strictEqual(f.estimated, true); assert.strictEqual(f.tempC, -18); assert.ok(HK.makeItem(f, T).item);
  assert.strictEqual(HK.makeShopItem({ name: 'x', quantity: 500 }).quantity, 1);
});

test('stepShopping:數量加減限 1–99,沒變化回傳原陣列', () => {
  const l = HK.addShopping([], { name: '雞蛋', quantity: 2 }, 100).list, id = l[0].id;
  const down = HK.stepShopping(l, id, -1);
  assert.strictEqual(down[0].quantity, 1);
  assert.strictEqual(l[0].quantity, 2); // 不改原物件
  assert.strictEqual(HK.stepShopping(down, id, -1), down);
  const max = HK.stepShopping(l, id, 200);
  assert.strictEqual(max[0].quantity, 99);
  assert.strictEqual(HK.stepShopping(max, id, 1), max);
  assert.strictEqual(HK.stepShopping(l, 'nope', 1), l);
});

test('備份包含購物清單;舊備份沒有也能匯入', () => {
  const sh = HK.makeShopItem({ name: '蛋', quantity: 2, bought: true }, 's1', 9);
  const r = HK.parseBackup(HK.exportBackup({ items: [], settings: {}, shopping: [sh] }), T);
  assert.deepStrictEqual(r.shopping, [sh]);
  assert.deepStrictEqual(HK.parseBackup('{"app":"housekeeper","items":[]}', T).shopping, []);
});

test('parseScan:驗證並正規化辨識結果', () => {
  const T = '2026-10-29';
  const r = HK.parseScan({ name: ' 鮮奶 ', category: '乳製品', location: '冷藏', expiry: '2026-11-05', mfg: '2026-10-20', quantity: 2 }, T);
  assert.equal(r.name, '鮮奶'); assert.equal(r.expiry, '2026-11-05'); assert.equal(r.estimated, false); assert.equal(r.quantity, 2); assert.equal(r.tempC, 4);
  const e = HK.parseScan({ name: '蘋果', category: '亂寫', location: '火星', expiry: '2026-02-31', quantity: 500 }, T);
  assert.equal(e.category, '其他'); assert.equal(e.location, '冷藏'); assert.equal(e.estimated, true); assert.equal(e.quantity, 1);
  assert.ok(HK.parseDay(e.expiry) !== null);
  assert.equal(HK.parseScan({ name: 'x', expiry: '2026-11-01', mfg: '2026-12-01' }, T).mfg, '');
  assert.equal(HK.parseScan({ name: '' }, T), null); assert.equal(HK.parseScan(null, T), null); assert.equal(HK.parseScan([1], T), null);
  assert.ok(HK.scanPrompt(T).includes(T));
});

test('groupShopping:依類別分組、全買完的組排後面、未知類別歸其他', () => {
  const mk = (name, category, bought, addedAt) => ({ id: name, name, category, bought, addedAt, quantity: 1 });
  const g = HK.groupShopping([mk('a', HK.CATEGORIES[1], true, 1), mk('b', HK.CATEGORIES[0], false, 2), mk('c', 'zzz', false, 3), mk('d', HK.CATEGORIES[0], false, 5)]);
  assert.deepStrictEqual(g.map(x => x.category), [HK.CATEGORIES[0], '其他', HK.CATEGORIES[1]]);
  assert.deepStrictEqual(g[0].items.map(i => i.name), ['d', 'b']);
  assert.strictEqual(g[2].pending, 0);
  assert.deepStrictEqual(HK.groupShopping([]), []);
});

test('findDuplicate:同名同位置未處理才算重複', () => {
  const its = [{ name: '鮮 奶', location: '冷藏', done: false }, { name: '優格', location: '冷藏', done: true }];
  assert.ok(HK.findDuplicate(its, '鮮奶', '冷藏'));
  assert.equal(HK.findDuplicate(its, '鮮奶', '冷凍'), null);
  assert.equal(HK.findDuplicate(its, '優格', '冷藏'), null);
  assert.equal(HK.findDuplicate(its, '', '冷藏'), null);
});

test('finishItem:數量>1 且 all=false 只減 1;否則標記處理並判定 outcome', () => {
  const it = { quantity: 3, expiry: '2026-10-31', done: false };
  const r = HK.finishItem(it, '2026-10-30', { all: false });
  assert.equal(r.done, false); assert.equal(r.item.quantity, 2); assert.equal(it.quantity, 3);
  const used = HK.finishItem({ quantity: 1, expiry: '2026-10-30' }, '2026-10-30', { all: false, now: 5 });
  assert.deepStrictEqual([used.done, used.item.outcome, used.item.doneAt], [true, 'used', 5]);
  assert.equal(HK.finishItem(it, '2026-11-02').item.outcome, 'wasted');
});

test('openItem:開封後到期日只會提前,可復原;冷凍/已開封/無規則類別不適用', () => {
  const mk = o => HK.makeItem(form(o), T).item;
  const milk = mk({ expiry: '2026-11-20' });
  const r = HK.openItem(milk, T);
  assert.strictEqual(r.item.expiry, '2026-11-03'); assert.strictEqual(r.item.openedAt, T); assert.strictEqual(r.changed, true); assert.strictEqual(r.item.estimated, true);
  assert.strictEqual(HK.openItem(r.item, T), null); // 已開封
  const back = HK.unopenItem(r.item);
  assert.strictEqual(back.expiry, '2026-11-20'); assert.strictEqual(back.openedAt, undefined);
  const soon = HK.openItem(mk({ expiry: '2026-10-31' }), T); // 本來就更早:不延後
  assert.strictEqual(soon.item.expiry, '2026-10-31'); assert.strictEqual(soon.changed, false);
  assert.strictEqual(HK.openItem(mk({ location: '冷凍' }), T), null);
  assert.strictEqual(HK.openItem(mk({ category: '日用品', location: '櫃子' }), T), null);
});

test('openDays 自訂開封天數:保久乳 7 天、優先於類別預設、冷凍也適用、壞值忽略', () => {
  const uht = HK.makeItem(form({ name: '保久乳', expiry: '2027-03-01', openDays: '7' }), T).item;
  assert.strictEqual(uht.openDays, 7);
  const r = HK.openItem(uht, T);
  assert.strictEqual(r.item.expiry, '2026-11-05'); assert.strictEqual(r.days, 7);
  assert.strictEqual(HK.openItem(HK.makeItem(form({ location: '冷凍', openDays: 3, expiry: '2027-03-01' }), T).item, T).item.expiry, '2026-11-01');
  assert.strictEqual(HK.makeItem(form({ openDays: 0 }), T).item.openDays, null);
  assert.strictEqual(HK.makeItem(form({ openDays: '' }), T).item.openDays, null);
  assert.strictEqual(HK.openedDays('乳製品', '冷藏', null), 5);
});

test('milkPreset:鮮奶/保久乳預設值', () => {
  const u = HK.milkPreset('保久乳', T);
  assert.deepStrictEqual([u.location, u.openDays, u.expiry, u.estimated], ['冷藏', 7, '2027-04-27', true]);
  const f = HK.milkPreset('鮮奶', T); assert.deepStrictEqual([f.location, f.openDays, f.expiry], ['冷藏', 5, '2026-11-05']);
  assert.strictEqual(HK.milkPreset('豆漿', T), null);
});

test('makeItem 保留合法的 openedAt,壞值變 null(備份往返不遺失)', () => {
  const ok = HK.makeItem(form({ openedAt: '2026-10-28', expiryBeforeOpen: '2026-11-20' }), T).item;
  assert.strictEqual(ok.openedAt, '2026-10-28'); assert.strictEqual(ok.expiryBeforeOpen, '2026-11-20');
  assert.strictEqual(HK.makeItem(form({ openedAt: 'bad' }), T).item.openedAt, null);
});

test('filterItems:依到期狀態篩選', () => {
  const t = '2026-10-30';
  const mk = (n, e) => ({ name: n, category: '其他', location: '冷藏', expiry: e, done: false });
  const items = [mk('a', '2026-10-28'), mk('b', '2026-10-31'), mk('c', '2027-01-01')];
  assert.deepStrictEqual(HK.filterItems(items, { status: 'expired', today: t }).map(i => i.name), ['a']);
  assert.strictEqual(HK.filterItems(items, { status: '', today: t }).length, 3);
});

test('sortItems:依名稱/最近新增排序,未知模式回到到期日', () => {
  const mk = (n, e, c) => ({ name: n, expiry: e, createdAt: c });
  const items = [mk('b', '2026-11-01', 1), mk('a', '2026-12-01', 3), mk('c', '2026-10-01', 2)];
  assert.deepStrictEqual(HK.sortItems(items, 'name').map(i => i.name), ['a', 'b', 'c']);
  assert.deepStrictEqual(HK.sortItems(items, 'added').map(i => i.name), ['a', 'c', 'b']);
  assert.deepStrictEqual(HK.sortItems(items, 'zzz').map(i => i.name), ['c', 'b', 'a']);
});

test('finishExpired 只處理已過期並可復原', () => {
  const today = '2026-10-30';
  const mk = (n, off) => HK.makeItem({ name: n, category: '蔬菜', location: '冷藏', quantity: 1, expiry: HK.addDays(today, off) }, today).item;
  const items = [mk('a', -2), mk('b', 0), mk('c', -1)];
  const r = HK.finishExpired(items, today, 123);
  assert.equal(r.changed.length, 2);
  assert.deepEqual(r.items.map(i => i.done), [true, false, true]);
  assert.equal(r.items[0].outcome, 'wasted');
  const back = HK.restoreItems(r.items, r.changed);
  assert.deepEqual(back.map(i => i.done), [false, false, false]);
});

test('knownNames 去重並依最近新增排序', () => {
  const mk = (name, createdAt) => ({ name, createdAt });
  assert.deepStrictEqual(HK.knownNames([mk('鮮奶', 1), mk('優格', 3), mk(' 鮮 奶 ', 5), mk('', 9)]), [' 鮮 奶 ', '優格']);
});
test('recallItem 帶入上次的類別與保存天數', () => {
  const items = [{ name: '鮮奶', category: '乳製品', location: '冷藏', quantity: 2, tempC: 4, openDays: 5, purchase: '2026-10-01', expiry: '2026-10-08', createdAt: 1 }];
  const r = HK.recallItem(items, ' 鮮奶 ', '2026-10-31');
  assert.strictEqual(r.category, '乳製品'); assert.strictEqual(r.shelfDays, 7); assert.strictEqual(r.expiry, '2026-11-07'); assert.strictEqual(r.openDays, 5);
  assert.strictEqual(HK.recallItem(items, '沒有', '2026-10-31'), null);
  assert.strictEqual(HK.recallItem([{ name: 'x', category: '其他', location: '常溫', purchase: '2026-10-10', expiry: '2026-10-01' }], 'x', '2026-10-31').expiry, null);
});

test('knownNames / recallItem 也納入購物清單名稱', () => {
  const shop = [{ name: '豆腐', category: '蔬菜', location: '冷藏', quantity: 2, addedAt: 10 }];
  assert.deepStrictEqual(HK.knownNames([{ name: '鮮奶', createdAt: 1 }], 50, shop), ['豆腐', '鮮奶']);
  const r = HK.recallItem([], '豆腐', '2026-10-31', shop);
  assert.strictEqual(r.category, '蔬菜'); assert.strictEqual(r.quantity, 2); assert.strictEqual(r.expiry, null);
  assert.strictEqual(HK.recallItem([], '豆腐', '2026-10-31'), null);
});

test('finishExpired 可指定記為 used(不算浪費)', () => {
  const today = '2026-10-30';
  const it = HK.makeItem({ name: 'a', category: '蔬菜', location: '冷藏', quantity: 1, expiry: HK.addDays(today, -2) }, today).item;
  const r = HK.finishExpired([it], today, 5, 'used');
  assert.equal(r.items[0].outcome, 'used');
  assert.equal(r.items[0].done, true);
});
test('removeItem / reinsertItem 刪除後可原位復原', () => {
  const mk = n => HK.makeItem({ name: n, category: '蔬菜', location: '冷藏', quantity: 1, expiry: '2026-11-05' }, T).item;
  const [a, b, c] = ['a', 'b', 'c'].map(mk);
  const after = HK.removeItem([a, b, c], b.id);
  assert.deepEqual(after.map(i => i.name), ['a', 'c']);
  assert.deepEqual(HK.reinsertItem(after, b, 1).map(i => i.name), ['a', 'b', 'c']);
  assert.equal(HK.reinsertItem([a, b], b, 0).length, 2);
  assert.equal(HK.reinsertItem([], b, 9).length, 1);
});

test('expiringText / shoppingText', () => {
  const T = '2026-11-01', mk = (name, off, extra = {}) => HK.makeItem(Object.assign({ name, category: '蔬菜', location: '冷藏', quantity: 1, expiry: HK.addDays(T, off), purchase: T }, extra), T).item;
  const items = [mk('牛奶', 2, { quantity: 2 }), mk('青江菜', -1), mk('橄欖油', 100), mk('優格', 0)];
  const done = Object.assign(mk('吃掉的', 1), { done: true });
  const t = HK.expiringText([...items, done], T, 7).split('\n');
  assert.equal(t.length, 4); assert.match(t[1], /青江菜.*過期 1 天/); assert.match(t[2], /優格.*今天到期/); assert.match(t[3], /牛奶 ×2.*2 天後/);
  assert.equal(HK.expiringText([items[2]], T, 7), '');
  let l = []; l = HK.addShopping(l, { name: '蛋', category: '其他', quantity: 2 }).list; l = HK.addShopping(l, { name: '菠菜', category: '蔬菜' }).list; l = HK.addShopping(l, { name: '已買', bought: true }).list;
  const s = HK.shoppingText(l); assert.match(s, /^【購物清單】/); assert.match(s, /蔬菜\n□ 菠菜/); assert.match(s, /□ 蛋 ×2/); assert.doesNotMatch(s, /已買/);
  assert.equal(HK.shoppingText([]), '');
});

test('guessCategory 依品名猜類別', () => {
  assert.deepEqual(HK.guessCategory('牛肉片'), { category: '肉類', location: '冷藏', days: 3 });
  assert.equal(HK.guessCategory('鮭魚').days, 2);
  assert.equal(HK.guessCategory('鮮奶').days, 7);
  assert.equal(HK.guessCategory('保久乳').days, undefined);
  assert.equal(HK.guessCategory('高麗菜').days, 10);
  assert.equal(HK.guessCategory('青江菜').days, 4);
  assert.equal(HK.guessCategory('草莓').days, 5);
  assert.equal(HK.guessCategory('韓式泡菜').days, 30);
  assert.equal(HK.guessCategory('蛋糕').days, 3);
  assert.equal(HK.guessCategory('牛奶').category, '乳製品');
  assert.equal(HK.guessCategory('小黃瓜').category, '蔬菜');
  assert.equal(HK.guessCategory('鮮奶油').category, '乳製品');
  assert.equal(HK.guessCategory('感冒藥水').category, '藥品');
  assert.equal(HK.guessCategory('洗面乳').category, '保養品');
  assert.equal(HK.guessCategory('烏龍茶').category, '飲料');
  assert.deepEqual(HK.guessCategory('雞蛋'), { category: '其他', location: '冷藏', days: 21 });
  assert.deepEqual(HK.guessCategory('全麥吐司'), { category: '其他', location: '常溫', days: 4 });
  assert.equal(HK.guessCategory('牛油果').category, '水果');
  assert.equal(HK.guessCategory('豬油').category, '調味料');
  assert.deepEqual(HK.guessCategory('泡麵'), { category: '其他', location: '常溫' });
  assert.equal(HK.guessCategory('雞胸肉').category, '肉類');
  assert.deepEqual(HK.guessCategory('水餃'), { category: '其他', location: '冷凍' });
  assert.deepEqual(HK.guessCategory('冷凍雞胸肉'), { category: '肉類', location: '冷凍' });
  assert.deepEqual(HK.guessCategory('板豆腐'), { category: '蔬菜', location: '冷藏', days: 5 });
  assert.deepEqual(HK.guessCategory('餃子皮'), { category: '其他', location: '冷藏', days: 5 });
  assert.equal(HK.guessCategory('  '), null); assert.equal(HK.guessCategory('xyz'), null); assert.equal(HK.guessCategory(null), null);
});

test('freezeItem:移到冷凍延長到期日、可還原;不適用的回傳 null', () => {
  const it = HK.makeItem(form({ name: '雞胸肉', category: '肉類', expiry: '2026-10-31', tempC: 4 }), T).item;
  const r = HK.freezeItem(it, T);
  assert.equal(r.item.location, '冷凍'); assert.equal(r.item.tempC, -18); assert.equal(r.item.expiry, '2027-01-27'); assert.equal(r.item.estimated, true);
  const back = HK.unfreezeItem(r.item);
  assert.equal(back.location, '冷藏'); assert.equal(back.expiry, '2026-10-31'); assert.equal(back.tempC, 4); assert.equal(back.locationBeforeFreeze, undefined);
  assert.equal(HK.freezeItem(Object.assign({}, it, { expiry: '2026-10-28' }), T), null);
  assert.equal(HK.freezeItem(Object.assign({}, it, { location: '冷凍' }), T), null);
  assert.equal(HK.freezeItem(Object.assign({}, it, { category: '飲料' }), T), null);
  assert.equal(HK.freezeItem(Object.assign({}, it, { openedAt: T }), T), null);
});

test('freezeSoon:只冷凍 2 天內到期且可冷凍者,changed 可用 restoreItems 還原', () => {
  const a = HK.makeItem(form({ name: '雞胸肉', category: '肉類', expiry: '2026-11-01' }), T).item;
  const b = HK.makeItem(form({ name: '牛奶', category: '飲料', expiry: '2026-11-01' }), T).item;
  const c = HK.makeItem(form({ name: '豬肉', category: '肉類', expiry: '2026-12-30' }), T).item;
  const r = HK.freezeSoon([a, b, c], '2026-10-31');
  assert.equal(r.changed.length, 1); assert.equal(r.items[0].location, '冷凍'); assert.equal(r.items[1], b); assert.equal(r.items[2], c);
  assert.deepEqual(HK.restoreItems(r.items, r.changed)[0], a);
});

test('toCSV:BOM、跳脫逗號與引號、公式注入防護、狀態與處理結果', () => {
  const a = HK.makeItem(form({ name: '牛奶, "特濃"', expiry: '2026-10-28' }), T).item;
  const b = HK.makeItem(form({ name: '=CMD()', expiry: '2026-12-01' }), T).item;
  const c = Object.assign({}, HK.makeItem(form({ name: '蛋' }), T).item, { done: true, outcome: 'wasted' });
  const csv = HK.toCSV([a, b, c], T);
  assert.ok(csv.startsWith('﻿名稱,'));
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 4);
  assert.ok(lines[1].startsWith('"牛奶, ""特濃""",乳製品,冷藏,1,'));
  assert.ok(lines[1].includes(',-1,已過期,'));
  assert.ok(lines[2].startsWith("'=CMD(),"));
  assert.ok(lines[3].endsWith(',是,浪費,,,,,,,,,,,,')); // 「處理日」「備註」與其後的選填欄,沒有資料時留空
});

test('dateWarnings:早於購買日、過期一年多、5 年後會提醒;正常日期無提醒', () => {
  const mk = f => HK.makeItem(form(f), T).item;
  assert.deepEqual(HK.dateWarnings(mk({ expiry: '2026-12-01' }), T), []);
  assert.ok(HK.dateWarnings(mk({ expiry: '2026-10-01', purchase: '2026-10-20' }), T).includes('到期日早於購買日'));
  assert.equal(HK.dateWarnings(mk({ expiry: '2025-01-01', purchase: '2024-12-01' }), T).length, 1);
  assert.equal(HK.dateWarnings(mk({ expiry: '2036-01-01' }), T).length, 1);
});

test('parseCSV:可讀回 toCSV 匯出(含逗號引號、公式防護、已處理)、略過壞列與重複', () => {
  const a = HK.makeItem(form({ name: '牛奶, "特濃"', expiry: '2026-12-01', quantity: 2 }), T).item;
  const b = HK.makeItem(form({ name: '=CMD()', expiry: '2026-12-05' }), T).item;
  const c = Object.assign({}, HK.makeItem(form({ name: '蛋', expiry: '2026-11-20' }), T).item, { done: true, outcome: 'wasted' });
  const csv = HK.toCSV([a, b, c], T) + '壞列,,,1,,not-a-date\r\n';
  const r = HK.parseCSV(csv, T, [a]);
  assert.equal(r.ok, true);
  assert.equal(r.skipped, 1);
  assert.equal(r.duplicates, 1);
  assert.equal(r.items.length, 2);
  assert.equal(r.items[0].name, '=CMD()');
  assert.equal(r.items[1].done, true);
  assert.equal(r.items[1].outcome, 'wasted');
  const r2 = HK.parseCSV(csv, T, []);
  assert.equal(r2.items[0].name, '牛奶, "特濃"');
  assert.equal(r2.items[0].quantity, 2);
  assert.equal(HK.parseCSV('a,b\r\n1,2', T).ok, false);
  assert.equal(HK.parseCSV('', T).ok, false);
});

test('backupDue:物品太少不提醒;超過 30 天才提醒;以備份日優先於起算日', () => {
  assert.equal(HK.backupDue(null, '2026-01-01', 4, T), false);
  assert.equal(HK.backupDue(null, '2026-01-01', 5, T), true);
  assert.equal(HK.backupDue('2026-01-01', '2026-01-01', 5, HK.addDays('2026-01-01', 29)), false);
  assert.equal(HK.backupDue('2026-01-01', '2020-01-01', 5, HK.addDays('2026-01-01', 30)), true);
  assert.equal(HK.backupDue(null, null, 9, T), false);
});

test('backupDue:備份過的人按「稍後再說」也要延後', () => {
  // 上次備份很久以前,今天按了稍後(起算日改成今天):30 天內不再提醒
  assert.equal(HK.backupDue('2026-01-01', '2026-03-01', 5, '2026-03-01'), false);
  assert.equal(HK.backupDue('2026-01-01', '2026-03-01', 5, HK.addDays('2026-03-01', 29)), false);
  assert.equal(HK.backupDue('2026-01-01', '2026-03-01', 5, HK.addDays('2026-03-01', 30)), true);
  assert.equal(HK.backupDue('壞掉的值', '2026-03-01', 5, HK.addDays('2026-03-01', 30)), true);
  assert.equal(HK.backupDue('2026-03-01', null, 5, HK.addDays('2026-03-01', 30)), true);
});

test('parseCSV:後面的列算比較新(名稱記憶與「最近新增」順序固定)', () => {
  const csv = '名稱,位置,購買日,到期日\n鮮奶,冷藏,2026-01-01,2026-01-08\n鮮奶,冷藏,2026-02-01,2026-02-15';
  const real = Date.now; Date.now = () => 1700000000000; // 同一毫秒內讀完
  let r; try { r = HK.parseCSV(csv, '2026-03-01'); } finally { Date.now = real; }
  assert.ok(r.items[1].createdAt > r.items[0].createdAt);
  assert.ok(r.items[1].createdAt <= 1700000000000);
  assert.equal(HK.recallItem(r.items, '鮮奶', '2026-03-01').shelfDays, 14);
});

test('frequentNames 依次數排序、需出現至少 2 次、忽略空白大小寫', () => {
  const mk = (name, createdAt) => ({ name, createdAt });
  const items = [mk('鮮奶', 1), mk('雞蛋', 2), mk('鮮 奶', 5), mk('雞蛋', 6), mk('鮮奶', 7), mk('優格', 9), mk('', 3)];
  assert.deepStrictEqual(HK.frequentNames(items), ['鮮奶', '雞蛋']);
  assert.deepStrictEqual(HK.frequentNames(items, 1), ['鮮奶']);
  assert.deepStrictEqual(HK.frequentNames([], 6), []);
});

test('shopSuggestions:常買但庫存沒有、清單也沒待買者才建議', () => {
  const mk = (name, done) => ({ name, done: !!done, createdAt: 1 });
  const items = [mk('牛奶', true), mk('牛奶', true), mk('雞蛋', true), mk('雞蛋', true), mk('吐司', true), mk('吐司', false), mk('吐司', true), mk('豆腐', true)];
  assert.deepStrictEqual(HK.shopSuggestions(items, []).sort(), ['牛奶', '雞蛋']);
  assert.deepStrictEqual(HK.shopSuggestions(items, [{ name: '牛奶', bought: false }]), ['雞蛋']);
  assert.deepStrictEqual(HK.shopSuggestions(items, [{ name: '牛奶', bought: true }]).sort(), ['牛奶', '雞蛋']);
});

test('parseBulk:多行/逗號、數量寫法、同名合併、猜類別並標估算', () => {
  const r = HK.parseBulk('鮮奶 x2\n- 雞蛋 1盒\n青江菜，豆腐、鮮奶\n\n洗面乳 ×3', T);
  const by = n => r.items.find(i => i.name === n);
  assert.equal(r.items.length, 5);
  assert.equal(by('鮮奶').quantity, 3);
  assert.equal(by('雞蛋').quantity, 1);
  assert.equal(by('洗面乳').quantity, 3);
  assert.equal(by('鮮奶').expiry, HK.addDays(T, 7));
  assert.equal(by('雞蛋').expiry, HK.addDays(T, 21));
  assert.equal(by('豆腐').category, '蔬菜');
  assert.ok(r.items.every(i => i.estimated && i.purchase === T));
  const u = HK.parseBulk('神祕東西', T).items[0];
  assert.equal(u.category, '其他');
  assert.equal(HK.parseBulk('', T).items.length, 0);
  assert.equal(HK.parseBulk('牛奶 x500', T).skipped.length, 1);
});

test('parseBulk:支援附到期日(11/20、11月20日、2027-01-05、到期11/20),不標估算', () => {
  const t = '2026-11-03';
  const r = HK.parseBulk('優格 x2 11/20\n豆腐 到期11月8日\n罐頭 2027-01-05\n牛奶 1/2\n青江菜', t);
  const by = n => r.items.find(i => i.name === n);
  assert.equal(by('優格').expiry, '2026-11-20'); assert.equal(by('優格').quantity, 2); assert.equal(by('優格').estimated, false);
  assert.equal(by('豆腐').expiry, '2026-11-08');
  assert.equal(by('罐頭').expiry, '2027-01-05');
  assert.equal(by('牛奶').expiry, '2027-01-02');
  assert.equal(by('青江菜').estimated, true);
  assert.equal(HK.parseBulk('鮮奶 10/20', t).items[0].expiry, '2026-10-20');
  assert.equal(HK.parseBulk('鮮奶 10/01', t).items[0].expiry, '2027-10-01');
});

test('parseBulk:@位置 語法覆蓋猜測的位置,且可與數量/到期日並用;非日期數字被略過', () => {
  const t = '2026-11-03';
  const r = HK.parseBulk('雞胸肉 @冷凍 x2\n@藥箱 感冒藥水 11/20\n鮮奶 @常溫\n牛奶 13/45', t);
  const by = n => r.items.find(i => i.name === n);
  assert.equal(by('雞胸肉').location, '冷凍'); assert.equal(by('雞胸肉').quantity, 2);
  assert.equal(by('雞胸肉').expiry, HK.suggestExpiry('肉類', '冷凍', t).date);
  assert.equal(by('感冒藥水').location, '藥箱'); assert.equal(by('感冒藥水').expiry, '2026-11-20');
  assert.equal(by('鮮奶').location, '常溫');
  assert.equal(r.skipped.length, 1);
});

test('removeShopping / restoreShopping 移除後可原位復原', () => {
  const l = [{ id: 'a', bought: false }, { id: 'b', bought: true }, { id: 'c', bought: true }, { id: 'd', bought: false }];
  const r = HK.removeShopping(l, x => x.bought);
  assert.deepEqual(r.shopping.map(x => x.id), ['a', 'd']);
  assert.deepEqual(HK.restoreShopping(r.shopping, r.removed).map(x => x.id), ['a', 'b', 'c', 'd']);
  assert.equal(HK.restoreShopping(l, r.removed).length, 4);
});

test('recipeCandidates:只取 3 天內到期的食材,排除過期/藥品/已處理/同名,依剩餘天數排序', () => {
  const mk = (name, category, location, off, extra = {}) => HK.makeItem(Object.assign({ name, category, location, quantity: 1, expiry: HK.addDays(T, off), purchase: T }, extra), T).item;
  const items = [mk('鮮奶', '乳製品', '冷藏', 2), mk('青江菜', '蔬菜', '冷藏', 0), mk('過期菜', '蔬菜', '冷藏', -1), mk('感冒藥', '藥品', '藥箱', 1),
    mk('雞胸肉', '肉類', '冷凍', 40), mk('鮮奶', '乳製品', '冷藏', 1), Object.assign(mk('吃完了', '蔬菜', '冷藏', 1), { done: true }), mk('洗面乳', '保養品', '櫃子', 1)];
  const c = HK.recipeCandidates(items, T);
  assert.deepStrictEqual(c.map(x => x.name), ['青江菜', '鮮奶']);
  assert.strictEqual(c[0].daysLeft, 0);
  assert.deepStrictEqual(HK.recipeCandidates([], T), []);
  assert.strictEqual(HK.recipeCandidates(items, T, 3, 1).length, 1);
});

test('recipePrompt 含食材與剩餘天數;parseRecipes 只收用到清單食材的有效食譜', () => {
  const list = [{ name: '青江菜', daysLeft: 0, location: '冷藏' }, { name: '鮮奶', daysLeft: 2, location: '冷藏' }];
  const p = HK.recipePrompt(list, T);
  assert.ok(p.includes("青江菜(今天到期,放冷藏)") && p.includes("鮮奶(2 天後到期,放冷藏)"));
  const raw = [{ title: '清炒青江菜', uses: ['青江菜', '不存在', '青江菜'], minutes: 10.4, how: '熱油爆香,下菜炒熟。' },
    { title: '亂編', uses: ['牛排'], minutes: 5, how: 'x' }, { title: '', uses: ['鮮奶'], how: 'x' }, null, 'str', { title: '奶茶', uses: ['鮮奶'], minutes: 9999, how: '煮開。' }];
  const r = HK.parseRecipes(raw, list);
  assert.strictEqual(r.length, 2);
  assert.deepStrictEqual(r[0], { title: '清炒青江菜', uses: ['青江菜'], minutes: 10, how: '熱油爆香,下菜炒熟。' });
  assert.strictEqual(r[1].minutes, null);
  assert.deepStrictEqual(HK.parseRecipes({ recipes: raw }, list).length, 2);
  assert.deepStrictEqual(HK.parseRecipes('壞掉', list), []);
});

test('shopBoughtToItems:已買項目一次轉成庫存物品,未買留在清單', () => {
  const T = '2026-11-04';
  let sh = HK.addShopping([], { name: '鮮奶', category: '乳製品', location: '冷藏', quantity: 2 }).list;
  sh = HK.addShopping(sh, { name: '青菜', category: '蔬菜', location: '冷藏', quantity: 1 }).list;
  sh.find(x => x.name === '鮮奶').bought = true;
  const r = HK.shopBoughtToItems(sh, T);
  assert.strictEqual(r.items.length, 1);
  assert.strictEqual(r.items[0].name, '鮮奶'); assert.strictEqual(r.items[0].quantity, 2);
  assert.strictEqual(r.items[0].estimated, true); assert.strictEqual(r.items[0].purchase, T);
  assert.deepStrictEqual(r.shopping.map(x => x.name), ['青菜']);
  assert.strictEqual(r.moved.length, 1);
  assert.strictEqual(HK.shopBoughtToItems(r.shopping, T).items.length, 0);
});

test('stats.cleanDays:距最近一次浪費的天數;沒浪費過則自最早處理日起算', () => {
  const T = '2026-11-05', at = d => new Date(d + 'T12:00:00').getTime();
  const mk = (o, d, name) => ({ id: name, name, done: true, outcome: o, doneAt: at(d), expiry: '2026-01-01', category: '其他', location: '冷藏', quantity: 1 });
  assert.strictEqual(HK.stats([], T).cleanDays, null);
  assert.strictEqual(HK.stats([{ id: 'x', name: 'x', done: true, expiry: T }], T).cleanDays, null);
  const a = HK.stats([mk('used', '2026-11-01', 'a'), mk('wasted', '2026-11-02', 'b'), mk('used', '2026-11-04', 'c')], T);
  assert.strictEqual(a.cleanDays, 3); assert.strictEqual(a.lastWasted, true);
  const b = HK.stats([mk('used', '2026-10-29', 'a')], T);
  assert.strictEqual(b.cleanDays, 7); assert.strictEqual(b.lastWasted, false);
});

test('titleFor 把需要注意的數量放在分頁標題', () => {
  assert.strictEqual(HK.titleFor({ expired: 0, urgent: 0, soon: 3, ok: 5 }), 'housekeeper');
  assert.strictEqual(HK.titleFor({ expired: 1, urgent: 2, soon: 0, ok: 0 }), '(3) housekeeper');
  assert.strictEqual(HK.titleFor({ expired: 150, urgent: 0 }), '(99+) housekeeper');
});

test('sortDone 依處理時間新到舊;pruneDone 只清舊的已處理紀錄', () => {
  const mk = (n, doneAt, done = true, expiry = '2026-10-01') => ({ id: n, name: n, done, doneAt, expiry });
  const now = Date.parse('2026-11-05T04:00:00Z');
  const day = 86400000;
  const items = [mk('a', now - 200 * day), mk('b', now - 1 * day), mk('c', null), mk('d', now - 100 * day), mk('e', now - 300 * day, false)];
  assert.deepStrictEqual(HK.sortDone(items.filter(i => i.done)).map(i => i.id), ['b', 'd', 'a', 'c']);
  const r = HK.pruneDone(items, 90, '2026-11-05');
  assert.deepStrictEqual(r.removed.map(i => i.id), ['a', 'd']);
  assert.deepStrictEqual(r.kept.map(i => i.id), ['b', 'c', 'e']);
  assert.strictEqual(HK.pruneDone(items, 400, '2026-11-05').removed.length, 0);
});

test('parseScanMulti / scanToBulkText:多件辨識轉成批次新增文字', () => {
  const raw = [{ name: '鮮奶', category: '乳製品', location: '冷藏', expiry: '2026-11-20', quantity: 2 }, { name: '青江菜', category: '蔬菜', location: '冷藏', expiry: null }, { name: '' }, 'x'];
  const list = HK.parseScanMulti(raw, T);
  assert.equal(list.length, 2);
  assert.deepEqual(HK.parseScanMulti({ items: raw }, T).map(r => r.name), ['鮮奶', '青江菜']);
  assert.deepEqual(HK.parseScanMulti('壞掉', T), []);
  assert.equal(HK.parseScanMulti(new Array(30).fill({ name: 'a' }), T).length, 15);
  const txt = HK.scanToBulkText(list);
  const b = HK.parseBulk(txt, T).items;
  assert.equal(b.length, 2); assert.equal(b[0].quantity, 2); assert.equal(b[0].expiry, '2026-11-20'); assert.equal(b[0].location, '冷藏');
  assert.equal(b[1].estimated, true);
});

test('scanMultiPrompt: 收據模式加註略過價格且 expiry 填 null', () => {
  const n = HK.scanMultiPrompt('2026-11-05'), r = HK.scanMultiPrompt('2026-11-05', { receipt: true });
  assert.ok(!n.includes('收據:只列'));
  assert.ok(r.includes('略過價格') && r.includes('expiry 一律填 null'));
  assert.ok(r.startsWith(n.slice(0, 40)));
});

test('upcoming: 未來 14 天每日到期數', () => {
  const mk = (name, expiry, done = false) => ({ name, expiry, done });
  const u = HK.upcoming([mk('a', '2026-11-05'), mk('b', '2026-11-05'), mk('c', '2026-11-07'), mk('d', '2026-11-18'), mk('e', '2026-11-19'), mk('f', '2026-11-01'), mk('g', '2026-11-05', true)], '2026-11-05');
  assert.equal(u.days.length, 14); assert.equal(u.days[0].count, 2); assert.equal(u.days[2].count, 1); assert.equal(u.days[13].count, 1);
  assert.equal(u.overdue, 1); assert.equal(u.later, 1); assert.equal(u.days[13].date, '2026-11-18');
});

test('filterItems 可依到期日篩選', () => {
  const m = (name, expiry) => ({ name, category: '其他', location: '冷藏', expiry });
  const r = HK.filterItems([m('a', '2026-11-08'), m('b', '2026-11-09')], { expiry: '2026-11-08' });
  assert.deepEqual(r.map(i => i.name), ['a']);
});

test('filterItems 可只列估算到期日的物品,並與位置條件合併', () => {
  const m = (name, location, estimated) => ({ name, category: '其他', location, expiry: '2026-12-10', estimated });
  const list = [m('a', '冷藏', true), m('b', '冷藏', false), m('c', '冷凍', true)];
  assert.deepEqual(HK.filterItems(list, { estimated: true }).map(i => i.name), ['a', 'c']);
  assert.deepEqual(HK.filterItems(list, { estimated: true, location: '冷凍' }).map(i => i.name), ['c']);
  assert.strictEqual(HK.filterItems(list, { estimated: false }).length, 3);
});

test('cleanState:丟掉壞項目、補預設欄位、非預期結構回傳 null', () => {
  assert.strictEqual(HK.cleanState(null), null);
  assert.strictEqual(HK.cleanState({ items: 'x' }), null);
  const r = HK.cleanState({ items: [null, 5, { id: 'a', name: '蛋', expiry: '2026-11-20' }, { id: 'b', name: '', expiry: '2026-11-20' }, { id: 'c', name: '壞日期', expiry: 'abc' }], shopping: [null, { name: '米' }] });
  assert.strictEqual(r.dropped, 4);
  assert.strictEqual(r.state.items.length, 1);
  assert.strictEqual(r.state.items[0].quantity, 1);
  assert.strictEqual(r.state.items[0].location, '冷藏');
  assert.strictEqual(r.state.shopping.length, 1);
  assert.deepStrictEqual(HK.cleanState({ items: [] }).state.shopping, []);
});

test('syncAction:雲端較新採用、本機較新補傳、空的本機不覆蓋雲端', () => {
  const st = (updatedAt, n) => ({ updatedAt, items: Array.from({ length: n }, (_, k) => ({ id: 'i' + k, name: 'a', expiry: '2026-12-01' })), shopping: [] });
  assert.strictEqual(HK.syncAction(st(1, 1), st(2, 1)), 'adopt');
  assert.strictEqual(HK.syncAction(st(3, 1), st(2, 1)), 'push');
  assert.strictEqual(HK.syncAction(st(2, 1), st(2, 1)), 'keep');
  assert.strictEqual(HK.syncAction(st(3, 0), st(2, 4)), 'keep');
  assert.strictEqual(HK.syncAction(st(1, 1), null), 'push');
  assert.strictEqual(HK.syncAction(st(0, 0), null), 'keep');
  assert.strictEqual(HK.syncAction(st(1, 1), { updatedAt: 9, items: 'broken' }), 'keep');
});

test('adoptState:同 id 物件就地更新、多出的欄位清掉、新增與刪除照雲端', () => {
  const a = { id: 'a', name: '舊', openedAt: '2026-11-01' }, gone = { id: 'g', name: 'x' };
  const r = HK.adoptState({ items: [a, gone], shopping: [] }, { updatedAt: 5, items: [{ id: 'a', name: '新' }, { id: 'b', name: 'y' }], shopping: [] });
  assert.strictEqual(r.items[0], a);
  assert.deepStrictEqual(a, { id: 'a', name: '新' });
  assert.deepStrictEqual(r.items.map(i => i.id), ['a', 'b']);
  assert.strictEqual(r.updatedAt, 5);
});

test('CSV 匯入:試算表改過的日期格式與民國年', () => {
  const r = HK.parseCSV('名稱,到期日,購買日\n牛奶,2026/12/1,2026/11/20\n醬油,116/3/5,\n怪,12/1/2026,\n怪二,2026/13/1,', '2026-11-26');
  assert.deepStrictEqual(r.items.map(i => i.expiry), ['2026-12-01', '2027-03-05']);
  assert.strictEqual(r.items[0].purchase, '2026-11-20');
  assert.strictEqual(r.skipped, 2);
});

test('CSV 匯入:Big5 與 UTF-8 位元組都能解讀', () => {
  // 「名稱」的 Big5 位元組
  assert.strictEqual(HK.decodeCSV(new Uint8Array([0xa6, 0x57, 0xba, 0xd9])), '名稱');
  assert.strictEqual(HK.decodeCSV(new TextEncoder().encode('名稱,到期日')), '名稱,到期日');
});

test('CSV 匯入:已處理紀錄不重複匯入,處理日保留', () => {
  const mk = () => Object.assign(HK.makeItem({ name: '牛奶', quantity: 1, expiry: '2026-11-10' }, '2026-11-26').item, { done: true, doneAt: new Date(2026, 10, 9, 8).getTime(), outcome: 'used' });
  const csv = HK.toCSV([mk(), mk()], '2026-11-26');
  const fresh = HK.parseCSV(csv, '2026-11-26', []);
  assert.strictEqual(fresh.items.length, 2);
  assert.strictEqual(HK.todayStr(new Date(fresh.items[0].doneAt)), '2026-11-09');
  assert.strictEqual(HK.parseCSV(csv, '2026-11-26', fresh.items).items.length, 0);
  assert.strictEqual(HK.parseCSV(csv, '2026-11-26', [mk()]).items.length, 1);
  const noDay = HK.parseCSV('名稱,到期日,已處理\n蛋,2026-11-01,是', '2026-11-26');
  assert.strictEqual(noDay.items[0].doneAt, null);
});

test('CSV 匯入:同名同位置同到期日的兩批都保留,重複匯入不翻倍', () => {
  const mk = q => HK.makeItem({ name: '優格', quantity: q, expiry: '2026-12-10' }, '2026-11-26').item;
  const csv = HK.toCSV([mk(1), mk(4)], '2026-11-26');
  const fresh = HK.parseCSV(csv, '2026-11-26', []);
  assert.deepStrictEqual(fresh.items.map(i => i.quantity), [1, 4]);
  const again = HK.parseCSV(csv, '2026-11-26', fresh.items);
  assert.strictEqual(again.items.length, 0);
  assert.strictEqual(again.duplicates, 2);
  const one = HK.parseCSV(csv, '2026-11-26', [mk(1)]);
  assert.strictEqual(one.items.length, 1);
  assert.strictEqual(one.duplicates, 1);
});

test('applyEdit:只改備註保留復原冷凍;改到期日才放棄', () => {
  const base = HK.makeItem({ name: '雞肉', category: '肉類', quantity: 1, expiry: '2026-11-28' }, '2026-11-26').item;
  const frozen = HK.freezeItem(base, '2026-11-26').item;
  const next = o => HK.makeItem(Object.assign({}, frozen, o), '2026-11-26', frozen.id).item;
  assert.strictEqual(HK.applyEdit(frozen, next({ notes: '一半' })).locationBeforeFreeze, '冷藏');
  assert.strictEqual(HK.applyEdit(frozen, next({ expiry: '2027-01-01' })).locationBeforeFreeze, undefined);
});

test('applyEdit:開封中手動改到期日,復原開封不蓋掉新日期', () => {
  const base = HK.makeItem({ name: '牛奶', category: '乳製品', quantity: 1, expiry: '2026-12-20' }, '2026-11-26').item;
  const opened = HK.openItem(base, '2026-11-26').item;
  const edited = HK.applyEdit(opened, HK.makeItem(Object.assign({}, opened, { expiry: '2026-12-05' }), '2026-11-26', opened.id).item);
  assert.strictEqual(HK.unopenItem(edited).expiry, '2026-12-05');
});

test('備份還原保留復原冷凍資訊', () => {
  const base = HK.makeItem({ name: '雞肉', category: '肉類', quantity: 1, expiry: '2026-11-28', tempC: 4 }, '2026-11-26').item;
  const frozen = HK.freezeItem(base, '2026-11-26').item;
  const back = HK.parseBackup(HK.exportBackup({ items: [frozen], settings: {} }), '2026-11-26').items[0];
  assert.strictEqual(HK.unfreezeItem(back).location, '冷藏');
  assert.strictEqual(HK.unfreezeItem(back).expiry, '2026-11-28');
});

test('一次新增:行首編號會去掉,小數容量不被截斷', () => {
  const r = HK.parseBulk('1. 牛奶\n2)蘋果\n2.5L鮮奶', '2026-11-26');
  assert.deepStrictEqual(r.items.map(i => i.name), ['牛奶', '蘋果', '2.5L鮮奶']);
});

test('購物清單:只有品名時依紀錄或品名分類,鮮奶不會被估成 30 天', () => {
  assert.deepStrictEqual(HK.shopDefaults('鮮奶', []), { category: '乳製品', location: '冷藏' });
  assert.deepStrictEqual(HK.shopDefaults('神秘物', []), {});
  // 舊清單裡未分類(其他/冷藏)的項目在放入清單時重新判斷
  const old = { name: '鮮奶', category: '其他', location: '冷藏', quantity: 1, bought: true };
  const f = HK.shopToForm(old, '2026-11-26');
  assert.strictEqual(f.category, '乳製品');
  assert.strictEqual(f.expiry, '2026-12-03');
  assert.strictEqual(HK.shopToForm({ name: '吐司', category: '其他', location: '常溫', quantity: 1 }, '2026-11-26').expiry, '2026-11-30');
});

test('購物清單:放入清單沿用上次的保存天數與開封天數', () => {
  const hist = [{ id: 'a', name: '保久乳', category: '乳製品', location: '冷藏', purchase: '2026-05-01', expiry: '2026-10-28', openDays: 7, tempC: 4, createdAt: 1, done: true }];
  const r = HK.shopBoughtToItems([{ id: 's', name: '保久乳', category: '乳製品', location: '冷藏', quantity: 2, bought: true }], '2026-11-26', hist);
  assert.strictEqual(r.items[0].expiry, HK.addDays('2026-11-26', 180));
  assert.strictEqual(r.items[0].openDays, 7);
  assert.strictEqual(r.items[0].estimated, true);
});

test('名稱記憶:忽略上次開封或移到冷凍後改過的位置與到期日', () => {
  const base = HK.makeItem({ name: '雞胸肉', category: '肉類', location: '冷藏', quantity: 1, purchase: '2026-11-01', expiry: '2026-11-04', tempC: 4 }, '2026-11-01').item;
  const frozen = HK.freezeItem(base, '2026-11-02').item;
  const a = HK.recallItem([frozen], '雞胸肉', '2026-11-26');
  assert.strictEqual(a.location, '冷藏');
  assert.strictEqual(a.shelfDays, 3);
  assert.strictEqual(a.tempC, 4);
  const milk = HK.makeItem({ name: '鮮奶', category: '乳製品', location: '冷藏', quantity: 1, purchase: '2026-11-01', expiry: '2026-11-15' }, '2026-11-01').item;
  assert.strictEqual(HK.recallItem([HK.openItem(milk, '2026-11-02').item], '鮮奶', '2026-11-26').shelfDays, 14);
});

test('estimateExpiry:紀錄 > 品名天數 > 類別估算,改類別或位置就換算法', () => {
  const d = '2026-11-26';
  assert.equal(HK.estimateExpiry('雞胸肉', '肉類', '冷藏', d), '2026-11-29');
  assert.equal(HK.estimateExpiry('雞胸肉', '肉類', '冷凍', d), HK.suggestExpiry('肉類', '冷凍', d).date);
  assert.equal(HK.estimateExpiry('牛番茄', '蔬菜', '冷藏', d), HK.suggestExpiry('蔬菜', '冷藏', d).date);
  const old = HK.makeItem({ name: '雞胸肉', category: '肉類', location: '冷藏', quantity: 1, purchase: '2026-11-01', expiry: '2026-11-03' }, d).item;
  assert.equal(HK.estimateExpiry('雞胸肉', '肉類', '冷藏', d, [old]), '2026-11-28');
});

test('guessCategory:台灣常見品名不被單一字誤判', () => {
  const g = n => { const r = HK.guessCategory(n); return `${r.category}/${r.location}`; };
  for (const n of ['山藥', '牛蒡', '牛番茄', '雞腿菇']) assert.equal(g(n), '蔬菜/冷藏', n);
  for (const n of ['藥燉排骨', '藥膳雞']) assert.equal(g(n), '肉類/冷藏', n);
  for (const n of ['肉鬆', '魚鬆', '豬肉乾', '芒果乾', '蝦味先', '牛奶糖', '鳳梨酥', '蛋捲']) assert.equal(g(n), '其他/常溫', n);
  assert.equal(g('蘋果汁'), '飲料/常溫');
  assert.equal(g('碘酒'), '藥品/藥箱');
  for (const n of ['乳清蛋白', '能量棒']) assert.equal(g(n), '其他/常溫', n);
  for (const n of ['羊奶', '鮮乳']) assert.equal(g(n), '乳製品/冷藏', n);
  assert.equal(g('文旦'), '水果/冷藏');
  assert.equal(g('羊肉片'), '肉類/冷藏');
  assert.equal(g('魚油'), '藥品/藥箱');
  assert.equal(HK.guessCategory('茶葉蛋').days, 3);
  assert.equal(HK.guessCategory('雞蛋').days, 21);
});

test('parseBulk:緊接英文字母的數字是品名,不是數量', () => {
  const one = t => { const i = HK.parseBulk(t, '2026-11-26').items[0]; return [i.name, i.quantity]; };
  assert.deepEqual(one('維他命B12'), ['維他命B12', 1]);
  assert.deepEqual(one('輔酵素Q10 3瓶'), ['輔酵素Q10', 3]);
  assert.deepEqual(one('B12 x2'), ['B12', 2]);
  assert.deepEqual(one('可樂2'), ['可樂', 2]);
  assert.deepEqual(one('Coke 2'), ['Coke', 2]);
});

test('openOne:數量多於 1 只開封一個,其餘到期日不變;不重複計入常買', () => {
  const d = '2026-11-26';
  const milk = HK.makeItem({ name: '鮮奶', category: '乳製品', location: '冷藏', quantity: 3, expiry: '2026-12-10' }, d, 'm').item;
  const r = HK.openOne(milk, d, 'o');
  assert.deepEqual([r.opened.id, r.opened.quantity, r.opened.expiry, r.opened.openedAt, r.opened.splitFrom], ['o', 1, '2026-12-01', d, 'm']);
  assert.deepEqual([r.rest.id, r.rest.quantity, r.rest.expiry, r.rest.openedAt], ['m', 2, '2026-12-10', null]);
  assert.equal(milk.quantity, 3);
  assert.deepEqual(HK.frequentNames([r.rest, r.opened]), []);
  assert.equal(HK.parseBackup(HK.exportBackup({ items: [r.opened], settings: {} }), d).items[0].splitFrom, 'm');
  const single = HK.openOne(Object.assign({}, milk, { quantity: 1 }), d);
  assert.equal(single.rest, null);
  assert.equal(single.opened.id, 'm');
  assert.equal(HK.openOne(r.opened, d), null);
});

test('另一個分頁的資料:較新才採用,同 id 沿用原物件,壞資料不理', () => {
  const item = { id: 'a', name: '鮮奶', expiry: '2026-12-01', quantity: 2 };
  const cur = { items: [item], shopping: [], updatedAt: 10 };
  const raw = JSON.stringify({ items: [{ id: 'a', name: '鮮奶', expiry: '2026-12-01', quantity: 1 }], shopping: [], updatedAt: 20 });
  assert.equal(HK.fromOtherTab(cur, 'not json'), null);
  assert.equal(HK.fromOtherTab(cur, 'null'), null);
  assert.equal(HK.fromOtherTab(cur, JSON.stringify({ items: [], updatedAt: 10 })), null);
  const next = HK.fromOtherTab(cur, raw);
  assert.equal(next.updatedAt, 20);
  assert.equal(next.items[0], item);
  assert.equal(item.quantity, 1);
});

test('提醒天數:空白或超出範圍時維持原值,0 是有效值', () => {
  assert.equal(HK.reminderDaysFrom('', 5), 5);
  assert.equal(HK.reminderDaysFrom('  ', 5), 5);
  assert.equal(HK.reminderDaysFrom('0', 5), 0);
  assert.equal(HK.reminderDaysFrom('7.4', 5), 7);
  assert.equal(HK.reminderDaysFrom('-1', 5), 5);
  assert.equal(HK.reminderDaysFrom('61', 5), 5);
  assert.equal(HK.reminderDaysFrom('abc', 5), 5);
});

test('CSV 匯出再匯入保留備註(含換行、逗號與公式開頭)', () => {
  const a = HK.makeItem({ name: '果醬', expiry: '2027-01-01', quantity: 1, notes: '阿嬤做的,冰最下層\n開了要快吃' }, '2026-11-27').item;
  const b = HK.makeItem({ name: '藥膏', expiry: '2027-02-01', quantity: 1, notes: '=一天兩次' }, '2026-11-27').item;
  const csv = HK.toCSV([a, b], '2026-11-27');
  assert.ok(csv.includes("'=一天兩次"));
  const r = HK.parseCSV(csv, '2026-11-27');
  assert.deepStrictEqual(r.items.map(i => i.notes), [a.notes, b.notes]);
  assert.strictEqual(HK.parseCSV('名稱,到期日\n米,2027-01-01\n', '2026-11-27').items[0].notes, '');
});

test('想菜色「換一批」把建議過的菜名帶進提示,最多 12 道', () => {
  const list = [{ name: '雞蛋', daysLeft: 1, location: '冷藏' }];
  assert.ok(!HK.recipePrompt(list, '2026-11-27').includes('已經建議過'));
  const seen = Array.from({ length: 15 }, (_, k) => `菜${k + 1}號`);
  const p = HK.recipePrompt(list, '2026-11-27', seen);
  assert.ok(p.includes('菜15號') && p.includes('菜4號') && !p.includes('菜3號'));
});

test('bannerText:沒有快到期時不寫「另有 0 項」,提醒 0 天寫今天到期', () => {
  assert.strictEqual(HK.bannerText(2, 0, 3), '有 2 項已過期，請盡快處理');
  assert.strictEqual(HK.bannerText(2, 1, 3), '有 2 項已過期，另有 1 項快到期，請盡快處理');
  assert.strictEqual(HK.bannerText(0, 3, 3), '有 3 項在 3 天內到期');
  assert.strictEqual(HK.bannerText(0, 1, 0), '有 1 項今天到期');
  assert.strictEqual(HK.bannerText(0, 0, 3), '');
});

test('doneNote:顯示處理日與結果,跨年帶年份,沒有處理日只寫結果', () => {
  const at = s => new Date(s + 'T12:00:00').getTime();
  assert.strictEqual(HK.doneNote({ doneAt: at('2026-10-05'), outcome: 'used' }, T), '10/5 用完');
  assert.strictEqual(HK.doneNote({ doneAt: at('2025-12-31'), outcome: 'wasted' }, T), '2025/12/31 過期才處理');
  assert.strictEqual(HK.doneNote({ doneAt: null }, T), '用完');
});

test('已處理紀錄可改處理結果:applyEdit 保留處理日,統計跟著變;搜尋找得到', () => {
  const base = HK.makeItem({ name: '鮮奶', category: '乳製品', quantity: 1, expiry: '2026-11-20' }, '2026-11-10').item;
  const done = HK.finishItem(base, '2026-11-27', { now: 1000 }).item;
  assert.strictEqual(done.outcome, 'wasted');
  const next = HK.makeItem(Object.assign({}, done), '2026-11-27', done.id).item;
  assert.strictEqual(HK.applyEdit(done, next).outcome, 'wasted'); // 沒改就維持原結果
  const fixed = HK.applyEdit(done, Object.assign(next, { outcome: 'used' }));
  assert.deepStrictEqual([fixed.done, fixed.doneAt, fixed.outcome], [true, 1000, 'used']);
  assert.strictEqual(HK.stats([fixed], '2026-11-27').wasted, 0);
  assert.strictEqual(HK.filterItems([fixed], { query: '鮮' }).length, 1);
});

test('存檔失敗依原因說明,行事曆檔被擋要講清楚', () => {
  assert.match(HK.saveErrorText('declined', 'a.json'), /已取消/);
  assert.match(HK.saveErrorText('rejected_extension', 'housekeeper-expiry.ics'), /行事曆檔/);
  assert.doesNotMatch(HK.saveErrorText('rejected_extension', 'a.csv'), /行事曆/);
  assert.match(HK.saveErrorText('unavailable', 'a.json'), /無法下載/);
  assert.match(HK.saveErrorText(undefined), /沒有儲存成功/);
});

test('雲端容量:快滿與超過上限時的同步訊息', () => {
  assert.equal(HK.cloudBytes({ a: '中' }), Buffer.byteLength(JSON.stringify({ a: '中' })));
  assert.equal(HK.cloudLevel(1000), 'ok');
  assert.equal(HK.cloudLevel(HK.CLOUD_LIMIT * 0.9), 'near');
  assert.equal(HK.cloudLevel(HK.CLOUD_LIMIT + 1), 'over');
  assert.equal(HK.syncText(true, 10), '已同步到雲端');
  assert.match(HK.syncText(true, HK.CLOUD_LIMIT * 0.9), /快滿/);
  assert.match(HK.syncText(false, HK.CLOUD_LIMIT + 1), /存不下/);
  assert.match(HK.syncText(false, 10), /同步失敗/);
});

test('guessCategory:熟食即食品給短天數,名字帶菜、茶、鹽、酒的不再誤判', () => {
  const g = HK.guessCategory;
  for (const n of ['飯糰', '雞腿便當', '鮪魚三明治', '壽司']) assert.deepStrictEqual(g(n), { category: '其他', location: '冷藏', days: 1 }, n);
  for (const n of ['剩菜', '滷味', '味噌湯']) assert.strictEqual(g(n).days, 3, n);
  assert.strictEqual(g('茶碗蒸').location, '冷藏');
  for (const n of ['番茄醬', '沙茶醬', '料理米酒', '滷味包', '壽司醋']) assert.strictEqual(g(n).category, '調味料', n);
  for (const n of ['生理食鹽水', '酒精', 'OK繃']) assert.strictEqual(g(n).category, '藥品', n);
  assert.strictEqual(g('蘋果西打').category, '飲料');
  assert.strictEqual(g('無酒精啤酒').category, '飲料');
  assert.strictEqual(g('便當盒').category, '日用品');
  assert.strictEqual(g('沙拉油').category, '調味料');
  assert.strictEqual(g('番茄').category, '蔬菜');
  assert.strictEqual(g('紫菜').location, '常溫');
});

test('parseBulk:有效期限標籤、民國年、8 位數、括號、號、日期後接數量', () => {
  const one = s => HK.parseBulk(s, '2026-11-28').items[0];
  for (const s of ['鮮奶 有效期限:12/3', '鮮奶 保存期限12/3', '鮮奶 到期日 12/3', '鮮奶(12/3)', '鮮奶 12/3前', '鮮奶 12月3號', '鮮奶 115/12/3', '鮮奶 民國115年12月3日', '鮮奶 20261203', '鮮奶 exp 2026.12.03']) {
    const i = one(s);
    assert.ok(i, s); assert.deepStrictEqual([i.name, i.expiry, i.quantity, i.estimated], ['鮮奶', '2026-12-03', 1, false], s);
  }
  for (const s of ['鮮奶 12/3 x2', '鮮奶 12/3 2瓶', '鮮奶x2 (12/3)', '鮮奶 2瓶 12/3']) {
    const i = one(s);
    assert.deepStrictEqual([i.name, i.expiry, i.quantity], ['鮮奶', '2026-12-03', 2], s);
  }
  assert.strictEqual(one('可樂 1.5L').name, '可樂 1.5L');
  assert.strictEqual(one('維他命B12').quantity, 1);
  assert.strictEqual(one('雞蛋 10').quantity, 10);
  assert.deepStrictEqual(HK.parseBulk('鮮奶 2/30', '2026-11-28').items, []);
});

test('shortDay:同年省略年份', () => {
  assert.strictEqual(HK.shortDay('2026-12-03', '2026-11-28'), '12/3');
  assert.strictEqual(HK.shortDay('2027-01-05', '2026-11-28'), '2027/1/5');
});

test('parseBulk:同名但到期日或位置不同分開記,完全相同才合併', () => {
  const r = HK.parseBulk('鮮奶 12/10\n鮮奶 11/30\n鮮奶 11/30\n雞胸肉 @冷凍\n雞胸肉', '2026-11-28');
  assert.deepStrictEqual(r.items.map(i => [i.name, i.quantity, i.location, i.estimated ? '' : i.expiry]),
    [['鮮奶', 1, '冷藏', '2026-12-10'], ['鮮奶', 2, '冷藏', '2026-11-30'], ['雞胸肉', 1, '冷凍', ''], ['雞胸肉', 1, '冷藏', '']]);
});

test('parseBulk:中文數量與寫在前面的數量', () => {
  const one = s => { const i = HK.parseBulk(s, '2026-11-28').items[0]; return [i.name, i.quantity]; };
  for (const [s, name, q] of [['鮮奶兩瓶', '鮮奶', 2], ['雞蛋 一盒', '雞蛋', 1], ['兩瓶鮮奶', '鮮奶', 2], ['2盒雞蛋', '雞蛋', 2],
    ['十二顆蘋果', '蘋果', 12], ['蘋果二十顆', '蘋果', 20], ['牙刷三支', '牙刷', 3], ['一把青菜', '青菜', 1], ['三顆蛋', '蛋', 3], ['兩個便當 @冷凍', '便當', 2], ['B12兩瓶', 'B12', 2]])
    assert.deepStrictEqual(one(s), [name, q], s);
});

test('parseBulk:中文數量可與日期並用', () => {
  for (const s of ['鮮奶兩瓶 12/3', '鮮奶 12/3 兩瓶', '兩瓶鮮奶 12/3']) {
    const i = HK.parseBulk(s, '2026-11-28').items[0];
    assert.deepStrictEqual([i.name, i.quantity, i.expiry], ['鮮奶', 2, '2026-12-03'], s);
  }
});

test('parseBulk:帶中文數字的品名不當成數量', () => {
  for (const s of ['三明治', '五花肉', '九層塔', '四季豆', '百香果', '一條根貼布', '四個月寶寶米餅', '五片裝面膜', '三合一咖啡', '兩百片', '第一包', '3入組衛生紙', '2條根', '三支雨傘標友露安', '十全十美'])
    assert.deepStrictEqual(HK.parseBulk(s, '2026-11-28').items.map(i => [i.name, i.quantity]), [[s, 1]], s);
  const x = HK.parseBulk('三入組衛生紙 x2', '2026-11-28').items[0];
  assert.deepStrictEqual([x.name, x.quantity], ['三入組衛生紙', 2]);
});

test('parseBulk:認不出類別又沒寫日期的列在 unknown', () => {
  const r = HK.parseBulk('神祕東西\n鮮奶\n某某物 12/3\n怪東西 @冷凍', '2026-11-28');
  assert.deepStrictEqual(r.items.filter(i => r.unknown.has(i.id)).map(i => i.name), ['神祕東西', '怪東西']);
});

test('常見台灣品名分類:易混詞與先前認不出的品名', () => {
  const g = n => { const r = HK.guessCategory(n); return r ? `${r.category}/${r.location}` : null; };
  const want = {
    '調味料/常溫': ['豆腐乳', '巧克力醬', '辣椒醬', '椰子油', '干貝醬', '煉乳'],
    '乳製品/冷藏': ['巧克力牛奶', '調味乳'],
    '藥品/藥箱': ['膠原蛋白', '維生素C', 'B群', '鈣片', '鼻噴劑'],
    '其他/冷藏': ['滴雞精'],
    '其他/常溫': ['喉糖', '口香糖', '豬肉紙', '香瓜子', '蛋黃酥', '芋頭酥', '麵線', '燕麥', '穀片'],
    '保養品/櫃子': ['漱口水', '口紅', '粉底液'],
    '日用品/櫃子': ['衛生棉', '尿布', '洗手乳', '香皂', '牙刷', '保鮮膜', '棉花棒'],
    '肉類/冷藏': ['蚵仔', '牡蠣', '干貝', '小卷', '熱狗', '臘腸', '蚵仔麵線'],
    '水果/冷藏': ['蓮霧', '百香果', '釋迦', '哈密瓜', '香瓜', '香水檸檬'],
    '蔬菜/冷藏': ['九層塔', '甜椒', '辣椒', '芋頭'],
    '飲料/常溫': ['舒跑', '椰奶', '高粱', '燕麥奶'],
  };
  for (const [k, names] of Object.entries(want)) for (const n of names) assert.strictEqual(g(n), k, n);
});

test('購物清單放入庫存:認不出類別的品名要標示暫估', () => {
  assert.strictEqual(HK.shopToForm(HK.makeShopItem({ name: '神祕商品' }), T).rough, true);
  assert.strictEqual(HK.shopToForm(HK.makeShopItem({ name: '鮮奶' }), T).rough, false);
  const old = HK.makeItem({ name: '神祕商品', category: '其他', location: '冷藏', quantity: 1, purchase: T, expiry: HK.addDays(T, 9) }, T).item;
  assert.strictEqual(HK.shopToForm(HK.makeShopItem({ name: '神祕商品' }), T, [old]).rough, false);
  const list = ['神祕商品', '鮮奶', '另一個怪東西', '第三個怪東西'].map(name => HK.makeShopItem({ name, bought: true }));
  const r = HK.shopBoughtToItems(list, T);
  assert.deepStrictEqual(r.rough, ['神祕商品', '另一個怪東西', '第三個怪東西']);
  assert.match(HK.shopPutText(4, r.rough), /認不出類別：神祕商品、另一個怪東西 等 3 項/);
  assert.strictEqual(HK.shopPutText(2, []), '已放入 2 項（到期日為估算）');
});

test('canFreeze:不建議冷凍帶殼蛋、罐頭、乾貨、生菜瓜果等;熟食、麵包、一般食材仍可', () => {
  const mk = (name, category, location) => ({ name, category, location, expiry: '2026-11-29', quantity: 1 });
  const check = name => { const g = HK.guessCategory(name) || { category: '其他', location: '冷藏' }; return HK.canFreeze(mk(name, g.category, g.location)); };
  for (const n of ['雞蛋', '洗選蛋', '茶葉蛋', '皮蛋', '鮪魚罐頭', '玉米罐頭', '泡麵', '餅乾', '生菜', '小黃瓜', '西瓜', '馬鈴薯', '白蘿蔔', '高麗菜', '優格', '布丁', '鮮奶油', '寵物飼料', '白米', '感冒藥'])
    assert.strictEqual(check(n), false, n);
  for (const n of ['雞胸肉', '鮮奶', '起司', '青江菜', '紅蘿蔔', '胡蘿蔔', '蘿蔔糕', '香蕉', '豆腐', '吐司', '饅頭', '蛋糕', '蛋餅', '剩菜', '便當'])
    assert.strictEqual(check(n), true, n);
  // 使用者把肉放常溫(多半是耐放包裝)、其他類放櫃子:不提供
  assert.strictEqual(HK.canFreeze(mk('肉乾禮盒', '肉類', '常溫')), false);
  assert.strictEqual(HK.canFreeze(mk('神祕東西', '其他', '櫃子')), false);
  const r = HK.freezeSoon([mk('雞蛋', '其他', '冷藏'), mk('雞胸肉', '肉類', '冷藏')], '2026-11-28');
  assert.deepEqual(r.changed.map(i => i.name), ['雞胸肉']);
});

test('freezeText:列出品名,超過三項縮寫', () => {
  const it = n => ({ name: n });
  assert.strictEqual(HK.freezeText([it('雞胸肉'), it('鮮奶')]), '已移到冷凍：「雞胸肉」、「鮮奶」（到期日為估算）');
  assert.strictEqual(HK.freezeText(['a', 'b', 'c', 'd'].map(it)), '已移到冷凍：「a」、「b」、「c」 等 4 項（到期日為估算）');
});

test('guessCategory:米與乾豆、火鍋料、即食品等常見詞,反例不誤判', () => {
  const g = n => { const r = HK.guessCategory(n); return r && [r.category, r.location, r.days || null]; };
  for (const n of ['米', '紫米', '五穀米', '越光米2kg', '紅豆', '有機黃豆', '黑豆 1包']) assert.deepEqual(g(n), ['其他', '常溫', 180], n);
  for (const n of ['糯米腸', '糯米椒', '小米辣', '蜜紅豆']) assert.notDeepEqual(g(n), ['其他', '常溫', 180], n);
  assert.deepEqual(g('玉米'), ['蔬菜', '冷藏', 10]);
  assert.deepEqual(g('米酒'), ['飲料', '常溫', null]);
  assert.deepEqual(g('蝦米'), ['其他', '冷藏', 90]);
  assert.deepEqual(g('紅豆麵包'), ['其他', '常溫', 4]);
  for (const n of ['火鍋料', '甜不辣', '米血', '小籠包']) assert.deepEqual(g(n), ['肉類', '冷藏', 3], n);
  for (const n of ['生菜沙拉', '馬鈴薯沙拉', '漢堡', '披薩']) assert.deepEqual(g(n), ['其他', '冷藏', 1], n);
  assert.deepEqual(g('沙拉油'), ['調味料', '常溫', null]);
  assert.deepEqual(g('沙拉脫'), ['日用品', '櫃子', null]);
  assert.deepEqual(g('沙拉筍'), ['蔬菜', '冷藏', 5]);
  assert.deepEqual(g('漢堡排'), ['肉類', '冷藏', 2]);
  assert.deepEqual(g('漢堡麵包'), ['其他', '常溫', 4]);
  assert.deepEqual(g('披薩起司'), ['乳製品', '冷藏', null]);
  assert.deepEqual(g('冷凍披薩'), ['其他', '冷凍', null]);
  assert.deepEqual(g('油麵'), ['其他', '冷藏', 5]);
  assert.deepEqual(g('香水'), ['保養品', '櫃子', null]);
  assert.deepEqual(g('貓飼料'), ['其他', '常溫', 180]);
});

test('mergeDiff:匯出再匯入同一份備份不算變更;覆蓋與變回待處理有計數', () => {
  const mk = (id, name, extra) => Object.assign(HK.makeItem({ name, category: '肉類', location: '冷藏', quantity: 1, expiry: HK.addDays(T, 2), purchase: T }, T, id).item, extra);
  const frozen = HK.freezeItem(mk('f', '雞胸肉'), T).item;
  const done = mk('d', '豬肉', { done: true, doneAt: 1000, outcome: 'used' });
  const legacy = { id: 'l', name: '舊資料', category: '其他', location: '冷藏', quantity: 1, expiry: T, purchase: T, createdAt: 5, done: false };
  const items = [frozen, done, legacy], shopping = [HK.makeShopItem({ name: '蛋' }, 's', 1)];
  const r = HK.parseBackup(HK.exportBackup({ items, shopping, settings: {} }), T);
  const same = HK.mergeDiff(items, r.items);
  assert.deepEqual([same.added.length, same.replaced.length], [0, 0]);
  assert.strictEqual(same.list[0], frozen);
  assert.strictEqual(HK.mergeDiff(shopping, r.shopping).replaced.length, 0);

  const now = [frozen, Object.assign({}, legacy, { quantity: 3 }), done];
  const old = [mk('d', '豬肉'), legacy, mk('n', '牛肉')];
  const d = HK.mergeDiff(now, old);
  assert.deepEqual([d.added, d.replaced.map(i => i.id).sort(), d.revived], [['n'], ['d', 'l'], 1]);
  // 復原只動匯入影響到的:之後新增的物品保留
  const later = mk('z', '之後新增');
  const back = HK.undoMerge([...d.list, later], d);
  assert.deepEqual(back.map(i => i.id).sort(), ['d', 'f', 'l', 'z']);
  assert.strictEqual(back.find(i => i.id === 'd'), done);
  assert.strictEqual(back.find(i => i.id === 'l').quantity, 3);
  assert.match(HK.restoreText(d, { added: [], replaced: [] }, false, 2), /新增 1 項、用備份覆蓋 2 項（其中 1 項已處理的變回待處理）。略過 2 筆/);
  assert.match(HK.restoreText(same, same, false), /沒有變更/);
});

test('newSamples:清單裡已有的範例不重複加', () => {
  const first = HK.newSamples([], T);
  assert.strictEqual(first.length, HK.sampleItems(T).length);
  assert.strictEqual(HK.newSamples(first, T).length, 0);
  assert.strictEqual(HK.newSamples(first.slice(1), T).length, 1);
});

test('finishedText:過期才按用完要講明算浪費,改記後回到一般說法', () => {
  const it = HK.makeItem({ name: '青江菜', quantity: 1, expiry: '2026-11-20' }, '2026-11-10').item;
  const done = HK.finishItem(it, '2026-11-27').item;
  assert.strictEqual(HK.finishedText(done), '「青江菜」記為過期才處理');
  assert.strictEqual(HK.finishedText({ ...done, outcome: 'used' }), '已處理「青江菜」');
});

test('guessCategory:煮好的飯當熟食,不被咖哩、油帶成調味料', () => {
  for (const n of ['咖哩飯', '油飯', '滷肉飯', '炒飯', '白飯', '雞肉飯2盒']) assert.deepStrictEqual(HK.guessCategory(n), { category: '其他', location: '冷藏', days: 3 }, n);
  assert.strictEqual(HK.guessCategory('飯糰').days, 1);
  assert.strictEqual(HK.guessCategory('冷凍炒飯').location, '冷凍');
  assert.strictEqual(HK.guessCategory('咖哩塊').category, '調味料');
});

test('guessCategory:名字帶菜、糖、花生的別類品項與常見缺詞', () => {
  const cat = n => (HK.guessCategory(n) || {}).category;
  assert.strictEqual(cat('菜瓜布'), '日用品');
  for (const n of ['咳嗽糖漿', '止咳糖漿', '枇杷膏', '人工淚液']) assert.strictEqual(cat(n), '藥品', n);
  assert.strictEqual(cat('果糖漿'), '調味料');
  for (const n of ['花生油', '花生醬', '芝麻醬', '香油']) assert.strictEqual(cat(n), '調味料', n);
  for (const n of ['花生', '芝麻']) assert.strictEqual(HK.guessCategory(n).location, '常溫', n);
  assert.strictEqual(HK.guessCategory('花生湯').days, 3);
  for (const n of ['冬瓜', '櫛瓜', '蘆筍', '茭白筍', '豌豆', '海帶']) assert.strictEqual(cat(n), '蔬菜', n);
  for (const n of ['冬瓜茶', '蘆筍汁', '玉米鬚茶']) assert.strictEqual(cat(n), '飲料', n);
  assert.strictEqual(HK.guessCategory('冬瓜糖').location, '常溫');
  for (const n of ['榴槤', '山竹']) assert.strictEqual(cat(n), '水果', n);
  for (const n of ['面紙', '廚房紙巾', '抹布']) assert.strictEqual(cat(n), '日用品', n);
  for (const n of ['護唇膏', '身體乳', '牙線']) assert.strictEqual(cat(n), '保養品', n);
  assert.strictEqual(HK.guessCategory('可頌').days, 4);
});

test('reopenItem / doneMark:已處理放回清單後可原樣復原', () => {
  const done = { id: 'a', name: '鮮奶', done: true, doneAt: 123, outcome: 'wasted' };
  const open = HK.reopenItem(done);
  assert.deepStrictEqual(open, { id: 'a', name: '鮮奶', done: false, doneAt: null });
  assert.deepStrictEqual(Object.assign({}, open, HK.doneMark(done)), done);
  // 舊資料沒有處理日與結果:復原後也不憑空多出來
  assert.deepStrictEqual(HK.doneMark({ done: true }), { done: true, doneAt: null });
});

const bulkOne = line => HK.parseBulk(line, '2026-11-29').items.map(i => [i.name, i.quantity, i.location, i.expiry, i.estimated])[0];

test('一次新增:全形數字、斜線、空格與日期', () => {
  assert.deepStrictEqual(bulkOne('鮮奶 １２／３'), ['鮮奶', 1, '冷藏', '2026-12-03', false]);
  assert.deepStrictEqual(bulkOne('鮮奶 12／3'), ['鮮奶', 1, '冷藏', '2026-12-03', false]); // 以前會變成 3 個
  assert.deepStrictEqual(bulkOne('雞蛋　ｘ２').slice(0, 2), ['雞蛋', 2]);
  assert.deepStrictEqual(bulkOne('雞蛋２盒').slice(0, 2), ['雞蛋', 2]);
});

test('一次新增:只有年月算到月底,無效月份列為略過', () => {
  assert.deepStrictEqual(bulkOne('藥膏 2027年5月').filter((_, k) => k !== 2), ['藥膏', 1, '2027-05-31', false]);
  assert.strictEqual(bulkOne('面膜 EXP 2027/05')[3], '2027-05-31');
  assert.strictEqual(bulkOne('維他命 到期日:2028-02')[3], '2028-02-29');
  assert.strictEqual(bulkOne('藥膏 115年12月')[3], '2026-12-31');
  assert.strictEqual(bulkOne('鮮奶 2026/12/3')[3], '2026-12-03');
  assert.deepStrictEqual(HK.parseBulk('鮮奶 2027/13', '2026-11-29').skipped, ['鮮奶 2027/13']);
});

test('一次新增:明天、後天、N天後;沒隔開的不當日期', () => {
  assert.deepStrictEqual(bulkOne('鮮奶 明天 x2'), ['鮮奶', 2, '冷藏', '2026-11-30', false]);
  assert.strictEqual(bulkOne('吐司 3天後')[3], '2026-12-02');
  assert.strictEqual(bulkOne('鮮奶 兩天後到期')[3], '2026-12-01');
  assert.strictEqual(bulkOne('明天見蛋糕')[0], '明天見蛋糕');
  assert.strictEqual(bulkOne('後天')[0], '後天');
});

test('一次新增:單獨隔開的位置詞,不用 @ 也認得', () => {
  assert.deepStrictEqual(bulkOne('豆腐 12/3 冷凍'), ['豆腐', 1, '冷凍', '2026-12-03', false]);
  assert.deepStrictEqual(bulkOne('雞胸肉 冷凍 x2').slice(0, 3), ['雞胸肉', 2, '冷凍']);
  assert.strictEqual(bulkOne('冷凍水餃')[0], '冷凍水餃');
  assert.strictEqual(bulkOne('冷凍 水餃')[0], '冷凍 水餃');
});

test('一打、半打換成個數;打火機、打拋豬不算', () => {
  assert.deepStrictEqual(bulkOne('雞蛋一打').slice(0, 2), ['雞蛋', 12]);
  assert.deepStrictEqual(bulkOne('半打啤酒').slice(0, 2), ['啤酒', 6]);
  assert.deepStrictEqual(bulkOne('雞蛋 兩打 12/3'), ['雞蛋', 24, '冷藏', '2026-12-03', false]);
  for (const n of ['打火機', '打拋豬', '蘇打', '一打火機']) assert.deepStrictEqual(bulkOne(n).slice(0, 2), [n, 1]);
});

test('購物清單輸入:多樣、數量;認不準的整段保留', () => {
  const p = s => HK.parseShopInput(s).map(x => [x.name, x.quantity]);
  assert.deepStrictEqual(p('雞蛋兩盒、鮮奶 x2,豆腐\n半打啤酒'), [['雞蛋', 2], ['鮮奶', 2], ['豆腐', 1], ['啤酒', 6]]);
  assert.deepStrictEqual(p('可樂 6'), [['可樂', 6]]);
  assert.deepStrictEqual(p('2盒雞蛋'), [['雞蛋', 2]]);
  for (const n of ['維他命B12', 'iPhone 15', 'WD-40', '3號電池', '衛生紙 120', '三明治']) assert.deepStrictEqual(p(n), [[n, 1]]);
  assert.deepStrictEqual(p(' 、 '), []);
});

test('CSV 匯入:全形、中文年月日、無分隔、帶時間、只有年月的日期', () => {
  const date = v => { const r = HK.parseCSV(`名稱,到期日,數量\n米,${v},２`, '2026-11-29'); return r.items[0] ? [r.items[0].expiry, r.items[0].quantity] : null; };
  for (const v of ['２０２６／１２／１', '2026年12月1日', '民國115年12月1日', '20261201', '2026/12/1 00:00', '2026/12/1 上午 12:00:00']) assert.deepStrictEqual(date(v), ['2026-12-01', 2], v);
  assert.deepStrictEqual(date('2027/05'), ['2027-05-31', 2]);
  assert.deepStrictEqual(date('116年2月'), ['2027-02-28', 2]);
  for (const v of ['20261301', '2027/13', '12.03.2026']) assert.strictEqual(date(v), null, v);
});

test('stockedHits/stockedText:一次新增前提醒清單裡已經有的同名同位置物品', () => {
  const its = [
    { id: 'a', name: '鮮奶', location: '冷藏', expiry: '2026-12-03', done: false },
    { id: 'b', name: '豆腐', location: '冷藏', expiry: '2026-12-01', done: true },
    { id: 'c', name: '水餃', location: '冷凍', expiry: '2027-02-01', done: false },
  ];
  const { items } = HK.parseBulk('鮮奶 12/10\n鮮奶 12/20\n豆腐\n水餃 @冷藏', '2026-11-29');
  const hits = HK.stockedHits(items, its);
  assert.deepEqual(hits.map(i => i.id), ['a']); // 同一筆只列一次;已處理、不同位置不算
  const text = HK.stockedText(hits, '2026-11-29');
  assert.ok(text.includes('鮮奶（冷藏，') && text.includes('到期'));
  assert.equal(HK.stockedText([], '2026-11-29'), '');
  const many = ['a', 'b', 'c', 'd'].map(n => ({ id: n, name: n, location: '冷藏', expiry: '2026-12-01' }));
  assert.ok(HK.stockedText(many, '2026-11-29').includes('等 4 項'));
});

test('guessCategory:熟食、果醬、茶飲不因名字裡的食材估太久或分錯', () => {
  const g = n => { const r = HK.guessCategory(n); return r && [r.category, r.location, r.days]; };
  for (const n of ['滷蛋', '溫泉蛋', '溏心蛋', '肉粽', '粽子']) assert.deepEqual(g(n), ['其他', '冷藏', 3], n);
  for (const n of ['滷肉', '控肉', '蒜泥白肉']) assert.deepEqual(g(n), ['肉類', '冷藏', 3], n);
  assert.deepEqual(g('地瓜球'), ['其他', '冷藏', 1]);
  for (const n of ['草莓果醬', '藍莓醬', '味精']) assert.equal(g(n)[0], '調味料', n);
  assert.equal(g('薑茶')[0], '飲料');
  assert.deepEqual(g('玉米脆片'), ['其他', '常溫', undefined]);
  for (const n of ['葡萄柚', '龍眼']) assert.equal(g(n)[0], '水果', n);
  assert.equal(g('彩椒')[0], '蔬菜');
  for (const n of ['濾芯', '隱形眼鏡']) assert.equal(g(n)[0], '日用品', n);
  assert.equal(g('隱形眼鏡藥水')[0], '藥品');
  // 反例:原本的分類不受影響
  assert.deepEqual(g('雞蛋'), ['其他', '冷藏', 21]);
  assert.deepEqual(g('皮蛋'), ['其他', '冷藏', 21]);
  assert.deepEqual(g('地瓜'), ['蔬菜', '冷藏', 10]);
  assert.deepEqual(g('玉米'), ['蔬菜', '冷藏', 10]);
  assert.deepEqual(g('草莓'), ['水果', '冷藏', 5]);
  assert.deepEqual(g('薑母鴨'), ['肉類', '冷藏', 3]);
});

test('filterItems:多個詞要全部符合,也能用位置找', () => {
  const its = [
    { name: '雞胸肉', category: '肉類', location: '冷凍', notes: '' },
    { name: '雞蛋', category: '其他', location: '冷藏', notes: '好市多' },
    { name: 'Kirkland 堅果', category: '其他', location: '常溫' },
  ];
  const f = query => HK.filterItems(its, { query }).map(i => i.name);
  assert.deepEqual(f('冷凍 雞'), ['雞胸肉']);
  assert.deepEqual(f('  雞　好市多 '), ['雞蛋']); // 全形空格也算分隔
  assert.deepEqual(f('常溫'), ['Kirkland 堅果']);
  assert.deepEqual(f('kirkland 堅果'), ['Kirkland 堅果']);
  assert.equal(f('   ').length, 3);
});

test('常見菜名與食材:葉菜、熟菜湯品、乾貨、醬料不再誤判', () => {
  const H = require('../core.js');
  const g = n => { const r = H.guessCategory(n); return r ? [r.category, r.location, r.days || null] : null; };
  assert.deepStrictEqual(g('地瓜葉'), ['蔬菜', '冷藏', 4]);
  assert.deepStrictEqual(g('地瓜'), ['蔬菜', '冷藏', 10]);
  assert.deepStrictEqual(g('生魚片'), ['肉類', '冷藏', 1]);
  for (const n of ['番茄炒蛋', '蘿蔔湯', '地瓜粥', '泡菜鍋', '酸菜魚']) assert.deepStrictEqual(g(n), ['其他', '冷藏', 3], n);
  assert.deepStrictEqual(g('泡菜'), ['蔬菜', '冷藏', 30]);
  assert.deepStrictEqual(g('酸菜'), ['蔬菜', '冷藏', 30]);
  assert.deepStrictEqual(g('八寶粥'), ['其他', '常溫', null]);
  assert.deepStrictEqual(g('珍珠奶茶'), ['飲料', '冷藏', 1]);
  assert.deepStrictEqual(g('紅茶'), ['飲料', '常溫', null]);
  for (const n of ['魷魚絲', '柴魚片', '紅棗', '枸杞']) assert.deepStrictEqual(g(n), ['其他', '常溫', null], n);
  assert.strictEqual(g('紅棗雞湯')[0], '肉類');
  for (const n of ['烤肉醬', '柚子醬', '番茄糊', '芥末']) assert.strictEqual(g(n)[0], '調味料', n);
  for (const n of ['韭黃', '芥藍', '豆苗', '山蘇', '芝麻葉']) assert.deepStrictEqual(g(n), ['蔬菜', '冷藏', 4], n);
  assert.deepStrictEqual(g('里肌'), ['肉類', '冷藏', 3]);
  assert.strictEqual(g('普拿疼')[0], '藥品');
  for (const n of ['檸檬酸', '小蘇打', '除濕劑', '暖暖包']) assert.strictEqual(g(n)[0], '日用品', n);
  assert.strictEqual(g('小蘇打餅')[0], '其他');
  assert.strictEqual(g('檸檬')[0], '水果');
  assert.deepStrictEqual(g('奶酪'), ['乳製品', '冷藏', 5]);
  assert.strictEqual(g('沙士')[0], '飲料');
  assert.strictEqual(H.canFreeze({ name: '生魚片', category: '肉類', location: '冷藏' }), false);
  assert.strictEqual(H.canFreeze({ name: '鮭魚', category: '肉類', location: '冷藏' }), true);
});

test('parseScan:看不到日期時用品名天數與上次保存天數,並認得斜線與年月日期', () => {
  const T = '2026-11-30';
  const scan = (o, h) => HK.parseScan(o, T, h);
  assert.equal(scan({ name: '吐司', category: '其他', location: '常溫', expiry: null }).expiry, '2026-12-04');
  assert.equal(scan({ name: '雞蛋', category: '其他', location: '冷藏', expiry: null }).expiry, '2026-12-21');
  const past = [HK.makeItem({ name: '鮮奶', category: '乳製品', location: '冷藏', quantity: 1, purchase: '2026-11-01', expiry: '2026-11-15' }, T).item];
  assert.equal(scan({ name: '鮮奶', category: '乳製品', location: '冷藏', expiry: null }, past).expiry, '2026-12-14');
  const d = scan({ name: '醬油', category: '調味料', location: '常溫', expiry: '2027/05/03', mfg: '115.05.03' });
  assert.equal(d.expiry, '2027-05-03'); assert.equal(d.mfg, '2026-05-03'); assert.equal(d.estimated, false);
  assert.equal(scan({ name: '藥膏', category: '藥品', location: '藥箱', expiry: '2027-05' }).expiry, '2027-05-31');
  assert.equal(scan({ name: '醬油', expiry: '看不清楚' }).estimated, true);
});

test('parseBulk:沿用以前同名物品的類別、位置與保存天數', () => {
  const T = '2026-11-30';
  const past = [HK.makeItem({ name: '阿嬤滷味', category: '肉類', location: '冷凍', quantity: 1, purchase: '2026-10-01', expiry: '2026-10-21' }, T).item];
  const r = HK.parseBulk('阿嬤滷味', T, past), i = r.items[0];
  assert.deepEqual([i.category, i.location, i.expiry, i.estimated, i.tempC], ['肉類', '冷凍', '2026-12-20', true, -18]);
  assert.equal(r.unknown.size, 0);
  // 指定了日期或位置時以這次寫的為準
  assert.equal(HK.parseBulk('阿嬤滷味 12/3', T, past).items[0].expiry, '2026-12-03');
  assert.equal(HK.parseBulk('阿嬤滷味 @冷藏', T, past).items[0].expiry, '2026-12-03');
});

test('scanHints:辨識到的類別在批次新增沿用,品名認得出時仍以品名為準', () => {
  const T = '2026-11-30';
  const list = HK.parseScanMulti([{ name: '神秘 好物', category: '保養品', location: '櫃子' }, { name: '鮮奶', category: '飲料', location: '冷藏' }, { name: '某某', category: '其他' }], T);
  const hints = HK.scanHints(list);
  const r = HK.parseBulk(HK.scanToBulkText(list), T, [], hints);
  assert.deepEqual(r.items.map(i => i.category), ['保養品', '乳製品', '其他']);
  assert.equal(r.items[0].expiry, HK.suggestExpiry('保養品', '櫃子', T).date);
  assert.deepEqual([...r.unknown], [r.items[2].id]);
});

test('addShopping:只差空格的同名項目合併', () => {
  const a = HK.addShopping([], { name: '鮮奶' }).list;
  const b = HK.addShopping(a, { name: '鮮 奶', quantity: 2 });
  assert.equal(b.list.length, 1); assert.equal(b.list[0].quantity, 3);
});

test('guessCategory:蔬果做成的粉、乾、油、飲品不照生鮮估', () => {
  const g = n => { const r = HK.guessCategory(n); return r && `${r.category}/${r.location}`; };
  for (const n of ['地瓜粉', '地瓜粉 500g', '蓮藕粉', '芒果乾', '香蕉乾', '番茄乾', '蒜味花生', '南瓜籽', '薑糖']) assert.equal(g(n), '其他/常溫', n);
  for (const n of ['蒜粉', '薑黃粉', '洋蔥粉', '酪梨油', '玉米油', '菜籽油', '葡萄籽油', '蘑菇醬', '薑汁', '苦茶油']) assert.equal(g(n), '調味料/常溫', n);
  for (const n of ['水果茶', '葡萄酒', '西瓜汁', '芭樂汁 1000ml']) assert.equal(g(n), '飲料/常溫', n);
  assert.equal(HK.guessCategory('玉米濃湯').days, 3);
  assert.equal(HK.guessCategory('檸檬塔').days, 3);
  assert.equal(g('芒果冰'), '其他/冷凍');
  assert.equal(g('洋蔥湯包'), null);
  // 反例:生鮮與豆製品不受影響
  for (const n of ['九層塔', '地瓜', '老薑', '蒜泥', '蔥花']) assert.equal(g(n), '蔬菜/冷藏', n);
  assert.equal(HK.guessCategory('五香豆乾').days, 5);
  assert.equal(HK.guessCategory('豆乾').days, 5);
  assert.equal(g('蘿蔔乾'), '其他/冷藏');
  assert.equal(g('蔥油雞'), '肉類/冷藏');
});

test('guessCategory:燈泡、防蚊液與常見糕餅', () => {
  assert.equal(HK.guessCategory('燈泡').category, '日用品');
  assert.equal(HK.guessCategory('防蚊液').category, '日用品');
  assert.equal(HK.guessCategory('提拉米蘇').days, 3);
  assert.equal(HK.guessCategory('銅鑼燒').days, 4);
  assert.equal(HK.guessCategory('仙貝').location, '常溫');
  assert.equal(HK.guessCategory('韭菜腸粉').days, 3);
});

test('全形標點:中文輸入法的逗號、分號、冒號、括號、清單編號都認得', () => {
  const one = t => { const i = HK.parseBulk(t, '2026-11-30').items[0]; return [i.name, i.expiry, i.estimated]; };
  assert.deepStrictEqual(one('牛奶 到期日：12/3'), ['牛奶', '2026-12-03', false]);
  assert.deepStrictEqual(one('牛奶（12/3）'), ['牛奶', '2026-12-03', false]);
  assert.deepStrictEqual(one('牛奶 到期：20261203'), ['牛奶', '2026-12-03', false]);
  assert.deepStrictEqual(one('藥水 效期：2027/05'), ['藥水', '2027-05-31', false]);
  assert.deepStrictEqual(HK.parseShopInput('雞蛋，鮮奶；豆腐').map(x => x.name), ['雞蛋', '鮮奶', '豆腐']);
  assert.deepStrictEqual(HK.parseBulk('1）鮮奶\n2、雞蛋\n3．豆腐', '2026-11-30').items.map(i => [i.name, i.quantity]), [['鮮奶', 1], ['雞蛋', 1], ['豆腐', 1]]);
  assert.strictEqual(one('鮮奶（低脂）')[0], '鮮奶（低脂）');
});

test('parseBulk:星期寫法的到期日', () => {
  const mon = '2026-11-30', fri = '2026-12-04', sun = '2026-12-06';
  const exp = (t, today) => { const i = HK.parseBulk(t, today).items[0]; return i.estimated ? null : `${i.name} ${i.expiry}`; };
  assert.strictEqual(exp('牛奶 週五', mon), '牛奶 2026-12-04');
  assert.strictEqual(exp('牛奶 星期天', mon), '牛奶 2026-12-06');
  assert.strictEqual(exp('牛奶 週五', fri), '牛奶 2026-12-04');
  assert.strictEqual(exp('牛奶 週三', fri), '牛奶 2026-12-09');
  assert.strictEqual(exp('牛奶 這週三', fri), '牛奶 2026-12-02');
  assert.strictEqual(exp('牛奶 下週三', mon), '牛奶 2026-12-09');
  assert.strictEqual(exp('牛奶 下個禮拜一', sun), '牛奶 2026-12-07');
  assert.strictEqual(exp('牛奶 週末', mon), '牛奶 2026-12-05');
  assert.strictEqual(exp('牛奶 這週末', sun), '牛奶 2026-12-06');
  assert.strictEqual(exp('牛奶 下週末', mon), '牛奶 2026-12-12');
  assert.strictEqual(exp('牛奶 到期日：週五到期', mon), '牛奶 2026-12-04');
  assert.strictEqual(exp('雞蛋兩盒 週五 冷藏', mon), '雞蛋 2026-12-04');
  assert.strictEqual(HK.parseBulk('鮮奶 週五 x2', mon).items[0].quantity, 2);
  assert.strictEqual(exp('週末', mon), null);       // 沒有品名:不當日期
  assert.strictEqual(exp('牛奶週五', mon), null);   // 沒隔開:不切品名
  assert.strictEqual(exp('牛奶 下週', mon), null);  // 沒講哪一天
  assert.strictEqual(HK.weekdayName(fri), '五');
  assert.strictEqual(HK.weekdayName(sun), '日');
});

test('pendingOnList:只看待買的同名項目', () => {
  const list = [{ name: '低脂 鮮奶', bought: false }, { name: '雞蛋', bought: true }];
  assert.ok(HK.pendingOnList(list, '低脂鮮奶'));
  assert.ok(!HK.pendingOnList(list, '雞蛋'));
  assert.ok(!HK.pendingOnList(list, ''));
});

test('分享出去的購物清單貼回來只留品名與數量', () => {
  const shared = HK.shoppingText([{ name: '鮮奶', quantity: 2, category: '乳製品' }, { name: '衛生紙', quantity: 1, category: '日用品' }]);
  const want = [['鮮奶', 2], ['衛生紙', 1]];
  assert.deepStrictEqual(HK.parseShopInput(shared).map(x => [x.name, x.quantity]), want);
  assert.deepStrictEqual(HK.parseShopInput(HK.pasteToLine(shared)).map(x => [x.name, x.quantity]), want);
  assert.deepStrictEqual(HK.parseBulk(shared, '2026-12-01').items.map(i => [i.name, i.quantity]), want);
});

test('清單符號與價格不會混進品名或數量', () => {
  const names = t => HK.parseBulk(t, '2026-12-01').items.map(i => [i.name, i.quantity]);
  assert.deepStrictEqual(names('- [ ] 鮮奶\n- [x] 雞蛋\n☑ 吐司\n・豆腐'), [['鮮奶', 1], ['雞蛋', 1], ['吐司', 1], ['豆腐', 1]]);
  assert.deepStrictEqual(names('鮮奶 $85\n豆腐 2盒 $30\n吐司 45元\n牛肉 NT$1,280\n雞蛋 ＄65'), [['鮮奶', 1], ['豆腐', 2], ['吐司', 1], ['牛肉', 1], ['雞蛋', 1]]);
  assert.deepStrictEqual(HK.parseShopInput('1. 鮮奶\n2、雞蛋 85元').map(x => x.name), ['鮮奶', '雞蛋']);
  // 手打的類別名與一般品名不受影響
  assert.deepStrictEqual(HK.parseShopInput('飲料\n2.5L鮮奶\n10元硬幣').map(x => x.name), ['飲料', '2.5L鮮奶', '10元硬幣']);
});

test('寵物食品與嬰兒奶品不列入想菜色', () => {
  const mk = name => ({ id: name, name, category: '其他', location: '冷藏', expiry: '2026-12-02', quantity: 1 });
  const out = HK.recipeCandidates(['貓罐頭', '狗糧', '寵物鮮食', '貓肉泥', '母乳', '配方奶', '寶寶副食品', '熱狗罐頭', '熊貓餅乾', '雞蛋'].map(mk), '2026-12-01').map(c => c.name);
  assert.deepStrictEqual(out, ['熱狗罐頭', '熊貓餅乾', '雞蛋']);
});

test('寵物食品不照生鮮估算,寵物用品與熱狗不受影響', () => {
  for (const n of ['貓肉泥', '狗肉乾', '貓罐頭', '狗飼料', '犬糧', '寵物牛奶', '狗潔牙骨', '貓草']) assert.deepEqual(HK.guessCategory(n), { category: '其他', location: '常溫', days: 180 }, n);
  assert.deepEqual(HK.guessCategory('狗鮮食'), { category: '其他', location: '冷藏', days: 3 });
  assert.equal(HK.guessCategory('貓砂').category, '日用品');
  assert.equal(HK.guessCategory('熱狗').category, '肉類');
  assert.notEqual((HK.guessCategory('熊貓餅乾') || {}).days, 180);
});

test('年節與冬季食材的分類', () => {
  assert.equal(HK.guessCategory('臘肉').days, 21);
  assert.equal(HK.guessCategory('廣式臘腸 300g').days, 21);
  assert.equal(HK.guessCategory('烏魚子禮盒').days, 30);
  assert.notEqual(HK.guessCategory('蒜苗炒臘肉').days, 21);
  assert.equal(HK.guessCategory('臘味蘿蔔糕').days, 3);
  assert.equal(HK.guessCategory('香腸').days, undefined);
  for (const n of ['佛跳牆', '筒仔米糕', '發糕']) assert.equal(HK.guessCategory(n).days, 3, n);
  assert.equal(HK.guessCategory('魚乾').days, 90);
  assert.equal(HK.guessCategory('開心果').location, '常溫');
  assert.equal(HK.guessCategory('奶嘴').category, '日用品');
  assert.equal(HK.guessCategory('退熱貼').category, '藥品');
});

test('分享的快到期清單可貼回:購物清單只取品名數量,批次新增保留日期與位置', () => {
  const today = '2026-12-01';
  const mk = (name, location, quantity, expiry, estimated) => HK.makeItem({ name, location, quantity, expiry, estimated, category: '其他' }, today).item;
  const text = HK.expiringText([mk('鮮奶', '冷藏', 2, '2026-12-03', false), mk('維他命B12', '藥箱', 1, '2026-12-01', true), mk('剩菜', '冷藏', 1, '2026-11-29', false)], today);
  assert.deepEqual(HK.parseShopInput(text), [{ name: '剩菜', quantity: 1 }, { name: '維他命B12', quantity: 1 }, { name: '鮮奶', quantity: 2 }]);
  const r = HK.parseBulk(text, today);
  assert.deepEqual(r.items.map(i => [i.name, i.quantity, i.location, i.expiry, i.estimated]), [
    ['剩菜', 1, '冷藏', '2026-11-29', false], ['維他命B12', 1, '藥箱', '2026-12-01', true], ['鮮奶', 2, '冷藏', '2026-12-03', false]]);
  assert.deepEqual(r.skipped, []);
});

test('guessCategory:冬季與常見品項(蛋餃、薑餅、核桃、蒸蛋、大福等)', () => {
  const g = n => { const r = HK.guessCategory(n); return r && [r.category, r.location, r.days]; };
  assert.deepEqual(g('蛋餃'), ['肉類', '冷藏', 3]);
  for (const n of ['蒸蛋', '酸辣湯', '獅子頭']) assert.deepEqual(g(n), ['其他', '冷藏', 3], n);
  for (const n of ['薑汁撞奶', '草莓大福']) assert.deepEqual(g(n), ['其他', '冷藏', 2], n);
  for (const n of ['薑餅人', '南棗核桃糕', '腰果', '牛軋餅', '羊羹', '王子麵', '可可粉']) assert.deepEqual(g(n), ['其他', '常溫', undefined], n);
  assert.deepEqual(g('飯捲'), ['其他', '冷藏', 1]);
  assert.deepEqual(g('抓餅'), ['其他', '冷凍', undefined]);
  assert.deepEqual(g('茼蒿'), ['蔬菜', '冷藏', 4]);
  assert.equal(g('蜜棗')[0], '水果');
  assert.equal(g('快篩試劑')[0], '藥品');
  assert.equal(g('潤唇膏')[0], '保養品');
  assert.equal(g('烘焙紙')[0], '日用品');
  assert.equal(g('掛耳包')[0], '飲料');
  // 反例:原本的分類不受影響
  assert.deepEqual(g('核桃蛋糕'), ['其他', '冷藏', 3]);
  assert.deepEqual(g('核桃麵包'), ['其他', '常溫', 4]);
  assert.equal(g('櫻桃')[0], '水果');
  assert.equal(g('雞蛋')[2], 21);
});

test('介面文案:中文旁邊用全形標點', () => {
  const fs = require('node:fs'), path = require('node:path');
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const bad = /[\u4e00-\u9fff」』][,:;!?()]|[,:;!?()][\u4e00-\u9fff「『]/;
  // 頁面上看得到的文字與提示屬性
  const html = read('index.html').replace(/<(style|script)[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g, '');
  const attrs = [...html.matchAll(/(?:placeholder|aria-label|title)="([^"]*)"/g)].map(m => m[1]);
  // HTML 實體(&#10; 換行)的分號不是文案標點;改成全形會讓提示字多出分號
  assert.ok(!/&#?\w+\uff1b/.test(html), 'HTML 實體的分號被改成全形');
  for (const s of [...html.split(/<[^>]*>/), ...attrs]) assert.ok(!bad.test(s.replace(/&#?\w+;/g, '\n')), s.trim());
  const shown = [HK.bannerText(2, 1, 3), HK.freezeText([{ name: '雞胸肉' }]), HK.shopPutText(2, ['神祕商品']),
    HK.syncText(false, 10), HK.syncText(true, 300000), HK.saveErrorText('cancelled'),
    HK.expiringText([HK.makeItem({ name: '鮮奶', category: '乳製品', location: '冷藏', quantity: 1, purchase: '2026-12-01', expiry: '2026-12-03' }, '2026-12-01').item], '2026-12-01')];
  for (const s of shown) assert.ok(!bad.test(s), s);
  // app.js 裡含中文的字串(含樣板);${…} 當成一個中文字,拼接用的單獨半形括號也算
  for (const line of read('app.js').split('\n').filter(l => !/^\s*\/\//.test(l))) {
    for (const m of line.split(' // ')[0].matchAll(/'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g)) {
      const s = m[0].slice(1, -1).replace(/\$\{[^{}]*\}/g, '中');
      if (/[\u4e00-\u9fff]/.test(m[0].replace(/\$\{[^{}]*\}/g, ''))) assert.ok(!bad.test(s), s);
      assert.ok(!/^[()]$/.test(s), line.trim().slice(0, 120));
    }
  }
});

test('手動打到期日:取消估算勾選,改回原值恢復;親手勾過的不動', () => {
  const est = { value: '2026-12-10', estimated: true };
  assert.equal(HK.estAfterTyping(est, '2026-12-20'), false);
  assert.equal(HK.estAfterTyping(est, ''), false);
  assert.equal(HK.estAfterTyping(est, '2026-12-10'), true);
  assert.equal(HK.estAfterTyping({ value: '', estimated: false }, '2026-12-20'), false);
  assert.equal(HK.estAfterTyping({ value: '', estimated: true, manual: true }, '2026-12-20'), true);
  assert.equal(HK.estAfterTyping({ value: '2026-12-10', estimated: false, manual: true }, '2026-12-20'), false);
});

test('parseBulk:標籤、分隔符號、「過期」結尾與剩幾天都讀得到日期,品名不帶雜字', () => {
  const one = s => { const i = HK.parseBulk(s, '2026-12-01').items[0]; return i && [i.name, i.quantity, i.expiry]; };
  for (const s of ['鮮奶 到 12/5', '鮮奶 保存到12/5', '鮮奶 有效至 2026.12.05', '鮮奶 過期日 12/5', '鮮奶 12/5過期', '鮮奶: 12/5', '鮮奶：12/5', '鮮奶 - 12/5', '鮮奶 → 12/5', '鮮奶 -> 12/5'])
    assert.deepStrictEqual(one(s), ['鮮奶', 1, '2026-12-05'], s);
  assert.deepStrictEqual(one('鮮奶 剩3天'), ['鮮奶', 1, '2026-12-04']);
  assert.deepStrictEqual(one('鮮奶 明天過期'), ['鮮奶', 1, '2026-12-02']);
  assert.deepStrictEqual(one('鮮奶 12/5 2'), ['鮮奶', 2, '2026-12-05']);
  assert.deepStrictEqual(one('鮮奶\t12/5\t2'), ['鮮奶', 2, '2026-12-05']);
});

test('parseBulk:日期寫在前面要有效期字樣或年份;位置的口語寫法', () => {
  const one = s => HK.parseBulk(s, '2026-12-01').items[0];
  for (const s of ['12/3到期 鮮奶', '效期12/3 鮮奶', '2026/12/3 鮮奶']) assert.deepStrictEqual([one(s).name, one(s).expiry], ['鮮奶', '2026-12-03'], s);
  assert.equal(one('1/2 高麗菜').name, '1/2 高麗菜');
  assert.deepStrictEqual([one('肉 冷凍庫').name, one('肉 冷凍庫').location], ['肉', '冷凍']);
  assert.deepStrictEqual([one('鮮奶 12/5 冰箱').name, one('鮮奶 12/5 冰箱').location], ['鮮奶', '冷藏']);
  assert.equal(one('感冒藥 @藥櫃').location, '藥箱');
  assert.equal(one('冰箱除臭劑').name, '冰箱除臭劑');
});

test('scanFill:編輯時拍照只更新讀得到的日期', () => {
  const old = { name: '鮮奶', expiry: '2026-12-05', location: '冷藏' };
  const r = (o = {}) => Object.assign({ name: '鮮奶', expiry: '2026-12-09', mfg: '', readDate: true }, o);
  assert.deepStrictEqual(HK.scanFill(old, r()).set, { expiry: '2026-12-09', estimated: false });
  const none = HK.scanFill(old, r({ readDate: false, expiry: '2026-12-31' }));
  assert.deepStrictEqual(none.set, {});
  assert.match(none.message, /沒有更動/);
  assert.match(HK.scanFill(old, r({ name: '優格' })).message, /認出的是「優格」/);
  // 訊息裡的日期和清單同一種寫法(跨年才帶年份)
  assert.match(HK.scanFill(old, r(), '2026-12-03').message, /包裝上的 12\/9/);
  assert.match(HK.scanFill(old, r({ expiry: '2027-01-05' }), '2026-12-03').message, /包裝上的 2027\/1\/5/);
  const opened = Object.assign({}, old, { openedAt: '2026-12-01' });
  assert.deepStrictEqual(HK.scanFill(opened, r()).set, {});
  assert.equal(HK.scanFill(opened, r({ expiry: '2026-12-03' })).set.expiry, '2026-12-03');
  const frozen = Object.assign({}, old, { location: '冷凍', locationBeforeFreeze: '冷藏' });
  assert.deepStrictEqual(HK.scanFill(frozen, r({ expiry: '2026-12-03' })).set, {});
  // 製造日期晚於(保留下來的)到期日時不帶入,免得存不了
  assert.deepStrictEqual(HK.scanFill(old, r({ readDate: false, mfg: '2026-12-20' })).set, {});
  assert.deepStrictEqual(HK.scanFill(old, r({ readDate: false, mfg: '2026-11-20' })).set, { mfg: '2026-11-20' });
});

test('aiError:依原因給訊息,想菜色不提照片,不能再用的收起入口', () => {
  for (const code of ['not_granted', 'sampling_disabled', 'capability_removed']) assert.equal(HK.aiError({ code }, 'scan').gone, 'all', code);
  assert.equal(HK.aiError({ code: 'images_unavailable' }, 'scan').gone, 'images');
  for (const code of ['rate_limited', 'upstream_error', 'session_expired', 'invalid_json', 'refused', undefined]) {
    assert.equal(HK.aiError({ code }, 'recipe').gone, '');
    assert.doesNotMatch(HK.aiError({ code }, 'recipe').message, /拍|照片|手動輸入/);
  }
  assert.match(HK.aiError({ code: 'rate_limited', reason: 'usage_limit' }, 'scan').message, /用量/);
  assert.match(HK.aiError({ code: 'upstream_error' }, 'scan').message, /稍後/);
  assert.match(HK.aiError(null, 'scan').message, /手動輸入/);
});

test('批次新增：週、月、年後與月底、年底', () => {
  const read = (line, today = '2026-12-01') => HK.parseBulk(line, today).items.map(i => [i.name, i.quantity, i.expiry, i.estimated]);
  const cases = [
    ['鮮奶 一週後', '鮮奶', '2026-12-08'], ['鮮奶 2週後', '鮮奶', '2026-12-15'], ['鮮奶 兩個禮拜後', '鮮奶', '2026-12-15'],
    ['醬油 三個月後', '醬油', '2027-03-01'], ['罐頭 半年後', '罐頭', '2027-06-01'], ['面霜 一年後', '面霜', '2027-12-01'],
    ['豆腐 半個月後', '豆腐', '2026-12-16'], ['藥膏 剩2個月', '藥膏', '2027-02-01'], ['醬油到期：半年後', '醬油', '2027-06-01'],
    ['優格 月底', '優格', '2026-12-31'], ['泡菜 下個月底', '泡菜', '2027-01-31'], ['罐頭 到年底', '罐頭', '2026-12-31'],
    ['罐頭 今年底到期', '罐頭', '2026-12-31'], ['米 明年底', '米', '2027-12-31'], ['米 2028年底', '米', '2028-12-31'],
  ];
  for (const [line, name, expiry] of cases) assert.deepStrictEqual(read(line), [[name, 1, expiry, false]], line);
  assert.deepStrictEqual(read('鮮奶 兩週後 2瓶'), [['鮮奶', 2, '2026-12-15', false]]);
  assert.deepStrictEqual(read('藥膏 月底', '2027-02-10'), [['藥膏', 1, '2027-02-28', false]]);
  // 月齡、尺寸、沒和品名隔開、指哪天不明的寫法不當日期
  for (const line of ['奶粉 6個月', '電池 5號', '月底聚餐飲料', '半年後熟成醬油', '滿月 蛋糕', '鮮奶 上月底', '餅乾 下個月']) {
    const [row] = read(line);
    assert.strictEqual(row[0], line, line);
    assert.strictEqual(row[3], true, line);
  }
});

test('批次新增：像日期但沒讀成日期的寫法要提醒', () => {
  const text = line => HK.unreadDateText(HK.parseBulk(line, '2026-12-01').items, '2026-12-01');
  for (const line of ['餅乾 下個月', '鮮奶 明年', '豆腐 下週']) assert.match(text(line), /沒有讀成到期日/, line);
  for (const line of ['電池 5號', '奶粉 6個月', '鮮奶 12/5', '雞蛋', '餅乾 下個月底']) assert.strictEqual(text(line), '', line);
});

test('豆漿、油條、罐頭、米食的估算', () => {
  const g = n => HK.guessCategory(n);
  for (const n of ['豆漿', '無糖豆漿', '黑豆漿', '米漿', '豆漿400ml']) assert.deepStrictEqual(g(n), { category: '飲料', location: '冷藏', days: 3 }, n);
  assert.strictEqual(g('保久豆漿').location, '常溫');
  assert.notStrictEqual(g('豆漿機') && g('豆漿機').days, 3);
  assert.deepStrictEqual(g('油條'), { category: '其他', location: '常溫', days: 1 });
  for (const n of ['罐頭', '鮪魚罐', '鮪魚罐頭', '玉米罐', '肉醬罐', '鳳梨罐']) assert.deepStrictEqual(g(n), { category: '其他', location: '常溫', days: 365 }, n);
  assert.strictEqual(g('啤酒罐').category, '飲料');
  assert.strictEqual(g('貓罐頭').days, 180);
  assert.strictEqual(g('河粉').days, 2);
  assert.strictEqual(g('乾河粉').days, 180);
  assert.strictEqual(HK.canFreeze({ name: '鮪魚罐', category: '肉類', location: '常溫' }), false);
});

test('photoResize:只有超過上限的照片才縮', () => {
  assert.strictEqual(HK.photoResize(4032, 3024, 3e6), null);
  assert.deepStrictEqual(HK.photoResize(12000, 9000, 15e6), { width: 2000, height: 1500 });
  assert.deepStrictEqual(HK.photoResize(3000, 12000, 5e6), { width: 500, height: 2000 });
  assert.deepStrictEqual(HK.photoResize(1500, 1000, 25e6), { width: 1500, height: 1000 });
  assert.strictEqual(HK.photoResize(0, 0, 25e6), null);
});

test('guessCategory:乾貨、烈酒、橙汁、春捲皮、納豆', () => {
  const g = n => { const r = HK.guessCategory(n); return r && `${r.category}/${r.location}/${r.days || ''}`; };
  for (const n of ['筍乾', '昆布', '米餅', '杏仁粉', '杏仁片']) assert.equal(g(n), '其他/常溫/', n);
  for (const n of ['威士忌', '伏特加', '琴酒']) assert.equal(g(n), '飲料/常溫/', n);
  assert.equal(g('柳橙汁'), '飲料/常溫/');
  assert.equal(g('柳橙'), '水果/冷藏/');
  assert.equal(g('春捲皮'), '其他/冷藏/5');
  assert.equal(g('納豆'), '其他/冷藏/14');
  // 反例:竹筍、杏仁豆腐、海帶不受乾貨規則影響
  assert.equal(g('竹筍'), '蔬菜/冷藏/');
  assert.equal(g('杏仁豆腐'), '蔬菜/冷藏/5');
  assert.equal(g('海帶'), '蔬菜/冷藏/');
});

test('guessCategory:馬芬、杏仁奶、豆奶', () => {
  const g = n => { const r = HK.guessCategory(n); return r && `${r.category}/${r.location}/${r.days || ''}`; };
  assert.equal(g('馬芬'), '其他/常溫/4');
  assert.equal(g('瑪芬蛋糕') && g('瑪芬'), '其他/常溫/4');
  assert.equal(g('杏仁奶'), '飲料/常溫/');
  assert.equal(g('杏仁粉'), '其他/常溫/');
});

const syncItem = (id, extra = {}) => Object.assign({ id, name: id, expiry: '2026-12-10', quantity: 1, category: '其他', location: '冷藏', done: false }, extra);
const syncState = (items, updatedAt, extra = {}) => Object.assign({ items, shopping: [], settings: { reminderDays: 3, reminderHour: 9 }, updatedAt }, extra);
const ids = s => s.items.map(i => i.id).sort();

test('sameContent:不看時間戳、清單順序與欄位順序', () => {
  const a = syncState([syncItem('a'), syncItem('b')], 1);
  const b = syncState([syncItem('b'), Object.fromEntries(Object.entries(syncItem('a')).reverse())], 9);
  assert.ok(HK.sameContent(a, b));
  assert.ok(!HK.sameContent(a, syncState([syncItem('a'), syncItem('b', { quantity: 2 })], 1)));
});

test('syncPlan:新裝置在讀到雲端前就新增,不可蓋掉雲端清單', () => {
  const remote = syncState([syncItem('milk'), syncItem('egg')], 100, { settings: { reminderDays: 7, reminderHour: 9 } });
  const plan = HK.syncPlan(null, syncState([syncItem('new')], 500), remote, true);
  assert.strictEqual(plan.action, 'merge');
  assert.deepStrictEqual(ids(plan.state), ['egg', 'milk', 'new']);
  assert.strictEqual(plan.state.settings.reminderDays, 7);
  assert.ok(plan.state.updatedAt > 500);
  // 時鐘落後的裝置也一樣
  assert.deepStrictEqual(ids(HK.syncPlan(null, syncState([syncItem('new')], 5), remote, true).state), ['egg', 'milk', 'new']);
  // 沒動過資料就整包採用
  assert.strictEqual(HK.syncPlan(null, syncState([], 0), remote).action, 'adopt');
  assert.strictEqual(HK.syncPlan(null, syncState([syncItem('old')], 50), remote).action, 'adopt');
});

test('syncPlan:有同步紀錄時依哪一邊改過決定', () => {
  const base = syncState([syncItem('a')], 100), changed = syncState([syncItem('a', { quantity: 3 })], 90);
  assert.strictEqual(HK.syncPlan(base, base, changed).action, 'adopt'); // 對方時間戳較舊也採用
  assert.strictEqual(HK.syncPlan(base, changed, base).action, 'push');
  assert.strictEqual(HK.syncPlan(base, base, base).action, 'same');
  assert.strictEqual(HK.syncPlan(base, base, null).action, 'push');
  assert.strictEqual(HK.syncPlan(base, base, { updatedAt: 999 }).action, 'keep');
});

test('mergeStates:兩台各自修改、刪除都保留', () => {
  const base = syncState(['keep', 'delL', 'delR', 'editL', 'editR', 'delEdit', 'both'].map(i => syncItem(i)), 100);
  const local = syncState([syncItem('keep'), syncItem('delR'), syncItem('editL', { quantity: 2 }), syncItem('editR'), syncItem('both', { quantity: 5 }), syncItem('addL')], 200);
  const remote = syncState([syncItem('keep'), syncItem('delL'), syncItem('editL'), syncItem('editR', { done: true }), syncItem('delEdit', { quantity: 4 }), syncItem('both', { quantity: 9 }), syncItem('addR')], 300, { shopping: [{ id: 's1', name: '鹽' }] });
  const m = HK.mergeStates(base, local, remote), get = id => m.items.find(i => i.id === id);
  assert.deepStrictEqual(ids(m), ['addL', 'addR', 'both', 'delEdit', 'editL', 'editR', 'keep']);
  assert.strictEqual(get('editL').quantity, 2);
  assert.strictEqual(get('editR').done, true);
  assert.strictEqual(get('both').quantity, 9); // 同一項兩邊都改:較新者
  assert.strictEqual(get('delEdit').quantity, 4); // 一邊刪一邊改:保留
  assert.deepStrictEqual(m.shopping.map(x => x.name), ['鹽']);
});

test('nextStamp:時鐘落後時仍遞增', () => {
  assert.strictEqual(HK.nextStamp(1000, 500), 1001);
  assert.strictEqual(HK.nextStamp(10, 500), 500);
});

test('雲端重試:暫時性錯誤拉長間隔重試,寫法/容量/權限問題不重試', () => {
  assert.strictEqual(HK.syncRetryDelay('unavailable', 0, 0), 3000);
  assert.strictEqual(HK.syncRetryDelay(undefined, 1, 0), 30000);
  assert.strictEqual(HK.syncRetryDelay('resource_exhausted', 3, 1), 302000);
  assert.strictEqual(HK.syncRetryDelay('unavailable', 4, 0), null);
  for (const c of ['invalid_argument', 'quota_exceeded', 'revoked', 'not_granted']) assert.strictEqual(HK.syncRetryDelay(c, 0, 0), null);
  assert.ok(HK.syncText(false, 100, true).endsWith('稍後自動重試'));
  assert.ok(!HK.syncText(false, 100).includes('重試'));
  assert.ok(!HK.syncText(false, HK.CLOUD_LIMIT + 1, true).includes('重試'));
});

test('keepUntouched:編輯途中別處改過,沒動的欄位不蓋回舊值', () => {
  const opened = HK.makeItem(form({ quantity: 3 }), T, 'a').item;
  const frozen = HK.freezeItem(HK.makeItem(form({ category: '肉類', quantity: 3 }), T, 'a').item, T).item;
  const meat = HK.makeItem(form({ category: '肉類', quantity: 3 }), T, 'a').item;
  // 別處用掉 1 個,這邊只改備註
  const r = HK.keepUntouched(opened, Object.assign({}, opened, { notes: '早餐' }), Object.assign({}, opened, { quantity: 2 }));
  assert.strictEqual(r.quantity, 2);
  assert.strictEqual(r.notes, '早餐');
  // 別處移到冷凍,這邊只改數量:冷凍後的位置與到期日保留,復原冷凍的資料不被丟掉
  const kept = HK.applyEdit(frozen, HK.keepUntouched(meat, Object.assign({}, meat, { quantity: 1 }), frozen));
  assert.deepStrictEqual([kept.location, kept.tempC, kept.expiry, kept.quantity], ['冷凍', -18, frozen.expiry, 1]);
  assert.strictEqual(kept.locationBeforeFreeze, '冷藏');
  // 自己改過到期日:估算標記跟著表單,不混用別處的
  const mine = HK.keepUntouched(meat, Object.assign({}, meat, { expiry: '2026-11-09' }), frozen);
  assert.deepStrictEqual([mine.expiry, mine.estimated, mine.location], ['2026-11-09', false, '冷凍']);
  // 兩邊都改同一欄:以這次儲存為準;沒有開啟時的內容就照表單
  assert.strictEqual(HK.keepUntouched(opened, Object.assign({}, opened, { quantity: 5 }), Object.assign({}, opened, { quantity: 2 })).quantity, 5);
  assert.strictEqual(HK.keepUntouched(null, opened, frozen).quantity, 3);
});

test('onHand/onHandText:購物清單提醒家裡還有沒過期的同名庫存', () => {
  const mk = (o) => Object.assign({ name: '鮮奶', location: '冷藏', quantity: 1, expiry: '2026-11-05', done: false }, o);
  const items = [mk({ quantity: 2, expiry: '2026-11-10' }), mk({ location: '冷凍', expiry: '2026-11-05', estimated: true }),
    mk({ expiry: '2026-10-28' }), mk({ done: true }), mk({ name: '保久鮮奶' })];
  const h = HK.onHand(items, ' 鮮 奶 ', T);
  assert.deepStrictEqual(h, { quantity: 3, batches: 2, expiry: '2026-11-05', estimated: true });
  assert.strictEqual(HK.onHandText(h, T), '家裡還有 3 份（最早 11/5 到期，估算）');
  // 今天到期仍算有;只剩過期或已處理的就不提醒
  assert.strictEqual(HK.onHandText(HK.onHand([mk({ expiry: T })], '鮮奶', T), T), '家裡還有 1 份（10/29 到期）');
  assert.strictEqual(HK.onHand([mk({ expiry: '2026-10-28' }), mk({ done: true })], '鮮奶', T), null);
  assert.strictEqual(HK.onHand(items, '', T), null);
  assert.strictEqual(HK.onHandText(null, T), '');
});

test('CSV 往返保留製造日期、溫度、開封資訊;選填欄打錯不丟整列', () => {
  const T = '2026-12-04';
  const base = HK.makeItem({ name: '鮮奶', category: '乳製品', location: '冷藏', quantity: 1, purchase: '2026-12-01', mfg: '2026-11-30', expiry: '2026-12-12', tempC: -2, openDays: 4 }, T).item;
  const opened = HK.openItem(base, T).item;
  const back = HK.parseCSV(HK.toCSV([opened], T), T).items[0];
  for (const k of ['mfg', 'tempC', 'openDays', 'openedAt', 'expiryBeforeOpen', 'expiry']) assert.strictEqual(back[k], opened[k], k);
  assert.strictEqual(HK.unopenItem(back).expiry, '2026-12-12');
  const r = HK.parseCSV('名稱,到期日,製造日期,存放溫度,開封日\n豆腐,2026-12-10,2027-01-01,很冰,昨天\n', T);
  assert.strictEqual(r.skipped, 0);
  assert.deepStrictEqual([r.items[0].mfg, r.items[0].tempC, r.items[0].openedAt], [null, null, null]);
});

test('CSV 匯入:數量或購買日寫法不標準時保留整列,並指出要核對哪幾項', () => {
  const T = '2026-12-04';
  const one = (qty, bought = '') => HK.parseCSV(`名稱,到期日,數量,購買日\n鮮奶,2026-12-20,${qty},${bought}`, T);
  for (const [cell, n] of [['2盒', 2], ['2 瓶', 2], ['兩瓶', 2], ['十二', 12], ['３', 3], ['', 1]]) {
    const r = one(cell); assert.strictEqual(r.items[0].quantity, n, cell); assert.deepStrictEqual(r.adjusted, [], cell);
  }
  for (const [cell, n] of [['120', 99], ['很多', 1], ['-3', 1], ['半打', 1]]) {
    const r = one(cell); assert.strictEqual(r.items[0].quantity, n, cell); assert.deepStrictEqual(r.adjusted, ['鮮奶'], cell);
  }
  for (const bought of ['12/1', '上週買的']) {
    const r = one('1', bought); assert.strictEqual(r.items[0].purchase, T); assert.deepStrictEqual(r.adjusted, ['鮮奶']);
  }
  const none = one('0'); assert.strictEqual(none.items.length, 0); assert.strictEqual(none.skipped, 1);
});

test('CSV 匯入:超過列數上限會講出來,不無聲丟掉', () => {
  const r = HK.parseCSV('名稱,到期日\n' + Array.from({ length: 2005 }, (_, i) => `米${i},2027-01-01`).join('\n'), '2026-12-04');
  assert.strictEqual(r.items.length, 2000);
  assert.strictEqual(r.truncated, 5);
  assert.match(HK.csvText(r), /後面 5 列沒有匯入/);
  const ok = HK.parseCSV('名稱,到期日\n米,2027-01-01', '2026-12-04');
  assert.strictEqual(HK.csvText(ok), '已匯入 1 項物品。');
});

test('CSV 往返:冷凍的物品仍可復原冷凍,開封拆出的不算又買一次', () => {
  const d = '2026-12-05';
  const meat = HK.makeItem({ name: '雞腿', category: '肉類', location: '冷藏', quantity: 1, expiry: '2026-12-07', tempC: 4 }, d, 'm').item;
  const frozen = HK.freezeItem(meat, d).item;
  const milk = HK.makeItem({ name: '鮮奶', category: '乳製品', location: '冷藏', quantity: 2, expiry: '2026-12-20' }, d, 'k').item;
  const split = HK.openOne(milk, d, 'o');
  const r = HK.parseCSV(HK.toCSV([frozen, split.opened, split.rest], d), d);
  const back = HK.unfreezeItem(r.items[0]);
  assert.deepStrictEqual([back.location, back.expiry, back.tempC], ['冷藏', '2026-12-07', 4]);
  assert.ok(r.items[1].splitFrom);
  assert.deepStrictEqual(HK.frequentNames(r.items), []);
});

test('CSV 匯入:在試算表改過位置或冷凍前欄位讀不懂,就不帶復原冷凍', () => {
  const head = '名稱,位置,到期日,冷凍前位置,冷凍前到期日\n';
  for (const row of ['肉,冷藏,2027-01-01,冷藏,2026-12-07', '肉,冷凍,2027-01-01,冰箱,2026-12-07', '肉,冷凍,2027-01-01,冷藏,下週', '肉,冷凍,2027-01-01,冷凍,2026-12-07']) {
    assert.strictEqual(HK.parseCSV(head + row, '2026-12-05').items[0].locationBeforeFreeze, undefined, row);
  }
});

test('一次新增草稿:當天與隔幾天接回,太舊或壞掉的丟掉', () => {
  const raw = (day, text = '鮮奶 x2', hints) => JSON.stringify({ day, text, hints });
  assert.strictEqual(HK.readDraft(raw('2026-12-05'), '2026-12-05').text, '鮮奶 x2');
  assert.ok(HK.readDraft(raw('2026-11-28'), '2026-12-05'));
  assert.strictEqual(HK.readDraft(raw('2026-11-27'), '2026-12-05'), null);
  assert.strictEqual(HK.readDraft(raw('2026-12-06'), '2026-12-05'), null);
  for (const bad of [null, '', 'x{', '{}', raw('2026-12-05', '  '), raw('abc')]) assert.strictEqual(HK.readDraft(bad, '2026-12-05'), null);
  assert.deepStrictEqual(HK.readDraft(raw('2026-12-05', 'a', { a: '蔬菜', b: '亂填' }), '2026-12-05').hints, { a: '蔬菜' });
  assert.strictEqual(HK.draftText({ day: '2026-12-05' }, '2026-12-05'), '接回剛才還沒加入的內容。');
  assert.match(HK.draftText({ day: '2026-12-03' }, '2026-12-05'), /12\/3.*從今天算/);
});

test('單筆表單帶到一次新增:貼回解析得到同樣的品名、數量、日期、位置', () => {
  const today = '2026-12-05';
  const cases = [
    { name: '鮮奶', quantity: '2', expiry: '2026-12-12', estimated: false, location: '冷藏' },
    { name: '雞胸肉', quantity: '1', expiry: '2027-01-03', estimated: false, location: '冷凍' },
    { name: '維他命B12', quantity: '1', expiry: '2027-05-31', estimated: false, location: '藥箱' },
    { name: '衛生紙', quantity: '3', expiry: '', estimated: false, location: '常溫' },
  ];
  for (const c of cases) {
    const got = HK.parseBulk(HK.formToBulkLine(c, today), today).items;
    assert.strictEqual(got.length, 1, c.name);
    assert.deepStrictEqual([got[0].name, got[0].quantity, got[0].location], [c.name, +c.quantity, c.location]);
    if (c.expiry) assert.deepStrictEqual([got[0].expiry, got[0].estimated], [c.expiry, false]);
  }
  // 估算的日期不當成包裝日期帶過去
  assert.strictEqual(HK.formToBulkLine({ name: '鮮奶', quantity: 1, expiry: '2026-12-12', estimated: true, location: '冷藏' }, today), '鮮奶');
  assert.strictEqual(HK.formToBulkLine({ name: '  ' }, today), '');
  assert.strictEqual(HK.appendLine('', '鮮奶'), '鮮奶');
  assert.strictEqual(HK.appendLine('雞蛋\n', '鮮奶'), '雞蛋\n鮮奶');
  assert.strictEqual(HK.appendLine('鮮奶\n雞蛋', '鮮奶'), '鮮奶\n雞蛋');
  assert.strictEqual(HK.appendLine('雞蛋', ''), '雞蛋');
});

test('parseBulk:製造日期、購買日不會被當成到期日', () => {
  const T0 = '2026-12-05', one = s => HK.parseBulk(s, T0).items[0];
  for (const s of ['牛奶 製造日期 12/1', '牛奶 製造日期：2026/12/1', '牛奶製造日期2026/12/1', '牛奶 製造 115/12/1', '牛奶 MFG 20261201', '牛奶 12/1製造', '牛奶 (製造日期 12/1)', '牛奶 生產日期 12/1']) {
    const i = one(s);
    assert.deepEqual([i.name, i.mfg, i.estimated], ['牛奶', '2026-12-01', true], s);
    assert.ok(i.expiry > T0, s);
  }
  const both = one('牛奶 製造12/1 到期12/15 x2');
  assert.deepEqual([both.name, both.quantity, both.mfg, both.expiry, both.estimated], ['牛奶', 2, '2026-12-01', '2026-12-15', false]);
  // 沒寫年份的製造日取過去最近一次
  assert.equal(one('餅乾 製造 12/20').mfg, '2025-12-20');
  for (const s of ['吐司 購買日 12/3', '吐司 12/3買的', '吐司 12/3購入', '吐司 購入 12/3']) {
    const i = one(s);
    assert.deepEqual([i.name, i.purchase, i.expiry, i.estimated], ['吐司', '2026-12-03', HK.estimateExpiry('吐司', i.category, i.location, '2026-12-03'), true], s);
  }
  // 開封日、未來或看不懂的製造日:整行略過,不能默默當到期日
  for (const s of ['牛奶 開封 12/1', '牛奶 12/1開封', '牛奶 製造日期 2027/1/1', '牛奶 MFG 05/12/2026']) {
    const r = HK.parseBulk(s, T0);
    assert.deepEqual([r.items.length, r.skipped.length], [0, 1], s);
  }
  // 品名裡的「製造」不受影響
  assert.deepEqual([one('日本製造 12/10').name, one('日本製造 12/10').expiry], ['日本製造', '2026-12-10']);
  assert.match(HK.mfgOnlyText([one('牛奶 製造 12/1')]), /只有製造日期：牛奶/);
  assert.equal(HK.mfgOnlyText([both]), '');
});

test('日期:月在前年在後、日月年看得出順序時才認', () => {
  const T0 = '2026-12-05', one = s => HK.parseBulk(s, T0).items[0];
  const pick = s => [one(s).name, one(s).expiry, one(s).estimated];
  assert.deepEqual(pick('感冒藥 EXP 03/2028'), ['感冒藥', '2028-03-31', false]);
  assert.deepEqual(pick('感冒藥 3.2028'), ['感冒藥', '2028-03-31', false]);
  assert.deepEqual(pick('牛奶 12/20/2026'), ['牛奶', '2026-12-20', false]);
  assert.deepEqual(pick('牛奶 20/12/2026'), ['牛奶', '2026-12-20', false]);
  assert.deepEqual(pick('牛奶 best before 2027/1/5'), ['牛奶', '2027-01-05', false]);
  const odd = HK.parseBulk('牛奶 05/12/2026', T0).items;
  assert.equal(odd[0].estimated, true);
  assert.match(HK.unreadDateText(odd, T0), /沒有讀成到期日/);
  const csv = HK.parseCSV('名稱,到期日\n藥膏,03/2028\n', T0);
  assert.equal(csv.items[0].expiry, '2028-03-31');
});

test('一次新增:品名和日期分兩行接得回來', () => {
  const T0 = '2026-12-05', run = s => HK.parseBulk(s, T0);
  const pick = s => { const r = run(s); return [r.items.map(i => [i.name, i.quantity, i.estimated ? '估' : i.expiry, i.mfg]), r.skipped.length]; };
  assert.deepEqual(pick('鮮奶\n有效期限 12/20'), [[['鮮奶', 1, '2026-12-20', null]], 0]);
  assert.deepEqual(pick('鮮奶 x2\n2026-12-20'), [[['鮮奶', 2, '2026-12-20', null]], 0]);
  assert.deepEqual(pick('鮮奶\n有效期限：\n2026/12/20'), [[['鮮奶', 1, '2026-12-20', null]], 0]);
  assert.deepEqual(pick('鮮奶\n製造日期 12/1\n12/20到期'), [[['鮮奶', 1, '2026-12-20', '2026-12-01']], 0]);
  assert.deepEqual(pick('鮮奶 製造日期\n12/1'), [[['鮮奶', 1, '估', '2026-12-01']], 0]);
  assert.deepEqual(pick('鮮奶 12/20\n製造日期\n2026.12.01'), [[['鮮奶', 1, '2026-12-20', '2026-12-01']], 0]);
  assert.equal(run('吐司\n12/3 買的').items[0].purchase, '2026-12-03');
});

test('一次新增:分不清是誰的日期行不亂接', () => {
  const T0 = '2026-12-05', run = s => HK.parseBulk(s, T0);
  // 沒寫年份或已經過去的單獨日期(常是分段標題)、一行多樣、隔空行、上一行已有日期、開封日、沒有品名
  for (const s of ['鮮奶\n12/20', '鮮奶\n2026/12/3', '鮮奶、雞蛋\n有效期限 12/20', '鮮奶\n\n有效期限 12/20', '鮮奶 12/10\n有效期限 12/20', '鮮奶\n開封日 12/1']) {
    const r = run(s);
    assert.equal(r.skipped.length, 1, s);
    assert.ok(r.items.length >= 1 && r.items.every(i => i.expiry !== '2026-12-20' && !i.mfg), s);
  }
  assert.deepEqual([run('有效期限 2026/12/20').items.length, run('有效期限\n2026/12/20').items.length], [0, 0]);
});

test('多件拍照辨識帶製造日期', () => {
  const T0 = '2026-12-05';
  const list = HK.parseScanMulti([{ name: '鮮奶', quantity: 2, expiry: '2026-12-12', mfg: '2026-12-01' }, { name: '醬油', mfg: '2026-11-01' }, { name: '餅乾', mfg: '2027-01-01' }], T0);
  const r = HK.parseBulk(HK.scanToBulkText(list), T0);
  assert.deepEqual(r.items.map(i => [i.name, i.quantity, i.mfg]), [['鮮奶', 2, '2026-12-01'], ['醬油', 1, '2026-11-01'], ['餅乾', 1, null]]);
  assert.equal(r.items[0].expiry, '2026-12-12');
  assert.equal(r.skipped.length, 0);
  assert.match(HK.scanMultiPrompt(T0), /"mfg"/);
});

test('批次輸入:日期後面附的星期不黏在品名裡', () => {
  const one = l => { const r = HK.parseBulk(l, '2026-12-05'); assert.equal(r.items.length, 1, l); return [r.items[0].name, r.items[0].expiry, r.items[0].estimated]; };
  for (const l of ['鮮奶 12/20(日)', '鮮奶 12/20 (週日)', '鮮奶 12/20（日）', '鮮奶 12/20 週日', '鮮奶 12月20日(日)', '鮮奶 12/20(日)到期', '鮮奶\n有效期限 12/20(日)', '鮮奶 2026/12/20 星期日'])
    assert.deepEqual(one(l), ['鮮奶', '2026-12-20', false], l);
  // 括號寫法即使星期打錯,仍以日期為準
  assert.deepEqual(one('鮮奶 12/20(五)'), ['鮮奶', '2026-12-20', false]);
  // 沒括號、星期和日期對不上(1/2 可能是半顆):不當成 1/2 到期,照舊列在略過
  assert.deepEqual(HK.parseBulk('高麗菜 1/2 週五', '2026-12-05').skipped, ['高麗菜 1/2 週五']);
  // CSV 的日期欄同樣認得
  assert.equal(HK.parseCSV('名稱,到期日\n鮮奶,2026/12/20(日)', '2026-12-05').items[0].expiry, '2026-12-20');
});

test('括號裡的數量與串、束、塊', () => {
  const bulk = l => { const i = HK.parseBulk(l, '2026-12-05').items[0]; return [i.name, i.quantity]; };
  assert.deepEqual(bulk('鮮奶(2瓶)'), ['鮮奶', 2]);
  assert.deepEqual(bulk('豆腐（兩盒） 12/20'), ['豆腐', 2]);
  assert.deepEqual(bulk('香蕉兩串'), ['香蕉', 2]);
  assert.deepEqual(HK.parseShopInput('香蕉一串、豆腐 2塊、鮮奶(2瓶)').map(x => [x.name, x.quantity]), [['香蕉', 1], ['豆腐', 2], ['鮮奶', 2]]);
  // 包裝規格與以數字開頭的品名不誤切
  assert.deepEqual(bulk('魚油(90顆)'), ['魚油(90顆)', 1]);
  assert.deepEqual(bulk('衛生紙(6入)'), ['衛生紙(6入)', 1]);
  assert.deepEqual(bulk('一串心'), ['一串心', 1]);
  assert.deepEqual(bulk('三杯雞'), ['三杯雞', 1]);
});

test('discardItem:還沒過期就丟掉算浪費,文字寫「丟掉」;過期的仍寫「過期才處理」', () => {
  const at = d => new Date(d + 'T12:00:00').getTime();
  const base = { id: 'a', name: '青江菜', category: '蔬菜', expiry: '2026-12-05', quantity: 2, done: false };
  const early = HK.discardItem(base, at('2026-12-03'));
  assert.deepStrictEqual([early.done, early.outcome, early.quantity, base.done], [true, 'wasted', 2, false]);
  assert.strictEqual(HK.finishedText(early), '「青江菜」記為丟掉');
  assert.strictEqual(HK.doneNote(early, '2026-12-05'), '12/3 丟掉');
  assert.strictEqual(HK.doneNote(HK.discardItem(base, at('2026-12-05')), '2026-12-05'), '12/5 丟掉');
  assert.strictEqual(HK.doneNote(HK.discardItem(base, at('2026-12-06')), '2026-12-06'), '12/6 過期才處理');
  assert.strictEqual(HK.stats([early], '2026-12-03').wasted, 1);
  assert.strictEqual(HK.reopenItem(early).outcome, undefined);
});

test('discardOne:只丟 1 個時拆出一筆浪費,其餘數量減 1;不重複計入常買', () => {
  const at = new Date('2026-12-03T12:00:00').getTime();
  const eggs = HK.makeItem({ name: '雞蛋', category: '其他', location: '冷藏', quantity: 6, expiry: '2026-12-10' }, '2026-12-01', 'e').item;
  const r = HK.discardOne(eggs, 't', at);
  assert.strictEqual(r.rest.quantity, 5);
  assert.strictEqual(r.rest.done, false);
  assert.deepStrictEqual([r.tossed.id, r.tossed.quantity, r.tossed.done, r.tossed.outcome, r.tossed.splitFrom], ['t', 1, true, 'wasted', 'e']);
  assert.strictEqual(eggs.quantity, 6);
  assert.strictEqual(HK.doneNote(r.tossed, '2026-12-03'), '12/3 丟掉');
  assert.strictEqual(HK.stats([r.rest, r.tossed], '2026-12-03').wasted, 1);
  assert.deepStrictEqual(HK.frequentNames([r.rest, r.tossed]), []);
  const one = HK.discardOne(r.tossed.done ? Object.assign({}, eggs, { quantity: 1 }) : eggs, 'x', at);
  assert.deepStrictEqual([one.rest, one.tossed.id, one.tossed.done], [null, 'e', true]);
});

test('undoDiscardOne:加回數量;原本那筆不在了就讓丟掉的回到待處理;已改回的不動', () => {
  const eggs = HK.makeItem({ name: '雞蛋', quantity: 3, expiry: '2026-12-10' }, '2026-12-01', 'e').item;
  const r = HK.discardOne(eggs, 't');
  const back = HK.undoDiscardOne(r.rest, r.tossed);
  assert.deepStrictEqual([back.original.quantity, back.tossed], [3, null]);
  for (const original of [undefined, Object.assign({}, r.rest, { done: true }), Object.assign({}, r.rest, { quantity: 99 })]) {
    const u = HK.undoDiscardOne(original, r.tossed);
    assert.deepStrictEqual([u.tossed.done, u.tossed.quantity, 'outcome' in u.tossed], [false, 1, false]);
  }
  assert.strictEqual(HK.undoDiscardOne(r.rest, undefined), null);
  assert.strictEqual(HK.undoDiscardOne(r.rest, HK.reopenItem(r.tossed)), null);
});

test('parseBulk:照存放位置分段的清單,位置標題不會變成品名', () => {
  const t = '2026-12-06';
  const rows = s => HK.parseBulk(s, t).items.map(i => `${i.name}@${i.location}x${i.quantity}`);
  assert.deepStrictEqual(rows('冷凍\n水餃\n雞腿\n冷藏\n鮮奶'), ['水餃@冷凍x1', '雞腿@冷凍x1', '鮮奶@冷藏x1']);
  assert.deepStrictEqual(rows('【冷凍庫】\n雞腿 x2\n\n衛生紙'), ['雞腿@冷凍x2', '衛生紙@櫃子x1'].map((x, k) => (k ? rows('衛生紙')[0] : x)));
  assert.deepStrictEqual(rows('冷凍:\n\n雞腿、豬肉'), ['雞腿@冷凍x1', '豬肉@冷凍x1']);
  assert.deepStrictEqual(rows('冰箱\uff1a鮮奶、水餃\n餅乾'), ['鮮奶@冷藏x1', '水餃@冷凍x1', rows('餅乾')[0]]);
  assert.deepStrictEqual(rows('冷凍\n鮮奶 @冷藏'), ['鮮奶@冷藏x1']);
  assert.deepStrictEqual(rows('冷凍\n雞腿\n冷藏\n雞腿'), ['雞腿@冷凍x1', '雞腿@冷藏x1']);
  // 標題下一行的日期不接到標題上;品名下一行的日期照舊接回
  const r = HK.parseBulk('冰箱:鮮奶\n有效期限 12/20', t).items;
  assert.deepStrictEqual([r.length, r[0].name, r[0].expiry], [1, '鮮奶', '2026-12-20']);
  // 單獨一個位置詞(要買冰箱、藥箱)和「冷凍水餃」仍是品名
  assert.deepStrictEqual(HK.parseBulk('藥箱', t).items.map(i => i.name), ['藥箱']);
  assert.deepStrictEqual(HK.parseBulk('冷凍水餃', t).items.map(i => i.name), ['冷凍水餃']);
  assert.deepStrictEqual(HK.parseShopInput('冰箱').map(i => i.name), ['冰箱']);
  assert.deepStrictEqual(HK.parseShopInput('冷凍\n水餃\n冰箱:鮮奶').map(i => i.name), ['水餃', '鮮奶']);
});

test('parseBulk:有「到期/到」字樣的幾號認成日期;只寫號數不認', () => {
  const one = (s, t = '2026-12-06') => { const i = HK.parseBulk(s, t).items[0]; return [i.name, i.estimated ? null : i.expiry]; };
  for (const s of ['鮮奶 20號到期', '鮮奶 到20號', '鮮奶 20日到期', '鮮奶 有效期限20號', '鮮奶 到期日:20號']) assert.deepStrictEqual(one(s), ['鮮奶', '2026-12-20'], s);
  assert.deepStrictEqual(one('鮮奶 5號到期'), ['鮮奶', '2026-12-05']);
  assert.deepStrictEqual(one('鮮奶 2號到期'), ['鮮奶', '2027-01-02']);
  for (const s of ['鮮奶 20號', '電池 5號', '鮮奶 下下個月 5號到期']) assert.strictEqual(one(s)[1], null, s);
  // 沒有這一天的不加入(以前會把日期留在品名裡改用估算)
  assert.strictEqual(HK.parseBulk('鮮奶 32號到期', '2026-12-06').items.length, 0);
  assert.strictEqual(HK.parseBulk('鮮奶 31號到期', '2026-11-10').items.length, 0);
});

test('parseBulk:「昨天買」「前天買的」記成購買日', () => {
  const t = '2026-12-06';
  for (const [s, day] of [['鮮奶 昨天買', '2026-12-05'], ['昨天買的鮮奶', '2026-12-05'], ['鮮奶(前天買的)', '2026-12-04'], ['鮮奶 今天剛買', t]]) {
    const i = HK.parseBulk(s, t).items[0];
    assert.deepStrictEqual([i.name, i.purchase, i.estimated], ['鮮奶', day, true], s);
  }
  const both = HK.parseBulk('鮮奶 昨天買 12/12', t).items[0];
  assert.deepStrictEqual([both.name, both.purchase, both.expiry], ['鮮奶', '2026-12-05', '2026-12-12']);
});

test('appendLine:接在分段清單後面的品項不沿用段落的位置', () => {
  const text = HK.appendLine('冷凍\n雞腿', '鮮奶');
  assert.deepStrictEqual(HK.parseBulk(text, '2026-12-06').items.map(i => `${i.name}@${i.location}`), ['雞腿@冷凍', '鮮奶@冷藏']);
});

test('一次新增:數量後的「跟/和/還有」分項、「前喝完」、沒空格的「20號到期」', () => {
  const r = (t) => HK.parseBulk(t, '2026-12-06').items.map(i => [i.name, i.expiry || i.expiryDate]);
  assert.deepEqual(r('鮮奶一瓶、蛋一盒跟吐司').map(x => x[0]), ['鮮奶', '蛋', '吐司']);
  assert.deepEqual(r('鮮奶一瓶跟蛋一盒').map(x => x[0]), ['鮮奶', '蛋']);
  assert.deepEqual(r('豆腐 x2 還有 吐司').map(x => x[0]), ['豆腐', '吐司']);
  assert.deepEqual(r('牛奶和麥片').map(x => x[0]), ['牛奶和麥片']); // 沒有數量在前不拆
  assert.deepEqual(r('鮮奶 12/20前喝完')[0], ['鮮奶', '2026-12-20']);
  assert.deepEqual(r('豆腐 12/20 前吃完')[0], ['豆腐', '2026-12-20']);
  assert.deepEqual(r('鮮奶20號到期')[0], ['鮮奶', '2026-12-20']);
});

test('一次新增:「12/20以前」「週五前」「週末之前吃完」', () => {
  const r = (t) => HK.parseBulk(t, '2026-12-06').items.map(i => [i.name, i.expiry, i.estimated]);
  assert.deepEqual(r('鮮奶 12/20以前'), [['鮮奶', '2026-12-20', false]]);
  assert.deepEqual(r('吐司 週五前'), [['吐司', '2026-12-11', false]]);
  assert.deepEqual(r('優格 週末之前吃完'), [['優格', '2026-12-06', false]]);
  assert.equal(r('前天買的牛奶')[0][0], '牛奶'); // 不受影響
});

test('一次新增:「月底前」「明天前」「3天內」「這週內」當最後期限', () => {
  const mon = '2026-11-30'; // 週一
  const exp = t => { const i = HK.parseBulk(t, mon).items[0]; return i.estimated ? null : `${i.name} ${i.expiry}`; };
  assert.strictEqual(exp('鮮奶 月底前'), '鮮奶 2026-11-30');
  assert.strictEqual(exp('鮮奶 年底之前喝完'), '鮮奶 2026-12-31');
  assert.strictEqual(exp('優格 明天前'), '優格 2026-12-01');
  assert.strictEqual(exp('優格 3天內'), '優格 2026-12-03');
  assert.strictEqual(exp('優格 兩週內吃完'), '優格 2026-12-14');
  assert.strictEqual(exp('優格 這週內'), '優格 2026-12-06');
  // 沒有空格隔開、或品名開頭的「3天內」不當日期
  assert.strictEqual(exp('3天內 便當'), null);
});

test('亂數輸入:解析器不丟錯、日期格式合法、長輸入不卡', () => {
  let seed = 1;
  const r = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const V = ['鮮奶', '雞蛋', '2', '兩', '瓶', '盒', '12/20', '2026', '-', '.', '/', '(', ')', '週五', '前', '跟', '和', 'x',
    '冷凍:', '【冷藏】', '\n', '  ', '製造日期', '有效期限', '到期', '號', '20', '月底', '3天內', '1/2', '$85', '□',
    '、', ',', '，', '　', 'EXP', '03/2028', '半打', '一打', '昨天買', '今天', '"', '[', '{', 'null'];
  const gen = () => {
    let s = '';
    const n = 1 + Math.floor(r() * 25);
    for (let k = 0; k < n; k++) s += V[Math.floor(r() * V.length)] + (r() < 0.4 ? ' ' : '');
    return s;
  };
  for (let i = 0; i < 3000; i++) {
    const s = gen();
    const o = HK.parseBulk(s, '2026-12-06');
    for (const it of o.items) {
      assert.ok(Number.isInteger(it.quantity) && it.quantity >= 1 && it.quantity <= 99, s);
      if (it.expiry) assert.match(it.expiry, /^\d{4}-\d\d-\d\d$/, s);
    }
    HK.parseCSV(s, '2026-12-06');
    HK.parseShopInput(s);
    HK.parseBackup(s, '2026-12-06');
  }
  const t = Date.now();
  HK.parseBulk('鮮奶 12/20 '.repeat(2000), '2026-12-06');
  assert.ok(Date.now() - t < 2000, '長輸入太慢');
});

test('跨年、跨月:沒寫年份或只寫幾號,剛過期的日期不會被推到一年或一個月後', () => {
  const one = (text, today) => HK.parseBulk(text, today).items[0].expiry;
  assert.strictEqual(one('鮮奶 12/30', '2027-01-03'), '2026-12-30');
  assert.strictEqual(one('鮮奶 12月4日', '2027-01-03'), '2026-12-04'); // 30 天前
  assert.strictEqual(one('鮮奶 12/3', '2027-01-03'), '2027-12-03');   // 超過 30 天,照舊算今年
  assert.strictEqual(one('鮮奶 1/5', '2026-12-28'), '2027-01-05');
  assert.strictEqual(one('鮮奶 12/30(三)', '2027-01-03'), '2026-12-30');
  assert.strictEqual(one('蛋 30號到期', '2026-12-01'), '2026-11-30');
  assert.strictEqual(one('蛋 31號到期', '2027-01-02'), '2026-12-31');
  assert.strictEqual(one('蛋 30號到期', '2027-01-03'), '2027-01-30'); // 過了超過 3 天
  assert.strictEqual(one('蛋 5號到期', '2026-12-28'), '2027-01-05');
  assert.strictEqual(one('蛋 28號到期', '2027-03-02'), '2027-02-28');
  assert.strictEqual(one('蛋 30號到期', '2027-03-02'), '2027-03-30'); // 2 月沒有 30 號
});

test('一次新增:沒寫年份的「未來」購買日不當成去年買的', () => {
  for (const t of ['鮮奶 12/30 買', '鮮奶 12/9 買的', '鮮奶 購買 12/30']) {
    const r = HK.parseBulk(t, '2026-12-08');
    assert.equal(r.items.length, 0, t);
    assert.deepEqual(r.dateProblems, [{ raw: t, why: 'buy' }]);
    assert.deepEqual(r.skipped, [t]);
  }
  // 年初打年底的日期是剛買的;寫明年份的舊日期照收
  assert.equal(HK.parseBulk('鮮奶 12/30 買', '2027-01-03').items[0].purchase, '2026-12-30');
  assert.equal(HK.parseBulk('鮮奶 2025/12/30 買', '2026-12-08').items[0].purchase, '2025-12-30');
  assert.equal(HK.parseBulk('白米 3/1 買', '2026-12-08').items[0].purchase, '2026-03-01');
  // 製造日期可以是很久以前
  assert.equal(HK.parseBulk('罐頭 製造 12/30', '2026-12-08').items[0].mfg, '2025-12-30');
});

test('一次新增:寫明到期但沒有那一天,整行不加入', () => {
  for (const [t, today] of [['鮮奶 31號到期', '2027-04-10'], ['鮮奶31號到期', '2027-04-10'], ['鮮奶 到31號', '2027-04-10'], ['蛋 29號到期', '2027-02-27'], ['鮮奶 4/31到期', '2027-04-10'], ['鮮奶 有效期限 2/30', '2027-04-10'], ['鮮奶 20270230', '2027-04-10'], ['鮮奶 4/31到期 x2', '2027-04-10']]) {
    const r = HK.parseBulk(t, today);
    assert.equal(r.items.length, 0, t);
    assert.deepEqual(r.dateProblems, [{ raw: t, why: 'day' }], t);
  }
  // 反例:有這一天、型號數字、下個月有的那一天
  for (const t of ['鮮奶 30號到期', '濾芯 20991350', '鮮奶 下個月 31號到期', '5號電池']) {
    assert.equal(HK.parseBulk(t, '2027-04-10').dateProblems.length, 0, t);
    assert.equal(HK.parseBulk(t, '2027-04-10').items.length, 1, t);
  }
});

test('dateProblemText 與未來購買日提醒', () => {
  assert.equal(HK.dateProblemText([]), '');
  const text = HK.dateProblemText([{ raw: 'a', why: 'day' }, { raw: 'b', why: 'buy' }]);
  assert.equal(text.split('\n').length, 2);
  assert.ok(text.includes('沒有這一天，沒有加入：a'));
  assert.deepEqual(HK.dateWarnings({ expiry: '2026-12-30', purchase: '2026-12-20' }, '2026-12-08'), ['購買日在今天之後']);
  assert.deepEqual(HK.dateWarnings({ expiry: '2026-12-30', purchase: '2026-12-08' }, '2026-12-08'), []);
});

test('一次新增:超過 50 項不會默默丟掉,留給下一次', () => {
  const names = Array.from({ length: 60 }, (_, i) => '品項' + String.fromCharCode(0x4e00 + i));
  const r = HK.parseBulk(names.join('\n'), '2026-12-08');
  assert.strictEqual(r.items.length, 50);
  assert.strictEqual(r.over.length, 10);
  assert.deepStrictEqual(HK.parseBulk(r.left, '2026-12-08').items.map(i => i.name), names.slice(50));
  assert.match(HK.overText(r.over), /最多加入 50 項.*後面 10 項/);
  assert.strictEqual(HK.overText([]), '');
  // 已經收下的同名項目,超過上限後仍可併數量
  const again = HK.parseBulk([...names, names[0]].join('\n'), '2026-12-08');
  assert.strictEqual(again.items[0].quantity, 2);
  assert.strictEqual(again.over.length, 10);
});

test('一次新增:沒加入的行可原樣放回,保留段落位置,不會變成別的東西', () => {
  const T = '2026-12-08';
  const r = HK.parseBulk('冷凍：\n雞胸肉\n水餃 4/31到期\n\n鮮奶 12/30 買\n豆腐', T);
  assert.deepStrictEqual(r.items.map(i => i.name), ['雞胸肉', '豆腐']);
  assert.strictEqual(r.left, '冷凍：水餃 4/31到期\n\n鮮奶 12/30 買');
  const again = HK.parseBulk(r.left, T);
  assert.strictEqual(again.items.length, 0);
  assert.strictEqual(again.skipped.length, 2);
  const fixed = HK.parseBulk(r.left.replace('4/31', '4/30'), T).items[0];
  assert.deepStrictEqual([fixed.name, fixed.location, fixed.expiry], ['水餃', '冷凍', '2027-04-30']);
  assert.strictEqual(HK.parseBulk('鮮奶\n雞蛋', T).left, '');
});

test('一次新增:亂數輸入放回沒加入的行,不會冒出物品', () => {
  let seed = 7;
  const r = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  // 詞彙不含「-」:項目符號後面接位置標題的怪行,放回時位置詞會被認出、品名變短而可加入,屬可接受
  const V = ['鮮奶', '雞蛋', '2', '瓶', '12/20', '2026', '.', '/', '(', ')', '前', '跟', 'x', '冷凍：', '【冷藏】', '\n', '製造日期', '有效期限', '到期', '31號', '4/31', '12/30 買', '開封', '，', '昨天買'];
  for (let i = 0; i < 3000; i++) {
    let s = '';
    for (let k = 1 + Math.floor(r() * 20); k > 0; k--) s += V[Math.floor(r() * V.length)] + (r() < 0.5 ? ' ' : '');
    const o = HK.parseBulk(s, '2026-12-08');
    if (o.left) assert.deepStrictEqual(HK.parseBulk(o.left, '2026-12-08').items.map(x => x.name), [], JSON.stringify([s, o.left]));
  }
});

test('草稿:標記是上次沒加入的內容', () => {
  const raw = JSON.stringify({ text: '鮮奶 4/31到期', day: '2026-12-08', left: true });
  const d = HK.readDraft(raw, '2026-12-08');
  assert.strictEqual(d.left, true);
  assert.strictEqual(HK.draftText(d, '2026-12-08'), '接回上次沒加入的內容。');
  assert.match(HK.draftText(d, '2026-12-09'), /12\/8 上次沒加入的內容/);
});

test('一次新增復原:打過的內容整份回來,之後另外打的不蓋掉', () => {
  const typed = '鮮奶 x2\n雞蛋\n豆腐 2/30到期';
  const left = HK.parseBulk(typed, '2026-12-08').left;
  assert.strictEqual(left, '豆腐 2/30到期');
  assert.strictEqual(HK.undoneDraft(typed, left, ''), typed);
  assert.strictEqual(HK.undoneDraft(typed, left, left), typed);
  assert.strictEqual(HK.undoneDraft(typed, left, left + '\n吐司'), typed + '\n\n吐司');
  assert.strictEqual(HK.undoneDraft(typed, '', '吐司'), typed + '\n\n吐司');
  assert.strictEqual(HK.undoneDraft(typed, left, '豆腐 2/28到期'), typed + '\n\n豆腐 2/28到期');
  assert.strictEqual(HK.undoneDraft(typed, left, typed), typed);
  assert.strictEqual(HK.undoneDraft(typed, '', typed + '\n吐司'), typed + '\n吐司');
  // 放回去的清單解析結果和原本一樣
  const names = t => HK.parseBulk(t, '2026-12-08').items.map(i => `${i.name}|${i.quantity}|${i.location}`);
  assert.deepStrictEqual(names(HK.undoneDraft(typed, left, left)), names(typed));
  // 原本是照位置分段寫的:後面接的內容不會算進最後那個位置
  const sect = '冷凍:\n水餃';
  assert.deepStrictEqual(names(HK.undoneDraft(sect, '', '鮮奶')), ['水餃|1|冷凍', '鮮奶|1|冷藏']);
});

test('冷凍期間開封後復原冷凍:仍算開封,復原開封不會變成冷凍的長天數', () => {
  const t = '2026-12-08';
  const milk = HK.makeItem({ name: '鮮奶', category: '乳製品', location: '冷藏', quantity: 1, expiry: '2026-12-20', openDays: 5 }, t).item;
  const opened = HK.openItem(HK.freezeItem(milk, t).item, t).item;
  const back = HK.unfreezeItem(opened);
  assert.equal(back.location, '冷藏');
  assert.equal(back.openedAt, t);
  assert.equal(back.expiry, '2026-12-13');
  assert.equal(HK.unopenItem(back).expiry, '2026-12-20');
  // 冷凍前的到期日比開封期限早:不往後延
  const short = HK.unfreezeItem(HK.openItem(HK.freezeItem(Object.assign({}, milk, { expiry: '2026-12-10' }), t).item, t).item);
  assert.equal(short.expiry, '2026-12-10');
  assert.equal(HK.unopenItem(short).expiry, '2026-12-10');
  // 先復原開封再復原冷凍:回到原本的樣子
  const plain = HK.unfreezeItem(HK.unopenItem(opened));
  assert.equal(plain.expiry, '2026-12-20');
  assert.equal(plain.openedAt, undefined);
});

test('applyEdit:開封中改開封天數,到期日從開封日重算且不超過開封前的日期', () => {
  const sauce = HK.makeItem({ name: '醬料', category: '調味料', location: '冷藏', quantity: 1, expiry: '2027-06-01' }, '2026-12-08').item;
  const opened = HK.openItem(sauce, '2026-12-08').item; // 類別預設 90 天
  const edit = (from, f) => HK.applyEdit(from, HK.makeItem(Object.assign({}, from, f), '2026-12-10', from.id).item);
  const short = edit(opened, { openDays: 7 });
  assert.strictEqual(short.expiry, '2026-12-15');
  assert.strictEqual(short.expiryBeforeOpen, '2027-06-01');
  assert.strictEqual(short.estimated, true);
  assert.strictEqual(edit(short, { openDays: 30 }).expiry, '2027-01-07'); // 改長也跟著
  assert.strictEqual(edit(short, { openDays: 365 }).expiry, '2027-06-01'); // 最多回到開封前
  assert.strictEqual(edit(short, { openDays: '' }).expiry, opened.expiry); // 清空回類別預設
  assert.strictEqual(HK.unopenItem(short).expiry, '2027-06-01');
  assert.strictEqual(edit(short, { notes: '放門邊' }).expiry, '2026-12-15'); // 沒改天數不動
  assert.strictEqual(edit(opened, { openDays: 7, expiry: '2026-12-31' }).expiry, '2026-12-31'); // 同時手改日期以手改為準
  assert.strictEqual(edit(sauce, { openDays: 7 }).expiry, '2027-06-01'); // 還沒開封不動
  const done = Object.assign({}, opened, { done: true, doneAt: 1 });
  assert.strictEqual(edit(done, { openDays: 7 }).expiry, done.expiry);
});

test('applyEdit:開封中改類別,依新類別的開封天數重算,沒有規則或只改位置時不動', () => {
  const base = HK.makeItem({ name: '醬料', category: '調味料', location: '冷藏', quantity: 1, expiry: '2027-06-01' }, '2026-12-08').item;
  const opened = HK.openItem(base, '2026-12-08').item; // 90 天
  const edit = (from, f) => HK.applyEdit(from, HK.makeItem(Object.assign({}, from, f), '2026-12-10', from.id).item);
  const milk = edit(opened, { category: '乳製品' });
  assert.strictEqual(milk.expiry, '2026-12-13'); // 開封日 + 5
  assert.strictEqual(milk.expiryBeforeOpen, '2027-06-01');
  assert.strictEqual(edit(milk, { category: '調味料' }).expiry, opened.expiry); // 改回來
  assert.strictEqual(edit(milk, { category: '其他' }).expiry, '2026-12-13'); // 沒有規則:不延後
  assert.strictEqual(edit(milk, { location: '常溫' }).expiry, '2026-12-13');
  assert.strictEqual(edit(milk, { location: '冷凍' }).expiry, '2026-12-13');
  assert.strictEqual(edit(opened, { category: '乳製品', expiry: '2026-12-31' }).expiry, '2026-12-31'); // 手改日期為準
  const own = HK.openItem(Object.assign({}, base, { openDays: 10 }), '2026-12-08').item;
  assert.strictEqual(edit(own, { category: '乳製品' }).expiry, own.expiry); // 自訂天數優先
  assert.strictEqual(edit(base, { category: '乳製品' }).expiry, '2027-06-01'); // 未開封
});

test('applyEdit:冷凍品改放冷藏/常溫,到期日提前到解凍估算;自己改日期、非食品、沒移出冷凍則不動', () => {
  const today = '2026-12-09';
  const meat = HK.makeItem({ name: '雞胸肉', category: '肉類', location: '冷藏', quantity: 2, expiry: '2026-12-11' }, today).item;
  const frozen = HK.freezeItem(meat, today).item;
  const edit = (old, patch) => HK.applyEdit(old, HK.makeItem(Object.assign({}, old, patch), today, old.id).item, today);
  const out = edit(frozen, { location: '冷藏', tempC: null });
  assert.strictEqual(out.expiry, '2026-12-10');
  assert.strictEqual(out.estimated, true);
  assert.strictEqual(out.locationBeforeFreeze, undefined);
  assert.strictEqual(edit(frozen, { location: '冷藏', expiry: '2026-12-20' }).expiry, '2026-12-20');
  assert.strictEqual(edit(frozen, { notes: '一半' }).expiry, frozen.expiry);
  assert.strictEqual(edit(Object.assign({}, frozen, { category: '藥品' }), { location: '冷藏' }).expiry, frozen.expiry);
  // 本來就更早到期的不往後延
  assert.strictEqual(edit(Object.assign({}, frozen, { expiry: '2026-12-01' }), { location: '冷藏' }).expiry, '2026-12-01');
  // 買來就冷凍的包裝品
  const dumpling = HK.makeItem({ name: '水餃', category: '其他', location: '冷凍', quantity: 1, expiry: '2027-03-01' }, today).item;
  assert.strictEqual(edit(dumpling, { location: '常溫' }).expiry, '2026-12-11');
});

test('applyEdit:冷凍中開封的移出冷凍,復原開封不回到冷凍的長天數', () => {
  const today = '2026-12-09';
  const item = HK.makeItem({ name: '鮮奶', category: '乳製品', location: '冷凍', quantity: 1, expiry: '2027-01-08', openDays: 7 }, today).item;
  const opened = HK.openItem(item, '2026-12-05').item;
  const out = HK.applyEdit(opened, HK.makeItem(Object.assign({}, opened, { location: '冷藏' }), today, opened.id).item, today);
  assert.strictEqual(out.expiry, '2026-12-12');
  assert.strictEqual(HK.unopenItem(out).expiry, '2026-12-12');
});

test('thawItem:冷凍前日期已過就用解凍估算,還沒過的照原樣復原', () => {
  const base = HK.makeItem({ name: '雞胸肉', category: '肉類', location: '冷藏', quantity: 1, expiry: '2026-09-03', tempC: 4 }, '2026-09-01').item;
  const frozen = HK.freezeItem(base, '2026-09-01').item;
  assert.strictEqual(HK.thawItem(frozen, '2026-09-02'), null);
  assert.strictEqual(HK.thawItem(frozen, '2026-09-03'), null); // 到期當天仍算可復原
  const t = HK.thawItem(frozen, '2026-10-10');
  assert.strictEqual(t.item.expiry, '2026-10-11');
  assert.strictEqual(t.item.location, '冷藏');
  assert.strictEqual(t.item.tempC, 4);
  assert.strictEqual(t.item.estimated, true);
  assert.ok(!('locationBeforeFreeze' in t.item) && !('expiryBeforeFreeze' in t.item) && !('tempCBeforeFreeze' in t.item));
  assert.strictEqual(frozen.location, '冷凍'); // 不改到原物件
  // 冷凍期限也過了:不往後延
  assert.strictEqual(HK.thawItem(frozen, '2027-03-01').item.expiry, frozen.expiry);
  assert.strictEqual(HK.thawItem(base, '2026-10-10'), null);
  assert.strictEqual(HK.thawItem(Object.assign({}, frozen, { done: true }), '2026-10-10'), null);
});

test('thawItem:冷凍期間開封的,到期日不晚於開封期限', () => {
  const base = HK.makeItem({ name: '鮮奶', category: '乳製品', location: '冷藏', quantity: 1, expiry: '2026-09-05', openDays: 1 }, '2026-09-01').item;
  const opened = HK.openItem(HK.freezeItem(base, '2026-09-01').item, '2026-09-20').item;
  const t = HK.thawItem(opened, '2026-09-20');
  assert.strictEqual(t.item.expiry, '2026-09-21');
  assert.strictEqual(t.item.openedAt, '2026-09-20');
  assert.ok(HK.unopenItem(t.item).expiry <= '2026-09-23'); // 復原開封不回到冷凍的長天數
});

test('解凍過的不進一鍵冷凍,手動仍可冷凍,CSV 與備份往返保留解凍日', () => {
  const frozen = { id: 'a', name: '雞胸肉', category: '肉類', location: '冷凍', quantity: 1, expiry: '2027-01-10', done: false, locationBeforeFreeze: '冷藏', expiryBeforeFreeze: '2026-10-01' };
  const it = HK.thawItem(frozen, '2026-12-10').item;
  assert.strictEqual(it.thawedAt, '2026-12-10');
  assert.strictEqual(HK.freezeSoon([it], '2026-12-10').changed.length, 0);
  assert.ok(HK.freezeItem(it, '2026-12-10'));
  const csv = HK.parseCSV(HK.toCSV([it], '2026-12-10'), '2026-12-10');
  assert.strictEqual(csv.items[0].thawedAt, '2026-12-10');
  const json = HK.parseBackup(HK.exportBackup({ items: [it], settings: {} }), '2026-12-10');
  assert.strictEqual(json.items[0].thawedAt, '2026-12-10');
  const plain = HK.makeItem({ name: '豆腐', quantity: 1, expiry: '2026-12-20' }, '2026-12-10').item;
  assert.ok(!('thawedAt' in plain)); // 表單儲存不可把舊的解凍日蓋掉
  assert.strictEqual(HK.applyEdit(it, plain, '2026-12-11').thawedAt, '2026-12-10');
});

test('冷凍期間開封很久的,解凍後不會立刻過期', () => {
  const opened = { id: 'm', name: '鮮奶', category: '乳製品', location: '冷凍', quantity: 1, openDays: 5, openedAt: '2026-11-01', expiryBeforeOpen: '2027-01-10', expiry: '2027-01-10', done: false, locationBeforeFreeze: '冷藏', expiryBeforeFreeze: '2026-10-01' };
  const r = HK.thawItem(opened, '2026-12-10');
  assert.strictEqual(r.item.expiry, '2026-12-13');
  assert.strictEqual(r.item.openedAt, '2026-11-01');
});

test('一次新增:超過上限而留下的分享清單行,再貼一次仍保留估算標記', () => {
  const today = '2026-12-10';
  const rows = Array.from({ length: 52 }, (_, n) => `\u30fb 品項${String.fromCharCode(0x7532 + n)}\uff08冷藏\uff0c2026-12-20 估算\uff0c10 天後到期\uff09`);
  const first = HK.parseBulk(rows.join('\n'), today);
  assert.strictEqual(first.over.length, 2);
  assert.ok(first.items.every(i => i.estimated));
  const second = HK.parseBulk(first.left, today);
  assert.strictEqual(second.items.length, 2);
  for (const i of second.items) {
    assert.strictEqual(i.expiry, '2026-12-20');
    assert.strictEqual(i.location, '冷藏');
    assert.strictEqual(i.estimated, true);
    assert.ok(!i.name.includes('估算'), i.name);
  }
});

test('名稱記憶:解凍過的紀錄不把冷凍期間算進保存天數', () => {
  const base = HK.makeItem({ name: '雞胸肉', category: '肉類', location: '冷藏', quantity: 1, expiry: '2026-10-04' }, '2026-10-01').item;
  const thawed = HK.thawItem(HK.freezeItem(base, '2026-10-02').item, '2026-12-01').item;
  const r = HK.recallItem([thawed], '雞胸肉', '2026-12-11');
  assert.strictEqual(r.location, '冷藏');
  assert.strictEqual(r.shelfDays, 3);
  assert.strictEqual(r.expiry, '2026-12-14');
  assert.strictEqual(r.generic, true);
  assert.strictEqual(HK.estimateExpiry('雞胸肉', '肉類', '冷藏', '2026-12-11', [thawed]), '2026-12-14');
  // 有沒解凍過的舊紀錄就用它(即使比較早建立)
  const older = Object.assign({}, base, { id: 'o', expiry: '2026-10-03', createdAt: 1 });
  assert.strictEqual(HK.recallItem([thawed, older], '雞胸肉', '2026-12-11').shelfDays, 2);
  // 買來就冷凍的:下次仍放冷凍
  const dumpling = HK.makeItem({ name: '水餃', category: '其他', location: '冷凍', quantity: 1, expiry: '2027-03-01' }, '2026-10-01').item;
  const out = HK.applyEdit(dumpling, HK.makeItem(Object.assign({}, dumpling, { location: '冷藏' }), '2026-12-01', dumpling.id).item, '2026-12-01');
  assert.strictEqual(HK.recallItem([out], '水餃', '2026-12-11').location, '冷凍');
});

test('applyEdit:移出冷凍時自己改成一週內的日期,也記為解凍', () => {
  const frozen = HK.makeItem({ name: '牛肉', category: '肉類', location: '冷凍', quantity: 1, purchase: '2026-10-01', expiry: '2027-01-01' }, '2026-10-01').item;
  const edit = (old, patch, today) => HK.applyEdit(old, HK.makeItem(Object.assign({}, old, patch), today, old.id).item, today);
  const out = edit(frozen, { location: '冷藏', expiry: '2026-12-12' }, '2026-12-11');
  assert.strictEqual(out.thawedAt, '2026-12-11');
  assert.strictEqual(out.expiry, '2026-12-12');
  assert.ok(!('thawedAt' in edit(frozen, { location: '冷藏', expiry: '2026-12-30' }, '2026-12-11'))); // 日期還很遠:改正資料
  assert.ok(!('thawedAt' in edit(frozen, { location: '冷藏', expiry: '2026-10-04' }, '2026-10-01'))); // 剛買當天選錯位置
});

test('非食品的油與用品不歸調味料或藥品', () => {
  const cat = n => (HK.guessCategory(n) || {}).category;
  for (const n of ['指甲油', '茶樹精油', '薰衣草精油', '護髮油', '嬰兒油', '玫瑰果油']) assert.strictEqual(cat(n), '保養品', n);
  for (const n of ['機油', '潤滑油', '煤油', '蟑螂藥', '老鼠藥', '滅火器', '乾燥劑', '蠟燭']) assert.strictEqual(cat(n), '日用品', n);
  for (const n of ['綠油精', '白花油', '感冒藥水']) assert.strictEqual(cat(n), '藥品', n);
  // 反例:吃的油照舊
  for (const n of ['花生油', '苦茶油', '橄欖油', '麻油', '香油', '黑麻油', '椰子油']) assert.strictEqual(cat(n), '調味料', n);
  assert.strictEqual(cat('魚油'), '藥品');
});

test('只用空格隔開的「品名+數量」會分項，認不準就不拆', () => {
  const shop = s => HK.parseShopInput(s).map(x => [x.name, x.quantity]);
  const bulk = s => HK.parseBulk(s, '2026-12-12').items.map(i => [i.name, i.quantity]);
  for (const f of [shop, bulk]) {
    assert.deepStrictEqual(f('鮮奶2瓶 蛋一盒'), [['鮮奶', 2], ['蛋', 1]]);
    assert.deepStrictEqual(f('鮮奶 x2 豆腐 兩盒　吐司一包'), [['鮮奶', 2], ['豆腐', 2], ['吐司', 1]]);
  }
  for (const n of ['衛生紙6包 舒潔', '義美 鮮奶', '電池 3號 4入', '衛生紙 12包 2串', '信封 A4 2包 膠帶一個']) assert.strictEqual(shop(n).length, 1, n);
  assert.deepStrictEqual(HK.parseBulk('蘋果3顆 香蕉1串 @常溫', '2026-12-12').items.map(i => [i.name, i.location]), [['蘋果', '常溫'], ['香蕉', '常溫']]);
  assert.strictEqual(bulk('鮮奶一瓶 12/20').length, 1);
  assert.strictEqual(bulk('鮮奶2瓶 12/20 蛋一盒').length, 1);
});

test('數量寫在前面、空格隔開的多樣會分項', () => {
  const shop = s => HK.parseShopInput(s).map(x => [x.name, x.quantity]);
  const bulk = s => HK.parseBulk(s, '2026-12-12').items.map(i => [i.name, i.quantity]);
  for (const f of [shop, bulk]) {
    assert.deepStrictEqual(f('2瓶鮮奶 1盒蛋'), [['鮮奶', 2], ['蛋', 1]]);
    assert.deepStrictEqual(f('鮮奶2瓶 1盒蛋'), [['鮮奶', 2], ['蛋', 1]]);
    assert.deepStrictEqual(f('2瓶鮮奶 蛋一盒 冷藏').map(x => x[1]), [2, 1]);
    assert.deepStrictEqual(f('兩瓶鮮奶　一盒雞蛋 3包餅乾'), [['鮮奶', 2], ['雞蛋', 1], ['餅乾', 3]]);
  }
  for (const n of ['3入組衛生紙 舒潔', '2瓶 鮮奶', '兩條根 貼布', '2瓶鮮奶 低脂']) assert.strictEqual(shop(n).length, 1, n);
  assert.deepStrictEqual(shop('鮮奶2瓶 蛋一盒 冷藏'), [['鮮奶', 2], ['蛋', 1]]);
  assert.deepStrictEqual(shop('豆腐 冷藏'), [['豆腐', 1]]);
  assert.deepStrictEqual(HK.parseBulk('一把青菜 兩顆蘋果 冷藏', '2026-12-12').items.map(i => [i.name, i.location]), [['青菜', '冷藏'], ['蘋果', '冷藏']]);
});

test('購物清單打的位置詞會記成存放位置，放入清單與分享都照它', () => {
  const [a] = HK.parseShopInput('雞胸肉2盒 冷凍庫');
  assert.deepStrictEqual(a, { name: '雞胸肉', quantity: 2, location: '冷凍', placed: true });
  assert.strictEqual(HK.parseShopInput('冰箱')[0].name, '冰箱');
  assert.strictEqual(HK.parseShopInput('吐司')[0].placed, undefined);
  let l = HK.addShopping([], Object.assign(HK.shopDefaults(a.name, []), a), 1).list;
  assert.deepStrictEqual([l[0].category, l[0].location, l[0].placed], ['肉類', '冷凍', true]);
  // 沒打位置的同名項目併入時不蓋掉；打了新位置就換成新的
  l = HK.addShopping(l, { name: '雞胸肉', quantity: 1 }, 2).list;
  assert.deepStrictEqual([l[0].quantity, l[0].location], [3, '冷凍']);
  assert.strictEqual(HK.addShopping(l, { name: '雞胸肉', location: '冷藏', placed: true }, 3).list[0].location, '冷藏');
  assert.strictEqual(HK.shopToForm(l[0], '2026-12-13').location, '冷凍');
  // 認不出類別的品名打了冷藏：不被舊紀錄或品名猜測蓋掉
  const bread = HK.makeShopItem({ name: '麵包', category: '其他', location: '冷藏', placed: true }, 'b', 1);
  assert.strictEqual(HK.shopToForm(bread, '2026-12-13').location, '冷藏');
  const text = HK.shoppingText(l);
  assert.match(text, /□ 雞胸肉 ×3 @冷凍/);
  assert.deepStrictEqual(HK.parseShopInput(text), [{ name: '雞胸肉', quantity: 3, location: '冷凍', placed: true }]);
  assert.deepStrictEqual(HK.parseBulk(text, '2026-12-13').items.map(i => [i.name, i.quantity, i.location]), [['雞胸肉', 3, '冷凍']]);
  const back = HK.parseBackup(HK.exportBackup({ items: [], settings: {}, shopping: l }), '2026-12-13').shopping;
  assert.deepStrictEqual(back, l);
});

test('statusText:本機存不了時不說已儲存，雲端已收到的訊息照舊', () => {
  assert.strictEqual(HK.statusText('已儲存在這個裝置', true), '已儲存在這個裝置');
  for (const m of ['已儲存在這個裝置', '同步中…', HK.syncText(false, 10)]) assert.match(HK.statusText(m, false), /^這個裝置存不了資料/);
  for (const m of [HK.syncText(true, 10), HK.syncText(true, 250000)]) assert.strictEqual(HK.statusText(m, false), m);
});

test('guessCategory:名字帶蚵、魚、雞、鴨的蔬菜,小白菜類,糕餅與漏認的常見蔬果', () => {
  const g = n => { const r = HK.guessCategory(n); return r && `${r.category}/${r.location}/${r.days || ''}`; };
  for (const n of ['小白菜', '奶油白菜', '蚵白菜', '蚵仔白菜', '魚腥草', '雞肉絲菇', '鴨兒芹', '雞毛菜', '大陸妹', '水蓮', '川七', '苜蓿芽']) assert.equal(g(n), '蔬菜/冷藏/4', n);
  assert.equal(g('大白菜'), '蔬菜/冷藏/10');
  assert.equal(g('魚腥草茶'), '飲料/常溫/');
  assert.equal(g('蚵仔'), '肉類/冷藏/2');
  assert.equal(g('魚豆腐'), '肉類/冷藏/3');
  assert.equal(g('奶油麵包'), '其他/常溫/4');
  assert.equal(g('奶油'), '乳製品/冷藏/');
  assert.equal(g('肉桂捲'), '其他/常溫/4');
  assert.equal(g('肉桂粉'), '調味料/常溫/');
  assert.equal(g('蘋果派'), '其他/冷藏/3');
  assert.equal(g('菜脯蛋'), '其他/冷藏/3');
  assert.equal(g('菜脯'), '其他/冷藏/90');
  assert.equal(g('龍鬚糖'), '其他/常溫/14');
  assert.equal(g('蹄膀'), '肉類/冷藏/3');
  assert.equal(g('桑葚'), '水果/冷藏/5');
  assert.equal(g('桑葚醬'), '調味料/常溫/');
  for (const n of ['敏豆', '皇帝豆']) assert.equal(g(n), '蔬菜/冷藏/', n);
  for (const n of ['枇杷', '金桔', '雪蓮果']) assert.equal(g(n), '水果/冷藏/', n);
  assert.equal(g('枇杷膏'), '藥品/藥箱/');
});

test('分享出去的清單貼回:品名裡的入數、包裝規格不當成數量', () => {
  const today = '2026-12-13';
  for (const name of ['雞蛋10入', '舒潔衛生紙(12包)', '啤酒(6罐)', '牛肉 3~5片', '鮮奶', '維他命 B12']) {
    for (const quantity of [1, 3]) {
      const item = HK.makeItem({ name, quantity, location: '冷藏', expiry: '2026-12-15' }, today, 'a').item;
      const list = HK.expiringText([item], today);
      const shop = HK.shoppingText([HK.makeShopItem({ name, quantity, location: '冷凍', placed: true }, 's')]);
      const b = HK.parseBulk(list, today).items.map(i => [i.name, i.quantity, i.expiry]);
      assert.deepStrictEqual(b, [[name, quantity, '2026-12-15']], `批次 ${name} ${quantity}`);
      for (const t of [list, shop, HK.pasteToLine(list), HK.pasteToLine(shop)]) {
        assert.deepStrictEqual(HK.parseShopInput(t).map(i => [i.name, i.quantity]), [[name, quantity]], `購物 ${name} ${quantity} ${t}`);
      }
    }
  }
  // 自己打的勾選清單照舊讀數量;已寫 x3 時括號裡的是規格
  assert.deepStrictEqual(HK.parseShopInput('□ 雞蛋10入').map(i => i.quantity), [10]);
  assert.deepStrictEqual(HK.parseBulk('衛生紙(12包) x3', today).items.map(i => [i.name, i.quantity]), [['衛生紙(12包)', 3]]);
  assert.deepStrictEqual(HK.parseBulk('鮮奶(2瓶)', today).items.map(i => [i.name, i.quantity]), [['鮮奶', 2]]);
});

test('一次新增:「到」「效期到」接日期時不黏在品名裡', () => {
  const today = '2026-12-13';
  for (const [text, name] of [['鮮奶到12/20', '鮮奶'], ['鮮奶 到 12/20', '鮮奶'], ['鮮奶 效期到 115/12/20', '鮮奶'],
    ['鮮奶有效期限到2026/12/20', '鮮奶'], ['鮮奶 保存期限至:12/20', '鮮奶'], ['鮮奶 賞味期限到 20261220', '鮮奶'], ['鮮奶到20號', '鮮奶']]) {
    assert.deepStrictEqual(HK.parseBulk(text, today).items.map(i => [i.name, i.expiry]), [[name, '2026-12-20']], text);
  }
  assert.strictEqual(HK.guessCategory('綠豆椪').days, 14);
  assert.strictEqual(HK.guessCategory('鬆餅粉').location, '常溫');
});

test('一次新增:明年幾月幾日、幾月底、包裝上的「前食用」', () => {
  const read = (line, today = '2026-12-14') => HK.parseBulk(line, today).items.map(i => [i.name, i.expiry, !!i.estimated])[0];
  for (const [line, name, date] of [
    ['罐頭 明年12/30', '罐頭', '2027-12-30'], ['罐頭 明年3月5日', '罐頭', '2027-03-05'], ['罐頭 明年3月', '罐頭', '2027-03-31'],
    ['罐頭 明年6月底', '罐頭', '2027-06-30'], ['米 後年1月', '米', '2028-01-31'], ['蛋 今年12/31', '蛋', '2026-12-31'],
    ['蛋 12月底', '蛋', '2026-12-31'], ['泡菜 3月底前吃完', '泡菜', '2027-03-31'], ['藥膏 效期:11月底', '藥膏', '2026-11-30'],
    ['牛奶 請於12/20前食用', '牛奶', '2026-12-20'], ['牛奶 2026.12.20 前飲用完畢', '牛奶', '2026-12-20'],
    ['豆漿12/18前喝完', '豆漿', '2026-12-18'], ['優格 建議在12月20日以前食用完畢', '優格', '2026-12-20'],
  ]) assert.deepStrictEqual(read(line), [name, date, false], line);
  // 反例:沒和品名隔開、沒有那一天或那個月、上月底
  for (const line of ['明年3月曆', '滿12月底片', '鮮奶 上月底', '蛋 13月底']) assert.strictEqual(read(line)[2], true, line);
  assert.strictEqual(read('蛋 明年2月30日'), undefined);
});

test('一次新增:本月幾日、國字月日', () => {
  const read = (line, today = '2026-12-14') => HK.parseBulk(line, today).items.map(i => [i.name, i.expiry, !!i.estimated])[0];
  for (const [line, name, date] of [
    ['鮮奶 本月20日', '鮮奶', '2026-12-20'], ['鮮奶 這個月20號到期', '鮮奶', '2026-12-20'], ['鮮奶到本月20日', '鮮奶', '2026-12-20'],
    ['鮮奶 效期:本月20日', '鮮奶', '2026-12-20'], ['蛋 本月1日', '蛋', '2026-12-01'], ['鮮奶 本月二十日前', '鮮奶', '2026-12-20'],
    ['鮮奶 十二月二十日', '鮮奶', '2026-12-20'], ['蛋 一月五號到期', '蛋', '2027-01-05'], ['罐頭 十二月三十一日', '罐頭', '2026-12-31'],
    ['鮮奶 二十號到期', '鮮奶', '2026-12-20'],
  ]) assert.deepStrictEqual(read(line), [name, date, false], line);
  assert.strictEqual(HK.parseBulk('鮮奶 本月20日 x2', '2026-12-14').items[0].quantity, 2);
  assert.deepStrictEqual(HK.parseBulk('蛋 本月31日', '2026-11-14').dateProblems, [{ raw: '蛋 本月31日', why: 'day' }]);
  // 反例:品名裡的國字日期、只寫下個月、只寫幾號
  for (const line of ['三月一號米', '鮮奶 下個月', '鮮奶 二十號', '十全十美']) assert.strictEqual(read(line)[0], line, line);
});

test('品名分類:芥蘭、麵腸', () => {
  assert.strictEqual(HK.guessCategory('芥蘭').category, '蔬菜');
  assert.strictEqual(HK.guessCategory('麵腸').category, '蔬菜');
});

test('保存期限長度:有製造日期就推出到期日,沒有則從購買日起算並標估算', () => {
  const day = '2026-12-14';
  const one = t => HK.parseBulk(t, day).items[0];
  for (const t of ['泡麵 製造日期 2026/11/1 保存期限6個月', '泡麵\n製造日期:2026.11.01\n保存期限:6個月', '泡麵 製造 11/1 (賞味期限 半年)']) {
    const i = one(t);
    assert.deepStrictEqual([i.name, i.mfg, i.expiry, i.estimated], ['泡麵', '2026-11-01', '2027-05-01', false], t);
  }
  const n = one('餅乾 保存期限90天');
  assert.deepStrictEqual([n.name, n.expiry, n.estimated], ['餅乾', '2027-03-14', true]);
  assert.strictEqual(one('餅乾 保存期限6個月 2027/1/5').expiry, '2027-01-05');
  assert.strictEqual(one('果醬 開封後冷藏保存7天').estimated, true);
  assert.strictEqual(one('餅乾 保存期限12月20日').expiry, '2026-12-20');
});

test('一行多組品名日期拆開;放冷凍', () => {
  const day = '2026-12-14';
  const got = t => HK.parseBulk(t, day).items.map(i => [i.name, i.quantity, i.expiry]);
  assert.deepStrictEqual(got('牛奶 12/20 雞蛋 12/30'), [['牛奶', 1, '2026-12-20'], ['雞蛋', 1, '2026-12-30']]);
  assert.deepStrictEqual(got('鮮奶x2 12月20日 吐司 12/18'), [['鮮奶', 2, '2026-12-20'], ['吐司', 1, '2026-12-18']]);
  assert.strictEqual(got('牛奶 製造 12/1 到期 12/20').length, 1);
  assert.notStrictEqual(got('鮮奶 12/20 冷藏 12/21').length, 2);
  const fish = HK.parseBulk('鮭魚 放冷凍', day).items[0];
  assert.deepStrictEqual([fish.name, fish.location], ['鮭魚', '冷凍']);
});

test('拍照辨識:只讀到製造日期和保存期限長度時推算到期日', () => {
  const r = HK.parseScan({ name: '泡麵', expiry: null, mfg: '2026-11-01', keep: '6個月' }, '2026-12-14');
  assert.deepStrictEqual([r.expiry, r.estimated, r.readDate], ['2027-05-01', false, true]);
  assert.strictEqual(HK.parseScan({ name: '泡麵', keep: '6個月' }, '2026-12-14').estimated, true);
  assert.match(HK.scanPrompt('2026-12-14'), /keep/);
});

test('一次新增：逗號隔開的數量、位置、日期併回前一樣', () => {
  const run = s => HK.parseBulk(s, '2026-12-15');
  const brief = r => r.items.map(i => [i.name, i.quantity, i.expiry, i.location]);
  assert.deepStrictEqual(brief(run('鮮奶\uff0c2瓶\uff0c冷藏\uff0c12/20到期')), [['鮮奶', 2, '2026-12-20', '冷藏']]);
  assert.deepStrictEqual(brief(run('鮮奶,有效期限 12/20')), [['鮮奶', 1, '2026-12-20', '冷藏']]);
  assert.deepStrictEqual(brief(run('鮮奶,12/20前喝完')), [['鮮奶', 1, '2026-12-20', '冷藏']]);
  assert.deepStrictEqual(brief(run('鮮奶,12/20,蛋,12/25')).map(x => [x[0], x[2]]), [['鮮奶', '2026-12-20'], ['蛋', '2026-12-25']]);
  // 不知道是誰的日期、同一樣有兩個日期：不猜，留給使用者改
  for (const s of ['鮮奶,蛋,12/20', '鮮奶 12/18,12/20']) {
    const r = run(s);
    assert.deepStrictEqual(r.skipped, ['12/20']);
    assert.ok(!r.items.some(i => /12/.test(i.name)));
  }
});

test('開頭的溫層詞、購物清單逗號隔開的數量與溫層，不會變成另一樣東西', () => {
  const bulk = s => HK.parseBulk(s, '2026-12-14').items.map(i => [i.name, i.quantity, i.location]);
  assert.deepStrictEqual(bulk('冷凍，雞胸肉 2包、鮮奶'), [['雞胸肉', 2, '冷凍'], ['鮮奶', 1, '冷凍']]);
  assert.deepStrictEqual(bulk('冷藏,鮮奶,2瓶\n吐司'), [['鮮奶', 2, '冷藏'], ['吐司', 1, '常溫']]);
  const shop = s => HK.parseShopInput(s).map(i => [i.name, i.quantity, i.location || '']);
  assert.deepStrictEqual(shop('冷藏,鮮奶'), [['鮮奶', 1, '']]);
  assert.deepStrictEqual(shop('鮮奶，2瓶，冷藏'), [['鮮奶', 2, '冷藏']]);
  assert.deepStrictEqual(shop('鮮奶,冷藏,兩瓶、蛋'), [['鮮奶', 2, '冷藏'], ['蛋', 1, '']]);
  assert.deepStrictEqual(shop('鮮奶 冷藏,x2'), [['鮮奶', 2, '冷藏']]);
  // 可能是要買的東西、或前面已經有數量：照舊各算一樣
  assert.deepStrictEqual(shop('冰箱、燈泡').map(x => x[0]), ['冰箱', '燈泡']);
  assert.deepStrictEqual(shop('鮮奶2瓶,3盒').length, 2);
  assert.deepStrictEqual(shop('維他命B12,2瓶'), [['維他命B12', 2, '']]);
});

test('一次新增:下個月幾號是下一個月的那天', () => {
  const read = (line, today = '2026-12-14') => HK.parseBulk(line, today).items.map(i => [i.name, i.expiry, !!i.estimated])[0];
  for (const [line, name, date] of [
    ['鮮奶 下個月5號', '鮮奶', '2027-01-05'], ['鮮奶 下月5日到期', '鮮奶', '2027-01-05'], ['鮮奶到下個月5號', '鮮奶', '2027-01-05'],
    ['鮮奶 效期 下個月 5號前', '鮮奶', '2027-01-05'], ['罐頭 下個月二十號', '罐頭', '2027-01-20'],
  ]) assert.deepStrictEqual(read(line), [name, date, false], line);
  assert.strictEqual(read('蛋 下個月5號', '2026-03-31')[1], '2026-04-05');
  assert.deepStrictEqual(HK.parseBulk('蛋 下個月31號', '2027-01-15').dateProblems, [{ raw: '蛋 下個月31號', why: 'day' }]);
  assert.strictEqual(read('鮮奶 下下個月5號')[2], true);
});

test('數量後面直接接溫層詞:分得出品名、數量、位置', () => {
  const bulk = line => HK.parseBulk(line, '2026-12-14').items.map(i => [i.name, i.quantity, i.location]);
  assert.deepStrictEqual(bulk('水餃2包冷凍'), [['水餃', 2, '冷凍']]);
  assert.deepStrictEqual(bulk('鮮奶兩瓶冷藏 12/20'), [['鮮奶', 2, '冷藏']]);
  assert.deepStrictEqual(bulk('水餃2包冷凍、鮮奶1瓶冰箱'), [['水餃', 2, '冷凍'], ['鮮奶', 1, '冷藏']]);
  assert.deepStrictEqual(HK.parseShopInput('水餃2包冷凍'), [{ name: '水餃', quantity: 2, location: '冷凍', placed: true }]);
  // 位置詞後面還有字是品名的一部分
  assert.strictEqual(HK.parseShopInput('2包冷凍食品')[0].location, undefined);
});

test('previewRows:一次新增的預覽列,含顏色分級與估算、已過期標示', () => {
  const r = HK.parseBulk('鮮奶 x2 12/17\n雞蛋\n優格 2026/12/1\n豆腐 昨天買', '2026-12-15', []);
  const rows = HK.previewRows(r.items, '2026-12-15');
  assert.deepEqual(rows[0], { title: '鮮奶 ×2', about: '冷藏・乳製品', date: '12/17 週四', note: '', level: 'urgent' });
  assert.equal(rows[1].note, '估算');
  assert.equal(rows[2].level, 'expired');
  assert.equal(rows[2].note, '已過期');
  assert.match(rows[3].about, /12\/14 購買/);
  assert.deepEqual(HK.previewRows([], '2026-12-15'), []);
});

test('數量 x2 後面接「明天」「週五」這類日期,不能被當成單位吃掉', () => {
  const day = t => HK.parseBulk(t, '2026-12-15', []).items.map(i => [i.name, i.quantity, i.expiry, i.estimated]);
  assert.deepEqual(day('鮮奶 x2 明天'), [['鮮奶', 2, '2026-12-16', false]]);
  assert.deepEqual(day('鮮奶x2 後天'), [['鮮奶', 2, '2026-12-17', false]]);
  assert.deepEqual(day('鮮奶 x2 週五'), [['鮮奶', 2, '2026-12-18', false]]);
  assert.deepEqual(day('鮮奶 x2 月底'), [['鮮奶', 2, '2026-12-31', false]]);
  assert.deepEqual(day('鮮奶 x2個').map(r => r.slice(0, 2)), [['鮮奶', 2]]);
  assert.deepEqual(HK.parseShopInput('鮮奶 x2個').map(r => [r.name, r.quantity]), [['鮮奶', 2]]);
});

test('一次新增:按掉的項目不加入,改其他行不影響,改到那一行就算新的', () => {
  const T = '2026-12-15';
  const a = HK.parseBulk('鮮奶\n雞蛋', T);
  const off = new Set([a.keys.get(a.items[0].id)]);
  const names = text => HK.keptItems(HK.parseBulk(text, T), off).map(i => i.name);
  assert.deepEqual(names('鮮奶\n雞蛋'), ['雞蛋']);
  assert.deepEqual(names('豆腐\n鮮奶 x2\n雞蛋'), ['豆腐', '雞蛋']);
  assert.deepEqual(names('鮮奶 12/20\n雞蛋'), ['鮮奶', '雞蛋']);
  const d = HK.readDraft(JSON.stringify({ text: '鮮奶', day: T, off: [...off, 3, null] }), T);
  assert.deepEqual(d.off, [...off]);
  assert.deepEqual(HK.readDraft(JSON.stringify({ text: '鮮奶', day: T }), T).off, []);
});

test('數量單位:杯、箱(優格3杯、鮮奶一箱);保溫杯、冰箱收納盒不受影響', () => {
  const one = s => { const r = HK.parseBulk(s, T).items; return r.map(i => [i.name, i.quantity]); };
  assert.deepEqual(one('優格3杯 12/20'), [['優格', 3]]);
  assert.deepEqual(one('優格 3杯 下週三到期'), [['優格', 3]]);
  assert.deepEqual(one('優格兩杯'), [['優格', 2]]);
  assert.deepEqual(one('3杯優格'), [['優格', 3]]);
  assert.deepEqual(one('鮮奶一箱 冷藏'), [['鮮奶', 1]]);
  assert.deepEqual(one('優格3杯 蛋一盒'), [['優格', 3], ['蛋', 1]]);
  assert.deepEqual(one('保溫杯'), [['保溫杯', 1]]);
  assert.deepEqual(one('冰箱收納盒'), [['冰箱收納盒', 1]]);
  assert.deepEqual(HK.parseShopInput('優格3杯、鮮奶一箱').map(x => [x.name, x.quantity]), [['優格', 3], ['鮮奶', 1]]);
});
