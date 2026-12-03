/// <reference lib="webworker" />
// Quickshare service worker.
//
// The build (src/integrations/service-worker.ts) bundles this file with
// esbuild into dist/sw.js, defining the two constants declared below.
//
// Strategy:
//  - Precache the static app shell (HTML, JS, icons, manifest, QR component).
//  - Static assets: cache-first from the versioned precache.
//  - Navigations to the app shell: network-first, falling back to the cached
//    shell when offline.
//  - Everything else (API / signaling WebSocket / Durable Object requests,
//    cross-origin requests, non-GET requests) is never intercepted, so it
//    always goes straight to the network.

export type {};
declare const self: ServiceWorkerGlobalScope;

/** Hash of the build output, so each deploy that changes anything gets a fresh cache. */
declare const __CACHE_VERSION__: string;
/** URLs of the built static assets to precache. */
declare const __PRECACHE_ASSETS__: string[];

const CACHE_PREFIX = "quickshare-";
const CACHE_NAME = `${CACHE_PREFIX}precache-${__CACHE_VERSION__}`;
const SHELL_URL = "/";
const PRECACHE_URLS = [SHELL_URL, ...__PRECACHE_ASSETS__];
const PRECACHE_PATHS = new Set(__PRECACHE_ASSETS__);

self.addEventListener("install", (event: ExtendableEvent) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // Bypass the HTTP cache so we never precache a stale copy.
      await cache.addAll(PRECACHE_URLS.map((url) => new Request(url, { cache: "reload" })));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event: ExtendableEvent) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

function isDynamic(url: URL): boolean {
  return url.pathname.startsWith("/api/");
}

self.addEventListener("fetch", (event: FetchEvent) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isDynamic(url)) return;
  if (request.headers.get("upgrade")) return;

  if (request.mode === "navigate" && url.pathname === SHELL_URL) {
    event.respondWith(networkFirstShell(request));
    return;
  }

  if (PRECACHE_PATHS.has(url.pathname)) {
    event.respondWith(cacheFirst(request));
  }
  // Anything else falls through to the network untouched.
});

async function networkFirstShell(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === "basic") {
      // Store under the bare shell URL so `/?room=…` works offline too.
      await cache.put(SHELL_URL, response.clone());
    }
    return response;
  } catch (err) {
    const cached = await cache.match(SHELL_URL);
    if (cached) return cached;
    throw err;
  }
}

async function cacheFirst(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  return fetch(request);
}
