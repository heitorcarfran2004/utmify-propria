// Service worker do web app: deixa instalar na tela inicial e abre a casca do painel mesmo com internet ruim.
// Dados (/api, /webhook) sempre vem da rede, nunca do cache.
const CACHE = 'painel-v26';
const CASCA = ['/', '/app.css', '/app.js', '/ofertas.js', '/produtividade.js', '/apps.js', '/remoto.js', '/reset.js', '/social.js', '/automacoes.js', '/disparos.js', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CASCA)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/webhook')) return;
  // rede primeiro (sempre a versao nova); sem rede, o que estiver guardado
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok && (req.mode === 'navigate' || CASCA.includes(url.pathname))) {
        const copia = res.clone();
        caches.open(CACHE).then((c) => c.put(req.mode === 'navigate' ? '/' : req, copia));
      }
      return res;
    }).catch(() => caches.match(req.mode === 'navigate' ? '/' : req).then((r) => r || caches.match('/')))
  );
});
