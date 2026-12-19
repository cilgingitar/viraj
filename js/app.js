/* global maplibregl */
import { $, $$, fmtDist, fmtDuration, fmtDate, fmtNum, kmh, haversine, settings, toast, logError } from './util.js';
import * as db from './db.js';
import * as geo from './geo.js';
import * as lean from './lean.js';
import * as rec from './recorder.js';
import { createMap, styleUrl, lineGeoJSON, speedSegmentsGeoJSON, boundsOf, SPEED_BANDS } from './map.js';
import { shareGpx } from './gpx.js';
import * as navui from './navui.js';

const VERSION = '0.2.0';
const STALE_MS = 5000;

window.addEventListener('error', (e) => logError('window', e.error || e.message));
window.addEventListener('unhandledrejection', (e) => logError('promise', e.reason));

/* ================= Durum ================= */
let lastFix = null;
let lastFixAt = 0;
let lastHdg = 0;
let shown = null;   // ekranda gösterilen (titreşimden arındırılmış) konum
let camPos = null;  // kameranın takip ettiği konum {lat, lon, spd, hdg}
let follow = true;
let userZoomAt = 0;
let firstFix = true;
let currentTab = 'ride';
let detailRide = null;
let detailPoints = [];
let detailMap = null;

/* ================= Harita ================= */
const map = createMap('map');
window.viraj = { map }; // hata ayıklama için

const riderEl = document.createElement('div');
riderEl.className = 'rider';
riderEl.innerHTML = `<svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="20" fill="rgba(255,106,0,.2)"/>
  <path d="M22 6 11 36l11-6 11 6z" fill="#ff6a00" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>`;
const rider = new maplibregl.Marker({ element: riderEl, rotationAlignment: 'map', pitchAlignment: 'map' });
let riderAdded = false;

map.on('style.load', () => {
  map.addSource('live', { type: 'geojson', data: lineGeoJSON(rec.state.line) });
  map.addLayer({
    id: 'live-casing', type: 'line', source: 'live',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#000', 'line-width': 9, 'line-opacity': 0.5 },
  });
  map.addLayer({
    id: 'live-line', type: 'line', source: 'live',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ff6a00', 'line-width': 5 },
  });
});

function updateLiveLine() {
  const src = map.getSource('live');
  if (src) src.setData(lineGeoJSON(rec.state.line));
}

map.on('dragstart', (e) => { if (e.originalEvent) setFollow(false); });
map.on('rotatestart', (e) => { if (e.originalEvent) setFollow(false); });
map.on('zoomstart', (e) => { if (e.originalEvent) userZoomAt = Date.now(); });

function setFollow(on) {
  follow = on;
  $('#btn-recenter').classList.toggle('hidden', on);
  if (on && camPos) updateCamera(camPos, false);
}
$('#btn-recenter').addEventListener('click', () => { userZoomAt = 0; setFollow(true); });

function cameraPadding() {
  const h = map.getContainer().clientHeight;
  const hud = $('#hud').offsetHeight;
  const free = Math.max(100, h - hud);
  return settings.get('headingUp')
    ? { top: Math.round(free * 0.4), bottom: hud, left: 0, right: 0 }
    : { top: 0, bottom: hud, left: 0, right: 0 };
}

function updateCamera(fix, instant) {
  if (!follow || currentTab !== 'ride') return;
  const v = kmh(fix.spd) ?? 0;
  const opts = {
    center: [fix.lon, fix.lat],
    padding: cameraPadding(),
    duration: instant ? 0 : 1000,
    easing: (t) => t,
  };
  if (settings.get('headingUp')) {
    opts.bearing = fix.hdg ?? lastHdg;
    opts.pitch = 45;
  } else {
    opts.bearing = 0;
    opts.pitch = 0;
  }
  if (settings.get('autoZoom') && Date.now() - userZoomAt > 30000) {
    opts.zoom = v < 20 ? 16.5 : v < 50 ? 16 : v < 90 ? 15.3 : 14.6;
  } else if (instant) {
    opts.zoom = Math.max(map.getZoom(), 15);
  }
  map.easeTo(opts);
}

/* ================= Konum ================= */
function onFix(fix) {
  lastFix = fix;
  lastFixAt = Date.now();
  lean.setSpeed(fix.spd ?? 0);
  const moving = geo.isMoving(fix, shown);
  if (moving && fix.hdg != null) lastHdg = fix.hdg;

  // Dururken GPS kaymasıyla ok titremesin: sadece hareket varsa ya da konum
  // hata payından açıkça uzaklaştıysa ekrandaki konumu güncelle.
  if (!shown || moving || haversine(shown, fix) > Math.max(25, fix.acc * 1.5)) shown = fix;

  // Navigasyonda konumu rotaya oturt (yol üstünde düzgün akar).
  const snap = navui.update(fix);
  const pos = snap && moving ? snap : shown;
  const hdg = snap && moving ? snap.hdg : lastHdg;
  camPos = { lat: pos.lat, lon: pos.lon, spd: fix.spd, hdg };

  rider.setLngLat([pos.lon, pos.lat]).setRotation(hdg);
  if (!riderAdded) { rider.addTo(map); riderAdded = true; }
  localStorage.setItem('viraj.lastPos', JSON.stringify([fix.lon, fix.lat]));

  updateGpsChip(fix.acc);
  const v = moving && fix.spd != null ? kmh(fix.spd) : 0;
  $('#speed-val').textContent = String(Math.round(v));

  rec.addFix(fix, lean.getLean());
  updateCamera(camPos, firstFix);
  firstFix = false;
  if (!$('#banner').dataset.kind || $('#banner').dataset.kind === 'geo') hideBanner();
}

function onGeoError(err) {
  if (err.code === 1) {
    showBanner('geo', 'Konum izni kapalı. iPhone Ayarlar › Gizlilik › Konum Servisleri › Safari Web Siteleri › "Uygulamayı Kullanırken" seç.');
  } else {
    updateGpsChip(null);
  }
}

function updateGpsChip(acc) {
  const chip = $('#gps-chip');
  chip.classList.remove('good', 'fair', 'poor');
  if (acc == null) { $('#gps-text').textContent = 'GPS sinyali yok'; chip.classList.add('poor'); return; }
  chip.classList.add(acc <= 10 ? 'good' : acc <= 30 ? 'fair' : 'poor');
  $('#gps-text').textContent = `GPS ±${Math.round(acc)} m`;
}

function startGeo() { geo.startWatch(onFix, onGeoError); }

/* ================= Ekranı açık tut ================= */
let wakeLock = null;
async function updateWakeLock() {
  const want = settings.get('keepAwake') && document.visibilityState === 'visible';
  if (!('wakeLock' in navigator)) return;
  try {
    if (want && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!want && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch (e) { /* izin yoksa sessizce geç */ }
}

/* ================= Banner ================= */
function showBanner(kind, text, onTap) {
  const b = $('#banner');
  b.dataset.kind = kind;
  b.textContent = text;
  b.onclick = onTap || null;
  b.classList.remove('hidden');
}
function hideBanner() { const b = $('#banner'); b.classList.add('hidden'); b.dataset.kind = ''; }

/** Dokunuş gerektiren her şeyi tek yerden aç (iOS izinleri). */
async function ensureSensors() {
  const ok = await lean.enableMotion();
  updateWakeLock();
  navigator.storage?.persist?.().catch(() => {});
  if (!ok) toast('Hareket sensörü izni verilmedi, yatma açısı ölçülemeyecek', 3500);
  return ok;
}

/* ================= Yatma göstergesi ================= */
const GAUGE_R = 90;
const GAUGE_SCALE = 1.5; // 60° yatma = göstergede yatay
function gaugePoint(deg, r = GAUGE_R) {
  const a = (deg * GAUGE_SCALE * Math.PI) / 180; // + = sol
  return [-r * Math.sin(a), -r * Math.cos(a)];
}
(function drawTicks() {
  const g = $('#lean-ticks');
  let html = '';
  for (const d of [-60, -45, -30, -15, 0, 15, 30, 45, 60]) {
    const [x1, y1] = gaugePoint(d, 70);
    const [x2, y2] = gaugePoint(d, 80);
    html += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
    if (d && Math.abs(d) % 30 === 0) {
      const [tx, ty] = gaugePoint(d, 56);
      html += `<text x="${tx}" y="${ty + 5}">${Math.abs(d)}</text>`;
    }
  }
  g.innerHTML = html;
}());

function arcPath(deg, left) {
  if (deg < 1) return '';
  const [x, y] = gaugePoint(left ? deg : -deg);
  return `M 0 ${-GAUGE_R} A ${GAUGE_R} ${GAUGE_R} 0 0 ${left ? 0 : 1} ${x.toFixed(1)} ${y.toFixed(1)}`;
}

function renderLean(l) {
  const clamped = Math.max(-60, Math.min(60, l));
  $('#lean-needle').setAttribute('transform', `rotate(${-clamped * GAUGE_SCALE})`);
  const a = Math.round(Math.abs(l));
  $('#lean-val').textContent = a < 1 ? '0°' : `${l > 0 ? 'S' : 'Ğ'} ${a}°`;
  const r = rec.state.ride;
  const mL = r?.maxLeanL || 0;
  const mR = r?.maxLeanR || 0;
  $('#lean-maxL-val').textContent = mL;
  $('#lean-maxR-val').textContent = mR;
  $('#lean-maxL').setAttribute('d', arcPath(Math.min(60, mL), true));
  $('#lean-maxR').setAttribute('d', arcPath(Math.min(60, mR), false));
}

/* ================= HUD döngüsü ================= */
setInterval(() => {
  const stale = Date.now() - lastFixAt > STALE_MS;
  if (stale) {
    $('#speed-val').textContent = '–';
    if (lastFixAt) updateGpsChip(null);
    lean.setSpeed(0);
  }
  const speed = stale ? 0 : (lastFix?.spd ?? 0);
  const l = lean.getLean();
  rec.trackLean(l, speed);
  renderLean(l);

  const r = rec.state.ride;
  if (r) {
    const end = r.status === 'recording' ? Date.now() : r.end;
    if (!navui.isNavigating()) $('#stat-time').textContent = fmtDuration(end - r.start);
    $('#rec-text').textContent = r.status === 'recording' ? `KAYIT ${fmtDuration(Date.now() - r.start)}` : 'DURAKLATILDI';
  }
}, 200);

function renderRideState() {
  const r = rec.state.ride;
  $('#btn-start').classList.toggle('hidden', !!r);
  $('#btn-pause').classList.toggle('hidden', !r);
  $('#btn-stop').classList.toggle('hidden', !r);
  $('#rec-chip').classList.toggle('hidden', !r);
  $('#rec-chip').classList.toggle('paused', r?.status === 'paused');
  $('#btn-pause').textContent = r?.status === 'paused' ? 'DEVAM' : 'DURAKLAT';
  updateLiveLine();
  if (navui.isNavigating()) return; // alttaki kutular navigasyon bilgisini gösteriyor
  $('#lbl-1').textContent = 'Mesafe';
  $('#lbl-2').textContent = 'Süre';
  $('#lbl-3').textContent = 'Maks';
  $('#stat-dist').textContent = fmtDist(r?.dist || 0);
  $('#stat-max').textContent = fmtNum(kmh(r?.maxSpd || 0));
  if (!r) $('#stat-time').textContent = '0:00';
}
rec.onChange(renderRideState);

/* ================= Butonlar ================= */
$('#btn-start').addEventListener('click', async () => {
  await ensureSensors();
  if (!lean.isCalibrated()) toast('İpucu: Ayarlar\'dan yatma sensörünü kalibre et', 3000);
  await rec.start();
  toast('Kayıt başladı');
});

$('#btn-pause').addEventListener('click', async () => {
  if (rec.isRecording()) await rec.pause();
  else await rec.resume();
});

// Bitir: eldivenle yanlışlıkla basmamak için 1,2 sn basılı tut.
(function holdToStop() {
  const btn = $('#btn-stop');
  let timer = null;
  const cancel = () => { clearTimeout(timer); timer = null; btn.classList.remove('holding'); };
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    btn.classList.add('holding');
    timer = setTimeout(async () => {
      cancel();
      navigator.vibrate?.(60);
      const ride = await rec.stop();
      if (ride) { toast('Sürüş kaydedildi'); openDetail(ride.id); }
      else toast('Sürüş çok kısaydı, kaydedilmedi');
    }, 1200);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, cancel));
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}());

/* ================= Sekmeler ================= */
function showView(id) {
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${id}`));
}
function switchTab(tab) {
  currentTab = tab;
  $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  showView(tab);
  if (tab === 'ride') { map.resize(); if (lastFix) updateCamera(lastFix, true); }
  if (tab === 'history') renderHistory();
  if (tab === 'settings') renderSettings();
}
$$('.tabbar button').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

/* ================= Geçmiş ================= */
async function renderHistory() {
  const rides = await db.allRides();
  const done = rides.filter((r) => r.status === 'done');
  const totalDist = done.reduce((s, r) => s + r.dist, 0);
  const totalMove = done.reduce((s, r) => s + r.moving, 0);
  $('#history-summary').innerHTML = `
    <div><label>Sürüş</label><b>${done.length}</b></div>
    <div><label>Toplam</label><b>${fmtDist(totalDist)}</b></div>
    <div><label>Sürüş süresi</label><b>${fmtDuration(totalMove)}</b></div>`;

  const list = $('#history-list');
  if (!rides.length) {
    list.innerHTML = '<div class="empty">Henüz sürüş yok.<br>Sürüş sekmesinden <b>BAŞLAT</b>\'a bas.</div>';
    return;
  }
  list.innerHTML = '';
  for (const r of rides) {
    const card = document.createElement('button');
    card.className = 'ride-card';
    const active = r.status !== 'done';
    card.innerHTML = `
      <div class="t"><span></span>${active ? '<span class="badge">kayıtta</span>' : ''}</div>
      <div class="d">${fmtDate(r.start)}</div>
      <div class="m">
        <span><b>${fmtDist(r.dist)}</b></span>
        <span><b>${fmtDuration(r.moving)}</b></span>
        <span>maks <b>${fmtNum(kmh(r.maxSpd))}</b> km/sa</span>
        <span>∠ <b>${Math.max(r.maxLeanL, r.maxLeanR)}°</b></span>
      </div>`;
    card.querySelector('.t span').textContent = r.name || rideTitle(r);
    card.addEventListener('click', () => (active ? switchTab('ride') : openDetail(r.id)));
    list.appendChild(card);
  }
}

function rideTitle(r) {
  const h = new Date(r.start).getHours();
  const part = h < 6 ? 'Gece' : h < 12 ? 'Sabah' : h < 17 ? 'Öğleden sonra' : h < 21 ? 'Akşam' : 'Gece';
  return `${part} sürüşü`;
}

/* ================= Detay ================= */
async function openDetail(id) {
  const ride = await db.getRide(id);
  if (!ride) { toast('Sürüş bulunamadı'); return; }
  detailRide = ride;
  detailPoints = await db.getPoints(id);

  currentTab = 'history';
  $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === 'history'));
  showView('detail');
  $('#view-detail').scrollTop = 0;
  $('#detail-title').textContent = ride.name || rideTitle(ride);

  const avg = ride.moving ? ride.dist / (ride.moving / 1000) : 0;
  const alts = detailPoints.map((p) => p.alt).filter((a) => a != null);
  const stats = [
    ['Mesafe', fmtDist(ride.dist)],
    ['Tarih', new Date(ride.start).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' })],
    ['Hareket süresi', fmtDuration(ride.moving)],
    ['Toplam süre', fmtDuration(ride.end - ride.start)],
    ['Ort. hız', `${fmtNum(kmh(avg))} km/sa`],
    ['Maks hız', `${fmtNum(kmh(ride.maxSpd))} km/sa`],
    ['Maks yatma sol', `${ride.maxLeanL}°`],
    ['Maks yatma sağ', `${ride.maxLeanR}°`],
  ];
  if (alts.length) {
    stats.push(['En yüksek', `${fmtNum(Math.max(...alts))} m`], ['En alçak', `${fmtNum(Math.min(...alts))} m`]);
  }
  $('#detail-stats').innerHTML = stats.map(([k, v]) => `<div><label>${k}</label><b>${v}</b></div>`).join('');
  $('#speed-legend').innerHTML = SPEED_BANDS.map((b) => `<span><i style="background:${b.color}"></i>${b.label}</span>`).join('') + '<span>km/sa</span>';

  renderDetailMap();
}

function renderDetailMap() {
  if (!detailMap) {
    detailMap = createMap('detail-map', { interactive: true, pitchWithRotate: false, dragRotate: false });
    detailMap.on('style.load', () => {
      detailMap.addSource('track', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      detailMap.addSource('ends', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      detailMap.addLayer({
        id: 'track-casing', type: 'line', source: 'track',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#000', 'line-width': 7, 'line-opacity': 0.5 },
      });
      detailMap.addLayer({
        id: 'track', type: 'line', source: 'track',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': 4 },
      });
      detailMap.addLayer({
        id: 'ends', type: 'circle', source: 'ends',
        paint: { 'circle-radius': 7, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 },
      });
      fillDetailMap();
    });
  } else {
    detailMap.resize();
    fillDetailMap();
  }
}

function fillDetailMap() {
  const src = detailMap.getSource('track');
  if (!src || !detailPoints.length) return;
  src.setData(speedSegmentsGeoJSON(detailPoints));
  const a = detailPoints[0];
  const z = detailPoints[detailPoints.length - 1];
  detailMap.getSource('ends').setData({
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { color: '#2ecc71' }, geometry: { type: 'Point', coordinates: [a.lon, a.lat] } },
      { type: 'Feature', properties: { color: '#ff3b30' }, geometry: { type: 'Point', coordinates: [z.lon, z.lat] } },
    ],
  });
  detailMap.fitBounds(boundsOf(detailPoints), { padding: 30, duration: 0, maxZoom: 16 });
}

$('#btn-back').addEventListener('click', () => switchTab('history'));
$('#btn-gpx').addEventListener('click', () => {
  if (detailRide) shareGpx(detailRide, detailPoints).catch((e) => { logError('gpx', e); toast('GPX oluşturulamadı'); });
});
$('#btn-rename').addEventListener('click', async () => {
  if (!detailRide) return;
  const name = prompt('Sürüş adı', detailRide.name || rideTitle(detailRide));
  if (name == null) return;
  detailRide.name = name.trim();
  await db.putRide(detailRide);
  $('#detail-title').textContent = detailRide.name || rideTitle(detailRide);
});
$('#btn-delete').addEventListener('click', async () => {
  if (!detailRide || !confirm('Bu sürüş kalıcı olarak silinsin mi?')) return;
  await db.deleteRide(detailRide.id);
  detailRide = null;
  toast('Sürüş silindi');
  switchTab('history');
});

/* ================= Ayarlar ================= */
$$('[data-setting]').forEach((input) => {
  input.checked = !!settings.get(input.dataset.setting);
  input.addEventListener('change', () => settings.set(input.dataset.setting, input.checked));
});
window.addEventListener('settings', (e) => {
  $$(`[data-setting="${e.detail.key}"]`).forEach((i) => { i.checked = !!e.detail.value; });
});

window.addEventListener('settings', (e) => {
  const { key } = e.detail;
  if (key === 'darkMap') {
    map.setStyle(styleUrl());
    detailMap?.setStyle(styleUrl());
  }
  if (key === 'keepAwake') updateWakeLock();
  if (key === 'headingUp' && lastFix) updateCamera(lastFix, false);
});

$('#btn-motion').addEventListener('click', async () => {
  const ok = await ensureSensors();
  if (ok) toast('Sensör açık');
  setTimeout(renderSettings, 500);
});

$('#btn-calibrate').addEventListener('click', async () => {
  const ok = await ensureSensors();
  if (!ok) return;
  await new Promise((r) => setTimeout(r, 300));
  toast('Kıpırdatma… ölçülüyor', 1600);
  try {
    await lean.calibrate();
    toast('Kalibrasyon tamam ✓');
  } catch (e) {
    toast(`Kalibrasyon olmadı: ${e.message}`);
  }
  renderSettings();
});

async function renderSettings() {
  $('#motion-status').textContent = lean.isActive()
    ? (lean.isCalibrated() ? 'Açık · kalibre' : 'Açık · kalibre değil')
    : 'Kapalı';
  $('#app-version').textContent = `Viraj ${VERSION}`;
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) $('#storage-info').textContent = `${(est.usage / 1048576).toFixed(1)} MB`;
    const p = await navigator.storage?.persisted?.();
    $('#persist-info').textContent = p ? 'Evet' : 'Hayır';
  } catch { /* yoksay */ }
}

/* ================= Yaşam döngüsü ================= */
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    rec.save();
  } else {
    updateWakeLock();
    startGeo(); // iOS bazen arka plandan dönüşte konum akışını bırakır: yeniden başlat
  }
});
window.addEventListener('pagehide', () => rec.save());

// Wake lock ve sensör izni için ilk dokunuşu kullan.
document.addEventListener('pointerdown', () => updateWakeLock(), { once: true });

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch((e) => logError('sw', e));
}

navui.init({
  map,
  getPos: () => (lastFix && Date.now() - lastFixAt < 30000
    ? { lat: lastFix.lat, lon: lastFix.lon, acc: lastFix.acc, hdg: (lastFix.spd ?? 0) > 2 ? lastFix.hdg : null }
    : null),
  setFollow,
  onModeChange: (m) => {
    if (m === 'nav') userZoomAt = 0;
    renderRideState();
  },
  onNavStart: async () => {
    await ensureSensors();
    if (settings.get('autoRecord') && !rec.isActive()) {
      await rec.start();
      toast('Navigasyon başladı · kayıt açık');
    }
  },
});

(async function init() {
  renderRideState();
  startGeo();
  updateWakeLock();
  try {
    if (await rec.restore()) {
      toast('Yarım kalan sürüş kaldığı yerden devam ediyor', 3500);
      if (lean.needsPermission()) {
        showBanner('motion', 'Kayıt devam ediyor · Yatma sensörü için buraya dokun', async () => {
          await ensureSensors();
          hideBanner();
        });
      } else {
        lean.enableMotion();
      }
    } else if (!lean.needsPermission()) {
      lean.enableMotion();
    }
  } catch (e) {
    logError('restore', e);
  }
}());
