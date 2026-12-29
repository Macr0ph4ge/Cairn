// The server side of Cairn, run by Cloudflare. It keeps everyone's records in one D1 database,
// and each person can only reach their own.
//
// Setup: bind a D1 database to this project under the name DB. The tables are created the
// first time they're needed. To browse the records, open the database's console and run
//   SELECT * FROM entries ORDER BY person, date DESC;
//
// Passwords never come here. Phones turn them into a long key, and only a fingerprint of that
// key is stored, so nobody can read a password back out of the database.

const KINDS = ['settings', 'accounts', 'categories', 'entries', 'budgets', 'repeats'];
const MOST_CHANGES = 500;
const MOST_BYTES = 1_900_000; // D1 takes values up to 2 MB
const MOST_PER_RECORD = 4000; // the longest real one is a quarter of this
const PAGE = 1000;
const CODE_LASTS = 7 * 86_400_000;
const FIRST_NAME = 'Cairn'; // for a sign-in from Cairn 2, which had no name but gave password managers this one

const TABLES = [
  // Everyone who uses this database. The owner set it up and can invite the others. Someone
  // who's been invited has a code until they choose a password. `seq` counts their changes.
  `CREATE TABLE people (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    owner INTEGER NOT NULL DEFAULT 0,
    salt TEXT,
    fingerprint TEXT UNIQUE,
    code TEXT UNIQUE,
    code_ends INTEGER,
    joined INTEGER,
    seq INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  // Every record as JSON, so the app can change what it keeps without changing the database.
  // `changed` is when a phone changed it, and `seq` is the order changes arrived in, so a phone
  // can ask for whatever is new to it. A deleted record keeps its row with no body, which is how
  // other phones find out. Removing a person removes their records too.
  `CREATE TABLE person_records (
    person INTEGER NOT NULL REFERENCES people (id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    body TEXT,
    changed INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    PRIMARY KEY (person, kind, id)
  ) STRICT, WITHOUT ROWID`,
  'CREATE INDEX person_records_by_seq ON person_records (person, seq)',
  // The records as plain columns, for reading in the Cloudflare console.
  `CREATE VIEW entries AS
    SELECT
      p.name AS person,
      e.body ->> 'date' AS date,
      CASE e.body ->> 'type' WHEN 'expense' THEN 'spent' WHEN 'income' THEN 'received' ELSE 'moved' END AS type,
      (e.body ->> 'units') / 1000.0 AS amount,
      c.body ->> 'name' AS category,
      a.body ->> 'name' AS account,
      t.body ->> 'name' AS to_account,
      e.body ->> 'note' AS note
    FROM person_records AS e
    JOIN people AS p ON p.id = e.person
    LEFT JOIN person_records AS c ON c.person = e.person AND c.kind = 'categories' AND c.id = e.body ->> 'categoryId'
    LEFT JOIN person_records AS a ON a.person = e.person AND a.kind = 'accounts' AND a.id = e.body ->> 'accountId'
    LEFT JOIN person_records AS t ON t.person = e.person AND t.kind = 'accounts' AND t.id = e.body ->> 'toAccountId'
    WHERE e.kind = 'entries' AND e.body IS NOT NULL`,
];

// Before Cairn 3 there was one password, in `login`, and one set of `records`. They become the
// owner's, just as they were, so phones that are already signed in don't notice. The new tables
// have names of their own, so if Cairn 2 is ever put back it can't read everyone's records.
const FROM_ONE_PASSWORD = [
  'DROP VIEW IF EXISTS entries',
  ...TABLES,
  `INSERT INTO people (name, owner, salt, fingerprint, seq)
    SELECT '${FIRST_NAME}', 1, (SELECT salt FROM login), (SELECT fingerprint FROM login), (SELECT COALESCE(MAX(seq), 0) FROM records)
    WHERE EXISTS (SELECT 1 FROM login) OR EXISTS (SELECT 1 FROM records)`,
  `INSERT INTO person_records (person, kind, id, body, changed, seq)
    SELECT p.id, r.kind, r.id, r.body, r.changed, r.seq FROM people AS p, records AS r`,
  'DROP TABLE records',
  'DROP TABLE login',
];

async function prepare(db) {
  const tables = async () => (await db.prepare('PRAGMA table_list').all()).results.map((table) => table.name);
  const there = await tables();
  if (there.includes('people')) return;
  try {
    // All of it happens or none of it does.
    await db.batch((there.includes('login') ? FROM_ONE_PASSWORD : TABLES).map((sql) => db.prepare(sql)));
  } catch (error) {
    if (!(await tables()).includes('people')) throw error; // otherwise another phone just did the same
  }
}

/* ---- Records ------------------------------------------------------------------------- */

// Saves a list of changes in one go. If two phones changed the same record, the later change
// wins, whichever arrives first. No change counts as later than now, or a phone whose clock is
// a year ahead would win every time.
const SAVE = `
  INSERT INTO person_records (person, kind, id, body, changed, seq)
  SELECT
    ?1,
    j.value ->> 'kind',
    j.value ->> 'id',
    json_extract(j.value, '$.body'),
    MIN(j.value ->> 'changed', ?3),
    (SELECT seq FROM people WHERE id = ?1) + j.key + 1
  FROM json_each(?2) AS j
  WHERE true
  ON CONFLICT (person, kind, id) DO UPDATE
    SET body = excluded.body, changed = excluded.changed, seq = excluded.seq
    WHERE excluded.changed >= person_records.changed`;

// Kept apart from the records, so deleting one in the console can't make a number come round again.
const COUNT = 'UPDATE people SET seq = seq + ?2 WHERE id = ?1';

const NEWER = 'SELECT kind, id, body, changed, seq FROM person_records WHERE person = ?1 AND seq > ?2 ORDER BY seq LIMIT ?3';

// Changes that lost to a later one the phone may already have been told about. CROSS JOIN makes it
// look up each change. Left to choose, it reads through everything the person has instead.
const BEATEN = `
  SELECT r.kind, r.id, r.body, r.changed, r.seq
  FROM json_each(?2) AS j
  CROSS JOIN person_records AS r ON r.person = ?1 AND r.kind = j.value ->> 'kind' AND r.id = j.value ->> 'id'
  WHERE r.changed > j.value ->> 'changed'`;

const isChange = (c) =>
  c !== null && typeof c === 'object' && KINDS.includes(c.kind) &&
  typeof c.id === 'string' && c.id.length > 0 && c.id.length <= 160 &&
  Number.isSafeInteger(c.changed) && c.changed > 0 &&
  (c.body === null || (typeof c.body === 'object' && !Array.isArray(c.body) && c.body.id === c.id
    && JSON.stringify(c.body).length <= MOST_PER_RECORD));

/* ---- Small helpers --------------------------------------------------------------------- */

const reply = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});
const unreadable = () => reply(400, { error: 'unreadable' });

const isHex = (value, length) => typeof value === 'string' && value.length === length && /^[0-9a-f]+$/.test(value);

async function fingerprint(text) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const asName = (value) => (typeof value === 'string' ? value.normalize('NFKC').replace(/\s+/g, ' ').trim() : '');
const isName = (name) => name.length > 0 && name.length <= 40;

const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // without 0, 1, I and O, which look alike
const newCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map((byte) => LETTERS[byte % 32]).join('');
const asCode = (value) => (typeof value === 'string' ? value.toUpperCase().replace(/[^0-9A-Z]/g, '') : '');

/* ---- What anyone may ask ------------------------------------------------------------------ */

const OPEN = {
  /** Sets the first password, which makes that person the owner. Later attempts change nothing. */
  async claim({ db, body, key, now }) {
    const name = asName(body.name ?? FIRST_NAME);
    if (!isHex(key, 64) || !isHex(body.salt, 32) || !isName(name)) return unreadable();
    await db.prepare('INSERT INTO people (name, owner) SELECT ?1, 1 WHERE NOT EXISTS (SELECT 1 FROM people)').bind(name).run();
    const { meta } = await db.prepare(`UPDATE people SET name = ?1, salt = ?2, fingerprint = ?3, joined = ?4
      WHERE owner = 1 AND NOT EXISTS (SELECT 1 FROM people WHERE fingerprint IS NOT NULL)`)
      .bind(name, body.salt, await fingerprint(key), now).run();
    return meta.changes > 0 ? reply(201, { claimed: true }) : reply(409, { error: 'taken' });
  },

  /** What a phone needs to turn a password into a key. An unknown name gets an answer too, the
      same one each time, so nobody can find out who is here by trying names. */
  async salt({ db, body }) {
    const name = asName(body.name);
    const { salt, secret } = await db.prepare(`SELECT
      (SELECT salt FROM people WHERE name = ?1) AS salt, (SELECT fingerprint FROM people WHERE owner = 1) AS secret`).bind(name).first();
    return reply(200, { salt: salt ?? (await fingerprint(`${secret}/${name.toLowerCase()}`)).slice(0, 32) });
  },

  /** Who a code is for. `back` means they've been here before and only need a new password. */
  async invitation({ db, body, now }) {
    const found = await db.prepare('SELECT name, fingerprint IS NOT NULL AS back FROM people WHERE code = ?1 AND code_ends > ?2')
      .bind(asCode(body.code), now).first();
    return found ? reply(200, { name: found.name, back: found.back === 1 }) : reply(404, { error: 'code' });
  },

  /** Uses a code, once, to choose a password. */
  async join({ db, body, key, now }) {
    if (!isHex(key, 64) || !isHex(body.salt, 32)) return unreadable();
    const { meta } = await db.prepare(`UPDATE people
      SET salt = ?2, fingerprint = ?3, joined = COALESCE(joined, ?4), code = NULL, code_ends = NULL
      WHERE code = ?1 AND code_ends > ?4`).bind(asCode(body.code), body.salt, await fingerprint(key), now).run();
    return meta.changes > 0 ? reply(201, { joined: true }) : reply(404, { error: 'code' });
  },
};

/* ---- What someone who's signed in may ask ---------------------------------------------------- */

const SIGNED_IN = {
  /** Takes a phone's changes and gives back whatever is new to it. */
  async sync({ db, body, me, now }) {
    const since = Number.isSafeInteger(body.since) && body.since > 0 ? body.since : 0;
    const changes = body.changes ?? [];
    if (!Array.isArray(changes) || changes.length > MOST_CHANGES || !changes.every(isChange)) return unreadable();
    const sent = JSON.stringify(changes);
    const [newer, beaten] = (await db.batch([
      ...(changes.length ? [db.prepare(SAVE).bind(me.id, sent, now), db.prepare(COUNT).bind(me.id, changes.length)] : []),
      db.prepare(NEWER).bind(me.id, since, PAGE + 1),
      db.prepare(BEATEN).bind(me.id, sent),
    ])).slice(-2);
    const rows = newer.results.slice(0, PAGE);
    const echo = new Set(changes.map((c) => `${c.kind}/${c.id}/${Math.min(c.changed, now)}`)); // no need to send these back
    const records = [...rows, ...beaten.results]
      .filter((r) => !echo.has(`${r.kind}/${r.id}/${r.changed}`))
      .map(({ kind, id, body: json, changed }) => ({ kind, id, changed, body: json === null ? null : JSON.parse(json) }));
    return reply(200, { records, cursor: rows.at(-1)?.seq ?? since, more: newer.results.length > PAGE, me });
  },

  /** Changes their own name, their password, or both. */
  async me({ db, body, me }) {
    const name = asName(body.name ?? me.name);
    const fresh = body.key !== undefined;
    if (!isName(name) || (fresh && !(isHex(body.key, 64) && isHex(body.salt, 32)))) return unreadable();
    const { meta } = await db.prepare(`UPDATE OR IGNORE people
      SET name = ?2, salt = COALESCE(?3, salt), fingerprint = COALESCE(?4, fingerprint) WHERE id = ?1`)
      .bind(me.id, name, fresh ? body.salt : null, fresh ? await fingerprint(body.key) : null).run();
    return meta.changes > 0 ? reply(200, { me: { ...me, name } }) : reply(409, { error: 'taken' });
  },

  /** The owner removes someone else, or anyone else removes themselves. Their records go too. */
  async remove({ db, body, me }) {
    if (!Number.isSafeInteger(body.id)) return unreadable();
    if (me.owner === (body.id === me.id)) return reply(403, { error: 'owner' });
    await db.prepare('DELETE FROM people WHERE id = ?1').bind(body.id).run();
    return reply(200, { removed: true });
  },
};

const OWNER = {
  async people({ db }) {
    const { results } = await db.prepare(`SELECT id, name, owner, joined, fingerprint IS NOT NULL AS active, code, code_ends AS ends
      FROM people ORDER BY owner DESC, name`).all();
    return reply(200, { people: results.map((p) => ({ ...p, owner: p.owner === 1, active: p.active === 1 })) });
  },

  /** Makes a code for someone new, or for someone who's lost theirs or forgotten their password. */
  async invite({ db, body, now }) {
    const isNew = body.id === undefined;
    const name = asName(body.name);
    if (isNew ? !isName(name) : !Number.isSafeInteger(body.id)) return unreadable();
    const [code, ends] = [newCode(), now + CODE_LASTS];
    const { meta } = await (isNew
      ? db.prepare('INSERT OR IGNORE INTO people (name, code, code_ends) VALUES (?1, ?2, ?3)').bind(name, code, ends)
      : db.prepare('UPDATE people SET code = ?2, code_ends = ?3 WHERE id = ?1 AND owner = 0').bind(body.id, code, ends)).run();
    if (meta.changes > 0) return reply(201, { code, ends });
    return isNew ? reply(409, { error: 'taken' }) : reply(404, { error: 'gone' });
  },
};

/* ---- Answering ------------------------------------------------------------------------------------ */

let prepared = false; // the tables only need checking once each time Cloudflare starts this up

async function handle(name, request, db) {
  if (!db) return name === 'status' ? reply(200, { database: false }) : reply(503, { error: 'database' });
  if (!prepared) {
    await prepare(db);
    prepared = true;
  }

  if (name === 'status' && request.method === 'GET') {
    const { results } = await db.prepare('SELECT name FROM people WHERE fingerprint IS NOT NULL LIMIT 2').all();
    // Someone on their own who never chose a name can't be expected to know what to type.
    const suggest = results.length === 1 && results[0].name === FIRST_NAME ? FIRST_NAME : null;
    return reply(200, { database: true, claimed: results.length > 0, name: suggest });
  }
  if (request.method !== 'POST') return reply(404, { error: 'missing' });

  const text = await request.text();
  if (text.length > MOST_BYTES) return reply(413, { error: 'toobig' });
  let body;
  try { body = JSON.parse(text); } catch { /* reported below */ }
  if (typeof body !== 'object' || body === null) return unreadable();

  const key = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
  const now = Date.now();
  if (Object.hasOwn(OPEN, name)) return OPEN[name]({ db, body, key, now });

  // Everything else needs a key, and whose it is decides whose records are touched.
  const found = isHex(key, 64)
    && await db.prepare('SELECT id, name, owner FROM people WHERE fingerprint = ?1').bind(await fingerprint(key)).first();
  if (!found) return reply(401, { error: 'password' });
  const me = { ...found, owner: found.owner === 1 };
  if (Object.hasOwn(SIGNED_IN, name)) return SIGNED_IN[name]({ db, body, me, now });
  if (!Object.hasOwn(OWNER, name)) return reply(404, { error: 'missing' });
  return me.owner ? OWNER[name]({ db, body, now }) : reply(403, { error: 'owner' });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request); // the app's own files
    try {
      return await handle(pathname.slice('/api/'.length), request, env.DB);
    } catch (error) {
      console.error(error);
      return reply(500, { error: 'server' });
    }
  },
};
