// Everything Cairn knows, held in memory for speed and written to the phone on every change.
// When cloud storage is on, each change also joins a queue that cloud.js sends to Cloudflare.

import { Database } from './db.js';
import { addDays, addMonths, contains, daysBetween, lengthOf, monthPeriod, today } from './dates.js';
import { FALLBACK, modernCategory, STARTER_SET, starterCategories, starterDevice } from './defaults.js';
import { collectDue } from './repeats.js';

export const RECORDS = ['settings', 'accounts', 'categories', 'entries', 'budgets', 'repeats'];
const LOCAL = ['device', 'outbox']; // these never leave the phone
const TABLES = [...RECORDS, ...LOCAL];

let db;
let peers;
let data = Object.fromEntries(TABLES.map((table) => [table, new Map()]));
const revisions = Object.fromEntries(TABLES.map((table) => [table, 0])); // each goes up when its table changes
const listeners = new Set();
let onQueued = () => {};

/** Opens the named database. The demo uses its own, so it can never touch real records. */
export async function openStore(name) {
  db = new Database(name, TABLES);
  await load();
  await modernise();
  peers?.close();
  peers = new BroadcastChannel(name); // keeps a second tab up to date
  peers.onmessage = () => load().then(announce);
}

async function load() {
  const rows = await db.readAll();
  data = Object.fromEntries(TABLES.map((t) => [t, new Map(rows[t].map((row) => [row.id, row]))]));
  for (const table of TABLES) revisions[table] += 1;
}

/** Brings records saved by the first version up to date. */
async function modernise() {
  const changes = [...data.categories.values()].filter((c) => !c.hue).map((c) => put('categories', modernCategory(c)));
  const old = data.settings.get('main');
  if (old && 'theme' in old) {
    const { theme, masked, lastAccountId, backedUpAt, ...shared } = old;
    changes.push(put('settings', shared), put('device', { ...starterDevice(), appearance: theme, masked, lastAccountId, backedUpAt }));
  }
  if (changes.length) await write(changes);
}

const announce = () => listeners.forEach((listener) => listener());
export const onChange = (listener) => listeners.add(listener);
export const whenQueued = (fn) => { onQueued = fn; };

export const put = (table, row) => ({ table, row });
export const del = (table, id) => ({ table, remove: id });

/** The phone's storage comes first and the screen second, so anything on screen has
    already been saved. */
async function write(changes) {
  await db.write(changes);
  for (const { table, row, remove, clear } of changes) {
    if (clear) data[table].clear();
    else if (row) data[table].set(row.id, row);
    else data[table].delete(remove);
    revisions[table] += 1;
  }
  peers?.postMessage('changed');
  // The queue and the sync position aren't on any screen, so they needn't redraw one.
  if (changes.some((c) => RECORDS.includes(c.table) || c.row?.id === 'device')) announce();
}

/** Saves changes together, and queues them for the cloud in the same step if it's on. */
export async function commit(changes, at = Date.now()) {
  const queue = cloudLogin() ? changes.filter((c) => RECORDS.includes(c.table)).map((c) => {
    const id = c.row?.id ?? c.remove;
    return put('outbox', { id: `${c.table}/${id}`, table: c.table, record: id, at });
  }) : [];
  await write([...changes, ...queue]);
  if (queue.length) onQueued();
}

/** Makes the records exactly match `rows`, removing whatever isn't in it. */
export async function replaceEverything(rows) {
  const changes = [];
  for (const table of RECORDS) {
    const next = new Map((rows[table] ?? []).map((row) => [row.id, row]));
    for (const id of data[table].keys()) if (!next.has(id)) changes.push(del(table, id));
    for (const row of next.values()) changes.push(put(table, row));
  }
  if (rows.device) changes.push(...rows.device.map((row) => put('device', row)));
  await commit(changes);
}

export const snapshot = () =>
  Object.fromEntries(RECORDS.map((table) => [table, [...data[table].values()]]));

/* ---- What cloud.js needs ------------------------------------------------------------- */

export const cloudLogin = () => data.device.get('cloud');
export const record = (table, id) => data[table].get(id);
export const waiting = () => [...data.outbox.values()];
/** Saves without queueing: for changes that came from the cloud, and for this phone's own. */
export const writeQuietly = write;
/** The changes that take someone's records off this phone and sign them out. How it looks stays. */
export const clearOut = () => [
  ...TABLES.map((table) => ({ table, clear: true })),
  put('device', { ...starterDevice(), theme: device().theme, appearance: device().appearance }),
];

/* ---- Reading ------------------------------------------------------------------------- */

/** Remembers something computed from these tables until one of them changes. List every table that
    `compute` reads, or it can go out of date. */
function derived(tables, compute) {
  let at;
  let value;
  return () => {
    const now = tables.reduce((sum, table) => sum + revisions[table], 0);
    if (at !== now) [value, at] = [compute(), now];
    return value;
  };
}

const byOrder = (a, b) => a.order - b.order;
/** For days, which sort correctly as plain text. With years of entries, localeCompare is much slower. */
const compare = (a, b) => (a < b ? -1 : Number(a > b));

export const newId = () => crypto.randomUUID();
export const settings = () => data.settings.get('main');
export const device = derived(['device'], () => ({ ...starterDevice(), ...data.device.get('device') }));
export const account = (id) => data.accounts.get(id);
export const category = (id) => data.categories.get(id);
export const budget = (id) => data.budgets.get(id);

/** Accounts can be turned off in Settings, for anyone who only wants to record what they spend and
    receive. They're still kept underneath, but they and any moves between them stay out of sight. */
export const usesAccounts = () => settings()?.useAccounts !== false;
const inSight = (row) => row.type !== 'transfer' || usesAccounts();

export const accounts = derived(['accounts'], () => [...data.accounts.values()].sort(byOrder));
export const openAccounts = derived(['accounts'], () => accounts().filter((a) => !a.archived));
const sortedCategories = derived(['categories'], () => [...data.categories.values()].sort(byOrder));
export const categoriesOf = (type) => sortedCategories().filter((c) => c.type === type);
export const budgets = derived(['budgets'], () => [...data.budgets.values()]);

/** A category can be deleted on one device while another still has something in it. That counts as
    Other, as it would have if the category had been deleted here. What's saved stays as it was. */
const filed = (row) => (row.type === 'transfer' || data.categories.has(row.categoryId) ? row
  : { ...row, categoryId: FALLBACK[row.type] });

// These two read the settings and categories as well, because inSight and filed do.
export const repeats = derived(['repeats', 'settings', 'categories'], () =>
  [...data.repeats.values()].filter(inSight).map(filed).sort((a, b) => compare(a.next, b.next)));

/** All entries, newest first. */
export const entries = derived(['entries', 'settings', 'categories'], () =>
  [...data.entries.values()].filter(inSight).map(filed).sort((a, b) => compare(b.date, a.date) || b.createdAt - a.createdAt));

export const entriesIn = (period) => entries().filter((e) => contains(period, e.date));
export const entriesFor = (accountId) =>
  entries().filter((e) => e.accountId === accountId || e.toAccountId === accountId);

export const sumOf = (list) => list.reduce((sum, e) => sum + e.units, 0);
export const spentIn = (list) => sumOf(list.filter((e) => e.type === 'expense'));

/** Money moved between your own accounts is neither spent nor received. */
export function totals(list) {
  const spent = spentIn(list);
  const received = sumOf(list.filter((e) => e.type === 'income'));
  return { spent, received, kept: received - spent };
}

/** [{ category, units, count, share }], biggest first. */
export function byCategory(list, type) {
  const groups = new Map();
  let all = 0;
  for (const e of list) {
    if (e.type !== type) continue;
    const group = groups.get(e.categoryId) ?? { category: category(e.categoryId), units: 0, count: 0 };
    group.units += e.units;
    group.count += 1;
    all += e.units;
    groups.set(e.categoryId, group);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, share: g.units / all }))
    .sort((a, b) => b.units - a.units);
}

/** [{ key, note, entries, units, categoryId }], biggest first. Those without a note count as one, and capitals
    make no difference. There's only a categoryId if they're all in the same one. */
export const byNote = (list) => [...Map.groupBy(list, (e) => e.note?.trim().toLowerCase() ?? '')]
  .map(([key, same]) => {
    const [{ note, categoryId }] = same;
    return { key, note, entries: same, units: sumOf(same), categoryId: same.every((e) => e.categoryId === categoryId) ? categoryId : undefined };
  })
  .sort((a, b) => b.units - a.units);

/** What an entry does to one account: + in, − out. */
export function effectOn(accountId, e) {
  let change = 0;
  if (e.accountId === accountId) change += e.type === 'income' ? e.units : -e.units;
  if (e.type === 'transfer' && e.toAccountId === accountId) change += e.units;
  return change;
}

export function balance(accountId, day = today()) {
  let total = account(accountId)?.opening ?? 0;
  for (const e of entries()) if (e.date <= day) total += effectOn(accountId, e);
  return total;
}

/** Total across all accounts at the end of each given day. The days have to be in order, earliest
    first, so that going through the entries once is enough for all of them. */
export function worthOn(days) {
  const list = entries();
  let next = list.length - 1; // the oldest, as the newest come first
  let worth = accounts().reduce((sum, a) => sum + a.opening, 0);
  return days.map((day) => {
    for (; next >= 0 && list[next].date <= day; next--) {
      const { type, units } = list[next];
      if (type !== 'transfer') worth += type === 'income' ? units : -units;
    }
    return worth;
  });
}

/** How a budget is doing. `pace` is how much of the period has gone by. Being nearly used up
    only matters if there's more of the month left than there is of the budget. */
export function budgetStatus(limit, spent, period) {
  const now = today();
  const pace = contains(period, now) ? (daysBetween(period.from, now) + 1) / lengthOf(period) : 1;
  const used = spent / limit;
  const state = spent > limit ? 'over' : used >= 0.85 && used > pace ? 'near' : 'ok';
  return { limit, spent, left: limit - spent, used, pace, state };
}

/** Average spent per month over the last three full months, or null with no history. */
export function usualSpend(categoryId, monthKey) {
  const { monthStart } = settings();
  const periods = [1, 2, 3].map((n) => monthPeriod(addMonths(monthKey, -n), monthStart));
  const oldest = entries().at(-1)?.date;
  const usable = periods.filter((p) => oldest && oldest <= p.from);
  if (!usable.length) return null;
  const spent = usable.map((p) =>
    spentIn(entriesIn(p).filter((e) => categoryId === 'total' || e.categoryId === categoryId)));
  return spent.reduce((a, b) => a + b, 0) / usable.length;
}

/* ---- Changing ------------------------------------------------------------------------ */

export const saveSettings = (patch) => commit([put('settings', { ...settings(), ...patch })]);
export const deviceChange = (patch) => put('device', { ...device(), ...patch });
export const saveDevice = (patch) => write([deviceChange(patch)]);

/** Removes a category and moves everything filed under it to another one. */
export function removeCategory(id, moveTo) {
  const now = Date.now();
  const refile = (table) => [...data[table].values()]
    .filter((row) => row.categoryId === id)
    .map((row) => put(table, { ...row, categoryId: moveTo, updatedAt: now }));
  return commit([del('categories', id), del('budgets', id), ...refile('entries'), ...refile('repeats')]);
}

/** An account that's in use can be closed but not deleted. Still, one device can delete an account while
    another has something new in it. Once everything has arrived, that account comes back as a closed
    one. gone: [{ was, at }], the accounts deleted elsewhere, as they were here, and when that was. */
export async function keepUsedAccounts(gone) {
  const back = gone.filter(({ was: { id } }) => !account(id) && [data.entries, data.repeats]
    .some((table) => [...table.values()].some((row) => row.accountId === id || row.toAccountId === id)));
  if (!back.length) return;
  // The later change wins, so this can't be earlier than the deletion, even if this phone's clock is behind.
  const now = Math.max(Date.now(), ...back.map(({ at }) => at));
  await commit(back.map(({ was }) => put('accounts', { ...was, archived: true })), now);
}

/** Adds the starter categories that came out after these records were started. It happens once,
    so any you delete stay deleted. With cloud storage on, wait until just after a sync, or two
    devices could disagree about whether it's been done. */
export async function addNewStarters() {
  const since = settings()?.starterSet ?? 1;
  if (!settings() || since >= STARTER_SET) return;
  const changes = [put('settings', { ...settings(), starterSet: STARTER_SET })];
  for (const [type, last] of Object.entries(FALLBACK)) {
    const mine = categoriesOf(type);
    const names = new Set(mine.map((c) => c.name.toLowerCase())); // you may have made your own Pets already
    const fresh = starterCategories(since).filter((c) => c.type === type && !category(c.id) && !names.has(c.name.toLowerCase()));
    // Your own order stays as it is. The new ones go at the end, but before Other.
    const at = mine.at(-1)?.id === last ? mine.length - 1 : mine.length;
    [...mine.slice(0, at), ...fresh, ...mine.slice(at)].forEach((c, order) => {
      if (c.order !== order || fresh.includes(c)) changes.push(put('categories', { ...c, order }));
    });
  }
  await commit(changes);
}

/** Adds any repeating entries that have come due, and returns how many. With cloud storage on, this copy may
    be out of date: another device may have stopped a repeat, or corrected what it added. So then they wait
    until just after a sync, except `saved`, the repeat that was changed here a moment ago. */
export async function postDue({ synced = false, saved } = {}) {
  const day = today();
  const changes = [];
  let added = 0;
  for (const rule of data.repeats.values()) {
    if (rule.next > day || (cloudLogin() && !synced && rule.id !== saved)) continue;
    const due = collectDue(rule, day);
    const fresh = due.entries.filter((e) => !data.entries.has(e.id)); // one that's here may have been corrected
    changes.push(...fresh.map((e) => put('entries', e)), put('repeats', due.repeat));
    added += fresh.filter(inSight).length;
  }
  if (changes.length) await commit(changes);
  return added;
}

/** Repeats due in the next `days` days, and any that are due but still waiting for a sync. */
export const comingUp = (days = 7) => {
  const now = today();
  return repeats().filter((r) => (r.next > now || cloudLogin()) && r.next <= addDays(now, days));
};

/** Entries added or changed since the last backup. */
export const unsavedCount = () => {
  const since = device().backedUpAt ?? 0;
  return entries().filter((e) => e.updatedAt > since).length;
};
