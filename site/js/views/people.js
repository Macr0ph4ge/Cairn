// People: everyone who shares this database, each with their own records. Only the owner, who
// set the database up, can see this list and change it.

import { attempt, confirmSheet, h, openSheet, toast } from '../dom.js';
import { cloudState, invite, listPeople, removePerson } from '../cloud.js';
import { block, empty, innerBar, page, stage } from '../components.js';
import { dayInText, dayOf, fullDay } from '../dates.js';
import { form, nameField, prettyCode } from './signin.js';

export function peopleView() {
  const { on, me } = cloudState();
  const bar = stage(
    innerBar('People', { fallback: 'settings' }),
    h('p', { class: 'headline-note' }, 'Share Cairn with others. Everyone has their own records, and nobody sees anyone else’s.'));
  if (!on) {
    return [bar, page(empty('Turn on cloud storage first', 'It gives each person their own place in your database.',
      h('a', { class: 'button', href: '#/cloud' }, 'Cloud storage')))];
  }
  if (me && !me.owner) return [bar, page(empty('Only the owner can do this', 'Ask whoever invited you.'))];

  // Always asked for afresh, because someone may have used their code in the meantime.
  const list = h('div', { class: 'card' }, h('p', { class: 'row plain' }, 'One moment…'));
  const load = async () => {
    try {
      const people = await listPeople();
      list.replaceChildren(...people.map((person) => row(person, load)));
    } catch (error) {
      if (!error.code) console.error(error);
      list.replaceChildren(h('p', { class: 'row plain' }, 'Cairn couldn’t get the list. Check your connection and open this page again.'));
    }
  };
  load();
  return [
    bar,
    page(
      list,
      h('button', { class: 'button', onclick: () => openInvite(load) }, 'Invite someone'),
      h('p', { class: 'hint' }, 'The database is in your Cloudflare account, so you could read everyone’s records there. Cairn tells people this before they join.')),
  ];
}

const hasCode = (p) => p.code && p.ends > Date.now();
const until = (time) => dayInText(dayOf(time));

function describe(p) {
  if (p.owner) return 'You, the owner';
  if (hasCode(p)) return `${p.active ? 'New code works' : 'Invited'} until ${until(p.ends)}`;
  return p.active ? `Joined ${fullDay(dayOf(p.joined))}` : 'Their invitation has run out';
}

function row(p, reload) {
  const text = [
    block('people', p.owner ? 'mint' : p.active ? 'sky' : 'slate'),
    h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, p.name), h('span', { class: 'row-detail' }, describe(p))),
  ];
  return p.owner ? h('div', { class: 'row' }, text) : h('button', { class: 'row', onclick: () => openPerson(p, reload) }, text);
}

/* ---- Inviting -------------------------------------------------------------------------------- */

/** The code, ready to send. */
const ticket = (name, { code, ends }) => [
  h('p', { class: 'code' }, prettyCode(code)),
  h('p', { class: 'sheet-text' }, `It works once, until ${until(ends)}.`),
  h('button', { class: 'button', onclick: () => share(name, prettyCode(code)) }, 'Send it'),
];

async function share(name, code) {
  const text = `Here’s your invitation to Cairn, ${name}: ${location.origin}${location.pathname}#/join/${code}\nIf it asks for a code, enter ${code}.`;
  try {
    if (navigator.share) return await navigator.share({ text });
    await navigator.clipboard.writeText(text);
    toast('Copied. Now paste it into a message.');
  } catch (error) {
    if (error.name !== 'AbortError') toast('That couldn’t be sent from here. You can read the code out instead.');
  }
}

const openInvite = (reload) => openSheet({
  label: 'Invite someone',
  content(close) {
    const name = nameField('Their name', { autocomplete: 'off', enterkeyhint: 'done' });
    const box = h('div', {},
      h('h2', { class: 'sheet-title' }, 'Invite someone'),
      h('p', { class: 'sheet-text' }, 'They’ll sign in with this name and a password they choose.'),
      h('div', { class: 'sheet-actions' }, form({
        fields: name,
        gap: () => (name.value.trim() ? null : 'Enter their name'),
        action: 'Make an invitation',
        work: async () => {
          const wanted = name.value.trim();
          const made = await invite({ name: wanted });
          reload();
          box.replaceChildren(
            h('h2', { class: 'sheet-title' }, `${wanted}’s invitation`),
            h('div', { class: 'sheet-actions' }, ticket(wanted, made), h('button', { class: 'button quiet', onclick: () => close() }, 'Done')));
        },
      })));
    return box;
  },
});

/* ---- One person ---------------------------------------------------------------------------------- */

const openPerson = (p, reload) => openSheet({
  label: p.name,
  content(close) {
    const box = h('div', { class: 'sheet-actions' });
    const showCode = (made) => box.replaceChildren(...ticket(p.name, made), removal);

    const renew = () => attempt(async () => {
      showCode(await invite({ id: p.id }));
      reload();
    }, 'The code couldn’t be made just now. Please try again.');

    const remove = async () => {
      const sure = await confirmSheet({
        title: `Remove ${p.name}?`,
        body: p.active ? `This deletes all of ${p.name}’s records from the database and can’t be undone.` : 'Their invitation will stop working.',
        action: 'Remove',
        danger: true,
      });
      if (!sure || !await attempt(() => removePerson(p.id), 'That didn’t work just now. Please try again.')) return;
      reload();
      await close();
      toast(`${p.name} removed`);
    };
    const removal = h('button', { class: 'button quiet danger-text', onclick: remove }, `Remove ${p.name}`);

    if (hasCode(p)) showCode(p);
    else {
      box.append(
        h('p', { class: 'sheet-text' }, p.active
          ? 'If they forget their password, make them a code and they can choose a new one. Their records stay as they are.'
          : 'Make a new code to invite them again.'),
        h('button', { class: 'button', onclick: renew }, 'Make a code'),
        removal);
    }
    return [h('h2', { class: 'sheet-title' }, p.name), box];
  },
});
