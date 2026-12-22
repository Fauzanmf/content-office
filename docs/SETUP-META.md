# Setup Facebook dan Instagram

Panduan untuk menghubungkan kantor ini ke Halaman Facebook dan akun Instagram, supaya video
yang lolos QC terbit sebagai Reels.

Satu aplikasi Meta dipakai untuk keduanya dan untuk semua divisi. Tampilan Meta for Developers
sering berubah; bila nama menu berbeda, cari yang paling mirip.

## Yang perlu disiapkan

- Akun Facebook untuk mendaftar di [Meta for Developers](https://developers.facebook.com/).
- Satu **Halaman Facebook** per divisi, dan kamu admin atau punya akses kelola konten. Profil
  pribadi dan Grup tidak bisa diposting lewat API.
- Untuk Instagram: satu akun **Professional** (Bisnis atau Kreator) per divisi, **terhubung ke
  Halaman** itu.
- Alamat kantor `https://`. Untuk uji lokal, `http://localhost:8787`.
- `ffmpeg` di server (sudah dipakai untuk render).

## 1. Siapkan akun Instagram

1. Di aplikasi Instagram: Pengaturan, Jenis akun dan alat, Beralih ke akun profesional.
2. Di Halaman Facebook divisi: Settings, Linked accounts, Instagram, Connect account, lalu
   login dengan akun Instagram tadi.

Lewati bagian ini bila hanya memakai Facebook.

## 2. Buat aplikasi Meta

Buka [Aplikasi Saya](https://developers.facebook.com/apps/), lalu klik **Buat Aplikasi**. Meta
menampilkan lima tahap berurutan. Klik **Berikutnya** di akhir tiap tahap.

### Tahap 1: Detail aplikasi

- **Nama aplikasi**: maksimal 30 karakter, bisa diubah nanti di Pengaturan.
- **Email kontak aplikasi**: alamat yang rutin kamu periksa. Meta mengirim pemberitahuan
  kebijakan dan pembatasan ke sini.

### Tahap 2: Contoh penggunaan

Di **Filter berdasarkan**, pilih **Pengelolaan konten**, lalu centang dua kasus penggunaan:

1. Kasus penggunaan untuk mengelola Halaman (bahasa Inggris: "Manage everything on your Page").
   Wajib untuk Facebook dan Instagram.
2. **Kelola pesan & konten di Instagram**. Lewati bila hanya memakai Facebook.

Akses Threads API, Marketing API, dan Messenger tidak dipakai kantor ini. Sebagian pilihan bisa
tampil abu-abu dan tidak bisa dicentang; abaikan saja.

### Tahap 3: Bisnis

Pilih portofolio bisnis yang memuat Halaman divisimu. Portofolio yang belum terverifikasi boleh
dipakai untuk Halaman sendiri; verifikasi baru diperlukan untuk akun milik orang lain.

Belum punya portofolio? Klik **Buat portofolio bisnis**, isi nama portofolio (tanpa karakter
khusus), nama depan, nama belakang, dan email bisnis, lalu klik **Buat portofolio**.

### Tahap 4: Persyaratan

Biasanya tertulis "Tidak ada persyaratan yang diidentifikasi". Lanjutkan.

### Tahap 5: Gambaran umum

Periksa nama, email, dan bisnis. Di **Kasus penggunaan**, klik tulisan **+ kasus penggunaan**
untuk melihat daftar lengkap, dan pastikan Halaman serta Instagram ada. Kalau belum, klik
**Sebelumnya**. Bila sudah benar, klik **Buat Aplikasi**.

### Setelah aplikasi jadi: tambahkan izin Halaman

Izin ditambahkan di **dashboard aplikasi Meta**, bukan di Halaman Facebook-mu.

1. Buka [Aplikasi Saya](https://developers.facebook.com/apps/), lalu klik aplikasimu.
2. Di menu kiri, klik **Kasus penggunaan** (ikon pensil, di bawah Tindakan yang Diperlukan).
   Alamat langsung: `https://developers.facebook.com/apps/ID_APLIKASI/use_cases/`
3. Cari kasus penggunaan untuk mengelola Halaman ("Manage everything on your Page"), lalu klik
   **Sesuaikan** (Customize). Kalau tidak ada di daftar, tambahkan dulu di halaman yang sama.
   Kasus penggunaan yang sudah ditambahkan tidak bisa dihapus lagi.
4. Di daftar izin dan fitur, klik **Tambahkan** (Add) di samping tiap izin berikut:

| Izin | Kegunaan |
| --- | --- |
| `pages_show_list` | Menampilkan daftar Halaman saat menghubungkan (biasanya sudah aktif) |
| `pages_read_engagement` | Membaca data Halaman, status video, dan daftar Reels untuk **Cocokkan dengan kanal** |
| `pages_manage_posts` | Menerbitkan Reels |
| `pages_manage_engagement` | Memasang sampul dan membaca statistik |
| `pages_read_user_content` | Memasang sampul |
| `read_insights` | Membaca jumlah views |

Untuk Halaman milikmu sendiri, izin cukup ditambahkan; tidak perlu mengajukan App Review.

### Tambahkan izin Instagram

Lewati bila hanya memakai Facebook.

1. Kembali ke **Kasus penggunaan**. Pada **Kelola pesan & konten di Instagram**, klik
   **Sesuaikan** (Customize).
2. Pilih bagian penyiapan API **dengan Facebook Login** (API setup with Facebook Login). Instagram
   Login tidak bisa dipakai kantor ini, karena jalur itu mengharuskan video berada di URL publik.
3. Di langkah pertama, untuk pengelolaan konten, klik tombol tambahkan semua izin yang diperlukan
   (Add all required permissions). Izin untuk pesan tidak perlu.
4. Buka daftar izin dan fitur, lalu pastikan semua izin ini aktif:

| Izin | Kegunaan |
| --- | --- |
| `instagram_basic` | Mengenali akun Instagram dan membaca daftar Reels untuk **Cocokkan dengan kanal** |
| `instagram_content_publish` | Menerbitkan Reels |
| `instagram_manage_insights` | Membaca views, suka, dan komentar (biasanya perlu ditambah sendiri) |
| `pages_show_list` | Menemukan Halaman yang terhubung ke Instagram |
| `pages_read_engagement` | Membaca data Halaman itu |

Bila peranmu di Halaman berasal dari Business Manager, Meta juga bisa meminta `ads_management`
dan `ads_read`. Izin itu hanya bisa dimasukkan lewat Configuration (langkah 4).

## 3. Daftarkan redirect URI

Ada dua halaman yang diisi: domain aplikasi, lalu alamat kembali setelah login.

### Bagian 1: Pengaturan aplikasi, Dasar

Cara membukanya: [Aplikasi Saya](https://developers.facebook.com/apps/), klik aplikasimu, lalu di
menu kiri pilih **Pengaturan aplikasi**, **Dasar**. Atau langsung lewat alamat ini, dengan
`ID_APLIKASI` diganti ID aplikasimu:

```
https://developers.facebook.com/apps/ID_APLIKASI/settings/basic/
```

| Kolom | Isi | Kapan |
| --- | --- | --- |
| ID aplikasi, Rahasia aplikasi | Sudah terisi, di paling atas. Dipakai di langkah 5 | sekarang |
| Nama Tampilan | Nama yang dilihat saat login | sudah terisi |
| Namespace | Kosongkan | tidak perlu |
| **Domain Aplikasi** | Domain kantor tanpa `https://`, lalu tekan Enter. `domainmu.com` berlaku juga untuk `kantor.domainmu.com` | **sekarang** |
| Email Kontak | Email yang rutin kamu periksa | sudah terisi |
| URL kebijakan privasi | Halaman `https://` yang bisa dibuka siapa saja | sebelum menerbitkan aplikasi |
| Ketentuan Layanan URL | Halaman ketentuan, bila ada | disarankan |
| Penghapusan data pengguna | Pilih "URL petunjuk penghapusan data", lalu isi tautan halaman yang menjelaskan cara meminta data dihapus | sebelum menerbitkan aplikasi |
| App icon, Kategori | Ikon aplikasi dan kategori yang paling sesuai | sebelum menerbitkan aplikasi |
| ID, rahasia, dan nama Threads | Abaikan, tidak dipakai kantor ini | tidak perlu |

Klik **Simpan perubahan** di bawah halaman.

### Bagian 2: alamat kembali setelah login

Di menu kiri, buka **Facebook Login for Business**, lalu **Pengaturan** (Settings). Isi **Valid
OAuth Redirect URIs** dengan dua alamat ini (ganti domainnya dengan alamat kantormu), lalu simpan:

```
https://kantor.domainmu.com/api/oauth/facebook/callback
https://kantor.domainmu.com/api/oauth/instagram/callback
```

Alamat harus sama persis dengan yang dikirim kantor. Salin dari dialog setup di kantor, di sana ada
tombol **Salin**. Hubungkan akun dari alamat kantor yang sama, karena login selalu kembali ke sana.

## 4. Configuration (opsional)

Bila Meta meminta konfigurasi untuk Facebook Login for Business, buat di menu Configurations
dengan jenis token **User access token** dan semua izin di langkah 2. Salin
**Configuration ID**. Bila diisi, daftar izin diambil dari konfigurasi ini, bukan dari kantor.

## 5. Isi kredensial di kantor

1. Di Meta: Pengaturan aplikasi, Dasar. Salin **ID aplikasi** (App ID) dan **rahasia aplikasi** (App
   secret) dari paling atas halaman. Klik **Tampilkan** untuk melihat rahasianya. Jangan salin yang
   berlabel Threads.
2. Di kantor: Ruang CEO, Manager Hubungan Eksternal, **Mulai setup Facebook**.
3. Isi alamat kantor, App ID, App secret, dan Configuration ID bila ada. Simpan.

Rahasia disimpan terenkripsi di `data/secrets/`. Alternatifnya lewat `.env`:

```
PUBLIC_URL=https://kantor.domainmu.com
META_APP_ID=
META_APP_SECRET=
META_CONFIG_ID=
```

Nilai di `.env` menang atas isian dari aplikasi.

## 6. Hubungkan per divisi

1. Buka tab Sosmed divisi, lalu pengaturan akun.
2. Centang Facebook atau Instagram, klik **Hubungkan**.
3. Login dengan Facebook dan centang Halaman (dan akun Instagram) milik divisi itu.
4. Bila login membawa lebih dari satu Halaman, pilih satu lalu klik **Pakai Halaman ini**.

## 7. Uji dengan satu video

1. Terbitkan satu video.
2. Buka tautannya dari akun yang **tidak** punya peran di aplikasi.
3. Bila tidak terlihat, lengkapi kolom "sebelum menerbitkan aplikasi" di langkah 3, lalu buka menu
   **Terbitkan** di aplikasi Meta. Isi tautan kebijakan privasi juga di kantor lewat Ruang CEO,
   Fondasi kantor, Atur tautan.

## Batasan

| | Facebook | Instagram |
| --- | --- | --- |
| Format | Reels vertikal 9:16 | Reels, disarankan 9:16 |
| Durasi | 3 sampai 90 detik | 3 detik sampai 15 menit |
| Ukuran | tidak dibatasi kantor | maksimal 300 MB |
| Batas harian | 30 per Halaman | 50 sampai 100 per akun (dokumen Meta tidak konsisten) |
| Sampul dari Studio | dicoba dipasang; bila ditolak, video tetap tayang | dikirim saat unggah bila alamat kantor bisa dibuka dari internet; selain itu frame detik ke-1 |
| Tarik dari penayangan | dari kantor | hapus sendiri di aplikasi Instagram |

- Video yang di luar batas ditolak sebelum diunggah. Atur durasi divisi maksimal 90 detik bila
  memakai Facebook.
- Video diberi label konten buatan AI bila centang "Tandai sebagai konten buatan AI" (di opsi
  YouTube pada pengaturan divisi) aktif.
- Sampul Instagram tidak bisa diganti lewat API setelah tayang. Kantor mengirimnya saat membuat
  wadah sebagai URL sementara (berlaku 24 jam, `/api/cover/...`) yang diunduh sendiri oleh server Meta,
  jadi alamat kantor harus bisa dibuka dari internet. Bila alamat kantor kosong atau lokal, atau Meta
  menolak sampulnya, Instagram memakai frame detik ke-1 dan alasannya tampil sebagai catatan.
- Untuk Halaman atau akun milik orang lain, perlu App Review dan Business Verification.
- Memutus akun atau Reset setup hanya menghapus token di kantor. Izin aplikasi dicabut lewat
  Pengaturan Facebook, Business Integrations. Kantor tidak mencabutnya sendiri karena itu akan
  memutus semua divisi yang login dengan akun Facebook yang sama.

## Bila gagal

| Pesan | Penyebab dan tindakan |
| --- | --- |
| Izin ... tidak diberikan saat login | Hubungkan ulang dan setujui semua izin. Bila izin itu tidak ditanyakan sama sekali, tambahkan ke kasus penggunaan (langkah 2). |
| Meta tidak memberikan satu pun Halaman Facebook | Saat login, di langkah memilih Halaman, centang Halaman yang tertaut ke Instagram. Bila dulu sudah memilih, klik "Edit pengaturan sebelumnya". |
| Halaman yang diberikan saat login (...) tidak tertaut | Halaman yang dicentang belum punya Instagram. Ulangi langkah 1 untuk Halaman itu, atau centang Halaman yang benar saat login. |
| Tidak ada Halaman Facebook yang bisa dikelola | Login ulang dan centang Halaman; pastikan kamu punya akses konten. |
| URL blocked saat login | Redirect URI belum sama persis dengan yang di langkah 3. |
| kode 190 | Token tidak berlaku (password diganti atau akses dicabut). Hubungkan ulang. |
| kode 10 atau 200 sampai 299 | Izin kurang. Periksa langkah 2, lalu hubungkan ulang. |
| Views tetap nol atau tidak muncul | Izin `read_insights` atau `instagram_manage_insights` belum diberikan. Data Meta bisa tertunda sampai 48 jam. |
| **Cocokkan dengan kanal** tidak menampilkan video lama | Hanya Reels yang terbaca, paling banyak 500 terbaru. Video Facebook biasa dan postingan foto tidak ikut. |

## Rujukan

- [Instagram Content Publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing/)
- [Facebook Reels Publishing API](https://developers.facebook.com/documentation/video-api/guides/reels-publishing)
- [Facebook Login for Business](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business)
- [Access Levels](https://developers.facebook.com/docs/graph-api/overview/access-levels)
