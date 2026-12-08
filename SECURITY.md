# Kebijakan Keamanan

## Melaporkan celah keamanan

**Jangan membuka issue publik untuk celah keamanan.** Laporkan secara pribadi lewat
tab **Security → Report a vulnerability** di repo ini (GitHub private vulnerability reporting).

Sertakan:
- versi (tag rilis atau commit) yang terdampak,
- langkah untuk mereproduksi,
- dampak yang kamu perkirakan (misal: baca file di server, jalankan perintah, bypass login).

Laporan akan dibalas secepatnya. Perbaikan dirilis sebagai tag baru, lalu detail celah
diumumkan setelah perbaikan tersedia.

## Versi yang didukung

Hanya **tag rilis terbaru**. Perbarui ke rilis terbaru sebelum melapor.

## Di luar cakupan (perilaku yang disengaja)

- Agen staf berjalan dengan `--dangerously-skip-permissions` dan bisa menjalankan perintah
  apa pun sebagai user server. Pemegang `ACCESS_TOKEN` dianggap tepercaya penuh.
  Lihat peringatan keamanan di [README](README.md).
- Mode demo (`npm run demo`, `ALLOW_NO_AUTH=1`) sengaja tanpa login dan tidak untuk internet.

Celah yang membuat orang **tanpa** `ACCESS_TOKEN` bisa masuk, membaca rahasia
(`.env`, token sosmed), atau menjalankan perintah, tetap termasuk cakupan.
