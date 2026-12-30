// Runs every check, and ends with an error if any of them fails:
//
//   node tests/run.mjs
//
// GitHub runs this before each deployment. It needs Node 22.13 or later and Google Chrome.

import { run as runFiles } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startChrome } from './chrome.mjs';
import { devices } from './devices.mjs';
import { file, serve } from './server.mjs';
import { sharing } from './sharing.mjs';

const chrome = await startChrome();
const cairn = await serve({ port: 0 });

/** The part that runs in Cloudflare, with a real SQLite database. */
async function server() {
  const problems = [];
  let passed = 0;
  for await (const { type, data } of runFiles({ files: [fileURLToPath(new URL('worker.test.mjs', import.meta.url))] })) {
    if (type === 'test:pass') passed += 1;
    if (type === 'test:fail') problems.push(`${data.name}: ${(data.details.error.cause ?? data.details.error).message}`);
  }
  return { problems, note: `all ${passed} passed` };
}

/** Sums, dates, records, backups and imports. */
async function app() {
  const page = await chrome.phone(`${cairn.address}/tests/index.html`);
  const note = await page.until('the checks to finish', `document.getElementById('summary').textContent.match(/.*(passed|failed)$/)?.[0]`);
  const problems = await page.run(`return [...document.querySelectorAll('.fail')].map((line) => line.textContent);`);
  return { problems: [...problems, ...page.errors], note: note.toLowerCase() };
}

/** Opens the app with sample records in it. */
async function sample(size) {
  const page = await chrome.phone(`${cairn.address}/?demo`, size);
  await page.until('the app to open', `Boolean(document.querySelector('.tabs'))`);
  return page;
}

/** Every screen and sheet: nothing cut off, spilling out or too small to tap, and no blur at the top. */
async function screens({ width, height, clock, text, mayShorten = false, leastCategories = 0 }) {
  const page = await sample({ width, height, clock });
  // Arial and Liberation Sans are equally wide, so every computer measures the same thing.
  const { problems, categoriesInView } = await page.run(`
    document.documentElement.style.fontFamily = 'Arial, "Liberation Sans"';
    return (await import('/tests/layout-audit.js')).audit(${text});`);
  if (categoriesInView < leastCategories) problems.push(`new entry: only ${categoriesInView} categories in view, not ${leastCategories}`);
  return {
    problems: [...problems.filter((p) => !(mayShorten && p.includes(': shortened: '))), ...page.errors],
    note: `${width} × ${height}, ${categoriesInView} categories in view`,
  };
}

/** Every text colour, in all the themes, light and dark. */
async function contrast() {
  const page = await sample();
  const { lowest, belowMinimum } = await page.run(`return (await import('/tests/contrast-audit.js')).audit();`);
  return { problems: [...belowMinimum, ...page.errors], note: `lowest ${lowest}, minimum 4.5` };
}

/** Saves the app on a phone, takes the update when a new version goes online, and then opens it
    with the server gone. If updates ever stopped working, no later version could put that right. */
async function installed() {
  let version = 'old';
  const { address, stop } = await serve({
    port: 0,
    files: async (request) => {
      const response = await file(request);
      if (!request.url.endsWith('/sw.js')) return response;
      return new Response((await response.text()).replace(/(?<=VERSION = ').*(?=')/, version), response);
    },
  });
  try {
    const listed = [...(await (await fetch(`${address}/sw.js`)).text()).matchAll(/^ {2}'(.+)',$/gm)].map(([, name]) => name);
    const found = await Promise.all(listed.map(async (name) => (await fetch(`${address}/${name}`)).ok));
    const missing = listed.filter((_, i) => !found[i]);
    if (missing.length) return { problems: missing.map((name) => `sw.js lists ${name}, which isn't there, so phones can't update`) };

    const page = await chrome.phone(`${address}/`);
    const press = (button) => `(() => { const button = document.querySelector('${button}'); button?.click(); return Boolean(button); })()`;
    await page.until('the phone to save its copy', `navigator.serviceWorker.getRegistration().then((r) => r?.active?.state === 'activated')`);
    version = 'new';
    await page.go(`${address}/`);
    await page.until('the update to be offered', press('.toast button'));
    await page.until('the new version to replace the old one', `caches.keys().then((names) => names.join() === 'cairn-app-new')`);
    stop();
    await page.go(`${address}/`);
    await page.until('the saved copy to open', press('.welcome .button'));
    await page.until('Home to open', `Boolean(document.querySelector('.tabs'))`);
    return { problems: [], note: `${listed.length} files saved` };
  } finally {
    stop(); // left running, it would keep these checks from ever ending
  }
}

const MOST_LINES = 20; // one mistake can show up on every screen
const CHECKS = {
  Server: server,
  App: app,
  'Screens on a Pro Max': () => screens({ width: 440, height: 894, text: 17, leastCategories: 14 }),
  'Screens on a Pro Max, added before 2.2': () => screens({ width: 440, height: 956, clock: 62, text: 17, leastCategories: 14 }),
  'Screens with the largest text': () => screens({ width: 440, height: 894, text: 23, mayShorten: true }),
  'Screens on a small iPhone': () => screens({ width: 375, height: 667, text: 17, mayShorten: true }),
  'Sharing with someone': () => sharing(chrome),
  'One person on two devices': () => devices(chrome),
  Contrast: contrast,
  'Updates and offline use': installed,
};

const results = await Promise.all(Object.entries(CHECKS).map(async ([name, check]) => {
  try {
    return { name, ...(await check()) };
  } catch (error) {
    return { name, problems: [error.message] };
  }
}));
await chrome.close();
cairn.stop();

for (const { name, problems, note } of results) {
  console.log(problems.length ? `✗ ${name}` : `✓ ${name}: ${note}`);
  for (const problem of problems.slice(0, MOST_LINES)) {
    // On GitHub this form also shows the problem at the top of the run's page.
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=${name}::${problem.replaceAll('%', '%25').replaceAll('\n', '%0A')}`);
    else console.log(`    ${problem.replaceAll('\n', '\n      ')}`);
  }
  if (problems.length > MOST_LINES) console.log(`    and ${problems.length - MOST_LINES} more`);
}
const failed = results.filter(({ problems }) => problems.length).length;
console.log(failed ? `\n${failed} of ${results.length} failed` : '\nEverything passed');
process.exitCode = failed ? 1 : 0;
