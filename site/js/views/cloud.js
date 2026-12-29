// Cloud storage: connecting to your own Cloudflare database, and how that's going.

import { attempt, confirmSheet, h, toast } from '../dom.js';
import { icon } from '../icons.js';
import { checkCloud, cloudIcon, cloudState, joinCloud, leaveCloud, PROBLEMS, startCloud, sync } from '../cloud.js';
import { block, innerBar, page, stage } from '../components.js';
import { ago } from '../dates.js';
import { DEVICE } from '../platform.js';
import { entries } from '../store.js';

const SHORTEST = 12;
const step = (...text) => h('li', {}, h('span', {}, text));
const code = (text) => h('code', {}, text);

export function cloudView() {
  const body = h('div', {});
  if (cloudState().on) body.append(connected());
  else {
    body.append(h('div', { class: 'cloud-card' }, h('p', {}, 'Checking your Cloudflare setup…')));
    checkCloud().then((found) => { if (!cloudState().on) body.replaceChildren(disconnected(found)); });
  }
  return [stage(innerBar('Cloud storage', { fallback: 'settings' })), page(body)];
}

const card = (picture, hue, title, ...children) => h('div', { class: 'cloud-card' },
  h('div', { class: 'cloud-state' }, block(picture, hue), h('strong', {}, title)), children);

function connected() {
  const state = cloudState();
  const title = state.busy ? 'Syncing…'
    : state.problem ? 'Needs attention'
      : state.offline ? 'Waiting for a connection'
        : state.waiting ? 'Changes on their way' : 'Everything is saved';
  const details = state.problem ? PROBLEMS[state.problem] ?? PROBLEMS.server
    : state.offline ? 'Cairn works as usual offline and will catch up by itself.'
      : `Last synced ${ago(state.syncedAt)}.`;
  return card(cloudIcon(state), state.problem || state.offline ? 'amber' : 'mint', title,
    h('p', {}, details, state.waiting > 0 && ` ${state.waiting} ${state.waiting === 1 ? 'change is' : 'changes are'} waiting to go up.`),
    state.problem === 'password'
      ? signInAgain()
      : h('button', { class: 'button', disabled: state.busy, onclick: () => sync() }, 'Sync now'),
    h('button', { class: 'button quiet', onclick: disconnect }, `Stop syncing this ${DEVICE}`));
}

/** After a password reset in Cloudflare there's none to type, so ask for a new one instead. */
function signInAgain() {
  const box = h('div', {}, passwordForm('existing'));
  checkCloud().then((found) => { if (found === 'new') box.replaceChildren(passwordForm('new')); });
  return box;
}

function disconnected(found) {
  if (found === 'new') {
    return card('cloud', 'sky', 'Your database is ready',
      h('p', {}, `Choose a password. Cairn will copy your ${entries().length ? 'records' : 'setup'} to the database and keep it up to date. Use the same password to sign in on another device.`),
      passwordForm('new'));
  }
  if (found === 'existing') {
    return card('cloud', 'sky', 'Sign in to your database',
      h('p', {}, 'Your records will come down to this device, and anything only on this device will go up.'), passwordForm('existing'));
  }
  if (found === 'offline') {
    return card('cloudoff', 'amber', 'No connection', h('p', {}, 'Connect to the internet to set this up.'),
      h('button', { class: 'button', onclick: () => dispatchEvent(new HashChangeEvent('hashchange')) }, 'Try again'));
  }
  if (found === 'database') {
    return card('cloud', 'amber', 'One step left: connect a database',
      h('p', {}, 'Do this once at dash.cloudflare.com, on any computer.'),
      h('ol', { class: 'steps' },
        step('Open ', h('b', {}, 'D1 SQL database'), ' and choose ', h('b', {}, 'Create Database'), '. Any name works, such as ', code('cairn'), '.'),
        step('Go to ', h('b', {}, 'Workers & Pages'), ' and open this project.'),
        step('Choose ', h('b', {}, 'Settings'), ', ', h('b', {}, 'Bindings'), ', ', h('b', {}, 'Add'), ', then ', h('b', {}, 'D1 database bindings'), '.'),
        step('Set the variable name to ', code('DB'), ' in capitals, and pick your database.'),
        step('Upload Cairn again with ', h('b', {}, 'Create a new deployment'), '. Then come back here.')));
  }
  return card('cloudoff', 'amber', 'This address can’t save to the cloud',
    h('p', {}, 'Cairn is running from a plain web host. Put it on Cloudflare Pages with the files in the README to store your records in a database.'));
}

/** kind: 'new' to set a password, 'existing' to sign in with one. */
export function passwordForm(kind, done = () => {}) {
  const isNew = kind === 'new';
  const field = (label, autocomplete) => h('input', {
    class: 'field', type: 'password', placeholder: label, 'aria-label': label, autocomplete, enterkeyhint: 'go', oninput: () => check(),
  });
  const first = field(isNew ? 'New password' : 'Password', isNew ? 'new-password' : 'current-password');
  const second = isNew && field('The same again', 'new-password');
  const button = h('button', { class: 'button', type: 'submit' });
  const say = h('p', { class: 'hint', role: 'status' });
  let working = false;

  function check() {
    const gap = isNew && first.value.length < SHORTEST ? `Use at least ${SHORTEST} characters`
      : isNew && first.value !== second.value ? 'Type it twice to be sure'
        : !first.value ? 'Enter your password' : null;
    button.disabled = working || Boolean(gap);
    button.textContent = working ? 'Connecting…' : gap ?? (isNew ? 'Turn on cloud storage' : 'Sign in');
  }

  async function submit(event) {
    event.preventDefault();
    if (button.disabled) return;
    working = true;
    say.textContent = '';
    check();
    try {
      await (isNew ? startCloud : joinCloud)(first.value);
      toast('Cloud storage is on');
      done();
    } catch (error) {
      if (!error.code) console.error(error);
      say.textContent = {
        password: 'That password isn’t right.',
        taken: 'A password has already been set for this database. Go back and sign in with it.',
        offline: 'There’s no connection right now.',
      }[error.code] ?? 'Cloudflare couldn’t do that just now. Please try again.';
      working = false;
      check();
    }
  }
  check();
  return h('form', { class: 'form', onsubmit: submit },
    // Lets iPhone offer to save the password and fill it in on your next device.
    h('input', { type: 'text', autocomplete: 'username', value: 'cairn', hidden: true, 'aria-hidden': 'true', tabindex: '-1' }),
    first, second,
    isNew && h('p', { class: 'hint' }, icon('alert', 18), 'Keep it somewhere safe. A few unrelated words work well.'),
    button, say);
}

async function disconnect() {
  const sure = await confirmSheet({
    title: `Stop syncing this ${DEVICE}?`,
    body: `Your records stay on this ${DEVICE} and in your database, but changes will no longer pass between them.`,
    action: 'Stop syncing',
  });
  if (sure) await attempt(leaveCloud);
}
