// The service worker (plan 2026-11-20, Phase D ruling 13): the app's own files, network first, kept so the app loads
// offline. It never answers /api/, /mcp or the event stream: those carry a person's data, which only that person's pack
// in the page holds (web/offline.js). No build step; bump SHELL when the shell's file list changes.
const SHELL = "wwos-shell-v10";
const FILES = ["/", "/index.html", "/app.js", "/asset-views.js", "/styles.css", "/overview.js", "/board.js", "/board-comments.js", "/board-agent.js", "/offline.js", "/undo.js", "/context-pack.js", "/mcp-connect.js", "/adapt.js", "/render.js", "/runs.js", "/capture.js", "/dream.js"];
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).catch(() => {})); });
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== self.location.origin || u.pathname.startsWith("/api/") || u.pathname === "/mcp") return;
  e.respondWith(fetch(r).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(r, copy)); }
    return res;
  }, () => caches.match(r).then((hit) => hit || (r.mode === "navigate" ? caches.match("/index.html") : Response.error()))));
});
