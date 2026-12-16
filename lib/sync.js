'use strict';
// Menandai video yang sudah tayang di kanal, tanpa mengunggah apa pun. Fungsi murni (tanpa I/O) supaya mudah diuji;
// Publisher yang membaca kanal dan menulis hasilnya. Dipakai setelah data sosmed hilang atau tidak ikut pindah server,
// dan untuk menggabungkan satu video yang tayang di beberapa sosmed.

const HOSTS = {
  youtube: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be'],
  facebook: ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com'],
  instagram: ['instagram.com', 'www.instagram.com', 'm.instagram.com'],
  tiktok: ['tiktok.com', 'www.tiktok.com', 'm.tiktok.com'],
};
const YT_ID = /^[\w-]{11}$/;
const NUM_ID = /^\d{5,25}$/;
const IG_CODE = /^[\w-]{5,40}$/;
const after = (parts, names) => {
  const i = parts.findIndex((p) => names.includes(p));
  return i >= 0 ? parts[i + 1] || '' : '';
};

// ID postingan dari tautan atau ID polos. null bila bentuknya tidak dikenal. Tautan tidak pernah dibuka oleh server,
// jadi tautan pendek (fb.watch, /share/, vm.tiktok.com) tidak bisa dipakai. Tautan Instagram hanya memuat kode pendek;
// adaptor mencocokkannya dengan daftar kanal (field `code`).
function parsePostUrl(platform, text) {
  const s = String(text == null ? '' : text).trim();
  if (!s || !HOSTS[platform]) return null;
  if ((platform === 'youtube' ? YT_ID : NUM_ID).test(s)) return s;
  let u;
  try {
    u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (!/^https?:$/.test(u.protocol) || !HOSTS[platform].includes(host)) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  if (platform === 'youtube') {
    const id = host.includes('youtu.be') ? parts[0] : u.searchParams.get('v') || (['shorts', 'live', 'embed', 'v'].includes(parts[0]) ? parts[1] : '');
    return id && YT_ID.test(id) ? id : null;
  }
  if (platform === 'instagram') {
    const code = after(parts, ['reel', 'reels', 'p', 'tv']);
    return IG_CODE.test(code) ? code : null;
  }
  if (parts.includes('share')) return null;
  // /halaman/videos/ID dan /halaman/videos/judul/ID sama-sama dipakai Facebook.
  const id = platform === 'tiktok' ? after(parts, ['video']) : after(parts, ['reel', 'reels']) || u.searchParams.get('v') || (parts.includes('videos') ? parts[parts.length - 1] : '');
  return id && NUM_ID.test(id) ? id : null;
}

// Tagar di ujung caption bukan bagian judul, kecuali isinya memang hanya tagar.
const plain = (s) => {
  const t = String(s || '');
  return t.replace(/#[\p{L}\p{N}_]+/gu, ' ').trim() || t;
};
const words = (s) =>
  plain(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

// Kemiripan judul 0..1: 1 bila kata-katanya sama persis, selain itu irisan kata dibagi gabungannya.
function similarity(a, b) {
  const x = words(a);
  const y = words(b);
  if (!x.length || !y.length) return 0;
  if (x.join(' ') === y.join(' ')) return 1;
  const sx = new Set(x);
  const sy = new Set(y);
  let inter = 0;
  for (const w of sx) if (sy.has(w)) inter++;
  return inter / (sx.size + sy.size - inter);
}

// Caption (Facebook, Instagram, TikTok) sering diawali judul lalu langsung disambung kalimat lain.
// Judul satu atau dua kata terlalu umum untuk dianggap bukti.
const PREFIX_WORDS = 3;
function opensWith(text, title) {
  const t = words(title);
  return t.length >= PREFIX_WORDS && words(text).slice(0, t.length).join(' ') === t.join(' ');
}

// Baris pertama caption tanpa tagar: dipakai sebagai judul untuk sosmed yang tidak punya judul.
function captionTitle(caption, max = 120) {
  const line = String(caption || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  return plain(line).replace(/\s+/g, ' ').slice(0, max).trim();
}

const STRONG_SECONDS = 1.5;
const LOOSE_SECONDS = 3;
const LIKELY = 0.6;

// Nilai satu pasangan video-postingan. null bila tidak layak dipertimbangkan.
function score(job, post) {
  const sim = Math.max(0, ...(job.titles || []).map((t) => (post.text && opensWith(post.text, t) ? 1 : similarity(t, post.title))));
  const known = Number.isFinite(job.duration) && Number.isFinite(post.duration);
  const diff = known ? Math.abs(job.duration - post.duration) : null;
  if (sim < LIKELY || (diff !== null && diff > LOOSE_SECONDS)) return null;
  return { post, sim, diff, strong: sim === 1 && diff !== null && diff <= STRONG_SECONDS };
}

// jobs: [{ id, titles: [judul...], duration }], posts: [{ id, title, text?, duration, ... }].
// Hasil per video: "match" (satu calon yang kuat dan tidak diperebutkan), "check" (ada calon, perlu dicek orang),
// atau "none". Satu postingan tidak pernah jadi pilihan utama dua video.
function matchPosts(jobs, posts) {
  const cands = new Map(jobs.map((j) => [j.id, posts.map((p) => score(j, p)).filter(Boolean).sort((a, b) => b.sim - a.sim || (a.diff ?? 9) - (b.diff ?? 9))]));
  const wanted = new Map();
  for (const list of cands.values()) for (const c of list) wanted.set(c.post.id, (wanted.get(c.post.id) || 0) + 1);
  const taken = new Set();
  return jobs.map((j) => {
    const list = cands.get(j.id);
    if (!list.length) return { jobId: j.id, status: 'none', post: null, alternatives: [] };
    const [best] = list;
    const sole = list.length === 1 && best.strong && wanted.get(best.post.id) === 1 && !taken.has(best.post.id);
    if (sole) taken.add(best.post.id);
    return { jobId: j.id, status: sole ? 'match' : 'check', post: best.post, alternatives: list.map((c) => c.post) };
  });
}

module.exports = { parsePostUrl, similarity, matchPosts, captionTitle };
