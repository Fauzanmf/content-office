# Arah desain Kantor Digital

Dokumen ini adalah arah desain untuk semua perubahan di `public/`. Skill `antislop-ui`
(lihat [CLAUDE.md](CLAUDE.md)) memakainya sebagai acuan: ikuti dokumen ini dulu, baru
terapkan aturan skill sebagai penyaring.

## Karakter

Alat kerja untuk satu orang yang memantau banyak divisi sekaligus. Dua bagian:

- **Kanvas kantor isometrik** (`public/office.js`): satu-satunya tempat yang boleh
  bermain. Warna per divisi, karakter staf, dan emoji identitas hidup di sini.
- **Panel kontrol** (`public/app.js`, `public/style.css`): tenang, padat, mudah dipindai.
  Panel menjawab "apa yang perlu saya putuskan sekarang", bukan menghias.

Tema gelap tetap, karena kantor di kanvas gelap dan panel dipakai berdampingan dengannya.

## Token (sumber: `:root` di `public/style.css`)

| Token | Nilai | Dipakai untuk |
| --- | --- | --- |
| `--bg` | `#0b1220` | latar halaman |
| `--panel`, `--panel2` | `#111a2e`, `#17223a` | permukaan panel dan kartu |
| `--line` | `#24314d` | garis pemisah dan batas kartu |
| `--text`, `--muted` | `#e2e8f0`, `#94a3b8` | teks utama dan sekunder |
| `--accent` | `#6366f1` | satu aksi utama per kartu dan penanda terpilih |
| `--ok`, `--warn`, `--err` | `#10b981`, `#f59e0b`, `#ef4444` | status nyata saja (tayang, perhatian, gagal) |
| `--warn-text`, `--warn-bg` | `#fcd34d`, `#1f1a0e` | teks dan latar pemberitahuan peringatan (misalnya limit Claude di atas kanvas) |
| `--radius` | `10px` | sudut kartu dan kolom isian |

Tambah token baru di `:root`, jangan menulis warna lepas di komponen.

## Aturan pakai

- **Aksen** hanya untuk satu aksi utama per kartu. Aksi merusak memakai `btn quiet danger`.
- **Radius**: `--radius` untuk kartu dan kolom isian. Bentuk bulat penuh hanya untuk
  tombol ikon kecil (misal tombol keluarkan video dari antrean) dan penanda status.
- **Bayangan, glow, blur kaca**: tidak dipakai di panel. Kedalaman datang dari `--panel`
  dan `--line`.
- **Emoji dan panah**: tidak ada di tombol, judul, label, atau teks aktivitas. Emoji hanya
  untuk identitas (avatar staf, kanvas kantor). Aksi ditulis sebagai kata kerja, tanpa panah.
- **Titik status** hanya menandai keadaan nyata (ada yang perlu perhatian, gagal, dijeda).
  Tanpa glow dan tanpa animasi berulang.
- **Gerak**: hanya untuk menjelaskan perubahan (hitungan, progres). Tidak ada animasi
  yang berjalan terus. Hormati `prefers-reduced-motion`.
- **Papan views di kanvas** (`_drawAnalyticsDisplay` di `public/office.js`): satu-satunya
  tempat angka per sosmed diberi warna. Warna angka datang dari field `led` tiap platform
  di `lib/social/index.js` (YouTube `#ff4b4b`, Instagram `#ff7ac6`, Facebook `#5aa2ff`,
  TikTok `#25f4ee`), dipilih agar terbaca di layar gelap; total memakai `#fff7e0`, bukan
  warna perusahaan, karena warna bawaannya hampir sama dengan cyan TikTok. Warna tidak
  pernah menjadi satu-satunya pembeda: nama sosmed selalu tertulis di bawah angka. Bila
  satu lantai punya lebih dari satu sosmed terhubung, papan berganti tiap 5 detik (pudar
  0,3 detik, hitungan mulai dari Total tiap pindah lantai) dengan penanda giliran. Satu
  sosmed atau belum ada: papan tetap statis. Dengan `prefers-reduced-motion` papan tidak
  berganti; rincian per sosmed tampil diam. Warna ini tidak dipakai di panel HTML.
- **Daftar fakta** memakai `kv()`, bagian bergaris memakai `section()`, isi sekunder
  dilipat dengan `details.fold` (beri `data-k`), teks panjang dipotong `longText()`.
- **Kartu tidak diseragamkan paksa**: bentuk mengikuti isi. Kartu antrean berisi video
  yang menunggu; daftar video yang gagal cukup baris.

## Data dan keadaan kosong

- Angka, perkiraan jam, dan daftar selalu dari data nyata. Jangan mengisi contoh palsu
  (nama, email, angka) ke layar. Kolom tanpa data dibiarkan kosong atau diberi teks
  yang menyebut apa yang akan mengisinya.
- Keadaan kosong menyebut sebabnya dan langkah berikutnya, misal "Antrean ini kosong.
  Video baru yang lolos QC akan masuk otomatis."
- Setiap tombol dan tautan punya tujuan nyata. Fitur yang belum jadi tidak ditampilkan.

## Aksesibilitas dan layar

- Semua kontrol bisa dipakai lewat keyboard dengan penanda fokus yang terlihat
  (`:focus-visible`). Elemen yang bisa diklik selain tombol diberi `role="button"`,
  `tabindex="0"`, dan penanganan Enter/Spasi.
- Tombol ikon punya `aria-label`. Target sentuh minimal 32 px.
- Panel harus tetap rapi di lebar sempit (sekitar 400 px) tanpa gulir horizontal.
- Isian formulir yang sedang diketik tidak boleh hilang saat layar diperbarui realtime:
  bangun formulir sekali dan hanya perbarui bagian daftar di bawahnya.
