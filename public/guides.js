// Panduan setup per platform sosmed (ditampilkan di modal). Diriset Des 2026 dari dokumentasi resmi
// Google, Meta, dan TikTok. Tampilan console platform sering berubah: jika nama menu berbeda, cari yang paling mirip.
// Langkah dengan copy: true menampilkan redirect URI kantor ini beserta tombol Salin.
// sub: urutan klik di dalam satu langkah. perms: daftar [izin, kegunaannya].
const META_USE_CASES = ['Alamat langsung. Ganti ID_APLIKASI dengan ID aplikasimu. Bila tidak terbuka, pakai menu kiri.', 'https://developers.facebook.com/apps/ID_APLIKASI/use_cases/'];
const META_PAGE_PERMS = {
  t: 'Tambahkan izin Halaman',
  d: 'Izin ditambahkan di dashboard aplikasi Meta, di menu Kasus penggunaan. Bukan di Halaman Facebook-mu.',
  link: 'https://developers.facebook.com/apps/', lt: 'Buka Aplikasi Saya',
  sub: [
    'Di Aplikasi Saya, klik aplikasimu.',
    'Di menu kiri, klik Kasus penggunaan (ikon pensil, di bawah Tindakan yang Diperlukan).',
    'Cari kasus penggunaan untuk mengelola Halaman ("Manage everything on your Page"), lalu klik tombol Sesuaikan (Customize) di sampingnya. Kalau tidak ada di daftar, tambahkan dulu lewat tombol tambah kasus penggunaan di halaman yang sama.',
    'Di daftar izin dan fitur, cari tiap izin di bawah ini dan klik Tambahkan (Add) di sampingnya. Izin yang sudah aktif dilewati saja.',
    'Selesai bila semuanya tidak lagi menampilkan tombol Tambahkan. Untuk Halaman milikmu sendiri, tidak perlu mengajukan App Review.',
  ],
  perms: [
    ['pages_show_list', 'menampilkan daftar Halaman saat menghubungkan (biasanya sudah aktif)'],
    ['pages_read_engagement', 'membaca data Halaman dan status video'],
    ['pages_manage_posts', 'menerbitkan Reels'],
    ['pages_manage_engagement', 'memasang sampul dan membaca statistik'],
    ['pages_read_user_content', 'memasang sampul'],
    ['read_insights', 'membaca jumlah views'],
  ],
  texts: [META_USE_CASES],
};
const META_IG_PERMS = {
  t: 'Tambahkan izin Instagram',
  d: 'Lewati bila hanya memakai Facebook. Tempatnya sama, di menu Kasus penggunaan.',
  sub: [
    'Di menu kiri aplikasi, klik Kasus penggunaan.',
    'Pada "Kelola pesan & konten di Instagram", klik Sesuaikan (Customize).',
    'Pilih bagian penyiapan API dengan Facebook Login (API setup with Facebook Login). Jangan pilih yang dengan Instagram Login.',
    'Di langkah pertama bagian itu, untuk pengelolaan konten, klik tombol tambahkan semua izin yang diperlukan (Add all required permissions). Izin untuk pesan tidak perlu.',
    'Buka daftar izin dan fitur, lalu pastikan semua izin di bawah ini aktif. Yang belum, klik Tambahkan (Add).',
  ],
  perms: [
    ['instagram_basic', 'mengenali akun Instagram'],
    ['instagram_content_publish', 'menerbitkan Reels'],
    ['instagram_manage_insights', 'membaca views, suka, dan komentar (biasanya perlu ditambah sendiri)'],
    ['pages_show_list', 'menemukan Halaman yang terhubung ke Instagram'],
    ['pages_read_engagement', 'membaca data Halaman itu'],
  ],
  texts: [META_USE_CASES],
};
window.SOCIAL_GUIDES = {
  youtube: {
    name: 'YouTube',
    level: 'Sedang',
    time: '±10 menit, sekali untuk semua kanal',
    need: ['Akun Google (gratis)', 'Kanal YouTube untuk tiap divisi (boleh beberapa kanal di satu akun Google lewat Brand Account)'],
    steps: [
      { t: 'Buat proyek Google Cloud', d: 'Beri nama bebas, misal "Kantor Digital". Kalau sudah punya proyek, pilih saja.', link: 'https://console.cloud.google.com/projectcreate', lt: 'Buat proyek' },
      { t: 'Aktifkan YouTube Data API v3', d: 'Pastikan proyek yang benar terpilih di bagian atas, lalu klik Enable.', link: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com', lt: 'Buka YouTube Data API v3' },
      { t: 'Branding', d: 'Google Auth Platform → Branding → Get started. Isi nama aplikasi, email dukungan, dan email kontak developer. Untuk publish dan audit, isi juga Application privacy policy link dan Application terms of service link (sama dengan langkah 4 di Setup YouTube). Selama masih Testing, tautan dan logo boleh kosong.', link: 'https://console.cloud.google.com/auth/branding', lt: 'Buka Branding' },
      { t: 'Audience → External → Publish app', d: 'Pilih External, lalu klik Publish app agar statusnya "In production". Kalau dibiarkan "Testing", akun harus didaftarkan sebagai test user dan sambungan putus setiap ±7 hari. Verifikasi Google tidak wajib untuk dipakai sendiri.', link: 'https://console.cloud.google.com/auth/audience', lt: 'Buka Audience' },
      { t: 'Clients → Create client', d: 'Application type: Web application. Di Authorized redirect URIs, tambahkan URI di bawah ini persis, tanpa spasi atau garis miring tambahan:', link: 'https://console.cloud.google.com/auth/clients', lt: 'Buka Clients', copy: true },
      { t: 'Salin Client ID & Client secret', d: 'Client secret hanya ditampilkan sekali saat dibuat. Langsung salin atau unduh JSON-nya. Kalau terlewat, buat secret baru di halaman client itu.' },
      { t: 'Tempel di Setup YouTube, lalu Hubungkan', d: 'Di tiap divisi klik Hubungkan. Google akan menampilkan "Google hasn\'t verified this app": klik Advanced → Go to … (unsafe). Itu wajar untuk aplikasi pribadi. Pilih kanal untuk divisi itu, lalu centang semua izin.' },
      { t: 'Uji dengan 1 video Privat', d: 'Set Visibilitas: Privat di Pengaturan, lalu Terbitkan sekarang. Cek hasilnya di YouTube Studio.' },
    ],
    limits: [
      'Proyek yang belum lolos audit YouTube API bisa dipaksa mengunggah sebagai privat. Ajukan "YouTube API Services audit" bila video harus langsung publik.',
      'Kuota default per proyek: 100 upload video per hari (jatah terpisah), ditambah 10.000 unit per hari untuk panggilan lain seperti statistik. Kuota direset tengah malam waktu Pasifik. Lihat di APIs & Services → Quotas, dan ajukan tambahan bila perlu.',
      'Client Google ini khusus untuk kantormu. Ketentuan Google melarang client dibagikan ke pemasang lain atau ditanam di kode open source.',
      'Uji lokal: buka kantor lewat http://localhost:PORT (bukan 127.0.0.1).',
    ],
    sources: [
      ['Google: membuat OAuth client', 'https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid'],
      ['YouTube Data API: upload video', 'https://developers.google.com/youtube/v3/guides/uploading_a_video'],
    ],
  },

  instagram: {
    name: 'Instagram',
    level: 'Sulit',
    time: '±20 menit bila aplikasi Meta sudah dibuat',
    need: [
      'Aplikasi Meta yang sama dengan Facebook (lihat Panduan Facebook)',
      'Akun Instagram Professional (Bisnis atau Kreator) untuk tiap divisi. Ubah di aplikasi Instagram: Pengaturan, Jenis akun dan alat, Beralih ke akun profesional.',
      'Akun Instagram itu terhubung ke Halaman Facebook yang kamu kelola',
    ],
    steps: [
      { t: 'Hubungkan Instagram ke Halaman', d: 'Buka Halaman Facebook divisi, lalu Settings, Linked accounts, Instagram, Connect account. Login dengan akun Instagram divisi.' },
      { t: 'Pastikan kasus penggunaan Instagram ada', d: 'Buka aplikasi Meta dan lihat daftar kasus penggunaannya. Kalau "Kelola pesan & konten di Instagram" belum dicentang saat membuat aplikasi, tambahkan sekarang. Pilih pengaturan API dengan Facebook Login, bukan Instagram Login.', link: 'https://developers.facebook.com/apps/', lt: 'Buka Aplikasi Saya' },
      META_IG_PERMS,
      { t: 'Daftarkan redirect URI', d: 'Di menu kiri aplikasi Meta, buka Facebook Login for Business, lalu Pengaturan (Settings). Di Valid OAuth Redirect URIs, tambahkan URI berikut. Domain Aplikasi juga harus sudah diisi; caranya ada di Panduan Facebook.', copy: true },
      { t: 'Isi App ID dan secret di kantor', d: 'Ruang CEO, Manager Hubungan Eksternal, Mulai setup Instagram. Bila sudah diisi lewat Facebook, lewati langkah ini.' },
      { t: 'Hubungkan per divisi', d: 'Di tab Sosmed divisi, klik Hubungkan pada Instagram, login dengan Facebook, lalu centang Halaman dan akun Instagram divisi itu. Bila ada lebih dari satu, kantor menampilkan pilihan.' },
      { t: 'Uji dengan 1 video', d: 'Terbitkan satu video, lalu buka dari akun yang tidak punya peran di aplikasi untuk memastikan video terlihat publik.' },
    ],
    limits: [
      'Reels 3 detik sampai 15 menit, maksimal 300 MB.',
      'Jumlah postingan lewat API dibatasi per akun dalam 24 jam. Dokumentasi Meta menyebut 50 di satu bagian dan 100 di bagian lain.',
      'Video tidak bisa ditarik dari kantor. Hapus sendiri di aplikasi Instagram.',
      'Sampul dari Studio dikirim saat unggah dan tidak bisa diganti dari kantor setelah tayang. Server Meta mengunduhnya sendiri, jadi alamat kantor harus bisa dibuka dari internet; bila tidak, Instagram memakai frame detik ke-1.',
      'Untuk akun milik orang lain, perlu App Review dan Business Verification.',
    ],
    sources: [
      ['Meta: Instagram Content Publishing', 'https://developers.facebook.com/docs/instagram-platform/content-publishing/'],
      ['Meta: Facebook Login for Business', 'https://developers.facebook.com/docs/facebook-login/facebook-login-for-business'],
    ],
  },

  facebook: {
    name: 'Facebook',
    level: 'Sulit',
    time: '±20 menit, sekali untuk semua Halaman',
    need: [
      'Halaman Facebook (Page) untuk tiap divisi. Profil pribadi dan Grup tidak bisa diposting lewat API.',
      'Kamu admin, atau punya akses kelola konten di Halaman itu',
      'Akun Meta for Developers (login dengan akun Facebook)',
      'Alamat kantor https. Untuk uji lokal, http://localhost.',
    ],
    steps: [
      { t: 'Daftar sebagai developer Meta', d: 'Login dengan Facebook, lalu selesaikan pendaftaran (verifikasi email atau nomor HP).', link: 'https://developers.facebook.com/', lt: 'Meta for Developers' },
      { t: 'Buat aplikasi, tahap 1: Detail aplikasi', d: 'Di Aplikasi Saya, klik Buat Aplikasi. Isi Nama aplikasi (maksimal 30 karakter, bisa diubah nanti) dan Email kontak aplikasi yang rutin kamu periksa. Klik Berikutnya.', link: 'https://developers.facebook.com/apps/', lt: 'Buka Aplikasi Saya' },
      { t: 'Tahap 2: Contoh penggunaan', d: 'Di Filter berdasarkan, pilih Pengelolaan konten. Centang kasus penggunaan untuk mengelola Halaman (bahasa Inggris: "Manage everything on your Page") dan "Kelola pesan & konten di Instagram". Threads, iklan, dan Messenger tidak dipakai kantor ini. Klik Berikutnya.' },
      { t: 'Tahap 3: Bisnis', d: 'Pilih portofolio bisnis yang memuat Halaman divisimu. Portofolio yang belum terverifikasi boleh dipakai untuk Halaman sendiri. Belum punya? Klik "Buat portofolio bisnis", isi nama portofolio, nama depan, nama belakang, dan email bisnis. Klik Berikutnya.' },
      { t: 'Tahap 4: Persyaratan', d: 'Biasanya tertulis "Tidak ada persyaratan yang diidentifikasi". Klik Berikutnya.' },
      { t: 'Tahap 5: Gambaran umum', d: 'Periksa nama, email, dan bisnis. Di Kasus penggunaan, klik tulisan "+ kasus penggunaan" untuk memastikan Halaman dan Instagram ada di daftar. Kalau belum, klik Sebelumnya dan centang. Lalu klik Buat Aplikasi.' },
      META_PAGE_PERMS,
      META_IG_PERMS,
      { t: 'Redirect URI, bagian 1: isi Pengaturan aplikasi', d: 'Di Aplikasi Saya, klik aplikasimu. Di menu kiri buka Pengaturan aplikasi, lalu Dasar. Di Domain Aplikasi, ketik domain kantor tanpa https:// dan tekan Enter (contoh: domainmu.com, berlaku juga untuk subdomainnya). Periksa Email Kontak, lalu klik Simpan perubahan di bawah halaman. URL kebijakan privasi, Penghapusan data pengguna, App icon, dan Kategori boleh menyusul; isi sebelum membuka menu Terbitkan. Abaikan bagian Threads.', link: 'https://developers.facebook.com/apps/', lt: 'Buka Aplikasi Saya', texts: [['Alamat langsung. Ganti ID_APLIKASI dengan ID aplikasi yang tampil di paling atas halaman Dasar.', 'https://developers.facebook.com/apps/ID_APLIKASI/settings/basic/']] },
      { t: 'Redirect URI, bagian 2: daftarkan alamat kembali', d: 'Masih di menu kiri, buka Facebook Login for Business, lalu Pengaturan (Settings). Di Valid OAuth Redirect URIs, tambahkan URI berikut persis sama, lalu simpan:', copy: true },
      { t: 'Opsional: buat Configuration', d: 'Bila Meta meminta konfigurasi, buat di Facebook Login for Business, Configurations, dengan jenis token "User access token" dan semua izin Facebook serta Instagram. Salin Configuration ID-nya.' },
      { t: 'Catat App ID dan App secret', d: 'Kembali ke Pengaturan aplikasi, Dasar. ID aplikasi dan rahasia aplikasi ada di paling atas; klik Tampilkan untuk melihat rahasianya. Jangan memakai ID dan rahasia aplikasi Threads di bagian bawah. Tempel keduanya di Setup Facebook dan Instagram, dan jangan bagikan rahasianya.' },
      { t: 'Hubungkan per divisi', d: 'Di tab Sosmed divisi, klik Hubungkan pada Facebook dan centang Halaman divisi itu. Kantor menyimpan token Halaman, bukan token akun pribadimu.' },
      { t: 'Uji dengan 1 video', d: 'Terbitkan satu video, lalu buka dari akun yang tidak punya peran di aplikasi. Bila tidak terlihat, buka menu Terbitkan di aplikasi Meta. Sebelumnya lengkapi URL kebijakan privasi, Penghapusan data pengguna, dan Kategori di Pengaturan aplikasi, Dasar.' },
    ],
    limits: [
      'Video dikirim sebagai Reels: vertikal 9:16, 3 sampai 90 detik, maksimal 30 per Halaman dalam 24 jam. Video mendatar atau lebih panjang ditolak sebelum diunggah.',
      'Aplikasi berstatus Development dipakai oleh akun yang punya peran di aplikasi itu. Untuk Halaman milik orang lain, perlu App Review dan Business Verification.',
      'Memutus akun di kantor hanya menghapus token. Cabut izin aplikasi lewat Pengaturan Facebook, Business Integrations.',
    ],
    sources: [
      ['Meta: Reels Publishing API', 'https://developers.facebook.com/documentation/video-api/guides/reels-publishing'],
      ['Meta: Facebook Login for Business', 'https://developers.facebook.com/docs/facebook-login/facebook-login-for-business'],
      ['Meta: Access Levels', 'https://developers.facebook.com/docs/graph-api/overview/access-levels'],
    ],
  },

  tiktok: {
    name: 'TikTok',
    level: 'Sulit',
    time: '±30 menit, ditambah menunggu review/audit',
    need: [
      'Akun TikTok for Developers',
      'Kantor di domain https (VPS). TikTok meminta redirect URI https dan situs yang bisa diverifikasi.',
      'Halaman Kebijakan Privasi dan Syarat Layanan (dibutuhkan saat review)',
      'Akses ke pengaturan DNS domainmu, untuk menambah TXT record verifikasi',
    ],
    steps: [
      { t: 'Daftar TikTok for Developers', d: 'Login, lalu buat organisasi atau pakai akun pribadi.', link: 'https://developers.tiktok.com/', lt: 'TikTok for Developers' },
      { t: 'Buat app di Manage apps', d: 'Pilih Connect an app. Isi nama, ikon, kategori, deskripsi, serta URL kebijakan privasi dan syarat layanan. Reviewer menolak bila nama atau ikon berbeda di salah satu tempat. Nama app harus sama persis dengan domain situs (app "abc123" di abc123.com, dengan URL abc123.com/privacy-policy dan abc123.com/terms-of-service), dengan nama yang tampil di situs, dan dengan judul kedua dokumen ("abc123 Privacy Policy" dan "abc123 Terms of Service"). Ikon yang diunggah harus tampil sebagai favicon dan di bagian atas situs serta kedua dokumen. Kedua dokumen juga harus menyebut nama app dan menjelaskan siapa "kami" (we, us, our) di bagian awal. Kantor ini boleh tetap tampil dengan nama perusahaanmu sendiri, asalkan situs dan kedua dokumen menjelaskan bahwa kantor ini adalah ruang kerja milik app tersebut, dengan alamat kantor disebut jelas.', link: 'https://developers.tiktok.com/apps/', lt: 'Buka Manage apps' },
      { t: 'Verifikasi domain lewat DNS TXT record', d: 'Saat mengisi URL (kebijakan privasi, syarat layanan, situs), TikTok meminta bukti bahwa domain itu milikmu. Pilih verifikasi DNS, lalu salin teks yang diberikan, bentuknya tiktok-developers-site-verification=kode-acak. Buka pengelola DNS domainmu, buat record bertipe TXT untuk host yang sama dengan URL (contoh: www.contoh.com, atau @ untuk domain utama), tempel teks itu sebagai nilainya, simpan, lalu klik Verify di TikTok. Perubahan DNS bisa butuh beberapa menit sampai beberapa jam. Kode ini unik per app, jadi salin dari halaman app-mu sendiri.' },
      { t: 'Tambahkan produk Login Kit dan Content Posting API', d: 'Di Content Posting API, aktifkan Direct Post. Scope yang diminta kantor ini: user.info.basic (nama akun), video.publish (tayang langsung), video.upload (kirim ke draf), dan video.list (statistik). Aktifkan keempatnya di app.' },
      { t: 'Isi Redirect URI di Login Kit', d: 'Tambahkan URI berikut (harus https, TikTok tidak menerima localhost):', copy: true },
      { t: 'Uji dengan Sandbox', d: 'Buat Sandbox di halaman app dan tambahkan akun TikTok-mu sebagai target user, supaya bisa mencoba sebelum app disetujui.' },
      { t: 'Catat Client key dan Client secret', d: 'Ada di halaman app (App details atau Credentials). Tempel keduanya di Setup TikTok.' },
      { t: 'Isi: Description (maks 120 karakter)', d: 'Kolom deskripsi app yang ditampilkan ke pengguna TikTok. Batasnya 120 karakter.', texts: [['Jawaban siap tempel (107 karakter)', "Run AI assistants that make short videos and post them to your own TikTok account, as draft or direct post."]] },
      { t: 'Jawab: Explain how each product and scope works', d: 'Pertanyaan di formulir review. Jawab dalam bahasa Inggris, hanya untuk scope yang benar-benar kamu minta. Hapus baris video.publish kalau belum memintanya (jalur paling aman: user.info.basic, video.upload, video.list lebih dulu). Ganti redirect URI dengan yang kamu daftarkan.', texts: [['Jawaban siap tempel (maks 1000 karakter, ini 751)', "zanetc is a web app where an owner runs AI assistants that make short videos, one division per brand. Each division connects its own TikTok account with Login Kit. The owner approves the scopes on TikTok and can disconnect anytime, which revokes the token.\n\nuser.info.basic: reads display name and open_id to show which account is linked.\n\nvideo.upload: sends the finished video to the creator's TikTok inbox as a draft; the creator reviews and posts it in TikTok.\n\nvideo.publish: optional per division. Posts directly with the privacy the owner picks, limited to creator_info options (private only before audit).\n\nvideo.list: reads views, likes, comments and share URL of videos our app posted, for the dashboard.\n\nWe never sell or share TikTok data."]] },
      { t: 'Jawab: Describe your reason for this submission', d: 'Pertanyaan di formulir review. Paragraf terakhir hanya boleh dipakai kalau kamu benar-benar mengunggah rekaman layar asli dari Sandbox seperti yang dijelaskan di sana.', texts: [['Jawaban siap tempel', 'We are submitting zanetc, a web application (https://www.zanetc.com) that helps a small content business produce short videos with AI assistants and publish them to its own TikTok accounts.\n\nEach division connects exactly one TikTok account that its owner controls, using Login Kit. Finished videos pass our internal quality check and are sent to that division\'s account through the Content Posting API, as a draft by default or as a direct post if the owner chooses.\n\nuser.info.basic shows which account is linked, video.upload sends drafts, video.publish posts directly with the privacy the owner chose, and video.list shows view, like and comment counts in our dashboard. The owner can disconnect at any time, which revokes the token. We do not sell or share TikTok data.\n\nThe demo video is one continuous screen recording of the real app in the TikTok Sandbox. It starts on https://www.zanetc.com, opens the app, and shows connecting, the TikTok permission page with every scope, a draft upload, a direct post, the statistics view and disconnecting.']] },
      { t: 'Siapkan demo video (mp4 atau mov)', d: 'Maksimal 5 berkas, masing-masing sampai 50 MB. Reviewer menolak video animasi atau potongan yang tidak menunjukkan alur lengkap. Rekam satu video layar asli tanpa potongan, memakai Sandbox (tambahkan akun TikTok-mu sebagai target user) dengan bilah alamat browser terlihat. Mulai dari situs yang didaftarkan sebagai Website URL, lalu buka kantor ini; alamat kantor harus berada di domain yang sama dengan Website URL (subdomain seperti kantor.contoh.com boleh). Tunjukkan berurutan: klik Hubungkan, halaman izin TikTok dengan semua scope, akun terhubung, kirim ke draf lalu draf terlihat di kotak masuk aplikasi TikTok, langsung tayang (privat) lalu video terlihat di profil TikTok, statistik, lalu Putuskan. Semua produk dan scope yang diminta harus terlihat dipakai; hapus yang tidak dipakai sebelum review.' },
      { t: 'Opsional: video penjelas animasi 2D', d: 'Tempel prompt ini ke Claude Code yang memakai skill Lemo-Opuscar. Hasilnya film penjelas yang diberi tanda "sample data", bukan pengganti rekaman layar asli.', texts: [['Prompt siap tempel', 'Buat penjelas animasi 2D dengan Lemo-Opuscar, style Mascot Screencast, untuk demo integrasi TikTok aplikasi zanetc (www.zanetc.com). Format mp4 1920x1080, 30 fps, di bawah 50 MB, sekitar 90 detik, takarir bahasa Inggris di layar, tanpa suara narator. Alurnya: (1) kartu TikTok "Belum terhubung" di Manajer Sosmed; (2) Login Kit, klik Hubungkan, halaman izin TikTok dengan scope user.info.basic, video.upload, video.publish, video.list dicentang satu per satu, lalu "Terhubung"; (3) video.upload, mode "Kirim ke draf", video masuk kotak draf TikTok dan kreator menekan Post; (4) video.publish, mode "Langsung tayang" dengan privasi "Hanya saya"; (5) video.list, views, suka, komentar; (6) Putuskan, token dicabut, kartu kembali "Belum terhubung". Pakai label antarmuka asli aplikasi dalam bahasa Indonesia. Halaman TikTok digambar netral tanpa logo. Takarir pertama dan kartu penutup harus menyebut "Animated walkthrough of the real flow. Sample data." Semua nama dan angka adalah data contoh.']] },
      { t: 'Ajukan review, lalu audit Content Posting', d: 'Review membuka scope video.publish. Audit Content Posting API terpisah, dan diperlukan agar video bisa tampil publik.' },
    ],
    limits: [
      'Dua mode posting, dipilih per divisi di pengaturan sosmed. Kirim ke draf: video masuk kotak masuk aplikasi TikTok dan pemilik akun menayangkannya sendiri; caption tidak ikut terkirim, dan maksimal 5 draf menunggu per 24 jam. Langsung tayang: video tayang otomatis dengan caption dari kantor.',
      'Sebelum lolos audit: video langsung tayang hanya bisa diposting sebagai privat (SELF_ONLY), akun tujuan harus berstatus privat, dan maksimal 5 akun per 24 jam. Posting publik ditolak (unaudited_client_can_only_post_to_private_accounts). Mode kirim ke draf tidak terkena batasan ini.',
      'Video privat tidak punya tautan atau statistik. Statistik (views, suka, komentar) baru ditarik untuk video yang sudah publik.',
      'Token akses TikTok berlaku 2 jam dan diperbarui otomatis. Izin akun berlaku 180 hari sejak terakhir diperbarui; setelah itu akun perlu dihubungkan ulang.',
    ],
    sources: [
      ['TikTok: Content Sharing Guidelines', 'https://developers.tiktok.com/docs/en/content-sharing-guidelines'],
      ['TikTok: Content Posting API', 'https://developers.tiktok.com/doc/content-posting-api-get-started'],
    ],
  },
};
