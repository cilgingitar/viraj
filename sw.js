// Viraj service worker
// - Uygulama dosyaları: önce ağ (güncellemeler hemen gelsin), ağ yoksa/yavaşsa önbellek.
// - Harita karoları: önce önbellek (sürümlü URL'ler, değişmez). Gidilen yerler çevrimdışı da görünür.

const VERSION = 'v0.2.0';
const APP_CACHE = `viraj-app-${VERSION}`;
const TILE_CACHE = 'viraj-tiles-v1';
const MAX_TILES = 6000;

const APP_FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/util.js', 'js/db.js', 'js/geo.js', 'js/lean.js', 'js/recorder.js', 'js/map.js', 'js/gpx.js',
  'js/route.js', 'js/search.js', 'js/voice.js', 'js/nav.js', 'js/navui.js',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP_CACHE).then((c) => c.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('viraj-app-') && k !== APP_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

function timeout(ms) { return new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms)); }

async function networkFirst(req) {
  const cache = await caches.open(APP_CACHE);
  try {
    const res = await Promise.race([fetch(req), timeout(4000)]);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') return cache.match('index.html');
    throw new Error('offline');
  }
}

let tilePuts = 0;
async function trimTiles() {
  const cache = await caches.open(TILE_CACHE);
  const keys = await cache.keys();
  const extra = keys.length - MAX_TILES;
  for (let i = 0; i < extra; i++) await cache.delete(keys[i]);
}

async function tileCacheFirst(req) {
  const cache = await caches.open(TILE_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    cache.put(req, res.clone());
    if (++tilePuts % 200 === 0) trimTiles();
  }
  return res;
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(TILE_CACHE);
  const hit = await cache.match(req);
  const net = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => hit);
  return hit || net;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    e.respondWith(networkFirst(req));
    return;
  }
  if (url.hostname === 'tiles.openfreemap.org') {
    // Karolar, fontlar, sprite'lar ve sürümlü veri değişmez → önce önbellek.
    // Stil ve TileJSON (planet) güncellenebilir → önbellekten ver, arkada yenile.
    const immutable = /\.(pbf|png|webp|jpg)$/.test(url.pathname) || url.pathname.includes('/sprites/');
    e.respondWith(immutable ? tileCacheFirst(req) : staleWhileRevalidate(req));
  }
});
