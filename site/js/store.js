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
let revision = 0;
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
  revision++;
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
  }
  revision++;
  peers?.postMessage('changed');
  // The queue and the sync position aren't on any screen, so they needn't redraw one.
  if (changes.some((c) => RECORDS.includes(c.table) || c.row?.id === 'device')) announce();
}

/** Saves changes together, and queues them for the cloud in the same step if it's on. */
export async function commit(changes) {
  const at = Date.now();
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

/** Remembers a computed list until the next change. */
function derived(compute) {
  let at = -1;
  let value;
  return () => {
    if (at !== revision) [value, at] = [compute(), revision];
    return value;
  };
}

const byOrder = (a, b) => a.order - b.order;

export const newId = () => crypto.randomUUID();
export const settings = () => data.settings.get('main');
export const device = derived(() => ({ ...starterDevice(), ...data.device.get('device') }));
export const account = (id) => data.accounts.get(id);
export const category = (id) => data.categories.get(id);
export const budget = (id) => data.budgets.get(id);

/** Accounts can be turned off in Settings, for anyone who only wants to record what they spend and
    receive. They're still kept underneath, but they and any moves between them stay out of sight. */
export const usesAccounts = () => settings()?.useAccounts !== false;
const inSight = (row) => row.type !== 'transfer' || usesAccounts();

export const accounts = derived(() => [...data.accounts.values()].sort(byOrder));
export const openAccounts = derived(() => accounts().filter((a) => !a.archived));
const sortedCategories = derived(() => [...data.categories.values()].sort(byOrder));
export const categoriesOf = (type) => sortedCategories().filter((c) => c.type === type);
export const budgets = derived(() => [...data.budgets.values()]);
export const repeats = derived(() =>
  [...data.repeats.values()].filter(inSight).sort((a, b) => a.next.localeCompare(b.next)));

/** All entries, newest first. */
export const entries = derived(() =>
  [...data.entries.values()].filter(inSight).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt));

export const entriesIn = (period) => entries().filter((e) => contains(period, e.date));
export const entriesFor = (accountId) =>
  entries().filter((e) => e.accountId === accountId || e.toAccountId === accountId);

const sumOf = (list) => list.reduce((sum, e) => sum + e.units, 0);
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

/** What an entry does to one account: + in, − out. */
export function effectOn(accountId, e) {
  let change = 0;
  if (e.accountId === accountId) change += e.type === 'income' ? e.units : -e.units;
  if (e.type === 'transfer' && e.toAccountId === accountId) change += e.units;
  return change;
}

export function balance(accountId, day = today()) {
  return entriesFor(accountId)
    .filter((e) => e.date <= day)
    .reduce((sum, e) => sum + effectOn(accountId, e), account(accountId)?.opening ?? 0);
}

/** Total across all accounts at the end of each given day. */
export function worthOn(days) {
  const opening = accounts().reduce((sum, a) => sum + a.opening, 0);
  return days.map((day) => entries().reduce((sum, e) => {
    if (e.date > day || e.type === 'transfer') return sum;
    return sum + (e.type === 'income' ? e.units : -e.units);
  }, opening));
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

/** Adds any repeating entries that have come due. Runs whenever the app is opened. */
export async function postDue() {
  const day = today();
  const changes = [];
  let added = 0;
  for (const rule of data.repeats.values()) {
    if (rule.next > day) continue;
    const due = collectDue(rule, day);
    changes.push(...due.entries.map((e) => put('entries', e)), put('repeats', due.repeat));
    added += due.entries.filter(inSight).length;
  }
  if (changes.length) await commit(changes);
  return added;
}

/** Repeats due in the next `days` days. */
export const comingUp = (days = 7) => {
  const now = today();
  return repeats().filter((r) => r.next > now && r.next <= addDays(now, days));
};

/** Entries added or changed since the last backup. */
export const unsavedCount = () => {
  const since = device().backedUpAt ?? 0;
  return entries().filter((e) => e.updatedAt > since).length;
};
