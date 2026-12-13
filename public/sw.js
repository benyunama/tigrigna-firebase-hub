/* Tigrigna Proverbs PWA Service Worker — 100% Offline-First App Shell */
const CACHE_NAME = 'tigrigna-proverbs-v5.6.4';
const PRECACHE_URLS = [
  './',
  './index.html',
  './styles.css?v=5.6.3',
  './app.js?v=5.6.3',
  './community-sync.js?v=5.6.3',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './fonts/NotoSansEthiopic-Regular.ttf',
  './fonts/NotoSansEthiopic-Bold.ttf',
  './data/proverbs.json',
  './data/scenarios_v2.json'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Never intercept cross-origin APIs (Firestore REST, etc.)
  if (url.origin !== self.location.origin) return;

  // Never intercept sibling LEON sub-apps (/sports, /ai, /scramble, /riddles)
  if (/^\/(sports|ai|scramble|riddles)(?:\/|$)/.test(url.pathname)) return;

  // Static immutable fonts & icons: cache-first
  if (url.pathname.includes('/fonts/') || url.pathname.includes('/icons/')) {
    event.respondWith(
      caches.match(req).then(cached => cached || fetch(req).then(res => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(req, clone));
        }
        return res;
      }))
    );
    return;
  }

  // App shell & data: network-first (bypassing stale HTTP cache), instant offline fallback
  event.respondWith(
    fetch(req, { cache: 'no-cache' }).then(res => {
      if (res && res.ok) {
        const clone = res.clone();
        caches.open(CACHE_NAME).then(c => c.put(req, clone));
      }
      return res;
    }).catch(() => caches.match(req).then(cached => cached || caches.match('./index.html')))
  );
});
