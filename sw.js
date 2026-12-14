// 離線快取：程式更新時改 CACHE 版本號
const CACHE = 'site-diary-v0.6.0';
const FILES = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/app.js', './js/db.js', './js/model.js', './js/services.js', './js/ui.js', './js/pdf.js', './js/render.js', './js/docx.js', './js/photo.js', './js/report.js', './js/export07.js', './js/boq.js', './js/vendor/xlsx.full.min.js', './js/vendor/jszip.min.js',
  './js/vendor/pdf-lib.min.js', './js/vendor/fontkit.umd.min.js', './fonts/NotoSansTC-Regular.ttf',
  './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))) /* 略過瀏覽器快取，確保整組都是新版 */).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// 先用快取（離線可用），背景再更新
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => {
    const net = fetch(e.request).then((res) => {
      if (res.ok && new URL(e.request.url).origin === location.origin) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => hit);
    return hit || net;
  }));
});
