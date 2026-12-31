// The wall: a month's spending as blocks that fill the space your budget allows.
// Each block's area is its share of what was spent, and the pile's height is how much of the
// budget has gone. What's left at the top is what's left to spend.

import { h } from './dom.js';
import { icon } from './icons.js';
import { money } from './money.js';

const MOST = 8; // more blocks than this get too small to read, so the rest share one
const SHAPE = { width: 400, height: 250 }; // roughly the wall's proportions on a phone

const sum = (list) => list.reduce((a, b) => a + b, 0);

/** The most stretched block in a strip laid along a side of the given length. */
const worst = (strip, side) => {
  const total = sum(strip);
  return Math.max((side ** 2 * Math.max(...strip)) / total ** 2, total ** 2 / (side ** 2 * Math.min(...strip)));
};

/**
 * Packs values, biggest first, into a width × height box as near-square blocks whose areas
 * are proportional to them. This is the "squarified treemap" method. The biggest sits at the
 * bottom left. Returns { x, y, w, h } for each, as fractions of the box.
 */
export function pack(values, width = SHAPE.width, height = SHAPE.height) {
  const scale = (width * height) / sum(values);
  const areas = values.map((v) => v * scale);
  const blocks = [];
  let [x, y, w, t] = [0, 0, width, height];
  for (let i = 0; i < areas.length;) {
    const side = Math.min(w, t);
    let strip = [areas[i]];
    while (i + strip.length < areas.length) {
      const longer = [...strip, areas[i + strip.length]];
      if (worst(longer, side) > worst(strip, side)) break;
      strip = longer;
    }
    const thick = sum(strip) / side;
    let along = 0;
    for (const area of strip) {
      const length = area / thick;
      blocks.push(w >= t ? { x, y: y + along, w: thick, h: length } : { x: x + along, y, w: length, h: thick });
      along += length;
    }
    if (w >= t) { x += thick; w -= thick; } else { y += thick; t -= thick; }
    i += strip.length;
  }
  return blocks.map((b) => ({ x: b.x / width, y: 1 - (b.y + b.h) / height, w: b.w / width, h: b.h / height }));
}

const percent = (n) => `${(n * 100).toFixed(3)}%`;
const placeAt = (b) => ({ left: percent(b.x), top: percent(b.y), width: percent(b.w), height: percent(b.h) });

let before = { key: null, spots: new Map() }; // where each block was last time, for moving it

/**
 * groups: [{ category, units, share }] biggest first. limit: the budget, or 0 for none.
 * key: which month this is, so blocks only glide between two views of the same one.
 * onrest: runs before following the block that stands for the smallest categories.
 */
export function wall({ groups, spent, limit = 0, pace = 1, key, href, onrest }) {
  const shown = groups.slice(0, groups.length > MOST ? MOST - 1 : MOST)
    .map((g) => ({ id: g.category.id, name: g.category.name, icon: g.category.icon, hue: g.category.hue, units: g.units, share: g.share }));
  const rest = groups.slice(shown.length);
  if (rest.length) {
    shown.push({ id: '', name: `${rest.length} more`, icon: 'dots', hue: 'slate', units: sum(rest.map((g) => g.units)), share: sum(rest.map((g) => g.share)) });
    shown.sort((a, b) => b.units - a.units);
  }

  const full = Math.max(limit, spent) || 1;
  const rise = limit ? Math.max(spent / full, 0.17) : 1; // never too thin to see
  const places = shown.length ? pack(shown.map((s) => s.units), SHAPE.width, SHAPE.height * rise).map(placeAt) : [];
  const fresh = before.key !== key;
  const seconds = { duration: 560, easing: 'cubic-bezier(.2, .8, .2, 1)' };

  const bricks = shown.map((s, i) => {
    const place = places[i];
    const brick = h('a', {
      class: 'brick', 'data-hue': s.hue, href: href(s.id), onclick: !s.id && onrest, style: { ...place, '--delay': `${i * 45}ms` },
      'aria-label': `${s.name}, ${money(s.units)}, ${Math.round(s.share * 100)}% of spending`,
    }, h('span', { class: 'brick-face' }, icon(s.icon),
      h('span', { class: 'brick-text' }, h('span', {}, s.name), h('strong', {}, h('span', {}, money(s.units, { symbol: false }))))));
    const was = !fresh && before.spots.get(s.id);
    // Most redraws move nothing, and gliding to the same place would only keep the phone busy.
    if (was && Object.keys(place).some((side) => was[side] !== place[side])) brick.animate([was, place], seconds);
    return brick;
  });
  before = { key, spots: new Map(shown.map((s, i) => [s.id, places[i]])) };

  const line = (at, text, onBricks) => h('span', {
    class: onBricks ? 'wall-line over-bricks' : 'wall-line', style: { '--at': percent(at) },
  }, text && h('span', {}, text));
  const over = limit > 0 && spent > limit;

  return h('div', { class: fresh ? 'wall fresh' : 'wall', role: 'group', 'aria-label': 'Where the month’s money went' },
    shown.length
      ? h('div', { class: 'pile', style: { '--rise': percent(rise) } }, bricks)
      : h('p', { class: 'wall-empty' }, 'What you spend will build up here'),
    over && line(limit / full, 'budget', true),
    // Name the line only where there's room for its label clear of the top of the pile.
    limit > 0 && !over && pace < 1 && line(pace, Math.abs(rise - pace) > 0.1 && 'even pace', shown.length > 0 && rise > pace));
}

/** The same idea flattened: a budget as one track, coloured by where it went. */
export function track({ groups, limit, spent, pace }) {
  const full = Math.max(limit, spent);
  return h('div', { class: 'track', 'aria-hidden': 'true' },
    groups.map((g) => h('span', { 'data-hue': g.category.hue, style: { '--w': `calc(${percent(g.units / full)} - 3px)` } })),
    pace < 1 && h('i', { style: { '--at': percent(pace) } }));
}
