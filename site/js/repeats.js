// Rent, subscriptions, salary: anything that comes round again. A repeat holds the next date
// it is due. When that date arrives it turns into an ordinary entry and moves on.

import { addDays, addMonths, daysInMonth } from './dates.js';

export const EVERY = {
  week: 'Every week',
  fortnight: 'Every 2 weeks',
  month: 'Every month',
  quarter: 'Every 3 months',
  year: 'Every year',
};

const MONTHS = { month: 1, quarter: 3, year: 12 };

/** The date after `day`. `anchor` is the day of the month first chosen, so the 31st comes
    back after a short month instead of sliding to the 28th for good. */
export function following(day, every, anchor = Number(day.slice(8))) {
  if (every === 'week') return addDays(day, 7);
  if (every === 'fortnight') return addDays(day, 14);
  const month = addMonths(day.slice(0, 7), MONTHS[every]);
  return `${month}-${String(Math.min(anchor, daysInMonth(month))).padStart(2, '0')}`;
}

/** The entries a repeat owes up to and including `day`, and the repeat moved past it. */
export function collectDue(repeat, day, now = Date.now()) {
  const entries = [];
  let next = repeat.next;
  while (next <= day && entries.length < 500) {
    entries.push({
      id: `${repeat.id}@${next}`, // a fixed id, so the same bill can't be added twice
      type: repeat.type,
      units: repeat.units,
      categoryId: repeat.categoryId,
      accountId: repeat.accountId,
      toAccountId: repeat.toAccountId,
      note: repeat.note,
      date: next,
      repeatId: repeat.id,
      createdAt: now + entries.length,
      updatedAt: now,
    });
    next = following(next, repeat.every, repeat.anchor);
  }
  return { entries, repeat: { ...repeat, next } };
}
