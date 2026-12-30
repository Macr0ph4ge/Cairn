// Two people sharing one Cairn on two iPhones, tapping and typing as they would. It checks that
// nobody's records ever reach anybody else, and that every screen on the way fits.

import { serve } from './server.mjs';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1';
const SAMS = 'four grey stones'; // made up for this check
const SAMS_NEXT = 'five green stones';
const MEIS = 'seven paper boats';

// Each screen is measured at both. Long labels may be shortened on the smaller one.
const SIZES = [{ width: 375, height: 667, text: 21, mayShorten: true }, { width: 440, height: 894, text: 17 }];
const USUAL = SIZES[1];

/** What pressing Escape does, until there's no sheet left. */
const closeSheet = `(() => {
  document.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }));
  return !document.querySelector('dialog');
})()`;

/** Works a phone the way a person would. `found` collects anything that doesn't fit. */
export function hands(page, found) {
  const front = `([...document.querySelectorAll('dialog[open]:not([data-closing])')].at(-1) ?? document.body)`;
  const text = (value) => JSON.stringify(value);
  const until = page.until;
  const press = (what, find) => until(what, `(() => { const it = ${find}; it?.click(); return Boolean(it); })()`);
  const me = {
    until,
    tap: (words) => press(`“${words}” to tap`, `[...${front}.querySelectorAll('button, a, label')]
      .find((el) => !el.disabled && el.checkVisibility() && el.textContent.trim().startsWith(${text(words)}))`),
    fill: (label, value) => until(`a box for “${label}”`, `(() => {
      const box = [...${front}.querySelectorAll('input')].find((el) => el.checkVisibility() && el.ariaLabel === ${text(label)});
      if (box) { box.value = ${text(value)}; box.dispatchEvent(new Event('input', { bubbles: true })); }
      return Boolean(box);
    })()`),
    see: (words) => until(`“${words}”`, `${front}.innerText.includes(${text(words)})`),
    open: (path) => page.run(`location.hash = '#/${path}';`),
    /** Checks that everything in front fits. The usual size comes last, and stays. */
    look: async (where) => {
      for (const { width, height, text: size, mayShorten } of SIZES) {
        await page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 3, mobile: true });
        const problems = await page.run(`
          document.documentElement.style.fontFamily = 'Arial, "Liberation Sans"';
          document.documentElement.style.fontSize = '${size}px';
          await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 30)));
          return (await import('/tests/layout-audit.js')).problems(${text(`${where}, ${width} wide`)});`);
        found.push(...problems.filter((problem) => !(mayShorten && problem.includes(': shortened: '))));
      }
    },
    type: async (amount) => {
      for (const key of amount) await press(`the ${key} key`, `[...document.querySelectorAll('.key')].find((el) => el.textContent === '${key}')`);
    },
    entries: () => page.run(`return [...document.querySelectorAll('.days .row-title')].map((el) => el.textContent);`),
    /** `more` can fill in the rest before it's saved. */
    record: async (amount, category, note, more) => {
      await press('the + button', `document.querySelector('.plus')`);
      await me.type(amount);
      await press(`the ${category} tile`, `document.querySelector('[data-id="${category}"]')`);
      await me.fill('Note', note);
      await more?.();
      await me.tap('Save RM');
      await until('the entry to appear', `!document.querySelector('dialog') && document.querySelector('.days')?.innerText.includes(${text(note)})`);
    },
    choosePassword: async (password) => {
      await me.fill('New password', password);
      await me.fill('The same again', password);
    },
  };
  return me;
}

export async function sharing(chrome) {
  const { address, stop } = await serve({ port: 0 });
  const found = [];
  const pages = [];
  const phone = async (path = '') => {
    const page = await chrome.phone(`${address}/${path}`, { width: USUAL.width, height: USUAL.height, agent: IPHONE });
    pages.push(page);
    return hands(page, found);
  };
  const same = (what, actual, expected) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)} but got ${JSON.stringify(actual)}`);
  };
  /** What the database holds, looked at from outside the app. */
  const saved = async () => (await (await fetch(`${address}/tests/sql`, { method: 'POST', body: 'SELECT person, note FROM entries ORDER BY person, note' })).json())
    .map((row) => `${row.person}: ${row.note}`);
  const untilSaved = async (expected) => {
    for (const end = Date.now() + 10_000; ; await new Promise((done) => setTimeout(done, 100))) {
      const now = await saved();
      if (JSON.stringify(now) === JSON.stringify(expected)) return;
      if (Date.now() > end) same('in the database', now, expected);
    }
  };

  try {
    // Sam starts on their own, then turns on cloud storage.
    const sam = await phone();
    await sam.tap('Use it in the browser instead');
    await sam.tap('Start');
    await sam.record('12', 'groceries', 'Sam’s bread');
    await sam.open('people');
    await sam.see('Turn on cloud storage first');
    await sam.look('people, before cloud storage');
    await sam.open('cloud');
    await sam.see('Your database is ready');
    await sam.look('setting up');
    await sam.fill('Your name', 'Sam');
    await sam.choosePassword(SAMS);
    await sam.tap('Turn on cloud storage');
    await sam.see('Everything is saved');
    await sam.look('signed in');
    await untilSaved(['Sam: Sam’s bread']);

    // Sam invites Mei.
    await sam.open('people');
    await sam.see('You, the owner');
    await sam.tap('Invite someone');
    await sam.look('inviting someone');
    await sam.fill('Their name', 'Mei');
    await sam.tap('Make an invitation');
    const code = await sam.until('an invitation code', `document.querySelector('dialog .code')?.textContent`);
    await sam.look('an invitation');
    await sam.tap('Done');
    await sam.see('Invited until');
    await sam.look('people');
    await sam.tap('Mei');
    await sam.look('one person');
    await sam.until('the sheet to close', closeSheet);

    // Mei follows the link on another phone, and joins.
    const mei = await phone(`#/join/${code}`);
    await mei.see(code);
    await mei.look('an invitation, before installing');
    await mei.tap('Use it in the browser instead');
    await mei.see('Hello, Mei');
    await mei.look('joining');
    await mei.choosePassword(MEIS);
    await mei.tap('Join');
    await mei.see('Welcome, Mei');
    await mei.look('joined');
    await mei.tap('Start');
    await mei.record('8', 'eating-out', 'Mei’s noodles');
    await untilSaved(['Mei: Mei’s noodles', 'Sam: Sam’s bread']);
    same('on Mei’s phone', await mei.entries(), ['Mei’s noodles']);

    // Sam changes their password, sees only their own records, and turns accounts off.
    await sam.open('cloud');
    await sam.tap('Change your name or password');
    await sam.look('changing a password');
    await sam.fill('New password, if you want one', SAMS_NEXT);
    await sam.fill('The same again', SAMS_NEXT);
    await sam.tap('Save');
    await sam.see('Everything is saved');
    await sam.open('settings');
    await sam.tap('Accounts');
    await sam.until('the Accounts tab to go', `!document.querySelector('.tabs a[data-tab="accounts"]').checkVisibility()`);
    await sam.look('settings, without accounts');
    await sam.open('');
    same('on Sam’s phone', await sam.entries(), ['Sam’s bread']);
    await sam.look('home, without accounts');
    await sam.until('the + button', `(() => { document.querySelector('.plus').click(); return document.querySelector('dialog'); })() !== null`);
    await sam.look('a new entry, without accounts');
    same('kinds of entry', await sam.until('them', `[...document.querySelectorAll('dialog .segmented label')].map((el) => el.textContent).join()`), 'Spent,Received');
    same('chips', await sam.until('them', `[...document.querySelectorAll('dialog .chip > span')].map((el) => el.textContent).join()`), 'Today,Repeat');
    await sam.until('the sheet to close', closeSheet);

    // Mei signs out, which leaves nothing behind for whoever has the phone next.
    await mei.open('cloud');
    await mei.see('Signed in as Mei');
    await mei.look('signed in, not the owner');
    await mei.tap('Sign out');
    await mei.look('signing out');
    await mei.tap('Sign out and clear');
    await mei.see('Put Cairn on your Home Screen');
    await mei.tap('Use it in the browser instead');
    await mei.see('See your month fill up');

    // Sam borrows it. The old password no longer works, and their settings come along.
    await mei.tap('Sign in');
    await mei.fill('Name', 'sam');
    await mei.fill('Password', SAMS);
    await mei.tap('Sign in');
    await mei.see('don’t match');
    await mei.look('signing in');
    await mei.fill('Password', SAMS_NEXT);
    await mei.tap('Sign in');
    await mei.until('Sam’s records', `document.querySelector('.days')?.innerText.includes('Sam’s bread')`);
    same('on the borrowed phone', await mei.entries(), ['Sam’s bread']);
    same('accounts there', await mei.until('the tab bar', `String(document.querySelector('.tabs a[data-tab="accounts"]').checkVisibility())`), 'false');

    // Sam leaves a copy behind. Mei is asked about it, and it stays out of her records.
    await mei.open('cloud');
    await mei.tap('Sign out');
    await mei.tap('Sign out but keep');
    await mei.see('Your records will come down');
    await mei.look('signing in on the Cloud storage page');
    await mei.fill('Name', 'Mei');
    await mei.fill('Password', MEIS);
    await mei.tap('Sign in');
    await mei.see('already has 1 entry');
    await mei.look('entries already here');
    await mei.tap('Take it off');
    await mei.until('Mei’s records', `(() => {
      [...document.querySelectorAll('button')].find((el) => el.textContent === 'Use it in the browser instead')?.click();
      return document.querySelector('.days')?.innerText.includes('Mei’s noodles');
    })()`);
    same('on Mei’s phone again', await mei.entries(), ['Mei’s noodles']);
    await untilSaved(['Mei: Mei’s noodles', 'Sam: Sam’s bread']);

    // Sam removes Mei, whose phone keeps its copy and says what happened.
    await sam.open('people');
    await sam.see('Joined');
    await sam.tap('Mei');
    await sam.see('If they forget their password');
    await sam.look('one person, joined');
    await sam.tap('Remove Mei');
    await sam.tap('Remove');
    await sam.see('Mei removed');
    await untilSaved(['Sam: Sam’s bread']);
    await mei.open('cloud');
    await mei.tap('Sync now');
    await mei.see('Needs attention');
    await mei.look('signed out from elsewhere');
    same('what Mei still has', await mei.until('Home', `(() => { location.hash = '#/'; return document.querySelector('.days .row-title')?.textContent; })()`), 'Mei’s noodles');

    // A wrong password is a refusal the browser itself reports, so it's expected here.
    const errors = pages.flatMap((page) => page.errors).filter((error) => !/status of 40[14]/.test(error));
    return { problems: [...new Set([...found, ...errors])], note: `${pages.length} phones, ${SIZES.map((size) => size.width).join(' and ')} wide` };
  } finally {
    stop();
  }
}
