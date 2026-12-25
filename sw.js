// زاد — service worker بسيط: يخزّن واجهة التطبيق للفتح من الشاشة الرئيسية،
// ويسيب طلبات سوبا بيس للشبكة على طول (بيانات حية، مفيش تخزين قديم).
const CACHE = "zad-v5";
const SHELL = ["./", "./index.html", "./style.css", "./app.js", "./manifest.json", "./logo.jpg", "./splash.mp4", "./icons/icon-192.png", "./icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Supabase + CDN: network only, never cached.
  if (url.hostname.includes("supabase.co") || url.hostname.includes("jsdelivr.net") || url.hostname.includes("googleapis.com") || url.hostname.includes("gstatic.com")) {
    return;
  }
  if (e.request.method !== "GET") return;
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match("./index.html")))
  );
});
