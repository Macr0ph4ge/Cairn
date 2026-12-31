// Walks every screen and sheet of the open app and reports anything that spills out of
// the page, gets cut off, or is too small to tap. tests/run.mjs does this at several sizes.
// To run it by hand, use the app's own page:
//   (await import('/tests/layout-audit.js')).audit()
// Open the app with ?demo first, so there is something on every screen.

import { addDays, today } from '/js/dates.js';
import { accounts, commit, del, entries, put, saveSettings } from '/js/store.js';
import { ui } from '/js/ui.js';
import { contrast } from '/tests/contrast-audit.js';

const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));

/** Waits for something to be true and for everything to stop moving, however slow the computer. */
async function until(ready) {
  for (const stop = performance.now() + 20_000; !ready() || document.getAnimations().length;) {
    if (performance.now() > stop) throw new Error(`Waited 20 seconds for ${ready}`);
    await frame();
  }
  await frame(); // a sheet fits its contents to the screen just after it opens
}

const all = (selector, root = document) => [...root.querySelectorAll(selector)];
const describe = (el) => `${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').split(' ').join('.')} "${el.textContent.trim().slice(0, 28)}"`;

/** Whatever doesn't fit on the screen, or in the sheet that's open over it. */
export function problems(where) {
  const found = [];
  const root = all('dialog[open]').at(-1) ?? document;
  if (document.documentElement.scrollWidth > innerWidth) found.push(`page is ${document.documentElement.scrollWidth}px wide`);
  for (const el of all('h1, h2, p, span, strong, button, dt, dd, a, td, th, text', root)) {
    const box = el.getBoundingClientRect();
    if (!box.width || el.closest('.unseen, .soon, .themes, [aria-hidden="true"]')) continue; // the first two scroll sideways on purpose
    if (box.right > innerWidth + 1 || box.left < -1) found.push(`off screen: ${describe(el)} ${Math.round(box.left)}–${Math.round(box.right)}`);
    const style = getComputedStyle(el);
    const hides = style.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1;
    if (hides) found.push(`${style.textOverflow === 'ellipsis' ? 'shortened' : 'cut off'}: ${describe(el)}`);
    // Text wider than the button or chip that holds it.
    if (el.matches('.button, .key, .choice') && el.scrollWidth > el.clientWidth + 1) found.push(`too tight: ${describe(el)}`);
  }
  for (const el of all('button, a, summary, .segmented label', root)) {
    const box = el.getBoundingClientRect();
    if (box.width && !el.matches('.link, .demo a, .brick') && (box.height < 36 || box.width < 36)) {
      found.push(`small target ${Math.round(box.width)}×${Math.round(box.height)}: ${describe(el)}`);
    }
  }
  return [...new Set(found)].map((problem) => `${where}: ${problem}`);
}

let bar;

/** iOS carries the title bar's colour on behind the clock, but only if what it finds at the top
    middle of the page is fixed, solid, nearly full width and over 10px tall. It also has to be
    the same element each time. Otherwise it blurs the top of the app. */
function clockArea(where) {
  const found = document.elementFromPoint(innerWidth / 2, 4)?.closest('#bar');
  const box = found?.getBoundingClientRect();
  const style = found && getComputedStyle(found);
  const fine = found && found === (bar ??= found) && style.position === 'fixed' && box.top === 0 && box.height > 10
    && box.width >= innerWidth * 0.9 && style.backgroundColor.startsWith('rgb(')
    && style.backgroundColor === getComputedStyle(document.documentElement).backgroundColor;
  return fine ? [] : [`${where}: iOS would blur the top of this screen`];
}

/** Copies added before version 2.2 run under the clock, and nothing stops iOS blurring the top of those.
    It doesn't show on one plain colour, but anything light smears, so sheets have to start that lower down.
    On a Pro Max, whose status bar is 62 points tall, the blur ends at 96. */
function smeared(where) {
  const page = getComputedStyle(document.documentElement);
  const seen = new Set();
  for (let y = parseFloat(page.getPropertyValue('--safe-top')) * 96 / 62 - 1; y > 0; y -= 4) {
    for (let x = 5; x < innerWidth; x += 10) {
      let el = document.elementFromPoint(x, y);
      while (getComputedStyle(el).backgroundColor.endsWith(', 0)')) el = el.parentElement; // see-through
      seen.add(el);
    }
  }
  return [...seen].filter((el) => contrast(getComputedStyle(el).backgroundColor, page.backgroundColor) > 2)
    .map((el) => `${where}: iOS would smear the top of ${describe(el)}`);
}

async function visit(path) {
  const [name] = path.split('/');
  location.hash = `#/${path}`;
  await until(() => document.getElementById('view').dataset.view === (name || 'home'));
}

const button = (text) => all('button').find((el) => el.textContent.startsWith(text));

/** Turns accounts off and looks for any trace of them, then brings in records that have some. */
async function withoutAccounts() {
  const names = accounts().map((a) => a.name).filter((name) => name !== 'Savings'); // also what one note says
  const found = [];
  const check = (where) => {
    found.push(...problems(where));
    for (const name of names) if (document.body.innerText.includes(name)) found.push(`${where}: still mentions ${name}`);
  };
  await saveSettings({ useAccounts: false });
  for (const path of ['', 'insights', 'budgets', `category/rent/${today().slice(0, 7)}`, 'repeats', 'settings', 'search', 'import']) {
    await visit(path);
    if (path === 'search') {
      const box = document.querySelector('input[type="search"]');
      box.value = 'a';
      box.dispatchEvent(new Event('input'));
    }
    check(`${path || 'home'}, without accounts`);
  }
  if (document.querySelector('.tabs a[data-tab="accounts"]').checkVisibility()) found.push('the Accounts tab is still there');
  location.hash = '#/accounts';
  await until(() => document.getElementById('view').dataset.view === 'home');

  await visit('import');
  const paste = document.querySelector('textarea');
  paste.value = `Date,Type,Category,Amount,Account,Note\n${today()},Expense,Pets,12.50,Ivory card,Vet\n${today()},Transfer,,200,Bank->Ivory card,Payment\n`;
  paste.dispatchEvent(new Event('input'));
  button('Check it').click();
  await until(() => button('Bring in 1 entry'));
  check('checking an import, without accounts');
  if (!document.body.innerText.includes('1 entry moved money between accounts')) found.push('an import leaves moves out without saying so');
  const before = accounts().length;
  button('Bring in 1 entry').click();
  await until(() => document.querySelector('.toast')?.textContent === '1 entry brought in');
  if (accounts().length !== before) found.push('an import adds an account nobody can see');
  if (document.querySelector('dialog')) found.push('an import asks to check accounts that are turned off');
  await saveSettings({ useAccounts: true });
  return found;
}

/** Takes that import out again. The first time the phone won't save, and Cairn has to say so. */
async function removeImport() {
  const found = [];
  const before = entries().length;
  const remove = async () => {
    const last = document.querySelector('.toast');
    await visit('import');
    button('Remove').click();
    await until(() => document.querySelector('dialog'));
    all('dialog button').find((el) => el.textContent === 'Remove').click();
    await until(() => ![null, last].includes(document.querySelector('.toast')));
    return document.querySelector('.toast').textContent;
  };
  const { delete: works } = IDBObjectStore.prototype;
  const { error } = console;
  IDBObjectStore.prototype.delete = () => { throw new Error('refused on purpose'); };
  console.error = () => {};
  const refused = await remove();
  IDBObjectStore.prototype.delete = works;
  console.error = error;
  if (refused === 'Removed' || entries().length !== before) found.push(`an import that couldn’t be removed says “${refused}”`);
  if (await remove() !== 'Removed' || entries().length !== before - 1) found.push('an import can’t be removed');
  return found;
}

/** From a year in Insights into a category, through every order, then into one of its months and back. */
async function lookCloser() {
  const found = [];
  const over = () => document.querySelector('.headline-label').textContent;
  Object.assign(ui, { span: 'year', day: addDays(today(), -40) }); // early in January there's hardly anything in this year
  await visit('insights');
  found.push(...problems('a year'));
  all('.gauge').find((el) => el.textContent.includes('Eating out')).click();
  await until(() => document.querySelector('.bar-title')?.textContent === 'Eating out');
  const year = over();

  const select = document.querySelector('[aria-label="Sort entries"]');
  for (const { value, text } of [...select.options]) {
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await frame();
    found.push(...problems(text));
  }
  document.querySelector('summary.row').click();
  document.querySelector('.part').click();
  await until(() => document.querySelector('dialog'));
  document.querySelector('.save').click();
  await until(() => !document.querySelector('dialog'));
  if (!document.querySelector('details[open] .part')) found.push('changing an entry folds up the note it’s under');
  found.push(...problems('a note’s entries'));

  const chart = document.querySelector('.plot');
  while (!document.querySelector('.readout-action button')) chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
  document.querySelector('.readout-action button').click();
  await until(() => over() !== year);
  found.push(...problems('one of its months'));
  history.back();
  await until(() => over() === year);
  Object.assign(ui, { span: 'month', day: null, order: 'highest' });
  await visit(`entries/expense/${today().slice(0, 7)}`);
  found.push(...problems('all entries, highest first'));
  ui.order = 'newest';

  await visit('');
  document.querySelector('[data-key="prev"]').click();
  await frame();
  const month = document.querySelector('.stepper h1').textContent;
  document.querySelector('.brick[href="#/insights"]').click();
  await until(() => document.getElementById('view').dataset.view === 'insights');
  if (document.querySelector('.stepper h1').textContent !== month) found.push('the smallest categories of an earlier month open another month');
  Object.assign(ui, { month: null, day: null });

  await visit('category/salary');
  document.querySelector('.plus').click();
  await until(() => document.querySelector('dialog'));
  if (document.querySelector('.choice[aria-pressed="true"]')?.dataset.id !== 'salary') found.push('adding to an income category doesn’t start with it');
  document.querySelector('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
  await until(() => !document.querySelector('dialog'));
  return found;
}

/** The only open account has to stay, even with nothing in it and others that are closed. */
async function keepOneOpen() {
  const mine = accounts();
  const spare = { id: 'spare', name: 'Spare', kind: 'cash', opening: 0, order: 9, archived: false };
  await commit([...mine.map((a) => put('accounts', { ...a, archived: true })), put('accounts', spare)]);
  await visit('account/spare');
  document.querySelector('[aria-label="Edit account"]').click();
  await until(() => document.querySelector('dialog'));
  button('Delete this account').click();
  await until(() => document.querySelector('dialog .toast') || all('dialog').length > 1);
  const found = all('dialog').length > 1 ? ['the only open account can be deleted'] : [];
  for (const open of all('dialog[open]')) open.dispatchEvent(new Event('cancel', { cancelable: true }));
  await until(() => !document.querySelector('dialog'));
  await commit([...mine.map((a) => put('accounts', a)), del('accounts', 'spare')]);
  return found;
}

export async function audit(textSize) {
  if (textSize) document.documentElement.style.fontSize = `${textSize}px`;
  const found = [];
  let categoriesInView;

  const screens = [
    '', 'insights', 'budgets', 'accounts', 'account/bank', `category/eating-out/${today().slice(0, 7)}`, `category/eating-out/${today()}`,
    `entries/expense/${today().slice(0, 7)}`, 'settings', 'categories', 'repeats', 'search', 'cloud', 'import',
  ];
  for (const path of screens) {
    await visit(path);
    const name = path || 'home';
    found.push(...problems(name), ...clockArea(name));
    scrollTo(0, document.documentElement.scrollHeight);
    found.push(...clockArea(`${name}, scrolled down`));
  }

  // Which screen, the sheet's name, and what to tap to open it.
  const sheets = [
    ['', 'new entry', '.plus'], ['', 'see all categories', '.plus', '.choice.other'], ['budgets', 'budget sheet', '.gauge'],
    ['budgets', 'every category', '.heading .link'], ['accounts', 'account sheet', '.account.new'], ['categories', 'category sheet', '.sort-row .row'],
  ];
  for (const [path, name, ...taps] of sheets) {
    await visit(path);
    for (const [i, selector] of taps.entries()) {
      document.querySelector(selector).click();
      await until(() => all('dialog[open]').length > i);
    }
    found.push(...problems(name), ...smeared(name));
    const dialog = all('dialog[open]').at(-1);
    const panel = dialog.querySelector('.panel');
    const save = panel.querySelector('.save');
    if (getComputedStyle(panel).overflowY !== 'auto' && save?.getBoundingClientRect().bottom > innerHeight) {
      found.push(`${name}: the save button is below the bottom of the screen`);
    }
    categoriesInView ??= panel.querySelector('.entry-choices')?.querySelectorAll('[data-id]').length;
    for (const open of all('dialog[open]')) open.dispatchEvent(new Event('cancel', { cancelable: true }));
    await until(() => !document.querySelector('dialog'));
  }

  found.push(...await lookCloser(), ...await withoutAccounts(), ...await removeImport(), ...await keepOneOpen());

  await visit('');
  document.documentElement.style.fontSize = '';
  return { problems: found, categoriesInView };
}
