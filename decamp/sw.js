/* Decamp — service worker: network first, cached shell when offline. */
const CACHE = "decamp-v2";
const SHELL = ["./", "./index.html", "./style.css", "./config.js", "./js/app.js", "./js/engine.js", "./js/net.js", "./js/room.js", "./vendor/mqtt.min.js", "./vendor/lilita-one.woff2", "./vendor/baloo-2.woff2", "./manifest.webmanifest", "./icon.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
// Cache storage is shared with the other apps on this origin: only touch our own.
self.addEventListener("activate", (e) => e.waitUntil(caches.keys()
  .then((ks) => Promise.all(ks.filter((k) => k.startsWith("decamp-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.open(CACHE).then((c) => c.match(e.request)).then((m) => m || Response.error())));
});
