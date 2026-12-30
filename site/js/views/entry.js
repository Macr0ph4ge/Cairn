// The sheet for adding or changing an entry, and for editing a repeat.

import { attempt, h, openSheet, toast } from '../dom.js';
import { icon } from '../icons.js';
import { accountBlock, categoryTile, iconButton, nativePicker, otherTile, segmented } from '../components.js';
import { dayInText, dayLabel, monthKeyOf, monthPeriod, today } from '../dates.js';
import { createPad } from '../keypad.js';
import { money } from '../money.js';
import { EVERY, following } from '../repeats.js';
import {
  account, budget, budgetStatus, categoriesOf, category, commit, del, device, deviceChange, entries, entriesIn, newId,
  openAccounts, postDue, put, settings, spentIn, usesAccounts,
} from '../store.js';
import { openAccount } from './accounts.js';
import { openCategory, pickCategory } from './categories.js';

const TYPES = { expense: 'Spent', income: 'Received' };
const COLUMNS = 5; // across the grid of categories, as in app.css

/** entry: change an entry. rule: change a repeat. Neither: add something new. */
export function openEntry({ entry, rule, type = 'expense', accountId, categoryId } = {}) {
  const source = entry ?? rule;
  const usable = () => openAccounts().concat(
    [account(source?.accountId), account(source?.toAccountId)].filter((a) => a?.archived));
  const remembered = device().lastAccountId;
  const draft = {
    type: source?.type ?? type,
    categoryId: source?.categoryId ?? categoryId,
    accountId: source?.accountId ?? accountId
      ?? (usable().some((a) => a.id === remembered) ? remembered : usable()[0]?.id),
    toAccountId: source?.toAccountId,
    date: rule?.next ?? entry?.date ?? today(),
    note: source?.note ?? '',
    every: rule?.every ?? '',
  };
  draft.toAccountId ??= usable().find((a) => a.id !== draft.accountId)?.id;
  let guessed = !source; // a category picked for you can still be changed by typing a note

  return openSheet({
    label: rule ? 'Edit repeat' : entry ? 'Edit entry' : 'New entry',
    tall: true,
    content(close, panel) {
      const saveButton = h('button', { class: 'button save', onclick: save });
      const choices = h('div', { class: 'entry-choices' });
      const chips = h('div', { class: 'chips' });
      const pad = createPad({ units: source?.units, onchange: () => sync() });

      const note = h('input', {
        class: 'entry-note', type: 'text', placeholder: 'Add a note', 'aria-label': 'Note', maxlength: 120,
        enterkeyhint: 'done', autocomplete: 'off', autocapitalize: 'sentences', list: 'recent-notes', value: draft.note,
        oninput: () => { draft.note = note.value; guessFromNote(); },
        onkeydown: (event) => { if (event.key === 'Enter') { event.preventDefault(); note.blur(); } },
        onfocus: () => frame.classList.add('typing'),
        onblur: () => frame.classList.remove('typing'),
      });
      const recent = h('datalist', { id: 'recent-notes' },
        [...new Set(entries().map((e) => e.note).filter(Boolean))].slice(0, 40).map((n) => h('option', { value: n })));

      /* What still needs filling in, in the words the Save button will use. */
      function missing() {
        if (pad.units <= 0) return 'Enter an amount';
        if (draft.type !== 'transfer') return draft.categoryId ? null : 'Pick a category';
        if (usable().length < 2) return 'Add a second account first';
        return draft.toAccountId && draft.toAccountId !== draft.accountId ? null : 'Pick two different accounts';
      }

      function sync() {
        const gap = missing();
        saveButton.textContent = gap ?? `Save ${money(pad.units)}`;
        saveButton.disabled = Boolean(gap);
      }

      function chooseCategory(id) {
        draft.categoryId = id;
        const tiles = [...choices.querySelectorAll('[data-id]')];
        if (tiles.some((tile) => tile.dataset.id === id)) {
          for (const tile of tiles) tile.setAttribute('aria-pressed', String(tile.dataset.id === id));
        } else fillCategories();
        sync();
      }

      /* The same note usually means the same category, so pick it unless one was chosen. */
      function guessFromNote() {
        if (!guessed || draft.type === 'transfer') return;
        const wanted = draft.note.trim().toLowerCase();
        const match = wanted && entries().find((e) => e.type === draft.type && e.note?.toLowerCase() === wanted);
        if (match && category(match.categoryId)) chooseCategory(match.categoryId);
      }

      const accountPicker = (label, field) => {
        const select = nativePicker('select', {
          'aria-label': label,
          value: draft[field],
          onchange: () => {
            // Picking the account already on the other side swaps the two.
            const other = field === 'accountId' ? 'toAccountId' : 'accountId';
            if (draft.type === 'transfer' && select.value === draft[other]) draft[other] = draft[field];
            draft[field] = select.value;
            fill();
          },
        }, usable().map((a) => h('option', { value: a.id }, a.name)));
        return select;
      };

      const moveSide = (title, field) => h('div', { class: 'move-side' },
        account(draft[field]) && accountBlock(account(draft[field])),
        h('span', {}, h('small', {}, title), h('strong', {}, account(draft[field])?.name ?? 'Choose')),
        icon('down', 18), accountPicker(title, field));

      function fillMove() {
        if (usable().length < 2) {
          choices.replaceChildren(
            h('p', { class: 'hint' }, 'Moving money needs two accounts, such as your bank and your cash.'),
            h('button', { class: 'button soft', onclick: async () => {
              const id = await openAccount();
              if (id) { draft.toAccountId = id; fill(); }
            } }, 'Add an account'));
          return;
        }
        choices.replaceChildren(
          moveSide('From', 'accountId'),
          iconButton('swap', 'Swap the two accounts', () => {
            [draft.accountId, draft.toAccountId] = [draft.toAccountId, draft.accountId];
            fill();
          }),
          moveSide('To', 'toAccountId'));
      }

      /* Shows whole rows of categories, as many as there's room for. If that isn't all of them,
         the last place goes to a way to see the rest. */
      function fillCategories() {
        if (category(draft.categoryId)?.type !== draft.type) draft.categoryId = undefined;
        const choose = (id) => { if (id) { guessed = false; chooseCategory(id); } };
        const list = categoriesOf(draft.type);
        const tile = (c) => categoryTile(c, c.id === draft.categoryId, () => choose(c.id));
        choices.replaceChildren(...list.map(tile),
          otherTile('plus', 'New', async () => choose(await openCategory({ type: draft.type }))));

        const room = [...choices.children].findIndex((el) => el.offsetTop + el.offsetHeight > choices.clientHeight);
        if (room < 0) return; // they all fit, or the sheet isn't on screen yet
        const shown = list.slice(0, Math.max(room, COLUMNS) - 1);
        const chosen = category(draft.categoryId);
        if (chosen && !shown.includes(chosen)) shown.splice(-1, 1, chosen);
        choices.replaceChildren(...shown.map(tile),
          otherTile('grid', 'See all', async () => choose(await pickCategory({ type: draft.type, chosen: draft.categoryId }))));
      }

      function fill() {
        const isMove = draft.type === 'transfer';
        choices.classList.toggle('moving', isMove);
        if (isMove) fillMove();
        else fillCategories();

        const chip = (picture, label, picker) => h('div', { class: 'chip' }, icon(picture, 18), h('span', {}, label), picker);
        const date = nativePicker('input', {
          type: 'date', 'aria-label': rule ? 'Next date' : 'Date', value: draft.date,
          onchange: () => { if (date.value) draft.date = date.value; fill(); },
        });
        const every = nativePicker('select', {
          'aria-label': 'Repeat', value: draft.every, onchange: () => { draft.every = every.value; fill(); },
        }, !rule && h('option', { value: '' }, 'Doesn’t repeat'),
        Object.entries(EVERY).map(([key, name]) => h('option', { value: key }, name)));
        chips.replaceChildren(
          // With accounts turned off, everything still goes in one, in case they're turned on again.
          ...(isMove || !usesAccounts() ? [] : [chip('wallet', account(draft.accountId)?.name ?? 'Account', accountPicker('Account', 'accountId'))]),
          chip('calendar', rule ? `Next ${dayInText(draft.date)}` : dayLabel(draft.date), date),
          chip('repeat', draft.every ? EVERY[draft.every] : 'Repeat', every));
        sync();
      }

      async function save() {
        if (missing()) return;
        const now = Date.now();
        const isMove = draft.type === 'transfer';
        const fields = {
          type: draft.type,
          units: pad.units,
          accountId: draft.accountId,
          note: draft.note.trim(),
          ...(isMove ? { toAccountId: draft.toAccountId } : { categoryId: draft.categoryId }),
        };
        const changes = [deviceChange({ lastAccountId: draft.accountId })];
        const day = Number(draft.date.slice(8));
        const before = budgetsUsed(fields.categoryId);

        if (rule) {
          const anchor = draft.date === rule.next ? rule.anchor : day;
          changes.push(put('repeats', { id: rule.id, ...fields, every: draft.every, next: draft.date, anchor }));
        } else {
          // A repeat that starts later waits for its date. Anything else is recorded now.
          const waits = !entry && draft.every && draft.date > today();
          const repeatId = draft.every ? newId() : entry?.repeatId;
          if (!waits) {
            changes.push(put('entries', {
              id: entry?.id ?? newId(), ...fields, date: draft.date, ...(repeatId && { repeatId }),
              createdAt: entry?.createdAt ?? now, updatedAt: now, ...(entry?.importId && { importId: entry.importId }),
            }));
          }
          if (draft.every) {
            const next = waits ? draft.date : following(draft.date, draft.every, day);
            changes.push(put('repeats', { id: repeatId, ...fields, every: draft.every, next, anchor: day }));
          }
        }
        const repeat = changes.find((c) => c.table === 'repeats')?.row;
        const saved = await attempt(async () => { await commit(changes); await postDue({ saved: repeat?.id }); });
        if (!saved) return;
        await close();
        toast(budgetNews(before, budgetsUsed(fields.categoryId)) ?? (source ? 'Changes saved' : 'Saved'));
      }

      async function remove() {
        const table = rule ? 'repeats' : 'entries';
        if (!await attempt(() => commit([del(table, source.id)]), 'That couldn’t be deleted. Please try again.')) return;
        await close();
        toast(rule ? 'Repeat stopped. Past entries are still here.' : 'Entry deleted', {
          action: { label: 'Undo', run: () => attempt(() => commit([put(table, source)])) },
        });
      }

      const top = h('div', { class: 'entry-stage stage' },
        h('div', { class: 'entry-bar' },
          iconButton('close', 'Close without saving', () => close()),
          segmented('Kind of entry', { ...TYPES, ...(usesAccounts() && { transfer: 'Moved' }) }, draft.type, (next) => { draft.type = next; fill(); }),
          source
            ? iconButton('trash', rule ? 'Stop repeating' : 'Delete entry', remove)
            : h('span', { class: 'icon-button' })),
        pad.display);
      const frame = h('div', { class: 'entry' }, top,
        h('div', { class: 'entry-body' }, choices, chips, note, recent, pad.keys, saveButton));

      pad.listen(panel, save);
      fill();
      // The room for categories is only known once the sheet is on screen, and changes with the keyboard.
      new ResizeObserver(() => { if (draft.type !== 'transfer') fillCategories(); }).observe(choices);
      return frame;
    },
  });
}

/* ---- Budget news after saving ------------------------------------------------------ */

/** How full this month's budgets are: the category's own, then the whole month's. */
function budgetsUsed(categoryId) {
  const { monthStart } = settings();
  const period = monthPeriod(monthKeyOf(today(), monthStart), monthStart);
  const list = entriesIn(period);
  return [categoryId, 'total'].filter((id) => id && budget(id)).map((id) => ({
    name: id === 'total' ? 'This month' : category(id).name,
    ...budgetStatus(budget(id).units, spentIn(id === 'total' ? list : list.filter((e) => e.categoryId === id)), period),
  }));
}

/** Speaks up only when a save has just pushed a budget past 85% or over its limit. */
function budgetNews(before, after) {
  for (const [i, now] of after.entries()) {
    if (now.state === (before[i]?.state ?? 'ok') || now.state === 'ok' || now.used <= (before[i]?.used ?? 0)) continue;
    return now.state === 'over'
      ? `Saved. ${now.name} is ${money(-now.left)} over budget.`
      : `Saved. ${now.name} has ${money(now.left)} left.`;
  }
  return null;
}
