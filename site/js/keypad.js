// The amount keypad with its calculator. Used wherever an amount is entered.

import { h } from './dom.js';
import { icon } from './icons.js';
import { evaluate, hasSum, press } from './calc.js';
import { currencySymbol, decimals, money, prettyTyped, toUnits, typedFrom } from './money.js';

const KEYS = ['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '.', '0', 'back', '+'];
const SPOKEN = { '÷': 'divided by', '×': 'times', '−': 'minus', '+': 'plus', '.': 'point', back: 'Delete' };
const FROM_KEYBOARD = { '/': '÷', '*': '×', x: '×', '-': '−', ',': '.', Backspace: 'back' };

export function createPad({ units = 0, onchange }) {
  let typed = typedFrom(units);
  let untouched = units > 0; // the first digit replaces an amount that was already there

  const amount = h('p', { class: 'pad-amount' });
  const sum = h('p', { class: 'pad-sum' });
  const pad = {
    display: h('div', { class: 'pad-display', 'aria-live': 'polite' }, amount, sum),
    get units() { return Math.max(toUnits(evaluate(typed) ?? 0), 0); },
    set units(next) { typed = typedFrom(next); untouched = true; sync(); },
    keys: null,
    /** Lets a real keyboard work the pad from anywhere in a sheet. Return runs `onenter`. */
    listen(panel, onenter) {
      panel.addEventListener('keydown', (event) => {
        if (event.target.closest('input, select') || event.metaKey || event.ctrlKey || event.altKey) return;
        const key = FROM_KEYBOARD[event.key] ?? event.key;
        if (KEYS.includes(key)) enter(key);
        else if (key === 'Enter' && !event.target.closest('button')) onenter();
        else return;
        event.preventDefault();
      });
    },
  };

  function enter(key) {
    if (untouched && /[\d.]/.test(key)) typed = '';
    untouched = false;
    typed = press(typed, key, decimals());
    sync();
  }

  function draw() {
    const shown = typed ? prettyTyped(typed) : '0';
    amount.replaceChildren(h('span', { class: 'figure-symbol' }, `${currencySymbol()}\u00A0`), shown);
    amount.style.setProperty('--length', shown.length + 2);
    amount.toggleAttribute('data-empty', !typed);
    sum.textContent = hasSum(typed) ? `= ${money(pad.units)}` : '';
  }

  function sync() {
    draw();
    onchange?.();
  }

  let hold;
  const keyButton = (key) => {
    const isBack = key === 'back';
    return h('button', {
      class: 'key',
      'data-kind': /[\d.]/.test(key) ? 'digit' : 'sign',
      'aria-label': SPOKEN[key],
      onclick: () => enter(key),
      // Holding delete clears the lot.
      ...(isBack && {
        onpointerdown: () => { hold = setTimeout(() => { typed = ''; untouched = false; sync(); }, 450); },
        onpointerup: () => clearTimeout(hold),
        onpointerleave: () => clearTimeout(hold),
      }),
    }, isBack ? icon('erase') : key);
  };

  pad.keys = h('div', { class: 'keypad' }, KEYS.map(keyButton));
  draw();
  return pad;
}
