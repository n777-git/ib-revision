/* offline: the page itself is fetched fresh when there's signal (so updates arrive) and
   falls back to the saved copy when there isn't; everything else is saved once and reused. */
const C = "ibrev-v1";
// on install, save the page and every file it links to, so the very first visit already works offline
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil((async () => {
  const c = await caches.open(C), html = await (await fetch("./index.html", {cache: "no-store"})).text();
  const files = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map(m => m[1]);
  await c.addAll(["./", "./index.html", ...files]);
})()); });
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin) return;
  if (r.mode === "navigate") {
    e.respondWith(fetch(r.url, {cache: "no-cache"}).then(res => { const cp = res.clone(); caches.open(C).then(c => c.put("./index.html", cp)); return res; })
      .catch(() => caches.match("./index.html")));
    return;
  }
  e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(res => {
    if (res.ok) { const cp = res.clone(); caches.open(C).then(async c => {
      for (const k of await c.keys()) { const ku = new URL(k.url); if (ku.pathname === u.pathname && ku.search !== u.search) await c.delete(k); }
      await c.put(r, cp); }); }
    return res;
  })));
});
