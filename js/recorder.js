// Sürüş kaydı. Sağlamlık kuralları:
//  - Her GPS noktası geldiği anda IndexedDB'ye yazılır.
//  - Aktif sürüşün kimliği localStorage'da durur; sayfa yeniden yüklenirse kayıt kaldığı yerden sürer.
//  - 15 sn'den uzun boşluk (ekran kilidi, arama vb.) yeni bir iz parçası (segment) başlatır;
//    boşluk boyunca mesafe uydurulmaz.
//  - Kötü doğruluklu noktalar kayda girmez.
//  - Dururken GPS'in sağa sola kayması mesafeye eklenmez: mesafe ardışık noktalardan değil,
//    son "sabit nokta"dan (anchor) ölçülür ve yalnızca gerçekten hareket varken eklenir.

import * as db from './db.js';
import { haversine, logError } from './util.js';
import { isMoving } from './geo.js';

const ACTIVE_KEY = 'viraj.active';
const GAP_MS = 15000;
const MAX_ACC = 35;       // m, bundan kötü noktalar kaydedilmez
const MAX_SPEED = 110;    // m/s (~400 km/sa) üstü hatalı ölçüm sayılır

export const state = {
  ride: null,     // aktif sürüş özeti
  line: [],       // haritada çizmek için [[lon, lat, seg], ...]
};

const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
const emit = () => listeners.forEach((fn) => { try { fn(state); } catch (e) { logError('rec.listener', e); } });

let last = null;    // son alınan konum (boşluk tespiti için)
let anchor = null;  // son kaydedilen nokta
let dirty = 0;
let lastSave = 0;

export const isRecording = () => state.ride?.status === 'recording';
export const isActive = () => !!state.ride;

export async function start() {
  const now = Date.now();
  const ride = {
    id: `r${now}`, name: '', start: now, end: now, status: 'recording',
    dist: 0, moving: 0, maxSpd: 0, maxLeanL: 0, maxLeanR: 0, n: 0, seg: 0,
  };
  await db.putRide(ride);
  localStorage.setItem(ACTIVE_KEY, ride.id);
  state.ride = ride;
  state.line = [];
  last = null;
  anchor = null;
  emit();
}

/** Açılışta yarım kalmış sürüşü geri yükler. */
export async function restore() {
  const id = localStorage.getItem(ACTIVE_KEY);
  if (!id) return false;
  const ride = await db.getRide(id);
  if (!ride || ride.status === 'done') { localStorage.removeItem(ACTIVE_KEY); return false; }
  const pts = await db.getPoints(id);
  ride.seg = (ride.seg || 0) + 1; // yeniden yükleme = yeni parça
  state.ride = ride;
  state.line = pts.map((p) => [p.lon, p.lat, p.seg]);
  last = null;
  anchor = null;
  await save();
  emit();
  return true;
}

export async function pause() {
  if (!state.ride) return;
  state.ride.status = 'paused';
  await save();
  emit();
}

export async function resume() {
  if (!state.ride) return;
  state.ride.status = 'recording';
  state.ride.seg += 1;
  last = null;
  anchor = null;
  await save();
  emit();
}

/** Sürüşü bitirir. Çok kısa (2 noktadan az) kayıtlar silinir, null döner. */
export async function stop() {
  const ride = state.ride;
  if (!ride) return null;
  ride.status = 'done';
  if (!ride.n) ride.end = Date.now();
  await save();
  localStorage.removeItem(ACTIVE_KEY);
  state.ride = null;
  state.line = [];
  last = null;
  anchor = null;
  emit();
  if (ride.n < 2) { await db.deleteRide(ride.id); return null; }
  return ride;
}

export function addFix(fix, lean) {
  const ride = state.ride;
  if (!ride || ride.status !== 'recording') return;
  if (fix.acc > MAX_ACC) return;
  if (last && fix.t <= last.t) return;

  const gap = last && fix.t - last.t > GAP_MS;
  const prev = last;
  last = fix;

  if (gap) {
    ride.seg += 1;
    anchor = null;
  }

  if (anchor) {
    if (!isMoving(fix, anchor)) return; // duruyor: nokta yazılmaz, mesafe eklenmez
    const d = haversine(anchor, fix);
    const dt = (fix.t - anchor.t) / 1000;
    if (d / dt > MAX_SPEED) return;     // ışınlanma: hatalı ölçüm
    ride.dist += d;
    ride.moving += Math.min(fix.t - prev.t, GAP_MS);
  }
  if (fix.spd != null && fix.acc < 25 && fix.spd < MAX_SPEED) ride.maxSpd = Math.max(ride.maxSpd, fix.spd);

  const p = {
    rideId: ride.id, t: fix.t, lat: fix.lat, lon: fix.lon, alt: fix.alt, acc: Math.round(fix.acc),
    spd: fix.spd, hdg: fix.hdg, lean: Math.round(lean * 10) / 10, seg: ride.seg,
  };
  db.addPoint(p).catch((e) => logError('db.addPoint', e));

  ride.n += 1;
  ride.end = fix.t;
  state.line.push([fix.lon, fix.lat, ride.seg]);
  anchor = fix;

  dirty += 1;
  if (dirty >= 10 || Date.now() - lastSave > 15000) save();
  emit();
}

/** Yatma açısı maksimumlarını günceller (hareket halindeyken). */
export function trackLean(lean, speed) {
  const ride = state.ride;
  if (!ride || ride.status !== 'recording' || speed < 5) return;
  if (lean > 0) ride.maxLeanL = Math.max(ride.maxLeanL, Math.round(lean));
  else ride.maxLeanR = Math.max(ride.maxLeanR, Math.round(-lean));
}

export function save() {
  if (!state.ride) return Promise.resolve();
  dirty = 0;
  lastSave = Date.now();
  return db.putRide({ ...state.ride }).catch((e) => logError('db.putRide', e));
}
