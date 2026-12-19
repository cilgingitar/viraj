// Adres / yer arama: Photon (OpenStreetMap verisi, ücretsiz, anahtar gerektirmez).

const PHOTON = 'https://photon.komoot.io';
const RECENT_KEY = 'viraj.recentDest';

function label(p) {
  const name = p.name || [p.street, p.housenumber].filter(Boolean).join(' ') || p.city || 'Seçilen nokta';
  const parts = [];
  if (p.name && p.street) parts.push([p.street, p.housenumber].filter(Boolean).join(' '));
  for (const k of ['district', 'locality', 'city', 'county', 'state']) {
    if (p[k] && !parts.includes(p[k]) && p[k] !== name) parts.push(p[k]);
  }
  return { name, detail: parts.slice(0, 3).join(', ') };
}

function toPlace(f) {
  const [lon, lat] = f.geometry.coordinates;
  return { lat, lon, ...label(f.properties) };
}

export async function search(q, near, signal) {
  const params = new URLSearchParams({ q, limit: '8' });
  if (near) {
    params.set('lat', near.lat.toFixed(4));
    params.set('lon', near.lon.toFixed(4));
    params.set('location_bias_scale', '0.3');
  }
  const res = await fetch(`${PHOTON}/api/?${params}`, { signal });
  if (!res.ok) throw new Error('Arama yapılamadı');
  const data = await res.json();
  return data.features.map(toPlace);
}

// Nominatim (OpenStreetMap'in kendi araması): Türkçe adreslerde daha iyi ama
// saniyede en fazla 1 istek kuralı var; yazarken değil, kısa bir duraksamadan sonra çağrılır.
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
let lastNominatim = 0;

export async function searchNominatim(q, near, signal) {
  const wait = 1100 - (Date.now() - lastNominatim);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
  lastNominatim = Date.now();
  const params = new URLSearchParams({
    q, format: 'jsonv2', limit: '8', 'accept-language': 'tr', addressdetails: '1',
  });
  if (near) {
    const d = 1.5;
    params.set('viewbox', [near.lon - d, near.lat + d, near.lon + d, near.lat - d].map((v) => v.toFixed(3)).join(','));
  }
  const res = await fetch(`${NOMINATIM}?${params}`, { signal });
  if (!res.ok) throw new Error('Arama yapılamadı');
  const data = await res.json();
  return data.map((x) => {
    const a = x.address || {};
    const name = x.name || x.display_name.split(',')[0];
    const parts = [a.road, a.suburb || a.neighbourhood, a.town || a.city_district || a.village, a.city || a.province || a.state]
      .filter((v, i, arr) => v && v !== name && arr.indexOf(v) === i);
    return { lat: +x.lat, lon: +x.lon, name, detail: parts.slice(0, 3).join(', ') };
  });
}

/** İki listeyi birleştirir; birbirine 150 m'den yakın aynı adlı yerleri tekrar etmez. */
export function merge(a, b) {
  const out = [...a];
  for (const p of b) {
    const dup = out.some((q) => Math.abs(q.lat - p.lat) < 0.0015 && Math.abs(q.lon - p.lon) < 0.002
      && (q.name === p.name || q.name.includes(p.name) || p.name.includes(q.name)));
    if (!dup) out.push(p);
  }
  return out;
}

export async function reverse(lat, lon) {
  try {
    const res = await fetch(`${PHOTON}/reverse?lat=${lat}&lon=${lon}&limit=1`);
    const data = await res.json();
    if (data.features?.length) return { ...toPlace(data.features[0]), lat, lon };
  } catch { /* yoksay */ }
  return { lat, lon, name: 'Seçilen nokta', detail: `${lat.toFixed(5)}, ${lon.toFixed(5)}` };
}

export function recent() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; }
}

export function remember(place) {
  const list = recent().filter((p) => Math.abs(p.lat - place.lat) > 1e-4 || Math.abs(p.lon - place.lon) > 1e-4);
  list.unshift({ lat: place.lat, lon: place.lon, name: place.name, detail: place.detail });
  localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8)));
}
