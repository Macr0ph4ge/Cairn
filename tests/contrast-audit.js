// Measures every text colour against what it sits on, in all themes, light and dark.
// Run it from the app's own page: (await import('/tests/contrast-audit.js')).audit()
// 4.5 is the accessibility minimum for ordinary text. An empty list means everything passes.

const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
function bytes(colour) {
  canvas.clearRect(0, 0, 1, 1);
  canvas.fillStyle = colour;
  canvas.fillRect(0, 0, 1, 1);
  return [...canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)];
}
const light = (rgb) => rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
export function contrast(a, b) {
  const [hi, lo] = [light(bytes(a)), light(bytes(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const PAIRS = [
  ['--ink', '--ground'], ['--ink', '--surface'], ['--ink', '--well'],
  ['--ink-soft', '--ground'], ['--ink-soft', '--surface'], ['--ink-soft', '--well'],
  ['--accent', '--ground'], ['--accent', '--surface'], ['--accent', '--well'], ['--on-accent', '--accent'],
  ['--good', '--surface'], ['--near', '--surface'], ['--over', '--surface'], ['--over', '--ground'],
  ['#FFFFFF', '--stage'], ['--on-stage-soft', '--stage'], ['--on-stage-soft', '--wall'], ['--block-ink', '--bright'],
];
const HUES = ['coral', 'amber', 'lime', 'mint', 'sky', 'lilac', 'pink', 'slate'];

export function audit() {
  const root = document.documentElement;
  const saved = [root.dataset.theme, root.dataset.appearance];
  const probe = document.body.appendChild(document.createElement('div'));
  const read = (name, el = probe) => {
    if (!name.startsWith('--')) return name;
    el.style.setProperty('color', `var(${name})`);
    return getComputedStyle(el).color;
  };
  const low = [];
  let worst = 99;
  const check = (where, ratio) => {
    worst = Math.min(worst, ratio);
    if (ratio < 4.5) low.push(`${where}: ${ratio.toFixed(2)}`);
  };
  for (const theme of ['lapis', 'malachite', 'garnet', 'amethyst', 'turquoise', 'carnelian', 'obsidian']) {
    for (const appearance of ['light', 'dark']) {
      Object.assign(root.dataset, { theme, appearance });
      probe.className = '';
      delete probe.dataset.hue;
      for (const [text, behind] of PAIRS) check(`${theme} ${appearance} ${text} on ${behind}`, contrast(read(text), read(behind)));
      for (const hue of HUES) {
        // Words on the part of a gauge the colour hasn't reached
        probe.className = 'gauge';
        probe.dataset.hue = hue;
        check(`${theme} ${appearance} text on an empty ${hue} gauge`, contrast(read('--ink'), getComputedStyle(probe).backgroundColor));
        probe.className = 'block';
        probe.style.removeProperty('color');
        check(`${theme} ${appearance} picture on a ${hue} tile`, contrast(getComputedStyle(probe).color, getComputedStyle(probe).backgroundColor));
      }
    }
  }
  Object.assign(root.dataset, { theme: 'lapis', appearance: 'light' });
  for (const hue of HUES) {
    probe.className = '';
    probe.dataset.hue = hue;
    check(`dark words on ${hue}`, contrast(read('--block-ink'), read('--hue')));
  }
  probe.remove();
  Object.assign(root.dataset, { theme: saved[0], appearance: saved[1] });
  return { lowest: worst.toFixed(2), belowMinimum: low };
}
