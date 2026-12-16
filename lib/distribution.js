'use strict';
// Menambah kanal baru untuk video yang sudah tayang di kanal lain. Fungsi murni (tanpa I/O) supaya mudah diuji;
// Publisher yang memakainya. Satu video tetap satu `job.publish`; kanal baru hanya menambah satu target.

const NOT_LIVE = ['pending', 'error', 'waiting_account', 'failed'];

// Ada kanal yang sedang tayang (termasuk terkirim ke draf).
const hasLive = (pub) => !!pub && Object.values(pub.targets || {}).some((t) => t.status === 'done');

// Kanal tujuan divisi yang belum punya target di video ini.
function missingPlatforms(job, div, adapters) {
  const pub = job && job.publish;
  const have = Object.keys((pub && pub.targets) || {});
  return ((div && div.social && div.social.targets) || []).filter((p) => adapters[p] && !have.includes(p));
}

// Alasan video ini belum boleh ditambah kanal baru; null bila boleh. Aturan sama dengan yang dipakai UI.
function extendIssue(job, platform) {
  const pub = job && job.publish;
  if (!pub) return 'Video ini belum masuk meja Sosmed';
  if (job.external) return 'Video ini hanya catatan dari kanal; filenya tidak ada di server ini';
  if (job.status !== 'done') return 'Video ini sedang diproses atau direvisi';
  if (job.qc !== 'siap') return 'QC belum menyatakan video ini siap';
  if (pub.targets && pub.targets[platform]) return 'Video ini sudah punya kanal itu. Pakai Coba ulang atau Unggah ulang.';
  const live = hasLive(pub);
  if (['published', 'partial'].includes(pub.status)) return null;
  if (['queued', 'held'].includes(pub.status)) return live ? 'Video ini sedang menunggu giliran terbit di kanal lain' : null;
  if (pub.status === 'withdrawn') return 'Video ini sudah ditarik dari penayangan. Pakai Unggah ulang.';
  if (pub.status === 'uploading' || pub.status === 'scheduled') return 'Video ini sedang diunggah. Tunggu selesai dulu.';
  if (pub.status === 'cancelled') return 'Publikasi video ini dibatalkan';
  return 'Video ini belum bisa menerima kanal baru';
}

// Buang target yang belum tayang. Target yang sudah punya sesi upload tidak dibuang tetapi ditandai gagal,
// supaya Coba ulang melanjutkan sesi yang sama dan videonya tidak terunggah dua kali.
function dropPending(pub) {
  let n = 0;
  for (const [p, t] of Object.entries(pub.targets || {})) {
    if (!NOT_LIVE.includes(t.status) || t.postId) continue;
    if (t.uploadSession) {
      Object.assign(t, { status: 'failed', error: 'Dihentikan sebelum selesai. Coba ulang untuk melanjutkan.', nextTryAt: 0 });
    } else {
      delete pub.targets[p];
      if (pub.meta) delete pub.meta[p];
    }
    n++;
  }
  return n;
}

// Status gabungan dari semua target. Video yang menunggu di antrean atau rak tidak otomatis menjadi
// "scheduled" hanya karena ada target yang masih pending.
function aggregateStatus(pub) {
  const ts = Object.values(pub.targets);
  const n = (s) => ts.filter((t) => t.status === s).length;
  if (n('uploading')) pub.status = 'uploading';
  else if (n('withdrawn') && !n('done') && !n('pending') && !n('error') && !n('waiting_account')) pub.status = 'withdrawn';
  else {
    // Kanal yang sudah ditarik tidak ikut dihitung; sisanya menentukan status.
    const rest = ts.filter((t) => t.status !== 'withdrawn');
    const m = (s) => rest.filter((t) => t.status === s).length;
    if (rest.length && m('done') === rest.length) pub.status = 'published';
    else if (m('done') && m('done') + m('failed') === rest.length) pub.status = 'partial';
    else if (rest.length && m('failed') === rest.length) pub.status = 'failed';
    else if (!['queued', 'held'].includes(pub.status)) pub.status = 'scheduled';
  }
  if (['published', 'partial'].includes(pub.status)) {
    pub.publishedAt = Math.max(...ts.map((t) => t.publishedAt || 0));
    delete pub.backfill;
  }
  return pub.status;
}

// ---------- bahan caption untuk kanal baru ----------
const clip = (s, max) => String(s == null ? '' : s).replace(/\r/g, '').trim().slice(0, max);
const noAngle = (s) => String(s).replace(/[<>]/g, '');
const hashtagOf = (t) => `#${String(t).replace(/^#/, '').replace(/[^\p{L}\p{N}_]+/gu, '')}`;

// Kanal sumber: yang tayang dan punya bahan (bahan yang sudah dipakai lebih tepercaya); bila belum ada yang
// tayang, kanal mana pun yang punya bahan. YouTube didahulukan karena paling lengkap.
function sourceMeta(pub) {
  const withMeta = Object.keys(pub.targets || {}).filter((p) => pub.meta && pub.meta[p]);
  const live = withMeta.filter((p) => pub.targets[p].status === 'done');
  const pool = live.length ? live : withMeta;
  const from = pool.includes('youtube') ? 'youtube' : pool[0];
  return from ? { from, meta: pub.meta[from] } : null;
}

// Bahan publikasi untuk `platform` yang diturunkan dari kanal yang sudah tayang. null bila tidak ada sumber.
function deriveMeta(platform, pub, job) {
  const src = sourceMeta(pub);
  if (!src) return null;
  const m = src.meta;
  const title = clip((job && (job.title || job.topic)) || '', 100);
  if (platform === 'youtube') {
    const caption = clip(m.caption || m.description, 4500);
    const tags = [...new Set(caption.match(/#[\p{L}\p{N}_]+/gu) || [])].map((h) => h.slice(1));
    return { title: noAngle(title) || 'Tanpa judul', description: noAngle(caption), tags };
  }
  if (src.from === 'youtube') {
    const first = clip(m.description, 4500).split(/\n\s*\n/)[0] || '';
    const tags = (m.tags || []).map(hashtagOf).filter((h) => h.length > 1).slice(0, 5).join(' ');
    return { caption: [clip(m.title || title, 100), first, tags].filter(Boolean).join('\n\n') };
  }
  return { caption: clip(m.caption, 2200) };
}

module.exports = { hasLive, missingPlatforms, extendIssue, dropPending, aggregateStatus, deriveMeta, sourceMeta };
