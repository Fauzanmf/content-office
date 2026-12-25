'use strict';
// Definisi tahap produksi dan prompt untuk tiap staf AI.

// Berkas thumbnail final (dipakai juga oleh Manajer Sosmed saat memposting).
const THUMBNAIL_FILE = 'thumbnail-final.jpg';

const STAGES = [
  { id: 'brainstorm', name: 'Brainstorm', staff: 'Ideator', heavy: false, output: '01-ide.md' },
  { id: 'script', name: 'Script', staff: 'Penulis', heavy: false, output: '02-script.md' },
  { id: 'production', name: 'Studio', staff: 'Sutradara', heavy: true, output: 'final.mp4' },
  { id: 'review', name: 'QC & Publikasi', staff: 'Editor', heavy: false, output: '04-publikasi.md' },
  // Hanya untuk video yang lolos QC. Hasilnya dipakai Manajer Sosmed saat memposting.
  { id: 'thumbnail', name: 'Thumbnail', staff: 'Desainer Thumbnail', heavy: false, output: THUMBNAIL_FILE },
];

// Ukuran thumbnail: 1280x720 untuk video horizontal, 720x1280 untuk video vertikal.
function thumbnailSize(div) {
  return div.format === '16:9' ? { w: 1280, h: 720 } : { w: 720, h: 1280 };
}

function formatInfo(div) {
  return div.format === '16:9'
    ? { label: 'video horizontal 16:9 (YouTube biasa)', size: '1920x1080' }
    : { label: 'video vertikal 9:16 (YouTube Shorts / Reels)', size: '1080x1920' };
}

// Aturan Do & Don't dari Ruang CEO yang berlaku untuk divisi ini.
function rulesFor(rules, div) {
  return (rules || []).filter((r) => r.active !== false && (r.scope === 'all' || r.scope === div.id));
}
function rulesBlock(rules, div) {
  const list = rulesFor(rules, div);
  if (!list.length) return '';
  const dos = list.filter((r) => r.type === 'do');
  const donts = list.filter((r) => r.type === 'dont');
  const out = ['ATURAN WAJIB DARI CEO (selalu patuhi; aturan ini lebih penting daripada pertimbangan kreatif):'];
  if (dos.length) out.push('LAKUKAN:', ...dos.map((r) => `- ${r.text}`));
  if (donts.length) out.push('JANGAN:', ...donts.map((r) => `- ${r.text}`));
  return out.join('\n');
}
function rulesMarkdown(rules, div) {
  const list = rulesFor(rules, div);
  const dos = list.filter((r) => r.type === 'do');
  const donts = list.filter((r) => r.type === 'dont');
  return [
    `# Aturan CEO untuk divisi ${div.name}`,
    `(salinan saat tahap dijalankan: ${new Date().toISOString()})`,
    '',
    '## ✅ Lakukan',
    ...(dos.length ? dos.map((r) => `- ${r.text}${r.scope === 'all' ? '' : ' (khusus divisi ini)'}`) : ['- (belum ada)']),
    '',
    '## ⛔ Jangan',
    ...(donts.length ? donts.map((r) => `- ${r.text}${r.scope === 'all' ? '' : ' (khusus divisi ini)'}`) : ['- (belum ada)']),
    '',
  ].join('\n');
}

// Arahan tetap untuk staf ini + arahan langsung untuk pekerjaan ini + catatan revisi.
function directionBlock(stageId, div, job, ctx) {
  const out = [];
  const note = div.staffNotes && div.staffNotes[stageId];
  if (note) out.push(`ARAHAN TETAP DARI CEO UNTUK PERANMU DI DIVISI INI:\n${note}`);
  const list = ((job && job.directives && job.directives[stageId]) || []).map((d) => `- ${d.text}`);
  if (list.length) out.push(`ARAHAN LANGSUNG DARI CEO UNTUK VIDEO INI (prioritas tertinggi, ikuti persis):\n${list.join('\n')}`);
  if (ctx && ctx.previousVersion) {
    out.push(`INI PENGERJAAN ULANG (revisi ke-${ctx.revision}). Hasil versi sebelumnya ada di folder ${ctx.previousVersion}/ — baca sebagai referensi, lalu buat versi baru yang menerapkan arahan di atas.`);
  }
  return out.join('\n\n');
}

function header(div, staffRole, rules) {
  const f = formatInfo(div);
  const lines = [
    `Kamu adalah ${staffRole} di divisi "${div.name}" sebuah kanal YouTube animasi.`,
    `Niche: ${div.niche}`,
    div.audience ? `Target penonton: ${div.audience}` : '',
    `Bahasa video: ${div.language || 'Indonesia'}`,
    `Format: ${f.label}, durasi sekitar ${div.duration || 45} detik.`,
    div.notes ? `Catatan gaya kanal dari produser: ${div.notes}` : '',
    rulesBlock(rules, div),
  ];
  return lines.filter(Boolean).join('\n');
}

const RULES = [
  'Kerjakan semuanya di folder kerja saat ini.',
  'Jangan bertanya atau meminta konfirmasi; ambil keputusan sendiri.',
  'Jangan memakai karakter, merek, logo, atau musik yang dilindungi hak cipta.',
  // Batas konten bawaan: berlaku untuk semua niche dan tidak bisa dilonggarkan lewat aturan CEO.
  'BATAS KONTEN (mutlak): jangan membuat konten seksual atau intim, tubuh telanjang, atau kekerasan grafis. Jangan menggambarkan atau meniru wajah, suara, atau identitas orang nyata (publik maupun pribadi) tanpa izin tertulis. Jangan membuat konten yang menyerang, melecehkan, atau menyesatkan. Film dibuat dari animasi dan ilustrasi buatan sendiri, bukan foto atau video orang nyata.',
].join('\n');

// Satu baris untuk Editor QC: pelanggaran batas konten selalu menggagalkan video.
const CONTENT_QC = 'Periksa juga BATAS KONTEN. Jika naskah, gambar, atau narasi memuat konten seksual/intim, tubuh telanjang, kekerasan grafis, atau meniru orang nyata, baris pertama HARUS "STATUS: PERLU PERBAIKAN" dan jelaskan alasannya di Hasil QC.';

// Bahan unggahan per platform untuk Manajer Sosmed (hanya platform yang dipakai divisi ini).
const PUBLISH_SPEC = {
  youtube: '"youtube": { "title": "maks. 100 karakter", "description": "deskripsi lengkap", "tags": ["tag1", "tag2"] }',
  instagram: '"instagram": { "caption": "maks. 2.200 karakter termasuk hashtag" }',
  facebook: '"facebook": { "description": "deskripsi untuk Reels Facebook" }',
  tiktok: '"tiktok": { "caption": "caption singkat + hashtag" }',
};
function publishJsonBlock(div) {
  const targets = ((div.social && div.social.targets) || []).filter((p) => PUBLISH_SPEC[p]);
  if (!targets.length) return '';
  return [
    `Jika STATUS SIAP UPLOAD, tulis juga publikasi.json (JSON valid, UTF-8, tanpa komentar) dengan bentuk persis:`,
    `{ ${targets.map((p) => PUBLISH_SPEC[p]).join(', ')} }`,
    '   Isi sesuai platform (judul YouTube boleh sama dengan Judul YouTube di 04-publikasi.md). Jangan tambahkan template/hashtag kanal; itu ditambahkan otomatis.',
  ].join('\n');
}

const prompts = {
  brainstorm(div, job, ctx) {
    const history = (ctx.previousTitles || []).slice(-25);
    return [
      header(div, 'Ideator', ctx.rules),
      directionBlock('brainstorm', div, job, ctx),
      job.topic
        ? `Arahan produser untuk video ini: ${job.topic}`
        : 'Produser tidak memberi arahan khusus; pilih topik sendiri yang paling berpotensi ditonton.',
      history.length ? `Judul yang sudah pernah dibuat divisi ini (jangan diulang):\n${history.map((t) => `- ${t}`).join('\n')}` : '',
      '',
      'Tugas:',
      '1. Pikirkan 5 ide video yang kuat untuk niche ini. Ide harus cocok dibuat sebagai animasi tanpa footage asli, dengan hook kuat di 3 detik pertama.',
      '2. Pilih 1 ide terbaik.',
      '3. Tulis file 01-ide.md. Baris pertamanya HARUS persis: "# Judul: <judul kerja>".',
      '   Lalu bagian: Hook (3 detik pertama), Premis, Kenapa orang akan menonton, Poin-poin isi, dan 4 ide lain yang tidak dipilih.',
      'Kalau ide memuat fakta, pastikan akurat. Jangan membuat file lain.',
      RULES,
    ].filter((x) => x !== '').join('\n');
  },

  script(div, job, ctx) {
    return [
      header(div, 'Penulis naskah', ctx.rules),
      directionBlock('script', div, job, ctx),
      '',
      'Baca 01-ide.md, lalu tulis naskah lengkap ke 02-script.md dengan isi:',
      '- Baris pertama: "# Judul: <judul final>"',
      '- Ringkasan 1–2 kalimat',
      '- Daftar adegan bernomor. Tiap adegan berisi: durasi (detik), NARASI (kalimat persis yang diucapkan), VISUAL (apa yang terlihat dan bergerak), TEKS LAYAR (jika ada), SUARA/MUSIK (mood dan efek suara).',
      `- Total durasi mendekati ${div.duration || 45} detik (±10%). Hitung kecepatan bicara sekitar 2,5 kata per detik.`,
      '- Adegan pertama adalah hook yang langsung menarik; tutup dengan ajakan singkat (subscribe/follow).',
      'Jangan membuat file lain.',
      RULES,
    ].filter((x) => x !== '').join('\n');
  },

  production(div, job, ctx) {
    const f = formatInfo(div);
    return [
      header(div, 'Sutradara', ctx.rules),
      directionBlock('production', div, job, ctx),
      '',
      'Gunakan skill lemo-opuscar untuk membuat film animasi pendek dari naskah di 02-script.md (baca juga 01-ide.md).',
      'Ketentuan:',
      `- Gaya visual: ${div.style ? div.style : 'pilih gaya Lemo-Opuscar yang paling cocok untuk niche dan naskah ini'}.`,
      `- Resolusi ${f.size} (${f.label}).`,
      `- Durasi sekitar ${div.duration || 45} detik, mengikuti urutan adegan di naskah.`,
      `- Narasi berbahasa ${div.language || 'Indonesia'} dengan text-to-speech, sesuai kalimat di naskah. Gerak animasi diselaraskan dengan narasi dan musik.`,
      '- Musik dan efek suara orisinal sesuai gaya.',
      '- Video akhir HARUS disimpan sebagai ./final.mp4 (H.264 + AAC).',
      '- Render bisa lama. Jalankan render di background, lalu tunggu dalam satu perintah Bash dengan parameter timeout besar (boleh hingga 3600000 ms), bukan dengan pengecekan pendek berulang-ulang.',
      '- Jika folder ini sudah berisi hasil percobaan sebelumnya (proyek film, audio, frame, render), lanjutkan dari sana. Jangan mulai dari nol kecuali hasil itu rusak.',
      '- Jika skill lemo-opuscar tidak tersedia atau render gagal permanen, tulis penyebabnya ke ERROR.md lalu berhenti.',
      RULES,
    ].filter((x) => x !== '').join('\n');
  },

  review(div, job, ctx) {
    const hasRules = rulesFor(ctx.rules, div).length > 0;
    return [
      header(div, 'Editor QC', ctx.rules),
      directionBlock('review', div, job, ctx),
      '',
      'Periksa ./final.mp4:',
      '1. Pakai ffprobe untuk durasi, resolusi, dan apakah ada trek audio.',
      '2. Ambil 3 frame (awal, tengah, akhir) dengan ffmpeg ke folder qc/ lalu lihat gambarnya.',
      '3. Tulis 04-publikasi.md. Baris pertama HARUS "STATUS: SIAP UPLOAD" jika video baik, atau "STATUS: PERLU PERBAIKAN" jika rusak, tanpa audio, atau tidak sesuai naskah.',
      `   ${CONTENT_QC}`,
      '   Lalu: Hasil QC (durasi, resolusi, audio, catatan), Judul YouTube (maks 70 karakter), Deskripsi (3–5 kalimat + ajakan), 10 tag, dan Teks thumbnail (maks 4 kata).',
      hasRules
        ? '4. Periksa kepatuhan naskah (02-script.md) dan video terhadap ATURAN WAJIB DARI CEO. Tulis bagian "Kepatuhan Aturan CEO" berisi setiap aturan dan hasilnya (patuh/melanggar). Jika ada yang melanggar, baris pertama HARUS "STATUS: PERLU PERBAIKAN".'
        : '',
      publishJsonBlock(div),
      `Semua teks publikasi dalam bahasa ${div.language || 'Indonesia'}.`,
      RULES,
    ].filter((x) => x !== '').join('\n');
  },

  thumbnail(div, job, ctx) {
    const { w, h } = thumbnailSize(div);
    return [
      header(div, 'Desainer Thumbnail', ctx.rules),
      directionBlock('thumbnail', div, job, ctx),
      '',
      'Video ./final.mp4 sudah lolos QC. Buat satu thumbnail untuk video ini. Bahan: final.mp4, 02-script.md, dan 04-publikasi.md (judul dan bagian "Teks thumbnail").',
      'Langkah:',
      '1. Ambil beberapa frame kandidat dari final.mp4 dengan ffmpeg ke folder thumb/, lalu lihat gambarnya. Pilih frame yang paling jelas dan menarik: subjek terbaca, kontras baik, bukan frame hitam, transisi, atau teks layar yang terpotong.',
      `2. Susun thumbnail berukuran persis ${w}x${h} piksel: frame terpilih mengisi kanvas (potong atau skala tanpa mengubah proporsi), lalu tambahkan Teks thumbnail dari 04-publikasi.md (maks 4 kata, huruf tebal, kontras tinggi terhadap latar, tetap terbaca di ukuran kecil, tidak menutupi subjek). Pakai ffmpeg drawtext atau Python dengan Pillow bila tersedia.`,
      `3. Simpan sebagai ./${THUMBNAIL_FILE} (JPEG, maksimal 2 MB).`,
      'Teks di thumbnail tanpa emoji. Jangan memakai logo atau merek orang lain. Hanya buat folder thumb/ dan berkas thumbnail; jangan mengubah berkas lain.',
      RULES,
    ].filter((x) => x !== '').join('\n');
  },
};

// Status QC dari awal 04-publikasi.md: 'siap', 'perbaikan', atau null bila baris STATUS tidak ada.
function qcFromText(text) {
  const head = String(text || '').slice(0, 400);
  return /STATUS:\s*SIAP/i.test(head) ? 'siap' : /STATUS:\s*PERLU/i.test(head) ? 'perbaikan' : null;
}

module.exports = { STAGES, THUMBNAIL_FILE, prompts, formatInfo, thumbnailSize, rulesMarkdown, qcFromText };
