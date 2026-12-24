// Only opens Genie when someone taps an order message. It never touches the network or stores pages.
self.addEventListener('notificationclick', e => {
  e.notification.close()
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(all => { const open = all.find(c => new URL(c.url).pathname === '/genie'); return open ? open.focus() : self.clients.openWindow('/genie') }))
})
