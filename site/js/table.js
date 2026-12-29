// Reads a spreadsheet file into rows of text: CSV, Excel (.xlsx), and the web-page and XML
// files that some apps save with an .xls ending. It also reads rows pasted in as text.
// Nothing leaves the phone to do this.

export class FileProblem extends Error {}

const startsWith = (bytes, ...first) => first.every((byte, i) => bytes[i] === byte);

/** Returns [{ name, rows: string[][] }], one for each sheet that has anything in it. */
export async function readTables(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let tables;
  if (startsWith(bytes, 0x50, 0x4b)) tables = await readXlsx(bytes);
  else if (startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0)) {
    throw new FileProblem('This is the old Excel format. Open it in Numbers or Excel, save it as CSV, then choose that.');
  } else if (startsWith(bytes, 0x25, 0x50, 0x44, 0x46)) {
    throw new FileProblem('This is a PDF. Export as CSV or Excel instead, and choose that.');
  } else {
    const text = decode(bytes);
    tables = /^\s*</.test(text) ? readMarkup(text) : [{ name: file.name, rows: readCsv(text) }];
  }
  // Blank rows stay, so that a row's number here is its number in the file.
  tables = tables
    .map(({ name, rows }) => ({ name, rows: rows.map((row) => row.map((cell) => cell.trim())) }))
    .filter(({ rows }) => rows.filter((row) => row.some(Boolean)).length > 1);
  if (!tables.length) throw new FileProblem('There are no rows in that file.');
  return tables;
}

/**
 * The same for text copied from somewhere else. Chats often put a table between ``` marks,
 * draw it with | bars, or start each line with a bullet, so those come off first.
 */
export function readPasted(text) {
  const lines = text.split(/\r?\n/)
    .filter((line) => line.trim() && !/^\s*```/.test(line) && !/^[\s|:+-]*-{2,}[\s|:+-]*$/.test(line))
    .map((line) => (/^\s*\|.*\|\s*$/.test(line) ? line.trim().slice(1, -1) : line.replace(/^\s*[-*•]\s+/, '')));
  if (!lines.length) throw new FileProblem('There’s nothing there to read.');
  return [{ name: 'Pasted text', rows: readCsv(lines.join('\n')).map((row) => row.map((cell) => cell.trim())) }];
}

/** Works out the text encoding. Exports from Chinese-made apps are often GB 18030. */
function decode(bytes) {
  if (startsWith(bytes, 0xff, 0xfe)) return new TextDecoder('utf-16le').decode(bytes);
  if (startsWith(bytes, 0xfe, 0xff)) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch { /* not UTF-8 */ }
  try {
    const text = new TextDecoder('gb18030', { fatal: true }).decode(bytes);
    if (/[\u4e00-\u9fff]{2}/.test(text)) return text;
  } catch { /* not that either */ }
  return new TextDecoder('windows-1252').decode(bytes);
}

/* ---- CSV ------------------------------------------------------------------------------ */

function split(text, separator, most = Infinity) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length && rows.length < most; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (ch === '"' && !cell.trim()) { quoted = true; cell = ''; } else if (ch === separator) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      rows.push([...row, cell]);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (rows.length < most && (cell || row.length)) rows.push([...row, cell]);
  return rows;
}

/** Tries each likely separator on the first rows and keeps the one that lines up best. */
function readCsv(text) {
  let best = { separator: ',', score: 0 };
  for (const separator of [',', ';', '\t', '|']) {
    const widths = split(text, separator, 30).map((row) => row.length).filter((width) => width > 1);
    const usual = widths.sort((a, b) => a - b)[Math.floor(widths.length / 2)] ?? 0;
    const score = widths.filter((width) => width === usual).length * Math.min(usual, 12);
    if (score > best.score) best = { separator, score };
  }
  return split(text, best.separator);
}

/* ---- Web pages and XML ------------------------------------------------------------------- */

const tags = (node, name) => [...node.getElementsByTagNameNS('*', name)];

function readMarkup(text) {
  if (text.includes('urn:schemas-microsoft-com:office:spreadsheet')) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    return tags(doc, 'Worksheet').map((sheet) => ({
      name: sheet.getAttribute('ss:Name') ?? 'Sheet',
      rows: tags(sheet, 'Row').map((row) => {
        const cells = [];
        for (const cell of tags(row, 'Cell')) {
          const at = Number(cell.getAttribute('ss:Index'));
          while (at && cells.length < at - 1) cells.push('');
          cells.push(tags(cell, 'Data')[0]?.textContent ?? '');
        }
        return cells;
      }),
    }));
  }
  const doc = new DOMParser().parseFromString(text, 'text/html');
  return [...doc.querySelectorAll('table')].map((table, i) => ({
    name: `Table ${i + 1}`,
    rows: [...table.rows].map((row) => [...row.cells].map((cell) => cell.textContent)),
  }));
}

/* ---- Excel ---------------------------------------------------------------------------------
   An .xlsx file is a zip of XML files. The browser can already unpack and parse both. */

function openZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new FileProblem('That file is damaged or incomplete.');
  const files = new Map();
  let at = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0 && view.getUint32(at, true) === 0x02014b50; i--) {
    const nameLength = view.getUint16(at + 28, true);
    files.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)), {
      packed: view.getUint16(at + 10, true) === 8,
      size: view.getUint32(at + 20, true),
      start: view.getUint32(at + 42, true),
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  /** The parsed XML of one file inside, or null if it isn't there. */
  return async (name) => {
    const file = files.get(name);
    if (!file) return null;
    const start = file.start + 30 + view.getUint16(file.start + 26, true) + view.getUint16(file.start + 28, true);
    let stream = new Blob([bytes.subarray(start, start + file.size)]).stream();
    if (file.packed) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
    return new DOMParser().parseFromString(await new Response(stream).text(), 'application/xml');
  };
}

const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const columnOf = (ref) => [...ref.replace(/\d+$/, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** Excel counts days from the end of 1899. */
export function fromSerial(serial, from1904 = false) {
  const ms = Math.round((serial + (from1904 ? 1462 : 0) - 25_569) * 86_400) * 1000;
  const text = new Date(ms).toISOString();
  return text.endsWith('T00:00:00.000Z') ? text.slice(0, 10) : text.slice(0, 16).replace('T', ' ');
}

async function readXlsx(bytes) {
  const open = openZip(bytes);
  const book = await open('xl/workbook.xml');
  if (!book) throw new FileProblem('That isn’t a spreadsheet Cairn can read. Try exporting as CSV.');
  const links = new Map(tags(await open('xl/_rels/workbook.xml.rels'), 'Relationship')
    .map((r) => [r.getAttribute('Id'), r.getAttribute('Target').replace(/^\/?(xl\/)?/, 'xl/')]));
  const shared = tags((await open('xl/sharedStrings.xml')) ?? book, 'si')
    .map((si) => tags(si, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join(''));

  const styles = await open('xl/styles.xml');
  const custom = new Map(styles ? tags(styles, 'numFmt').map((f) => [Number(f.getAttribute('numFmtId')), f.getAttribute('formatCode')]) : []);
  const formats = styles ? tags(tags(styles, 'cellXfs')[0] ?? styles, 'xf').map((xf) => Number(xf.getAttribute('numFmtId'))) : [];
  const isDate = (style) => {
    const format = formats[style];
    if (DATE_FORMATS.has(format)) return true;
    const pattern = custom.get(format)?.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    return pattern !== undefined && /[ymdhs]/i.test(pattern) && !/[#0?]/.test(pattern);
  };
  const from1904 = ['1', 'true'].includes(tags(book, 'workbookPr')[0]?.getAttribute('date1904'));

  const readCell = (cell) => {
    const type = cell.getAttribute('t');
    if (type === 'inlineStr') return tags(cell, 't').map((t) => t.textContent).join('');
    const value = tags(cell, 'v')[0]?.textContent ?? '';
    if (type === 's') return shared[Number(value)] ?? '';
    if (!type || type === 'n') {
      if (value !== '' && isDate(Number(cell.getAttribute('s')))) return fromSerial(Number(value), from1904);
      return value === '' ? '' : String(Number(Number(value).toPrecision(15))); // drops 0.30000000000000004
    }
    return type === 'e' ? '' : value;
  };

  const sheets = [];
  for (const sheet of tags(book, 'sheet')) {
    const id = [...sheet.attributes].find((a) => a.localName === 'id')?.value;
    const page = await open(links.get(id) ?? '');
    if (!page) continue;
    sheets.push({
      name: sheet.getAttribute('name'),
      rows: tags(page, 'row').map((row) => {
        const cells = [];
        for (const cell of tags(row, 'c')) {
          const ref = cell.getAttribute('r');
          const at = ref ? columnOf(ref) : cells.length;
          while (cells.length < at) cells.push('');
          cells[at] = readCell(cell);
        }
        return cells;
      }),
    });
  }
  return sheets;
}
