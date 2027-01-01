/// <reference lib="webworker" />
// The single service worker, /games/sw.js. Built by scripts/build.ts, which compiles in
// the release version and the list of every emitted file.
declare const __GAMES_VERSION__: string;
declare const __GAMES_FILES__: readonly string[];
declare const self: ServiceWorkerGlobalScope;

const PREFIX = "games-";
const SCOPE = "/games/";
const CACHE = `${PREFIX}${__GAMES_VERSION__}`;
const FILES: readonly string[] = __GAMES_FILES__;

// Game ids in this release: directory URLs /games/<id>/ in the file list.
const GAME_IDS = new Set(
  FILES.map((f) => /^\/games\/([^/]+)\/$/.exec(f)?.[1]).filter((id): id is string => id !== undefined),
);

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        await cache.addAll(FILES.map((url) => new Request(url, { cache: "reload" })));
      } catch (err) {
        // Do not leave a partial cache behind; the old worker stays active.
        await caches.delete(CACHE);
        throw err;
      }
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = (await caches.keys()).filter((n) => n.startsWith(PREFIX));
      const hadPrevious = names.some((n) => n !== CACHE);
      await Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)));
      // First install only: take control of the page that registered us.
      if (!hadPrevious) await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if ((event.data as { type?: unknown } | null)?.type === "SKIP_WAITING") void self.skipWaiting();
});

function cachedUrl(url: URL, navigate: boolean): string {
  const p = url.pathname;
  if (navigate) {
    const m = /^\/games\/([^/]+)$/.exec(p);
    if (m?.[1] !== undefined && GAME_IDS.has(m[1])) return `${p}/`;
  }
  return p;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE)) return;
  const key = cachedUrl(url, req.mode === "navigate");
  event.respondWith(
    caches
      .open(CACHE)
      .then((cache) => cache.match(key, { ignoreSearch: true }))
      .then((hit) => hit ?? new Response("Not found", { status: 404, statusText: "Not Found" })),
  );
});
