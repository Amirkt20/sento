// Runs while the app is closed. It shows what the server sends, and opens the
// right page when somebody presses it. It keeps nothing for offline use: a floor
// plan from an hour ago would promise tables that are gone.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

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
