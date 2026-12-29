// Checks the server side against a real SQLite database: node --test tests/

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
  const sync = (since, changes = [], key = KEY) => call('sync', { key, body: { since, changes } });
  const rows = (sql) => DB.raw.prepare(sql).all().map((row) => ({ ...row }));
  return { call, sync, rows, DB, worker, env };
}

const KEY = 'a1'.repeat(32);
const OTHER = 'b2'.repeat(32);
const THIRD = 'c3'.repeat(32);
const SALT = '0f'.repeat(16);
const MEI_SALT = '1e'.repeat(16);

/** A server that already belongs to someone. */
const claimed = async (name = 'Sam') => {
  const s = await server();
  assert.equal((await s.call('claim', { key: KEY, body: { name, salt: SALT } })).status, 201);
  return s;
};
/** The same, with a second person who has joined. */
const shared = async () => {
  const s = await claimed();
  const { code } = await s.call('invite', { key: KEY, body: { name: 'Mei' } });
  assert.equal((await s.call('join', { key: OTHER, body: { code, salt: MEI_SALT } })).status, 201);
  return s;
};
const entry = (id, changed, fields = {}) => ({
  kind: 'entries', id, changed, body: { id, type: 'expense', units: 12500, date: '2026-12-29', categoryId: 'food', accountId: 'bank', note: 'Lunch', ...fields },
});
const notes = (reply) => reply.records.map((r) => r.body.note);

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

/* ---- Signing in ------------------------------------------------------------------------ */

test('the first password makes someone the owner, and a second one changes nothing', async () => {
  const s = await server();
  assert.deepEqual(await s.call('status'), { status: 200, database: true, claimed: false, name: null });
  assert.equal((await s.call('claim', { key: KEY, body: { name: '  Sam ', salt: SALT } })).status, 201);
  assert.deepEqual(await s.call('status'), { status: 200, database: true, claimed: true, name: null }, 'and doesn’t say who that is');
  assert.equal((await s.call('claim', { key: OTHER, body: { name: 'Eve', salt: SALT } })).status, 409);
  assert.equal((await s.sync(0, [], OTHER)).status, 401);
  assert.deepEqual((await s.sync(0)).me, { id: 1, name: 'Sam', owner: true });
});

test('nothing gets in or out without the right key', async () => {
  const s = await server();
  assert.equal((await s.sync(0)).status, 401, 'before a password exists');
  await s.call('claim', { key: KEY, body: { name: 'Sam', salt: SALT } });
  for (const key of [undefined, '', 'x', OTHER, KEY.slice(0, -1), `${KEY}0`]) {
    for (const name of ['sync', 'me', 'people', 'invite', 'remove']) {
      assert.equal((await s.call(name, { key, body: { name: 'Eve', id: 1 } })).status, 401, `${name} with ${key}`);
    }
  }
  assert.equal(JSON.stringify(s.rows('SELECT * FROM people')).includes(KEY), false, 'the key itself is never stored');
  assert.equal((await s.call('claim', { key: 'short', body: { name: 'Sam', salt: SALT } })).status, 400);
});

test('a phone gets what it needs to sign in, and strangers can’t tell who is here', async () => {
  const s = await shared();
  const salt = async (name) => (await s.call('salt', { body: { name } })).salt;
  assert.deepEqual([await salt('Sam'), await salt('sam'), await salt(' MEI ')], [SALT, SALT, MEI_SALT], 'capitals and spaces don’t matter');
  await s.call('invite', { key: KEY, body: { name: 'Lee' } });
  const [unknown, again, invited] = [await salt('Eve'), await salt('eve'), await salt('Lee')];
  assert.match(unknown, /^[0-9a-f]{32}$/);
  assert.equal(unknown, again, 'the same answer each time, like a real one');
  assert.match(invited, /^[0-9a-f]{32}$/);
  assert.notEqual(unknown, invited);
});

test('changing a name or a password', async () => {
  const s = await shared();
  assert.deepEqual((await s.call('me', { key: OTHER, body: { name: 'Mei Ling' } })).me, { id: 2, name: 'Mei Ling', owner: false });
  assert.equal((await s.call('me', { key: OTHER, body: { name: 'SAM' } })).status, 409, 'names can’t be shared');
  assert.equal((await s.call('me', { key: OTHER, body: { name: '   ' } })).status, 400);
  assert.equal((await s.call('me', { key: OTHER, body: { name: 'Mei', key: THIRD } })).status, 400, 'a new key needs its salt');
  assert.equal((await s.call('me', { key: OTHER, body: { name: 'mei ling', key: THIRD, salt: SALT } })).status, 200, 'keeping a name isn’t taking it');
  assert.equal((await s.sync(0, [], OTHER)).status, 401, 'the old password stops working');
  assert.equal((await s.sync(0, [], THIRD)).me.name, 'mei ling');
});

/* ---- Sharing it ---------------------------------------------------------------------------- */

test('each person only ever reaches their own records', async () => {
  const s = await shared();
  const main = (currency) => ({ kind: 'settings', id: 'main', changed: 10, body: { id: 'main', currency } });
  await s.sync(0, [entry('same-id', 10, { note: 'Sam’s' }), main('MYR')]);
  await s.sync(0, [entry('same-id', 20, { note: 'Mei’s' }), entry('hers', 21), main('SGD')], OTHER);
  await s.sync(0, [{ kind: 'entries', id: 'hers', changed: 99, body: null }]); // the same id, in the wrong hands

  const sam = await s.sync(0);
  const mei = await s.sync(0, [], OTHER);
  assert.deepEqual(sam.records.map((r) => [r.id, r.body?.note ?? r.body?.currency ?? null]), [['same-id', 'Sam’s'], ['main', 'MYR'], ['hers', null]]);
  assert.deepEqual(mei.records.map((r) => [r.id, r.body.note ?? r.body.currency]), [['same-id', 'Mei’s'], ['hers', 'Lunch'], ['main', 'SGD']]);
  assert.deepEqual([sam.cursor, mei.cursor], [3, 3], 'and their changes are counted separately');
});

test('a code lets one person in, once', async () => {
  const s = await claimed();
  const made = await s.call('invite', { key: KEY, body: { name: 'Mei' } });
  assert.match(made.code, /^[2-9A-HJ-NP-Z]{8}$/);
  const typed = `${made.code.slice(0, 4)}-${made.code.slice(4)}`.toLowerCase();
  assert.deepEqual(await s.call('invitation', { body: { code: typed } }), { status: 200, name: 'Mei', back: false });
  assert.equal((await s.sync(0, [], OTHER)).status, 401, 'not before a password is chosen');
  assert.equal((await s.call('join', { key: OTHER, body: { code: typed, salt: SALT } })).status, 201);
  assert.deepEqual((await s.sync(0, [], OTHER)).me, { id: 2, name: 'Mei', owner: false });
  assert.equal((await s.call('join', { key: THIRD, body: { code: typed, salt: SALT } })).status, 404, 'used up');
  assert.equal((await s.call('invitation', { body: { code: typed } })).status, 404);
  for (const code of [undefined, null, '', 'WRONGONE', 7]) {
    assert.equal((await s.call('join', { key: THIRD, body: { code, salt: SALT } })).status, 404, String(code));
  }
});

test('codes run out, and a new one replaces the old', async () => {
  const s = await claimed();
  const first = await s.call('invite', { key: KEY, body: { name: 'Mei' } });
  assert.ok(first.ends - Date.now() > 6.9 * 86_400_000 && first.ends - Date.now() <= 7 * 86_400_000);
  s.DB.raw.exec('UPDATE people SET code_ends = 5 WHERE id = 2');
  assert.equal((await s.call('invitation', { body: { code: first.code } })).status, 404);
  assert.equal((await s.call('join', { key: OTHER, body: { code: first.code, salt: SALT } })).status, 404);
  assert.equal((await s.call('invite', { key: KEY, body: { name: 'mei' } })).status, 409, 'one of each name');
  const second = await s.call('invite', { key: KEY, body: { id: 2 } });
  assert.equal((await s.call('join', { key: OTHER, body: { code: second.code, salt: SALT } })).status, 201);
});

test('a forgotten password is replaced with a code, and the records stay', async () => {
  const s = await shared();
  await s.sync(0, [entry('a', 10)], OTHER);
  const { code } = await s.call('invite', { key: KEY, body: { id: 2 } });
  assert.equal((await s.sync(0, [], OTHER)).status, 200, 'the old password works until then');
  assert.equal((await s.call('invitation', { body: { code } })).back, true);
  await s.call('join', { key: THIRD, body: { code, salt: SALT } });
  assert.equal((await s.sync(0, [], OTHER)).status, 401);
  assert.deepEqual(notes(await s.sync(0, [], THIRD)), ['Lunch']);
});

test('only the owner manages people, and nobody can remove the owner', async () => {
  const s = await shared();
  const { people } = await s.call('people', { key: KEY, body: {} });
  assert.deepEqual(people.map((p) => [p.id, p.name, p.owner, p.active, p.code]), [[1, 'Sam', true, true, null], [2, 'Mei', false, true, null]]);
  assert.ok(people.every((p) => !('salt' in p) && !('fingerprint' in p)));
  for (const [name, body] of [['people', {}], ['invite', { name: 'Eve' }], ['invite', { id: 1 }], ['remove', { id: 1 }]]) {
    assert.equal((await s.call(name, { key: OTHER, body })).status, 403, name);
  }
  assert.equal((await s.call('remove', { key: KEY, body: { id: 1 } })).status, 403);
  assert.equal((await s.call('invite', { key: KEY, body: { id: 1 } })).status, 404, 'no code can take over the owner');
  assert.equal((await s.call('invite', { key: KEY, body: { id: 99 } })).status, 404);
  for (const id of [undefined, null, '2', {}, 1.5]) assert.equal((await s.call('remove', { key: KEY, body: { id } })).status, 400, String(id));
});

test('removing someone takes their records and nobody else’s', async () => {
  const s = await shared();
  await s.sync(0, [entry('a', 10), entry('b', 11)]);
  await s.sync(0, [entry('a', 10), entry('c', 12)], OTHER);
  assert.equal((await s.call('remove', { key: KEY, body: { id: 2 } })).status, 200);
  assert.equal((await s.sync(0, [], OTHER)).status, 401);
  assert.deepEqual(s.rows('SELECT person, id FROM person_records ORDER BY id'), [{ person: 1, id: 'a' }, { person: 1, id: 'b' }]);

  // Someone new must never be taken for the person who left.
  await s.call('invite', { key: KEY, body: { name: 'Mei' } });
  assert.equal(s.rows('SELECT MAX(id) AS id FROM people')[0].id, 3);
});

test('anyone but the owner can remove themselves', async () => {
  const s = await shared();
  await s.sync(0, [entry('a', 10)], OTHER);
  assert.equal((await s.call('remove', { key: OTHER, body: { id: 2 } })).status, 200);
  assert.deepEqual([s.rows('SELECT * FROM person_records').length, s.rows('SELECT name FROM people')], [0, [{ name: 'Sam' }]]);
});

/* ---- Keeping phones in step --------------------------------------------------------------------- */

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
  assert.deepEqual(notes(late), ['newer'], 'the late phone is told about the winner');
  assert.deepEqual(notes(await s.sync(0)), ['newer']);
  await s.sync(0, [entry('a', 300, { note: 'newest' })]);
  assert.deepEqual(notes(await s.sync(0)), ['newest']);
});

test('a phone whose clock is years ahead doesn’t win forever', async () => {
  const s = await claimed();
  const sent = await s.sync(0, [entry('a', Date.parse('2099-01-01'), { note: 'from the future' })]);
  assert.deepEqual(sent.records, [], 'and it isn’t told its own news');
  await new Promise((done) => setTimeout(done, 5));
  await s.sync(0, [entry('a', Date.now(), { note: 'corrected' })]);
  assert.deepEqual(notes(await s.sync(0)), ['corrected']);
});

test('deleting reaches the other phone', async () => {
  const s = await claimed();
  const first = await s.sync(0, [entry('a', 10)]);
  await s.sync(first.cursor, [{ kind: 'entries', id: 'a', changed: 20, body: null }]);
  assert.deepEqual((await s.sync(first.cursor)).records, [{ kind: 'entries', id: 'a', changed: 20, body: null }]);
});

test('deleting a row in the console doesn’t hide what comes after it', async () => {
  const s = await claimed();
  const { cursor } = await s.sync(0, [entry('a', 10), entry('b', 11)]);
  s.DB.raw.exec("DELETE FROM person_records WHERE id = 'b'");
  await s.sync(cursor, [entry('c', 12, { note: 'after' })]);
  assert.deepEqual(notes(await s.sync(cursor)), ['after']);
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
  assert.deepEqual(s.rows('SELECT COUNT(DISTINCT seq) AS n, MAX(seq) AS top FROM person_records'), [{ n: 2400, top: 2400 }], 'every record has its own place in the order');
});

test('refuses anything malformed without saving part of it', async () => {
  const s = await claimed();
  const good = entry('a', 10);
  const bad = [
    { ...good, kind: 'people' }, { ...good, id: '' }, { ...good, id: 7 }, { ...good, changed: 1.5 }, { ...good, changed: '10' },
    { ...good, body: 'text' }, { ...good, body: [] }, { ...good, body: { id: 'other' } }, null, 5, entry('a', 10, { note: 'x'.repeat(4000) }),
  ];
  for (const change of bad) assert.equal((await s.sync(0, [good, change])).status, 400, JSON.stringify(change)?.slice(0, 80));
  assert.equal((await s.sync(0, Array.from({ length: 501 }, (_, i) => entry(`x${i}`, 1)))).status, 400);
  for (const body of ['not json', 'null', '7', '"text"']) assert.equal((await s.call('sync', { key: KEY, body })).status, 400, body);
  assert.equal((await s.call('sync', { key: KEY, body: `"${'x'.repeat(1_900_001)}"` })).status, 413);
  assert.equal((await s.call('sync', { key: KEY, method: 'GET' })).status, 404);
  for (const name of ['nonsense', 'constructor', 'toString', '']) assert.equal((await s.call(name, { key: KEY, body: {} })).status, 404, name);
  assert.deepEqual((await s.sync(0)).records, []);
});

/* ---- The database itself --------------------------------------------------------------------------- */

test('records read as plain columns in the Cloudflare console', async () => {
  const s = await shared();
  await s.sync(0, [
    entry('a', 10),
    entry('b', 11, { type: 'transfer', categoryId: undefined, toAccountId: 'cash', note: '' }),
    entry('gone', 12), { kind: 'entries', id: 'gone', changed: 13, body: null },
    { kind: 'categories', id: 'food', changed: 1, body: { id: 'food', name: 'Food' } },
    { kind: 'accounts', id: 'bank', changed: 1, body: { id: 'bank', name: 'Bank' } },
    { kind: 'accounts', id: 'cash', changed: 1, body: { id: 'cash', name: 'Cash' } },
  ]);
  await s.sync(0, [entry('a', 10, { note: 'Tea' }), { kind: 'categories', id: 'food', changed: 1, body: { id: 'food', name: 'Snacks' } }], OTHER);
  assert.deepEqual(s.rows('SELECT * FROM entries ORDER BY person DESC, type DESC'), [
    { person: 'Sam', date: '2026-12-29', type: 'spent', amount: 12.5, category: 'Food', account: 'Bank', to_account: null, note: 'Lunch' },
    { person: 'Sam', date: '2026-12-29', type: 'moved', amount: 12.5, category: null, account: 'Bank', to_account: 'Cash', note: '' },
    { person: 'Mei', date: '2026-12-29', type: 'spent', amount: 12.5, category: 'Snacks', account: null, to_account: null, note: 'Tea' },
  ]);
});

test('syncing and signing in only read the rows they need', async () => {
  const DB = d1();
  const used = new Set();
  const { prepare } = DB;
  DB.prepare = (sql) => { used.add(sql); return prepare(sql); };
  const s = await server(DB);
  await s.call('claim', { key: KEY, body: { name: 'Sam', salt: SALT } });
  used.clear();
  await s.sync(0, [entry('a', 10)]);
  await s.call('salt', { body: { name: 'Sam' } });
  await s.call('invitation', { body: { code: 'ABCD2345' } });
  await s.call('join', { key: OTHER, body: { code: 'ABCD2345', salt: SALT } });
  assert.equal(used.size, 8);
  for (const sql of used) {
    // Only the changes themselves and the few people here may be read from end to end. Records are
    // found by their exact place, or as the ones that came after a certain point.
    for (const { detail } of s.rows(`EXPLAIN QUERY PLAN ${sql}`)) {
      assert.match(detail, /^SCAN (j VIRTUAL TABLE|CONSTANT ROW)|^SCALAR SUBQUERY|^(SCAN|SEARCH) people|^SEARCH .*\(person=\? AND (kind=\? AND id=\?|seq>\?)\)/, sql);
    }
  }
});

/** The database as Cairn 2 left it: one password, and one set of records. */
function fromCairn2({ login = true, records = [] } = {}) {
  const DB = d1();
  DB.raw.exec(`
    CREATE TABLE records (kind TEXT NOT NULL, id TEXT NOT NULL, body TEXT, changed INTEGER NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (kind, id)) WITHOUT ROWID;
    CREATE INDEX records_by_seq ON records (seq);
    CREATE TABLE login (one INTEGER PRIMARY KEY CHECK (one = 1), salt TEXT NOT NULL, fingerprint TEXT NOT NULL);
    CREATE VIEW entries AS SELECT e.body ->> 'date' AS date FROM records AS e WHERE e.kind = 'entries';`);
  if (login) DB.raw.prepare('INSERT INTO login VALUES (1, ?, ?)').run(SALT, createHash('sha256').update(KEY).digest('hex'));
  const add = DB.raw.prepare('INSERT INTO records VALUES (?, ?, ?, ?, ?)');
  records.forEach(([kind, id, body, changed, seq]) => add.run(kind, id, body && JSON.stringify(body), changed, seq));
  return DB;
}
const OLD = [
  ['settings', 'main', { id: 'main', currency: 'MYR' }, 5, 1], ['entries', 'a', { id: 'a', type: 'expense', units: 12500, date: '2026-12-01', note: 'Old' }, 6, 7],
  ['entries', 'gone', null, 8, 9],
];

test('a database from Cairn 2 becomes its owner’s, and phones already signed in carry on', async () => {
  const s = await server(fromCairn2({ records: OLD }));
  assert.deepEqual(await s.call('status'), { status: 200, database: true, claimed: true, name: 'Cairn' }, 'with a name to suggest, as they never chose one');
  assert.equal((await s.call('claim', { key: OTHER, body: { name: 'Eve', salt: SALT } })).status, 409);
  const all = await s.sync(0);
  assert.deepEqual(all.me, { id: 1, name: 'Cairn', owner: true });
  assert.deepEqual(all.records.map((r) => [r.kind, r.id, r.body, r.changed]), OLD.map((row) => row.slice(0, 4)));
  assert.deepEqual((await s.sync(9)).records, [], 'a phone that had it all isn’t sent it again');
  assert.equal((await s.sync(9, [entry('new', 50)])).cursor, 10, 'the count carries on');
  assert.equal((await s.call('salt', { body: { name: 'cairn' } })).salt, SALT, 'the password still works, with the name Cairn 2 gave to password managers');
  assert.deepEqual(s.rows("SELECT name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => r.name), ['entries', 'people', 'person_records', 'person_records_by_seq']);
});

test('a Cairn 2 database without a password waits for one', async () => {
  const empty = await server(fromCairn2({ login: false }));
  assert.equal((await empty.call('status')).claimed, false);
  assert.equal((await empty.call('claim', { key: KEY, body: { salt: SALT } })).status, 201, 'a Cairn 2 phone sends no name');
  assert.deepEqual((await empty.sync(0)).me, { id: 1, name: 'Cairn', owner: true });

  const reset = await server(fromCairn2({ login: false, records: OLD })); // what the README said to do about a forgotten password
  assert.equal((await reset.call('status')).claimed, false);
  await reset.call('claim', { key: KEY, body: { name: 'Sam', salt: SALT } });
  assert.equal((await reset.sync(0)).records.length, 3);
});

test('two phones arriving together bring the database up to date once', async () => {
  const DB = fromCairn2({ records: OLD });
  const both = await Promise.all([server(DB), server(DB)]);
  assert.deepEqual((await Promise.all(both.map((s) => s.sync(0)))).map((r) => [r.status, r.records.length]), [[200, 3], [200, 3]]);
  assert.equal(both[0].rows('SELECT * FROM people').length, 1);
});

test('if bringing it up to date fails, the old database is left as it was', async () => {
  const DB = fromCairn2({ records: OLD });
  DB.raw.exec('CREATE TABLE person_records (in_the_way TEXT)');
  const s = await server(DB);
  const { error } = console;
  console.error = () => {};
  assert.equal((await s.call('status')).status, 500);
  console.error = error;
  assert.deepEqual([s.rows('SELECT * FROM records').length, s.rows('SELECT * FROM login').length, s.rows('SELECT * FROM entries').length], [3, 1, 2]);
  DB.raw.exec('DROP TABLE person_records');
  assert.equal((await s.sync(0)).records.length, 3, 'and it tries again next time');
});
