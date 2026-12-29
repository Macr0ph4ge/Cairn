// What a new Cairn starts with, and the made-up records behind ?demo.

import { addDays, addMonths, daysInMonth, weekday } from './dates.js';
import { toUnits } from './money.js';

/** Block colours. Each belongs to a category for good, whatever theme is on. */
export const HUES = {
  coral: 'Coral',
  amber: 'Amber',
  lime: 'Lime',
  mint: 'Mint',
  sky: 'Sky',
  lilac: 'Lilac',
  pink: 'Pink',
  slate: 'Grey',
};

export const THEMES = {
  lapis: 'Lapis',
  malachite: 'Malachite',
  garnet: 'Garnet',
  amethyst: 'Amethyst',
  turquoise: 'Turquoise',
  carnelian: 'Carnelian',
  obsidian: 'Obsidian',
};

export const ACCOUNT_KINDS = {
  cash: { name: 'Cash', icon: 'coins', hue: 'mint' },
  bank: { name: 'Bank', icon: 'bank', hue: 'sky' },
  card: { name: 'Credit card', icon: 'card', hue: 'coral' },
  wallet: { name: 'E-wallet', icon: 'wallet', hue: 'lilac' },
  savings: { name: 'Savings', icon: 'jar', hue: 'amber' },
  invest: { name: 'Investments', icon: 'trend', hue: 'lime' },
};

// [id, name, picture, colour]. Those with a 2 at the end joined in the second set, so records
// started before then get them added. The most used come first, as only about 14 show at once.
const EXPENSES = [
  ['groceries', 'Groceries', 'basket', 'lime'],
  ['eating-out', 'Eating out', 'cutlery', 'coral'],
  ['coffee', 'Coffee', 'cup', 'amber'],
  ['transport', 'Transport', 'bus', 'mint'],
  ['car', 'Car & fuel', 'fuel', 'sky'],

  ['rent', 'Rent', 'key', 'lilac', 2],
  ['utilities', 'Utilities', 'bolt', 'amber'],
  ['phone', 'Phone & web', 'phone', 'sky'],
  ['subscriptions', 'Subscriptions', 'play', 'lilac'],
  ['shopping', 'Shopping', 'bag', 'pink'],

  ['health', 'Health', 'cross', 'mint'],
  ['fun', 'Fun', 'ticket', 'coral'],
  ['family', 'Family', 'people', 'lilac'],
  ['parking', 'Toll & parking', 'parking', 'slate', 2],
  ['travel', 'Travel', 'suitcase', 'sky'],

  ['home', 'Home', 'home', 'lilac'],
  ['household', 'Household', 'washer', 'mint', 2],
  ['furniture', 'Furniture', 'armchair', 'amber', 2],
  ['repairs', 'Repairs', 'wrench', 'coral', 2],
  ['delivery', 'Food delivery', 'scooter', 'lime', 2],

  ['snacks', 'Snacks', 'icecream', 'pink', 2],
  ['drinks', 'Drinks', 'glass', 'sky', 2],
  ['taxi', 'Taxi & rides', 'taxi', 'lime', 2],
  ['clothes', 'Clothes', 'shirt', 'pink', 2],
  ['electronics', 'Electronics', 'laptop', 'sky', 2],

  ['games', 'Games', 'gamepad', 'lilac', 2],
  ['hobbies', 'Hobbies', 'palette', 'amber', 2],
  ['fitness', 'Fitness', 'dumbbell', 'mint', 2],
  ['medicine', 'Medicine', 'pill', 'coral', 2],
  ['care', 'Self-care', 'scissors', 'pink'],

  ['kids', 'Kids', 'kite', 'amber', 2],
  ['pets', 'Pets', 'paw', 'lime', 2],
  ['social', 'Social', 'chat', 'lilac', 2],
  ['gifts', 'Gifts', 'gift', 'mint'],
  ['donations', 'Donations', 'handheart', 'coral', 2],

  ['learning', 'Learning', 'book', 'lime'],
  ['work', 'Work', 'briefcase', 'sky', 2],
  ['insurance', 'Insurance', 'shield', 'slate'],
  ['loans', 'Loans', 'bank', 'amber', 2],
  ['fees', 'Taxes & fees', 'receipt', 'slate'],

  ['other', 'Other', 'dots', 'slate'],
];

const INCOMES = [
  ['salary', 'Salary', 'banknote', 'mint'],
  ['bonus', 'Bonus', 'star', 'amber'],
  ['side-work', 'Side work', 'briefcase', 'sky'],
  ['claims', 'Work claims', 'receipt', 'coral', 2],
  ['interest', 'Interest', 'percent', 'lime'],

  ['dividends', 'Dividends', 'trend', 'sky', 2],
  ['rental', 'Rental income', 'key', 'lilac', 2],
  ['selling', 'Things sold', 'tag', 'amber', 2],
  ['refund', 'Refund', 'back', 'lilac'],
  ['cashback', 'Cashback', 'card', 'mint', 2],

  ['tax-refund', 'Tax refund', 'bank', 'amber', 2],
  ['gift-in', 'Gift', 'gift', 'pink'],
  ['allowance', 'Allowance', 'coins', 'lime', 2],
  ['other-in', 'Other', 'dots', 'slate'],
];

/** Which set of starter categories is the latest. */
export const STARTER_SET = 2;

/** Where entries land when their own category is gone. */
export const FALLBACK = { expense: 'other', income: 'other-in' };

const toCategories = (rows, type, after) => rows.flatMap(([id, name, icon, hue, set = 1], order) =>
  (set > after ? [{ id, type, name, icon, hue, order }] : []));

/** Every starter category, or only those that joined after an earlier set. */
export const starterCategories = (after = 0) => [
  ...toCategories(EXPENSES, 'expense', after),
  ...toCategories(INCOMES, 'income', after),
];

export const starterAccounts = () => [
  { id: 'cash', name: 'Cash', kind: 'cash', opening: 0, order: 0 },
  { id: 'bank', name: 'Bank account', kind: 'bank', opening: 0, order: 1 },
  { id: 'card', name: 'Credit card', kind: 'card', opening: 0, order: 2 },
];

/** Shared by every device that uses the same records. */
export const starterSettings = (currency) => ({
  id: 'main',
  currency,
  monthStart: 1,
  weekStart: 1,
  startedAt: Date.now(),
  starterSet: STARTER_SET,
});

/** Belongs to this phone only. */
export const starterDevice = () => ({
  id: 'device',
  theme: 'lapis',
  appearance: 'auto',
  masked: false,
  lastAccountId: 'bank',
  backedUpAt: null,
});

/** The first version coloured categories by stone. This carries those over. */
const FROM_STONE = {
  ochre: 'amber', lapis: 'sky', teal: 'mint', garnet: 'coral', amethyst: 'lilac', carnelian: 'pink', moss: 'lime', flint: 'slate',
};
export function modernCategory({ stone, ...category }) {
  if (category.hue in HUES) return category;
  const starter = starterCategories().find((c) => c.id === category.id);
  return { ...category, hue: starter?.hue ?? FROM_STONE[stone] ?? 'slate' };
}

const ZONE_CURRENCY = {
  'Asia/Kuala_Lumpur': 'MYR', 'Asia/Kuching': 'MYR', 'Asia/Singapore': 'SGD', 'Asia/Jakarta': 'IDR',
  'Asia/Makassar': 'IDR', 'Asia/Bangkok': 'THB', 'Asia/Manila': 'PHP', 'Asia/Ho_Chi_Minh': 'VND',
  'Asia/Saigon': 'VND', 'Asia/Hong_Kong': 'HKD', 'Asia/Taipei': 'TWD', 'Asia/Shanghai': 'CNY',
  'Asia/Tokyo': 'JPY', 'Asia/Seoul': 'KRW', 'Asia/Kolkata': 'INR', 'Asia/Calcutta': 'INR',
  'Asia/Karachi': 'PKR', 'Asia/Dhaka': 'BDT', 'Asia/Colombo': 'LKR', 'Asia/Kathmandu': 'NPR',
  'Asia/Dubai': 'AED', 'Asia/Riyadh': 'SAR', 'Asia/Qatar': 'QAR', 'Asia/Jerusalem': 'ILS',
  'Europe/London': 'GBP', 'Europe/Zurich': 'CHF', 'Europe/Stockholm': 'SEK', 'Europe/Oslo': 'NOK',
  'Europe/Copenhagen': 'DKK', 'Europe/Warsaw': 'PLN', 'Europe/Prague': 'CZK', 'Europe/Budapest': 'HUF',
  'Europe/Bucharest': 'RON', 'Europe/Istanbul': 'TRY', 'Europe/Kyiv': 'UAH', 'America/Toronto': 'CAD',
  'America/Vancouver': 'CAD', 'America/Edmonton': 'CAD', 'America/Sao_Paulo': 'BRL',
  'America/Mexico_City': 'MXN', 'America/Bogota': 'COP', 'America/Santiago': 'CLP',
  'Africa/Johannesburg': 'ZAR', 'Africa/Lagos': 'NGN', 'Africa/Nairobi': 'KES', 'Africa/Cairo': 'EGP',
  'Pacific/Auckland': 'NZD',
};

/** A first guess from the phone's time zone. The welcome screen asks before using it. */
export function guessCurrency() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  if (ZONE_CURRENCY[zone]) return ZONE_CURRENCY[zone];
  if (zone.startsWith('Australia/')) return 'AUD';
  return zone.startsWith('Europe/') ? 'EUR' : 'USD';
}

/* ---- Sample records --------------------------------------------------------------- */

const SAMPLE_SCALE = { JPY: 40, KRW: 350, IDR: 3800, VND: 6000, INR: 20, PHP: 13, THB: 8, TWD: 7, HUF: 90 };

/** Six and a bit months of invented spending. The same every time for a given day. */
export function sampleData(now, currency) {
  const scale = SAMPLE_SCALE[currency] ?? 1;
  let seed = 20261;
  const random = () => { // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (low, high) => low + (high - low) * random();
  const entries = [];
  let count = 0;
  const add = (date, type, amount, fields) => {
    const id = `sample-${count++}`;
    const units = Math.max(toUnits(Math.round(amount * 20) / 20 * scale), 1000);
    entries.push({ id, type, units, date, note: '', createdAt: count, updatedAt: count, ...fields });
  };
  const spend = (date, amount, categoryId, note, accountId = 'card') =>
    add(date, 'expense', amount, { categoryId, note, accountId });

  const firstMonth = addMonths(now.slice(0, 7), -6);
  for (let month = firstMonth; month <= now.slice(0, 7); month = addMonths(month, 1)) {
    const on = (day) => `${month}-${String(day).padStart(2, '0')}`;
    const cardLastMonth = entries
      .filter((e) => e.accountId === 'card' && e.date.startsWith(addMonths(month, -1)))
      .reduce((sum, e) => sum + e.units, 0) / 1000 / scale;

    spend(on(1), 1400, 'rent', 'Rent', 'bank');
    add(on(2), 'transfer', 380, { accountId: 'bank', toAccountId: 'cash', note: 'Cash machine' });
    spend(on(3), 95, 'fitness', 'Gym');
    add(on(5), 'transfer', cardLastMonth || 640, { accountId: 'bank', toAccountId: 'card', note: 'Card payment' });
    spend(on(8), between(95, 160), 'utilities', 'Electricity', 'bank');
    spend(on(9), between(20, 34), 'utilities', 'Water', 'bank');
    spend(on(12), 79, 'phone', 'Phone plan');
    spend(on(15), 17.9, 'subscriptions', 'Music');
    spend(on(20), 39.9, 'subscriptions', 'Films and series');
    spend(on(19), between(30, 40), 'care', 'Haircut', 'cash');
    add(on(26), 'transfer', 700, { accountId: 'bank', toAccountId: 'savings', note: 'Into savings' });
    add(on(25), 'income', 5600, { categoryId: 'salary', accountId: 'bank', note: '' });
    add(on(28), 'income', between(11, 15), { categoryId: 'interest', accountId: 'savings', note: '' });

    for (let day = 1; day <= daysInMonth(month); day++) {
      const date = on(day);
      const dow = weekday(date);
      const workday = dow >= 1 && dow <= 5;
      if (workday && random() < 0.55) spend(date, between(9, 21), 'eating-out', 'Lunch', 'cash');
      if (random() < 0.42) spend(date, between(7, 15), 'coffee', '', 'cash');
      if (workday && random() < 0.5) spend(date, between(3, 9), 'transport', 'Train');
      if (dow === 6) spend(date, between(95, 170), 'groceries', 'Weekly shop');
      if (dow === 3 && random() < 0.6) spend(date, between(18, 48), 'groceries', '');
      if ((dow === 5 || dow === 6) && random() < 0.45) spend(date, between(48, 125), 'eating-out', 'Dinner out');
      if (dow === 0 && random() < 0.35) spend(date, between(18, 60), 'fun', random() < 0.5 ? 'Cinema' : 'Bowling');
      if (day % 10 === 4) spend(date, between(58, 84), 'car', 'Petrol');
      if (random() < 0.05) spend(date, between(35, 180), 'shopping', '');
    }
  }
  const back = (days) => addDays(now, -days);
  spend(back(3), 128, 'gifts', 'Presents');
  spend(back(10), 289, 'shopping', 'Running shoes');
  spend(back(17), 64, 'family', 'Zoo tickets');
  spend(back(41), 180, 'health', 'Dentist');
  spend(back(68), 760, 'travel', 'Weekend away');
  spend(back(96), 59, 'learning', 'Evening class');
  spend(back(120), 340, 'insurance', 'Car insurance', 'bank');
  add(back(33), 'income', 850, { categoryId: 'side-work', accountId: 'bank', note: 'Website job' });

  const nextOn = (day) => {
    const date = `${now.slice(0, 7)}-${String(day).padStart(2, '0')}`;
    return date > now ? date : `${addMonths(now.slice(0, 7), 1)}-${String(day).padStart(2, '0')}`;
  };
  const repeat = (id, day, type, amount, categoryId, note, accountId) => ({
    id, type, units: toUnits(amount * scale), categoryId, note, accountId, every: 'month', anchor: day, next: nextOn(day),
  });

  return {
    settings: [starterSettings(currency)],
    device: [{ ...starterDevice(), lastAccountId: 'card', backedUpAt: Date.now() }],
    accounts: [
      { id: 'cash', name: 'Cash', kind: 'cash', opening: toUnits(320 * scale), order: 0 },
      { id: 'bank', name: 'Bank account', kind: 'bank', opening: toUnits(4250 * scale), order: 1 },
      { id: 'card', name: 'Credit card', kind: 'card', opening: toUnits(-640 * scale), order: 2 },
      { id: 'savings', name: 'Savings', kind: 'savings', opening: toUnits(11800 * scale), order: 3 },
    ],
    categories: starterCategories(),
    entries: entries.filter((e) => e.date <= now),
    budgets: [['total', 4600], ['groceries', 650], ['eating-out', 550], ['transport', 120], ['fun', 150], ['coffee', 130]]
      .map(([id, amount]) => ({ id, units: toUnits(amount * scale) })),
    repeats: [
      repeat('sample-rent', 1, 'expense', 1400, 'rent', 'Rent', 'bank'),
      repeat('sample-gym', 3, 'expense', 95, 'fitness', 'Gym', 'card'),
      repeat('sample-phone', 12, 'expense', 79, 'phone', 'Phone plan', 'card'),
      repeat('sample-music', 15, 'expense', 17.9, 'subscriptions', 'Music', 'card'),
      repeat('sample-salary', 25, 'income', 5600, 'salary', 'Salary', 'bank'),
    ],
  };
}
