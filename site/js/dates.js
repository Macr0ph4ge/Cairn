// Days are 'YYYY-MM-DD' strings and months are 'YYYY-MM'. The arithmetic runs in UTC so a
// clock change can never skip or repeat a day.

export const LOCALE = /^en\b/i.test(navigator.language ?? '') ? navigator.language : 'en-GB';

const DAY_MS = 86_400_000;
const pad = (n) => String(n).padStart(2, '0');
const toUtc = (day) => Date.parse(`${day}T00:00:00Z`);
const fromUtc = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The day a moment falls on, going by this phone's clock. */
export function dayOf(time) {
  const at = new Date(time);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}
export const today = () => dayOf(Date.now());

export const addDays = (day, n) => fromUtc(toUtc(day) + n * DAY_MS);
export const daysBetween = (from, to) => Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
export const weekday = (day) => new Date(toUtc(day)).getUTCDay(); // 0 is Sunday
export const daysInMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const index = y * 12 + (m - 1) + n;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
}

/* Periods: { kind, key, from, to }, with both ends included.
   A money month can start on any day from 1 to 28, such as payday. It is named after the
   calendar month that holds its middle, so 25 Dec to 24 Jan counts as January. */

export function monthPeriod(key, startDay = 1) {
  const startMonth = startDay > 16 ? addMonths(key, -1) : key;
  const from = `${startMonth}-${pad(startDay)}`;
  const to = addDays(`${addMonths(startMonth, 1)}-${pad(startDay)}`, -1);
  return { kind: 'month', key, from, to };
}

export function monthKeyOf(day, startDay = 1) {
  const month = day.slice(0, 7);
  for (const key of [month, addMonths(month, 1), addMonths(month, -1)]) {
    if (contains(monthPeriod(key, startDay), day)) return key;
  }
  return month;
}

export function weekPeriod(day, weekStart = 1) {
  const from = addDays(day, -((weekday(day) - weekStart + 7) % 7));
  return { kind: 'week', key: from, from, to: addDays(from, 6) };
}

export function yearPeriod(year, startDay = 1) {
  return {
    kind: 'year',
    key: String(year),
    from: monthPeriod(`${year}-01`, startDay).from,
    to: monthPeriod(`${year}-12`, startDay).to,
  };
}

export const contains = (period, day) => day >= period.from && day <= period.to;
export const lengthOf = (period) => daysBetween(period.from, period.to) + 1;

export function periodOf(kind, day, { monthStart, weekStart }) {
  if (kind === 'week') return weekPeriod(day, weekStart);
  const month = monthKeyOf(day, monthStart);
  return kind === 'year' ? yearPeriod(month.slice(0, 4), monthStart) : monthPeriod(month, monthStart);
}

export function shiftPeriod(period, n, { monthStart, weekStart }) {
  if (period.kind === 'week') return weekPeriod(addDays(period.from, n * 7), weekStart);
  if (period.kind === 'year') return yearPeriod(Number(period.key) + n, monthStart);
  return monthPeriod(addMonths(period.key, n), monthStart);
}

/** The period a key stands for: '2026' is a year, '2026-12' a month, and a day the week it's in. */
export function periodNamed(key, { monthStart, weekStart }) {
  if (key.length === 4) return yearPeriod(key, monthStart);
  return key.length === 7 ? monthPeriod(key, monthStart) : weekPeriod(key, weekStart);
}

export const monthsOf = (year, startDay) =>
  Array.from({ length: 12 }, (_, i) => monthPeriod(`${year.key}-${pad(i + 1)}`, startDay));

const formats = new Map();
function format(day, options) {
  const key = JSON.stringify(options);
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat(LOCALE, { ...options, timeZone: 'UTC' }));
  return formats.get(key).format(toUtc(day));
}

export function dayLabel(day, now = today()) {
  const gap = daysBetween(now, day);
  if (gap === 0) return 'Today';
  if (gap === -1) return 'Yesterday';
  if (gap === 1) return 'Tomorrow';
  const obvious = day.slice(0, 4) === now.slice(0, 4) || Math.abs(gap) < 180;
  return format(day, { weekday: 'short', day: 'numeric', month: 'short', ...(obvious ? {} : { year: 'numeric' }) });
}

/** The same for the middle of a sentence: 'today' rather than 'Today'. */
export const dayInText = (day, now = today()) =>
  dayLabel(day, now).replace(/^(Today|Yesterday|Tomorrow)$/, (word) => word.toLowerCase());

/** With the year, for dates that could be from any time. */
export const fullDay = (day, weekday) =>
  format(day, { ...(weekday && { weekday: 'short' }), day: 'numeric', month: 'short', year: 'numeric' });

export const shortDay = (day) => format(day, { day: 'numeric', month: 'short' });
/** How long ago a moment was: 'just now', '5 minutes ago', 'yesterday', '12 days ago'. */
export function ago(time, now = Date.now()) {
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} ${minutes < 120 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(minutes / 1440);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

export const weekdayName = (day) => format(day, { weekday: 'short' });
export const monthName = (month, style = 'long') => format(`${month}-01`, { month: style });

export function periodLabel(period, now = today()) {
  if (period.kind === 'year') return period.key;
  if (period.kind === 'week') return `${shortDay(period.from)} – ${shortDay(period.to)}`;
  const sameYear = period.key.slice(0, 4) === now.slice(0, 4);
  return format(`${period.key}-01`, { month: 'long', ...(sameYear ? {} : { year: 'numeric' }) });
}
