// One person with two devices. Each works from its own copy of the records, so one that hasn't been opened
// for a day mustn't undo what was done on the other.

import { serve } from './server.mjs';
import { hands } from './sharing.mjs';

const SIGN_IN = `'Sam', 'four grey stones'`; // made up for this check
const NEXT_DAY = '{ const now = Date.now; Date.now = () => now.call(Date) + 86_400_000; }';
const OFFLINE = `{
  const real = fetch;
  window.fetch = (url, how) => (window.online || !url.startsWith('api/') ? real(url, how) : Promise.reject(new TypeError('Failed to fetch')));
}`;

// The first two categories have the same name once it's cut to fit. The next two differ only in brackets.
const OLD_RECORDS = `Date,Type,Category,Amount,Currency,Account,Note
2026-12-03,Expense,Subscriptions & Memberships online,20,MYR,Maybank,Films
2026-12-04,Expense,Subscriptions & Memberships for sport,90,MYR,MAYBANK,Club
2026-12-05,Expense,Food (lunch),12.50,MYR,Cash,Rice
2026-12-06,Expense,Food (dinner),30,MYR,Cash,Noodles
2026-12-07,Expense,Hotel,100,USD,Maybank,Abroad
2026-12-08,Lend,,50,MYR,Maybank,To a friend`;

export async function devices(chrome) {
  const { address, stop } = await serve({ port: 0 });
  const found = [];
  const pages = [];
  const device = async () => {
    const page = await chrome.phone(`${address}/`);
    pages.push(page);
    return { ...page, ...hands(page, found) };
  };
  const same = (what, actual, expected) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)} but got ${JSON.stringify(actual)}`);
  };
  /** Syncs until there's nothing left to send. */
  const settle = (one) => one.run(`
    const { cloudState, sync } = await import('/js/cloud.js');
    do await sync(); while (cloudState().waiting);`);
  const ask = async (sql) => (await fetch(`${address}/tests/sql`, { method: 'POST', body: sql })).json();
  /** What the database holds: each entry, and the repeats that haven't been stopped. */
  const saved = async () => [
    (await ask('SELECT note, amount FROM entries ORDER BY note')).map((e) => `${e.note} ${e.amount}`),
    (await ask(`SELECT body ->> 'note' AS note FROM person_records WHERE kind = 'repeats' AND body IS NOT NULL ORDER BY note`)).map((r) => r.note),
  ];
  const notesOn = (one) => one.run(`return (await import('/js/store.js')).entries().map((e) => e.note).sort();`);

  try {
    // Three bills are due tomorrow, and both devices know about them.
    const phone = await device();
    await phone.tap('Start');
    await phone.run(`
      const { moveIn, setUp } = await import('/js/cloud.js');
      const { addDays, today } = await import('/js/dates.js');
      const { commit, put } = await import('/js/store.js');
      await moveIn(await setUp(${SIGN_IN}));
      const next = addDays(today(), 1);
      const bill = (id, units) => put('repeats', {
        id, type: 'expense', units, categoryId: 'utilities', accountId: 'bank', note: id, every: 'month', anchor: Number(next.slice(8)), next,
      });
      await commit([bill('Gym', 80000), bill('Power', 95000), bill('Water', 20000)]);`);
    await settle(phone);
    const computer = await device();
    await computer.see('See your month fill up');
    await computer.run(`
      const { moveIn, signIn } = await import('/js/cloud.js');
      await moveIn(await signIn(${SIGN_IN}));`);
    await computer.see('Water');
    await computer.go('about:blank'); // closed until tomorrow

    // On the phone the gym is stopped and the water costs more. The next day it adds the two that are left,
    // and the power bill turns out to be higher.
    await phone.run(`
      const { commit, del, put, record } = await import('/js/store.js');
      await commit([del('repeats', 'Gym'), put('repeats', { ...record('repeats', 'Water'), units: 25000 })]);`);
    await settle(phone);
    for (const page of pages) await page.call('Page.addScriptToEvaluateOnNewDocument', { source: NEXT_DAY });
    await phone.go(`${address}/`);
    await phone.see('2 repeating entries added');
    await phone.tap('Power');
    await phone.type('134.5');
    await phone.tap('Save RM');
    await phone.until('the sheet to close', `!document.querySelector('dialog')`);
    await settle(phone);
    same('after the phone', await saved(), [['Power 134.5', 'Water 25'], ['Power', 'Water']]);

    // The computer is opened without a connection, still with yesterday's copy. The bills have to wait, also
    // when something else is added. A new repeat doesn't, and adds what it has owed since last week.
    await computer.call('Page.addScriptToEvaluateOnNewDocument', { source: OFFLINE });
    await computer.go(`${address}/`);
    await computer.see('Coming up');
    await computer.record('9', 'groceries', 'Milk');
    await computer.record('50', 'groceries', 'Vegetables', () => computer.run(`
      const { addDays, today } = await import('/js/dates.js');
      for (const [label, value] of [['Date', addDays(today(), -7)], ['Repeat', 'week']]) {
        const box = document.querySelector('dialog [aria-label="' + label + '"]');
        box.value = value;
        box.dispatchEvent(new Event('change'));
      }`));
    same('without a connection', await notesOn(computer), ['Milk', 'Vegetables', 'Vegetables']);
    await computer.run(`window.online = true; dispatchEvent(new Event('online'));`);
    await computer.until('news from the phone', `document.querySelector('.days')?.innerText.includes('134.50')`);
    await settle(computer);
    same('after the computer', await saved(), [['Milk 9', 'Power 134.5', 'Vegetables 50', 'Vegetables 50', 'Water 25'], ['Power', 'Vegetables', 'Water']]);
    await settle(phone);
    const everything = ['Milk', 'Power', 'Vegetables', 'Vegetables', 'Water'];
    same('on both', [await notesOn(phone), await notesOn(computer)], [everything, everything]);

    // Old records brought in on the phone are known on the computer.
    const check = async (one) => {
      await one.open('import');
      await one.until('the box for text', `(() => {
        const box = document.querySelector('textarea');
        if (box) { box.value = ${JSON.stringify(OLD_RECORDS)}; box.dispatchEvent(new Event('input')); }
        return Boolean(box);
      })()`);
      await one.tap('Check it');
      await one.see('1 row has a currency other than MYR and will be left out (row 6)');
      await one.see('1 row has money lent or borrowed and will be left out (row 7)');
    };
    await check(phone);
    await phone.look('checking an import');
    await phone.tap('Bring in 4 entries');
    await phone.tap('Later');
    await settle(phone);
    await settle(computer);
    await check(computer);
    await computer.see('4 entries already in Cairn will be skipped');
    await computer.see('Nothing to bring in');
    same('categories and accounts made', (await ask(`SELECT body ->> 'name' AS name FROM person_records
      WHERE kind IN ('categories', 'accounts') AND body ->> 'importId' IS NOT NULL ORDER BY name`)).map((made) => made.name),
    ['Food (dinner)', 'Food (lunch)', 'Maybank', 'Subscriptions & Membersh']);

    const misfits = found.filter((problem) => !problem.includes(': shortened: ')); // those names are long on purpose
    return { problems: [...misfits, ...pages.flatMap((page) => page.errors)], note: 'a phone and a computer, a day apart' };
  } finally {
    stop();
  }
}
