// Small DOM helpers. Text always goes in as text nodes, never as HTML, so a note or a
// category name can't inject markup.

const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(['svg', 'g', 'path', 'rect', 'line', 'circle', 'text']);

/** h('button', { class: 'row', onclick: save }, 'Save') */
export function h(tag, props, ...children) {
  const el = SVG_TAGS.has(tag)
    ? document.createElementNS(SVG_NS, tag)
    : document.createElement(tag);
  let value;
  for (const [key, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (key === 'style') {
      for (const [name, x] of Object.entries(v)) el.style.setProperty(name, x);
    } else if (key.startsWith('on')) {
      el.addEventListener(key.slice(2), v);
    } else if (key === 'value') {
      value = v;
    } else {
      el.setAttribute(key, v === true ? '' : v);
    }
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  if (value !== undefined) el.value = value; // a <select> needs its options in place first
  return el;
}

/**
 * Opens a sheet from the bottom of the screen. `content` gets a close function and the panel
 * it will sit in, and returns the panel's children. The returned promise resolves with
 * whatever was passed to close().
 */
export function openSheet({ label, content, tall = false, lightDismiss = !tall }) {
  const panel = h('div', { class: 'panel', tabindex: '-1', autofocus: true });
  const dialog = h('dialog', { class: tall ? 'sheet tall' : 'sheet', 'aria-label': label }, panel);

  return new Promise((resolve) => {
    let done = false;
    const close = (value) => {
      if (dialog.hasAttribute('data-closing')) return;
      dialog.setAttribute('data-closing', '');
      const finish = () => {
        if (done) return;
        done = true;
        dialog.close();
        dialog.remove();
        resolve(value);
      };
      Promise.all(panel.getAnimations().map((a) => a.finished)).then(finish, finish);
      setTimeout(finish, 350); // animations pause while the app is in the background
    };
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close();
    });
    dialog.addEventListener('click', (event) => {
      if (lightDismiss && event.target === dialog) close();
    });
    panel.append(...[content(close, panel)].flat(Infinity).filter(Boolean));
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** Asks before something that can't be taken back. Resolves true only on a clear yes. */
export async function confirmSheet({ title, body, action, danger = false, cancel = 'Cancel' }) {
  const answer = await openSheet({
    label: title,
    content: (close) => [
      h('h2', { class: 'sheet-title' }, title),
      h('p', { class: 'sheet-text' }, body),
      h('div', { class: 'sheet-actions' },
        h('button', { class: danger ? 'button danger' : 'button', onclick: () => close(true) }, action),
        h('button', { class: 'button quiet', onclick: () => close(false) }, cancel)),
    ],
  });
  return answer === true;
}

let toastTimer;

/** A short message above the tab bar, with an optional action such as Undo. */
export function toast(message, { action } = {}) {
  document.querySelector('.toast')?.remove();
  const el = h('div', { class: 'toast' },
    h('span', {}, message),
    action && h('button', { onclick: () => { el.remove(); action.run(); } }, action.label));
  // Anything outside an open dialog is covered by it, so the message goes inside.
  const open = [...document.querySelectorAll('dialog[open]:not([data-closing])')].at(-1);
  (open ?? document.body).append(el);
  document.getElementById('announcer').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), action ? 6000 : 3800);
}

/** Runs a save and says so plainly if the phone refuses it. */
export async function attempt(work, failure = 'That didn’t save. Please try again.') {
  try {
    await work();
    return true;
  } catch (error) {
    console.error(error);
    toast(error?.name === 'QuotaExceededError'
      ? 'There’s no storage left, so that wasn’t saved.'
      : failure);
    return false;
  }
}
