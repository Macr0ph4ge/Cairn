// The calculator behind the amount keypad. What has been typed is kept as a string such as
// '12.50+3×2', so backspace always does the obvious thing.

const OPERATORS = ['÷', '×', '−', '+'];
const isOperator = (ch) => OPERATORS.includes(ch);

const tokens = (typed) => typed.match(/[\d.]+|[+−×÷]/g) ?? [];

/** Returns what's on the display after `key` is pressed. `decimals` is the currency's own. */
export function press(typed, key, decimals) {
  if (key === 'back') return typed.slice(0, -1);

  const parts = tokens(typed);
  const last = parts.at(-1) ?? '';
  const inNumber = last !== '' && !isOperator(last);

  if (isOperator(key)) {
    if (!parts.length) return typed;
    return inNumber ? typed.replace(/\.$/, '') + key : typed.slice(0, -1) + key;
  }

  // Rates such as 1.0825 come after × or ÷, so those numbers may carry more decimals.
  const before = inNumber ? parts.at(-2) : last;
  const places = before === '×' || before === '÷' ? 4 : decimals;

  if (key === '.') {
    if (places === 0 || last.includes('.')) return typed;
    return inNumber ? `${typed}.` : `${typed}0.`;
  }
  if (!inNumber) return typed + key;
  if (last === '0') return typed.slice(0, -1) + key;
  const [whole, fraction] = last.split('.');
  const full = fraction === undefined ? whole.length >= 10 : fraction.length >= places;
  return full ? typed : typed + key;
}

/** The answer so far, or null when there isn't one (nothing typed, or a division by zero). */
export function evaluate(typed) {
  const parts = tokens(typed);
  if (isOperator(parts.at(-1) ?? '')) parts.pop();
  if (!parts.length) return null;
  const terms = [Number(parts[0])]; // × and ÷ fold into the current term, + and − start a new one
  for (let i = 1; i < parts.length; i += 2) {
    const value = Number(parts[i + 1]);
    if (parts[i] === '×') terms.push(terms.pop() * value);
    else if (parts[i] === '÷') terms.push(terms.pop() / value);
    else terms.push(parts[i] === '−' ? -value : value);
  }
  const total = terms.reduce((sum, term) => sum + term, 0);
  return Number.isFinite(total) ? total : null;
}

export const hasSum = (typed) => tokens(typed).some(isOperator);
