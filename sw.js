const CACHE_VERSION = '3.0.0';
const CACHE = 'energy-gym-' + CACHE_VERSION;
const FILES = ['./','./index.html','./app.js','./core.js','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache:'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => (k.startsWith('energy-gym-') && k !== CACHE) || k === 'gym-v1').map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch:true })).then(r => r || fetch(e.request)));
});
