// Rota hesaplama: Valhalla (FOSSGIS sunucusu, ücretsiz, anahtar gerektirmez).
// Motosiklet profili kullanılır. Canlı trafik verisi YOKTUR: rota "trafikten kaçırmak için"
// ara sokaklara sapmaz, yol sınıfı ve hız sınırlarına göre ana yolları tercih eder.

import { haversine } from './util.js';

const VALHALLA = 'https://valhalla1.openstreetmap.de/route';

export function decodePolyline6(str) {
  const coords = [];
  let i = 0; let lat = 0; let lon = 0;
  while (i < str.length) {
    for (const which of [0, 1]) {
      let shift = 0; let result = 0; let b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += delta; else lon += delta;
    }
    coords.push([lon / 1e6, lat / 1e6]);
  }
  return coords;
}

// Valhalla Türkçe metinlerinde "2kilometre" gibi boşluk hataları var.
const fixText = (s) => (s ? s.replace(/(\d)(kilometre|metre)/g, '$1 $2') : s);

function parseTrip(trip) {
  const leg = trip.legs[0];
  const coords = decodePolyline6(leg.shape);
  const cum = [0];
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]; const b = coords[i];
    cum.push(cum[i - 1] + haversine({ lat: a[1], lon: a[0] }, { lat: b[1], lon: b[0] }));
  }
  const maneuvers = leg.maneuvers.map((m) => ({
    type: m.type,
    text: fixText(m.instruction),
    pre: fixText(m.verbal_pre_transition_instruction || m.instruction),
    alert: fixText(m.verbal_transition_alert_instruction || m.verbal_pre_transition_instruction || m.instruction),
    post: fixText(m.verbal_post_transition_instruction),
    street: (m.street_names || m.begin_street_names || [])[0] || '',
    sign: m.sign?.exit_toward_elements?.[0]?.text || m.sign?.exit_branch_elements?.[0]?.text || '',
    idx: m.begin_shape_index,
    len: m.length * 1000,
    time: m.time,
    exit: m.roundabout_exit_count || 0,
  }));
  return {
    coords, cum, maneuvers,
    length: cum[cum.length - 1],
    time: trip.summary.time,
    hasToll: !!trip.summary.has_toll,
    hasHighway: !!trip.summary.has_highway,
    hasFerry: !!trip.summary.has_ferry,
  };
}

/**
 * from: {lat, lon, hdg?}, to: {lat, lon}
 * opts: {highways: bool, tolls: bool, alternates: number}
 * Dönen: rota dizisi (ilki önerilen).
 */
export async function fetchRoutes(from, to, opts = {}) {
  const start = { lat: from.lat, lon: from.lon };
  if (from.hdg != null) { start.heading = Math.round(from.hdg); start.heading_tolerance = 60; }
  const body = {
    locations: [start, { lat: to.lat, lon: to.lon }],
    costing: 'motorcycle',
    costing_options: {
      motorcycle: {
        use_highways: opts.highways === false ? 0 : 1,
        use_tolls: opts.tolls === false ? 0 : 0.5,
        use_trails: 0,            // toprak / bozuk yol maceraları yok
        exclude_unpaved: true,    // asfaltsız yol yok
        use_living_streets: 0,    // yaşam sokaklarından kaçın
        service_penalty: 60,      // site içi / servis yollarından kaçın
        use_primary: 0.6,         // ana yolları tercih et
      },
    },
    directions_options: { language: 'tr-TR', units: 'kilometers' },
    alternates: opts.alternates ?? 2,
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  let data;
  try {
    const res = await fetch(VALHALLA, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    data = await res.json();
    if (!res.ok || !data.trip) throw new Error(data.error || `Rota bulunamadı (${res.status})`);
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Rota sunucusu yanıt vermedi');
    if (e instanceof TypeError) throw new Error('İnternet bağlantısı yok');
    throw e;
  } finally {
    clearTimeout(timer);
  }
  return [data, ...(data.alternates || [])].map((d) => parseTrip(d.trip));
}
