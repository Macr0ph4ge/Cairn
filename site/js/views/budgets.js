// Budgets: a limit for the whole month and for any category that needs one.

import { attempt, h, openSheet, toast } from '../dom.js';
import { icon } from '../icons.js';
import { empty, gauge, heading, headline, page, stage, stepper } from '../components.js';
import { addMonths, contains, daysBetween, monthPeriod, periodLabel, today } from '../dates.js';
import { createPad } from '../keypad.js';
import { money, toNumber, toUnits } from '../money.js';
import {
  budget, budgets, budgetStatus, byCategory, categoriesOf, category, commit, del, entriesIn, put, settings, spentIn, usualSpend,
} from '../store.js';
import { refresh, shownMonth, thisMonth, ui } from '../ui.js';
import { track } from '../wall.js';
import { pickCategory } from './categories.js';

export function budgetsView() {
  const key = shownMonth() > thisMonth() ? thisMonth() : shownMonth();
  const period = monthPeriod(key, settings().monthStart);
  const list = entriesIn(period);
  const spent = spentIn(list);
  const total = budget('total');
  const status = total && budgetStatus(total.units, spent, period);
  const show = (month) => { ui.month = month === thisMonth() ? null : month; refresh(); };

  const rows = budgets()
    .filter((b) => b.id !== 'total' && category(b.id))
    .map((b) => {
      const mine = spentIn(list.filter((e) => e.categoryId === b.id));
      return { category: category(b.id), status: budgetStatus(b.units, mine, period) };
    })
    .sort((a, b) => b.status.used - a.status.used);
  const allotted = rows.reduce((sum, r) => sum + r.status.limit, 0);
  const elsewhere = spent - rows.reduce((sum, r) => sum + r.status.spent, 0);

  return [
    stage(
      h('div', { class: 'bar' }, stepper({
        label: periodLabel(period),
        onprev: () => show(addMonths(key, -1)),
        onnext: key < thisMonth() ? () => show(addMonths(key, 1)) : null,
      })),
      status
        ? h('button', { class: 'whole-budget', 'aria-label': 'Change the monthly budget', onclick: () => openBudget('total') },
          headline(status.state === 'over' ? 'Over budget' : 'Left this month', Math.abs(status.left), `${money(spent)} of ${money(total.units)}`),
          track({ groups: byCategory(list, 'expense'), limit: total.units, spent, pace: status.pace }),
          h('p', { class: 'headline-note' }, paceNote(status, period)))
        : h('div', { class: 'whole-budget' },
          h('p', { class: 'headline-note' }, 'Set a limit for the month and Home will show what’s left to spend each day.'),
          h('button', { class: 'button on-stage', onclick: () => openBudget('total') }, 'Set a monthly budget'))),
    page(
      h('section', {},
        heading('By category', rows.length > 0 && h('button', { class: 'link', onclick: addBudget }, 'Add')),
        rows.length
          ? h('div', { class: 'gauges' },
            rows.map(({ category: c, status: s }) => gauge({
              picture: c.icon,
              hue: c.hue,
              title: c.name,
              detail: `${money(s.spent, { symbol: false })} of ${money(s.limit, { symbol: false })}`,
              value: money(Math.abs(s.left), { symbol: false }),
              note: s.state === 'over' ? 'over' : s.state === 'near' ? 'left, going fast' : 'left',
              fill: s.used,
              pace: s.pace,
              state: s.state,
              onclick: () => openBudget(c.id),
            })),
            elsewhere > 0 && h('p', { class: 'hint' }, `Another ${money(elsewhere)} went on categories without a budget.`))
          : empty('No category budgets yet', 'Pick the ones you’d like to keep an eye on, such as eating out.',
            h('button', { class: 'button', onclick: addBudget }, 'Add a category budget'))),
      total && allotted > total.units && h('p', { class: 'hint' }, icon('alert', 18),
        `Your category budgets add up to ${money(allotted - total.units)} more than your monthly budget.`)),
  ];
}

function paceNote({ state, used, pace }, period) {
  if (!contains(period, today())) return state === 'over' ? 'That month went over.' : 'You stayed within it.';
  const days = daysBetween(today(), period.to);
  const left = days ? `${days} ${days === 1 ? 'day' : 'days'} to go` : 'last day';
  if (state === 'over') return `${left[0].toUpperCase()}${left.slice(1)}.`;
  return used > pace + 0.05 ? `Spending is running ahead, with ${left}.` : `On track, with ${left}.`;
}

/** Picks a category without a budget, then asks for the amount. */
async function addBudget() {
  const id = await pickCategory({ list: categoriesOf('expense').filter((c) => !budget(c.id)) });
  if (id) openBudget(id);
}

/** Rounds a suggestion to something you'd actually choose: 487.30 becomes 490. */
function roundish(units) {
  const value = toNumber(units);
  const step = 10 ** Math.max(Math.floor(Math.log10(value)) - 1, 0);
  return toUnits(Math.ceil(value / step) * step);
}

export function openBudget(id) {
  const existing = budget(id);
  const usual = usualSpend(id, thisMonth());
  const title = id === 'total' ? 'Monthly budget' : `${category(id).name} budget`;
  return openSheet({
    label: title,
    content(close, panel) {
      const saveButton = h('button', { class: 'button save', onclick: save });
      const pad = createPad({ units: existing?.units, onchange: sync });
      function sync() {
        saveButton.disabled = pad.units <= 0;
        saveButton.textContent = pad.units > 0 ? `Save ${money(pad.units)} a month` : 'Enter an amount';
      }
      async function save() {
        if (pad.units > 0 && await attempt(() => commit([put('budgets', { id, units: pad.units })]))) close();
      }
      async function remove() {
        if (!await attempt(() => commit([del('budgets', id)]))) return;
        await close();
        toast('Budget removed', { action: { label: 'Undo', run: () => attempt(() => commit([put('budgets', existing)])) } });
      }
      sync();
      pad.listen(panel, save);
      return h('div', { class: 'form' },
        h('h2', { class: 'sheet-title' }, title),
        pad.display,
        usual > 0 && h('div', { class: 'suggestion' },
          h('span', {}, `You usually spend about ${money(usual, { whole: true })} a month.`),
          h('button', { class: 'link', onclick: () => { pad.units = roundish(usual); } }, `Use ${money(roundish(usual), { whole: true })}`)),
        pad.keys,
        saveButton,
        existing && h('button', { class: 'button quiet', onclick: remove }, 'Remove this budget'));
    },
  });
}
