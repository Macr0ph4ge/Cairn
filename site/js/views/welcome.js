// The first screens: installing on iPhone, then starting fresh, signing in or joining.

import { attempt, h, toast } from '../dom.js';
import { icon } from '../icons.js';
import { checkCloud, cloudState } from '../cloud.js';
import { nativePicker } from '../components.js';
import { guessCurrency, starterAccounts, starterCategories, starterSettings } from '../defaults.js';
import { currencyChoices, setCurrency } from '../money.js';
import { protectStorage } from '../platform.js';
import { replaceEverything } from '../store.js';
import { go, refresh } from '../ui.js';
import { pack } from '../wall.js';
import { invitationForm, openSignIn, prettyCode } from './signin.js';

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

/** Safari and the installed app keep separate records, so installing has to come first. An
    invitation can't follow someone from one to the other, so they need to take its code along. */
export const installView = (skip, code) => scene(
  h('h1', {}, 'Put Cairn on your Home Screen'),
  h('p', {}, 'It opens full screen and works offline. Safari can clear a website’s data after a week away, but leaves installed apps alone.'),
  h('ol', { class: 'steps' },
    h('li', {}, h('span', {}, 'Tap ', h('b', {}, 'Share'), icon('share', 20), '. If you can’t see it, look in the menu beside the address.')),
    h('li', {}, h('span', {}, 'Scroll down and tap ', h('b', {}, 'Add to Home Screen'), icon('addhome', 20), '.')),
    h('li', {}, h('span', {}, 'Leave ', h('b', {}, 'Open as Web App'), ' on, then tap ', h('b', {}, 'Add'), '.')),
    h('li', {}, h('span', {}, 'Open Cairn from its new icon', code ? [', tap ', h('b', {}, 'Sign in'), ' and use this invitation code:'] : '.'))),
  code && h('button', { class: 'code', 'aria-label': `Copy the code ${prettyCode(code)}`, onclick: () => copy(prettyCode(code)) }, prettyCode(code), icon('copy', 20)),
  h('button', { class: 'button quiet', onclick: skip }, 'Use it in the browser instead'));

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied');
  } catch {
    toast('That couldn’t be copied, so please write it down.');
  }
}

/** Someone who followed an invitation's link, before they've joined. */
const joinScene = (code) => scene(
  h('h1', {}, 'You’re invited to Cairn'),
  invitationForm({ code, done: () => go('', { replace: true }) }),
  h('button', { class: 'button quiet', onclick: () => go('', { replace: true }) }, 'Not now'));

export function setupView(code) {
  const { me } = cloudState();
  if (code && !me) return joinScene(code);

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

  const picker = h('div', { class: 'chip wide' }, h('span', {}, 'Currency'), label, icon('down', 18), select);
  const startButton = h('button', { class: 'button', onclick: start }, 'Start');
  if (me) { // they've just joined, so there's nothing in the database for them yet
    return scene(h('h1', {}, `Welcome, ${me.name}`), h('p', {}, 'Choose your currency and you’re ready to go.'), picker, startButton);
  }

  // Only offer signing in when there's a database here that somebody already uses.
  let suggested;
  const signIn = h('button', { class: 'button quiet', hidden: true, onclick: async () => {
    await openSignIn({ title: 'Sign in', text: 'Your records will come down to this device.', name: suggested });
    refresh(); // they may have nothing there yet, and then nothing else would redraw this
  } }, 'Sign in');
  checkCloud().then(({ found, name }) => {
    suggested = name;
    signIn.hidden = found !== 'existing';
  });

  return scene(
    h('h1', {}, 'See your month fill up'),
    h('p', {}, 'Everything you spend becomes a block on the wall. The space left at the top is what’s left to spend.'),
    picker,
    startButton,
    signIn,
    h('a', { class: 'button quiet', href: '?demo' }, 'Look around with sample records'));
}
