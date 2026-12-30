// Works out what a table of someone's old records means: which column is which, how dates
// and amounts are written, and which categories and accounts they belong to. It only ever
// suggests, and the import screen lets you correct anything before it's saved.

import { LOCALE } from './dates.js';
import { FALLBACK } from './defaults.js';
import { currencyChoices, currencyCode, currencySymbol, toUnits } from './money.js';

/* ---- Which column is which ------------------------------------------------------------- */

export const COLUMNS = {
  date: 'Date',
  amount: 'Amount',
  expense: 'Spent amount',
  income: 'Received amount',
  currency: 'Currency',
  type: 'Spent or received',
  category: 'Category',
  detail: 'Subcategory',
  account: 'Account',
  toAccount: 'Account it moved to',
  note: 'Note',
};

// Headings apps use, tried in this order so that "to account" isn't taken for "account".
const HEADINGS = [
  ['type', ['type', 'transaction type', 'kind', 'income/expense', 'expense/income', 'income expense', 'in/out', 'jenis', 'tipe', '类型', '類型', '收支类型', '收支類型', '收支', 'tipo', 'typ', 'loại']],
  ['toAccount', ['to account', 'to', 'transfer to', 'destination account', 'account to', '转入账户', '轉入帳戶', 'ke akaun', 'ke akun']],
  ['date', ['date', 'time', 'datetime', 'date time', 'transaction date', 'day', 'tarikh', 'tanggal', '日期', '时间', '時間', '日付', '날짜', 'fecha', 'data', 'datum', 'ngày', 'วันที่']],
  ['detail', ['subcategory', 'sub category', 'sub-category', '子分类', '子類別', '二级分类', 'subkategori']],
  ['category', ['category', 'categories', 'category name', 'kategori', '分类', '分類', '类别', '類別', 'カテゴリ', '카테고리', '분류', 'categoría', 'categoria', 'catégorie', 'kategorie', 'danh mục', 'หมวดหมู่']],
  ['expense', ['expense', 'expenses', 'spent', 'debit', 'withdrawal', 'money out', 'out', 'perbelanjaan', 'pengeluaran', '支出', '支出金额', '지출', 'gasto', 'dépense', 'ausgabe']],
  ['income', ['income', 'received', 'credit', 'deposit', 'money in', 'in', 'pendapatan', 'pemasukan', '收入', '收入金额', '수입', 'ingreso', 'revenu', 'einnahme']],
  ['amount', ['amount', 'money', 'sum', 'value', 'price', 'total', 'cost', 'jumlah', 'amaun', 'nominal', '金额', '金額', '금액', 'importe', 'monto', 'valor', 'montant', 'betrag', 'importo', 'số tiền', 'จำนวนเงิน']],
  ['currency', ['currency', 'currency code', 'ccy', 'mata wang', 'mata uang', '币种', '幣種', '货币', '貨幣', '通貨', '통화', 'moneda', 'moeda', 'devise', 'währung', 'valuta', 'tiền tệ', 'loại tiền', 'สกุลเงิน']],
  ['account', ['account', 'account name', 'from account', 'wallet', 'payment method', 'payment', 'paid with', 'asset', 'akaun', 'akun', 'dompet', '账户', '帳戶', '资产', '資產', '支付方式', '계좌', 'cuenta', 'conta', 'compte', 'konto', 'tài khoản', 'บัญชี']],
  ['note', ['note', 'notes', 'remark', 'remarks', 'memo', 'description', 'details', 'detail', 'comment', 'comments', 'title', 'name', 'item', 'payee', 'merchant', 'nota', 'catatan', 'keterangan', '备注', '備註', '说明', '說明', '名称', 'メモ', '메모', 'ghi chú', 'หมายเหตุ']],
];

const plain = (text) => text.normalize('NFKC').toLowerCase().replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/[_:*#."']+/g, ' ').replace(/\s+/g, ' ').trim();

/** Which field a heading names, if any. An exact match counts for more than a partial one. */
function fieldOf(heading) {
  const text = plain(heading);
  if (!text || text.length > 40) return null;
  for (const [field, words] of HEADINGS) if (words.includes(text)) return [field, 2];
  for (const [field, words] of HEADINGS) {
    if (words.some((word) => (word.length > 3 || /[^\x00-\x7f]/.test(word)) && ` ${text} `.includes(/[^\x00-\x7f]/.test(word) ? word : ` ${word} `))) return [field, 1];
  }
  return null;
}

const share = (values, test) => (values.length ? values.filter(test).length / values.length : 0);

/** Finds the heading row and what each column holds. */
export function guessLayout(rows) {
  let best = { header: -1, score: 0, columns: {} };
  rows.slice(0, 25).forEach((row, header) => {
    const columns = {};
    const strength = {};
    row.forEach((cell, i) => {
      const [field, sure] = fieldOf(cell) ?? [];
      if (field && sure > (strength[field] ?? 0)) [columns[field], strength[field]] = [i, sure];
    });
    const score = Object.values(strength).reduce((a, b) => a + b, 0);
    if (score > best.score && Object.keys(columns).length > 1) best = { header, score, columns };
  });
  const { header, columns } = best;
  const body = rows.slice(header + 1);
  const sample = (i) => body.slice(0, 200).map((row) => row[i] ?? '').filter(Boolean);
  const free = () => rows[Math.max(header, 0)].map((_, i) => i).filter((i) => !Object.values(columns).includes(i));

  // An exchange rate can have "currency" in its heading too, but a currency has no digits in it.
  if (columns.currency !== undefined && share(sample(columns.currency), (v) => /\d/.test(v)) > 0.5) delete columns.currency;

  // Fall back on what the values look like.
  if (columns.date === undefined) columns.date = free().find((i) => share(sample(i), (v) => readDate(v, 'dmy') ?? readDate(v, 'mdy')) > 0.8);
  if (columns.amount === undefined && columns.expense === undefined && columns.income === undefined) {
    columns.amount = free().find((i) => share(sample(i), (v) => /^[^\d]{0,5}\d[\d.,\s]*$/.test(v)) > 0.8);
  }
  const { order, sure } = dateOrder(columns.date === undefined ? [] : body.map((row) => row[columns.date] ?? ''));
  const money = ['amount', 'expense', 'income'].flatMap((field) => (columns[field] === undefined ? [] : sample(columns[field])));
  return { header, columns, order, orderSure: sure, comma: usesDecimalComma(money) };
}

/* ---- Dates --------------------------------------------------------------------------------- */

let months;

/** Which month a name means, from 1 to 12, or undefined if it isn't one. Gathering the names is slow,
    so it waits until an import needs them instead of holding up the app each time it opens. */
function monthNumber(word) {
  if (!months) {
    months = new Map([['sept', 9]]);
    for (const locale of ['en', 'ms', 'id', 'es', 'fr', 'de', 'pt', 'it', 'nl']) {
      for (const month of ['long', 'short']) {
        const format = new Intl.DateTimeFormat(locale, { month, timeZone: 'UTC' });
        for (let m = 0; m < 12; m++) {
          const name = format.format(Date.UTC(2026, m, 15)).toLowerCase().replace(/\.$/, '');
          if (!months.has(name)) months.set(name, m + 1);
        }
      }
    }
  }
  return months.get(word.toLowerCase());
}

function toDay(year, month, day) {
  const y = Number(year) < 100 ? 2000 + Number(year) : Number(year);
  const date = new Date(Date.UTC(y, month - 1, day));
  const real = date.getUTCMonth() === month - 1 && date.getUTCDate() === Number(day) && y >= 1990 && y <= 2100;
  return real ? date.toISOString().slice(0, 10) : null;
}

/** Reads one date, however it's written. order: 'dmy' or 'mdy', for ones like 03/04/2026. */
export function readDate(value, order = 'dmy') {
  const text = value.normalize('NFKC').trim();
  let m = text.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/) ?? text.match(/^(\d{4})(\d{2})(\d{2})(?!\d)/);
  if (m) return toDay(m[1], Number(m[2]), Number(m[3]));
  m = text.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})(?!\d)/);
  if (m) return order === 'mdy' ? toDay(m[3], Number(m[1]), Number(m[2])) : toDay(m[3], Number(m[2]), Number(m[1]));
  // 29 Dec 2026 and Dec 29, 2026, with or without a weekday in front
  m = text.match(/(\d{1,2})(?:st|nd|rd|th)?[-\s]+(\p{L}+)\.?,?[-\s]+(\d{4}|\d{2})(?!\d)/u);
  if (m && monthNumber(m[2])) return toDay(m[3], monthNumber(m[2]), Number(m[1]));
  m = text.match(/(\p{L}+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/u);
  if (m && monthNumber(m[1])) return toDay(m[3], monthNumber(m[1]), Number(m[2]));
  // Raw numbers: days since 1900 from a spreadsheet, or a computer timestamp
  if (/^[2-6]\d{4}(\.\d+)?$/.test(text)) return new Date((Math.floor(Number(text)) - 25_569) * 86_400_000).toISOString().slice(0, 10);
  if (/^1\d{9}(\d{3})?$/.test(text)) {
    const at = new Date(Number(text) * (text.length === 10 ? 1000 : 1));
    return toDay(at.getFullYear(), at.getMonth() + 1, at.getDate());
  }
  return null;
}

/** 03/04 could be either way round. A 13 or higher anywhere in the column settles it. */
function dateOrder(values) {
  let day = 0;
  let month = 0;
  for (const value of values) {
    const m = value.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ]\d{2,4}(?!\d)/);
    if (!m) continue;
    if (Number(m[1]) > 12) day++;
    if (Number(m[2]) > 12) month++;
  }
  const slashes = values.some((value) => /^\d{1,2}[-/. ]\d{1,2}[-/. ]\d{2,4}(?!\d)/.test(value));
  if (day !== month) return { order: day > month ? 'dmy' : 'mdy', sure: true };
  return { order: LOCALE === 'en-US' ? 'mdy' : 'dmy', sure: !slashes };
}

/* ---- Amounts --------------------------------------------------------------------------------- */

const digitsOf = (value) => value.normalize('NFKC').replace(/[\s'’]/g, '').match(/\d[\d.,]*/)?.[0].replace(/[.,]$/, '') ?? '';

/** True for 1.234,50 and for 15.000 meaning fifteen thousand. */
function usesDecimalComma(values) {
  const found = values.map(digitsOf).filter(Boolean);
  if (found.some((v) => /\.\d{1,2}$/.test(v))) return false;
  if (found.some((v) => /,\d{1,2}$/.test(v))) return true;
  const dotted = found.filter((v) => v.includes('.'));
  return dotted.length > 0 && dotted.every((v) => /^\d{1,3}(\.\d{3})+$/.test(v));
}

/** Reads 'RM 1,234.50', '(12.50)' or '-12.50'. Returns null if there's no number in it. */
export function readAmount(value, comma = false) {
  const text = value.normalize('NFKC').replace(/[\s'’]/g, '');
  const digits = digitsOf(value);
  if (!digits) return null;
  const number = Number(comma ? digits.replaceAll('.', '').replace(',', '.') : digits.replaceAll(',', ''));
  if (!Number.isFinite(number)) return null;
  const negative = /^\(.*\)$/.test(text) || /^[^\d]*[-−–]/.test(text) || /\d[-−]$/.test(text);
  return negative ? -number : number;
}

/* ---- Currencies ------------------------------------------------------------------------------ */

// Other ways to write some of them. A plain $ or ¥ isn't here, as some apps show one for any currency.
const ALSO_WRITTEN = {
  RM: 'MYR', S$: 'SGD', US$: 'USD', A$: 'AUD', HK$: 'HKD', NT$: 'TWD', NTD: 'TWD', RMB: 'CNY', RP: 'IDR',
  '€': 'EUR', '£': 'GBP', '฿': 'THB', '₫': 'VND', '₱': 'PHP', '₩': 'KRW', '₹': 'INR',
};
let currencies;

const wordsOf = (text) => text.normalize('NFKC').toUpperCase().match(/[\p{L}\p{Sc}]+/gu) ?? [];

/** The code of the first currency in some text, such as 'usd', 'S$20', 'Amount (RM)' or 'US Dollar'. */
function currencyIn(text) {
  currencies ??= new Map([...currencyChoices().flatMap(({ code, name }) => [[wordsOf(name).join(' '), code], [code, code]]), ...Object.entries(ALSO_WRITTEN)]);
  const words = wordsOf(text);
  return words.map((word) => currencies.get(word)).find(Boolean) ?? currencies.get(words.join(' '));
}

/* ---- Spent, received or moved ------------------------------------------------------------------- */

const KINDS = [
  // Only when that's all it says: a bank's "Loan payment 1234" is money spent.
  ['debt', /^(len[dt]|lending|loans?|borrow(ed|ing)?|debts?|repay(ment)?|pinjam(an)?|(h|pi)?utang)( (in|out|given|taken|collection))?$|^(借[入出款给給贷貸]|[还還][款债債]|收[债債]|[债債][务務])$/],
  ['transfer', /transfer|moved|pindah|转账|轉帳|转移|이체/],
  ['income', /income|receiv|credit|deposit|earning|pendapatan|pemasukan|收入|수입|ingreso|revenu|einnahme|^in$|^\+$/],
  ['expense', /expens|spen[dt]|debit|withdraw|payment|purchase|perbelanjaan|belanja|pengeluaran|支出|消费|지출|gasto|dépense|ausgabe|^out$|^[-−]$/],
];
function kindOf(value) {
  const text = plain(value);
  return KINDS.find(([, words]) => words.test(text))?.[0] ?? null;
}
const EARNED = /salary|wage|bonus|payroll|interest|dividend|refund|cash ?back|gaji|工资|薪|奖金|利息|退款/i;

/* ---- Categories and accounts ----------------------------------------------------------------------- */

// Other names for categories Cairn already has.
const SAME_AS = {
  expense: {
    groceries: /^(grocer(y|ies)|supermarket|market|买菜)$/,
    'eating-out': /^(eating out|dining( out)?|restaurants?|餐饮)$/,
    delivery: /^(food delivery|take-?(aways?|out))$/,
    snacks: /^(snacks?|desserts?|零食)$/,
    drinks: /^(drinks?|alcohol|bars?|烟酒|酒水)$/,
    coffee: /^(coffee|cafe|café|tea)$/,
    transport: /^(transport(ation)?|public transport|commut(e|ing)|bus|train|pengangkutan|transportasi|交通)$/,
    taxi: /^(taxis?|cabs?|grab|uber|ride[- ]?(shar|hail)ing|打车)$/,
    car: /^(car|vehicle|auto|petrol|gas|fuel|car & fuel|汽车)$/,
    parking: /^(parking|tolls?|(parking|tolls?) & (parking|tolls?)|停车)$/,
    home: /^(home|house|housing|rumah|住房|居家)$/,
    rent: /^(rent|sewa|房租)$/,
    household: /^(household|cleaning|laundry|daily (use|necessities)|日用品?)$/,
    furniture: /^(furniture|appliances?|家具)$/,
    repairs: /^(repairs?|maintenance|维修)$/,
    utilities: /^(utilit(y|ies)|bills?|electricity|water|水电)$/,
    phone: /^((tele|mobile )?phone|internet|wi-?fi|mobile|telefon|通讯|话费)$/,
    shopping: /^(shopping|belanja|购物)$/,
    clothes: /^(cloth(es|ing)|fashion|shoes|pakaian|baju|服饰|衣服)$/,
    electronics: /^(electronics?|gadgets?|computers?|digital|数码)$/,
    fun: /^(fun|entertainment|leisure|movies?|hiburan|娱乐)$/,
    games: /^(gam(es?|ing)|游戏)$/,
    hobbies: /^(hobby|hobbies|hobi|爱好)$/,
    social: /^(social|friends?|party|parties|社交)$/,
    subscriptions: /^subscriptions?$/,
    travel: /^(travel(ling)?|trips?|holidays?|vacation|旅行|旅游)$/,
    health: /^(health(care)?|medical|doctor|kesihatan|kesehatan|医疗)$/,
    medicine: /^(medicines?|medication|pharmacy|ubat|obat|药品?)$/,
    fitness: /^(fitness|sports?|gym|exercise|sukan|olahraga|运动)$/,
    care: /^(self-?care|beauty|personal care|hair(cut)?|cosmetics|美容)$/,
    family: /^family$/,
    kids: /^(kids?|child(ren)?|bab(y|ies)|anak|孩子|母婴)$/,
    pets: /^(pets?|宠物)$/,
    donations: /^(donations?|charity|zakat|sedekah|derma|捐赠)$/,
    gifts: /^(gifts?|presents?|hadiah|礼物)$/,
    learning: /^(learning|education|study|school|books?|courses?|pendidikan|学习|教育)$/,
    work: /^(work|office|business|办公)$/,
    insurance: /^(insurance|保险)$/,
    loans: /^(loans?|mortgage|(car|home) loan|debts?|贷款)$/,
    fees: /^(tax(es)?|fees?|taxes & fees|bank fees?|fines?)$/,
    other: /^(others?|misc(ellaneous)?|general|uncategori[sz]ed|其他)$/,
  },
  income: {
    salary: /^(salary|wages?|pay(check|roll)?|gaji|工资)$/,
    bonus: /^(bonus(es)?|奖金)$/,
    'side-work': /^(side work|part[- ]?time|freelance|side (job|hustle)|兼职)$/,
    interest: /^(interest|利息)$/,
    dividends: /^(dividends?|investments?|投资|理财)$/,
    rental: /^(rent(al)?( income)?|租金)$/,
    selling: /^(sales?|sold|selling|second[- ]?hand|二手)$/,
    claims: /^((work|expense) claims?|claims?|reimbursements?|报销)$/,
    refund: /^(refunds?|退款)$/,
    'tax-refund': /^tax refunds?$/,
    cashback: /^(cash ?back|返现)$/,
    allowance: /^(allowances?|pocket money|零花钱)$/,
    'gift-in': /^(gifts?|red packets?|礼金)$/,
    'other-in': /^(others?|misc(ellaneous)?|other income|其他)$/,
  },
};

// A fitting picture and colour for ones it doesn't.
const PICTURES = [
  [/food|meal|lunch|dinner|breakfast|makan|餐|食/, 'cutlery', 'coral'], [/snack|dessert|零食/, 'icecream', 'pink'],
  [/wine|beer|alcohol|smok|cigar|tobacco|烟酒/, 'bottle', 'slate'], [/drink|beverage|bubble|minum|饮/, 'glass', 'sky'],
  [/vegetable|fruit|garden|plant|菜|果/, 'leaf', 'lime'], [/baby|kid|child|toy|anak|孩|母婴/, 'kite', 'pink'], [/pet|cat|dog|宠物/, 'paw', 'amber'],
  [/cloth|shoe|fashion|baju|pakaian|衣|服饰/, 'shirt', 'pink'], [/electronic|digital|computer|gadget|数码/, 'laptop', 'sky'],
  [/sport|gym|fitness|sukan|olahraga|运动/, 'dumbbell', 'mint'], [/social|friend|party|社交/, 'chat', 'lilac'], [/bike|bicycle|cycling|自行车/, 'bike', 'mint'],
  [/repair|mainten|tool|维修/, 'wrench', 'slate'], [/donat|charit|zakat|sedekah|捐/, 'handheart', 'coral'], [/lotter|bet|ticket|彩票/, 'ticket', 'amber'],
  [/office|work|business|办公/, 'briefcase', 'slate'], [/music|音乐/, 'music', 'lilac'], [/water|水/, 'drop', 'sky'], [/loan|debt|mortgage|借|贷/, 'bank', 'slate'],
  [/flight|plane|airline|机票/, 'plane', 'sky'], [/photo|camera|摄影/, 'camera', 'lilac'], [/post|parcel|courier|shipping|快递/, 'parcel', 'amber'],
  [/invest|dividend|stock|投资|理财/, 'trend', 'lime'], [/award|prize|奖/, 'trophy', 'amber'], [/sale|sold|出售/, 'tag', 'mint'], [/rent|租/, 'key', 'lilac'],
];
const HUE_ORDER = ['sky', 'pink', 'lime', 'lilac', 'amber', 'mint', 'coral'];

/** A name cut to what fits, without leaving a space or half an emoji at the end. */
const cut = (name, most) => name.slice(0, most).replace(/[\uD800-\uDBFF]$/, '').trim();
export const categoryName = (name) => cut(name, 24);
export const accountName = (name) => cut(name, 40);
export const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

/** Finds a name in a list, whole or as an earlier import cut it. If it isn't there, brackets and dots
    don't have to match. Starting with that would take Cash (USD) for Cash (RM). */
const named = (name, list, short) =>
  list.find((it) => sameName(short(it.name), short(name))) ?? list.find((it) => plain(it.name) === plain(name));

/** The existing category that fits a name, or null. */
export function matchCategory(name, type, categories) {
  const mine = categories.filter((c) => c.type === type);
  return (named(name, mine, categoryName) ?? mine.find((c) => SAME_AS[type][c.id]?.test(plain(name))))?.id ?? null;
}

/** What a new category made from this name should look like. */
export function dressCategory(name, index) {
  const [, icon, hue] = PICTURES.find(([words]) => words.test(plain(name))) ?? [null, 'dots', HUE_ORDER[index % HUE_ORDER.length]];
  return { icon, hue };
}

const ACCOUNT_WORDS = [
  ['card', /credit|visa|master ?card|amex|信用卡|kad kredit|kartu kredit/], ['cash', /cash|tunai|现金|現金/], ['savings', /saving|simpanan|tabungan|储蓄/],
  ['wallet', /wallet|e-?wallet|dompet|pay\b|支付宝|微信/], ['invest', /invest|stock|fund|投资/],
];
export const accountKind = (name) => ACCOUNT_WORDS.find(([, words]) => words.test(plain(name)))?.[0] ?? 'bank';

export const matchAccount = (name, accounts) => named(name, accounts, accountName)?.id ?? null;

/* ---- Putting it together --------------------------------------------------------------------------------- */

const TWO_ACCOUNTS = /\s*(?:→|⇒|->|=>|>)\s*/;

/** Turns each row into what it says, or the reason it can't be used. */
export function readRows(rows, layout) {
  const { columns, header, order, comma } = layout;
  const at = (row, field) => (columns[field] === undefined ? '' : row[columns[field]] ?? '');
  const body = rows.slice(header + 1);
  const amounts = columns.amount === undefined ? [] : body.map((row) => readAmount(at(row, 'amount'), comma));
  const signed = amounts.some((n) => n < 0); // then the sign says which way the money went
  const [ours, sign] = [currencyCode(), currencySymbol()];
  const titles = rows[header] ?? [];

  return body.map((row, i) => {
    const line = header + 2 + i;
    const date = readDate(at(row, 'date'), order);
    let kind = columns.type === undefined ? null : kindOf(at(row, 'type'));
    let amount = amounts[i] ?? null;
    let field = 'amount'; // where that came from
    if (columns.amount === undefined) {
      const [out, into] = [readAmount(at(row, 'expense'), comma), readAmount(at(row, 'income'), comma)];
      amount = out || into;
      field = out ? 'expense' : 'income';
      kind ??= field;
    }
    if (!date && amount === null) return null; // totals, blank lines and footers
    const units = amount === null ? 0 : toUnits(Math.abs(amount));
    if (!date) return { line, problem: 'no date' };
    if (!units) return { line, problem: 'no amount' };
    // Cairn has one currency, so 100 dollars would become 100 ringgit. If the row has no currency of its
    // own, one that's beside the amount or in the heading above it counts.
    const said = at(row, 'currency');
    const code = said === sign ? ours : said ? currencyIn(said) : currencyIn(at(row, field)) ?? currencyIn(at(titles, field)) ?? ours;
    if (code !== ours) return { line, problem: `a currency other than ${ours}` };
    if (kind === 'debt') return { line, problem: 'money lent or borrowed' }; // neither spent nor received

    const category = at(row, 'category');
    kind ??= signed ? (amount < 0 ? 'expense' : 'income') : EARNED.test(category) ? 'income' : 'expense';
    const item = {
      line, date, units, type: kind, category: category || '',
      account: at(row, 'account'), toAccount: at(row, 'toAccount'),
      note: [at(row, 'detail'), at(row, 'note')].filter(Boolean).join(', ').slice(0, 120),
    };
    if (kind === 'transfer') {
      const pair = item.account.split(TWO_ACCOUNTS);
      if (!item.toAccount && pair.length === 2) [item.account, item.toAccount] = pair;
      if (!item.account || !item.toAccount || item.account === item.toAccount) return { line, problem: 'a transfer without both accounts' };
    }
    return item;
  }).filter(Boolean);
}

/** Every category and account name used, with how often. */
export function namesIn(items) {
  const categories = new Map();
  const accounts = new Map();
  const count = (map, key, value) => map.set(key, { ...value, count: (map.get(key)?.count ?? 0) + 1 });
  for (const item of items) {
    if (item.problem) continue;
    if (item.type !== 'transfer') count(categories, `${item.type}/${item.category}`, { name: item.category, type: item.type });
    for (const name of [item.account, item.toAccount]) if (name) count(accounts, name, { name });
  }
  const byCount = (map) => [...map].map(([key, value]) => ({ key, ...value })).sort((a, b) => b.count - a.count);
  return { categories: byCount(categories), accounts: byCount(accounts) };
}

/**
 * Builds what to save. categoryFor and accountFor turn a name into an id. Entries already in
 * the book are left out, so importing the same file twice adds nothing.
 */
export function buildEntries(items, { categoryFor, accountFor, existing, importId, now }) {
  const keyOf = (e) => [e.date, e.type, e.units, e.categoryId ?? '', (e.note ?? '').toLowerCase()].join('|');
  const there = new Map();
  for (const e of existing) {
    const key = keyOf(e);
    there.set(key, (there.get(key) ?? 0) + 1);
  }
  const entries = [];
  let repeated = 0;
  for (const item of items) {
    if (item.problem) continue;
    const accountId = accountFor(item.account);
    const entry = {
      id: `${importId}-${item.line}`, type: item.type, units: item.units, date: item.date, note: item.note, accountId,
      ...(item.type === 'transfer' ? { toAccountId: accountFor(item.toAccount) } : { categoryId: categoryFor(item.type, item.category) ?? FALLBACK[item.type] }),
      importId, createdAt: now - item.line, updatedAt: now, // earlier lines count as newer, as in most exports
    };
    if (entry.toAccountId === accountId) continue; // both names were pointed at one account
    const key = keyOf(entry);
    const left = there.get(key) ?? 0;
    if (left > 0) {
      there.set(key, left - 1);
      repeated += 1;
    } else entries.push(entry);
  }
  return { entries, repeated };
}
