// Bringing in records from another app: choose a file or paste some text, check how Cairn
// read it, then save.

import { attempt, confirmSheet, h, toast } from '../dom.js';
import { icon } from '../icons.js';
import { block, heading, iconButton, innerBar, nativePicker, page, segmented, stage } from '../components.js';
import { fullDay, monthKeyOf } from '../dates.js';
import { ACCOUNT_KINDS, HUES } from '../defaults.js';
import {
  accountKind, accountName, buildEntries, categoryName, COLUMNS, dressCategory, guessLayout, matchAccount, matchCategory, namesIn,
  readRows, sameName,
} from '../importer.js';
import { money } from '../money.js';
import {
  account, accounts, budget, categoriesOf, category, commit, del, device, entries, newId, openAccounts, put, settings, snapshot, usesAccounts,
} from '../store.js';
import { FileProblem, readPasted, readTables } from '../table.js';
import { go, refresh, thisMonth, ui } from '../ui.js';
import { pickFile } from './settings.js';

const NEW = 'new';
const ACCOUNT_COLUMNS = ['account', 'toAccount'];
const counted = (n) => `${n.toLocaleString()} ${n === 1 ? 'entry' : 'entries'}`;

let draft = null; // the file or text being looked at, until it's saved or put back

export const importView = () => (draft ? review() : chooser());

/* ---- Choosing what to bring in ------------------------------------------------------------- */

function chooser() {
  const past = Map.groupBy(snapshot().entries.filter((e) => e.importId), (e) => e.importId);
  return [
    stage(
      innerBar('Bring in old records', { fallback: 'settings' }),
      h('p', { class: 'headline-note' }, 'Move your history here from Money Tracker, another app, or your bank.')),
    page(
      h('div', { class: 'cloud-card' },
        h('div', { class: 'cloud-state' }, block('file', 'mint'), h('strong', {}, 'From a file')),
        h('p', {}, 'Choose a CSV or Excel file. Money Tracker makes one from its Settings, which needs their Premium plan.'),
        h('button', { class: 'button', onclick: chooseFile }, 'Choose a file')),
      pasteCard(),
      h('p', { class: 'hint' }, 'Each row needs a date and an amount. Cairn reads everything on this device, and nothing is saved until you’ve checked it.'),
      past.size > 0 && h('section', {},
        heading('Brought in so far'),
        h('div', { class: 'card' }, [...past].map(([id, list]) => h('div', { class: 'row plain' },
          h('span', { class: 'row-text' },
            h('span', { class: 'row-title' }, counted(list.length)),
            h('span', { class: 'row-detail' }, span(list))),
          h('button', { class: 'link danger-text', onclick: () => removeImport(id, list) }, 'Remove'), h('span', {})))))),
  ];
}

/** For when there's no file: rows copied from a chat, a web page or a spreadsheet. */
function pasteCard() {
  const box = h('textarea', {
    class: 'field', rows: 5, 'aria-label': 'Entries to bring in', placeholder: '2026-12-29, Food, 12.50, Lunch',
    autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', oninput: () => { button.disabled = !box.value.trim(); },
  });
  const button = h('button', {
    class: 'button', disabled: true, onclick: () => tryReading(() => ['Pasted text', readPasted(box.value)], 'Cairn couldn’t make sense of that text.'),
  }, 'Check it');
  return h('div', { class: 'cloud-card' },
    h('div', { class: 'cloud-state' }, block('note', 'sky'), h('strong', {}, 'From copied text')),
    h('p', {}, 'Copy your entries from a chat, a web page or a spreadsheet, and paste them here.'),
    box, button);
}

/** 'Jan 3, 2025 to Dec 29, 2026' */
function span(list) {
  const days = list.map((e) => e.date).sort();
  const [first, last] = [days[0], days.at(-1)];
  return first === last ? fullDay(first) : `${fullDay(first)} to ${fullDay(last)}`;
}

const chooseFile = () => pickFile('.csv,.tsv,.txt,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  (file) => tryReading(async () => [file.name, await readTables(file)], 'Cairn couldn’t read that file. Try exporting it as CSV.'));

async function tryReading(read, failure) {
  try {
    startReview(...await read());
  } catch (error) {
    if (!(error instanceof FileProblem)) console.error(error);
    toast(error instanceof FileProblem ? error.message : failure);
  }
}

function startReview(name, tables) {
  const biggest = tables.reduce((best, t, i) => (t.rows.length > tables[best].rows.length ? i : best), 0);
  draft = { name, tables, sheet: biggest, layout: guessLayout(tables[biggest].rows), categories: new Map(), accounts: new Map(), home: device().lastAccountId };
  refresh();
  scrollTo(0, 0);
}

/* ---- Checking it ------------------------------------------------------------------------------ */

function review() {
  const { rows } = draft.tables[draft.sheet];
  const { layout } = draft;
  const everything = readRows(rows, layout);
  // With accounts turned off it all goes in one place, so money moved between two means nothing.
  const items = usesAccounts() ? everything
    : everything.filter((item) => item.type !== 'transfer').map((item) => ({ ...item, account: '' }));
  const moves = everything.length - items.length;
  const good = items.filter((item) => !item.problem);
  const bad = items.filter((item) => item.problem);
  const names = namesIn(items);
  const home = openAccounts().some((a) => a.id === draft.home) ? draft.home : openAccounts()[0].id;

  // Your own choice if you've made one, otherwise the best match, otherwise something new. Worked out
  // once for each name, because thousands of rows share only a few.
  const categoryPicks = new Map(names.categories.map(({ key, name, type }) => [key,
    draft.categories.get(key) ?? (name ? matchCategory(name, type, categoriesOf(type)) ?? NEW : type === 'income' ? 'other-in' : 'other')]));
  const accountPicks = new Map(names.accounts.map(({ name }) => [name, draft.accounts.get(name) ?? matchAccount(name, accounts()) ?? NEW]));
  const idOf = (pick, name) => (pick === NEW ? `${NEW}:${name}` : pick);
  const { entries: ready, repeated } = buildEntries(items, {
    categoryFor: (type, name) => idOf(categoryPicks.get(`${type}/${name}`), name),
    accountFor: (name) => idOf(name ? accountPicks.get(name) : home, name),
    existing: entries(), importId: 'check', now: Date.now(),
  });

  const look = (name, pick, i) => (pick === NEW ? { ...dressCategory(name, i), name: categoryName(name) } : category(pick));
  const looks = new Map(names.categories.map((n, i) => [n.key, look(n.name, categoryPicks.get(n.key), i)]));

  return [
    stage(
      innerBar(draft.name, { action: iconButton('close', 'Put this file back', () => { draft = null; refresh(); }) }),
      h('div', { class: 'headline' },
        h('div', { class: 'headline-label' }, 'Ready to bring in'),
        h('p', { class: 'figure', style: { '--length': 6 } }, ready.length.toLocaleString()),
        h('p', { class: 'headline-note' }, ready.length ? `${ready.length === 1 ? 'entry' : 'entries'}, ${span(ready)}` : 'Nothing new was found with these settings'))),
    page(
      draft.tables.length > 1 && picker('Sheet', draft.tables.map((t, i) => [i, t.name]), draft.sheet, (v) => {
        draft.sheet = Number(v);
        draft.layout = guessLayout(draft.tables[draft.sheet].rows);
        refresh();
      }),

      good.length > 0 && h('section', {},
        heading('Do these look right?'),
        h('div', { class: 'card' }, sampleOf(good).map((item) => {
          const c = looks.get(`${item.type}/${item.category}`);
          const isMove = item.type === 'transfer';
          return h('div', { class: 'row' },
            isMove ? block('swap', 'slate') : block(c.icon, c.hue),
            h('span', { class: 'row-text' },
              h('span', { class: 'row-title' }, isMove ? `${item.account} to ${item.toAccount}` : item.note || c.name),
              h('span', { class: 'row-detail' }, [fullDay(item.date, true), !isMove && item.note && c.name].filter(Boolean).join(' · '))),
            h('span', { class: 'row-amount', 'data-tone': item.type === 'income' ? 'good' : null },
              money(item.type === 'expense' ? -item.units : item.units, { symbol: false, sign: isMove ? 'none' : 'both' })));
        }))),

      !layout.orderSure && h('section', {},
        heading('Which way round are the dates?', null, true),
        segmented('Date order', { dmy: 'Day first', mdy: 'Month first' }, layout.order, (order) => { layout.order = order; refresh(); })),

      columnChoices(rows, layout, good.length > 0),

      names.categories.length > 0 && h('section', {},
        heading('Categories', h('span', {}, 'Tap to change')),
        h('div', { class: 'card' }, names.categories.map((n) => {
          const c = looks.get(n.key);
          const options = [...(n.name ? [[NEW, 'New category']] : []), ...categoriesOf(n.type).map((mine) => [mine.id, mine.name])];
          return mapRow(block(c.icon, c.hue, 'small'), n.name || 'No category', `${counted(n.count)}, ${n.type === 'income' ? 'received' : 'spent'}`,
            options, categoryPicks.get(n.key), (v) => { draft.categories.set(n.key, v); refresh(); });
        }))),

      usesAccounts() && h('section', {},
        heading('Accounts', names.accounts.length > 0 && h('span', {}, 'Tap to change')),
        h('div', { class: 'card' },
          names.accounts.map((n) => {
            const pick = accountPicks.get(n.name);
            const kind = ACCOUNT_KINDS[pick === NEW ? accountKind(n.name) : account(pick).kind];
            return mapRow(block(kind.icon, kind.hue, 'small'), n.name, counted(n.count),
              [[NEW, 'New account'], ...accounts().map((a) => [a.id, a.name])], pick, (v) => { draft.accounts.set(n.name, v); refresh(); });
          }),
          good.some((item) => !item.account) && mapRow(block('wallet', 'slate', 'small'), names.accounts.length ? 'The rest' : 'Put them all in', null,
            openAccounts().map((a) => [a.id, a.name]), home, (v) => { draft.home = v; refresh(); }))),

      repeated > 0 && h('p', { class: 'hint' }, icon('check', 18), `${counted(repeated)} already in Cairn will be skipped.`),
      bad.length > 0 && h('p', { class: 'hint' }, icon('alert', 18), leftOut(bad)),
      moves > 0 && h('p', { class: 'hint' }, icon('alert', 18),
        `${counted(moves)} moved money between accounts and will be left out, because accounts are turned off in Settings.`),
      h('button', { class: 'button', disabled: !ready.length, onclick: () => save(items, names, looks, categoryPicks, accountPicks, home) },
        ready.length ? `Bring in ${counted(ready.length)}` : 'Nothing to bring in')),
  ];
}

/** The first few, plus one of each kind that isn't among them. */
function sampleOf(good) {
  const picked = good.slice(0, 3);
  for (const type of ['expense', 'income', 'transfer']) {
    const one = !picked.some((item) => item.type === type) && good.find((item) => item.type === type);
    if (one) picked.push(one);
  }
  return picked;
}

function leftOut(bad) {
  return [...Map.groupBy(bad, (item) => item.problem)].map(([problem, items]) => {
    const some = items.slice(0, 4).map((item) => item.line).join(', ');
    return `${items.length} ${items.length === 1 ? 'row has' : 'rows have'} ${problem} and will be left out (row ${some}${items.length > 4 ? '…' : ''}).`;
  }).join(' ');
}

const picker = (label, options, value, onpick) => {
  const select = nativePicker('select', { 'aria-label': label, value, onchange: () => onpick(select.value) }, options.map(([key, name]) => h('option', { value: key }, name)));
  return h('div', { class: 'chip wide' }, h('span', {}, label), h('strong', {}, select.selectedOptions[0]?.textContent ?? '—'), icon('down', 18), select);
};

function mapRow(mark, title, detail, options, value, onpick) {
  const select = nativePicker('select', { 'aria-label': `${title} goes to`, value, onchange: () => onpick(select.value) },
    options.map(([key, name]) => h('option', { value: key }, name)));
  return h('div', { class: 'row plain pictured' }, mark,
    h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, title), detail && h('span', { class: 'row-detail' }, detail)),
    h('span', { class: 'row-value' }, select.selectedOptions[0]?.textContent), icon('down', 18), select);
}

/** Tucked away when Cairn has made sense of the file, and open when it hasn't. */
function columnChoices(rows, layout, worked) {
  const titles = rows[Math.max(layout.header, 0)];
  const wide = Math.max(...rows.slice(0, 30).map((row) => row.length));
  const options = [['', 'Not in this file'], ...Array.from({ length: wide }, (_, i) => [i, (layout.header >= 0 && titles[i]) || `Column ${i + 1}`])];
  return h('details', { class: 'as-table', open: !worked },
    h('summary', {}, worked ? 'Something’s not right? Check the columns' : 'Tell Cairn which column is which'),
    h('div', { class: 'mapping' }, Object.entries(COLUMNS).filter(([field]) => usesAccounts() || !ACCOUNT_COLUMNS.includes(field)).map(([field, name]) =>
      picker(name, options, layout.columns[field] ?? '', (v) => {
        layout.columns = { ...layout.columns, [field]: v === '' ? undefined : Number(v) };
        refresh();
      }))));
}

/* ---- Saving it ------------------------------------------------------------------------------------- */

async function save(items, names, looks, categoryPicks, accountPicks, home) {
  const importId = newId();
  const now = Date.now();
  const changes = [];
  const orders = (list) => Math.max(-1, ...list.map((row) => row.order)) + 1;

  const categoryIds = new Map();
  const nextOrder = { expense: orders(categoriesOf('expense')), income: orders(categoriesOf('income')) };
  for (const n of names.categories) {
    const pick = categoryPicks.get(n.key);
    if (pick !== NEW) { categoryIds.set(n.key, pick); continue; }
    const { icon: picture, hue } = looks.get(n.key);
    const name = categoryName(n.name);
    const made = changes.find(({ row }) => row.type === n.type && sameName(row.name, name)); // two long names can end up the same
    const id = made?.row.id ?? newId();
    categoryIds.set(n.key, id);
    if (!made) changes.push(put('categories', { id, type: n.type, name, icon: picture, hue: hue in HUES ? hue : 'slate', order: nextOrder[n.type]++, importId }));
  }
  const accountIds = new Map([['', home]]);
  let accountOrder = orders(accounts());
  for (const n of names.accounts) {
    const pick = accountPicks.get(n.name);
    if (pick !== NEW) { accountIds.set(n.name, pick); continue; }
    const name = accountName(n.name);
    const made = changes.find(({ table, row }) => table === 'accounts' && sameName(row.name, name));
    const id = made?.row.id ?? newId();
    accountIds.set(n.name, id);
    if (!made) changes.push(put('accounts', { id, name, kind: accountKind(n.name), opening: 0, order: accountOrder++, archived: false, importId }));
  }
  const { entries: list } = buildEntries(items, {
    categoryFor: (type, name) => categoryIds.get(`${type}/${name}`), accountFor: (name) => accountIds.get(name) ?? home,
    existing: entries(), importId, now,
  });
  changes.push(...list.map((e) => put('entries', e)));
  if (!await attempt(() => commit(changes), 'Those couldn’t be saved, so nothing was changed. Please try again.')) return;

  draft = null;
  const latest = monthKeyOf(list.map((e) => e.date).sort().at(-1), settings().monthStart);
  ui.month = latest < thisMonth() ? latest : null;
  go('', { replace: true });
  if (!usesAccounts()) return toast(`${counted(list.length)} brought in`);
  const check = await confirmSheet({
    title: `${counted(list.length)} brought in`,
    body: 'One last thing: your account balances now include all of these. Open each account and set what it holds today, and Cairn will work out the rest.',
    action: 'Check my accounts',
    cancel: 'Later',
  });
  if (check) go('accounts', { replace: true });
}

/** Takes an import back out, along with any categories and accounts it added that nothing else uses. */
async function removeImport(importId, list) {
  const sure = await confirmSheet({
    title: `Remove these ${counted(list.length)}?`,
    body: 'This takes out everything that came from that file. Entries you added yourself stay.',
    action: 'Remove',
    danger: true,
  });
  if (!sure) return;
  const gone = new Set(list.map((e) => e.id));
  const mine = snapshot();
  const kept = [...mine.entries.filter((e) => !gone.has(e.id)), ...mine.repeats];
  const spareCategories = mine.categories.filter((c) => c.importId === importId && !budget(c.id) && !kept.some((e) => e.categoryId === c.id));
  const spareAccounts = mine.accounts.filter((a) => a.importId === importId && !kept.some((e) => e.accountId === a.id || e.toAccountId === a.id));
  const removed = await attempt(() => commit([
    ...[...gone].map((id) => del('entries', id)),
    ...spareCategories.map((c) => del('categories', c.id)),
    ...spareAccounts.map((a) => del('accounts', a.id)),
  ]), 'Those couldn’t be removed, so nothing was changed. Please try again.');
  if (removed) toast('Removed');
}
