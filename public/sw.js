// Only shows alerts. Nothing about anyone's location is stored on the device.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data.json(); } catch { /* shows the plain title */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Family Map', { body: d.body || '', icon: '/icon-512.png', data: { who: d.who },
    ...(d.loud ? { requireInteraction: true, renotify: true, tag: d.title, vibrate: [600, 200, 600, 200, 600, 200, 600] } : d.silent && { silent: true }) }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const who = e.notification.data?.who;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((w) => {
    const c = w.find((x) => new URL(x.url).pathname === '/'); if (!c) return self.clients.openWindow(who ? `/#see=${who}` : '/');
    c.postMessage({ see: who }); return c.focus();
  }));
});
