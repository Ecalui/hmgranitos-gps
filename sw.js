/* HMGRANITOS GPS — service worker (offline-first)
   - Ficheiros da app: tenta a rede primeiro (3 s) e cai para a cache → actualizações chegam sozinhas,
     e sem rede a app abre na mesma.
   - Bibliotecas/fontes externas: cache primeiro, actualiza em segundo plano.
   - Supabase (API/login): NUNCA é interceptado.
   Para forçar todos os dispositivos a renovar a cache, muda VERSION. */
const VERSION = 'hm-v2';
const CORE_CACHE = VERSION + '-core';
const EXT_CACHE = VERSION + '-ext';
const NET_TIMEOUT = 3000;

const CORE = [
  './', 'index.html', 'sync.js', 'supabase-config.js', 'migrar.html',
  'vendor/supabase.js', 'vendor/jspdf.umd.min.js', 'vendor/jspdf.plugin.autotable.min.js', 'vendor/xlsx.full.min.js',
  'manifest.webmanifest', 'favicon.svg', 'favicon-32.png', 'apple-touch-icon-180.png',
  'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CORE_CACHE).then(function (c) {
      return Promise.all(CORE.map(function (u) {
        return c.add(new Request(u, { cache: 'reload' })).catch(function () { console.warn('[SW] não guardou', u); });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      // só apaga caches NOSSAS e antigas ("hm-…"); a cache é partilhada por todas as apps do mesmo endereço
      return Promise.all(keys.filter(function (k) { return k.indexOf('hm-') === 0 && k.indexOf(VERSION + '-') !== 0; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function withTimeout(p, ms) {
  return new Promise(function (resolve, reject) {
    var t = setTimeout(function () { reject(new Error('timeout')); }, ms);
    p.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
  });
}

async function networkFirst(req) {
  var cache = await caches.open(CORE_CACHE);
  try {
    var res = await withTimeout(fetch(req.mode === 'navigate' ? req.url : req, { cache: 'no-cache' }), NET_TIMEOUT);
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    var hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      hit = (await cache.match('index.html')) || (await cache.match('./'));
      if (hit) return hit;
    }
    return Response.error();
  }
}

async function staleWhileRevalidate(req) {
  var cache = await caches.open(EXT_CACHE);
  var hit = await cache.match(req);
  var net = fetch(req).then(function (res) {
    if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
    return res;
  }).catch(function () { return null; });
  return hit || (await net) || Response.error();
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (/(^|\.)supabase\.(co|in)$/.test(url.hostname)) return;          // API e login: sempre pela rede
  if (url.origin === self.location.origin) { e.respondWith(networkFirst(req)); return; }
  if (/(^|\.)(googleapis|gstatic)\.com$/.test(url.hostname) || url.hostname === 'cdnjs.cloudflare.com') {
    e.respondWith(staleWhileRevalidate(req));
  }
});
