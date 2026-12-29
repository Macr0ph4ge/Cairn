// The first screens: installing on iPhone, then starting fresh or signing in.

import { attempt, h, openSheet } from '../dom.js';
import { icon } from '../icons.js';
import { checkCloud } from '../cloud.js';
import { nativePicker } from '../components.js';
import { guessCurrency, starterAccounts, starterCategories, starterSettings } from '../defaults.js';
import { currencyChoices, setCurrency } from '../money.js';
import { protectStorage } from '../platform.js';
import { replaceEverything } from '../store.js';
import { pack } from '../wall.js';
import { passwordForm } from './cloud.js';

/** A wall with no words on it, only for show. */
function picture() {
  const blocks = [['lilac', 'home', 30], ['coral', 'cutlery', 19], ['lime', 'basket', 16], ['pink', 'bag', 12], ['sky', 'bus', 8], ['amber', 'cup', 7], ['mint', 'ticket', 5]];
  const spots = pack(blocks.map(([, , size]) => size), 400, 260);
  const percent = (n) => `${n * 100}%`;
  return h('div', { class: 'wall fresh', 'aria-hidden': 'true' },
    h('div', { class: 'pile', style: { '--rise': '82%' } }, blocks.map(([hue, name], i) => h('span', {
      class: 'brick', 'data-hue': hue,
      style: { left: percent(spots[i].x), top: percent(spots[i].y), width: percent(spots[i].w), height: percent(spots[i].h), '--delay': `${i * 70}ms` },
    }, h('span', { class: 'brick-face' }, icon(name, 28))))));
}

const scene = (...children) => h('main', { class: 'welcome' }, picture(), h('div', { class: 'welcome-body' }, children));

/** Safari and the installed app keep separate records, so installing has to come first. */
export const installView = (skip) => scene(
  h('h1', {}, 'Put Cairn on your Home Screen'),
  h('p', {}, 'It opens full screen and works offline. Safari can clear a website’s data after a week away, but leaves installed apps alone.'),
  h('ol', { class: 'steps' },
    h('li', {}, h('span', {}, 'Tap ', h('b', {}, 'Share'), icon('share', 20), '. If you can’t see it, look in the menu beside the address.')),
    h('li', {}, h('span', {}, 'Scroll down and tap ', h('b', {}, 'Add to Home Screen'), icon('addhome', 20), '.')),
    h('li', {}, h('span', {}, 'Leave ', h('b', {}, 'Open as Web App'), ' on, then tap ', h('b', {}, 'Add'), '.')),
    h('li', {}, h('span', {}, 'Open Cairn from its new icon.'))),
  h('button', { class: 'button quiet', onclick: skip }, 'Use it in the browser instead'));

export function setupView() {
  let currency = guessCurrency();
  const choices = currencyChoices();
  const label = h('strong', {});
  const select = nativePicker('select', { 'aria-label': 'Currency', value: currency, onchange: () => { currency = select.value; sync(); } },
    choices.map(({ code, name }) => h('option', { value: code }, `${name} (${code})`)));
  const sync = () => { label.textContent = choices.find((c) => c.code === currency).name; };
  sync();

  const start = () => attempt(async () => {
    setCurrency(currency);
    await protectStorage();
    await replaceEverything({
      settings: [starterSettings(currency)], accounts: starterAccounts(), categories: starterCategories(),
    });
  }, 'Cairn couldn’t save to this device. Check that you aren’t in a private window.');

  // Only offer signing in when there's a database here that already has a password.
  const signIn = h('button', { class: 'button quiet', hidden: true, onclick: () => openSheet({
    label: 'Sign in',
    content: (close) => [
      h('h2', { class: 'sheet-title' }, 'Welcome back'),
      h('p', { class: 'sheet-text' }, 'Sign in and your records will come down to this device.'),
      h('div', { class: 'sheet-actions' }, passwordForm('existing', close)),
    ],
  }) }, 'I already have records in the cloud');
  checkCloud().then((found) => { signIn.hidden = found !== 'existing'; });

  return scene(
    h('h1', {}, 'See your month fill up'),
    h('p', {}, 'Everything you spend becomes a block on the wall. The space left at the top is what’s left to spend.'),
    h('div', { class: 'chip wide' }, h('span', {}, 'Currency'), label, icon('down', 18), select),
    h('button', { class: 'button', onclick: start }, 'Start'),
    signIn,
    h('a', { class: 'button quiet', href: '?demo' }, 'Look around with sample records'));
}
