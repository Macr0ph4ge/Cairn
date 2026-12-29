// The forms for signing in, setting up and using an invitation. They're shown on the Cloud
// storage page, in a sheet from the first screen, and to anyone who opens an invitation.

import { h, openSheet } from '../dom.js';
import { icon } from '../icons.js';
import { acceptInvitation, cloudState, moveIn, openInvitation, setUp, signIn } from '../cloud.js';
import { DEVICE } from '../platform.js';
import { snapshot } from '../store.js';

const SHORTEST = 12;
const WORDS = {
  password: 'That name and password don’t match.',
  code: 'That code doesn’t work. It may have been used already, or be over a week old.',
  taken: 'Someone here already has that name.',
  offline: 'There’s no connection right now.',
};

/** ABCD2345 is easier to read out and type as ABCD-2345. */
export const prettyCode = (code) => code.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^(.{4})(?=.)/, '$1-');

/* ---- Pieces ------------------------------------------------------------------------------ */

const field = (label, props) => h('input', { class: 'field', type: 'text', placeholder: label, 'aria-label': label, ...props });

export const nameField = (label, props) => field(label, {
  autocapitalize: 'words', autocorrect: 'off', spellcheck: 'false', maxlength: 40, enterkeyhint: 'next', ...props,
});

/** Two boxes for a new password. gap() is what's still wrong with it, in the button's words. */
export function newPassword(label = 'New password') {
  const box = (text) => field(text, { type: 'password', autocomplete: 'new-password', enterkeyhint: 'go' });
  const [first, second] = [box(label), box('The same again')];
  return {
    fields: [first, second, h('p', { class: 'hint' }, icon('alert', 18), 'Keep it somewhere safe. A few unrelated words work well.')],
    get value() { return first.value; },
    gap: () => (first.value.length < SHORTEST ? `Use at least ${SHORTEST} characters`
      : first.value !== second.value ? 'Type it twice to be sure' : null),
  };
}

/** A form whose button says what's missing until it's ready. `work` does the job, and can
    resolve to false if the person thought better of it. */
export function form({ fields, gap, action, work, done = () => {}, words }) {
  const button = h('button', { class: 'button', type: 'submit' });
  const say = h('p', { class: 'hint', role: 'status', hidden: true });
  let working = false;

  function check() {
    const missing = gap();
    button.disabled = working || Boolean(missing);
    button.textContent = working ? 'One moment…' : missing ?? action;
  }

  async function submit(event) {
    event.preventDefault();
    if (button.disabled) return;
    working = true;
    say.hidden = true;
    check();
    let finished = false;
    try {
      finished = await work() !== false;
    } catch (error) {
      if (!error.code) console.error(error);
      say.replaceChildren(icon('alert', 18), { ...WORDS, ...words }[error.code] ?? 'Cloudflare couldn’t do that just now. Please try again.');
      say.hidden = false;
    }
    working = false;
    check();
    if (finished) done();
  }

  const box = h('form', { class: 'form', onsubmit: submit, oninput: check }, fields, button, say);
  check();
  return box;
}

/* ---- Records already on this phone ----------------------------------------------------------- */

/** Signs the person in. If there are entries here that aren't theirs, they say what happens to
    them first, so that one person's records can't slip in with another's. */
async function arrive(them) {
  const count = snapshot().entries.length;
  const theirs = cloudState().me?.id === them.me.id;
  const keep = !count || theirs || await askWhatToDo(count, them.me.name);
  if (keep === undefined) return false;
  await moveIn(them, { keep });
  if (!keep) location.replace('./'); // so nothing about them is left in memory either
  return true;
}

const askWhatToDo = (count, name) => openSheet({
  label: 'Entries already here',
  content: (close) => [
    h('h2', { class: 'sheet-title' }, `This ${DEVICE} already has ${count} ${count === 1 ? 'entry' : 'entries'}`),
    h('p', { class: 'sheet-text' }, `Should Cairn add what’s here to ${name}’s records, or take it off this ${DEVICE}? Nothing will be doubled.`),
    h('div', { class: 'sheet-actions' },
      h('button', { class: 'button', onclick: () => close(true) }, `Add it to ${name}’s records`),
      h('button', { class: 'button quiet danger-text', onclick: () => close(false) }, `Take it off this ${DEVICE}`),
      h('button', { class: 'button quiet', onclick: () => close() }, 'Cancel')),
  ],
});

/* ---- The forms ------------------------------------------------------------------------------------ */

/** The first person of all. What's on this phone becomes theirs. */
export function setUpForm({ done } = {}) {
  const name = nameField('Your name', { autocomplete: 'username' });
  const password = newPassword();
  return form({
    fields: [name, password.fields],
    gap: () => (name.value.trim() ? password.gap() : 'Enter your name'),
    action: 'Turn on cloud storage',
    words: { taken: 'Someone has already set this database up. Go back and sign in.' },
    work: async () => moveIn(await setUp(name.value, password.value)),
    done,
  });
}

function signInForm({ name, done }) {
  const who = nameField('Name', { autocomplete: 'username', value: name ?? '' });
  const password = field('Password', { type: 'password', autocomplete: 'current-password', enterkeyhint: 'go' });
  return form({
    fields: [who, password],
    gap: () => (!who.value.trim() ? 'Enter your name' : password.value ? null : 'Enter your password'),
    action: 'Sign in',
    work: async () => arrive(await signIn(who.value, password.value)),
    done,
  });
}

/** Asks for the code, unless a link brought one, and then for a new password. */
export function invitationForm({ code, done } = {}) {
  const box = h('div', { class: 'form' });

  const askForCode = (problem) => {
    const input = field('Invitation code', {
      class: 'field code-field', autocomplete: 'off', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false',
      maxlength: 20, enterkeyhint: 'go',
    });
    box.replaceChildren(
      ...(problem ? [h('p', {}, problem)] : []),
      form({
        fields: input, gap: () => (input.value.trim() ? null : 'Enter your code'), action: 'Continue', work: () => open(input.value),
      }));
  };

  const open = async (typed) => {
    const { name, back } = await openInvitation(typed);
    const password = newPassword();
    box.replaceChildren(
      h('p', {}, h('strong', {}, `Hello, ${name}. `), back
        ? 'Choose a new password. Everything you recorded is still there.'
        : 'Choose a password. You’ll sign in with it and your name.'),
      form({
        fields: [
          // Lets iPhone save the name along with the password.
          h('input', { type: 'text', autocomplete: 'username', value: name, hidden: true, 'aria-hidden': 'true', tabindex: '-1' }),
          password.fields,
        ],
        gap: password.gap,
        action: back ? 'Save and sign in' : 'Join',
        words: { code: 'That code has just been used. If it was you, sign in with your password instead.' },
        work: async () => arrive(await acceptInvitation(typed, password.value)),
        done,
      }),
      ...(back ? [] : [h('p', { class: 'hint' }, 'Nobody else sees your records in Cairn. They’re kept in the database of the person who invited you, who could read them there.')]));
  };

  if (code) {
    box.append(h('p', {}, 'Checking your invitation…'));
    open(code).catch((error) => {
      if (!error.code) console.error(error);
      askForCode(WORDS[error.code] ?? 'Cairn couldn’t check your invitation just now. Enter the code to try again.');
    });
  } else askForCode();
  return box;
}

/** Signing in, with a way to switch to using an invitation and back. */
export function signInBox({ name, done } = {}) {
  const box = h('div', { class: 'form' });
  const show = (content, other, next) => box.replaceChildren(content, h('button', { class: 'button quiet', onclick: next }, other));
  const signing = () => show(signInForm({ name, done }), 'I have an invitation', inviting);
  const inviting = () => show(invitationForm({ done }), 'Sign in with a password', signing);
  signing();
  return box;
}

export const openSignIn = ({ title, text, name }) => openSheet({
  label: title,
  content: (close) => [
    h('h2', { class: 'sheet-title' }, title),
    h('p', { class: 'sheet-text' }, text),
    h('div', { class: 'sheet-actions' }, signInBox({ name, done: close })),
  ],
});
