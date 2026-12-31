// Which screen is showing and what it's set to. Kept in memory only.

import { monthKeyOf, today } from './dates.js';
import { settings } from './store.js';

export const ui = {
  month: null, // the month on Home and Budgets; null means the current one
  span: 'month', // Insights: week, month or year
  day: null, // Insights: any day inside the period on show
  type: 'expense', // Insights: spent or received
  order: 'newest', // a category's entries: one of ORDERS in components.js
  unfolded: new Set(), // the notes whose entries are showing, so they still are after changing one
};

export const thisMonth = () => monthKeyOf(today(), settings().monthStart);
export const shownMonth = () => ui.month ?? thisMonth();

let render = () => {};
export const onRefresh = (fn) => { render = fn; };
export const refresh = () => render();

/* ---- Moving between screens --------------------------------------------------------
   Tabs replace the current history step and inner pages add one, so swiping back from the
   edge of the screen behaves the way it does in any iPhone app. */

let depth = 0;
const scrolls = new Map();

export const route = () => location.hash.replace(/^#\//, '').split('/').map(decodeURIComponent);

export function go(path, { replace = false } = {}) {
  scrolls.set(depth, scrollY);
  ui.unfolded.clear();
  if (replace) history.replaceState({ depth }, '', `#/${path}`);
  else history.pushState({ depth: ++depth }, '', `#/${path}`);
  render();
  scrollTo(0, 0);
}

export function goBack(fallback = '') {
  if (depth > 0) history.back();
  else go(fallback, { replace: true });
}

export function startRouter() {
  history.scrollRestoration = 'manual';
  history.replaceState({ depth: 0 }, '');
  addEventListener('popstate', (event) => {
    scrolls.set(depth, scrollY);
    depth = event.state?.depth ?? 0;
    render();
    scrollTo(0, scrolls.get(depth) ?? 0);
  });
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#/"]');
    if (!link) return;
    event.preventDefault();
    go(link.getAttribute('href').slice(2), { replace: link.hasAttribute('data-tab') });
  });
}
