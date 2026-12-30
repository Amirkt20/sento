// Runs beside the app, and also while that is closed. It shows the notifications that the server sends, and opens the app
// when there is no internet. It keeps the app itself and nothing of what the app shows: what somebody may still see
// without internet, the app keeps on its own (src/api/kept.ts).

const APP = 'app';
/** Longer than this and it is as good as no internet. */
const PATIENCE = 4000;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  // Otherwise every page waits until this script has started.
  await self.registration.navigationPreload?.enable();
  await self.clients.claim();
})()));

/** Keeps the newest app: its page and the files that go with it. Their names change with what is in them. */
async function keepApp() {
  const [page, list] = await Promise.all(['/', '/files.json'].map((path) => fetch(path, { cache: 'no-store' })));
  if (!page.ok || !list.ok) return;
  const files = await list.json();
  const html = await page.clone().text();
  // In the middle of an update one of the two can be older than the other. Next time, then.
  if ([...html.matchAll(/"(\/assets\/[^"]+)"/g)].some(([, path]) => !files.includes(path))) return;
  const cache = await caches.open(APP);
  const there = (await cache.keys()).map((request) => new URL(request.url).pathname);
  await cache.addAll(files.filter((path) => !there.includes(path)));
  await cache.put('/', page);
  await Promise.all(there.filter((path) => path !== '/' && !files.includes(path)).map((path) => cache.delete(path)));
}
self.addEventListener('message', (event) => {
  if (event.data === 'keep') event.waitUntil(keepApp().catch(() => {}));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== self.location.origin) return;
  if (request.mode === 'navigate') event.respondWith(open(event));
  else if (pathname.startsWith('/assets/')) event.respondWith(caches.match(pathname, { ignoreVary: true }).then((there) => there ?? fetch(request)));
});

/** The page from the server, or the one that was kept when nothing comes, or when the server is away for a moment. */
async function open(event) {
  const asked = Promise.resolve(event.preloadResponse).then((early) => early ?? fetch(event.request));
  asked.catch(() => {});
  try {
    const answer = await Promise.race([asked, new Promise((_, stop) => setTimeout(stop, PATIENCE))]);
    if (answer.status < 500) return answer;
  } catch { /* nothing, or not soon enough */ }
  const kept = await caches.match('/', { ignoreVary: true });
  if (!kept) return asked;
  // Says so on the page, which then does not wait as long again for everything that it asks.
  const headers = new Headers(kept.headers);
  for (const name of ['content-encoding', 'content-length']) headers.delete(name);
  return new Response((await kept.text()).replace('<html', '<html data-kept'), { headers });
}

self.addEventListener('push', (event) => {
  const { title, body, path, tag } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, { body, tag, icon: '/icon-192.png', badge: '/badge-96.png', data: { path } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.path, self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const there = windows.find((w) => w.url === url);
    if (there) return there.focus();
    // A venue keeps its floor open all evening on one screen. A guest's page must not take its place, nor the other way round.
    const side = (address) => new URL(address).pathname.startsWith('/venue-app');
    const same = windows.find((w) => side(w.url) === side(url));
    if (same) {
      const moved = await same.navigate(url).catch(() => null);
      if (moved) return moved.focus();
    }
    return self.clients.openWindow(url);
  })());
});
