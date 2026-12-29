// Backups. The phone holds the only copy of the records, so these files are the safety net.

import { h } from './dom.js';
import { ACCOUNT_KINDS, FALLBACK, modernCategory, starterCategories, starterSettings } from './defaults.js';
import { CATEGORY_ICONS } from './icons.js';
import { decimals, toNumber } from './money.js';
import { EVERY } from './repeats.js';
import { account, category, entries, settings, snapshot, usesAccounts } from './store.js';
import { isIOS } from './platform.js';

const FORMAT = 1;

export const makeBackup = () =>
  JSON.stringify({ app: 'cairn', format: FORMAT, savedAt: new Date().toISOString(), ...snapshot() });

/** Hands a file to the person: the share sheet on iPhone, a download elsewhere.
    Resolves false if they back out. */
export async function saveFile(name, text, type) {
  const file = new File([text], name, { type });
  if (isIOS && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (error) {
      if (error.name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

export class BackupError extends Error {}

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const isDay = (value) =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
const isAmount = (value) => Number.isSafeInteger(value) && value > 0;
const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const rows = (value) => (Array.isArray(value) ? value.filter((row) => row && typeof row === 'object') : []);

/** Reads a backup file and checks every record in it, so a damaged or edited file can't
    break the app. Returns { data, savedAt, skipped }. */
export function readBackup(contents) {
  let raw;
  try { raw = JSON.parse(contents); } catch { /* reported below */ }
  if (raw?.app !== 'cairn' || !Array.isArray(raw.entries)) {
    throw new BackupError('That file isn’t a Cairn backup.');
  }
  if (raw.format > FORMAT) {
    throw new BackupError('That backup comes from a newer version of Cairn. Update this one first.');
  }

  const accounts = rows(raw.accounts)
    .filter((a) => text(a.id, 80) && text(a.name, 40))
    .map((a, order) => ({
      id: a.id,
      name: text(a.name, 40),
      kind: pick(a.kind, Object.keys(ACCOUNT_KINDS), 'bank'),
      opening: Number.isSafeInteger(a.opening) ? a.opening : 0,
      order: Number.isFinite(a.order) ? a.order : order,
      archived: a.archived === true,
    }));
  if (!accounts.length) throw new BackupError('That backup has no accounts in it, so it can’t be restored.');

  const categories = rows(raw.categories)
    .filter((c) => text(c.id, 80) && text(c.name, 24) && ['expense', 'income'].includes(c.type))
    .map((c, order) => modernCategory({
      id: c.id,
      type: c.type,
      name: text(c.name, 24),
      icon: pick(c.icon, Object.keys(CATEGORY_ICONS), 'dots'),
      hue: c.hue,
      stone: c.stone, // what backups from the first version have instead
      order: Number.isFinite(c.order) ? c.order : order,
    }));
  for (const starter of starterCategories()) { // the two fallbacks must always exist
    if (Object.values(FALLBACK).includes(starter.id) && !categories.some((c) => c.id === starter.id)) {
      categories.push(starter);
    }
  }

  const accountIds = new Set(accounts.map((a) => a.id));
  const typeOf = new Map(categories.map((c) => [c.id, c.type]));

  /** The fields an entry and a repeat share, or null if the record can't be used. */
  const clean = (e) => {
    if (!text(e.id, 120) || !isAmount(e.units) || !accountIds.has(e.accountId)) return null;
    const base = { id: e.id, type: e.type, units: e.units, accountId: e.accountId, note: text(e.note, 120) };
    if (e.type === 'transfer') {
      return accountIds.has(e.toAccountId) && e.toAccountId !== e.accountId
        ? { ...base, toAccountId: e.toAccountId } : null;
    }
    if (!Object.hasOwn(FALLBACK, e.type)) return null;
    return { ...base, categoryId: typeOf.get(e.categoryId) === e.type ? e.categoryId : FALLBACK[e.type] };
  };

  const cleanEntries = rows(raw.entries).map((e) => {
    const base = clean(e);
    if (!base || !isDay(e.date)) return null;
    const createdAt = Number.isFinite(e.createdAt) ? e.createdAt : 0;
    return {
      ...base,
      date: e.date,
      createdAt,
      updatedAt: Number.isFinite(e.updatedAt) ? e.updatedAt : createdAt,
      ...(typeof e.repeatId === 'string' ? { repeatId: e.repeatId } : {}),
      ...(typeof e.importId === 'string' ? { importId: e.importId } : {}),
    };
  }).filter(Boolean);

  const repeats = rows(raw.repeats).map((r) => {
    const base = clean(r);
    if (!base || !isDay(r.next) || !Object.hasOwn(EVERY, r.every)) return null;
    const anchor = Number.isInteger(r.anchor) && r.anchor >= 1 && r.anchor <= 31 ? r.anchor : Number(r.next.slice(8));
    return { ...base, every: r.every, anchor, next: r.next };
  }).filter(Boolean);

  const budgets = rows(raw.budgets)
    .filter((b) => isAmount(b.units) && (b.id === 'total' || typeOf.get(b.id) === 'expense'))
    .map((b) => ({ id: b.id, units: b.units }));

  const old = rows(raw.settings)[0] ?? {};
  const known = Intl.supportedValuesOf('currency');
  const savedAt = Date.parse(raw.savedAt) || Date.now();
  const restored = {
    ...starterSettings(pick(old.currency, known, 'USD')),
    monthStart: Number.isInteger(old.monthStart) && old.monthStart >= 1 && old.monthStart <= 28 ? old.monthStart : 1,
    weekStart: pick(old.weekStart, [0, 1, 6], 1),
    startedAt: Number.isFinite(old.startedAt) ? old.startedAt : savedAt,
    starterSet: Number.isInteger(old.starterSet) ? old.starterSet : 1,
    ...(old.useAccounts === false && { useAccounts: false }),
  };

  return {
    data: { settings: [restored], accounts, categories, entries: cleanEntries, budgets, repeats },
    savedAt,
    skipped: raw.entries.length - cleanEntries.length,
  };
}

const TYPE_NAMES = { expense: 'Spent', income: 'Received', transfer: 'Moved' };

/** Quotes a cell where needed, and stops a note such as "=1+1" running as a formula. */
export function csvCell(value) {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function toCsv() {
  const { currency } = settings();
  const accounts = usesAccounts();
  const lines = [...entries()].reverse().map((e) => [
    e.date,
    TYPE_NAMES[e.type],
    toNumber(e.type === 'expense' ? -e.units : e.units).toFixed(decimals()),
    currency,
    csvCell(category(e.categoryId)?.name ?? ''),
    ...(accounts ? [csvCell(account(e.accountId)?.name ?? ''), csvCell(account(e.toAccountId)?.name ?? '')] : []),
    csvCell(e.note ?? ''),
  ].join(','));
  const headings = `Date,Type,Amount,Currency,Category,${accounts ? 'Account,To account,' : ''}Note`;
  // The leading mark tells Excel the file is UTF-8.
  return `\uFEFF${[headings, ...lines].join('\r\n')}\r\n`;
}
