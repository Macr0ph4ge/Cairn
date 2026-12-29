// Settings, themes, backups and the list of repeats.

import { attempt, confirmSheet, h, toast } from '../dom.js';
import { icon } from '../icons.js';
import { BackupError, makeBackup, readBackup, saveFile, toCsv } from '../backup.js';
import { cloudIcon, cloudState, leaveCloud } from '../cloud.js';
import { block, categoryBlock, empty, heading, innerBar, nativePicker, page, segmented, stage } from '../components.js';
import { ago, dayInText, today } from '../dates.js';
import { THEMES } from '../defaults.js';
import { currencyChoices, money } from '../money.js';
import { DEVICE, protectStorage } from '../platform.js';
import { EVERY } from '../repeats.js';
import {
  account, addNewStarters, category, cloudLogin, device, entries, postDue, repeats, replaceEverything, saveDevice, saveSettings, settings, unsavedCount,
} from '../store.js';
import { ui } from '../ui.js';
import { openEntry } from './entry.js';

const APPEARANCES = { auto: 'Automatic', light: 'Light', dark: 'Dark' };
const WEEK_STARTS = { 1: 'Monday', 0: 'Sunday', 6: 'Saturday' };
const ordinal = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
const counted = (n) => `${n} ${n === 1 ? 'entry' : 'entries'}`;

export function settingsView() {
  const config = settings();
  const cloud = cloudState();
  const link = (picture, hue, label, detail, href) => h('a', { class: 'row plain pictured', href },
    block(picture, hue, 'small'), h('span', { class: 'row-title' }, label), h('span', { class: 'row-value' }, detail), icon('right', 18));
  const action = (label, detail, onclick, danger) => h('button', { class: 'row plain', onclick },
    h('span', { class: 'row-text' }, h('span', { class: danger ? 'row-title danger-text' : 'row-title' }, label), detail && h('span', { class: 'row-detail' }, detail)));
  const choice = (label, value, options, onpick) => {
    const select = nativePicker('select', { 'aria-label': label, value, onchange: () => onpick(select.value) },
      options.map(([key, name]) => h('option', { value: key }, name)));
    return h('div', { class: 'row plain' }, h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, label)),
      h('span', { class: 'row-value' }, select.selectedOptions[0]?.textContent), icon('down', 18), select);
  };

  const protection = h('span', { class: 'row-detail' }, 'Checking…');
  protectStorage().then((safe) => {
    protection.textContent = safe
      ? `Protected: ${DEVICE} won’t clear them to free up space.`
      : 'Not protected yet. Open Cairn from its Home Screen icon to fix that.';
  });

  return [
    stage(innerBar('Settings', { fallback: '' })),
    page(
      h('section', {},
        heading('Theme'),
        h('div', { class: 'themes' }, Object.entries(THEMES).map(([key, name]) =>
          h('button', {
            class: 'theme-choice', 'aria-pressed': String(key === device().theme), 'data-key': `theme:${key}`,
            onclick: () => attempt(() => saveDevice({ theme: key })),
          }, h('span', { class: 'swatch', 'data-theme': key },
            h('span', { class: 'mini-wall' }, ['lilac', 'coral', 'lime', 'pink'].map((hue) => h('i', { 'data-hue': hue })))), name))),
        segmented('Appearance', APPEARANCES, device().appearance, (appearance) => attempt(() => saveDevice({ appearance })))),

      h('div', { class: 'card' },
        link(cloudIcon(cloud), cloud.problem ? 'amber' : 'sky', 'Cloud storage', !cloud.on ? 'Off' : cloud.problem ? 'Needs attention' : cloud.waiting ? 'Waiting' : 'On', '#/cloud'),
        link('file', 'mint', 'Bring in old records', null, '#/import'),
        link('tag', 'pink', 'Categories', null, '#/categories'),
        link('repeat', 'lilac', 'Repeats', repeats().length ? String(repeats().length) : 'None', '#/repeats')),

      h('section', {},
        heading('Preferences'),
        h('div', { class: 'card' },
          choice('Currency', config.currency, currencyChoices().map(({ code, name }) => [code, `${name} (${code})`]), async (currency) => {
            const sure = !entries().length || await confirmSheet({
              title: `Switch to ${currency}?`,
              body: 'Your amounts keep the same numbers and only the symbol changes. Nothing is converted.',
              action: 'Switch currency',
            });
            await attempt(() => saveSettings({ currency: sure ? currency : config.currency }));
          }),
          choice('Month starts on', config.monthStart, Array.from({ length: 28 }, (_, i) => [i + 1, `The ${ordinal(i + 1)}`]), (v) => {
            ui.month = null;
            ui.day = null;
            attempt(() => saveSettings({ monthStart: Number(v) }));
          }),
          choice('Week starts on', config.weekStart, Object.entries(WEEK_STARTS), (v) => attempt(() => saveSettings({ weekStart: Number(v) }))))),

      h('section', {},
        heading('Your records'),
        h('div', { class: 'card' },
          h('div', { class: 'row plain' }, h('span', { class: 'row-text' },
            h('span', { class: 'row-title' }, `${counted(entries().length)} on this ${DEVICE}`), protection)),
          action('Save a backup file', backupAge(), saveBackup),
          action('Restore from a backup file', 'Replaces what’s here with the backup', restoreBackup),
          action('Export for a spreadsheet', 'A CSV file for Excel, Numbers or Sheets', async () => {
            if (!entries().length) return toast('There’s nothing to export yet.');
            await attempt(() => saveFile(`cairn-entries-${today()}.csv`, toCsv(), 'text/csv'), 'The file couldn’t be created.');
          }),
          action(`Erase this ${DEVICE}’s copy`, null, eraseAll, true)))),
  ];
}

function backupAge() {
  const { backedUpAt } = device();
  if (!backedUpAt) return entries().length && !cloudLogin() ? `Never. Your records are only on this ${DEVICE}.` : 'Never';
  const changes = unsavedCount();
  return `Last saved ${ago(backedUpAt)}${changes ? `, ${counted(changes)} changed since` : ''}`;
}

async function saveBackup() {
  const at = Date.now();
  let kept = false;
  const worked = await attempt(async () => {
    kept = await saveFile(`cairn-backup-${today()}.json`, makeBackup(), 'application/json');
  }, 'The backup couldn’t be created. Please try again.');
  if (!worked || !kept) return;
  if (await attempt(() => saveDevice({ backedUpAt: at }))) toast('Backup saved');
}

/** Opens the file picker. It has to be in the page, or iOS can lose track of it. */
export function pickFile(accept, use) {
  const input = h('input', { type: 'file', accept, hidden: true, oncancel: () => input.remove(), onchange: () => {
    const file = input.files[0];
    input.remove();
    if (file) use(file);
  } });
  document.body.append(input);
  input.click();
}

const restoreBackup = () => pickFile('.json,application/json', async (file) => {
  let backup;
  try {
    backup = readBackup(await file.text());
  } catch (error) {
    toast(error instanceof BackupError ? error.message : 'That file couldn’t be read.');
    return;
  }
  const count = backup.data.entries.length;
  const here = entries().length;
  const sure = await confirmSheet({
    title: 'Restore this backup?',
    body: `It was saved on ${new Date(backup.savedAt).toLocaleDateString()} and has ${counted(count)}. `
      + (here ? `The ${here} on this ${DEVICE}${cloudLogin() ? ' and in your database' : ''} will be replaced.` : '')
      + (backup.skipped ? ` ${backup.skipped} damaged ${backup.skipped === 1 ? 'entry' : 'entries'} will be left out.` : ''),
    action: 'Restore',
    danger: here > 0,
  });
  if (!sure) return;
  ui.month = null;
  ui.day = null;
  if (await attempt(async () => {
    await replaceEverything(backup.data);
    if (!cloudLogin()) await addNewStarters(); // the backup may be older than some of them
    await postDue();
  }, 'The backup couldn’t be restored. Your records haven’t changed.')) {
    toast(`Restored ${counted(count)}`);
  }
});

async function eraseAll() {
  const inCloud = Boolean(cloudLogin());
  const sure = await confirmSheet({
    title: `Erase this ${DEVICE}’s copy?`,
    body: `This removes ${counted(entries().length)} and all your accounts, budgets and categories from this ${DEVICE}. ${inCloud
      ? 'The copy in your Cloudflare database stays, and you can sign in to it again.'
      : `It can’t be undone${device().backedUpAt ? '' : ', and you have no backup'}.`}`,
    action: 'Erase',
    danger: true,
    cancel: 'Keep my records',
  });
  if (!sure) return;
  await attempt(async () => {
    history.replaceState({ depth: 0 }, '', '#/');
    await leaveCloud(); // first, so that erasing here is never passed on to the database
    await replaceEverything({});
  });
}

export function repeatsView() {
  const list = repeats();
  return [
    stage(innerBar('Repeats', { fallback: 'settings' })),
    page(list.length
      ? h('div', { class: 'card' }, list.map((rule) => {
        const c = category(rule.categoryId);
        return h('button', { class: 'row', onclick: () => openEntry({ rule }) },
          rule.type === 'transfer' ? block('swap', 'slate') : categoryBlock(c),
          h('span', { class: 'row-text' },
            h('span', { class: 'row-title' }, rule.note || c?.name || 'Moved money'),
            h('span', { class: 'row-detail' }, `Next ${dayInText(rule.next)}`),
            h('span', { class: 'row-detail' }, `${EVERY[rule.every]} · ${account(rule.accountId)?.name}`)),
          h('span', { class: 'row-amount', 'data-tone': rule.type === 'income' ? 'good' : null },
            money(rule.type === 'expense' ? -rule.units : rule.units, { symbol: false, sign: rule.type === 'transfer' ? 'none' : 'both' })));
      }))
      : empty('Nothing repeats yet', 'When you add an entry, tap Repeat to have Cairn add it again every week, month or year.')),
  ];
}

