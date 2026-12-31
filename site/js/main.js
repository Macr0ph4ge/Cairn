// Starts the app, draws whichever screen is showing, and keeps the installed copy current.

import { h, toast } from './dom.js';
import { icon } from './icons.js';
import { today } from './dates.js';
import { guessCurrency, sampleData } from './defaults.js';
import { cloudState, keepInStep, whenCloudChanges, whenRepeatsAdded } from './cloud.js';
import { setCurrency, setMasked } from './money.js';
import { isDemo, isInstalled, isIOS } from './platform.js';
import { addNewStarters, category, cloudLogin, device, onChange, openStore, postDue, replaceEverything, settings, usesAccounts } from './store.js';
import { onRefresh, refresh, route, startRouter } from './ui.js';
import { accountsView, accountView } from './views/accounts.js';
import { budgetsView } from './views/budgets.js';
import { categoriesView } from './views/categories.js';
import { cloudView, joinView } from './views/cloud.js';
import { openEntry } from './views/entry.js';
import { homeView } from './views/home.js';
import { importView } from './views/import.js';
import { categoryView, entriesView, insightsView } from './views/insights.js';
import { peopleView } from './views/people.js';
import { searchView } from './views/search.js';
import { repeatsView, settingsView } from './views/settings.js';
import { installView, setupView } from './views/welcome.js';

const SCREENS = {
  '': { title: 'Home', view: homeView, tab: '' },
  insights: { title: 'Insights', view: insightsView, tab: 'insights' },
  category: { title: 'Category', view: categoryView, tab: 'insights' },
  entries: { title: 'All entries', view: entriesView, tab: 'insights' },
  budgets: { title: 'Budgets', view: budgetsView, tab: 'budgets' },
  accounts: { title: 'Accounts', view: accountsView, tab: 'accounts' },
  account: { title: 'Account', view: accountView, tab: 'accounts' },
  search: { title: 'Search', view: searchView, tab: '' },
  settings: { title: 'Settings', view: settingsView, tab: '' },
  categories: { title: 'Categories', view: categoriesView, tab: '' },
  repeats: { title: 'Repeats', view: repeatsView, tab: '' },
  cloud: { title: 'Cloud storage', view: cloudView, tab: '' },
  people: { title: 'People', view: peopleView, tab: '' },
  join: { title: 'Invitation', view: joinView, tab: '' },
  import: { title: 'Bring in old records', view: importView, tab: '' },
};

const TABS = [['', 'wall', 'Home'], ['insights', 'bars', 'Insights'], ['budgets', 'meter', 'Budgets'], ['accounts', 'wallet', 'Accounts']];

const root = document.getElementById('view');
const bar = document.getElementById('bar');
let browserIsFine = false; // set once someone on iPhone chooses not to install

const tabBar = h('nav', { class: 'tabs', 'aria-label': 'Main' },
  h('div', { class: 'tabs-pill' }, TABS.map(([path, picture, name]) =>
    h('a', { href: `#/${path}`, 'data-tab': path }, icon(picture), h('span', {}, name)))),
  h('button', { class: 'plus', 'aria-label': 'Add an entry', onclick: addEntry }, icon('plus', 30)));

/** Adding from an account's or category's page starts with that one filled in. */
function addEntry() {
  const [name, id] = route();
  openEntry(name === 'account' ? { accountId: id } : name === 'category' ? { type: category(id)?.type, categoryId: id } : {});
}

function applyTheme() {
  const { theme, appearance } = device();
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.appearance = appearance;
}

let topColour;

/** iOS colours the clock's area to match the bar, but only looks again when something fixed is
    added to the page. So when the colour changes, put the bar back in its place. */
function matchTop() {
  const colour = getComputedStyle(bar).backgroundColor;
  if (colour === topColour) return;
  topColour = colour;
  document.querySelector('meta[name="theme-color"]').content = colour; // for other browsers
  document.body.prepend(bar);
}

function render() {
  const config = settings();
  applyTheme();
  const [name, ...args] = route();
  if (!config) {
    const code = name === 'join' ? args[0] : undefined; // from an invitation's link
    tabBar.remove();
    bar.replaceChildren();
    root.replaceChildren(isIOS && !isInstalled && !browserIsFine
      ? installView(() => { browserIsFine = true; render(); }, code)
      : setupView(code));
    matchTop();
    return;
  }
  setCurrency(config.currency);
  setMasked(device().masked);

  const known = Object.hasOwn(SCREENS, name) && (usesAccounts() || SCREENS[name].tab !== 'accounts');
  const screen = SCREENS[known ? name : ''];
  const focused = document.activeElement?.dataset?.key;
  const [title, ...rest] = [screen.view(...args)].flat(Infinity).filter(Boolean);
  bar.replaceChildren(title);
  root.replaceChildren(
    ...(isDemo ? [h('p', { class: 'demo' }, 'Sample records. ', h('a', { href: './' }, 'Start your own'))] : []),
    ...rest);
  root.dataset.view = (known && name) || 'home';
  document.title = `${screen.title} · Cairn`;
  if (!tabBar.isConnected) document.body.append(tabBar);
  matchTop();
  for (const link of tabBar.querySelectorAll('a')) {
    link.hidden = link.dataset.tab === 'accounts' && !usesAccounts();
    if (link.dataset.tab === screen.tab) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  // Redrawing replaces every element, so hand focus back to the control that had it.
  if (focused) document.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

function sayAdded(count) {
  if (count) toast(`${count} repeating ${count === 1 ? 'entry' : 'entries'} added`);
}

/** Adds the repeats that have come due. With cloud storage on, that waits for the next sync. */
async function addDue() {
  if (settings()) sayAdded(await postDue());
}

async function start() {
  try {
    await openStore(isDemo ? 'cairn-demo' : 'cairn');
    if (isDemo) await replaceEverything(sampleData(today(), guessCurrency()));
  } catch (error) {
    console.error(error);
    root.replaceChildren(h('main', { class: 'welcome' }, h('div', { class: 'welcome-body' },
      h('h1', {}, 'Cairn can’t save here'),
      h('p', {}, 'This browser is blocking storage, which usually means a private window. Open Cairn in a normal one and try again.'))));
    return;
  }

  if (!cloudLogin()) await addNewStarters().catch(console.error);

  onRefresh(render);
  onChange(render);
  startRouter();
  render();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', matchTop);
  await addDue().catch(console.error);

  if (!isDemo) {
    // Only these two screens show how syncing is going.
    let trouble = false;
    whenCloudChanges(() => {
      const { problem } = cloudState();
      if (['settings', 'cloud'].includes(route()[0]) || trouble !== Boolean(problem)) refresh();
      trouble = Boolean(problem);
    });
    whenRepeatsAdded(sayAdded);
    keepInStep();
  }

  // The app can sit in the background for days, so catch up whenever it comes back.
  let day = today();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || day === today()) return;
    day = today();
    refresh();
    addDue().catch(console.error);
  });
}

/** Saves the app itself for offline use, and offers new versions as they arrive. */
async function keepCurrent() {
  if (!('serviceWorker' in navigator)) return;
  let updating = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (updating) location.reload(); });
  const offer = (worker) => toast('A new version of Cairn is ready.', {
    action: { label: 'Update', run: () => { updating = true; worker.postMessage('activate'); } },
  });
  const registration = await navigator.serviceWorker.register('sw.js');
  if (registration.waiting) offer(registration.waiting);
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
    });
  });
}

// Text follows the size chosen in iPhone Settings, up to the largest these screens can hold.
const MOST_TEXT = 23;
if (parseFloat(getComputedStyle(document.documentElement).fontSize) > MOST_TEXT) {
  document.documentElement.style.fontSize = `${MOST_TEXT}px`;
}

start();
addEventListener('load', () => keepCurrent().catch(console.error));

// Sheets fill the screen, or the part of it the keyboard leaves free. The height iOS gives can
// be short by the status bar, so only a big enough drop from the tallest seen is a keyboard.
const KEYBOARD = 120;
const viewport = window.visualViewport;
const tallest = new Map(); // for each width, as turning the phone changes both
const followKeyboard = () => {
  if (viewport.scale > 1) return; // zoomed in, which looks just like a keyboard
  const full = Math.max(viewport.height, tallest.get(innerWidth) ?? 0);
  tallest.set(innerWidth, full);
  const covered = full - viewport.height;
  const top = covered > KEYBOARD ? viewport.offsetTop : 0;
  const bottom = covered > KEYBOARD ? Math.max(covered - top, 0) : 0;
  document.documentElement.style.setProperty('--view-top', `${top}px`);
  document.documentElement.style.setProperty('--view-bottom', `${bottom}px`);
};
viewport.addEventListener('resize', followKeyboard);
viewport.addEventListener('scroll', followKeyboard);
followKeyboard();
