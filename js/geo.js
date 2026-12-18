// Konum kaynağı. Uygulamanın geri kalanı yalnızca bu dosyadaki start/stop'u kullanır.
// İleride Capacitor'a geçince sadece bu dosya arka plan konum eklentisiyle değiştirilecek.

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
