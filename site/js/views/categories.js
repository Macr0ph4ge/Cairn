// Categories: reorder, rename, restyle, add and remove.

import { attempt, confirmSheet, h, openSheet, toast } from '../dom.js';
import { block, categoryBlock, categoryTile, innerBar, nativePicker, otherTile, page, segmented, stage } from '../components.js';
import { FALLBACK, HUES } from '../defaults.js';
import { CATEGORY_ICONS, icon } from '../icons.js';
import { categoriesOf, commit, entries, newId, put, removeCategory, repeats } from '../store.js';
import { goBack, refresh, route } from '../ui.js';

const TYPES = { expense: 'Spending', income: 'Income' };
let shown = 'expense';

export function categoriesView() {
  const list = categoriesOf(shown);
  return [
    stage(
      innerBar('Categories', { fallback: 'settings' }),
      segmented('Kind of category', TYPES, shown, (type) => { shown = type; refresh(); })),
    page(
      sortable(list, (c) => h('button', { class: 'row', onclick: () => openCategory({ category: c }) },
        categoryBlock(c), h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, c.name)))),
      h('button', { class: 'button soft', onclick: () => openCategory({ type: shown }) }, 'Add a category'),
      h('p', { class: 'hint' }, 'Drag the handles to put the ones you use most at the top.')),
  ];
}

/** A list whose rows can be dragged by a handle, or moved with the arrow keys. */
function sortable(list, renderRow) {
  const place = async (from, to) => {
    if (to < 0 || to >= list.length || to === from) return;
    const next = [...list];
    next.splice(to, 0, ...next.splice(from, 1));
    await attempt(() => commit(next.map((c, order) => put('categories', { ...c, order }))));
  };

  const box = h('div', { class: 'card sortable' }, list.map((c, from) => {
    const handle = h('button', {
      class: 'icon-button grip', 'aria-label': `Move ${c.name}. Use the up and down arrow keys.`, 'data-key': `grip:${c.id}`,
      onkeydown: (event) => {
        const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
        if (!step) return;
        event.preventDefault();
        place(from, from + step);
      },
      onpointerdown: (event) => drag(event, from),
    }, icon('grip'));
    return h('div', { class: 'sort-row' }, renderRow(c), handle);
  }));

  function drag(start, from) {
    start.preventDefault();
    const handle = start.currentTarget;
    const rows = [...box.children];
    const row = rows[from];
    const height = row.offsetHeight;
    const startY = start.clientY + scrollY;
    let pointerY = start.clientY;
    let to = from;
    let frame;
    handle.setPointerCapture(start.pointerId);
    row.classList.add('dragging');

    const update = () => {
      const shift = pointerY + scrollY - startY;
      to = Math.min(Math.max(from + Math.round(shift / height), 0), rows.length - 1);
      row.style.transform = `translateY(${shift}px)`;
      rows.forEach((other, i) => {
        if (other === row) return;
        const by = i > from && i <= to ? -height : i < from && i >= to ? height : 0;
        other.style.transform = by ? `translateY(${by}px)` : '';
      });
      // Near the top or bottom edge, keep the page moving so long lists work too.
      const edge = pointerY < 110 ? -6 : pointerY > innerHeight - 130 ? 6 : 0;
      if (edge) scrollBy(0, edge);
      frame = requestAnimationFrame(update);
    };
    const finish = (event) => {
      cancelAnimationFrame(frame);
      handle.removeEventListener('pointermove', move);
      row.classList.remove('dragging');
      for (const other of rows) other.style.transform = '';
      if (event.type === 'pointerup') place(from, to);
    };
    const move = (event) => { pointerY = event.clientY; };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', finish, { once: true });
    handle.addEventListener('pointercancel', finish, { once: true });
    frame = requestAnimationFrame(update);
  }
  return box;
}

/** Every category at once, or just those in `list`. Resolves with the id of the one picked. */
export const pickCategory = ({ type = 'expense', chosen, list = categoriesOf(type) } = {}) => openSheet({
  label: 'Choose a category',
  content: (close) => [
    h('h2', { class: 'sheet-title' }, 'Which category?'),
    h('div', { class: 'choice-grid' },
      list.map((c) => categoryTile(c, c.id === chosen, () => close(c.id))),
      otherTile('plus', 'New', async () => {
        const id = await openCategory({ type });
        if (id) close(id);
      })),
  ],
});

/** Adds or changes a category. Resolves with its id, or undefined if closed without saving. */
export function openCategory({ category: existing, type = 'expense' } = {}) {
  const draft = existing
    ? { ...existing }
    : { type, name: '', icon: 'heart', hue: type === 'income' ? 'mint' : 'pink' };

  return openSheet({
    label: existing ? 'Edit category' : 'New category',
    content(close) {
      const saveButton = h('button', { class: 'button save', onclick: save });
      const preview = h('div', {});
      const name = h('input', {
        class: 'field', type: 'text', maxlength: 24, placeholder: 'Category name', 'aria-label': 'Category name',
        autocomplete: 'off', autocapitalize: 'sentences', enterkeyhint: 'done', value: draft.name,
        oninput: () => { draft.name = name.value; sync(); },
        onkeydown: (event) => { if (event.key === 'Enter') name.blur(); },
      });
      const choose = (field, value) => { draft[field] = value; sync(); };
      const icons = h('div', { class: 'icon-grid', role: 'group', 'aria-label': 'Picture' }, Object.keys(CATEGORY_ICONS).map((key) =>
        h('button', { class: 'icon-choice', 'data-icon': key, 'aria-label': key, onclick: () => choose('icon', key) }, icon(key))));
      const hues = h('div', { class: 'hue-grid', role: 'group', 'aria-label': 'Colour' }, Object.entries(HUES).map(([key, label]) =>
        h('button', { class: 'hue-choice', 'data-value': key, 'aria-label': label, onclick: () => choose('hue', key) }, block('check', key, 'small'))));

      function sync() {
        preview.replaceChildren(categoryBlock(draft, 'large'));
        for (const b of icons.children) b.setAttribute('aria-pressed', String(b.dataset.icon === draft.icon));
        for (const b of hues.children) b.setAttribute('aria-pressed', String(b.dataset.value === draft.hue));
        const named = draft.name.trim();
        saveButton.disabled = !named;
        saveButton.textContent = named ? (existing ? 'Save changes' : 'Add category') : 'Give it a name';
      }

      async function save() {
        const label = draft.name.trim();
        if (!label) return;
        const id = existing?.id ?? newId();
        const order = existing?.order ?? Math.max(-1, ...categoriesOf(draft.type).map((c) => c.order)) + 1;
        if (await attempt(() => commit([put('categories', { ...draft, id, order, name: label })]))) close(id);
      }

      async function remove() {
        const target = await askWhereTo(existing);
        if (!target || !await attempt(() => removeCategory(existing.id, target))) return;
        await close();
        toast(`${existing.name} deleted`);
        if (route()[0] === 'category') goBack('insights');
      }

      sync();
      const isFallback = Object.values(FALLBACK).includes(existing?.id);
      return h('div', { class: 'form' },
        h('h2', { class: 'sheet-title' }, existing ? 'Edit category' : 'New category'),
        h('div', { class: 'name-line' }, preview, name),
        hues, icons, saveButton,
        existing && (isFallback
          ? h('p', { class: 'hint' }, 'This one can’t be deleted. It’s where entries go when their own category is removed.')
          : h('button', { class: 'button quiet danger-text', onclick: remove }, 'Delete this category')));
    },
  });
}

/** Entries are never deleted along with their category, so ask where they should go. */
async function askWhereTo(c) {
  const count = entries().filter((e) => e.categoryId === c.id).length + repeats().filter((r) => r.categoryId === c.id).length;
  if (!count) {
    const sure = await confirmSheet({
      title: `Delete ${c.name}?`, body: 'Nothing is filed under it.', action: 'Delete category', danger: true,
    });
    return sure && FALLBACK[c.type];
  }
  return openSheet({
    label: `Delete ${c.name}`,
    content(close) {
      const label = h('span', {});
      const select = nativePicker('select', { 'aria-label': 'Move entries to', value: FALLBACK[c.type], onchange: () => sync() },
        categoriesOf(c.type).filter((other) => other.id !== c.id).map((other) => h('option', { value: other.id }, other.name)));
      const sync = () => { label.textContent = select.selectedOptions[0].textContent; };
      sync();
      return [
        h('h2', { class: 'sheet-title' }, `Delete ${c.name}?`),
        h('p', { class: 'sheet-text' }, `${count === 1 ? 'One entry is' : `${count} entries are`} filed under it. Where should ${count === 1 ? 'it' : 'they'} go?`),
        h('div', { class: 'chip wide' }, label, icon('down', 18), select),
        h('div', { class: 'sheet-actions' },
          h('button', { class: 'button danger', onclick: () => close(select.value) }, 'Move and delete'),
          h('button', { class: 'button quiet', onclick: () => close() }, 'Cancel')),
      ];
    },
  });
}
