# EasyBarber Sunucu Paketi

Bu paket, **Müşteri.html** ve **Berber.html** uygulamalarını birbirine bağlar.
Müşterinin randevusu sunucuya gider, berber uygulamasına mesaj olarak düşer;
berber onaylayınca cevap müşteriye gider.

## İçindekiler
- `server.js` — sunucu programı (ekstra kurulum gerektirmez)
- `public/musteri.html` — müşteri uygulaması
- `public/berber.html` — berber uygulaması
- `render.yaml` — ücretsiz Render kurulumu için hazır ayar
- Veri `data.json` dosyasında saklanır (ilk açılışta kendiliğinden oluşur).

## Ücretsiz yayınlama (Render) — adım adım
1. https://render.com adresine gir, ücretsiz hesap aç.
2. Bu paketi bir GitHub deposuna yükle (veya Render'da "New → Web Service" ile bağla).
3. Render ayarları: Build Command `npm install`, Start Command `npm start`.
4. Environment bölümüne `ADMIN_PASSWORD` ekle ve kendi yönetici şifreni yaz.
5. Deploy bitince Render sana bir adres verir, örneğin:
   `https://easybarber-server.onrender.com`
6. Bu adresi iki uygulamada da **Profil → Sunucu adresi** kutusuna yazıp kaydet.
   Artık müşteri ve berber birbirine bağlıdır.

> Not: Ücretsiz planda sunucu bir süre kullanılmazsa uyur, ilk açılış yavaş olabilir.
> Ücretsiz planda disk kalıcı olmadığı için yeniden başlatmada veriler sıfırlanabilir;
> gerçek kullanımda kalıcı disk/veritabanı gerekir.

## Bilgisayarında deneme
```
node server.js
```
Sonra tarayıcıda:
- Müşteri: http://localhost:3000/musteri
- Berber:  http://localhost:3000/berber

## Başlangıç dükkanları
- Berber 1 — şifre `0000`
- Berber 2 — şifre `1234`
Şifreleri berber profilinden değiştir.

## Uçlar (API)
- `GET /shops` · `POST /bookings` · `GET /customers/me/bookings?phone=...`
- `POST /bookings/:id/cancel` · `GET /messages` · `POST /messages`
- `POST /barber/login` · `POST /barber/register` · `GET /barber/shop`
- `GET/POST /barber/bookings` · `POST /bookings/:id/approve|reject|complete|no-show`
- `PUT /barber/services` · `PUT /barber/hours` · `PUT /barber/shop`
- `POST /admin/login` · `GET /admin/overview`
