// Keeps a complete copy of the app on the phone, so it opens instantly and works offline.
// It only ever handles the app's own files. Your records live in the phone's database, and
// anything on its way to or from Cloudflare goes straight past.
//
// Phones keep using the old copy until VERSION changes. When GitHub deploys, it takes care of that by
// adding a short code to it. If you upload the folder by hand instead, raise it yourself.

const VERSION = '3.1.0';
const CACHE = `cairn-app-${VERSION}`;

// './' rather than 'index.html': some hosts redirect the latter, and iOS refuses to open an
// app from a redirected page.
const FILES = [
  './',
  'app.css',
  'manifest.webmanifest',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'js/backup.js',
  'js/calc.js',
  'js/charts.js',
  'js/cloud.js',
  'js/components.js',
  'js/dates.js',
  'js/db.js',
  'js/defaults.js',
  'js/dom.js',
  'js/icons.js',
  'js/importer.js',
  'js/keypad.js',
  'js/main.js',
  'js/money.js',
  'js/platform.js',
  'js/repeats.js',
  'js/store.js',
  'js/table.js',
  'js/ui.js',
  'js/wall.js',
  'js/views/accounts.js',
  'js/views/budgets.js',
  'js/views/categories.js',
  'js/views/cloud.js',
  'js/views/entry.js',
  'js/views/home.js',
  'js/views/import.js',
  'js/views/insights.js',
  'js/views/people.js',
  'js/views/search.js',
  'js/views/settings.js',
  'js/views/signin.js',
  'js/views/welcome.js',
];

const HOME = new URL('./', location).pathname;

self.addEventListener('install', (event) => {
  // 'reload' skips the browser's own cache, so a new version never mixes with old files.
  const requests = FILES.map((file) => new Request(file, { cache: 'reload' }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith('cairn-app-') && n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

// The page sends this once the person agrees to update.
self.addEventListener('message', (event) => {
  if (event.data === 'activate') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== location.origin || pathname.includes('/api/')) return;
  if (request.mode === 'navigate' && ![HOME, `${HOME}index.html`].includes(pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(request.mode === 'navigate' ? './' : request, { ignoreSearch: true });
    return saved ?? fetch(request);
  })());
});
