// Yatma açısı tahmini.
//
// Neden sadece ivmeölçer yetmez: virajda motor öyle yatar ki yerçekimi + merkezkaç
// toplamı motorun dik eksenine denk gelir; ivmeölçer bu yüzden virajda bile "dik" görür.
// Bunun yerine fiziksel ilişkiyi kullanıyoruz:  tan(yatma) = hız × dönüş hızı / g
//   - hız: GPS
//   - dönüş hızı (yaw rate): jiroskop. Motor yatıkken dünya-dikey dönüş, cihaz
//     ekseninde "yukarı" ve "yan" bileşenlere bölünür; ikisinin bileşkesini alıyoruz.
// "Yukarı" yönü, motor dik ve düz giderken ölçülen yerçekiminden (kalibrasyon) gelir.

import { settings } from './util.js';

const G = 9.81;
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const UP_KEY = 'viraj.leanUp';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const normalize = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

let up = loadUp();
let calibrated = !!up;
let speed = 0;           // m/s (GPS'ten)
let lean = 0;            // derece, + = sol, - = sağ
let lastStamp = 0;
let lastEventAt = 0;
let listening = false;
let calibBuf = null;
let saveCounter = 0;

function loadUp() {
  try { const v = JSON.parse(localStorage.getItem(UP_KEY)); return Array.isArray(v) && v.length === 3 ? v : null; }
  catch { return null; }
}
function saveUp() { localStorage.setItem(UP_KEY, JSON.stringify(up)); }

export function needsPermission() {
  return typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function';
}

/** Kullanıcı dokunuşu içinden çağrılmalı (iOS izni). */
export async function enableMotion() {
  if (typeof DeviceMotionEvent === 'undefined') return false;
  if (needsPermission()) {
    try {
      const res = await DeviceMotionEvent.requestPermission();
      if (res !== 'granted') return false;
    } catch { return false; }
  }
  if (!listening) {
    window.addEventListener('devicemotion', onMotion);
    listening = true;
  }
  return true;
}

export const isActive = () => listening && performance.now() - lastEventAt < 2000;
export const isCalibrated = () => calibrated;
export const getLean = () => (isActive() ? lean : 0);
export function setSpeed(v) { speed = v ?? 0; }

/** ~1.5 sn ortalama alıp "yukarı" yönünü belirler. Motor dik dururken çağır. */
export function calibrate() {
  return new Promise((resolve, reject) => {
    if (!isActive()) { reject(new Error('Sensör kapalı')); return; }
    calibBuf = [];
    setTimeout(() => {
      const buf = calibBuf; calibBuf = null;
      if (!buf || buf.length < 10) { reject(new Error('Yeterli veri yok')); return; }
      const sum = buf.reduce((s, v) => [s[0] + v[0], s[1] + v[1], s[2] + v[2]], [0, 0, 0]);
      up = normalize(sum);
      calibrated = true;
      saveUp();
      lean = 0;
      resolve();
    }, 1500);
  });
}

function onMotion(e) {
  const g = e.accelerationIncludingGravity;
  const r = e.rotationRate;
  if (!g || g.x == null) return;
  lastEventAt = performance.now();

  const gv = [g.x, g.y, g.z];
  if (calibBuf) calibBuf.push(gv);
  const gn = normalize(gv);
  if (!up) up = gn;

  if (!r || r.alpha == null) return;

  const t = e.timeStamp || performance.now();
  const dt = lastStamp ? Math.min(0.2, Math.max(0.001, (t - lastStamp) / 1000)) : 0.016;
  lastStamp = t;

  // Cihaz eksenleri: x = ekranın sağı, y = ekranın üstü, z = ekrandan sürücüye doğru.
  // Telefon sürücüye bakacak şekilde takılıysa ileri yön ≈ -z (yukarıya dik bileşeni).
  const zAxis = [0, 0, -1];
  let fwd = Math.abs(dot(zAxis, up)) > 0.9 ? [0, 1, 0] : zAxis; // telefon yatay yatıyorsa yedek
  const k = dot(fwd, up);
  fwd = normalize([fwd[0] - k * up[0], fwd[1] - k * up[1], fwd[2] - k * up[2]]);
  const right = cross(fwd, up);

  // rotationRate: alpha = z, beta = x, gamma = y ekseni etrafında (derece/sn)
  const w = [r.beta * D2R, r.gamma * D2R, r.alpha * D2R];
  const wu = dot(w, up);
  const wr = dot(w, right);
  const turn = Math.sign(wu) * Math.hypot(wu, wr); // rad/s, + = sola dönüş

  let raw = speed > 3 ? Math.atan((speed * turn) / G) * R2D : 0;
  raw = Math.max(-70, Math.min(70, raw));
  if (settings.get('leanInvert')) raw = -raw;

  const tau = 0.3; // sn, titreşimi yumuşatmak için
  lean += (dt / (tau + dt)) * (raw - lean);

  // Otomatik düzeltme: hızlı ve düz giderken "yukarı" yönünü yavaşça güncelle.
  if (speed > 8 && Math.abs(turn) < 0.03 && Math.abs(len(gv) - G) < 1.5) {
    const a = 0.002;
    up = normalize([up[0] + a * (gn[0] - up[0]), up[1] + a * (gn[1] - up[1]), up[2] + a * (gn[2] - up[2])]);
    if (++saveCounter % 300 === 0) saveUp();
  }
}
