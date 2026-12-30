// Insights: a week, month or year at a glance, and a closer look at one category.

import { h } from '../dom.js';
import { asTable, columnChart, legend, lineChart } from '../charts.js';
import { icon } from '../icons.js';
import {
  categoryBlock, dayGroups, empty, figure, gauge, heading, headline, iconButton, innerBar, nativePicker, page, segmented, stage, stepper,
} from '../components.js';
import {
  addDays, addMonths, contains, dayInText, dayLabel, daysBetween, lengthOf, monthKeyOf, monthName, monthPeriod, periodLabel, periodOf,
  shiftPeriod, today, weekdayName,
} from '../dates.js';
import { money } from '../money.js';
import { budget, budgetStatus, byCategory, category, entries, entriesIn, settings, totals } from '../store.js';
import { go, refresh, thisMonth, ui } from '../ui.js';
import { openCategory } from './categories.js';

const SPANS = { week: 'Week', month: 'Month', year: 'Year' };
const TYPES = { expense: 'Spent', income: 'Received' };

export function insightsView() {
  const config = settings();
  const now = today();
  const period = periodOf(ui.span, ui.day ?? now, config);
  const isNow = contains(period, now);
  const list = entriesIn(period).filter((e) => !isNow || e.date <= now);
  const groups = byCategory(list, ui.type);
  const total = groups.reduce((sum, g) => sum + g.units, 0);
  const previous = shiftPeriod(period, -1, config);

  const move = (n) => { ui.day = shiftPeriod(period, n, config).from; refresh(); };
  const picker = period.kind === 'month' && nativePicker('input', {
    type: 'month', 'aria-label': 'Choose a month', value: period.key, max: thisMonth(),
    onchange: () => {
      if (!picker.value) return;
      ui.day = monthPeriod(picker.value > thisMonth() ? thisMonth() : picker.value, config.monthStart).from;
      refresh();
    },
  });

  const direction = nativePicker('select', {
    'aria-label': 'Spent or received', value: ui.type, onchange: () => { ui.type = direction.value; refresh(); },
  }, Object.entries(TYPES).map(([key, name]) => h('option', { value: key }, name)));

  return [
    stage(
      h('div', { class: 'bar' },
        stepper({ label: periodLabel(period), onprev: () => move(-1), onnext: isNow ? null : () => move(1), picker }),
        h('div', { class: 'pill picker' }, TYPES[ui.type], icon('down', 16), direction)),
      segmented('Period', SPANS, ui.span, (span) => {
        ui.day = isNow ? null : period.to < now ? period.to : now;
        ui.span = span;
        refresh();
      }),
      headline(TYPES[ui.type], total, comparison(total, period, previous, isNow)),
      total > 0 && h('section', { 'aria-label': `${TYPES[ui.type]} over time` }, chartOf(period, previous, list, total, isNow))),
    page(total
      ? [ranking(groups, period), facts(list, groups, period, previous, isNow)]
      : empty(`Nothing ${ui.type === 'expense' ? 'spent' : 'received'} here`, 'Try another period, or add an entry with +.')),
  ];
}

/** The slice of an earlier period that matches how far the current one has got. */
function upToSamePoint(previous, period, isNow) {
  if (!isNow) return previous;
  const to = addDays(previous.from, daysBetween(period.from, today()));
  return { ...previous, to: to < previous.to ? to : previous.to };
}

const nameOf = (previous, isNow) =>
  (previous.kind !== 'week' ? periodLabel(previous) : isNow ? 'last week' : 'the week before');

function comparison(total, period, previous, isNow) {
  const then = sumType(entriesIn(upToSamePoint(previous, period, isNow)));
  const name = nameOf(previous, isNow);
  const inName = previous.kind === 'week' ? name : `in ${name}`;
  if (!then) return `Nothing to compare with ${inName}.`;
  const gap = total - then;
  const when = isNow ? `by this point ${inName}` : inName;
  if (!gap) return `The same as ${when}.`;
  return `${money(Math.abs(gap))} ${gap > 0 ? 'more' : 'less'} than ${when}.`;
}

const sumType = (list) => list.reduce((sum, e) => sum + (e.type === ui.type ? e.units : 0), 0);

function chartOf(period, previous, list, total, isNow) {
  if (period.kind === 'month') return runningChart(period, previous, list, total, isNow);
  return period.kind === 'week' ? weekChart(period, list, total, isNow) : yearChart(period, list, total);
}

/** Month: the running total beside last month's, so you can see if you're ahead or behind. */
function runningChart(period, previous, list, total, isNow) {
  const perDay = (from) => {
    const days = new Map();
    for (const e of from) if (e.type === ui.type) days.set(e.date, (days.get(e.date) ?? 0) + e.units);
    return days;
  };
  const [current, before] = [perDay(list), perDay(entriesIn(previous))];
  let running = 0;
  let other = 0;
  const points = Array.from({ length: Math.max(lengthOf(period), lengthOf(previous)) }, (_, i) => {
    const date = addDays(period.from, i);
    const real = date <= period.to;
    const then = addDays(previous.from, i);
    running += current.get(date) ?? 0;
    if (then <= previous.to) other += before.get(then) ?? 0;
    return {
      units: real && !(isNow && date > today()) ? running : null,
      other,
      day: current.get(date) ?? 0,
      label: real ? dayLabel(date) : `Day ${i + 1}`,
      tick: i % 7 === 0 && real ? String(Number(date.slice(8))) : '',
    };
  });
  const limit = ui.type === 'expense' ? budget('total')?.units ?? 0 : 0;
  const [name, otherName] = [periodLabel(period), periodLabel(previous)];
  const hasOther = other > 0;
  return [
    lineChart({
      points, limit, otherName: hasOther ? otherName : undefined,
      label: `Running total for ${name}${hasOther ? ` beside ${otherName}` : ''}`,
      resting: { value: money(total / (isNow ? daysBetween(period.from, today()) + 1 : lengthOf(period))), label: 'a day on average' },
    }),
    (hasOther || limit > 0) && legend([
      { kind: 'main', name },
      hasOther && { kind: 'other', name: otherName },
      limit > 0 && { kind: 'marker', name: 'Monthly budget' },
    ].filter(Boolean)),
    asTable(['Day', TYPES[ui.type], 'Running total'],
      points.filter((p) => p.day).map((p) => [p.label, money(p.day, { symbol: false }), money(p.units, { symbol: false })])),
  ];
}

function weekChart(period, list, total, isNow) {
  const elapsed = isNow ? daysBetween(period.from, today()) + 1 : 7;
  const points = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(period.from, i);
    return { units: sumType(list.filter((e) => e.date === date)), label: dayLabel(date), tick: weekdayName(date) };
  });
  return [
    columnChart({
      points, average: total / elapsed, label: `${TYPES[ui.type]} each day`,
      resting: { value: money(total / elapsed), label: 'a day on average' },
    }),
    asTable(['Day', TYPES[ui.type]], points.map((p) => [p.label, money(p.units, { symbol: false })])),
  ];
}

function yearChart(period, list, total) {
  const { monthStart } = settings();
  const months = Array.from({ length: 12 }, (_, i) => {
    const key = `${period.key}-${String(i + 1).padStart(2, '0')}`;
    const inside = monthPeriod(key, monthStart);
    const mine = list.filter((e) => contains(inside, e.date));
    return { key, units: sumType(mine), label: monthName(key), tick: monthName(key, 'narrow'), sums: totals(mine) };
  });
  const used = months.filter((m) => m.sums.spent || m.sums.received); // months before you started don't count
  const average = total / Math.max(used.length, 1);
  return [
    columnChart({
      points: months, average, label: `${TYPES[ui.type]} each month`,
      resting: { value: money(average), label: 'a month on average' },
      action: {
        label: 'Open month',
        when: (m) => m.units > 0,
        run: (m) => { ui.span = 'month'; ui.day = monthPeriod(m.key, monthStart).from; go('insights', { replace: true }); },
      },
    }),
    asTable(['Month', 'Received', 'Spent', 'Kept'], used.map((m) => [m.label,
      money(m.sums.received, { symbol: false }), money(m.sums.spent, { symbol: false }), money(m.sums.kept, { symbol: false })])),
  ];
}

const percent = (share) => (share < 0.01 ? 'Under 1%' : `${Math.round(share * 100)}%`);

function ranking(groups, period) {
  const month = period.kind === 'month' ? period.key : monthKeyOf(period.to < today() ? period.to : today(), settings().monthStart);
  return h('section', {},
    heading(ui.type === 'expense' ? 'Where it went' : 'Where it came from'),
    h('div', { class: 'gauges' }, groups.map((g) => gauge({
      picture: g.category.icon,
      hue: g.category.hue,
      title: g.category.name,
      detail: `${g.count} ${g.count === 1 ? 'entry' : 'entries'}`,
      value: money(g.units, { symbol: false }),
      note: percent(g.share),
      fill: g.units / groups[0].units,
      onclick: () => go(`category/${encodeURIComponent(g.category.id)}/${month}`),
    }))));
}

/** A few plain findings, each worked out from the entries themselves. */
function facts(list, groups, period, previous, isNow) {
  const rows = [];
  const mine = list.filter((e) => e.type === ui.type);
  const biggest = mine.reduce((a, b) => (b.units > a.units ? b : a));
  rows.push(['Biggest single entry', money(biggest.units),
    `${biggest.note || category(biggest.categoryId).name}, ${dayInText(biggest.date)}`]);

  if (ui.type === 'expense') {
    const before = byCategory(entriesIn(upToSamePoint(previous, period, isNow)), 'expense');
    const rises = before.length ? groups.map((g) => ({
      ...g, rise: g.units - (before.find((b) => b.category === g.category)?.units ?? 0),
    })).sort((a, b) => b.rise - a.rise) : [];
    if (rises[0]?.rise > 0) {
      rows.push(['Up the most', `+${money(rises[0].rise)}`, `${rises[0].category.name}, compared with ${nameOf(previous, isNow)}`]);
    }
    if (period.kind !== 'year') {
      const days = isNow ? daysBetween(period.from, today()) + 1 : lengthOf(period);
      const quiet = days - new Set(mine.map((e) => e.date)).size;
      rows.push(['Days without spending', String(quiet), `out of ${days}`]);
    }
    const { received, kept } = totals(list);
    if (received > 0) {
      rows.push(kept >= 0
        ? ['Kept', money(kept), `${percent(kept / received)} of what came in`]
        : ['Overspent', money(-kept), 'more went out than came in']);
    }
  }
  return h('section', {},
    heading('Worth knowing'),
    h('dl', { class: 'facts' }, rows.map(([name, value, detail]) =>
      h('div', {}, h('dt', {}, name), h('dd', {}, h('strong', {}, value), h('span', {}, detail))))));
}

/* ---- One category ------------------------------------------------------------------ */

export function categoryView(id, monthKey = thisMonth()) {
  const c = category(id);
  if (!c) return missing('That category is gone', 'insights');
  const { monthStart } = settings();
  const period = monthPeriod(monthKey, monthStart);
  const all = entries().filter((e) => e.categoryId === id);
  const inMonth = (key) => {
    const inside = monthPeriod(key, monthStart);
    return all.filter((e) => contains(inside, e.date));
  };
  const sum = (list) => list.reduce((n, e) => n + e.units, 0);
  const list = inMonth(monthKey);
  const spent = sum(list);
  const limit = budget(id)?.units;
  const status = limit && budgetStatus(limit, spent, period);

  const last = addMonths(monthKey, 5) > thisMonth() ? thisMonth() : addMonths(monthKey, 5);
  const points = Array.from({ length: 6 }, (_, i) => {
    const key = addMonths(last, i - 5);
    return { key, units: sum(inMonth(key)), label: periodLabel(monthPeriod(key, monthStart)), tick: monthName(key, 'short') };
  });

  const budgetText = status && (status.state === 'over'
    ? `${money(-status.left)} over a ${money(limit)} budget` : `${money(status.left)} left of ${money(limit)}`);

  return [
    stage(
      innerBar(c.name, { fallback: 'insights', action: iconButton('sliders', 'Edit category', () => openCategory({ category: c })) }),
      h('div', { class: 'with-block' }, categoryBlock(c, 'large'),
        h('div', { class: 'headline' },
          h('div', { class: 'headline-label' }, `${c.type === 'expense' ? 'Spent' : 'Received'} in ${periodLabel(period)}`),
          figure(spent))),
      status && h('p', {}, h('span', { class: 'pill', 'data-tone': status.state === 'over' ? 'over' : null },
        icon(status.state === 'over' ? 'alert' : 'meter', 17), budgetText)),
      h('section', {},
        columnChart({
          points, label: `${c.name}, last six months`, height: 158,
          selected: points.findIndex((p) => p.key === monthKey),
          resting: { value: '', label: '' },
          action: {
            label: 'Show entries',
            when: (p) => p.key !== monthKey,
            run: (p) => go(`category/${encodeURIComponent(id)}/${p.key}`, { replace: true }),
          },
        }),
        asTable(['Month', 'Amount'], points.map((p) => [p.label, money(p.units, { symbol: false })])))),
    page(list.length ? dayGroups(list) : empty('Nothing here this month', 'Pick another month in the chart.')),
  ];
}

export const missing = (title, fallback) => [
  stage(innerBar(title, { fallback })),
  page(empty(title, 'It may have been deleted.')),
];
