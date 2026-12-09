# Rencana: Gedung Bertingkat (versi terkini)

Dokumen ini meneruskan rencana awal (`RENCANA-GEDUNG-BERTINGKAT.md`, di luar repo) dengan keputusan yang sudah diambil dan koreksi terhadap kode yang sekarang. Kalau ada pertentangan, dokumen ini yang berlaku.

## 1. Keputusan

| Topik | Keputusan |
|---|---|
| Ruang CEO dan Ruang Server | Di **Atap**, ruang tetap di luar 9 slot divisi. Atap bukan lantai bernomor. |
| Notifikasi lantai lain | Titik status di tombol lantai, toast, dan pil tepi. **Tidak ada** ticker dan siluet berdenyut. |
| Migrasi divisi lama | Dekat posisi sekarang (rumus di §3). |
| Cakupan Fase 1 | Dipangkas (lihat §6). |

Akibat dari CEO di Atap:
- Animasi memo CEO ke staf ([public/office.js](../public/office.js) `memo()`) hanya digambar kalau ruang tujuan ada di lantai yang sedang dilihat. Memo masuk dari tepi atas layar, bukan dari meja CEO. Kalau tujuannya di lantai lain, tidak ada animasi.
- Papan reklame "Digital" tetap di belakang gedung dan hanya tampil di Lt 1 dan Atap.

## 2. Koreksi terhadap rencana awal

- `docs/RENCANA-AGEN-SOSMED.md` tidak ada. Fitur Sosmed sudah rilis, jadi formulir divisi sudah memuat field sosmed.
- Atap **bukan** nomor lantai. Lantai virtual "+" (N+1) berada di bawah Atap dan hanya bisa dijangkau lewat tombol "+" di lift.
- `store.save()` memakai daftar field eksplisit dan `cleanDivision` memakai whitelist. Field `floor`, `slot`, dan `floors` harus ditambahkan di sana, kalau tidak hilang diam-diam.
- Slot kosong di kanvas tidak bisa difokuskan dengan Tab. Perlu elemen tombol tersembunyi di atas kanvas (Fase 2).
- Geser dua jari bentrok dengan pinch-zoom yang sudah ada. Di HP, pindah lantai cukup lewat tombol.
- Bar lift di HP harus memperhitungkan bar tab bawah yang sudah ada (62 px).
- Ikon di panel lift memakai SVG garis seperti tab di `index.html`. Tanpa emoji dan panah teks (konvensi di README).
- Verifikasi tidak memakai `npm run demo` apa adanya. `ALLOW_NO_AUTH` kalah oleh `ACCESS_TOKEN` di `.env`, dan `./data` bisa berisi salinan data prod. Pakai:

  ```
  MOCK_MODE=1 ALLOW_NO_AUTH=1 ACCESS_TOKEN= DATA_DIR=<folder sementara> PORT=8799 node server.js
  ```

## 3. Model data

```jsonc
// division (tambahan)
{ "floor": 2, "slot": 3 }   // floor >= 1, slot 0..8 = row*3 + col (row 0 = belakang, col 0 = kiri)

// store.data.floors (opsional)
{ "1": { "name": "Hiburan" } }
```

- Pasangan `(floor, slot)` unik. Benturan ditolak dengan 409.
- Jumlah lantai = `max(1, floor tertinggi yang terisi)`.
- Menghapus divisi hanya mengosongkan slotnya.
- `assignSlot` memilih slot kosong pertama (lantai terendah, slot terkecil), dan membuat lantai baru kalau semua penuh.

**Migrasi (dekat posisi sekarang).** Layout lama menempatkan divisi ke-`i` (urutan array) di:
`ring = [[1,0],[0,1],[2,1],[1,2],[2,0],[0,2],[2,2]]` untuk `i < 7`, dan `[(i-7)%3, 3+floor((i-7)/3)]` untuk `i >= 7`, dengan format `[col, row]`.
Posisi baru: `floor = 1 + floor(row/3)`, `slot = (row%3)*3 + col`.
Slot 0 dan 4 di Lt 1 (bekas Server dan CEO) kosong, dan divisi baru mengisinya lebih dulu. Divisi yang sudah punya `floor`/`slot` valid tidak diubah. Yang bentrok atau di luar batas ditempatkan lewat `assignSlot`.

## 4. API

```
POST /api/divisions        body + {floor?, slot?}
     ada floor dan slot -> slot harus kosong, 0..8, floor >= 1, floor <= jumlahLantai + 1; selain itu 400/409
     tanpa keduanya     -> server memilih slot (assignSlot)
PUT  /api/divisions/:id    boleh ubah floor/slot dengan validasi yang sama (409 kalau terisi)
PUT  /api/floors/:n        {name} (maks. 30 karakter)
```

Snapshot memuat `floors`. SSE: `{type:'floors', floors}` saat nama lantai berubah.

## 5. Tampilan

- Satu lantai per layar, pelat 3×3 tetap (RW=10, RD=8, GAP=3 seperti sekarang), kamera `fit()` ke pelat.
- Slot kosong: jejak bergaris putus-putus, plus tombol tambah divisi saat diklik.
- Lt 1: rumput, pohon, jalan setapak, papan reklame. Lt 2+: tanpa tanah (latar polos dulu).
- Atap: dek dengan Ruang CEO dan Ruang Server.
- Watermark nomor dan nama lantai di pojok kanan bawah kanvas.
- Panel lift (overlay HTML): tombol naik, turun, angka lantai, tombol Atap, daftar lantai. Ikon SVG.

## 6. Fase

**Fase 1 (sekarang).** `lib/floors.js` dan tes, migrasi, API, render satu lantai dengan slot kosong, Atap (CEO + Server), lift dasar, animasi geser sederhana.

**Fase 2.** Langit berawan dan siluet lantai tetangga, indikator 7-segmen, lompat custom dan keyboard, status lantai, toast, pil tepi, Ctrl/Cmd+K, bar lift di HP, tombol bayangan agar slot kosong bisa difokuskan.

**Fase 3.** Modal tambah divisi dari slot kosong (komponen yang dipakai ulang), animasi pembangunan ruang, pindah ruang, nama lantai.

## 7. Kriteria selesai Fase 1

- [ ] `node --test`: `assignSlot` (slot kosong pertama, lantai baru saat penuh, benturan, batas 0..8, lantai di luar jangkauan) dan `migrate` (11 divisi prod menjadi 7 di Lt 1 dan 4 di Lt 2, slot 0 dan 4 kosong).
- [ ] `floor`, `slot`, `floors` bertahan setelah server restart.
- [ ] Data lama termigrasi otomatis dan dicatat sekali di log server.
- [ ] Dengan 25 divisi mock (skrip seed), tersusun tiga lantai (9, 9, 7), tanpa scroll vertikal di kanvas.
- [ ] Atap menampilkan CEO dan Server, dan klik keduanya tetap membuka detailnya.
- [ ] Tanpa error di console, tampilan di 1440×860 dan 390×844 diperiksa.
- [ ] `node --check` lolos untuk semua berkas di `server.js`, `lib/`, dan `public/` (sama dengan CI).
