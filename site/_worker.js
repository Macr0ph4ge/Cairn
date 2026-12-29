// The server side of Cairn, run by Cloudflare. It keeps your records in a D1 database.
//
// Setup: bind a D1 database to this project under the name DB. The tables are created the
// first time they're needed. To browse your records, open the database's console and run
//   SELECT * FROM entries ORDER BY date DESC;
//
// The password never comes here. Phones turn it into a long key, and only a fingerprint of
// that key is stored, so nobody can read the password back out of the database.

const KINDS = ['settings', 'accounts', 'categories', 'entries', 'budgets', 'repeats'];
const MOST_CHANGES = 500;
const MOST_BYTES = 1_900_000; // D1 takes values up to 2 MB
const PAGE = 1000;

const TABLES = [
  // Every record as JSON. `changed` is when a phone changed it, and `seq` is the order
  // changes arrived in, so a phone can ask for whatever is new to it. A deleted record keeps
  // its row with no body, which is how other phones find out.
  `CREATE TABLE IF NOT EXISTS records (
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    body TEXT,
    changed INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    PRIMARY KEY (kind, id)
  ) WITHOUT ROWID`,
  'CREATE INDEX IF NOT EXISTS records_by_seq ON records (seq)',
  'CREATE TABLE IF NOT EXISTS login (one INTEGER PRIMARY KEY CHECK (one = 1), salt TEXT NOT NULL, fingerprint TEXT NOT NULL)',
  // The records as plain columns, for reading in the Cloudflare console.
  `CREATE VIEW IF NOT EXISTS entries AS
    SELECT
      e.body ->> 'date' AS date,
      CASE e.body ->> 'type' WHEN 'expense' THEN 'spent' WHEN 'income' THEN 'received' ELSE 'moved' END AS type,
      (e.body ->> 'units') / 1000.0 AS amount,
      c.body ->> 'name' AS category,
      a.body ->> 'name' AS account,
      t.body ->> 'name' AS to_account,
      e.body ->> 'note' AS note
    FROM records AS e
    LEFT JOIN records AS c ON c.kind = 'categories' AND c.id = e.body ->> 'categoryId'
    LEFT JOIN records AS a ON a.kind = 'accounts' AND a.id = e.body ->> 'accountId'
    LEFT JOIN records AS t ON t.kind = 'accounts' AND t.id = e.body ->> 'toAccountId'
    WHERE e.kind = 'entries' AND e.body IS NOT NULL`,
];

// Saves a list of changes in one go. If two phones changed the same record, the later change
// wins, whichever arrives first.
const SAVE = `
  INSERT INTO records (kind, id, body, changed, seq)
  SELECT
    j.value ->> 'kind',
    j.value ->> 'id',
    json_extract(j.value, '$.body'),
    j.value ->> 'changed',
    (SELECT COALESCE(MAX(seq), 0) FROM records) + j.key + 1
  FROM json_each(?1) AS j
  WHERE true
  ON CONFLICT (kind, id) DO UPDATE
    SET body = excluded.body, changed = excluded.changed, seq = excluded.seq
    WHERE excluded.changed >= records.changed`;

const NEWER = 'SELECT kind, id, body, changed, seq FROM records WHERE seq > ?1 ORDER BY seq LIMIT ?2';

// Changes that lost to a later one the phone may already have been told about.
const BEATEN = `
  SELECT r.kind, r.id, r.body, r.changed, r.seq
  FROM json_each(?1) AS j
  JOIN records AS r ON r.kind = j.value ->> 'kind' AND r.id = j.value ->> 'id'
  WHERE r.changed > j.value ->> 'changed'`;

const reply = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});

const isHex = (value, length) => typeof value === 'string' && value.length === length && /^[0-9a-f]+$/.test(value);

async function fingerprint(key) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Compares without giving away, through timing, how much of a guess was right. */
function sameText(a, b) {
  let difference = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i % b.length);
  return difference === 0;
}

const isChange = (c) =>
  c !== null && typeof c === 'object' && KINDS.includes(c.kind) &&
  typeof c.id === 'string' && c.id.length > 0 && c.id.length <= 160 &&
  Number.isSafeInteger(c.changed) && c.changed > 0 &&
  (c.body === null || (typeof c.body === 'object' && !Array.isArray(c.body) && c.body.id === c.id));

let prepared = false; // the tables only need checking once each time Cloudflare starts this up

async function handle(name, request, db) {
  if (!db) return name === 'status' ? reply(200, { database: false }) : reply(503, { error: 'database' });
  if (!prepared) {
    await db.batch(TABLES.map((sql) => db.prepare(sql)));
    prepared = true;
  }
  const login = await db.prepare('SELECT salt, fingerprint FROM login').first();

  if (name === 'status' && request.method === 'GET') {
    return reply(200, { database: true, claimed: login !== null, salt: login?.salt ?? null });
  }
  if (request.method !== 'POST') return reply(404, { error: 'missing' });

  const key = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
  const text = await request.text();
  if (text.length > MOST_BYTES) return reply(413, { error: 'toobig' });
  let body;
  try { body = JSON.parse(text); } catch { return reply(400, { error: 'unreadable' }); }

  if (name === 'claim') {
    if (!isHex(key, 64) || !isHex(body?.salt, 32)) return reply(400, { error: 'unreadable' });
    // Only the first password sticks. Later attempts change nothing.
    const { meta } = await db.prepare('INSERT INTO login (one, salt, fingerprint) VALUES (1, ?1, ?2) ON CONFLICT DO NOTHING')
      .bind(body.salt, await fingerprint(key)).run();
    return meta.changes === 1 ? reply(201, { claimed: true }) : reply(409, { error: 'taken' });
  }

  if (name === 'sync') {
    if (!login || !sameText(await fingerprint(key), login.fingerprint)) return reply(401, { error: 'password' });
    const since = Number.isSafeInteger(body?.since) && body.since > 0 ? body.since : 0;
    const changes = body?.changes ?? [];
    if (!Array.isArray(changes) || changes.length > MOST_CHANGES || !changes.every(isChange)) {
      return reply(400, { error: 'unreadable' });
    }
    const sent = JSON.stringify(changes);
    const [, newer, beaten] = await db.batch([
      db.prepare(SAVE).bind(sent),
      db.prepare(NEWER).bind(since, PAGE + 1),
      db.prepare(BEATEN).bind(sent),
    ]);
    const rows = newer.results.slice(0, PAGE);
    const echo = new Set(changes.map((c) => `${c.kind}/${c.id}/${c.changed}`)); // no need to send these back
    const records = [...rows, ...beaten.results]
      .filter((r) => !echo.has(`${r.kind}/${r.id}/${r.changed}`))
      .map(({ kind, id, body: json, changed }) => ({ kind, id, changed, body: json === null ? null : JSON.parse(json) }));
    return reply(200, { records, cursor: rows.at(-1)?.seq ?? since, more: newer.results.length > PAGE });
  }
  return reply(404, { error: 'missing' });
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
