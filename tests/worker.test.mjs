// Checks the server side against a real SQLite database: node --test tests/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { d1 } from './server.mjs';

let copy = 0;
/** A fresh server with its own empty database. */
async function server(DB = d1()) {
  const { default: worker } = await import(`../site/_worker.js?copy=${copy++}`);
  const env = { DB, ASSETS: { fetch: async () => new Response('a file') } };
  const call = async (name, { key, body, method = body === undefined ? 'GET' : 'POST' } = {}) => {
    const response = await worker.fetch(new Request(`https://cairn.test/api/${name}`, {
      method,
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }), env);
    return { status: response.status, ...(await response.json()) };
  };
  return { call, DB, worker, env };
}

const KEY = 'a1'.repeat(32);
const OTHER = 'b2'.repeat(32);
const SALT = '0f'.repeat(16);
const claimed = async () => {
  const s = await server();
  assert.equal((await s.call('claim', { key: KEY, body: { salt: SALT } })).status, 201);
  s.sync = (since, changes = [], key = KEY) => s.call('sync', { key, body: { since, changes } });
  return s;
};
const entry = (id, changed, fields = {}) => ({
  kind: 'entries', id, changed, body: { id, type: 'expense', units: 12500, date: '2026-12-29', categoryId: 'food', accountId: 'bank', note: 'Lunch', ...fields },
});

test('says so plainly when no database is connected', async () => {
  const s = await server(null);
  s.env.DB = undefined;
  assert.deepEqual(await s.call('status'), { status: 200, database: false });
  assert.equal((await s.call('sync', { key: KEY, body: {} })).error, 'database');
});

test('everything outside /api/ is the app itself', async () => {
  const { worker, env } = await server();
  assert.equal(await (await worker.fetch(new Request('https://cairn.test/app.css'), env)).text(), 'a file');
});

test('the first password sticks and a second one changes nothing', async () => {
  const s = await server();
  assert.deepEqual(await s.call('status'), { status: 200, database: true, claimed: false, salt: null });
  assert.equal((await s.call('claim', { key: KEY, body: { salt: SALT } })).status, 201);
  assert.deepEqual(await s.call('status'), { status: 200, database: true, claimed: true, salt: SALT });
  assert.equal((await s.call('claim', { key: OTHER, body: { salt: SALT } })).status, 409);
  assert.equal((await s.call('sync', { key: OTHER, body: {} })).status, 401);
  assert.equal((await s.call('sync', { key: KEY, body: {} })).status, 200);
});

test('nothing gets in or out without the right key', async () => {
  const s = await server();
  assert.equal((await s.call('sync', { key: KEY, body: {} })).status, 401, 'before a password exists');
  await s.call('claim', { key: KEY, body: { salt: SALT } });
  for (const key of [undefined, '', 'x', OTHER, KEY.slice(0, -1), `${KEY}0`]) {
    assert.equal((await s.call('sync', { key, body: {} })).status, 401, String(key));
  }
  assert.equal(JSON.stringify(s.DB.raw.prepare('SELECT * FROM login').all()).includes(KEY), false, 'the key itself is never stored');
  assert.equal((await s.call('claim', { key: 'short', body: { salt: SALT } })).status, 400);
});

test('one phone’s records reach another, and aren’t echoed back to the sender', async () => {
  const s = await claimed();
  const sent = await s.sync(0, [entry('a', 10), entry('b', 11, { note: 'It’s "quoted"; DROP TABLE records;--' })]);
  assert.deepEqual(sent.records, []);
  assert.equal(sent.cursor, 2);
  const other = await s.sync(0);
  assert.deepEqual(other.records.map((r) => [r.id, r.body.note]), [['a', 'Lunch'], ['b', 'It’s "quoted"; DROP TABLE records;--']]);
  assert.deepEqual((await s.sync(other.cursor)).records, [], 'nothing new the second time');
});

test('the later change wins whichever arrives first', async () => {
  const s = await claimed();
  await s.sync(0, [entry('a', 200, { note: 'newer' })]);
  const late = await s.sync(1, [entry('a', 100, { note: 'older' })]); // a phone that was offline
  assert.equal(late.records[0].body.note, 'newer', 'the late phone is told about the winner');
  assert.equal((await s.sync(0)).records[0].body.note, 'newer');
  await s.sync(0, [entry('a', 300, { note: 'newest' })]);
  assert.equal((await s.sync(0)).records[0].body.note, 'newest');
});

test('deleting reaches the other phone', async () => {
  const s = await claimed();
  const first = await s.sync(0, [entry('a', 10)]);
  await s.sync(first.cursor, [{ kind: 'entries', id: 'a', changed: 20, body: null }]);
  assert.deepEqual((await s.sync(first.cursor)).records, [{ kind: 'entries', id: 'a', changed: 20, body: null }]);
});

test('a big upload comes back complete, in pages', async () => {
  const s = await claimed();
  for (let batch = 0; batch < 6; batch++) {
    const list = Array.from({ length: 400 }, (_, i) => entry(`e${batch}-${i}`, 1000 + i));
    assert.equal((await s.sync(0, list)).status, 200);
  }
  const seen = new Set();
  let reply = { cursor: 0, more: true };
  let trips = 0;
  while (reply.more) {
    reply = await s.sync(reply.cursor);
    reply.records.forEach((r) => seen.add(r.id));
    trips += 1;
  }
  assert.equal(seen.size, 2400);
  assert.equal(trips, 3);
  const { n, top } = s.DB.raw.prepare('SELECT COUNT(DISTINCT seq) AS n, MAX(seq) AS top FROM records').get();
  assert.deepEqual([n, top], [2400, 2400], 'every record has its own place in the order');
});

test('refuses anything malformed without saving part of it', async () => {
  const s = await claimed();
  const good = entry('a', 10);
  const bad = [
    { ...good, kind: 'login' }, { ...good, id: '' }, { ...good, id: 7 }, { ...good, changed: 1.5 }, { ...good, changed: '10' },
    { ...good, body: 'text' }, { ...good, body: [] }, { ...good, body: { id: 'other' } }, null, 5,
  ];
  for (const change of bad) assert.equal((await s.sync(0, [good, change])).status, 400, JSON.stringify(change));
  assert.equal((await s.sync(0, Array.from({ length: 501 }, (_, i) => entry(`x${i}`, 1)))).status, 400);
  assert.equal((await s.call('sync', { key: KEY, body: 'not json' })).status, 400);
  assert.equal((await s.call('sync', { key: KEY, body: `"${'x'.repeat(1_900_001)}"` })).status, 413);
  assert.equal((await s.call('sync', { key: KEY, method: 'GET' })).status, 404);
  assert.equal((await s.call('nonsense', { key: KEY, body: {} })).status, 404);
  assert.deepEqual((await s.sync(0)).records, []);
});

test('records read as plain columns in the Cloudflare console', async () => {
  const s = await claimed();
  await s.sync(0, [
    entry('a', 10),
    entry('b', 11, { type: 'transfer', categoryId: undefined, toAccountId: 'cash', note: '' }),
    entry('gone', 12), { kind: 'entries', id: 'gone', changed: 13, body: null },
    { kind: 'categories', id: 'food', changed: 1, body: { id: 'food', name: 'Food' } },
    { kind: 'accounts', id: 'bank', changed: 1, body: { id: 'bank', name: 'Bank' } },
    { kind: 'accounts', id: 'cash', changed: 1, body: { id: 'cash', name: 'Cash' } },
  ]);
  assert.deepEqual(s.DB.raw.prepare('SELECT * FROM entries ORDER BY type DESC').all().map((r) => ({ ...r })), [
    { date: '2026-12-29', type: 'spent', amount: 12.5, category: 'Food', account: 'Bank', to_account: null, note: 'Lunch' },
    { date: '2026-12-29', type: 'moved', amount: 12.5, category: null, account: 'Bank', to_account: 'Cash', note: '' },
  ]);
});
