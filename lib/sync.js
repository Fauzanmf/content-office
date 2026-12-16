'use strict';
// Menandai video yang sudah tayang di kanal, tanpa mengunggah apa pun. Fungsi murni (tanpa I/O) supaya mudah diuji;
// Publisher yang membaca kanal dan menulis hasilnya. Dipakai setelah data sosmed hilang atau tidak ikut pindah server.

const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be']);
const YT_ID = /^[\w-]{11}$/;

// ID postingan dari tautan atau ID polos. null bila bentuknya tidak dikenal. Tautan tidak pernah dibuka oleh server.
function parsePostUrl(platform, text) {
  const s = String(text == null ? '' : text).trim();
  if (!s || platform !== 'youtube') return null;
  if (YT_ID.test(s)) return s;
  let u;
  try {
    u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || !YT_HOSTS.has(u.hostname.toLowerCase())) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  const id = u.hostname.toLowerCase().includes('youtu.be') ? parts[0] : u.searchParams.get('v') || (['shorts', 'live', 'embed', 'v'].includes(parts[0]) ? parts[1] : '');
  return id && YT_ID.test(id) ? id : null;
}

const words = (s) =>
  String(s || '')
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

const STRONG_SECONDS = 1.5;
const LOOSE_SECONDS = 3;
const LIKELY = 0.6;

// Nilai satu pasangan video-postingan. null bila tidak layak dipertimbangkan.
function score(job, post) {
  const sim = Math.max(0, ...(job.titles || []).map((t) => similarity(t, post.title)));
  const known = Number.isFinite(job.duration) && Number.isFinite(post.duration);
  const diff = known ? Math.abs(job.duration - post.duration) : null;
  if (sim < LIKELY || (diff !== null && diff > LOOSE_SECONDS)) return null;
  return { post, sim, diff, strong: sim === 1 && diff !== null && diff <= STRONG_SECONDS };
}

// jobs: [{ id, titles: [judul...], duration }], posts: [{ id, title, duration, ... }].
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

module.exports = { parsePostUrl, similarity, matchPosts };
