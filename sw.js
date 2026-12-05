// Network-first: có mạng thì luôn hỏi máy chủ bản mới nhất (bỏ qua bộ nhớ đệm HTTP),
// offline thì dùng bản đã lưu.
const CACHE = 'sothuchi-v11';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'calc.js', 'store.js', 'sync.js', 'scan.js', 'manifest.webmanifest', 'icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const key = url.origin + url.pathname; // bỏ ?query/#hash khi lưu
  e.respondWith(
    fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' })
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
        return res;
      })
      .catch(() => caches.match(key).then((r) => r || caches.match(new URL('index.html', self.registration.scope).href)))
  );
});
