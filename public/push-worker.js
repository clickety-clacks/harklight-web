const text = (value, fallback) => typeof value === 'string' && value ? value : fallback;

self.addEventListener('push', event => {
  let message;
  try {
    message = event.data?.json();
  } catch {
    // An unreadable payload still displays a generic notification.
  }
  const intent = typeof message?.intent_id === 'string' && message.intent_id ? message.intent_id : undefined;
  event.waitUntil(self.registration.showNotification(text(message?.title, 'Harklight'), {
    body: text(message?.body, 'You have a new message.'),
    data: { intent },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const inbox = new URL('/inbox', self.location.origin);
  const intent = event.notification.data?.intent;
  if (typeof intent === 'string' && intent) inbox.searchParams.set('notification', intent);
  event.waitUntil(self.clients.openWindow(inbox.href));
});
