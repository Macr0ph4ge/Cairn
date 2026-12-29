// A small promise wrapper over IndexedDB, the phone's built-in database.
// iOS can drop the connection after the app has been in the background, so a failed call
// reopens it and tries once more. Every write is a put or a delete, so repeating is safe.

const VERSION = 2; // raise this whenever a table is added

export class Database {
  #name;
  #tables;
  #connection = null;

  constructor(name, tables) {
    this.#name = name;
    this.#tables = tables;
  }

  async #open() {
    if (this.#connection) return this.#connection;
    const connection = await new Promise((resolve, reject) => {
      const request = indexedDB.open(this.#name, VERSION);
      request.onupgradeneeded = () => {
        const there = request.result.objectStoreNames;
        for (const table of this.#tables) {
          if (!there.contains(table)) request.result.createObjectStore(table, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    connection.onclose = () => { this.#connection = null; };
    connection.onversionchange = () => {
      connection.close();
      this.#connection = null;
    };
    this.#connection = connection;
    return connection;
  }

  async #transact(mode, work) {
    const run = async () => {
      const connection = await this.#open();
      return new Promise((resolve, reject) => {
        const tx = connection.transaction(this.#tables, mode, { durability: 'strict' });
        const result = work(tx);
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error ?? new Error('The save was interrupted'));
        tx.onerror = () => reject(tx.error);
      });
    };
    try {
      return await run();
    } catch (error) {
      if (error?.name === 'QuotaExceededError') throw error;
      this.#connection = null;
      return run();
    }
  }

  /** Everything in the database, as { table: rows[] }. */
  async readAll() {
    const requests = await this.#transact('readonly', (tx) =>
      this.#tables.map((table) => [table, tx.objectStore(table).getAll()]));
    return Object.fromEntries(requests.map(([table, request]) => [table, request.result]));
  }

  /** Applies [{ table, row }], [{ table, remove: id }] and [{ table, clear: true }] in order, all
      together or not at all. */
  async write(changes) {
    await this.#transact('readwrite', (tx) => {
      for (const { table, row, remove, clear } of changes) {
        if (clear) tx.objectStore(table).clear();
        else if (row) tx.objectStore(table).put(row);
        else tx.objectStore(table).delete(remove);
      }
    });
  }
}
