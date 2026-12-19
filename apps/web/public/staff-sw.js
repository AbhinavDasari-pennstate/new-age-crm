// The service worker of the staff app. It does two things and nothing else: it shows the short reminder the server pushes, and it opens
// My Day when the reminder is tapped. There is no fetch handler: no page, file or answer is ever cached or served from here.
self.addEventListener("push", (event) => {
  let data;
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const text = (v, max, fallback) => (typeof v === "string" && v.length > 0 ? v.slice(0, max) : fallback);
  const url = typeof data.url === "string" && /^\/staff(\/[a-z0-9-]*)*$/.test(data.url) ? data.url : "/staff/my-day";
  event.waitUntil(self.registration.showNotification(text(data.title, 80, "New Age"), { body: text(data.body, 200, ""), tag: text(data.tag, 40, "follow-ups"), data: { url } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/staff/my-day";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((open) => {
      for (const c of open) if (new URL(c.url).pathname === url && "focus" in c) return c.focus();
      return self.clients.openWindow(url);
    }),
  );
});
