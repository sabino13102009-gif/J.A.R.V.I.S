// Service worker: guarda a "casca" do PWA para abrir mesmo sem o GitHub Pages. NUNCA toca em requisições ao CORE
// (outra origem) e nunca guarda dados de conversa. Atualização: mude VERSION junto com js/version.js.
const VERSION = 'jarvis-pwa-1.1.0';
const SHELL = ['./', 'index.html', 'css/style.css', 'manifest.webmanifest', 'js/main.js', 'js/core-client.js', 'js/chat.js',
  'js/panels.js', 'js/voice.js', 'js/util.js', 'js/version.js', 'icons/icon-192.png', 'icons/icon-512.png',
  'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;   // CORE e terceiros passam direto
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then(r => { if (r.ok) cache.put(req, r.clone()); return r; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }                       // stale-while-revalidate
    return (await net) || (req.mode === 'navigate' ? cache.match('index.html') : Response.error());
  })());
});
