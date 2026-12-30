// Search across every entry by note, category, account or amount.

import { h } from '../dom.js';
import { dayGroups, empty, innerBar, stage } from '../components.js';
import { money, toNumber } from '../money.js';
import { account, category, entries, totals, usesAccounts } from '../store.js';

let query = ''; // kept so that coming back from an entry shows the same results

export function searchView() {
  const results = h('div', { class: 'page-inner' });
  const accounts = usesAccounts();
  let searchable; // what each entry can be found by, gathered for the first search and kept for the rest
  const input = h('input', {
    class: 'field', type: 'search', placeholder: accounts ? 'Note, category, account or amount' : 'Note, category or amount', 'aria-label': 'Search entries',
    autocomplete: 'off', enterkeyhint: 'search', value: query, 'data-key': 'search',
    oninput: () => { query = input.value; update(); },
    onkeydown: (event) => { if (event.key === 'Enter') input.blur(); },
  });

  function update() {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) {
      results.replaceChildren(empty('Find any entry', 'Try a shop, a category, or an amount like 12.50.'));
      return;
    }
    searchable ??= entries().map((e) => ({
      entry: e,
      text: [e.note, category(e.categoryId)?.name, ...(accounts ? [account(e.accountId)?.name, account(e.toAccountId)?.name] : [])]
        .filter(Boolean).join(' ').toLowerCase(),
      amount: toNumber(e.units).toFixed(2),
    }));
    const found = searchable
      .filter(({ text, amount }) => words.every((word) => text.includes(word) || amount.startsWith(word.replaceAll(',', ''))))
      .map(({ entry }) => entry);
    const { spent, received } = totals(found);
    results.replaceChildren(...(found.length
      ? [h('p', { class: 'hint', role: 'status' },
        [`${found.length} ${found.length === 1 ? 'entry' : 'entries'}`, spent > 0 && `${money(spent)} spent`, received > 0 && `${money(received)} received`]
          .filter(Boolean).join(' · ')),
      dayGroups(found)]
      : [empty('No matches', 'Check the spelling, or try fewer words.')]));
  }

  update();
  if (!query) requestAnimationFrame(() => input.focus());
  return [stage(innerBar('Search', { fallback: '' }), input), h('div', { class: 'page' }, results)];
}
