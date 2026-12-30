// Signs people in, and keeps this phone in step with their records in the Cloudflare database.
//
// The phone always works from its own copy, so the app is quick and works offline. Changes
// wait in a queue and go up when there's a connection, and anything new from your other
// devices comes down in the same trip.

import {
  addNewStarters, clearOut, cloudLogin, del, keepUsedAccounts, postDue, put, record, RECORDS, snapshot, waiting, whenQueued,
  writeQuietly,
} from './store.js';

const BATCH = 400;
const ROUNDS = 600_000; // how slow to make each password guess for an attacker
const encoder = new TextEncoder();

let busy = false;
let problem = null; // 'offline', 'password', 'database', 'missing' or 'server'
let changed = () => {};
export const whenCloudChanges = (fn) => { changed = fn; };
let repeatsAdded = () => {};
/** Tells `fn` how many repeating entries were added after each sync. */
export const whenRepeatsAdded = (fn) => { repeatsAdded = fn; };

/** `problem` leaves out being offline, which sorts itself out. `me` is who's signed in. */
export const cloudState = () => ({
  on: Boolean(cloudLogin()),
  me: cloudLogin()?.me ?? null,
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
      // Lets a small save finish as the app closes. Browsers refuse it over 64 KB, and one Chinese
      // character takes up three bytes.
      keepalive: Boolean(text) && encoder.encode(text).length < 60_000,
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

/* ---- Signing in ---------------------------------------------------------------------- */

const toHex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
const fromHex = (text) => Uint8Array.from(text.match(/../g), (pair) => parseInt(pair, 16));

/** Turns a password into the key that opens someone's records. Slow on purpose. */
async function keyFrom(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(salt), iterations: ROUNDS }, material, 256);
  return toHex(new Uint8Array(bits));
}

async function newKey(password) {
  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, key: await keyFrom(password, salt) };
}

/** `found` is 'new' (nobody has set a password yet), 'existing', 'database' (none connected),
    'missing' or 'offline'. `name` is one to suggest for signing in, if there is one. */
export async function checkCloud() {
  try {
    const { database, claimed, name } = await call('status');
    return { found: !database ? 'database' : claimed ? 'existing' : 'new', name };
  } catch (error) {
    return { found: error.code ?? 'server' };
  }
}

// These three check who someone is and fetch everything they have in the database. Nothing on
// this phone changes until that is handed to moveIn.

/** The first person of all, who becomes the owner. */
export async function setUp(name, password) {
  const { salt, key } = await newKey(password);
  await call('claim', { key, body: { name, salt } });
  return fetchAll(key);
}

export async function signIn(name, password) {
  const { salt } = await call('salt', { body: { name } });
  return fetchAll(await keyFrom(password, salt));
}

/** Someone who was given a code. openInvitation says who it's for. */
export const openInvitation = (code) => call('invitation', { body: { code } });
export async function acceptInvitation(code, password) {
  const { salt, key } = await newKey(password);
  await call('join', { key, body: { code, salt } });
  return fetchAll(key);
}

async function fetchAll(key) {
  const records = [];
  let reply = { cursor: 0, more: true };
  while (reply.more) {
    reply = await call('sync', { key, body: { since: reply.cursor, changes: [] } });
    records.push(...reply.records);
  }
  return { key, me: reply.me, cursor: reply.cursor, records };
}

let visit = 0; // goes up each time someone signs in or out

/** Signs someone in on this phone. What's here already is brought together with their records
    without losing anything from either, or taken off the phone if `keep` is false. */
export async function moveIn({ key, me, cursor, records }, { keep = true } = {}) {
  visit += 1;
  const at = Date.now();
  const login = put('device', { id: 'cloud', key, me, cursor, syncedAt: at });
  if (!keep) {
    await writeQuietly([...clearOut(), ...records.filter((r) => r.body).map((r) => put(r.kind, r.body)), login]);
    return sync();
  }

  const same = cloudLogin()?.me?.id === me.id; // the same person, back with a new password perhaps
  const queue = (table, id) => put('outbox', { id: `${table}/${id}`, table, record: id, at });
  const changes = same ? [] : waiting().map((item) => del('outbox', item.id));
  const known = new Set();
  for (const r of records) {
    known.add(`${r.kind}/${r.id}`);
    if (same && record('outbox', `${r.kind}/${r.id}`)?.at > r.changed) continue; // ours is about to go up
    // The cloud's copy wins unless this phone's entry was edited more recently.
    if (record(r.kind, r.id)?.updatedAt > (r.body?.updatedAt ?? r.changed)) changes.push(queue(r.kind, r.id));
    else changes.push(r.body ? put(r.kind, r.body) : del(r.kind, r.id));
  }
  const mine = snapshot();
  for (const table of RECORDS) {
    for (const row of mine[table]) if (!known.has(`${table}/${row.id}`)) changes.push(queue(table, row.id));
  }
  await keepUsedAccounts(await receive(records, [...changes, login]));
  return sync();
}

/** Signs out. The records stay in the database, and `clear` takes this phone's copy away, so
    whoever uses it next starts with nothing. */
export async function signOut({ clear = false } = {}) {
  visit += 1;
  problem = null;
  await writeQuietly(clear ? clearOut() : [del('device', 'cloud'), ...waiting().map((item) => del('outbox', item.id))]);
  changed();
}

/* ---- Names, passwords and people ------------------------------------------------------- */

const ask = (name, body = {}) => call(name, { key: cloudLogin().key, body });

/** Without a password, only the name changes. */
export async function changeSignIn(name, password) {
  const fresh = password && await newKey(password);
  const { me } = await ask('me', { name, ...fresh });
  await writeQuietly([put('device', { ...cloudLogin(), me, ...(fresh && { key: fresh.key }) })]);
  sync();
}

export const listPeople = async () => (await ask('people')).people;
/** who: { name } for someone new, or { id } for a new code. */
export const invite = (who) => ask('invite', who);
/** Takes someone and all their records out of the database. */
export const removePerson = (id) => ask('remove', { id });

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
  const started = visit;
  clearTimeout(timer);
  busy = true;
  changed();
  try {
    let more = true;
    const gone = []; // accounts deleted on another device
    while (more && cloudLogin()) {
      const { key, cursor } = cloudLogin();
      const sending = waiting().slice(0, BATCH);
      const reply = await call('sync', { key, body: { since: cursor, changes: sending.map(asChange) } });
      // Someone may have signed out while that was on its way, here or in another tab. If so, what
      // came isn't for whoever has the phone now.
      if (visit !== started || !cloudLogin() || (cloudLogin().me && cloudLogin().me.id !== reply.me?.id)) return;
      gone.push(...await take(reply, sending));
      more = reply.more || waiting().length > 0;
    }
    problem = null;
    if (visit !== started) return; // those accounts aren't for whoever has signed in since
    await keepUsedAccounts(gone);
    await addNewStarters();
    repeatsAdded(await postDue({ synced: true }));
  } catch (error) {
    if (!(error instanceof CloudError)) console.error(error);
    if (visit !== started) return;
    problem = error.code ?? 'server';
    if (problem === 'server') timer = setTimeout(sync, 30_000);
  } finally {
    busy = false;
    changed();
  }
}

const asChange = ({ table, record: id, at }) => ({ kind: table, id, changed: at, body: record(table, id) ?? null });

async function take({ records, cursor, me }, sent) {
  const delivered = new Set(sent.filter((item) => record('outbox', item.id)?.at === item.at).map((item) => item.id));
  const changes = [...delivered].map((id) => del('outbox', id));
  for (const r of records) {
    const id = `${r.kind}/${r.id}`;
    if (record('outbox', id) && !delivered.has(id)) continue; // changed here again since, so ours goes up next
    if (JSON.stringify(record(r.kind, r.id) ?? null) === JSON.stringify(r.body)) continue;
    changes.push(r.body ? put(r.kind, r.body) : del(r.kind, r.id));
  }
  if (cloudLogin()) changes.push(put('device', { ...cloudLogin(), me, cursor, syncedAt: Date.now() }));
  return receive(records, changes);
}

/** Saves the changes that records from the cloud make here. Gives back what keepUsedAccounts needs. */
async function receive(records, changes) {
  const gone = records.filter((r) => r.kind === 'accounts' && !r.body)
    .map((r) => ({ was: record('accounts', r.id), at: r.changed })).filter(({ was }) => was);
  await writeQuietly(changes);
  return gone;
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
  password: 'Your name and password don’t work any more. If you changed them on another device, sign in again here.',
  database: 'No database is connected to this address any more.',
  missing: 'This address has no server side, so nothing can be saved to the cloud.',
  server: 'Cloudflare couldn’t save just now. Cairn will keep trying.',
};

export const cloudIcon = ({ on, problem: trouble, offline, waiting: queue }) =>
  (!on ? 'cloud' : trouble || offline ? 'cloudoff' : queue ? 'cloud' : 'cloudon');
