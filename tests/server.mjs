// Runs Cairn on a computer the way Cloudflare runs it: the app's files, plus _worker.js with
// a database. The database is real SQLite, the same engine D1 is built on.
//
//   node tests/server.mjs            then open http://localhost:8420/
//   node tests/server.mjs --no-db    the same, before a database has been connected
//   add --port=8422 to use another port
//
// localhost and 127.0.0.1 count as different sites, so opening both gives you two "phones".

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.csv': 'text/csv',
};

/** The parts of Cloudflare's D1 interface that _worker.js uses, with its published limits. */
export function d1(path = ':memory:') {
  const db = new DatabaseSync(path);
  const statement = (sql, values = []) => {
    if (sql.length > 100_000) throw new Error('D1: statement too long');
    if (values.length > 100) throw new Error('D1: too many values');
    for (const v of values) {
      if (v === undefined) throw new Error('D1: undefined value');
      if (typeof v === 'string' && Buffer.byteLength(v) > 2_000_000) throw new Error('D1: value over 2 MB');
    }
    // Older versions of Node 22 only take a value for ?1 by its name.
    const given = sql.includes('?1') ? [Object.fromEntries(values.map((value, i) => [`?${i + 1}`, value]))] : values;
    const run = () => {
      const ready = db.prepare(sql);
      const reads = /^\s*(SELECT|PRAGMA)/i.test(sql);
      const results = reads ? ready.all(...given).map((row) => ({ ...row })) : [];
      const changes = reads ? 0 : Number(ready.run(...given).changes);
      return { success: true, results, meta: { changes } };
    };
    return {
      bind: (...next) => statement(sql, next),
      all: async () => run(),
      run: async () => run(),
      first: async () => run().results[0] ?? null,
      now: run,
    };
  };
  return {
    prepare: (sql) => statement(sql),
    async batch(list) {
      db.exec('BEGIN');
      try {
        const results = list.map((s) => s.now());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    raw: db,
  };
}

/** The app's own files, and those of the tests. */
export async function file(request) {
  const { pathname } = new URL(request.url);
  const inside = pathname.startsWith('/tests/') ? '' : 'site';
  const wanted = normalize(decodeURIComponent(pathname.endsWith('/') ? `${pathname}index.html` : pathname));
  if (wanted.includes('..') || /[\\/]_(worker|headers|routes)/.test(wanted)) return new Response('Not found', { status: 404 });
  try {
    const body = await readFile(join(HERE, inside, wanted));
    return new Response(body, { headers: { 'Content-Type': TYPES[extname(wanted)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' } });
  } catch {
    return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/html' } });
  }
}

let copies = 0;

/** Starts Cairn on this computer. Port 0 takes any free one, and a `db` of null means none is connected. */
export async function serve({ port = 8420, db = d1(), files = file } = {}) {
  const { default: worker } = await import(`../site/_worker.js?server=${copies++}`); // with a memory of its own
  const env = { ASSETS: { fetch: files }, DB: db ?? undefined };
  const server = createServer(async (incoming, outgoing) => {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const request = new Request(`http://${incoming.headers.host}${incoming.url}`, {
      method: incoming.method, headers: incoming.headers, body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    // For checks only: look straight into the database.
    if (incoming.url === '/tests/sql' && env.DB) {
      const { results } = await env.DB.prepare(await request.text()).all();
      outgoing.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(results));
      return;
    }
    const response = await worker.fetch(request, env);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise((ready, fail) => server.once('error', fail).listen(port, ready));
  return {
    address: `http://localhost:${server.address().port}`,
    stop() { server.close(); server.closeAllConnections(); },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv.find((arg) => arg.startsWith('--port='))?.slice(7) ?? 8420);
  const { address } = await serve({ port, db: process.argv.includes('--no-db') ? null : d1() });
  console.log(`Cairn is at ${address}/`);
}
