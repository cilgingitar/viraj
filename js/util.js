export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;

/** İki nokta arası mesafe (metre). a, b: {lat, lon} */
export function haversine(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

const nf1 = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });

export function fmtDist(m) {
  if (!m) return '0,0 km';
  return m < 1000 ? `${nf0.format(m)} m` : `${nf1.format(m / 1000)} km`;
}

export function fmtDuration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

export const kmh = (ms) => (ms == null ? null : ms * 3.6);
export const fmtNum = (n) => nf0.format(n);

export function fmtDate(ts) {
  return new Date(ts).toLocaleString('tr-TR', {
    day: 'numeric', month: 'long', weekday: 'short', hour: '2-digit', minute: '2-digit',
  });
}

const SETTINGS_KEY = 'viraj.settings';
const DEFAULTS = {
  keepAwake: true,
  headingUp: true,
  autoZoom: true,
  darkMap: true,
  leanInvert: false,
  voice: true,
  autoRecord: true,
  highways: true,
  tolls: true,
};

export const settings = {
  _v: null,
  all() {
    if (!this._v) {
      try { this._v = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; }
      catch { this._v = { ...DEFAULTS }; }
    }
    return this._v;
  },
  get(k) { return this.all()[k]; },
  set(k, v) {
    this.all()[k] = v;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(this._v));
    window.dispatchEvent(new CustomEvent('settings', { detail: { key: k, value: v } }));
  },
};

let toastTimer;
export function toast(msg, ms = 2500) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

/** Hata günlüğü: son 50 hata localStorage'da tutulur (sorun ayıklamak için). */
export function logError(where, err) {
  try {
    const key = 'viraj.errors';
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    list.push({ t: Date.now(), where, msg: String(err && (err.stack || err.message) || err) });
    localStorage.setItem(key, JSON.stringify(list.slice(-50)));
  } catch { /* yoksay */ }
  console.error(where, err);
}
