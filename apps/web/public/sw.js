importScripts("/staff-sw.js");

const precache = "static-precache";
const runtime = "public-runtime";
const signIn = /^\/(?:staff\/)?sign-in(?:\/|$)/;
let generation = 0;

function route(request, origin) {
  const { origin: host, pathname, search } = new URL(request.url);
  if (host !== origin) return "network";
  if (signIn.test(pathname) || pathname === "/sign-out") return "clear";
  if (request.method !== "GET" || request.headers.has("RSC")) return "network";
  if (/^\/programmes(?:\/[a-z0-9-]+)?$/.test(pathname) && request.mode === "navigate" && (!search || /^\?lang=(en|hi)$/.test(search))) return "cache";
  // Loading the sign-in screen must not immediately recreate the runtime cache.
  if (search || (request.referrer && signIn.test(new URL(request.referrer).pathname))) return "network";
  if (pathname.startsWith("/_next/static/") || /^\/fonts\/[\w.-]+\.woff2?$/.test(pathname) || /^\/icons\/(192|512|maskable)\.png$/.test(pathname)) return "cache";
  return "network";
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(precache).then((cache) => cache.add("/offline")));
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

async function clearStorage(signOut) {
  generation++;
  await Promise.all((await caches.keys()).filter((name) => name !== precache).map((name) => caches.delete(name)));
  await Promise.all((await indexedDB.databases()).map(({ name }) => new Promise((resolve, reject) => {
    const deletion = indexedDB.deleteDatabase(name);
    deletion.onsuccess = resolve;
    deletion.onerror = deletion.onblocked = reject;
  })));
  // Only signing out ends reminders. A sign-in page is also reached by someone still signed in, and after a session runs out.
  if (!signOut) return;
  const subscription = await self.registration.pushManager.getSubscription();
  if (subscription && !(await subscription.unsubscribe())) throw new Error("Push unsubscribe failed");
}

async function store(event, response, started) {
  // A font's referrer can be a stylesheet, so also check the owning page.
  if (event.request.mode !== "navigate") {
    const client = event.clientId && await self.clients.get(event.clientId);
    if (!client || signIn.test(new URL(client.url).pathname)) return;
  }
  if (started !== generation) return;
  const cache = await caches.open(runtime);
  await cache.put(event.request.url, response);
}

async function respond(event, action) {
  const request = event.request;
  const started = generation;
  let options;
  if (action === "clear") {
    try {
      await clearStorage(new URL(request.url).pathname === "/sign-out");
      if (request.method === "POST") {
        const headers = new Headers(request.headers);
        headers.set("x-storage-cleared", "1");
        options = { headers };
      }
    } catch {
      // Sign-out still reaches the server, which clears all site storage as a fallback.
    }
  }
  let response;
  try {
    response = await fetch(request, options);
  } catch (error) {
    if (action === "cache") {
      const saved = await caches.match(request.url, { cacheName: runtime });
      if (saved) return saved;
    }
    if (request.method === "GET" && request.mode === "navigate") return caches.match("/offline", { cacheName: precache });
    throw error;
  }
  if (action === "cache" && response.status === 200 && response.url === request.url && !response.redirected) {
    event.waitUntil(store(event, response.clone(), started).catch(() => {}));
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const action = route(event.request, self.location.origin);
  if (action !== "network" || event.request.mode === "navigate") event.respondWith(respond(event, action));
});
