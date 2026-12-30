// Accounts: what you have, what you owe, and how the total has moved.

import { attempt, confirmSheet, h, openSheet, toast } from '../dom.js';
import { asTable, lineChart } from '../charts.js';
import {
  accountBlock, dayGroups, empty, figure, heading, headline, iconButton, innerBar, page, segmented, stage,
} from '../components.js';
import { icon } from '../icons.js';
import { ACCOUNT_KINDS } from '../defaults.js';
import { addMonths, monthKeyOf, monthName, monthPeriod, today } from '../dates.js';
import { createPad } from '../keypad.js';
import { money } from '../money.js';
import {
  account, accounts, balance, commit, del, entries, entriesFor, newId, openAccounts, put, repeats, settings, worthOn,
} from '../store.js';
import { goBack } from '../ui.js';
import { openEntry } from './entry.js';
import { missing } from './insights.js';

export function accountsView() {
  const [worth] = worthOn([today()]);
  const closed = accounts().filter((a) => a.archived);
  const card = (a) => {
    const now = balance(a.id);
    const amount = money(now, { symbol: false });
    return h('a', { class: 'account', href: `#/account/${encodeURIComponent(a.id)}` },
      accountBlock(a),
      h('span', { class: 'account-text' },
        h('span', { class: 'account-name' }, a.name),
        h('span', { class: 'account-balance', style: { '--length': amount.length } }, amount),
        now < 0 && h('span', { class: 'account-state' }, a.kind === 'card' ? 'You owe this' : 'Below zero')));
  };
  return [
    stage(
      h('div', { class: 'bar' }, h('h1', { class: 'bar-title start' }, 'Accounts')),
      headline('Net worth', worth, 'Everything you have, less anything you owe'),
      worthChart(worth)),
    page(
      h('section', {},
        heading('Your accounts'),
        h('div', { class: 'accounts' }, openAccounts().map(card),
          h('button', { class: 'account new', onclick: () => openAccount() }, icon('plus'), 'Add account'))),
      openAccounts().length > 1 && h('button', { class: 'button soft', onclick: () => openEntry({ type: 'transfer' }) }, icon('swap', 20), 'Move money'),
      closed.length > 0 && h('section', {}, heading('Closed'), h('div', { class: 'accounts' }, closed.map(card)))),
  ];
}

/** The total at the end of each month, once there's enough history to draw a line. */
function worthChart(worth) {
  const { monthStart } = settings();
  const first = entries().at(-1)?.date;
  if (!first) return null;
  const now = monthKeyOf(today(), monthStart);
  const months = [];
  for (let key = now; months.length < 12 && monthPeriod(key, monthStart).to >= first; key = addMonths(key, -1)) months.unshift(key);
  if (months.length < 3) return null;
  const totals = worthOn(months.map((key) => (key === now ? today() : monthPeriod(key, monthStart).to)));
  const every = Math.ceil(months.length / 6);
  const points = months.map((key, i) => ({
    units: totals[i],
    label: key === now ? 'today' : `end of ${monthName(key)}`,
    tick: (months.length - 1 - i) % every === 0 ? monthName(key, 'short') : '',
  }));
  return h('section', { 'aria-label': 'Net worth over time' },
    lineChart({ points, label: 'Net worth at the end of each month', resting: { value: money(worth), label: 'today' } }),
    asTable(['Month', 'Net worth'], points.map((p) => [p.label, money(p.units, { symbol: false })])));
}

export function accountView(id) {
  const a = account(id);
  if (!a) return missing('That account is gone', 'accounts');
  const now = balance(id);
  const list = entriesFor(id);
  return [
    stage(
      innerBar(a.name, { fallback: 'accounts', action: iconButton('sliders', 'Edit account', () => openAccount({ account: a })) }),
      h('div', { class: 'with-block' }, accountBlock(a, 'large'),
        h('div', { class: 'headline' }, h('div', { class: 'headline-label' }, now < 0 ? 'You owe' : 'Balance'), figure(Math.abs(now))))),
    page(list.length
      ? dayGroups(list, { accountId: id })
      : empty('No entries yet', 'Anything you record in this account will show up here.')),
  ];
}

/** Adds or changes an account. Resolves with its id, or undefined if closed without saving. */
export function openAccount({ account: existing } = {}) {
  const now = existing ? balance(existing.id) : 0;
  const draft = { name: existing?.name ?? '', kind: existing?.kind ?? 'bank', owes: now < 0 };

  return openSheet({
    label: existing ? 'Edit account' : 'New account',
    content(close, panel) {
      const saveButton = h('button', { class: 'button save', onclick: save });
      const name = h('input', {
        class: 'field', type: 'text', maxlength: 40, placeholder: 'Account name', 'aria-label': 'Account name',
        autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'done', value: draft.name,
        oninput: () => { draft.name = name.value; sync(); },
        onkeydown: (event) => { if (event.key === 'Enter') name.blur(); },
        onfocus: () => frame.classList.add('typing'),
        onblur: () => frame.classList.remove('typing'),
      });
      const pad = createPad({ units: Math.abs(now) });
      const kinds = h('div', { class: 'choice-grid wide' }, Object.entries(ACCOUNT_KINDS).map(([key, kind]) =>
        h('button', { class: 'choice', 'data-kind': key, 'data-hue': kind.hue, 'aria-pressed': String(key === draft.kind), onclick: () => {
          draft.kind = key;
          for (const tile of kinds.children) tile.setAttribute('aria-pressed', String(tile.dataset.kind === key));
          if (!existing) setOwes(key === 'card');
        } }, accountBlock({ kind: key }), h('span', {}, kind.name))));
      const signs = h('div', {});
      function setOwes(owes) {
        draft.owes = owes;
        signs.replaceChildren(segmented('Balance now', { have: 'I have', owe: 'I owe' }, owes ? 'owe' : 'have', (v) => { draft.owes = v === 'owe'; }));
      }

      function sync() {
        saveButton.disabled = !draft.name.trim();
        saveButton.textContent = draft.name.trim() ? (existing ? 'Save changes' : 'Add account') : 'Give it a name';
      }

      async function save() {
        if (!draft.name.trim()) return;
        const wanted = draft.owes ? -pad.units : pad.units;
        const id = existing?.id ?? newId();
        // Only the starting balance is stored, so work back from what it should be now.
        const opening = existing ? existing.opening + (wanted - now) : wanted;
        const row = {
          id, name: draft.name.trim(), kind: draft.kind, opening,
          order: existing?.order ?? Math.max(-1, ...accounts().map((a) => a.order)) + 1,
          archived: existing?.archived ?? false,
        };
        if (await attempt(() => commit([put('accounts', row)]))) close(id);
      }

      async function setClosed(archived) {
        if (archived && openAccounts().length === 1) return toast('You need at least one open account.');
        if (archived && repeats().some((r) => r.accountId === existing.id || r.toAccountId === existing.id)) {
          return toast('A repeat still uses this account. Change or stop that first.');
        }
        if (await attempt(() => commit([put('accounts', { ...existing, archived })]))) close();
      }

      async function remove() {
        if (accounts().length === 1) return toast('You need at least one account.');
        if (!existing.archived && openAccounts().length === 1) return toast('You need at least one open account.');
        const sure = await confirmSheet({
          title: `Delete ${existing.name}?`, body: 'It has no entries, so nothing else changes.', action: 'Delete account', danger: true,
        });
        if (!sure || !await attempt(() => commit([del('accounts', existing.id)]))) return;
        await close();
        goBack('accounts');
      }

      const inUse = existing && (entriesFor(existing.id).length
        || repeats().some((r) => r.accountId === existing.id || r.toAccountId === existing.id));
      const frame = h('div', { class: 'form' },
        h('h2', { class: 'sheet-title' }, existing ? 'Edit account' : 'New account'),
        name, kinds, signs, pad.display, pad.keys, saveButton,
        existing && (inUse
          ? h('button', { class: 'button quiet', onclick: () => setClosed(!existing.archived) }, existing.archived ? 'Reopen this account' : 'Close this account')
          : h('button', { class: 'button quiet danger-text', onclick: remove }, 'Delete this account')));
      pad.listen(panel, save);
      setOwes(draft.owes);
      sync();
      return frame;
    },
  });
}
