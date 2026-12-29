// Keeps this phone and your Cloudflare database in step.
//
// The phone always works from its own copy, so the app is quick and works offline. Changes
// wait in a queue and go up when there's a connection, and anything new from your other
// devices comes down in the same trip.

import { addNewStarters, cloudLogin, del, put, record, RECORDS, snapshot, waiting, whenQueued, writeQuietly } from './store.js';

const BATCH = 400;
const ROUNDS = 600_000; // how slow to make each password guess for an attacker
const encoder = new TextEncoder();

let busy = false;
let problem = null; // 'offline', 'password', 'database', 'missing' or 'server'
let changed = () => {};
export const whenCloudChanges = (fn) => { changed = fn; };

/** `problem` leaves out being offline, which sorts itself out. */
export const cloudState = () => ({
  on: Boolean(cloudLogin()),
  busy,
  offline: problem === 'offline',
  problem: problem === 'offline' ? null : problem,
  waiting: waiting().length,
  syncedAt: cloudLogin()?.syncedAt ?? null,
});

class CloudError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

async function call(name, { key, body } = {}) {
  let response;
  const text = body && JSON.stringify(body);
  try {
    response = await fetch(`api/${name}`, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body && { 'Content-Type': 'application/json' }), ...(key && { Authorization: `Bearer ${key}` }) },
      body: text,
      cache: 'no-store',
      keepalive: Boolean(text) && text.length < 60_000, // lets a small save finish as the app closes
    });
  } catch {
    throw new CloudError('offline');
  }
  // A plain web host answers with a page rather than data, which means there's no server side.
  if (!response.headers.get('Content-Type')?.includes('application/json')) throw new CloudError('missing');
  const reply = await response.json();
  if (!response.ok) throw new CloudError(reply.error ?? 'server');
  return reply;
}

/* ---- Turning it on ------------------------------------------------------------------- */

const toHex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
const fromHex = (text) => Uint8Array.from(text.match(/../g), (pair) => parseInt(pair, 16));

/** Turns a password into the key that opens the database. Slow on purpose. */
async function keyFrom(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(salt), iterations: ROUNDS }, material, 256);
  return toHex(new Uint8Array(bits));
}

/** 'new' (needs a password), 'existing', 'database' (none connected), 'missing' or 'offline'. */
export async function checkCloud() {
  try {
    const { database, claimed } = await call('status');
    return !database ? 'database' : claimed ? 'existing' : 'new';
  } catch (error) {
    return error.code ?? 'server';
  }
}

/** First device: sets the password, then sends everything up. */
export async function startCloud(password) {
  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
  const key = await keyFrom(password, salt);
  await call('claim', { key, body: { salt } });
  await join(key);
}

/** Any other device, or this one again. */
export async function joinCloud(password) {
  const { salt } = await call('status');
  if (!salt) throw new CloudError('database');
  await join(await keyFrom(password, salt));
}

/** Brings the two copies together without losing anything from either. */
async function join(key) {
  const down = [];
  let reply = { cursor: 0, more: true };
  while (reply.more) {
    reply = await call('sync', { key, body: { since: reply.cursor, changes: [] } });
    down.push(...reply.records);
  }
  const at = Date.now();
  const queue = (table, id) => put('outbox', { id: `${table}/${id}`, table, record: id, at });
  const changes = [];
  const known = new Set();
  for (const r of down) {
    known.add(`${r.kind}/${r.id}`);
    const mine = record(r.kind, r.id);
    // The cloud's copy wins unless this phone's entry was edited more recently.
    if (mine?.updatedAt > (r.body?.updatedAt ?? r.changed)) changes.push(queue(r.kind, r.id));
    else changes.push(r.body ? put(r.kind, r.body) : del(r.kind, r.id));
  }
  const mine = snapshot();
  for (const table of RECORDS) {
    for (const row of mine[table]) if (!known.has(`${table}/${row.id}`)) changes.push(queue(table, row.id));
  }
  changes.push(put('device', { id: 'cloud', key, cursor: reply.cursor, syncedAt: at }));
  await writeQuietly(changes);
  await sync();
}

/** Stops syncing. Both copies stay as they are. */
export async function leaveCloud() {
  problem = null;
  await writeQuietly([del('device', 'cloud'), ...waiting().map((item) => del('outbox', item.id))]);
  changed();
}

/* ---- Staying in step ------------------------------------------------------------------- */

let running = null;
let again = false;
let timer;

export function sync() {
  if (!cloudLogin()) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = trip().finally(() => {
    running = null;
    if (again) {
      again = false;
      sync();
    }
  });
  return running;
}

async function trip() {
  clearTimeout(timer);
  busy = true;
  changed();
  try {
    let more = true;
    while (more && cloudLogin()) {
      const { key, cursor } = cloudLogin();
      const sending = waiting().slice(0, BATCH);
      const reply = await call('sync', { key, body: { since: cursor, changes: sending.map(asChange) } });
      await take(reply, sending);
      more = reply.more || waiting().length > 0;
    }
    problem = null;
    await addNewStarters();
  } catch (error) {
    if (!(error instanceof CloudError)) console.error(error);
    problem = error.code ?? 'server';
    if (problem === 'server') timer = setTimeout(sync, 30_000);
  } finally {
    busy = false;
    changed();
  }
}

const asChange = ({ table, record: id, at }) => ({ kind: table, id, changed: at, body: record(table, id) ?? null });

async function take({ records, cursor }, sent) {
  const delivered = new Set(sent.filter((item) => record('outbox', item.id)?.at === item.at).map((item) => item.id));
  const changes = [...delivered].map((id) => del('outbox', id));
  for (const r of records) {
    const id = `${r.kind}/${r.id}`;
    if (record('outbox', id) && !delivered.has(id)) continue; // changed here again since, so ours goes up next
    if (JSON.stringify(record(r.kind, r.id) ?? null) === JSON.stringify(r.body)) continue;
    changes.push(r.body ? put(r.kind, r.body) : del(r.kind, r.id));
  }
  if (cloudLogin()) changes.push(put('device', { ...cloudLogin(), cursor, syncedAt: Date.now() }));
  await writeQuietly(changes);
}

/** Starts syncing for good: now, after each change, and whenever the app or network returns. */
export function keepInStep() {
  whenQueued(() => {
    clearTimeout(timer);
    timer = setTimeout(sync, 900);
    changed();
  });
  addEventListener('online', sync);
  document.addEventListener('visibilitychange', () => {
    // Leaving the app is the last chance to send what's waiting. Coming back, look for news.
    if (document.visibilityState === 'visible' || waiting().length) sync();
  });
  sync();
}

/** Words for each problem, for the Cloud storage page. */
export const PROBLEMS = {
  password: 'The password for your database has changed. Sign in again.',
  database: 'No database is connected to this address any more.',
  missing: 'This address has no server side, so nothing can be saved to the cloud.',
  server: 'Cloudflare couldn’t save just now. Cairn will keep trying.',
};

export const cloudIcon = ({ on, problem: trouble, offline, waiting: queue }) =>
  (!on ? 'cloud' : trouble || offline ? 'cloudoff' : queue ? 'cloud' : 'cloudon');
