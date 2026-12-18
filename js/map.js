/* global maplibregl */
import { settings } from './util.js';

// OpenFreeMap: ücretsiz, API anahtarı gerektirmeyen OpenStreetMap vektör haritaları.
const STYLES = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/liberty',
};
export const styleUrl = () => (settings.get('darkMap') ? STYLES.dark : STYLES.light);

export function lastCenter() {
  try {
    const p = JSON.parse(localStorage.getItem('viraj.lastPos'));
    if (p && Number.isFinite(p[0]) && Number.isFinite(p[1])) return p;
  } catch { /* yoksay */ }
  return [32.85, 39.93]; // Ankara
}

export function createMap(container, extra = {}) {
  return new maplibregl.Map({
    container,
    style: styleUrl(),
    center: lastCenter(),
    zoom: 13,
    maxPitch: 60,
    fadeDuration: 0,
    attributionControl: { compact: true },
    ...extra,
  });
}

/** Hız aralıkları ve renkleri (km/sa). */
export const SPEED_BANDS = [
  { max: 30, color: '#4ea1ff', label: '<30' },
  { max: 60, color: '#2ecc71', label: '30–60' },
  { max: 90, color: '#f5c518', label: '60–90' },
  { max: 120, color: '#ff8a00', label: '90–120' },
  { max: Infinity, color: '#ff3b30', label: '120+' },
];
export const speedColor = (kmh) => SPEED_BANDS.find((b) => kmh < b.max).color;

/** [[lon, lat, seg], ...] → parçalı çizgi GeoJSON */
export function lineGeoJSON(line) {
  const parts = [];
  let cur = null;
  let seg = null;
  for (const [lon, lat, s] of line) {
    if (s !== seg) { cur = []; parts.push(cur); seg = s; }
    cur.push([lon, lat]);
  }
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'MultiLineString', coordinates: parts.filter((p) => p.length > 1) },
  };
}

/** Noktalardan hıza göre renklendirilmiş parçalar üretir. */
export function speedSegmentsGeoJSON(points) {
  const features = [];
  let cur = null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a.seg !== b.seg) { cur = null; continue; }
    const kmh = (b.spd ?? 0) * 3.6;
    const color = speedColor(kmh);
    if (!cur || cur.properties.color !== color) {
      cur = { type: 'Feature', properties: { color }, geometry: { type: 'LineString', coordinates: [[a.lon, a.lat]] } };
      features.push(cur);
    }
    cur.geometry.coordinates.push([b.lon, b.lat]);
  }
  return { type: 'FeatureCollection', features };
}

export function boundsOf(points) {
  const b = new maplibregl.LngLatBounds();
  points.forEach((p) => b.extend([p.lon, p.lat]));
  return b;
}
