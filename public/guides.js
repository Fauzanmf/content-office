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
    ],
    steps: [
      { t: 'Daftar TikTok for Developers', d: 'Login, lalu buat organisasi atau pakai akun pribadi.', link: 'https://developers.tiktok.com/', lt: 'TikTok for Developers' },
      { t: 'Buat app (Manage apps → Connect an app)', d: 'Isi nama, ikon, kategori, deskripsi, serta URL kebijakan privasi dan syarat layanan.', link: 'https://developers.tiktok.com/apps/', lt: 'Buka Manage apps' },
      { t: 'Tambahkan produk Login Kit dan Content Posting API', d: 'Di Content Posting API, aktifkan Direct Post. Scope yang dipakai: user.info.basic dan video.publish (atau video.upload untuk mengirim ke draf/inbox).' },
      { t: 'Login Kit → Redirect URI', d: 'Tambahkan URI berikut (harus https):', copy: true },
      { t: 'Uji dengan Sandbox', d: 'Buat Sandbox di halaman app dan tambahkan akun TikTok-mu sebagai target user, supaya bisa mencoba sebelum app disetujui.' },
      { t: 'Catat Client key & Client secret', d: 'Ada di halaman app (App details / Credentials).' },
      { t: 'Submit for review, lalu audit Content Posting', d: 'Review membuka scope video.publish. Audit Content Posting API terpisah, dan diperlukan agar video bisa tampil publik.' },
    ],
    limits: [
      'Sebelum lolos audit: video hanya bisa diposting sebagai privat (SELF_ONLY), akun tujuan harus berstatus privat, dan maksimal 5 akun per 24 jam. Posting ke akun publik akan ditolak (unaudited_client_can_only_post_to_private_accounts).',
      'Integrasi TikTok di kantor ini menyusul di fase 3. Langkah di atas sudah bisa disiapkan dari sekarang, karena review dan audit memakan waktu.',
    ],
    sources: [
      ['TikTok: Content Sharing Guidelines', 'https://developers.tiktok.com/docs/en/content-sharing-guidelines'],
      ['TikTok: Content Posting API', 'https://developers.tiktok.com/doc/content-posting-api-get-started'],
    ],
  },
};
