// The site's service worker. It's here only so phones can show "your turn" notifications
// (common/notify.js): they show notifications through a service worker or not at all. It does
// nothing else. In particular it has no fetch handler, so every page, script and picture still comes
// from the network just as it would without it, and nothing here can hand back old code. Pages
// register it with updateViaCache: 'none', and a new version takes over at once, so a change here
// reaches everyone on their next visit.

self.addEventListener('install', () => self.skipWaiting());

// A tap on a notification brings back the page it came from (the game the player is in), or opens it
// again if it has been closed since. Only pages of this site: the address comes from the page that
// showed the notification.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = typeof e.notification.data?.url === 'string' ? e.notification.data.url : '';
  const ours = url.startsWith(self.registration.scope);
  const page = (u) => u.split('#')[0];
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((tabs) => {
      const tab = tabs.find((t) => t.url === url) || tabs.find((t) => ours && page(t.url) === page(url));
      if (tab) return tab.focus();
      return ours ? self.clients.openWindow(url) : undefined;
    }),
  );
});
