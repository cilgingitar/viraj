# Viraj

Motosiklet odaklı sürüş kaydı ve harita uygulaması. iPhone'da ana ekrana eklenen bir web uygulaması (PWA) olarak çalışır. Ücretsizdir, Mac gerektirmez.

## Özellikler (v0.2)
### Navigasyon
- **Nereye?** araması (Photon + Nominatim, OpenStreetMap verisi) ya da haritada **basılı tutarak** hedef seçme
- **Motosiklet profiliyle** rota (Valhalla), 3 alternatif, süre / mesafe / varış saati
- **Saçma yollara sokmaz:** canlı trafik verisi kullanılmaz, "trafikten kaçırmak" için ara sokaklara sapmaz. Asfaltsız ve toprak yollar, site içi ve servis yolları ile yaşam sokakları kullanılmaz, ana yollar tercih edilir.
- Otoyol / ücretli yol aç-kapa
- Üstte dönüş bandı (ok, mesafe, yol adı, "sonra" uyarısı), altta kalan mesafe, varış saati ve kalan süre
- **Türkçe sesli yönlendirme** ("400 metre sonra sağa dönün"). Kask interkomu Bluetooth ile bağlıysa ses oradan gelir.
- Rotadan çıkınca otomatik yeni rota, hedefe varınca bildirim
- Navigasyon başlayınca sürüş kaydı otomatik açılır (Ayarlar'dan kapatılabilir)
- Uygulama yeniden yüklenirse navigasyon kaldığı yerden devam eder

### Sürüş
- Gidonda okunacak büyük hız göstergesi, karanlık ve eldivenle kullanılabilir arayüz
- Sürüş yönüne dönen, hıza göre yakınlaşan harita (OpenStreetMap / OpenFreeMap, API anahtarı gerekmez)
- **Sürüş kaydı:** mesafe, hareket süresi, ortalama ve maksimum hız, rakım
- **Yatma açısı:** canlı gösterge ve sol/sağ maksimum değerler (jiroskop ve GPS hızından hesaplanır)
- Geçmiş sürüşler: hıza göre renklendirilmiş iz, istatistikler, **GPX paylaşma**
- Çevrimdışı: uygulama dosyaları ve daha önce görülen harita bölgeleri önbellekte tutulur

## Kayıt nasıl sağlam tutuluyor
- Her GPS noktası geldiği anda telefona (IndexedDB) yazılır. Uygulama kapansa da veri kaybolmaz.
- iOS sayfayı yeniden yüklerse yarım kalan sürüş otomatik olarak devam eder.
- Ekran kilitlenip açılırsa aradaki boşluk izde ayrı bir parça olarak görünür. Boşluk için mesafe uydurulmaz.
- Doğruluğu kötü konumlar (±35 m'den kötü) kaydedilmez.
- Dururken GPS'in kayması mesafeye eklenmez, ok da titremez. Hareket, iPhone'un GPS hız ölçümüne göre anlaşılır. Bina içinde Wi-Fi konumunun zıplamaları hareket sayılmaz.

## iPhone'a kurulum
1. GitHub'da repo › **Settings › Pages** › Source: **Deploy from a branch**, Branch: `main`, klasör `/ (root)` › Save.
2. 1–2 dakika sonra adres hazır olur: `https://KULLANICIADIN.github.io/viraj/`
3. iPhone'da bu adresi **Safari**'de aç › Paylaş › **Ana Ekrana Ekle**.
4. Ana ekrandaki **Viraj** ikonundan aç. Konum iznine "İzin Ver" de.
5. İlk **BAŞLAT**'ta hareket sensörü izni istenir, "İzin Ver" de (yatma açısı için gerekli).
6. Ayarlar › **Kalibre et**: telefon gidona takılıyken, motor dik dururken yap.

## Bilinen sınırlar (PWA)
- **Ekran kapalıyken veya başka uygulamadayken kayıt durur.** iOS web uygulamalarına arka planda konum vermiyor. Gidonda ekran açık kullanımda sorun olmaz.
- Ekranı açık tutma (Wake Lock) özelliği ana ekran uygulamalarında iOS 18.4 ve sonrasında düzgün çalışır. Daha eski sürümlerde iPhone Ayarlar › Ekran ve Parlaklık › Otomatik Kilit › **Asla** seç.
- Yatma açısı bir tahmindir (tan θ = hız × dönüş hızı / g). Lastik genişliği yüzünden gerçek yatma birkaç derece daha fazla olabilir.
- Rota hesaplama ve arama için internet gerekir. Rota başladıktan sonra yalnızca rotadan çıkınca internet gerekir.
- Ücretsiz rota ve arama sunucuları gönüllülerce işletiliyor: kişisel kullanım için uygun, arada yavaş yanıt verebilirler.

## Dosya yapısı
```
index.html            arayüz
css/app.css           stil
js/app.js             ana akış (harita, HUD, sekmeler)
js/geo.js             konum kaynağı (Capacitor'a geçişte yalnızca bu dosya değişecek)
js/recorder.js        sürüş kaydı mantığı
js/lean.js            yatma açısı tahmini
js/db.js              IndexedDB
js/map.js             harita yardımcıları
js/gpx.js             GPX dışa aktarma
js/route.js           rota hesaplama (Valhalla, motosiklet profili)
js/search.js          adres arama (Photon + Nominatim)
js/nav.js             navigasyon takibi (rotaya oturtma, sıradaki dönüş, sapma, varış)
js/navui.js           navigasyon arayüzü ve sesli yönlendirme zamanlaması
js/voice.js           Türkçe konuşma
sw.js                 çevrimdışı önbellek
vendor/               MapLibre GL JS (BSD-3)
```
Derleme adımı yok. Dosyalar olduğu gibi yayınlanır.

## Yol haritası
- [x] Rota planlama ve sesli yönlendirme
- [ ] Virajlı / manzaralı rota seçeneği, ara durak ekleme
- [ ] Kayıtlı yerler (Ev, İş)
- [ ] Hız ve yatma grafiği (sürüş detayında)
- [ ] Capacitor ile native paket: arka planda kayıt (GitHub Actions'ta derleme, Sideloadly/AltStore ile ücretsiz yükleme)

Harita verisi: © OpenStreetMap katkıcıları, OpenFreeMap. Rota: Valhalla (FOSSGIS). Arama: Photon (komoot), Nominatim.
