// Cloud storage: connecting to the Cloudflare database, who's signed in, and how it's going.

import { attempt, confirmSheet, h, openSheet, toast } from '../dom.js';
import { changeSignIn, checkCloud, cloudIcon, cloudState, PROBLEMS, removePerson, signOut, sync } from '../cloud.js';
import { actionRow, block, heading, innerBar, page, stage } from '../components.js';
import { ago } from '../dates.js';
import { DEVICE, isDemo } from '../platform.js';
import { entries } from '../store.js';
import { form, invitationForm, nameField, newPassword, openSignIn, setUpForm, signInBox } from './signin.js';
import { go } from '../ui.js';

const step = (...text) => h('li', {}, h('span', {}, text));
const code = (text) => h('code', {}, text);

const card = (picture, hue, title, ...children) => h('div', { class: 'cloud-card' },
  h('div', { class: 'cloud-state' }, block(picture, hue), h('strong', {}, title)), children);

export function cloudView() {
  const bar = stage(innerBar('Cloud storage', { fallback: 'settings' }));
  if (isDemo) {
    return [bar, page(card('cloud', 'slate', 'Not for sample records',
      h('p', {}, 'These are made up, so they aren’t saved anywhere. Start your own to use cloud storage.')))];
  }
  if (cloudState().on) return [bar, page(connected())];
  const box = h('div', { class: 'cloud-card' }, h('p', {}, 'Checking your Cloudflare setup…'));
  checkCloud().then((answer) => { if (!cloudState().on) box.replaceWith(disconnected(answer)); });
  return [bar, page(box)];
}

/* ---- Signed in ------------------------------------------------------------------------------- */

function connected() {
  const state = cloudState();
  const { me } = state;
  const title = state.busy ? 'Syncing…'
    : state.problem ? 'Needs attention'
      : state.offline ? 'Waiting for a connection'
        : state.waiting ? 'Changes on their way' : 'Everything is saved';
  const refused = state.problem === 'password'; // changed on another device, or removed by the owner
  const details = state.problem ? `${PROBLEMS[state.problem] ?? PROBLEMS.server}${refused && me && !me.owner ? ' Otherwise, ask whoever invited you.' : ''}`
    : state.offline ? 'Cairn works as usual offline and will catch up by itself.'
      : `Last synced ${ago(state.syncedAt)}.`;
  return [
    card(cloudIcon(state), state.problem || state.offline ? 'amber' : 'mint', title,
      h('p', {}, details, state.waiting > 0 && ` ${counted(state.waiting)} waiting to go up.`),
      refused
        ? h('button', { class: 'button', onclick: () => openSignIn({ title: 'Sign in again', text: 'Your records are safe on this device in the meantime.', name: me?.name }) }, 'Sign in again')
        : h('button', { class: 'button', disabled: state.busy, onclick: () => sync() }, 'Sync now')),
    h('section', {},
      heading(me && !refused ? `Signed in as ${me.name}` : 'Your sign-in'),
      h('div', { class: 'card' },
        me && !state.problem && actionRow('Change your name or password', null, () => openChange(me)),
        actionRow('Sign out', null, leave),
        me && !me.owner && !state.problem && actionRow('Delete your records from the database', null, () => removeMe(me), true))),
  ];
}

const counted = (n) => `${n} ${n === 1 ? 'change is' : 'changes are'}`;

const openChange = (me) => openSheet({
  label: 'Your name and password',
  content(close) {
    const name = nameField('Your name', { autocomplete: 'username', value: me.name });
    const password = newPassword('New password, if you want one');
    const wanted = () => name.value.trim();
    const sure = () => (password.value ? password.gap() : wanted() === me.name ? 'Nothing to save yet' : null);
    return [
      h('h2', { class: 'sheet-title' }, 'Your name and password'),
      h('p', { class: 'sheet-text' }, 'You sign in with these. After a new password, your other devices will ask for it.'),
      h('div', { class: 'sheet-actions' }, form({
        fields: [name, password.fields],
        gap: () => (wanted() ? sure() : 'Enter your name'),
        action: 'Save',
        work: () => changeSignIn(wanted(), password.value),
        done: () => { close(); toast('Saved'); },
      })),
    ];
  },
});

/** Signing out clears this phone unless asked not to, so the next person starts with nothing. */
async function leave() {
  if (cloudState().waiting) await sync();
  const { waiting } = cloudState();
  const choice = await openSheet({
    label: 'Sign out',
    content: (close) => [
      h('h2', { class: 'sheet-title' }, 'Sign out?'),
      h('p', { class: 'sheet-text' }, waiting
        ? `${counted(waiting)} still waiting to reach your database. Clearing this ${DEVICE} would lose ${waiting === 1 ? 'it' : 'them'}.`
        : 'Your records stay in the database, ready for when you sign in again.'),
      h('div', { class: 'sheet-actions' },
        h('button', { class: waiting ? 'button danger' : 'button', onclick: () => close('clear') }, `Sign out and clear this ${DEVICE}`),
        h('button', { class: 'button quiet', onclick: () => close('keep') }, 'Sign out but keep a copy here'),
        h('button', { class: 'button quiet', onclick: () => close() }, 'Cancel')),
    ],
  });
  if (!choice || !await attempt(() => signOut({ clear: choice === 'clear' }), 'That didn’t work. You’re still signed in.')) return;
  if (choice === 'clear') location.replace('./'); // so nothing is left in memory either
  else toast('Signed out');
}

async function removeMe(me) {
  const sure = await confirmSheet({
    title: 'Delete your records from the database?',
    body: `This removes everything you’ve saved there, along with your name, and can’t be undone. The copy on this ${DEVICE} stays.`,
    action: 'Delete them',
    danger: true,
  });
  if (!sure) return;
  const worked = await attempt(async () => {
    await removePerson(me.id);
    await signOut();
  }, 'Those couldn’t be deleted just now. Please try again.');
  if (worked) toast('Deleted from the database');
}

/* ---- Not signed in ------------------------------------------------------------------------------ */

function disconnected({ found, name }) {
  if (found === 'new') {
    return card('cloud', 'sky', 'Your database is ready',
      h('p', {}, `Choose a name and a password. Cairn will copy your ${entries().length ? 'records' : 'setup'} to the database and keep it up to date. Sign in with them on your other devices.`),
      setUpForm());
  }
  if (found === 'existing') {
    return card('cloud', 'sky', 'Sign in', h('p', {}, 'Your records will come down to this device.'), signInBox({ name }));
  }
  if (found === 'offline') {
    return card('cloudoff', 'amber', 'No connection', h('p', {}, 'Connect to the internet to set this up.'),
      h('button', { class: 'button', onclick: () => go('cloud', { replace: true }) }, 'Try again'));
  }
  if (found === 'database') {
    return card('cloud', 'amber', 'One step left: connect a database',
      h('p', {}, 'Do this once at dash.cloudflare.com, on any computer.'),
      h('ol', { class: 'steps' },
        step('Open ', h('b', {}, 'D1 SQL database'), ' and choose ', h('b', {}, 'Create Database'), '. Any name works, such as ', code('cairn'), '.'),
        step('Go to ', h('b', {}, 'Workers & Pages'), ' and open this project.'),
        step('Choose ', h('b', {}, 'Settings'), ', ', h('b', {}, 'Bindings'), ', ', h('b', {}, 'Add'), ', then ', h('b', {}, 'D1 database bindings'), '.'),
        step('Set the variable name to ', code('DB'), ' in capitals, and pick your database.'),
        step('Deploy Cairn again so the change takes effect. Then come back here.')));
  }
  return card('cloudoff', 'amber', 'This address can’t save to the cloud',
    h('p', {}, 'Cairn is running from a plain web host. Put it on Cloudflare Pages with the files in the README to store your records in a database.'));
}

/** Where an invitation's link leads for someone who already uses Cairn on this device. */
export function joinView(invitation) {
  const { on, me } = cloudState();
  return [
    stage(innerBar('Invitation', { fallback: '' })),
    page(on
      ? card('people', 'amber', `You’re signed in${me ? ` as ${me.name}` : ''}`,
        h('p', {}, 'Sign out before using an invitation.'),
        h('button', { class: 'button', onclick: () => go('cloud', { replace: true }) }, 'Open Cloud storage'))
      : card('people', 'sky', 'You’re invited',
        invitationForm({ code: invitation, done: () => go('', { replace: true }) }))),
  ];
}
