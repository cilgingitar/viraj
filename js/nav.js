// Navigasyon oturumu: konumu rotaya oturtur, sıradaki manevrayı, kalan mesafe/süreyi bulur,
// rotadan çıkmayı ve varışı tespit eder. Arayüzden bağımsızdır (test edilebilir).

import { haversine } from './util.js';

const M_PER_DEG_LAT = 110540;

/** p noktasının [a, b] doğru parçasına izdüşümü (yerel düzlem yaklaşımı, metre). */
function project(p, a, b) {
  const kx = 111320 * Math.cos((p.lat * Math.PI) / 180);
  const ax = (a[0] - p.lon) * kx; const ay = (a[1] - p.lat) * M_PER_DEG_LAT;
  const bx = (b[0] - p.lon) * kx; const by = (b[1] - p.lat) * M_PER_DEG_LAT;
  const dx = bx - ax; const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? -(ax * dx + ay * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx; const y = ay + t * dy;
  return { d: Math.hypot(x, y), t, lon: p.lon + x / kx, lat: p.lat + y / M_PER_DEG_LAT };
}

export function bearing(a, b) {
  const r = Math.PI / 180;
  const y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r);
  const x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}

const ARRIVE_TYPES = new Set([4, 5, 6]);

export class NavSession {
  constructor(route, dest) {
    this.route = route;
    this.dest = dest;
    this.idx = 0;        // üzerinde olduğumuz çizgi parçası
    this.along = 0;      // rota başından alınan yol (m)
    this.offCount = 0;
    this.snapped = null;
  }

  update(fix) {
    const { coords, cum, maneuvers } = this.route;
    const last = coords.length - 2;

    // Yakın çevrede en yakın parçayı ara (geri dönüşe az, ileriye çok pay ver).
    let best = null;
    const from = Math.max(0, this.idx - 5);
    const to = Math.min(last, this.idx + 400);
    for (let i = from; i <= to; i++) {
      const pr = project(fix, coords[i], coords[i + 1]);
      if (!best || pr.d < best.d) best = { ...pr, i };
    }

    const tolerance = Math.max(30, Math.min(fix.acc || 0, 50) * 1.2);
    const onRoute = best && best.d <= tolerance;
    if (onRoute) {
      this.offCount = 0;
      this.idx = best.i;
      this.along = cum[best.i] + best.t * (cum[best.i + 1] - cum[best.i]);
      this.snapped = { lat: best.lat, lon: best.lon, hdg: bearing(coords[best.i], coords[best.i + 1]) };
    } else {
      // Sadece gerçekten hareket ederken rotadan çıkmış say (dururken GPS kayması rota değiştirmesin).
      if (fix.spd != null && fix.spd > 2) this.offCount += 1;
      this.snapped = null;
    }

    let k = maneuvers.findIndex((m) => cum[m.idx] > this.along + 3);
    if (k < 0) k = maneuvers.length - 1;
    const next = maneuvers[k];
    const distToNext = Math.max(0, cum[next.idx] - this.along);
    const current = maneuvers[k - 1];
    const remaining = Math.max(0, this.route.length - this.along);

    let remainingTime = 0;
    for (let j = k; j < maneuvers.length; j++) remainingTime += maneuvers[j].time;
    if (current && current.len > 0) remainingTime += current.time * Math.min(1, distToNext / current.len);

    const dDest = haversine(fix, this.dest);
    const arrived = (ARRIVE_TYPES.has(next.type) && distToNext < 25) || dDest < 25;

    return {
      k, next, after: maneuvers[k + 1], current, distToNext, remaining, remainingTime,
      onRoute, offRoute: this.offCount >= 3, arrived, deviation: best?.d ?? Infinity,
    };
  }
}

/* ---------- Manevra ikonları ---------- */
// Valhalla manevra tipleri → ok açısı (derece, + sağ). null = özel ikon.
const ANGLE = {
  1: 0, 2: 90, 3: -90, 7: 0, 8: 0, 9: 40, 10: 90, 11: 135, 12: 180, 13: -180, 14: -135, 15: -90, 16: -40,
  17: 0, 18: 40, 19: -40, 20: 40, 21: -40, 22: 0, 23: 30, 24: -30, 25: 0, 28: 0, 29: 0, 37: 30, 38: -30,
};

export function maneuverIcon(m) {
  const stroke = 'stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"';
  if (ARRIVE_TYPES.has(m.type)) {
    return `<svg viewBox="0 0 48 48"><path d="M24 44V8" ${stroke}/><path d="M24 8h16l-4 7 4 7H24z" fill="currentColor"/></svg>`;
  }
  if (m.type === 26 || m.type === 27) {
    return `<svg viewBox="0 0 48 48"><circle cx="24" cy="20" r="9" ${stroke}/><path d="M24 44V29" ${stroke}/>
      <text x="24" y="25" text-anchor="middle" font-size="13" font-weight="800" fill="currentColor">${m.exit || ''}</text></svg>`;
  }
  const a = ANGLE[m.type] ?? 0;
  if (Math.abs(a) === 180) {
    const s = a > 0 ? 1 : -1; // sağdan / soldan U dönüşü
    const x1 = 24 + 7 * s; const x2 = 24 - 7 * s;
    return `<svg viewBox="0 0 48 48"><path d="M${x1} 44V20a7 7 0 0 0 ${-14 * s} 0v14" ${stroke}/>
      <path d="M${x2 - 6} 30l6 8 6-8" ${stroke}/></svg>`;
  }
  const r = (a * Math.PI) / 180;
  const ex = 24 + 16 * Math.sin(r); const ey = 22 - 16 * Math.cos(r);
  const head = `<path d="M-7 7L0 0l7 7" ${stroke} transform="translate(${ex.toFixed(1)} ${ey.toFixed(1)}) rotate(${a})"/>`;
  return `<svg viewBox="0 0 48 48"><path d="M24 44V22L${ex.toFixed(1)} ${ey.toFixed(1)}" ${stroke}/>${head}</svg>`;
}
