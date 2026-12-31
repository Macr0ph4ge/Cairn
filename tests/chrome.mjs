// Opens pages in a separate copy of Chrome with no window and an empty profile, which is deleted
// afterwards. The Chrome you use isn't touched.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PLACES = [
  process.env.CHROME,
  '/opt/google/chrome/chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
];

export async function startChrome() {
  const program = PLACES.find((path) => path && existsSync(path));
  if (!program) throw new Error('These checks need Google Chrome. Install it, or set CHROME to where it is.');
  const profile = await mkdtemp(join(tmpdir(), 'cairn-checks-'));
  const chrome = spawn(program, [
    '--headless', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--lang=en-US',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking',
    ...(process.env.CI ? ['--no-sandbox'] : []), // not always allowed on build machines, which only open Cairn anyway
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

  // Chrome takes instructions and answers over a pair of pipes, as JSON with a zero after each.
  const [, , , input, output] = chrome.stdio;
  const waiting = new Map();
  const listeners = new Map();
  let count = 0;
  let unread = '';
  output.setEncoding('utf8').on('data', (chunk) => {
    const messages = (unread + chunk).split('\0');
    unread = messages.pop();
    for (const { id, result, error, method, params, sessionId } of messages.map((text) => JSON.parse(text))) {
      if (method) listeners.get(sessionId)?.(method, params);
      else if (error) waiting.get(id)?.fail(new Error(error.message));
      else waiting.get(id)?.done(result);
      waiting.delete(id);
    }
  });
  const gone = new Promise((done) => {
    chrome.once('error', done);
    chrome.once('exit', (code) => done(new Error(`Chrome closed by itself (${code})`)));
  });
  let ended;
  gone.then((error) => {
    ended = error;
    waiting.forEach(({ fail }) => fail(error));
  });
  input.on('error', () => {}); // the same news arrives through `gone`
  const send = (method, params, sessionId) => new Promise((done, fail) => {
    if (ended) return fail(ended);
    waiting.set(++count, { done, fail });
    input.write(`${JSON.stringify({ id: count, method, params, sessionId })}\0`);
  });

  /** Opens an address on a phone of its own. They're all set up alike, whichever computer this is.
      `agent` is what the phone says it is, and `clock` how much of the page is under the status bar. */
  async function phone(address, { width = 440, height = 894, agent, clock } = {}) {
    const { browserContextId } = await send('Target.createBrowserContext');
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);

    const errors = [];
    let crash;
    listeners.set(sessionId, (method, params) => {
      if (method === 'Runtime.exceptionThrown') {
        const { exception, text, url, lineNumber } = params.exceptionDetails;
        const what = exception?.description ?? text;
        errors.push(what.includes('://') || !url ? what : `${what} (${url}, line ${lineNumber + 1})`);
        crash ??= errors.at(-1);
      }
      if (method === 'Runtime.consoleAPICalled' && params.type === 'error') errors.push(params.args.map((a) => a.description ?? a.value).join(' '));
      if (method === 'Log.entryAdded' && params.entry.level === 'error') errors.push(`${params.entry.text} ${params.entry.url ?? ''}`);
    });

    /** Runs code in the page and returns what it returns. */
    const run = async (code) => {
      const { result, exceptionDetails } = await call('Runtime.evaluate', {
        expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true, userGesture: true,
      });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    /** Waits until an expression gives something, and returns that. `what` says it in words. */
    const until = async (what, expression) => {
      for (const stop = Date.now() + 30_000; ;) {
        const value = await run(`return ${expression}`).catch(() => null); // the page may still be loading
        if (value) return value;
        if (ended) throw ended;
        if (crash) throw new Error(crash);
        if (Date.now() > stop) throw new Error([`Waited 30 seconds for ${what}`, ...errors].join('\n'));
        await new Promise((done) => setTimeout(done, 50));
      }
    };
    const go = (to) => call('Page.navigate', { url: to });

    await Promise.all([
      call('Page.enable'), call('Runtime.enable'), call('Log.enable'),
      call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 3, mobile: true }),
      call('Emulation.setTouchEmulationEnabled', { enabled: true }),
      call('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Kuala_Lumpur' }), // the app picks a currency from this
      call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }),
      clock && call('Emulation.setSafeAreaInsetsOverride', { insets: { top: clock, topMax: clock, bottom: 34, bottomMax: 34 } }),
      agent && call('Emulation.setUserAgentOverride', { userAgent: agent, platform: 'iPhone' }),
    ]);
    await go(address);
    return { run, until, go, call, errors };
  }

  async function close() {
    chrome.kill(); // asking politely takes seconds, and it has nothing worth keeping
    await Promise.race([gone, new Promise((done) => setTimeout(done, 5000).unref())]); // files still in use can't be deleted
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {}); // it's only in the temp folder
  }
  return { phone, close };
}
