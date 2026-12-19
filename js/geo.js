// Konum kaynağı. Uygulamanın geri kalanı yalnızca bu dosyadaki start/stop'u kullanır.
// İleride Capacitor'a geçince sadece bu dosya arka plan konum eklentisiyle değiştirilecek.

import { haversine } from './util.js';

let watchId = null;

function normalize(pos) {
  const c = pos.coords;
  return {
    t: pos.timestamp || Date.now(),
    lat: c.latitude,
    lon: c.longitude,
    alt: c.altitude ?? null,
    acc: c.accuracy ?? 999,
    spd: c.speed != null && c.speed >= 0 && !Number.isNaN(c.speed) ? c.speed : null,
    hdg: c.heading != null && c.heading >= 0 && !Number.isNaN(c.heading) ? c.heading : null,
  };
}

export function startWatch(onFix, onError) {
  stopWatch();
  if (!('geolocation' in navigator)) {
    onError?.({ code: -1, message: 'Bu cihazda konum desteklenmiyor' });
    return;
  }
  watchId = navigator.geolocation.watchPosition(
    (pos) => onFix(normalize(pos)),
    (err) => onError?.(err),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
  );
}

export function stopWatch() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
}

/**
 * Gerçekten hareket ediyor muyuz? GPS dururken bile birkaç metre "yürür".
 * - iPhone gerçek GPS ile hareket ederken hız (Doppler) verir: ≥ 1,5 m/s (~5 km/sa) ise hareket.
 *   Doğruluk çok kötüyse (> 50 m) hız değerine de güvenilmez.
 * - Hız yoksa konum Wi-Fi / baz istasyonundan geliyordur (bina içi) ve onlarca metre zıplar:
 *   ancak 100 m'den ve hata paylarının 3 katından büyük bir sıçrama hareket sayılır
 *   (ör. tünel çıkışı).
 */
export const MOVE_SPEED = 1.5;
export function isMoving(fix, ref) {
  if (fix.spd != null && fix.acc <= 50) return fix.spd >= MOVE_SPEED;
  if (!ref) return false;
  return haversine(ref, fix) > Math.max(100, 3 * ((ref.acc || 0) + (fix.acc || 0)));
}
