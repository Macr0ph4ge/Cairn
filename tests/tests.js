// Checks for the parts where a mistake would show the wrong money. Run tests/server.mjs and
// open http://localhost:8420/tests/index.html. They use their own database, not your records.

import { csvCell, makeBackup, readBackup, toCsv } from '/js/backup.js';
import { evaluate, press } from '/js/calc.js';
import { niceTicks } from '/js/charts.js';
import { cloudState, moveIn, signOut, sync, whenRepeatsAdded } from '/js/cloud.js';
import {
  addDays, addMonths, contains, daysBetween, monthKeyOf, monthPeriod, monthsOf, periodNamed, periodOf, shiftPeriod, today, weekPeriod,
  yearPeriod,
} from '/js/dates.js';
import { HUES, sampleData, STARTER_SET, starterAccounts, starterCategories, starterSettings } from '/js/defaults.js';
import { CATEGORY_ICONS } from '/js/icons.js';
import {
  accountKind, accountName, buildEntries, categoryName, dressCategory, guessLayout, matchAccount, matchCategory, namesIn, readAmount,
  readDate, readRows,
} from '/js/importer.js';
import { decimals, money, setCurrency, setMasked, toUnits, typedFrom } from '/js/money.js';
import { collectDue, following } from '/js/repeats.js';
import * as store from '/js/store.js';
import { FileProblem, fromSerial, readPasted, readTables } from '/js/table.js';
import { route, ui } from '/js/ui.js';
import { budgetsView } from '/js/views/budgets.js';
import { homeView } from '/js/views/home.js';
import { categoryView, entriesView, insightsView } from '/js/views/insights.js';
import { repeatsView } from '/js/views/settings.js';
import { pack } from '/js/wall.js';

const tests = [];
const test = (name, run) => tests.push({ name, run });
const show = (value) => JSON.stringify(value);
function same(actual, expected, what = '') {
  if (show(actual) !== show(expected)) throw new Error(`${what} expected ${show(expected)} but got ${show(actual)}`);
}
function refuses(run, pattern) {
  try { run(); } catch (error) {
    if (pattern.test(error.message)) return;
    throw new Error(`wrong message: ${error.message}`);
  }
  throw new Error('expected this to be refused');
}
const type = (keys, places = 2) => keys.split(' ').reduce((typed, key) => press(typed, key, places), '');

/* ---- Calculator --------------------------------------------------------------------- */

test('calculator: × and ÷ come before + and −', () => {
  same(evaluate('12.50+8×2'), 28.5);
  same(evaluate('100−30÷4'), 92.5);
  same(evaluate('2×3×4−1'), 23);
  same(evaluate('9÷3÷3'), 1);
});
test('calculator: unfinished and impossible sums', () => {
  same(evaluate(''), null);
  same(evaluate('5+'), 5);
  same(evaluate('5÷0'), null);
  same(evaluate('7'), 7);
});
test('calculator: tenths add up exactly once stored', () => {
  setCurrency('MYR');
  same(toUnits(evaluate('0.1+0.2')), 300);
  same(toUnits(evaluate('1.10×3')), 3300);
  same(toUnits(evaluate('10÷3')), 3330, 'rounds to the sen');
});
test('keypad: decimals follow the currency', () => {
  same(type('1 2 . 5 0 9'), '12.50', 'third decimal ignored');
  same(type('1 . 2 . 3'), '1.23', 'second point ignored');
  same(type('1 2 . 5', 0), '125', 'no decimals for yen');
  same(type('1 . 2 3 4 5', 3), '1.234');
  same(type('4 0 × 1 . 0 8 2 5'), '40×1.0825', 'rates may be longer');
});
test('keypad: zeros, operators and delete', () => {
  same(type('0 0 5'), '5');
  same(type('.'), '0.');
  same(type('+ 5'), '5', 'no leading operator');
  same(type('5 + −'), '5−', 'operator replaced');
  same(type('5 . +'), '5+', 'loose point dropped');
  same(type('5 + 3 back back'), '5');
  same(type('back'), '');
  same(type('1 2 3 4 5 6 7 8 9 0 1'), '1234567890', 'ten digits at most');
});

/* ---- Money ---------------------------------------------------------------------------- */

test('money: each currency keeps its own decimals', () => {
  for (const [code, places] of [['MYR', 2], ['JPY', 0], ['KWD', 3], ['USD', 2]]) same(decimals(code), places, code);
  setCurrency('KWD');
  same(toUnits(1.2345), 1235);
  setCurrency('JPY');
  same(toUnits(120.6), 121000);
  setCurrency('MYR');
});
test('money: signs and masking', () => {
  same(money(-12500, { symbol: false }), '−12.50');
  same(money(12500, { symbol: false, sign: 'both' }), '+12.50');
  same(money(-12500, { symbol: false, sign: 'none' }), '12.50');
  same(money(0, { symbol: false, sign: 'both' }), '0.00');
  setMasked(true);
  same(money(-12500), '−•••');
  setMasked(false);
});
test('money: an amount survives going back to the keypad', () => {
  same(typedFrom(12500), '12.50');
  same(typedFrom(12000), '12');
  same(typedFrom(100000), '100', 'whole hundreds keep their zeros');
  same(typedFrom(0), '');
});

/* ---- Dates ------------------------------------------------------------------------------ */

test('dates: arithmetic across months, years and leap days', () => {
  same(addDays('2026-12-31', 1), '2027-01-01');
  same(addDays('2028-02-28', 1), '2028-02-29');
  same(daysBetween('2026-12-29', '2027-01-03'), 5);
  same(addMonths('2026-12', 1), '2027-01');
  same(addMonths('2026-01', -1), '2025-12');
  same(addMonths('2026-05', -17), '2024-12');
});
test('dates: today matches this device’s calendar', () => {
  const now = new Date();
  same(Number(today().slice(8)), now.getDate());
  same(Number(today().slice(5, 7)), now.getMonth() + 1);
});
test('dates: a calendar month', () => {
  same(monthPeriod('2026-02', 1), { kind: 'month', key: '2026-02', from: '2026-02-01', to: '2026-02-28' });
});
test('dates: a month that starts on payday', () => {
  same(monthPeriod('2027-01', 25), { kind: 'month', key: '2027-01', from: '2026-12-25', to: '2027-01-24' });
  same(monthKeyOf('2026-12-29', 25), '2027-01');
  same(monthKeyOf('2026-12-24', 25), '2026-12');
  same(monthPeriod('2026-12', 10), { kind: 'month', key: '2026-12', from: '2026-12-10', to: '2027-01-09' });
  same(monthKeyOf('2026-12-05', 10), '2026-11');
});
test('dates: every day belongs to exactly one month, whatever day it starts', () => {
  for (let start = 1; start <= 28; start++) {
    let previous = null;
    for (let day = '2027-11-01'; day < '2028-04-01'; day = addDays(day, 1)) {
      const key = monthKeyOf(day, start);
      if (!contains(monthPeriod(key, start), day)) throw new Error(`${day} is outside ${key} (start ${start})`);
      if (previous && key !== previous && key !== addMonths(previous, 1)) throw new Error(`gap at ${day} (start ${start})`);
      previous = key;
    }
  }
});
test('dates: weeks and years', () => {
  same(weekPeriod('2026-12-29', 1).from, '2026-12-28', 'Tuesday, week from Monday');
  same(weekPeriod('2026-12-27', 0).from, '2026-12-27', 'Sunday, week from Sunday');
  same(weekPeriod('2026-12-27', 1).from, '2026-12-21', 'Sunday, week from Monday');
  same(yearPeriod(2026, 1), { kind: 'year', key: '2026', from: '2026-01-01', to: '2026-12-31' });
  const config = { monthStart: 25, weekStart: 1 };
  same(periodOf('year', '2026-12-29', config).key, '2027', 'payday year');
  same(shiftPeriod(periodOf('month', '2026-12-29', config), -1, config).key, '2026-12');
});
test('dates: a key leads back to the same week, month or year', () => {
  const config = { monthStart: 25, weekStart: 1 };
  for (const kind of ['week', 'month', 'year']) {
    const period = periodOf(kind, '2026-12-29', config);
    same(periodNamed(period.key, config), period, kind);
  }
  same(periodNamed('2026-12-31', config).key, '2026-12-28', 'any day of the week will do');
  const year = periodNamed('2027', config);
  const months = monthsOf(year, 25);
  same([months.length, months[0].from, months.at(-1).to], [12, year.from, year.to]);
});

/* ---- Repeats ------------------------------------------------------------------------------ */

test('repeats: the 31st comes back after short months', () => {
  const days = [];
  let day = '2027-12-31';
  for (let i = 0; i < 4; i++) { days.push(day); day = following(day, 'month', 31); }
  same(days, ['2027-12-31', '2028-01-31', '2028-02-29', '2028-03-31']);
});
test('repeats: weeks, quarters and leap years', () => {
  same(following('2026-12-29', 'week'), '2027-01-05');
  same(following('2026-12-29', 'fortnight'), '2027-01-12');
  same(following('2026-11-30', 'quarter', 30), '2027-02-28');
  same(following('2028-02-29', 'year', 29), '2029-02-28');
});
test('repeats: catching up after time away, without doubling', () => {
  const rule = { id: 'r', type: 'expense', units: 1000, categoryId: 'home', accountId: 'bank', every: 'month', anchor: 1, next: '2026-10-01' };
  const { entries, repeat } = collectDue(rule, '2026-12-29');
  same(entries.map((e) => e.date), ['2026-10-01', '2026-11-01', '2026-12-01']);
  same(repeat.next, '2027-01-01');
  same(collectDue(repeat, '2026-12-29').entries.length, 0);
  same(entries[0].id, 'r@2026-10-01');
});

/* ---- Records -------------------------------------------------------------------------------- */

const entry = (id, fields) => ({
  id, type: 'expense', units: 10000, accountId: 'bank', categoryId: 'groceries', note: '', date: '2026-12-10', createdAt: 1, updatedAt: 1, ...fields,
});
const basics = (extra) => ({
  settings: [starterSettings('MYR')], accounts: starterAccounts(), categories: starterCategories(), ...extra,
});

test('records: balances, totals and transfers', async () => {
  await store.replaceEverything(basics({
    accounts: starterAccounts().map((a) => (a.id === 'bank' ? { ...a, opening: 100000 } : a)),
    entries: [
      entry('a', { units: 30000 }),
      entry('b', { type: 'income', units: 50000, categoryId: 'salary' }),
      entry('c', { type: 'transfer', units: 20000, categoryId: undefined, toAccountId: 'cash' }),
      entry('d', { units: 5000, accountId: 'cash', categoryId: 'coffee' }),
      entry('e', { units: 7000, date: '2099-01-01' }),
    ],
  }));
  same(store.balance('bank', '2026-12-31'), 100000, 'bank');
  same(store.balance('cash', '2026-12-31'), 15000, 'cash');
  same(store.worthOn(['2026-12-09', '2026-12-31']), [100000, 115000], 'net worth ignores transfers');
  const month = store.entriesIn(monthPeriod('2026-12'));
  same(store.totals(month), { spent: 35000, received: 50000, kept: 15000 });
  same(store.byCategory(month, 'expense').map((g) => [g.category.id, g.units]), [['groceries', 30000], ['coffee', 5000]]);
});
test('records: a save that fails changes nothing on screen', async () => {
  const before = store.entries().length;
  let failed = false;
  try { await store.commit([store.put('entries', entry('ok', {})), store.put('entries', { units: 1 })]); } catch { failed = true; }
  same([failed, store.entries().length], [true, before]);
});
test('records: changes are still there after reopening', async () => {
  await store.commit([store.put('entries', entry('kept', { note: 'Still here' }))]);
  await store.openStore('cairn-tests');
  same(store.entries().find((e) => e.id === 'kept')?.note, 'Still here');
});
test('records: deleting a category refiles its entries', async () => {
  await store.commit([store.put('budgets', { id: 'groceries', units: 1000 })]);
  await store.removeCategory('groceries', 'other');
  same(store.entries().filter((e) => e.categoryId === 'groceries').length, 0);
  same(store.entries().find((e) => e.id === 'a').categoryId, 'other');
  same(store.budget('groceries'), undefined);
});
test('records: net worth is always the accounts added together', async () => {
  await store.replaceEverything(sampleData('2026-12-29', 'MYR'));
  const days = Array.from({ length: 30 }, (_, i) => addDays('2026-06-20', i * 7));
  same(store.worthOn(days), days.map((day) => store.accounts().reduce((sum, a) => sum + store.balance(a.id, day), 0)));
});
test('records: each list is worked out again when it changes, and only then', async () => {
  await store.replaceEverything(basics({
    entries: [entry('shop', {}), entry('move', { type: 'transfer', categoryId: undefined, toAccountId: 'cash' })],
  }));
  const lists = ['accounts', 'openAccounts', 'budgets', 'repeats', 'entries'];
  const renewed = async (...changes) => {
    const before = lists.map((name) => store[name]());
    await store.commit(changes);
    return lists.filter((name, i) => store[name]() !== before[i]);
  };
  same(await renewed(store.deviceChange({ masked: false })), [], 'only how it looks');
  same(await renewed(store.put('entries', entry('tea', {}))), ['entries']);
  same(await renewed(store.put('budgets', { id: 'total', units: 5000 })), ['budgets']);
  same(await renewed(store.put('accounts', { ...store.account('cash'), archived: true })), ['accounts', 'openAccounts']);
  same(await renewed(store.del('categories', 'pets')), ['repeats', 'entries'], 'some may have been filed there');
  same(await renewed(store.put('settings', { ...store.settings(), useAccounts: false })), ['repeats', 'entries'], 'moves go out of sight');
  same([store.entries().map((e) => e.id).sort(), store.openAccounts().length, store.budgets().length], [['shop', 'tea'], 2, 1]);
});
test('categories: every starter has its own id, a picture and a colour', () => {
  const all = starterCategories();
  same(new Set(all.map((c) => c.id)).size, all.length);
  same(all.filter((c) => !(c.icon in CATEGORY_ICONS) || !(c.hue in HUES) || c.name.length > 24), []);
  same(['expense', 'income'].map((t) => all.filter((c) => c.type === t).at(-1).name), ['Other', 'Other']);
});
test('categories: older records get the new ones once, and keep what you changed', async () => {
  const late = new Set(starterCategories(1).map((c) => c.id));
  const { starterSet, ...older } = starterSettings('MYR'); // records from before had no such mark
  await store.replaceEverything(basics({
    settings: [older],
    categories: [
      { id: 'own', type: 'expense', name: 'Tea', icon: 'cup', hue: 'lime', order: -1 },
      { id: 'mine', type: 'expense', name: 'kids', icon: 'star', hue: 'pink', order: 5.5 },
      ...starterCategories().filter((c) => !late.has(c.id) && c.id !== 'travel') // Travel was deleted
        .map((c) => (c.id === 'fun' ? { ...c, name: 'Play', hue: 'sky' } : c)),
    ],
  }));
  const before = store.categoriesOf('expense').map((c) => c.id);
  await store.addNewStarters();
  const after = store.categoriesOf('expense').map((c) => c.id);
  same(after.filter((id) => !late.has(id)), before, 'your own order');
  same([after[0], after.at(-1), after.length - before.length], ['own', 'other', starterCategories(1).filter((c) => c.type === 'expense').length - 1]);
  same([store.category('kids'), store.category('mine').name], [undefined, 'kids'], 'no second one with a name you already use');
  same([store.category('fun').name, store.category('fun').hue, store.category('travel'), store.category('pets').name], ['Play', 'sky', undefined, 'Pets']);

  await store.removeCategory('pets', 'other');
  await store.addNewStarters();
  same([store.category('pets'), store.settings().starterSet], [undefined, STARTER_SET], 'one you delete stays deleted');
});
test('budgets: states', () => {
  const past = monthPeriod('2020-01');
  same(store.budgetStatus(1000, 1001, past).state, 'over');
  same(store.budgetStatus(1000, 1000, past).state, 'ok', 'exactly on budget is fine');
  same(store.budgetStatus(1000, 400, past).left, 600);
});

/* ---- Insights ---------------------------------------------------------------------------------------- */

const draw = (view) => {
  const screen = document.createElement('div');
  screen.append(...[view].flat(Infinity).filter(Boolean));
  return screen;
};
const texts = (screen, selector) => [...screen.querySelectorAll(selector)].map((el) => el.textContent);
const figures = (text) => text.replace(/[^\d.]/g, '');
const sorter = (screen) => screen.querySelector('[aria-label="Sort entries"]');

test('insights: what opens has the period and the total that were tapped', async () => {
  await store.replaceEverything(sampleData(today(), 'MYR'));
  const opened = (view, args) => figures(draw(view(...args)).querySelector('.figure').textContent);
  let tapped = 0;
  for (const [monthStart, ago] of [[1, 0], [1, 45], [25, 0]]) {
    await store.saveSettings({ monthStart });
    for (const type of ['expense', 'income']) {
      for (const span of ['week', 'month', 'year']) {
        Object.assign(ui, { type, span, day: ago ? addDays(today(), -ago) : null });
        const insights = draw(insightsView());
        for (const gauge of insights.querySelectorAll('.gauge')) {
          gauge.click();
          const [screen, ...args] = route();
          same([screen, opened(categoryView, args)], ['category', figures(gauge.querySelector('.gauge-value').textContent)], `${type}, ${span}, ${args}`);
          tapped += 1;
        }
        const all = insights.querySelector('.heading a');
        if (all) same(opened(entriesView, all.hash.split('/').slice(2)), figures(insights.querySelector('.figure').textContent), all.hash);
      }
    }
  }
  if (tapped < 30) throw new Error(`only ${tapped} categories to tap`);
  Object.assign(ui, { type: 'expense', span: 'month', day: null });
});
test('insights: a category’s entries can be sorted, and added up by note', async () => {
  const meal = (id, date, note, units, more) => entry(id, { date, note, units, categoryId: 'eating-out', ...more });
  await store.replaceEverything(basics({
    entries: [
      meal('a', '2026-03-02', 'Lunch', 12000), meal('b', '2026-03-05', '', 30000), meal('c', '2026-03-05', 'Dinner', 45500, { createdAt: 2 }),
      meal('d', '2026-03-20', 'lunch ', 8000), meal('e', '2026-04-01', '', 99000), entry('f', { date: '2026-03-09', units: 500000 }),
    ],
  }));
  const march = draw(categoryView('eating-out', '2026-03'));
  const sorted = (order) => {
    sorter(march).value = order;
    sorter(march).dispatchEvent(new Event('change'));
    return texts(march, '.row:not(.part) .row-amount').map(figures);
  };
  same(texts(march, '.heading h2')[0], '4 entries');
  same(sorted('newest'), ['8.00', '45.50', '30.00', '12.00']);
  same(sorted('oldest'), ['12.00', '30.00', '45.50', '8.00']);
  same(sorted('lowest'), ['8.00', '12.00', '30.00', '45.50']);
  same(sorted('highest'), ['45.50', '30.00', '12.00', '8.00']);
  same(sorter(draw(categoryView('groceries', '2026-03'))).value, 'highest', 'the next category keeps that order');
  same(sorted('notes'), ['45.50', '30.00', '20.00'], 'capitals and spaces don’t matter');
  same(texts(march, '.part .row-amount'), ['8.00', '12.00'], 'what the two lunches were');
  const plain = sorter(draw(categoryView('groceries', '2026-03')));
  same([plain.value, plain.options.length], ['newest', 4], 'nothing to add up without notes');
  ui.order = 'newest';
  same(draw(categoryView('eating-out', '2026-04')).querySelector('.headline-note').textContent.replace(/\s/g, ' ').replace(' 2026', ''), 'RM 3.50 more than in March.');
});
test('insights: entries dated ahead count, but aren’t compared with days that have been', async () => {
  const monthStart = Math.min(Number(today().slice(8)), 28); // so that tomorrow is in the same one
  const before = shiftPeriod(periodOf('month', today(), { monthStart }), -1, { monthStart });
  await store.replaceEverything(basics({
    settings: [{ ...starterSettings('MYR'), monthStart }],
    entries: [entry('now', { date: today() }), entry('soon', { date: addDays(today(), 1), units: 5000 }), entry('then', { date: before.from, units: 4000 })],
  }));
  const screen = draw(categoryView('groceries'));
  same(figures(screen.querySelector('.figure').textContent), '15.00');
  const note = screen.querySelector('.headline-note').textContent.replace(/\s/g, ' ');
  if (!/^RM 6\.00 more than by this point in .+\. RM 5\.00 is dated after today\.$/.test(note)) throw new Error(note);
});

/* ---- With accounts turned off ---------------------------------------------------------------------- */

const withMoves = () => basics({
  entries: [
    entry('shop', {}), entry('pay', { type: 'income', units: 50000, categoryId: 'salary', createdAt: 2 }),
    entry('move', { type: 'transfer', units: 20000, categoryId: undefined, toAccountId: 'cash' }),
  ],
  repeats: ['expense', 'transfer'].map((type) => ({
    id: type, type, units: 1000, accountId: 'bank', note: '', every: 'month', anchor: 1, next: '2026-12-01', ...(type === 'transfer' ? { toAccountId: 'cash' } : { categoryId: 'rent' }),
  })),
});

test('accounts off: moves go out of sight, totals stay the same, and it can all be undone', async () => {
  await store.replaceEverything(withMoves());
  const month = monthPeriod('2026-12');
  const sums = store.totals(store.entriesIn(month));
  await store.saveSettings({ useAccounts: false });
  same([store.entries().map((e) => e.id).sort(), store.repeats().map((r) => r.id)], [['pay', 'shop'], ['expense']]);
  same(store.totals(store.entriesIn(month)), sums);
  same([store.snapshot().entries.length, store.snapshot().repeats.length], [3, 2], 'still kept');
  await store.saveSettings({ useAccounts: true });
  same([store.entries().length, store.repeats().length, store.balance('cash', '2026-12-31')], [3, 2, 20000]);
});
test('accounts off: repeating moves carry on quietly', async () => {
  await store.replaceEverything(withMoves());
  await store.saveSettings({ useAccounts: false });
  const due = store.snapshot().repeats.reduce((n, rule) => n + collectDue(rule, today()).entries.length, 0);
  same(await store.postDue(), due / 2, 'only what can be seen is announced');
  same(store.snapshot().entries.length, 3 + due);
});
test('accounts off: spreadsheets leave them out, and backups remember', async () => {
  await store.replaceEverything(withMoves());
  await store.saveSettings({ useAccounts: false });
  same(toCsv(), '\uFEFFDate,Type,Amount,Currency,Category,Note\r\n2026-12-10,Spent,-10.00,MYR,Groceries,\r\n2026-12-10,Received,50.00,MYR,Salary,\r\n');
  const { data } = readBackup(makeBackup());
  same([data.settings[0].useAccounts, data.entries.length], [false, 3]);
  same('useAccounts' in readBackup(JSON.stringify({ app: 'cairn', format: 1, ...basics({ entries: [] }) })).data.settings[0], false);
});

/* ---- Signing in and out ------------------------------------------------------------------------------ */

const SAM = { id: 1, name: 'Sam', owner: true };
const MEI = { id: 2, name: 'Mei', owner: false };
const saved = (kind, body, changed = 5) => ({ kind, id: body.id, changed, body });
const deleted = (kind, id) => ({ kind, id, changed: 5, body: null });
const theirs = (person, records = []) => ({ key: person.name, me: person, cursor: 0, records });

/** Stands in for the server while `run` runs. `answer` gets what was sent, and can take its time. */
async function withServer(answer, run) {
  const real = window.fetch;
  window.fetch = async (url, { body, headers, keepalive }) => {
    if (keepalive && new Blob([body]).size > 65_536) throw new TypeError('Failed to fetch'); // as every browser does
    const sent = JSON.parse(body);
    const reply = { records: [], cursor: sent.since, more: false, me: SAM, ...(await answer(sent, headers.Authorization.slice(7))) };
    return new Response(JSON.stringify(reply), { status: reply.error ? 401 : 200, headers: { 'Content-Type': 'application/json' } });
  };
  try { await run(); } finally {
    await signOut();
    window.fetch = real;
  }
}
const here = () => store.snapshot().entries.map((e) => e.id).sort();

test('signing out: an answer that comes too late is thrown away', async () => {
  let release;
  let asked;
  let hold = false;
  await store.replaceEverything(basics({ entries: [entry('sams', {})] }));
  await withServer(async () => {
    if (!hold) return {};
    asked();
    await new Promise((done) => { release = done; });
    return { records: [saved('entries', entry('late', {}))] };
  }, async () => {
    await moveIn(theirs(SAM));
    hold = true;
    const waitingForIt = new Promise((done) => { asked = done; });
    const trip = sync();
    await waitingForIt;
    await signOut({ clear: true });
    release();
    await trip;
    same([here(), store.settings(), cloudState().on, cloudState().problem], [[], undefined, false, null]);
    await store.openStore('cairn-tests');
    same([here(), store.waiting().length], [[], 0], 'nor is anything left in the phone’s storage');
  });
});
test('syncing: an answer meant for someone else is thrown away', async () => {
  await store.replaceEverything(basics({ entries: [entry('sams', {})] }));
  await withServer(() => ({ me: MEI, records: [saved('entries', entry('meis', {}))] }), async () => {
    await moveIn(theirs(SAM));
    same([here(), cloudState().me], [['sams'], SAM]);
  });
});
test('signing in: someone else’s records can be left out completely', async () => {
  await store.replaceEverything(basics({ entries: [entry('sams', {})], budgets: [{ id: 'total', units: 5 }] }));
  await store.saveDevice({ theme: 'garnet', masked: true, lastAccountId: 'cash', backedUpAt: 7 });
  const sent = [];
  await withServer(({ changes }) => { sent.push(...changes); return { me: MEI }; }, async () => {
    await moveIn(theirs(MEI, [saved('settings', starterSettings('SGD')), saved('entries', entry('meis', {})), { kind: 'entries', id: 'gone', changed: 5, body: null }]), { keep: false });
    same([here(), store.settings().currency, store.budgets(), store.accounts()], [['meis'], 'SGD', [], []]);
    same([store.device().theme, store.device().masked, store.device().lastAccountId, store.device().backedUpAt], ['garnet', false, 'bank', null], 'only the look stays');
    same([sent.filter((c) => c.id === 'sams'), cloudState().me], [[], MEI]);
  });
});
test('signing in: records already here can be added, without the last person’s unsent changes', async () => {
  await store.replaceEverything(basics({ entries: [entry('mine', {}), entry('both', { note: 'here', updatedAt: 9 })] }));
  let sent = [];
  await withServer((what, key) => { sent.push(...what.changes); return key === 'Sam' ? { error: 'password' } : { me: MEI }; }, async () => {
    await moveIn(theirs(SAM));
    await store.removeCategory('pets', 'other'); // Sam's phone never got to send this
    sent = [];
    await moveIn(theirs(MEI, [saved('categories', { ...store.category('coffee'), name: 'Tea' }), saved('entries', entry('both', { note: 'there', updatedAt: 3 }))]));
    same([here(), store.category('coffee').name, store.entries().find((e) => e.id === 'both').note], [['both', 'mine'], 'Tea', 'here'], 'the later edit wins');
    same(sent.filter((c) => c.kind === 'entries').map((c) => c.id).sort(), ['both', 'mine']);
    same(sent.filter((c) => c.body === null), [], 'nothing of theirs is deleted');
  });
});
test('signing in again: what was deleted in the meantime stays deleted', async () => {
  await store.replaceEverything(basics({ entries: [entry('a', {}), entry('b', {})] }));
  let refuse = false;
  const sent = [];
  await withServer(({ changes }) => { if (refuse) return { error: 'password' }; sent.push(...changes); return {}; }, async () => {
    await moveIn(theirs(SAM));
    refuse = true;
    await store.commit([store.del('entries', 'a')]);
    await sync();
    same([cloudState().problem, cloudState().waiting], ['password', 1]);
    refuse = false;
    sent.length = 0;
    await moveIn(theirs(SAM, [saved('entries', entry('a', {})), saved('entries', entry('b', {}))]));
    same([here(), cloudState().problem], [['b'], null]);
    same(sent.filter((c) => c.kind === 'entries').map((c) => [c.id, c.body]), [['a', null]]);
  });
});
test('signing in: what was filed under a category deleted elsewhere counts as Other', async () => {
  const rule = { id: 'food', type: 'expense', units: 1000, categoryId: 'pets', accountId: 'bank', note: '', every: 'month', anchor: 1, next: '2099-01-01' };
  await store.replaceEverything(basics({
    entries: [entry('vet', { date: today(), categoryId: 'pets' }), entry('bag', { date: today(), categoryId: 'other' })], repeats: [rule],
  }));
  await withServer(() => ({}), async () => {
    await moveIn(theirs(SAM, [deleted('categories', 'pets')]));
    same(store.byCategory(store.entries(), 'expense').map((g) => [g.category.name, g.count]), [['Other', 2]]);
    same(store.repeats().map((r) => r.categoryId), ['other']);
    for (const view of [homeView, insightsView, budgetsView, repeatsView, () => categoryView('other')]) view(); // these left the screen blank
    same(store.snapshot().entries.find((e) => e.id === 'vet').categoryId, 'pets', 'what’s saved stays as it was');
    await store.writeQuietly([store.put('categories', starterCategories().find((c) => c.id === 'pets'))]);
    same(store.entries().find((e) => e.id === 'vet').categoryId, 'pets', 'so it’s back if the category is');
  });
});
test('signing in: an account deleted elsewhere comes back closed if something here is in it', async () => {
  await store.replaceEverything(basics({
    entries: [entry('pay', { type: 'transfer', categoryId: undefined, toAccountId: 'card' })],
    repeats: [{ id: 'gym', type: 'expense', units: 1000, categoryId: 'fitness', accountId: 'cash', note: '', every: 'month', anchor: 1, next: '2099-01-01' }],
  }));
  const sent = [];
  const later = Date.now() + 600_000; // deleted ten minutes ago, going by a phone whose clock is well ahead of this one
  await withServer(({ changes }) => { sent.push(...changes); return {}; }, async () => {
    await moveIn(theirs(SAM, ['cash', 'card'].map((id) => ({ ...deleted('accounts', id), changed: later }))));
    same(store.accounts().map((a) => [a.name, a.archived === true]), [['Cash', true], ['Bank account', false], ['Credit card', true]]);
    same(store.worthOn([today()]), [store.accounts().reduce((sum, a) => sum + store.balance(a.id), 0)]);
    const back = sent.filter((c) => c.kind === 'accounts' && c.body?.archived);
    same(back.map((c) => c.id), ['cash', 'card'], 'and on their other devices');
    same(back.every((c) => c.changed >= later), true, 'where it has to count as later than the deletion');
  });
});
test('syncing: an account deleted elsewhere is gone for good if nothing is in it at the end', async () => {
  await store.replaceEverything(basics({ entries: [entry('stays', { accountId: 'card' }), entry('goes', { accountId: 'cash' })] }));
  const parts = [];
  await withServer(() => parts.shift() ?? {}, async () => {
    await moveIn(theirs(SAM));
    // So much news that it comes in two parts. Halfway through, both accounts still have something in them.
    parts.push({ records: [deleted('accounts', 'card'), deleted('accounts', 'cash')], more: true }, { records: [deleted('entries', 'goes')] });
    await sync();
    same([store.accounts().map((a) => [a.id, a.archived === true]), here()], [[['bank', false], ['card', true]], ['stays']]);
  });
});
test('repeats: an account that hasn’t arrived yet is unknown, not “undefined”', async () => {
  await store.replaceEverything(withMoves());
  await store.writeQuietly([store.del('accounts', 'bank')]);
  const words = [repeatsView()].flat(Infinity).map((el) => el.textContent).join(' ');
  same([words.includes('Unknown'), words.includes('undefined')], [true, false]);
});
const bill = (id, units, next = today()) => ({ id, type: 'expense', units, categoryId: 'utilities', accountId: 'bank', note: '', every: 'month', anchor: Number(next.slice(8)), next });
test('repeats: with cloud storage on, they wait for news from other devices', async () => {
  const day = today();
  const old = [bill('power', 95000), bill('gym', 80000), bill('rent', 900000)];
  let reply = {};
  let added;
  whenRepeatsAdded((count) => { added = count; });
  await store.replaceEverything(basics());
  await withServer(() => reply, async () => {
    await moveIn(theirs(SAM));
    await store.writeQuietly(old.map((rule) => store.put('repeats', rule))); // as they were when this phone was last open
    same([await store.postDue(), here()], [0, []], 'an old copy adds nothing');
    reply = { error: 'database' };
    await sync();
    same(here(), [], 'nor if it can’t be checked');
    same(store.comingUp().map((rule) => rule.id), ['power', 'gym', 'rent'], 'until then they’re shown as coming up');
    same([repeatsView()].flat(Infinity).map((el) => el.textContent).join(' ').match(/Due today/g)?.length, 3);

    // In the meantime another device added the power bill and corrected it, and stopped the gym.
    reply = { records: [saved('entries', entry(`power@${day}`, { units: 134500, date: day })), saved('repeats', collectDue(old[0], day).repeat), deleted('repeats', 'gym')] };
    await sync();
    same(store.entries().map((e) => [e.id, e.units]).sort(), [[`power@${day}`, 134500], [`rent@${day}`, 900000]]);
    same([added, store.comingUp()], [1, []]);
  });
});
test('repeats: one that was just saved here doesn’t wait, but the others still do', async () => {
  const [day, before] = [today(), addDays(today(), -7)];
  await store.replaceEverything(basics());
  await withServer(() => ({}), async () => {
    await moveIn(theirs(SAM));
    await store.writeQuietly([store.put('repeats', bill('old', 1000))]);
    await store.commit([store.put('repeats', { ...bill('new', 2000, before), every: 'week' })]);
    same([await store.postDue({ saved: 'new' }), here()], [2, [`new@${before}`, `new@${day}`].sort()]);
  });
});
test('repeats: an entry that’s here already isn’t replaced, as it may have been corrected', async () => {
  const [day, id] = [today(), `power@${today()}`];
  await store.replaceEverything(basics({ repeats: [bill('power', 95000)], entries: [entry(id, { units: 134500, date: day })] }));
  same([await store.postDue(), store.entries().map((e) => e.units), store.repeats()[0].next > day], [0, [134500], true]);
});
test('syncing: a batch of long Chinese notes gets through', async () => {
  await store.replaceEverything(basics());
  await withServer(() => ({}), async () => {
    await moveIn(theirs(SAM));
    // Fewer than 60,000 characters, but more than 64 KB, which is what browsers go by
    await store.commit(Array.from({ length: 220 }, (_, i) => store.put('entries', entry(`n${i}`, { note: '和同事在老地方吃午饭'.repeat(4) }))));
    await sync();
    same([cloudState().offline, cloudState().waiting], [false, 0]);
  });
});

/* ---- Backups ----------------------------------------------------------------------------------- */

test('backup: a full round trip gives back the same records', async () => {
  await store.replaceEverything(sampleData('2026-12-29', 'MYR'));
  const before = store.snapshot();
  const { data, skipped } = readBackup(makeBackup());
  await store.replaceEverything(data);
  const after = store.snapshot();
  same(skipped, 0);
  same(after.entries.length, before.entries.length);
  const sorted = (rows) => rows.map((r) => Object.fromEntries(Object.entries(r).sort())).sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const table of ['entries', 'budgets', 'repeats']) same(sorted(after[table]), sorted(before[table]), table);
  same(store.worthOn(['2026-12-29']).length, 1);
  same(store.settings().starterSet, STARTER_SET, 'so nothing deleted comes back');
});
test('backup: refuses files that aren’t backups', () => {
  refuses(() => readBackup('not json'), /isn’t a Cairn backup/);
  refuses(() => readBackup('{"app":"other","entries":[]}'), /isn’t a Cairn backup/);
  refuses(() => readBackup('{"app":"cairn","format":99,"entries":[]}'), /newer version/);
  refuses(() => readBackup('{"app":"cairn","format":1,"entries":[],"accounts":[]}'), /no accounts/);
});
test('backup: leaves out damaged entries and repairs the rest', () => {
  const file = {
    app: 'cairn', format: 1, savedAt: '2026-12-01T00:00:00Z', ...basics({}),
    entries: [
      entry('good', {}),
      entry('nan', { units: 'lots' }), entry('minus', { units: -5 }), entry('fraction', { units: 1.5 }),
      entry('day', { date: '2026-02-31' }), entry('acct', { accountId: 'gone' }),
      entry('self', { type: 'transfer', toAccountId: 'bank' }), entry('type', { type: '__proto__' }),
      entry('orphan', { categoryId: 'gone' }), null, 7,
    ],
  };
  const { data, skipped } = readBackup(JSON.stringify(file));
  same(data.entries.map((e) => [e.id, e.categoryId]), [['good', 'groceries'], ['orphan', 'other']]);
  same(skipped, 9);
});
test('export: quoting, and notes that look like formulas', async () => {
  same(csvCell('plain'), 'plain');
  same(csvCell('a, "b"'), '"a, ""b"""');
  same(csvCell('=1+1'), "'=1+1");
  await store.replaceEverything(basics({ entries: [entry('x', { note: '=HYPERLINK("x")', units: 12500 })] }));
  same(toCsv().split('\r\n')[1], `2026-12-10,Spent,-12.50,MYR,Groceries,Bank account,,"'=HYPERLINK(""x"")"`);
});

/* ---- Charts ------------------------------------------------------------------------------------- */

test('charts: axis steps are round and stay within the chart', () => {
  same(niceTicks(4600).map(Math.round), [2000, 4000]);
  same(niceTicks(0), []);
  for (const max of [1, 19.45, 88, 1234, 98765]) {
    const ticks = niceTicks(max);
    if (!ticks.length || ticks.length > 4 || ticks.at(-1) > max * 1.001) throw new Error(`${max}: ${ticks}`);
  }
});

/* ---- The wall ------------------------------------------------------------------------------------ */

test('wall: areas match the amounts, with no gaps or overlaps', () => {
  for (const values of [[5], [3, 1], [1400, 723, 656, 400, 212, 134, 128, 624], [1000, 1, 1, 1], Array(8).fill(7)]) {
    const total = values.reduce((a, b) => a + b, 0);
    const spots = pack(values);
    spots.forEach((s, i) => {
      if (Math.abs(s.w * s.h - values[i] / total) > 1e-9) throw new Error(`block ${i} of ${values} is the wrong size`);
      if (s.x < -1e-9 || s.y < -1e-9 || s.x + s.w > 1 + 1e-9 || s.y + s.h > 1 + 1e-9) throw new Error(`block ${i} sticks out`);
      for (const o of spots.slice(i + 1)) {
        if (Math.min(s.x + s.w, o.x + o.w) - Math.max(s.x, o.x) > 1e-9 && Math.min(s.y + s.h, o.y + o.h) - Math.max(s.y, o.y) > 1e-9) throw new Error('blocks overlap');
      }
    });
  }
  const [biggest] = pack([10, 5, 3]);
  same([biggest.x, Math.round((biggest.y + biggest.h) * 1000)], [0, 1000], 'the biggest sits bottom left');
});

/* ---- Coming from the first version ------------------------------------------------------------------ */

test('upgrade: a backup from the first version keeps its colours in the new style', () => {
  const { data } = readBackup(JSON.stringify({
    app: 'cairn', format: 1, savedAt: '2026-12-01T00:00:00Z', entries: [], accounts: starterAccounts(),
    settings: [{ id: 'main', currency: 'MYR', monthStart: 25, weekStart: 0, theme: 'dark', masked: true, lastAccountId: 'cash' }],
    categories: [{ id: 'groceries', type: 'expense', name: 'Food shop', icon: 'basket', stone: 'ochre', order: 0 }, { id: 'mine', type: 'expense', name: 'Mine', icon: 'star', stone: 'garnet', order: 1 }],
  }));
  same(data.categories.filter((c) => ['groceries', 'mine'].includes(c.id)).map((c) => [c.name, c.hue, 'stone' in c]), [['Food shop', 'lime', false], ['Mine', 'coral', false]]);
  same([data.settings[0].monthStart, data.settings[0].weekStart, 'theme' in data.settings[0]], [25, 0, false]);
  same(data.settings[0].starterSet, 1, 'so the newer categories are still to come');
});

test('upgrade: records saved by the first version open in this one', async () => {
  // Build the first version's database by hand: older layout, colours by stone, and
  // this phone's own choices mixed in with the shared settings.
  await new Promise((done) => { indexedDB.deleteDatabase('cairn-tests-old').onsuccess = done; });
  const old = await new Promise((done, fail) => {
    const request = indexedDB.open('cairn-tests-old', 1);
    request.onupgradeneeded = () => ['settings', 'accounts', 'categories', 'entries', 'budgets', 'repeats'].forEach((t) => request.result.createObjectStore(t, { keyPath: 'id' }));
    request.onsuccess = () => done(request.result);
    request.onerror = () => fail(request.error);
  });
  await new Promise((done) => {
    const tx = old.transaction(['settings', 'accounts', 'categories', 'entries'], 'readwrite');
    tx.objectStore('settings').put({ id: 'main', currency: 'MYR', monthStart: 1, weekStart: 1, theme: 'dark', masked: true, lastAccountId: 'cash', startedAt: 5, backedUpAt: 9 });
    tx.objectStore('accounts').put({ id: 'cash', name: 'Cash', kind: 'cash', opening: 0, order: 0 });
    tx.objectStore('categories').put({ id: 'coffee', type: 'expense', name: 'Coffee', icon: 'cup', stone: 'ochre', order: 0 });
    tx.objectStore('entries').put(entry('kept', { categoryId: 'coffee', accountId: 'cash', note: 'From before' }));
    tx.oncomplete = done;
  });
  old.close();
  await store.openStore('cairn-tests-old');
  same(store.entries().map((e) => e.note), ['From before']);
  same(store.category('coffee'), { id: 'coffee', type: 'expense', name: 'Coffee', icon: 'cup', order: 0, hue: 'amber' });
  same(store.settings(), { id: 'main', currency: 'MYR', monthStart: 1, weekStart: 1, startedAt: 5 });
  same([store.device().appearance, store.device().masked, store.device().lastAccountId, store.device().backedUpAt, store.device().theme], ['dark', true, 'cash', 9, 'lapis']);
  await store.openStore('cairn-tests');
});

/* ---- Reading files ------------------------------------------------------------------------------------- */

const csv = (text, encode = (t) => new TextEncoder().encode(t)) => new File([encode(text)], 'old.csv');
const readOne = async (file) => (await readTables(file))[0].rows;
/** The whole path from a file to what would be saved. */
async function bringIn(file, change = {}) {
  setCurrency('MYR');
  const rows = await readOne(file);
  const layout = { ...guessLayout(rows), ...change };
  return { layout, items: readRows(rows, layout) };
}
const brief = (items) => items.map((i) => (i.problem ? i.problem : [i.date, i.type, i.units / 1000, i.category, i.note]));
const amounts = (items) => items.map((i) => i.problem ?? i.units / 1000);

test('files: quotes, commas and line breaks inside cells', async () => {
  same(await readOne(csv('Date,Note\r\n2026-12-29,"Bread, milk"\r\n2026-12-28,"She said ""hi""\nthen left"\r\n')),
    [['Date', 'Note'], ['2026-12-29', 'Bread, milk'], ['2026-12-28', 'She said "hi"\nthen left']]);
  same((await readOne(csv('\uFEFFa;b;c\n1,5;2;3\n4;5;6')))[1], ['1,5', '2', '3'], 'semicolons, with a mark at the front');
  same((await readOne(csv('a\tb\n1\t2')))[1], ['1', '2'], 'tabs');
});
test('files: Chinese and two-byte encodings', async () => {
  const gbk = Uint8Array.from([0xC8, 0xD5, 0xC6, 0xDA, 0x2C, 0xBD, 0xF0, 0xB6, 0xEE, 0x0A, 0x32, 0x30, 0x32, 0x36, 0x2D, 0x31, 0x32, 0x2D, 0x32, 0x39, 0x2C, 0x31, 0x32]);
  same(await readOne(new File([gbk], 'x.csv')), [['日期', '金额'], ['2026-12-29', '12']]);
  const wide = (t) => Uint8Array.from([0xFF, 0xFE, ...[...t].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])]);
  same(await readOne(csv('Date\tAmount\n2026-12-29\t5', wide)), [['Date', 'Amount'], ['2026-12-29', '5']]);
});

/** Builds a real .xlsx: a zip of XML, squashed the way Excel does it. */
async function xlsx(sheets, { styles = '', shared = [] } = {}) {
  const head = '<?xml version="1.0" encoding="UTF-8"?>';
  const files = {
    'xl/workbook.xml': `${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
    'xl/sharedStrings.xml': `${head}<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${shared.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`,
    'xl/styles.xml': `${head}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${styles}</styleSheet>`,
  };
  sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = `${head}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${s.xml}</sheetData></worksheet>`; });
  const parts = [];
  const index = [];
  let at = 0;
  const num = (n, size) => Array.from({ length: size }, (_, i) => (n >>> (8 * i)) & 255);
  for (const [name, text] of Object.entries(files)) {
    const raw = new TextEncoder().encode(text);
    const data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const title = [...new TextEncoder().encode(name)];
    const local = [...num(0x04034b50, 4), ...num(20, 2), 0, 0, ...num(8, 2), ...num(0, 8), ...num(data.length, 4), ...num(raw.length, 4), ...num(title.length, 2), 0, 0, ...title, ...data];
    index.push(...num(0x02014b50, 4), ...num(20, 2), ...num(20, 2), 0, 0, ...num(8, 2), ...num(0, 8), ...num(data.length, 4), ...num(raw.length, 4), ...num(title.length, 2), ...num(0, 12), ...num(at, 4), ...title);
    parts.push(...local);
    at += local.length;
  }
  const n = Object.keys(files).length;
  return new File([Uint8Array.from([...parts, ...index, ...num(0x06054b50, 4), 0, 0, 0, 0, ...num(n, 2), ...num(n, 2), ...num(index.length, 4), ...num(at, 4), 0, 0])], 'old.xlsx');
}
test('files: Excel, with shared text, dates, gaps and several sheets', async () => {
  const file = await xlsx([
    { name: 'Empty', xml: '' },
    { name: 'Bills', xml: '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>Note</t></is></c></row><row r="2"><c r="A2" s="1"><v>46385</v></c><c r="B2"><v>12.300000000000001</v></c><c r="D2" t="str"><v>Tom &amp; Co</v></c></row><row r="3"><c r="A3" s="2"><v>46385.5</v></c><c r="B3"><v>-4</v></c></row>' },
  ], {
    shared: ['Date', 'Amount'],
    styles: '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd hh:mm"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs>',
  });
  same((await readTables(file)).map((t) => [t.name, t.rows]), [['Bills', [['Date', 'Amount', '', 'Note'], ['2026-12-29', '12.3', '', 'Tom & Co'], ['2026-12-29 12:00', '-4']]]]);
  same(fromSerial(46385), '2026-12-29');
});
test('files: web pages and XML saved as .xls, and files that can’t be read', async () => {
  same(await readOne(new File(['<html><table><tr><th>Date</th><th>Amount</th></tr><tr><td>2026-12-29</td><td>5<br></td></tr></table></html>'], 'x.xls')), [['Date', 'Amount'], ['2026-12-29', '5']]);
  same((await readOne(new File(['<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="A"><Table><Row><Cell><Data ss:Type="String">Date</Data></Cell><Cell ss:Index="3"><Data ss:Type="Number">7</Data></Cell></Row><Row><Cell><Data>x</Data></Cell></Row></Table></Worksheet></Workbook>'], 'x.xls')))[0], ['Date', '', '7']);
  for (const [bytes, words] of [[[0xD0, 0xCF, 0x11, 0xE0], /old Excel/], [[0x25, 0x50, 0x44, 0x46], /PDF/], [[0x50, 0x4B, 1, 2], /damaged/], [[], /no rows/]]) {
    let message = '';
    try { await readTables(new File([Uint8Array.from(bytes)], 'x')); } catch (error) { message = error instanceof FileProblem ? error.message : `crashed: ${error}`; }
    if (!words.test(message)) throw new Error(`${words}: ${message}`);
  }
});

/* ---- Making sense of them --------------------------------------------------------------------------------- */

test('import: dates however they’re written', () => {
  for (const text of ['2026-12-29', '2026/12/29 08:15', '20261229', '29/12/2026', '29.12.26', '29 Dec 2026', 'Tuesday, December 29, 2026', '29-Dec-26', '2026年12月29日', '29 Disember 2026', '46385', '２０２６-１２-２９']) same(readDate(text, 'dmy'), '2026-12-29', text);
  same(readDate('12/29/2026', 'mdy'), '2026-12-29');
  same(readDate('03/04/2026', 'mdy'), '2026-03-04');
  for (const text of ['', 'Total', '31/02/2026', '2026-13-01', '12.50', '99/99/9999']) same(readDate(text, 'dmy'), null, text);
});
test('import: amounts however they’re written', () => {
  for (const [text, n] of [['12.50', 12.5], ['RM 1,234.50', 1234.5], ['-12.5', -12.5], ['−8', -8], ['(9.90)', -9.9], ['¥1,000', 1000], ['Rs.500', 500], ['15 000.25', 15000.25], ['+7', 7], ['12.50-', -12.5]]) same(readAmount(text), n, text);
  for (const [text, n] of [['1.234,50', 1234.5], ['12,5', 12.5], ['1.500.000', 1500000]]) same(readAmount(text, true), n, text);
  for (const text of ['', 'n/a', '-']) same(readAmount(text), null, text);
});
test('import: a money app’s export', async () => {
  const { layout, items } = await bringIn(csv('Date,Type,Category,Amount,Account,Note\n2026-12-29,Expense,Food,12.50,Cash,Lunch\n2026-12-28,Income,Salary,"5,600.00",Bank,\n2026-12-27,Transfer,,200,Bank->Cash,Cash machine\n'));
  same(layout.columns, { date: 0, type: 1, category: 2, amount: 3, account: 4, note: 5 });
  same([layout.header, layout.orderSure, layout.comma], [0, true, false]);
  same(brief(items), [['2026-12-29', 'expense', 12.5, 'Food', 'Lunch'], ['2026-12-28', 'income', 5600, 'Salary', ''], ['2026-12-27', 'transfer', 200, '', 'Cash machine']]);
  same([items[2].account, items[2].toAccount], ['Bank', 'Cash']);
});
test('import: headings in Chinese and Malay', async () => {
  same(brief((await bringIn(csv('时间,收支类型,类别,金额,账户,备注\n2026/12/29,支出,餐饮,35.00,现金,午饭\n2026/12/25,收入,工资,5000,银行,'))).items), [['2026-12-29', 'expense', 35, '餐饮', '午饭'], ['2026-12-25', 'income', 5000, '工资', '']]);
  same(brief((await bringIn(csv('Tarikh;Jenis;Kategori;Jumlah;Catatan\n29/12/2026;Perbelanjaan;Makanan;RM12,50;Nasi\n28/12/2026;Pendapatan;Gaji;RM3.000,00;'))).items), [['2026-12-29', 'expense', 12.5, 'Makanan', 'Nasi'], ['2026-12-28', 'income', 3000, 'Gaji', '']]);
});
test('import: a title above the table, totals below, and rows that can’t be used', async () => {
  const { layout, items } = await bringIn(csv('My records,,\nExported 2026-12-29,,\n,,\nDate,Category,Amount\n2026-12-29,Food,12\n,Food,9\n2026-12-28,Food,\nTotal,,\n'));
  same(layout.header, 3);
  same(items.map((i) => i.line), [5, 6, 7], 'numbered as they are in the file');
  same(brief(items), [['2026-12-29', 'expense', 12, 'Food', ''], 'no date', 'no amount']);
});
test('import: separate in and out columns, and signs instead of a type', async () => {
  same(brief((await bringIn(csv('Date,Description,Debit,Credit\n29/12/2026,Shop,45.20,\n28/12/2026,Pay,,3000.00'))).items), [['2026-12-29', 'expense', 45.2, '', 'Shop'], ['2026-12-28', 'income', 3000, '', 'Pay']]);
  same(brief((await bringIn(csv('Date,Amount,Category\n2026-12-29,-45.20,Food\n2026-12-28,3000,Work'))).items).map((r) => r[1]), ['expense', 'income']);
  same(brief((await bringIn(csv('Date,Amount,Category\n2026-12-29,45.20,Food\n2026-12-28,3000,Salary'))).items).map((r) => r[1]), ['expense', 'income'], 'no sign and no type');
});
test('import: text pasted from a chat, a table or a spreadsheet', () => {
  setCurrency('MYR');
  const read = (text) => { const [{ rows }] = readPasted(text); return brief(readRows(rows, guessLayout(rows))); };
  const lunch = ['2026-12-29', 'expense', 12.5, 'Food', 'Lunch'];
  const pay = ['2026-12-25', 'income', 5600, 'Salary', ''];
  same(read('Here are your entries:\n```csv\nDate,Type,Category,Amount,Note\n2026-12-29,Expense,Food,12.50,Lunch\n2026-12-25,Income,Salary,"5,600.00",\n```\n'), [lunch, pay], 'a block of CSV with a sentence above it');
  same(read('| Date | Type | Category | Amount | Note |\n|---|:---:|---|---:|---|\n| 2026-12-29 | Expense | Food | 12.50 | Lunch |\n| 2026-12-25 | Income | Salary | 5,600.00 | |'), [lunch, pay], 'a table drawn with bars');
  same(read('Date\tType\tCategory\tAmount\tNote\r\n29/12/2026\tExpense\tFood\t12.50\tLunch'), [lunch], 'copied cells');
  same(read('- 2026-12-29, Food, 12.50\n- 2026-12-28, Bus, 3.00').map((e) => [e[0], e[2]]), [['2026-12-29', 12.5], ['2026-12-28', 3]], 'a bulleted list');
  same(read('Date,Amount\n2026-12-29,-12.50\n2026-12-28,-3').map((e) => e[2]), [12.5, 3], 'a minus sign is not a bullet');
  refuses(() => readPasted(' \n```\n'), /nothing there/);
});
test('import: rows in another currency are left out', async () => {
  const other = 'a currency other than MYR';
  const read = async (text, change) => amounts((await bringIn(csv(text), change)).items);
  const trip = 'Date,Category,Amount,Currency\n2026-12-29,Hotel,100,USD\n2026-12-28,Food,12.50,myr\n2026-12-27,Food,8,RM\n2026-12-26,Food,9,\n2026-12-25,Food,10,Malaysian Ringgit\n2026-12-24,Food,11,$\n2026-12-23,Food,12,US Dollar\n';
  same(await read(trip), [other, 12.5, 8, 9, 10, other, other]);
  same(await read(trip, { columns: { date: 0, category: 1, amount: 2 } }), [100, 12.5, 8, 9, 10, 11, 12], 'unless you say it isn’t the currency');
  same(await read('Date,Amount\n2026-12-29,USD 100.00\n2026-12-28,RM12.50\n2026-12-27,S$8\n2026-12-26,$9\n2026-12-25,20 sgd\n2026-12-24,RM 47 (USD 10)\n2026-12-23,€5'), [other, 12.5, other, 9, other, 47, other], 'beside the amount');
  same(await read('Date,Debit (USD),Credit (USD)\n2026-12-29,100,\n2026-12-28,,50'), [other, other], 'in the heading');
  same(await read('Date,Debit (RM),Credit (RM)\n2026-12-29,100,\n2026-12-28,,50'), [100, 50]);
  same(await read('Date,Amount,Currency rate\n2026-12-29,100,4.47'), [100], 'a rate isn’t a currency');
  same(await read('Date,Amount,Currency\n2026-12-29,100,USD\n2026-12-28,5,MYR\nTotal,,2'), [other, 5], 'and a stray number doesn’t stop it being one');
  setCurrency('SGD');
  const rows = [['日期', '金额', '币种'], ['2026-12-29', '5', '$'], ['2026-12-28', '6', 'SGD'], ['2026-12-27', '7', 'RMB']];
  same(amounts(readRows(rows, guessLayout(rows))), [5, 6, 'a currency other than SGD'], 'its own sign counts');
  setCurrency('MYR');
});
test('import: money lent or borrowed is neither spent nor received', async () => {
  const kinds = async (...types) => (await bringIn(csv(`Date,Type,Amount\n${types.map((type) => `2026-12-29,${type},50`).join('\n')}`))).items.map((i) => i.problem ?? i.type);
  const lent = ['Lend', 'Lent', 'Borrow', 'Borrowed', 'Loan', 'Loan given', 'Debt', 'Debt collection', 'Repayment', 'Hutang', 'Piutang', 'Pinjaman', '借出', '借入', '借給', '还款', '還款', '收债', '債務'];
  same(await kinds(...lent), lent.map(() => 'money lent or borrowed'));
  same(await kinds('Expense', 'Income', 'Debit', 'Credit', 'Loan payment 1234'), ['expense', 'income', 'expense', 'income', 'expense'], 'what a bank calls a loan is still money spent');
});
test('import: which way round the dates are', async () => {
  const order = async (...dates) => { const { layout } = await bringIn(csv(`Date,Amount\n${dates.map((d) => `${d},5`).join('\n')}`)); return [layout.order, layout.orderSure]; };
  same(await order('03/04/2026', '25/04/2026'), ['dmy', true]);
  same(await order('03/04/2026', '04/25/2026'), ['mdy', true]);
  same((await order('03/04/2026', '05/06/2026'))[1], false, 'asks when it can’t tell');
});
test('import: no headings at all', async () => {
  const { layout, items } = await bringIn(csv('2026-12-29,12.50,Lunch\n2026-12-28,8.00,Bus'));
  same([layout.header, layout.columns.date, layout.columns.amount], [-1, 0, 1]);
  same(items.length, 2);
});
test('import: names find their category, or get a fitting new one', () => {
  const mine = starterCategories();
  for (const [name, id] of [['Transportation', 'transport'], ['ENTERTAINMENT', 'fun'], ['Telephone', 'phone'], ['Housing', 'home'], ['groceries', 'groceries'], ['餐饮', 'eating-out'], ['Subscription', 'subscriptions'], ['Rent', 'rent'], ['Taxi', 'taxi'], ['Takeaway', 'delivery'], ['Pets', 'pets'], ['Clothing', 'clothes'], ['Mortgage', 'loans'], ['Tolls', 'parking']]) same(matchCategory(name, 'expense', mine), id, name);
  same(['Gift', 'Cash back', 'Dividend'].map((name) => matchCategory(name, 'income', mine)), ['gift-in', 'cashback', 'dividends']);
  same(matchCategory('Pets', 'expense', mine.filter((c) => c.id !== 'pets')), null, 'only ones you still have');
  same([matchCategory('Food', 'expense', mine), matchCategory('Fruit', 'expense', mine)], [null, null], 'close isn’t the same');
  same([dressCategory('Food', 0), dressCategory('Baby', 0)], [{ icon: 'cutlery', hue: 'coral' }, { icon: 'kite', hue: 'pink' }]);
  same(['My Visa', 'Tunai', 'Main'].map(accountKind), ['card', 'cash', 'bank']);
});
test('import: names too long to keep, or alike apart from their brackets, are known the next time', () => {
  const list = (...names) => names.map((name) => ({ id: name, type: 'expense', name }));
  const long = 'Subscriptions & Memberships';
  same([categoryName(long), categoryName('Eating out with friends and family'), categoryName(`${'x'.repeat(23)}🍜`)], ['Subscriptions & Membersh', 'Eating out with friends', 'x'.repeat(23)]);
  same(accountName(`${long} for everyone`), 'Subscriptions & Memberships for everyone');
  same(matchCategory(long, 'expense', list('Food', categoryName(long))), categoryName(long));
  same(matchCategory('Eating out with friends and family', 'expense', list('Eating out with friends ')), 'Eating out with friends ', 'as version 3.0.2 cut it');
  same(['Food (lunch)', 'food (dinner)', 'Food'].map((name) => matchCategory(name, 'expense', list('Food (lunch)', 'Food (dinner)'))), ['Food (lunch)', 'Food (dinner)', 'Food (lunch)']);
  same(['Cash (RM)', 'Cash (USD)'].map((name) => matchAccount(name, list('Cash (RM)', 'Cash (USD)'))), ['Cash (RM)', 'Cash (USD)']);
  same(matchCategory('Transportation (bus, train and LRT)', 'expense', starterCategories()), 'transport');
});
test('import: the same file twice adds nothing the second time', async () => {
  const { items } = await bringIn(csv('Date,Category,Amount,Note\n2026-12-29,Coffee,8,Latte\n2026-12-29,Coffee,8,Latte\n2026-12-28,Coffee,8,Latte'));
  const go = (existing, importId) => buildEntries(items, { categoryFor: () => 'coffee', accountFor: () => 'cash', existing, importId, now: 1e12 });
  const first = go([], 'one');
  same([first.entries.length, first.repeated], [3, 0], 'two the same on one day are both real');
  same([go(first.entries, 'two').entries.length, go(first.entries.slice(0, 1), 'three').entries.length], [0, 2]);
  same(new Set(first.entries.map((e) => e.id)).size, 3);
  same(namesIn(items).categories.map((n) => [n.name, n.count]), [['Coffee', 3]]);
});

/* ---- Run ------------------------------------------------------------------------------------------ */

const results = document.getElementById('results');
let failed = 0;
await store.openStore('cairn-tests');
for (const { name, run } of tests) {
  const line = document.createElement('li');
  try {
    await run();
    line.textContent = `✓ ${name}`;
  } catch (error) {
    failed += 1;
    line.className = 'fail';
    line.textContent = `✗ ${name}: ${error.message}`;
  }
  results.append(line);
}
document.getElementById('summary').textContent = failed ? `${failed} of ${tests.length} failed` : `All ${tests.length} passed`;
