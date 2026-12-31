// Pieces shared by several screens.

import { h } from './dom.js';
import { icon } from './icons.js';
import { ACCOUNT_KINDS } from './defaults.js';
import { dayLabel } from './dates.js';
import { money, moneyParts } from './money.js';
import { isIOS } from './platform.js';
import { account, byNote, category, effectOn, spentIn, sumOf, usesAccounts } from './store.js';
import { openEntry } from './views/entry.js';
import { goBack, ui } from './ui.js';

/* ---- Blocks ----------------------------------------------------------------------- */

/** A coloured square with a picture on it. size: 'small', 'large', or left out. */
export const block = (picture, hue, size) =>
  h('span', { class: size ? `block ${size}` : 'block', 'data-hue': hue }, icon(picture, { small: 20, large: 32 }[size] ?? 24));

export const categoryBlock = (c, size) => block(c?.icon ?? 'dots', c?.hue ?? 'slate', size);
export const accountBlock = (a, size) => block(ACCOUNT_KINDS[a.kind].icon, ACCOUNT_KINDS[a.kind].hue, size);

/** A category to pick from a grid. */
export const categoryTile = (c, chosen, onclick) => h('button', {
  class: 'choice', 'data-id': c.id, 'data-hue': c.hue, 'aria-pressed': String(chosen), onclick,
}, categoryBlock(c), h('span', {}, c.name));

/** The odd one out at the end of a grid, such as New or See all. */
export const otherTile = (picture, label, onclick) =>
  h('button', { class: 'choice other', onclick }, h('span', { class: 'block' }, icon(picture)), h('span', {}, label));

/* ---- Figures ---------------------------------------------------------------------- */

/** A large amount with a smaller symbol and cents. It shrinks to fit when it is long. */
export function figure(units) {
  const parts = moneyParts(units);
  const length = parts.reduce((n, p) => n + p.value.length * (p.type === 'integer' ? 1 : 0.55), 0);
  return h('p', { class: 'figure', style: { '--length': length.toFixed(1) } },
    parts.map(({ type, value }) => {
      if (type === 'currency') return h('span', { class: 'figure-symbol' }, value);
      if (type === 'decimal' || type === 'fraction') return h('span', { class: 'figure-cents' }, value);
      return value;
    }));
}

const percent = (n) => `${Math.min(n, 1) * 100}%`;

/**
 * A row that fills with its own colour. The words are drawn twice, light and dark, and the
 * dark copy only shows where the colour has reached, so they stay readable either side.
 */
export function gauge({ picture, hue, title, detail, value, note, fill, pace = 1, state, onclick }) {
  const face = () => [
    icon(picture),
    h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, title), detail && h('span', { class: 'row-detail' }, detail)),
    h('span', { class: 'row-text' },
      h('span', { class: 'gauge-value' }, state && state !== 'ok' && icon('alert', 17), value),
      note && h('span', { class: 'row-detail' }, note)),
  ];
  return h('button', { class: 'gauge', 'data-hue': hue, 'data-state': state, onclick },
    h('span', { class: 'gauge-face' }, face()),
    h('span', { class: 'gauge-face gauge-fill', 'aria-hidden': 'true', style: { '--fill': percent(fill) } }, face()),
    pace < 1 && h('span', { class: `gauge-pace${fill > pace ? ' over-bricks' : ''}`, style: { '--at': percent(pace) } }));
}

/* ---- Page furniture --------------------------------------------------------------- */

/** The coloured top of a screen. Its bar comes first and on its own, because that stays put
    under the clock while the rest scrolls away. */
export const stage = (bar, ...children) =>
  [bar, h('section', { class: 'stage' }, h('div', { class: 'stage-inner' }, children))];

export const page = (...children) => h('div', { class: 'page' }, h('div', { class: 'page-inner' }, children));

export const headline = (label, units, note) => h('div', { class: 'headline' },
  h('div', { class: 'headline-label' }, label), figure(units), note && h('p', { class: 'headline-note' }, note));

export const heading = (title, extra, small) =>
  h('div', { class: small ? 'heading small' : 'heading' }, h('h2', {}, title), extra);

export const iconButton = (name, label, onclick, extra) =>
  h('button', { class: 'icon-button', 'aria-label': label, onclick, ...extra }, icon(name));

/** The bar on an inner page: back, title and an optional action. */
export const innerBar = (title, { fallback, action } = {}) =>
  h('div', { class: 'bar' },
    iconButton('left', 'Back', () => goBack(fallback)),
    h('h1', { class: 'bar-title' }, title),
    action ?? h('span', { class: 'icon-button' }));

/* ---- Rows of settings -------------------------------------------------------------- */

const rowText = (label, detail, danger) => h('span', { class: 'row-text' },
  h('span', { class: danger ? 'row-title danger-text' : 'row-title' }, label), detail && h('span', { class: 'row-detail' }, detail));

export const linkRow = (picture, hue, label, value, href) => h('a', { class: 'row plain pictured', href },
  block(picture, hue, 'small'), h('span', { class: 'row-title' }, label), h('span', { class: 'row-value' }, value), icon('right', 18));

export const actionRow = (label, detail, onclick, danger) =>
  h('button', { class: 'row plain', onclick }, rowText(label, detail, danger));

/** A setting that's either on or off. */
export function switchRow(label, detail, on, onchange) {
  const control = h('input', {
    type: 'checkbox', role: 'switch', class: 'switch', 'aria-label': label, checked: on, 'data-key': `switch:${label}`,
    onchange: () => onchange(control.checked),
  });
  return h('label', { class: 'row plain' }, rowText(label, detail), control);
}

/** Lets a tap on something else open the phone's own date, month or list picker. On a
    computer, date fields only open from their small calendar button, so ask for it. */
export function nativePicker(tag, props, ...children) {
  const needsHelp = tag === 'input' && !isIOS;
  return h(tag, {
    class: 'native-picker',
    onclick: needsHelp && ((event) => { try { event.target.showPicker(); } catch { /* it can still be typed into */ } }),
    ...props,
  }, ...children);
}

/** Previous, title, next. Tapping the title opens a month picker when one makes sense. */
export function stepper({ label, onprev, onnext, picker }) {
  return h('div', { class: 'stepper' },
    iconButton('left', 'Previous', onprev, { 'data-key': 'prev' }),
    h('div', { class: 'stepper-title' }, h('h1', {}, label), picker && icon('down', 18), picker),
    iconButton('right', 'Next', onnext ?? (() => {}), { 'data-key': 'next', disabled: !onnext }));
}

let groups = 0;

/** A row of choices where exactly one is on. */
export function segmented(label, options, value, onchange) {
  const name = `choice-${groups++}`;
  return h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label },
    Object.entries(options).map(([key, text]) =>
      h('label', {},
        h('input', {
          type: 'radio', name, value: key, checked: key === value, 'data-key': `${label}:${key}`,
          onchange: () => onchange(key),
        }),
        h('span', {}, text))));
}

export const empty = (title, text, action) =>
  h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, title), h('p', {}, text), action);

/* ---- Entries ---------------------------------------------------------------------- */

export const counted = (n) => `${n.toLocaleString()} ${n === 1 ? 'entry' : 'entries'}`;

/** One entry. Seen from an account's page, the amount shows what it did to that account. */
function entryRow(e, { accountId }) {
  const isMove = e.type === 'transfer';
  const c = category(e.categoryId);
  const from = account(e.accountId)?.name ?? 'Unknown';
  const place = isMove ? `${from} to ${account(e.toAccountId)?.name ?? 'Unknown'}` : usesAccounts() && from;
  const change = accountId ? effectOn(accountId, e) : e.type === 'expense' ? -e.units : e.units;
  const plain = isMove && !accountId;
  const detail = [!isMove && e.note && c?.name, place].filter(Boolean).join(' · ');
  return h('button', { class: 'row', onclick: () => openEntry({ entry: e }) },
    isMove ? block('swap', 'slate') : categoryBlock(c),
    h('span', { class: 'row-text' },
      h('span', { class: 'row-title' }, e.note || (isMove ? 'Moved money' : c?.name ?? 'Other')),
      detail && h('span', { class: 'row-detail' }, detail)),
    h('span', { class: 'row-amount', 'data-tone': plain ? 'soft' : change > 0 ? 'good' : null },
      money(change, { symbol: false, sign: plain ? 'none' : 'both' })));
}

const PAGE = 120;

/** Entries grouped by day, in the order they come, with each day's spending beside its heading. */
export function dayGroups(list, options = {}) {
  const box = h('div', { class: 'days' });
  let shown = 0;
  const more = h('button', { class: 'button soft', onclick: () => add() }, 'Show more entries');
  function add() {
    let end = Math.min(shown + PAGE, list.length);
    while (end < list.length && list[end].date === list[end - 1].date) end++; // never split a day
    for (let i = shown; i < end;) {
      const { date } = list[i];
      const day = [];
      while (i < end && list[i].date === date) day.push(list[i++]);
      const spent = spentIn(day);
      box.append(h('section', {},
        heading(dayLabel(date), spent > 0 && !options.accountId && h('span', {}, money(spent, { symbol: false })), true),
        h('div', { class: 'card' }, day.map((e) => entryRow(e, options)))));
    }
    shown = end;
    if (shown < list.length) box.append(more);
    else more.remove();
  }
  add();
  return box;
}

/** Entries, or what they add up to by note, with a bar under each to compare it with the biggest. */
function bySize(items, mixed) {
  const total = sumOf(items);
  const most = Math.max(...items.map((item) => item.units));

  const row = (tag, item, title, detail, onclick) => {
    const c = category(item.categoryId);
    const share = item.units / total;
    return h(tag, { class: 'row sized', 'data-hue': c?.hue ?? 'slate', style: { '--size': percent(item.units / most) }, onclick },
      mixed && categoryBlock(c, 'small'),
      h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, title), detail && h('span', { class: 'row-detail' }, detail)),
      h('span', { class: 'row-text' },
        h('span', { class: 'row-amount' }, money(item.units, { symbol: false })),
        share >= 0.01 && h('span', { class: 'row-detail' }, `${Math.round(share * 100)}%`)));
  };

  const single = (e) => {
    const [title, ...rest] = new Set([e.note, mixed && category(e.categoryId)?.name, dayLabel(e.date)].filter(Boolean));
    return row('button', e, title, rest.join(' · '), () => openEntry({ entry: e }));
  };

  /** Everything with the same note as one row, which opens to show the entries themselves. */
  const group = (g) => h('details', {
    open: ui.unfolded.has(g.key), ontoggle: ({ target }) => ui.unfolded[target.open ? 'add' : 'delete'](g.key),
  },
  row('summary', g, g.note?.trim() || 'No note', [counted(g.entries.length), icon('down', 14)]),
  g.entries.map((e) => h('button', { class: 'row part', onclick: () => openEntry({ entry: e }) },
    h('span', { class: 'row-title' }, [!g.categoryId && category(e.categoryId)?.name, dayLabel(e.date)].filter(Boolean).join(' · ')),
    h('span', { class: 'row-amount' }, money(e.units, { symbol: false })))));

  const draw = (item) => {
    const [first, second] = item.entries ?? [item];
    return second ? group(item) : single(first);
  };

  const card = h('div', { class: 'card sizes' });
  const more = h('button', { class: 'button soft', onclick: () => add() }, 'Show more entries');
  let shown = 0;
  function add() {
    card.append(...items.slice(shown, shown + PAGE).map(draw));
    shown += PAGE;
    if (shown >= items.length) more.remove();
  }
  const box = h('div', { class: 'days' }, card, more);
  add();
  return box;
}

/** The ways to look at a list that comes newest first. */
const ORDERS = {
  newest: ['Newest first', (list) => dayGroups(list)],
  oldest: ['Oldest first', (list) => dayGroups(list.toReversed())],
  highest: ['Highest first', (list, mixed) => bySize(list.toSorted((a, b) => b.units - a.units), mixed)],
  lowest: ['Lowest first', (list, mixed) => bySize(list.toSorted((a, b) => a.units - b.units), mixed)],
  notes: ['Totals by note', (list, mixed) => bySize(byNote(list), mixed)],
};

/** Entries that were all spent, or all received, in an order you can choose. `mixed` is for when they come
    from several categories, so that each one shows its own. */
export function entryList(list, { mixed = false } = {}) {
  const orders = Object.keys(ORDERS).filter((key) => key !== 'notes' || list.some((e) => e.note));
  const name = h('span', {});
  const box = h('div', {});
  const select = nativePicker('select', {
    'aria-label': 'Sort entries', value: orders.includes(ui.order) ? ui.order : 'newest',
    onchange: () => { ui.order = select.value; fill(); },
  }, orders.map((key) => h('option', { value: key }, ORDERS[key][0])));
  function fill() {
    const [text, draw] = ORDERS[select.value];
    name.textContent = text;
    box.replaceChildren(draw(list, mixed));
  }
  fill();
  return h('section', {},
    h('div', { class: 'heading' },
      h('div', {}, h('h2', {}, counted(list.length)), list.length > 1 && h('p', {}, `${money(sumOf(list) / list.length)} each on average`)),
      h('div', { class: 'chip' }, icon('sort', 18), name, select)),
    box);
}
