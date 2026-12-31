// Home: the month's wall, what's due soon, and the entries themselves.

import { attempt, h } from '../dom.js';
import { icon } from '../icons.js';
import {
  block, categoryBlock, dayGroups, empty, figure, heading, iconButton, nativePicker, page, stage, stepper,
} from '../components.js';
import {
  addDays, addMonths, contains, dayLabel, daysBetween, monthKeyOf, monthPeriod, periodLabel, today,
} from '../dates.js';
import { cloudState } from '../cloud.js';
import { money } from '../money.js';
import {
  budget, budgetStatus, byCategory, category, cloudLogin, comingUp, device, entries, entriesIn, saveDevice, settings,
  spentIn, totals, unsavedCount,
} from '../store.js';
import { go, refresh, shownMonth, thisMonth, ui } from '../ui.js';
import { wall } from '../wall.js';
import { openBudget } from './budgets.js';
import { openEntry } from './entry.js';

export function homeView() {
  const { monthStart } = settings();
  const key = shownMonth();
  const period = monthPeriod(key, monthStart);
  const isNow = key === thisMonth();
  const list = entriesIn(period);
  const sums = totals(list);
  const limit = budget('total')?.units ?? 0;
  const latest = entries()[0] ? monthKeyOf(entries()[0].date, monthStart) : key;
  const last = latest > thisMonth() ? latest : thisMonth(); // entries can be dated ahead

  const show = (month) => { ui.month = month === thisMonth() ? null : month; refresh(); };
  const picker = nativePicker('input', {
    type: 'month', 'aria-label': 'Choose a month', value: key, max: last,
    onchange: () => { if (picker.value) show(picker.value > last ? last : picker.value); },
  });

  return [
    stage(
      h('div', { class: 'bar' },
        stepper({
          label: periodLabel(period),
          onprev: () => show(addMonths(key, -1)),
          onnext: key < last ? () => show(addMonths(key, 1)) : null,
          picker,
        }),
        iconButton('search', 'Search entries', () => go('search')),
        iconButton('sliders', 'Settings', () => go('settings'), cloudState().problem && { 'data-badge': true, 'aria-label': 'Settings. Cloud storage needs attention.' })),
      topLine(period, isNow, sums, limit),
      wall({
        key, limit, spent: sums.spent, groups: byCategory(list, 'expense'),
        pace: limit ? budgetStatus(limit, sums.spent, period).pace : 1,
        href: (id) => (id ? `#/category/${encodeURIComponent(id)}/${key}` : '#/insights'),
        onrest: () => Object.assign(ui, { type: 'expense', span: 'month', day: isNow ? null : period.from }), // the same month there
      })),
    page(
      isNow && backupNudge(),
      h('dl', { class: 'card trio' },
        h('div', {}, h('dt', {}, 'Received'), h('dd', {}, money(sums.received, { symbol: false }))),
        h('div', {}, h('dt', {}, 'Spent'), h('dd', {}, money(sums.spent, { symbol: false }))),
        // Without any income recorded, what's left over would mean nothing.
        sums.received > 0
          ? h('div', {}, h('dt', {}, sums.kept < 0 ? 'Overspent' : 'Kept'), h('dd', {}, money(Math.abs(sums.kept), { symbol: false })))
          : h('div', {}, h('dt', {}, 'Entries'), h('dd', {}, String(list.length)))),
      isNow && dueSoon(),
      list.length
        ? dayGroups(list)
        : empty(
          isNow ? 'Nothing recorded yet this month' : `Nothing recorded in ${periodLabel(period)}`,
          isNow ? 'Tap + to add what you spend or receive.' : 'Entries you date in this month will show up here.')),
  ];
}

/** The one number that matters most for the month on show. */
function topLine(period, isNow, { spent, received, kept }, limit) {
  const { masked } = device();
  const eye = iconButton(masked ? 'hidden' : 'eye', masked ? 'Show amounts' : 'Hide amounts',
    () => attempt(() => saveDevice({ masked: !masked })), { 'data-key': 'eye' });
  const line = (label, units, note) => h('div', { class: 'headline' },
    h('div', { class: 'headline-label' }, h('span', {}, label), eye), figure(units), note && h('p', { class: 'headline-note' }, note));

  if (!isNow) {
    return line('Spent', spent, received > 0 && (kept >= 0
      ? `You kept ${money(kept)} of what came in.` : `That was ${money(-kept)} more than came in.`));
  }
  const days = daysBetween(today(), period.to) + 1; // today still counts
  if (limit) {
    const left = limit - spent;
    const span = days === 1 ? 'today' : `a day for ${days} days`;
    return left >= 0
      ? line('Left to spend', left, `${money(left / days, { whole: true })} ${span}`)
      : line('Over budget', -left, `${days === 1 ? 'Last day' : `${days} days`} to go before a new month`);
  }
  // Without a budget, compare with the same point last month.
  const previous = monthPeriod(addMonths(period.key, -1), settings().monthStart);
  const point = addDays(previous.from, daysBetween(period.from, today()));
  const then = spentIn(entries().filter((e) => contains(previous, e.date) && e.date <= point));
  const gap = spent - then;
  return line('Spent so far', spent, [
    then > 0 && `${money(Math.abs(gap))} ${gap > 0 ? 'more' : 'less'} than this time last month. `,
    h('button', { class: 'link', onclick: () => openBudget('total') }, 'Set a monthly budget'),
  ]);
}

function dueSoon() {
  const soon = comingUp(7);
  if (!soon.length) return null;
  return h('section', {},
    heading('Coming up', h('a', { class: 'link', href: '#/repeats' }, 'All repeats')),
    h('div', { class: 'soon' }, soon.map((rule) => {
      const c = category(rule.categoryId);
      return h('button', { onclick: () => openEntry({ rule }) },
        rule.type === 'transfer' ? block('swap', 'slate') : categoryBlock(c),
        h('strong', {}, rule.note || c?.name || 'Moved money'),
        h('span', {}, `${dayLabel(rule.next)} · ${money(rule.units, { symbol: false })}`));
    })));
}

/** Without cloud storage the only copy is on this phone, so ask for a backup now and then. */
function backupNudge() {
  if (cloudLogin()) return null;
  const { backedUpAt } = device();
  const age = (Date.now() - (backedUpAt ?? settings().startedAt)) / 86_400_000;
  if (age < 21 || unsavedCount() < 15) return null;
  return h('a', { class: 'nudge', href: '#/settings' },
    icon('save', 20),
    h('span', {}, backedUpAt
      ? `Your last backup was ${Math.round(age)} days ago. Save a new one?`
      : 'Your records are only on this phone. Save a backup?'),
    icon('right', 18));
}
