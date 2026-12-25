// Offline copy of the app, plus the headers a static host can't set:
// isolation (faster speech-to-text) and a policy limiting where the app can connect.
const CACHE = "session-notes-v1";
const FILES = ["./", "app.js", "logic.js", "vault.js", "recorder.js", "mic-worklet.js", "speech-worker.js", "style.css", "manifest.webmanifest", "icon.svg", "vendor/transformers.min.js", "vendor/ort-wasm-simd-threaded.jsep.mjs", "vendor/ort-wasm-simd-threaded.jsep.wasm", "vendor/nunito-latin-wght-normal.woff2", "vendor/baloo-2-latin-wght-normal.woff2"];
const CSP = "default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data: https://huggingface.co https://*.huggingface.co https://*.hf.co; media-src blob:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); });
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("session-notes-") && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
const dress = r => {
  if (!r || !r.ok) return r;
  const h = new Headers(r.headers);
  h.set("Cross-Origin-Opener-Policy", "same-origin"); h.set("Cross-Origin-Embedder-Policy", "require-corp"); h.set("Cross-Origin-Resource-Policy", "same-origin"); h.set("Content-Security-Policy", CSP);
  return new Response(r.body, { status: r.status, headers: h });
};
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE), hit = () => c.match(e.request, { ignoreSearch: true });
    if (u.pathname.includes("/vendor/")) { const h = await hit(); if (h) return dress(h); }
    try { const r = await fetch(e.request); if (r.ok && r.status === 200) c.put(e.request, r.clone()); return dress(r); }
    catch (err) { const h = await hit(); if (h) return dress(h); throw err; }
  })());
});
