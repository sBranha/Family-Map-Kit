// Only shows alerts. Nothing about anyone's location is stored on the device.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data.json(); } catch { /* shows the plain title */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Family Map', { body: d.body || '', icon: '/icon-512.png' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((w) => w.find((c) => new URL(c.url).pathname === '/')?.focus() ?? self.clients.openWindow('/')));
});
