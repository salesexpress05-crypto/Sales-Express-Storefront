/* Sales Express storefront service worker.
   Rules: never touch Firebase or any cross-origin request, never cache a POST,
   always prefer the network for pages so a new release shows up at once, and fall
   back to the cache only when the network is unavailable. */
const CACHE = "se-static-v15";
const SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./home.css",
  "./storefront.js",
  "./stores.js",
  "./firebase-config.js",
  "./product-frame.html",
  "./product-frame.js",
  "./frame.css",
  "./manifest.webmanifest",
  "https://se-push.salesexpress05.workers.dev/assets/sales-express.png",
  "https://se-push.salesexpress05.workers.dev/assets/icons/icon-192.png",
  "https://se-push.salesexpress05.workers.dev/assets/icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // A single missing file must not fail the whole install.
    await Promise.all(SHELL.map((url) => cache.add(new Request(url, { cache: "reload" })).catch(() => null)));
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // Only same-origin static assets: Firebase reads and writes go straight to the network.
  if (url.origin !== self.location.origin) return;

  // Pages: network first, cache as the offline fallback.
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const fresh = await fetch(request);
        /* Only the shop shell replaces the offline shell. A visit to any other page (the checkout
           page, for one) used to overwrite ./index.html with that page, so going offline later
           opened the wrong screen. Other pages are cached under their own address instead. */
        if (fresh && fresh.ok) {
          const path = url.pathname;
          if (/\/(index\.html)?$/.test(path)) cache.put("./index.html", fresh.clone()).catch(() => {});
          else cache.put(request, fresh.clone()).catch(() => {});
        }
        return fresh;
      } catch (error) {
        return (await cache.match(request)) || (await cache.match("./index.html")) || Response.error();
      }
    })());
    return;
  }

  // Assets: serve from the cache at once and refresh in the background.
  if (["style", "script", "image", "font", "manifest"].includes(request.destination)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request);
      const network = fetch(request).then((response) => {
        if (response && response.ok) cache.put(request, response.clone()).catch(() => {});
        return response;
      }).catch(() => null);
      return cached || (await network) || Response.error();
    })());
  }
});
