// Charts, drawn as SVG at the exact width they are given so text and lines stay sharp.

import { h } from './dom.js';
import { axisMoney, money } from './money.js';

/* ---- Shared by the column and line charts ------------------------------------------ */

const AXIS = 22; // room under the plot for its labels
const GUTTER = 58; // room on the right for the scale

export function niceTicks(max) {
  if (max <= 0) return [];
  const rough = max / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough);
  const ticks = [];
  for (let value = step; value <= max * 1.001; value += step) ticks.push(value);
  return ticks;
}

/**
 * A chart you can slide a finger or the arrow keys along, with a readout above it.
 * draw(width) returns the marks, focusAt(index, width) the highlight for one point, and
 * describe(point) the readout as { value, label }.
 */
function interactive({ points, label, height, selected = -1, resting, action, describe, draw, focusAt, indexAt }) {
  let index = selected;
  let width = 0;
  const value = h('strong', {});
  const name = h('span', {});
  const slot = h('span', { class: 'readout-action' });
  const highlight = h('g', {});
  const svg = h('svg', {
    class: 'plot', height, tabindex: '0', role: 'slider', 'aria-label': label,
    'aria-valuemin': 0, 'aria-valuemax': points.length - 1,
  });

  function select(next) {
    index = next;
    const point = points[index];
    const text = point ? describe(point) : resting;
    value.textContent = text.value;
    name.textContent = text.label;
    svg.setAttribute('aria-valuenow', Math.max(index, 0));
    svg.setAttribute('aria-valuetext', `${text.label}, ${text.value}`);
    highlight.replaceChildren(...(point && width ? focusAt(index, width) : []));
    slot.replaceChildren(...(point && action?.when(point)
      ? [h('button', { class: 'link', onclick: () => action.run(point) }, action.label)] : []));
  }

  const pointAt = (event) => {
    const area = svg.getBoundingClientRect();
    const next = Math.min(Math.max(indexAt(event.clientX - area.left, area.width), 0), points.length - 1);
    if (next !== index) select(next);
  };
  svg.addEventListener('pointerdown', pointAt);
  svg.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse' || event.buttons) pointAt(event);
  });
  svg.addEventListener('keydown', (event) => {
    const last = points.length - 1;
    const next = { ArrowLeft: index < 0 ? last : index - 1, ArrowRight: index + 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(Math.min(Math.max(next, 0), last));
  });

  const box = h('div', { class: 'chart' },
    h('p', { class: 'readout' }, h('span', { class: 'readout-text' }, value, name), slot), svg);
  new ResizeObserver(([entry]) => {
    const next = Math.round(entry.contentRect.width);
    if (!next || next === width) return;
    width = next;
    svg.setAttribute('width', width);
    svg.replaceChildren(...draw(width), highlight);
    select(index);
  }).observe(box);
  select(index);
  return box;
}

/** Grid lines with their values. `taken` is a height already used by another label. */
const gridLines = (ticks, y, plot, taken = -99) =>
  ticks.flatMap((tick) => [
    h('line', { class: 'grid', x1: 0, x2: plot, y1: y(tick), y2: y(tick) }),
    Math.abs(y(tick) - taken) > 13 && h('text', { class: 'tick', x: plot + 8, y: y(tick) + 4 }, axisMoney(tick)),
  ]).filter(Boolean);

/** A dashed line across the plot that carries its own name and value. */
const markerLine = (at, plot, text) => [
  h('line', { class: 'marker', x1: 0, x2: plot, y1: at, y2: at }),
  h('text', { class: 'tick strong', x: plot + 8, y: at + 4 }, text),
];

/* ---- Columns ----------------------------------------------------------------------- */

/** points: [{ units, label, tick }]. `average` adds a dashed line. */
export function columnChart({ points, label, average = 0, selected, resting, action, height = 178 }) {
  const max = Math.max(...points.map((p) => p.units), average, 1);
  const base = height - AXIS;
  const y = (units) => base - (units / max) * (base - 10);
  const slot = (width) => (width - GUTTER) / points.length;
  const bar = (index, width, name) => {
    const { units } = points[index];
    if (units <= 0) return null;
    const w = Math.min(slot(width) * 0.68, 24);
    const x = slot(width) * (index + 0.5) - w / 2;
    const top = Math.min(y(units), base - 2);
    const r = Math.min(4, w / 2, base - top);
    return h('path', { class: name, d: `M${x} ${base}V${top + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${base}z` });
  };

  return interactive({
    points, label, height, selected, resting, action,
    describe: (p) => ({ value: money(p.units), label: p.label }),
    indexAt: (x, width) => Math.floor(x / slot(width)),
    draw(width) {
      const plot = width - GUTTER;
      return [
        ...gridLines(niceTicks(max), y, plot, average ? y(average) : undefined),
        ...points.map((_, i) => bar(i, width, 'column')),
        h('line', { class: 'baseline', x1: 0, x2: plot, y1: base, y2: base }),
        ...(average ? markerLine(y(average), plot, `Avg ${axisMoney(average)}`) : []),
        ...points.map((p, i) => p.tick
          && h('text', { class: 'tick', x: slot(width) * (i + 0.5), y: height - 5, 'text-anchor': 'middle' }, p.tick)),
      ].filter(Boolean);
    },
    focusAt: (index, width) => [bar(index, width, 'column chosen')].filter(Boolean),
  });
}

/* ---- Lines -------------------------------------------------------------------------- */

/**
 * points: [{ units, other, label, tick }]. `units` is null for days that haven't come yet.
 * otherName turns on the grey comparison line drawn from `other`, and limit a dashed line.
 */
export function lineChart({ points, label, otherName, limit = 0, resting, height = 168 }) {
  const known = points.filter((p) => p.units != null);
  const values = [...known.map((p) => p.units), ...points.map((p) => p.other ?? 0), limit, 0];
  const [high, low] = [Math.max(...values), Math.min(...values)];
  const base = height - AXIS;
  const y = (units) => 10 + ((high - units) / (high - low || 1)) * (base - 10);
  const x = (index, width) => 5 + (index * (width - GUTTER - 10)) / Math.max(points.length - 1, 1);
  const path = (field, width) => points
    .map((p, i) => [p[field], i]).filter(([units]) => units != null)
    .map(([units, i], n) => `${n ? 'L' : 'M'}${x(i, width).toFixed(1)} ${y(units).toFixed(1)}`).join('');
  const end = known.length - 1;

  return interactive({
    points, label, height, resting,
    describe: (p) => ({
      value: p.units == null ? 'Still to come' : money(p.units),
      label: otherName && p.other != null ? `${p.label} · ${otherName}: ${money(p.other)}` : p.label,
    }),
    indexAt: (at, width) => Math.round(((at - 5) / (width - GUTTER - 10)) * (points.length - 1)),
    draw(width) {
      const plot = width - GUTTER;
      return [
        ...gridLines(niceTicks(high), y, plot, limit ? y(limit) : undefined),
        !otherName && h('path', { class: 'area', d: `${path('units', width)}L${x(end, width)} ${y(0)}L${x(0, width)} ${y(0)}z` }),
        h('line', { class: 'baseline', x1: 0, x2: plot, y1: y(0), y2: y(0) }),
        ...(limit ? markerLine(y(limit), plot, axisMoney(limit)) : []),
        otherName && h('path', { class: 'line other', d: path('other', width) }),
        h('path', { class: 'line', d: path('units', width) }),
        h('circle', { class: 'end', cx: x(end, width), cy: y(known[end].units), r: 5 }),
        ...points.map((p, i) => p.tick
          && h('text', { class: 'tick', x: x(i, width), y: height - 5, 'text-anchor': i === 0 ? 'start' : 'middle' }, p.tick)),
      ].filter(Boolean);
    },
    focusAt: (index, width) => [
      h('line', { class: 'crosshair', x1: x(index, width), x2: x(index, width), y1: 6, y2: base }),
      points[index].units != null && h('circle', { class: 'end', cx: x(index, width), cy: y(points[index].units), r: 5 }),
    ].filter(Boolean),
  });
}

/** Names the lines of a chart that has more than one. */
export const legend = (items) =>
  h('ul', { class: 'legend' }, items.map(({ kind, name }) => h('li', {}, h('span', { class: `key-line ${kind}` }), name)));

/** The same numbers as a table, for anyone who would rather read than look. */
export const asTable = (headings, rows) =>
  h('details', { class: 'as-table' },
    h('summary', {}, 'Show as a table'),
    h('table', {},
      h('thead', {}, h('tr', {}, headings.map((text) => h('th', { scope: 'col' }, text)))),
      h('tbody', {}, rows.map(([first, ...cells]) =>
        h('tr', {}, h('th', { scope: 'row' }, first), cells.map((cell) => h('td', {}, cell)))))));
