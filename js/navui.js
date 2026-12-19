/* global maplibregl */
// Navigasyon arayüzü: arama → rota önizleme → navigasyon.
import { $, settings, toast, logError, fmtDist } from './util.js';
import * as search from './search.js';
import * as voice from './voice.js';
import { fetchRoutes } from './route.js';
import { NavSession, maneuverIcon } from './nav.js';

const NAV_KEY = 'viraj.nav';
const REROUTE_GAP_MS = 8000;

let ctx;               // app.js'ten gelen yardımcılar
let mode = 'idle';     // idle | preview | nav
let dest = null;
let routes = [];
let sel = 0;
let session = null;
let rerouting = false;
let lastRerouteAt = 0;
let lastK = -1;
let flags = {};
let destMarker = null;
let routeReq = 0;

export const isNavigating = () => mode === 'nav';
export const isBusy = () => mode !== 'idle';

/* ---------- biçimlendirme ---------- */
function fmtMin(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  if (m < 60) return `${m} dk`;
  return `${Math.floor(m / 60)} sa ${m % 60} dk`;
}
const fmtClock = (ts) => new Date(ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
function fmtShort(m) {
  if (m >= 1000) return `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace('.', ',')} km`;
  if (m >= 100) return `${Math.round(m / 50) * 50} m`;
  return `${Math.max(0, Math.round(m / 10) * 10)} m`;
}

/* ---------- harita katmanları ---------- */
const EMPTY = { type: 'FeatureCollection', features: [] };
const lineFeature = (r) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: r.coords } });

function addLayers() {
  const map = ctx.map;
  const before = map.getLayer('live-casing') ? 'live-casing' : undefined;
  map.addSource('route-alt', { type: 'geojson', data: EMPTY });
  map.addSource('route', { type: 'geojson', data: EMPTY });
  map.addLayer({
    id: 'route-alt', type: 'line', source: 'route-alt',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#7d8590', 'line-width': 7, 'line-opacity': 0.8 },
  }, before);
  map.addLayer({
    id: 'route-casing', type: 'line', source: 'route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#0a2a5c', 'line-width': 12 },
  }, before);
  map.addLayer({
    id: 'route', type: 'line', source: 'route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#3d8bff', 'line-width': 8 },
  }, before);
  drawRoutes();
}

function drawRoutes() {
  const map = ctx.map;
  const main = map.getSource('route');
  const alt = map.getSource('route-alt');
  if (!main || !alt) return;
  if (mode === 'idle' || !routes.length) { main.setData(EMPTY); alt.setData(EMPTY); return; }
  main.setData(lineFeature(routes[sel]));
  alt.setData(mode === 'preview'
    ? { type: 'FeatureCollection', features: routes.filter((_, i) => i !== sel).map(lineFeature) }
    : EMPTY);
}

function setDestMarker() {
  destMarker?.remove();
  destMarker = null;
  if (!dest) return;
  const el = document.createElement('div');
  el.innerHTML = `<svg viewBox="0 0 32 44" width="34" height="46"><path d="M16 1C7.7 1 1 7.7 1 16c0 11 15 27 15 27s15-16 15-27C31 7.7 24.3 1 16 1z" fill="#ff3b30" stroke="#fff" stroke-width="2.5"/><circle cx="16" cy="16" r="5.5" fill="#fff"/></svg>`;
  destMarker = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([dest.lon, dest.lat]).addTo(ctx.map);
}

/* ---------- mod geçişleri ---------- */
function setMode(m) {
  mode = m;
  document.body.classList.toggle('previewing', m === 'preview');
  document.body.classList.toggle('navigating', m === 'nav');
  $('#route-sheet').classList.toggle('hidden', m !== 'preview');
  $('#nav-banner').classList.toggle('hidden', m !== 'nav');
  $('#btn-mute').classList.toggle('hidden', m !== 'nav');
  drawRoutes();
  ctx.onModeChange(m);
}

/* ---------- arama ---------- */
let searchCtrl = null;
let searchTimer = null;

function openSearch() {
  $('#search-panel').classList.remove('hidden');
  const input = $('#search-input');
  input.value = '';
  renderPlaces(search.recent(), 'Son hedefler');
  setTimeout(() => input.focus(), 50);
}
function closeSearch() {
  $('#search-panel').classList.add('hidden');
  $('#search-input').blur();
}

function renderPlaces(list, title) {
  const box = $('#search-results');
  box.innerHTML = '';
  if (title && list.length) {
    const h = document.createElement('div');
    h.className = 'list-label';
    h.textContent = title;
    box.appendChild(h);
  }
  const pos = ctx.getPos();
  for (const p of list) {
    const b = document.createElement('button');
    b.className = 'place';
    b.innerHTML = '<small></small><b></b><span></span>';
    b.querySelector('b').textContent = p.name;
    b.querySelector('span').textContent = p.detail || '';
    if (pos) {
      const d = Math.hypot((p.lat - pos.lat) * 110.5, (p.lon - pos.lon) * 111.3 * Math.cos(pos.lat * Math.PI / 180));
      b.querySelector('small').textContent = fmtDist(d * 1000);
    }
    b.addEventListener('click', () => { closeSearch(); selectDest(p); });
    box.appendChild(b);
  }
}

function onSearchInput() {
  const q = $('#search-input').value.trim();
  clearTimeout(searchTimer);
  searchCtrl?.abort();
  if (q.length < 2) { renderPlaces(search.recent(), 'Son hedefler'); return; }
  searchTimer = setTimeout(async () => {
    const ctrl = new AbortController();
    searchCtrl = ctrl;
    const near = ctx.getPos();
    let results = [];
    let failed = 0;
    const show = () => {
      if (ctrl.signal.aborted) return;
      if (results.length) renderPlaces(results);
    };
    // 1) Photon: hızlı
    try { results = await search.search(q, near, ctrl.signal); show(); }
    catch (e) { if (e.name === 'AbortError') return; failed++; }
    // 2) Nominatim: Türkçe adreslerde daha iyi, sonuçları ekle
    try { results = search.merge(results, await search.searchNominatim(q, near, ctrl.signal)); show(); }
    catch (e) { if (e.name === 'AbortError') return; failed++; }
    if (ctrl.signal.aborted || results.length) return;
    $('#search-results').innerHTML = failed === 2
      ? '<div class="empty">Arama yapılamadı. İnternet bağlantını kontrol et.</div>'
      : '<div class="empty">Sonuç bulunamadı. Farklı yazmayı dene ya da haritada basılı tutarak seç.</div>';
  }, 450);
}

/* ---------- rota önizleme ---------- */
export async function selectDest(place) {
  if (mode === 'nav') return;
  dest = place;
  search.remember(place);
  routes = [];
  sel = 0;
  $('#rs-name').textContent = place.name;
  $('#rs-detail').textContent = place.detail || '';
  setMode('preview');
  setDestMarker();
  ctx.setFollow(false);
  // Takip kamerasının kalıcı kenar boşluklarını sıfırla (yoksa rota sığdırma başarısız olur).
  const zero = { top: 0, bottom: 0, left: 0, right: 0 };
  ctx.map.easeTo({ center: [place.lon, place.lat], zoom: 13, bearing: 0, pitch: 0, padding: zero, duration: 600 });
  await computeRoutes();
}

async function computeRoutes() {
  const req = ++routeReq;
  const from = ctx.getPos();
  $('#rs-go').disabled = true;
  $('#rs-routes').innerHTML = '';
  if (!from) { $('#rs-status').textContent = 'Konumun bekleniyor…'; return; }
  $('#rs-status').textContent = 'Rota hesaplanıyor…';
  try {
    const list = await fetchRoutes(from, dest, { highways: settings.get('highways'), tolls: settings.get('tolls') });
    if (req !== routeReq || mode !== 'preview') return;
    routes = list;
    sel = 0;
    $('#rs-status').textContent = '';
    renderRouteCards();
    drawRoutes();
    fitRoutes();
    $('#rs-go').disabled = false;
  } catch (e) {
    if (req !== routeReq) return;
    $('#rs-status').textContent = `Rota bulunamadı: ${e.message}`;
  }
}

function renderRouteCards() {
  const box = $('#rs-routes');
  box.innerHTML = '';
  routes.forEach((r, i) => {
    const b = document.createElement('button');
    b.className = `route-card${i === sel ? ' sel' : ''}`;
    const tags = [];
    if (i === 0) tags.push('Önerilen');
    if (r.hasHighway) tags.push('Otoyol');
    if (r.hasToll) tags.push('Ücretli');
    if (r.hasFerry) tags.push('Feribot');
    b.innerHTML = `<div class="rt">${fmtMin(r.time)}</div>
      <div class="rd">${fmtDist(r.length)}<br>${fmtClock(Date.now() + r.time * 1000)}</div>
      <div class="tags">${tags.map((t) => `<span class="tag">${t}</span>`).join('')}</div>`;
    b.addEventListener('click', () => { sel = i; renderRouteCards(); drawRoutes(); });
    box.appendChild(b);
  });
}

function fitRoutes() {
  const b = new maplibregl.LngLatBounds();
  routes.forEach((r) => r.coords.forEach((c) => b.extend(c)));
  const pos = ctx.getPos();
  if (pos) b.extend([pos.lon, pos.lat]);
  // Panelin üstünde kalan alana sığdır (en az 160 px harita alanı bırak).
  const h = ctx.map.getContainer().clientHeight;
  const sheetH = $('#route-sheet').offsetHeight;
  const bottom = Math.max(20, Math.min(sheetH + 20, h - 50 - 160));
  ctx.map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
  ctx.map.fitBounds(b, {
    padding: { top: 50, bottom, left: 30, right: 30 },
    bearing: 0, pitch: 0, duration: 700, maxZoom: 16,
  });
}

function cancelPreview() {
  routeReq++;
  dest = null;
  routes = [];
  setDestMarker();
  setMode('idle');
  ctx.setFollow(true);
}

/* ---------- navigasyon ---------- */
async function startNav() {
  voice.prime(); // iOS: ilk konuşma dokunuşun içinde başlamalı
  if (!routes.length) return;
  const route = routes[sel];
  session = new NavSession(route, dest);
  routes = [route];
  sel = 0;
  lastK = -1;
  flags = {};
  localStorage.setItem(NAV_KEY, JSON.stringify({ dest }));
  setMode('nav');
  renderBanner(null);
  ctx.setFollow(true);
  voice.say(route.maneuvers[0]?.pre);
  await ctx.onNavStart();
}

export function endNav(silent) {
  session = null;
  dest = null;
  routes = [];
  routeReq++;
  localStorage.removeItem(NAV_KEY);
  setDestMarker();
  setMode('idle');
  if (!silent) voice.stop();
}

async function reroute(fix) {
  if (rerouting) return;
  rerouting = true;
  lastRerouteAt = Date.now();
  $('#nav-banner').classList.add('off');
  $('#nb-text').textContent = 'Yeni rota hesaplanıyor…';
  if (session) voice.say('Yeni rota hesaplanıyor');
  try {
    const from = { lat: fix.lat, lon: fix.lon, hdg: (fix.spd ?? 0) > 2 ? fix.hdg : null };
    const [route] = await fetchRoutes(from, dest, {
      highways: settings.get('highways'), tolls: settings.get('tolls'), alternates: 0,
    });
    if (mode !== 'nav') return;
    session = new NavSession(route, dest);
    routes = [route];
    sel = 0;
    lastK = -1;
    flags = {};
    drawRoutes();
  } catch (e) {
    logError('reroute', e);
    $('#nb-text').textContent = `Rota alınamadı: ${e.message}`;
  } finally {
    rerouting = false;
    $('#nav-banner').classList.remove('off');
  }
}

function speak(info, fix) {
  const v = Math.max(fix.spd ?? 0, 5);
  const nearDist = Math.max(40, v * 7);             // ~7 sn kala
  const farDist = v > 22 ? 1500 : v > 13 ? 700 : 350;
  const { next, distToNext } = info;

  if (info.k !== lastK) {
    // Yeni manevraya geçildi: uzun düz yol varsa söyle.
    if (lastK >= 0 && info.current?.post && distToNext > 1500) voice.say(info.current.post);
    lastK = info.k;
    flags = {};
  }
  if (!flags.far && distToNext <= farDist && distToNext > nearDist * 2) {
    voice.say(`${voice.spokenDist(distToNext)} sonra, ${next.alert}`);
    flags.far = true;
  }
  if (!flags.near && distToNext <= nearDist) {
    voice.say(next.pre);
    flags.near = true;
  }
}

function renderBanner(info) {
  if (!info) {
    $('#nb-icon').innerHTML = '';
    $('#nb-dist').textContent = '';
    $('#nb-text').textContent = session ? 'Rotaya gidin' : 'Rota hesaplanıyor…';
    $('#nb-then').classList.add('hidden');
    return;
  }
  const { next, after, distToNext } = info;
  $('#nb-icon').innerHTML = maneuverIcon(next);
  $('#nb-dist').textContent = fmtShort(distToNext);
  // Yol kodu (D-100, 34-11, O-1) tek başına anlamsız: tabela ya da talimatı göster.
  const isRef = /^[A-ZÇĞİÖŞÜ]{0,2}-?\d+(-\d+)?$/.test(next.street.trim());
  $('#nb-text').textContent = (next.street && !isRef) ? next.street : (next.sign || next.text);
  const cum = session.route.cum;
  const showThen = after && cum[after.idx] - cum[next.idx] < 400;
  $('#nb-then').classList.toggle('hidden', !showThen);
  if (showThen) $('#nb-then-icon').innerHTML = maneuverIcon(after);
}

function renderStats(info) {
  $('#lbl-1').textContent = 'Kalan';
  $('#lbl-2').textContent = 'Varış';
  $('#lbl-3').textContent = 'Süre';
  $('#stat-dist').textContent = fmtDist(info.remaining);
  $('#stat-time').textContent = fmtClock(Date.now() + info.remainingTime * 1000);
  $('#stat-max').textContent = fmtMin(info.remainingTime);
}

/**
 * Her GPS konumunda app.js çağırır. Rotaya oturtulmuş konumu döner (yoksa null).
 */
export function update(fix) {
  if (mode !== 'nav') return null;
  try {
    if (!session) {
      if (!rerouting && Date.now() - lastRerouteAt > REROUTE_GAP_MS) reroute(fix);
      return null;
    }
    const info = session.update(fix);
    if (info.arrived) {
      voice.say('Hedefinize ulaştınız');
      toast('Hedefe ulaştın 🏁', 4000);
      endNav(true);
      return null;
    }
    if (info.offRoute && Date.now() - lastRerouteAt > REROUTE_GAP_MS) {
      reroute(fix);
      return null;
    }
    if (!rerouting) {
      renderBanner(info);
      speak(info, fix);
    }
    renderStats(info);
    return info.onRoute ? session.snapped : null;
  } catch (e) {
    logError('nav.update', e);
    return null;
  }
}

/* ---------- uzun basma ile hedef seçme ---------- */
function bindLongPress() {
  const map = ctx.map;
  const el = map.getCanvasContainer();
  let timer = null;
  let start = null;
  const cancel = () => { clearTimeout(timer); timer = null; };
  el.addEventListener('touchstart', (e) => {
    if (mode === 'nav' || e.touches.length !== 1) { cancel(); return; }
    const t = e.touches[0];
    const rect = el.getBoundingClientRect();
    start = { x: t.clientX - rect.left, y: t.clientY - rect.top };
    cancel();
    timer = setTimeout(async () => {
      timer = null;
      navigator.vibrate?.(30);
      const ll = map.unproject([start.x, start.y]);
      toast('Hedef seçildi', 1200);
      selectDest(await search.reverse(ll.lat, ll.lng));
    }, 650);
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!timer || !start) return;
    const t = e.touches[0];
    const rect = el.getBoundingClientRect();
    if (Math.hypot(t.clientX - rect.left - start.x, t.clientY - rect.top - start.y) > 12) cancel();
  }, { passive: true });
  el.addEventListener('touchend', cancel);
  el.addEventListener('touchcancel', cancel);
  // Bilgisayarda sağ tık
  map.on('contextmenu', async (e) => {
    if (mode === 'nav') return;
    selectDest(await search.reverse(e.lngLat.lat, e.lngLat.lng));
  });
}

function renderMute() {
  const on = voice.enabled();
  $('#btn-mute').style.color = on ? 'var(--accent)' : 'var(--muted)';
  $('#mute-path').setAttribute('d', on
    ? 'M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z'
    : 'M4 9v6h4l5 4V5L8 9H4zm12.6 0L15 10.6 16.4 12 15 13.4l1.6 1.6L18 13.4l1.4 1.6 1.6-1.6L19.4 12 21 10.6 19.4 9 18 10.6z');
}

/* ---------- kurulum ---------- */
export function init(c) {
  ctx = c;
  ctx.map.on('style.load', addLayers);

  $('#btn-search').addEventListener('click', openSearch);
  $('#search-cancel').addEventListener('click', closeSearch);
  $('#search-input').addEventListener('input', onSearchInput);
  $('#search-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  $('#rs-cancel').addEventListener('click', cancelPreview);
  $('#rs-go').addEventListener('click', startNav);
  $('#nb-close').addEventListener('click', () => {
    if (confirm('Navigasyon bitirilsin mi?')) endNav();
  });
  $('#btn-mute').addEventListener('click', () => {
    settings.set('voice', !voice.enabled());
    renderMute();
    if (voice.enabled()) voice.say('Ses açık');
  });
  window.addEventListener('settings', (e) => {
    const { key } = e.detail;
    if ((key === 'highways' || key === 'tolls') && mode === 'preview') computeRoutes();
    if (key === 'voice') renderMute();
  });
  renderMute();
  bindLongPress();

  // Yeniden yüklemede yarım kalan navigasyonu sürdür (rota ilk konumda yeniden hesaplanır).
  try {
    const saved = JSON.parse(localStorage.getItem(NAV_KEY) || 'null');
    if (saved?.dest) {
      dest = saved.dest;
      setDestMarker();
      setMode('nav');
      renderBanner(null);
    }
  } catch { localStorage.removeItem(NAV_KEY); }
}
