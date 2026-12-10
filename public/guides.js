// Panduan setup per platform sosmed (ditampilkan di modal). Diriset Des 2026 dari dokumentasi resmi
// Google, Meta, dan TikTok. Tampilan console platform sering berubah: jika nama menu berbeda, cari yang paling mirip.
// Langkah dengan copy: true menampilkan redirect URI kantor ini beserta tombol Salin.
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
    time: '±20–30 menit',
    need: [
      'Akun Instagram Professional (Bisnis atau Kreator). Ubah di aplikasi Instagram: Pengaturan → Jenis akun dan alat → Beralih ke akun profesional.',
      'Akun Meta for Developers (login dengan Facebook)',
      'Kantor di domain https yang bisa diakses internet (VPS). Instagram mengambil video dari URL publik, jadi localhost tidak bisa.',
    ],
    steps: [
      { t: 'Daftar sebagai developer Meta', d: 'Login dengan Facebook, lalu selesaikan pendaftaran (verifikasi email/nomor HP).', link: 'https://developers.facebook.com/', lt: 'Meta for Developers' },
      { t: 'Create App', d: 'My Apps → Create App. Pilih use case yang berhubungan dengan Instagram ("Manage messaging & content on Instagram"). Tipe: Business.', link: 'https://developers.facebook.com/apps/', lt: 'Buka My Apps' },
      { t: 'API setup with Instagram login', d: 'Di dashboard app: Instagram → API setup with Instagram login. Catat Instagram app ID dan Instagram app secret (ini berbeda dari App ID Meta di bagian atas).' },
      { t: 'Set up Instagram business login', d: 'Di Business login settings → OAuth redirect URIs, tambahkan URI berikut:', copy: true },
      { t: 'Izin yang dipakai', d: 'instagram_business_basic dan instagram_business_content_publish. Nama lama seperti instagram_content_publish sudah tidak dipakai untuk login Instagram.' },
      { t: 'Tambahkan akunmu sebagai Instagram Tester', d: 'App roles → Roles → Add People → Instagram Tester, isi username Instagram. Terima undangannya di Instagram: Pengaturan → Aplikasi dan situs web → Undangan tester. Selama app berstatus Development, hanya akun tester yang bisa dihubungkan.' },
      { t: 'Hubungkan per divisi', d: 'Tiap divisi login ke akun Instagram Professional-nya sendiri. Akun tidak harus terhubung ke Halaman Facebook.' },
    ],
    limits: [
      'Status Development cukup untuk akun milikmu sendiri yang didaftarkan sebagai tester. Untuk akun milik orang lain, perlu App Review dan Business Verification.',
      'Publikasi lewat API memakai URL video publik dan dibatasi jumlah post per 24 jam per akun.',
      'Integrasi Instagram di kantor ini menyusul di fase 2. Langkah di atas sudah bisa disiapkan dari sekarang.',
    ],
    sources: [
      ['Meta: Instagram API with Instagram Login', 'https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login'],
      ['Meta: Business Login for Instagram', 'https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login'],
    ],
  },

  facebook: {
    name: 'Facebook',
    level: 'Sulit',
    time: '±20–30 menit',
    need: [
      'Halaman Facebook (Page) untuk tiap divisi. Profil pribadi dan Grup tidak bisa diposting lewat API.',
      'Kamu admin, atau punya akses kelola konten di Halaman itu',
      'Akun Meta for Developers. Bisa memakai app yang sama dengan Instagram.',
    ],
    steps: [
      { t: 'Buka atau buat app Meta', d: 'My Apps → Create App, lalu pilih use case untuk mengelola Halaman ("Manage everything on your Page"). Kalau sudah membuat app untuk Instagram, tambahkan use case ini ke app yang sama.', link: 'https://developers.facebook.com/apps/', lt: 'Buka My Apps' },
      { t: 'Tambahkan izin Halaman', d: 'Di use case tersebut, tambahkan pages_show_list, pages_read_engagement, dan pages_manage_posts.' },
      { t: 'Facebook Login for Business → Settings', d: 'Di Valid OAuth Redirect URIs, tambahkan URI berikut:', copy: true },
      { t: 'Catat App ID & App secret', d: 'App settings → Basic. App secret muncul setelah klik Show.' },
      { t: 'Hubungkan per divisi', d: 'Login dengan akun Facebook yang mengelola Halaman, lalu pilih Halaman milik divisi itu. Kantor menyimpan token Halaman, bukan token akun pribadimu.' },
    ],
    limits: [
      'Status Development cukup untuk Halaman yang kamu kelola sendiri (akun kamu admin di app). Untuk Halaman milik orang lain, perlu App Review dan Business Verification.',
      'Integrasi Facebook di kantor ini menyusul di fase 2. Langkah di atas sudah bisa disiapkan dari sekarang.',
    ],
    sources: [
      ['Meta: Publish a Video (Video API)', 'https://developers.facebook.com/docs/video-api/guides/publishing/'],
      ['Meta: Facebook Login for Business', 'https://developers.facebook.com/docs/facebook-login/facebook-login-for-business'],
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
      { t: 'Buat app di Manage apps', d: 'Pilih Connect an app. Isi nama, ikon, kategori, deskripsi, serta URL kebijakan privasi dan syarat layanan.', link: 'https://developers.tiktok.com/apps/', lt: 'Buka Manage apps' },
      { t: 'Verifikasi domain lewat DNS TXT record', d: 'Saat mengisi URL (kebijakan privasi, syarat layanan, situs), TikTok meminta bukti bahwa domain itu milikmu. Pilih verifikasi DNS, lalu salin teks yang diberikan, bentuknya tiktok-developers-site-verification=kode-acak. Buka pengelola DNS domainmu, buat record bertipe TXT untuk host yang sama dengan URL (contoh: www.contoh.com, atau @ untuk domain utama), tempel teks itu sebagai nilainya, simpan, lalu klik Verify di TikTok. Perubahan DNS bisa butuh beberapa menit sampai beberapa jam. Kode ini unik per app, jadi salin dari halaman app-mu sendiri.' },
      { t: 'Tambahkan produk Login Kit dan Content Posting API', d: 'Di Content Posting API, aktifkan Direct Post. Scope yang diminta kantor ini: user.info.basic (nama akun), video.publish (tayang langsung), video.upload (kirim ke draf), dan video.list (statistik). Aktifkan keempatnya di app.' },
      { t: 'Isi Redirect URI di Login Kit', d: 'Tambahkan URI berikut (harus https, TikTok tidak menerima localhost):', copy: true },
      { t: 'Uji dengan Sandbox', d: 'Buat Sandbox di halaman app dan tambahkan akun TikTok-mu sebagai target user, supaya bisa mencoba sebelum app disetujui.' },
      { t: 'Catat Client key dan Client secret', d: 'Ada di halaman app (App details atau Credentials). Tempel keduanya di Setup TikTok.' },
      { t: 'Isi: Description (maks 120 karakter)', d: 'Kolom deskripsi app yang ditampilkan ke pengguna TikTok. Batasnya 120 karakter.', texts: [['Jawaban siap tempel (107 karakter)', "Run AI assistants that make short videos and post them to your own TikTok account, as draft or direct post."]] },
      { t: 'Jawab: Explain how each product and scope works', d: 'Pertanyaan di formulir review. Jawab dalam bahasa Inggris, hanya untuk scope yang benar-benar kamu minta. Hapus baris video.publish kalau belum memintanya (jalur paling aman: user.info.basic, video.upload, video.list lebih dulu). Ganti redirect URI dengan yang kamu daftarkan.', texts: [['Jawaban siap tempel (maks 1000 karakter, ini 759)', "Kantor Digital is a web app where an owner runs AI assistants that make short videos, one division per brand. Each division connects its own TikTok account with Login Kit. The owner approves the scopes on TikTok and can disconnect anytime, which revokes the token.\n\nuser.info.basic: reads display name and open_id to show which account is linked.\n\nvideo.upload: sends the finished video to the creator's TikTok inbox as a draft; the creator reviews and posts it in TikTok.\n\nvideo.publish: optional per division. Posts directly with the privacy the owner picks, limited to creator_info options (private only before audit).\n\nvideo.list: reads views, likes, comments and share URL of videos our app posted, for the dashboard.\n\nWe never sell or share TikTok data."]] },
      { t: 'Jawab: Describe your reason for this submission', d: 'Pertanyaan di formulir review. Kalimat terakhir hanya boleh dipakai kalau kamu benar-benar mengunggah rekaman layar asli dari Sandbox.', texts: [['Jawaban siap tempel', 'We are submitting Kantor Digital, a web application (https://www.zanetc.com) that helps a small content business produce short videos with AI assistants and publish them to its own TikTok accounts.\n\nEach division connects exactly one TikTok account that its owner controls, using Login Kit. Finished videos pass our internal quality check and are sent to that division\'s account through the Content Posting API, as a draft by default or as a direct post if the owner chooses.\n\nuser.info.basic shows which account is linked, video.upload sends drafts, video.publish posts directly with the privacy the owner chose, and video.list shows view, like and comment counts in our dashboard. The owner can disconnect at any time, which revokes the token. We do not sell or share TikTok data.\n\nThe demo videos show the full flow in our app: connecting, the permission page, a draft upload, a direct post, the statistics view and disconnecting. One is an animated walkthrough marked as sample data; the other shows the real app in the Sandbox.']] },
      { t: 'Siapkan demo video (mp4 atau mov)', d: 'Maksimal 5 berkas, masing-masing sampai 50 MB. Wajib rekaman layar asli dari situs kantor di Sandbox, dengan domain yang sama dengan URL yang didaftarkan. Tunjukkan berurutan: klik Hubungkan, halaman izin TikTok dengan semua scope, akun terhubung, kirim ke draf, langsung tayang (privat), statistik, lalu Putuskan. Semua produk dan scope yang diminta harus terlihat; hapus yang tidak dipakai sebelum review. Animasi tidak menggantikan rekaman asli, hanya pelengkap.' },
      { t: 'Opsional: video penjelas animasi 2D', d: 'Tempel prompt ini ke Claude Code yang memakai skill Lemo-Opuscar. Hasilnya film penjelas yang diberi tanda "sample data", bukan pengganti rekaman layar asli.', texts: [['Prompt siap tempel', 'Buat penjelas animasi 2D dengan Lemo-Opuscar, style Mascot Screencast, untuk demo integrasi TikTok aplikasi Kantor Digital (www.zanetc.com). Format mp4 1920x1080, 30 fps, di bawah 50 MB, sekitar 90 detik, takarir bahasa Inggris di layar, tanpa suara narator. Alurnya: (1) kartu TikTok "Belum terhubung" di Manajer Sosmed; (2) Login Kit, klik Hubungkan, halaman izin TikTok dengan scope user.info.basic, video.upload, video.publish, video.list dicentang satu per satu, lalu "Terhubung"; (3) video.upload, mode "Kirim ke draf", video masuk kotak draf TikTok dan kreator menekan Post; (4) video.publish, mode "Langsung tayang" dengan privasi "Hanya saya"; (5) video.list, views, suka, komentar; (6) Putuskan, token dicabut, kartu kembali "Belum terhubung". Pakai label antarmuka asli aplikasi dalam bahasa Indonesia. Halaman TikTok digambar netral tanpa logo. Takarir pertama dan kartu penutup harus menyebut "Animated walkthrough of the real flow. Sample data." Semua nama dan angka adalah data contoh.']] },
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
