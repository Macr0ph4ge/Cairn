// Amounts are whole numbers of 1/1000 of the currency. That covers every currency (yen has
// no decimals, dinars have three) and keeps sums exact.

import { LOCALE } from './dates.js';

const UNIT = 1000;
const MASK = '•••';

let currency = 'USD';
let masked = false;
const formatters = new Map();

export function setCurrency(code) { currency = code; }
export const currencyCode = () => currency;
export function setMasked(on) { masked = on; }

function formatter(options) {
  const key = JSON.stringify(options);
  if (!formatters.has(key)) formatters.set(key, new Intl.NumberFormat(LOCALE, options));
  return formatters.get(key);
}

const currencyStyle = (extra) => ({ style: 'currency', currency, currencyDisplay: 'narrowSymbol', ...extra });

const places = new Map();

/** How many decimals this currency normally shows. Every amount on screen asks, and finding out
    is slow, so each currency is only looked up once. */
export function decimals(code = currency) {
  if (!places.has(code)) {
    places.set(code, new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits);
  }
  return places.get(code);
}

const step = () => UNIT / 10 ** decimals();

/** Turns a plain number into stored units, rounded to what the currency can show. */
export const toUnits = (number) => Math.round((number * UNIT) / step()) * step();
export const toNumber = (units) => units / UNIT;

/**
 * money(12500) is "RM 12.50".
 * sign: 'minus' shows − when negative, 'both' adds + when positive, 'none' drops it.
 */
export function money(units, { sign = 'minus', symbol = true, whole = false } = {}) {
  const lead = units < 0 && sign !== 'none' ? '−' : units > 0 && sign === 'both' ? '+' : '';
  if (masked) return lead + MASK;
  const digits = whole ? 0 : decimals();
  const options = { minimumFractionDigits: digits, maximumFractionDigits: digits };
  return lead + formatter(symbol ? currencyStyle(options) : options).format(Math.abs(units) / UNIT);
}

/** The same, split up so a large figure can set the symbol and cents smaller. */
export function moneyParts(units) {
  const parts = masked
    ? [{ type: 'integer', value: MASK }]
    : formatter(currencyStyle({})).formatToParts(Math.abs(units) / UNIT);
  return units < 0 ? [{ type: 'minus', value: '−' }, ...parts] : parts;
}

/** Short axis labels: 800, 2,400, 12K. */
export function axisMoney(units) {
  if (masked) return '';
  const value = units / UNIT;
  return formatter(value >= 10_000 ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: 0 })
    .format(value);
}

/** Adds separators to what's being typed: '1200+30.' becomes '1,200 + 30.' */
export function prettyTyped(typed) {
  return typed
    .replace(/\d+(?:\.\d*)?/g, (n) => {
      const [whole, fraction] = n.split('.');
      const grouped = formatter({ maximumFractionDigits: 0 }).format(Number(whole));
      return fraction === undefined ? grouped : `${grouped}.${fraction}`;
    })
    .replace(/[+−×÷]/g, ' $& ')
    .trimEnd();
}

/** Stored units as something the keypad can carry on from: 12500 is '12.50', 12000 is '12'. */
export function typedFrom(units) {
  if (!units) return '';
  const text = toNumber(Math.abs(units)).toFixed(decimals());
  return text.replace(/\.0+$/, '');
}

let choices;

/** Every currency with its name. The list never changes, so it's only put together once. */
export function currencyChoices() {
  if (!choices) {
    const names = new Intl.DisplayNames(LOCALE, { type: 'currency' });
    choices = Intl.supportedValuesOf('currency')
      .map((code) => ({ code, name: names.of(code) }))
      .filter(({ code, name }) => name !== code)
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  return choices;
}

export const currencySymbol = () =>
  formatter(currencyStyle({})).formatToParts(0).find((p) => p.type === 'currency').value;
