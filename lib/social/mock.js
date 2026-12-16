'use strict';
// Adaptor tiruan untuk mode simulasi: login palsu, upload dengan progres, error acak, dan views yang naik pelan.
const crypto = require('crypto');
const fs = require('fs');

const rand = (n = 6) => crypto.randomBytes(n).toString('hex');
const hash = (s) => parseInt(crypto.createHash('md5').update(s).digest('hex').slice(0, 8), 16);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Isi kanal tiruan. Caption video terakhir sengaja berbeda dari judulnya: harus dipasangkan sendiri oleh pengguna.
const SAMPLES = [
  { title: 'Simulasi kanal: laut tanpa garam', seconds: 41 },
  { title: 'Simulasi kanal: hujan selama setahun', seconds: 38 },
  { title: 'Simulasi kanal: kota di bawah tanah', seconds: 52 },
  { title: 'Simulasi kanal: bumi berhenti berputar', caption: 'Coba bayangkan ini terjadi besok pagi', seconds: 47 },
];
const STARTED = Date.now();
const sampleId = (platform, i) => (platform === 'youtube' ? `simulasi-0${i + 1}` : `90000000000${i + 1}`);
function sampleStats(platform, postId) {
  const i = SAMPLES.findIndex((s, k) => sampleId(platform, k) === postId);
  if (i < 0) return null;
  const views = 1000 + (hash(`${platform}${i}`) % 9000) + Math.floor((Date.now() - STARTED) / 6000);
  return { views, likes: Math.floor(views * 0.06), comments: Math.floor(views * 0.008) };
}
function samplePosts(platform, channelId) {
  return SAMPLES.map((s, i) => {
    const id = sampleId(platform, i);
    const base = { id, channelId, publishedAt: STARTED - (i + 2) * 86400e3, url: `https://example.com/simulasi/${platform}/${id}`, duration: platform === 'instagram' ? null : s.seconds };
    if (platform === 'youtube') return { ...base, title: s.title, ...sampleStats(platform, id) };
    const text = `${s.caption || s.title}\n\nCaption contoh. #simulasi`;
    return { ...base, title: s.caption || s.title, text, ...(platform === 'tiktok' ? sampleStats(platform, id) : {}) };
  });
}

function createMockAdapter(platform, { speed = 1, failRate = 0.12 } = {}) {
  const id = platform.id;
  return {
    id,
    mock: true,
    configured: true,
    authUrl({ state }) {
      // Langsung kembali ke callback kita sendiri, tanpa layanan luar.
      return `/api/oauth/${id}/callback?code=mock-${rand()}&state=${encodeURIComponent(state)}`;
    },
    async exchangeCode({ code }) {
      if (!String(code).startsWith('mock-')) throw new Error('Kode simulasi tidak valid');
      const acc = rand(3);
      return {
        accessToken: `mock-access-${rand()}`,
        refreshToken: `mock-refresh-${rand()}`,
        expiresAt: Date.now() + 3600e3,
        account: { id: `${id.slice(0, 2).toUpperCase()}${acc}`, name: `@kanal-simulasi-${acc}` },
      };
    },
    async refresh(tokens) {
      return { ...tokens, accessToken: `mock-access-${rand()}`, expiresAt: Date.now() + 3600e3 };
    },
    validate(job, division, filePath) {
      const issues = [];
      try {
        if (!fs.statSync(filePath).size) issues.push('final.mp4 kosong (0 byte)');
      } catch {
        issues.push('final.mp4 tidak ditemukan');
      }
      return issues;
    },
    async publish({ tokens, meta, onProgress, resume }) {
      const steps = 8;
      const stepMs = 450 / Math.max(0.05, speed);
      // Sesi upload tiruan menyimpan langkah terakhir, jadi restart melanjutkan, bukan mengulang.
      const start = resume && resume.uploadSession ? Number(String(resume.uploadSession).split(':')[1]) || 0 : 0;
      for (let i = start; i < steps; i++) {
        await sleep(stepMs);
        if (resume && resume.onSession) resume.onSession(`mock-session:${i + 1}`);
        onProgress && onProgress((i + 1) / steps);
        if (i === 4 && Math.random() < failRate) throw Object.assign(new Error('Simulasi: koneksi terputus saat upload'), { retryable: true });
      }
      const postId = `mock_${id}_${Date.now().toString(36)}_${tokens.account.id}_${rand(2)}`;
      return { postId, url: `https://example.com/simulasi/${id}/${encodeURIComponent(postId)}`, title: meta && (meta.title || meta.caption) };
    },
    async setThumbnail({ filePath }) {
      if (!fs.statSync(filePath).size) throw new Error('Simulasi: thumbnail kosong');
      return { ok: true };
    },
    async fetchStats({ postIds }) {
      const out = {};
      for (const pid of postIds) {
        const sample = sampleStats(id, pid);
        if (sample) {
          out[pid] = sample;
          continue;
        }
        const t0 = parseInt(String(pid).split('_')[2], 36) || Date.now();
        const minutes = Math.max(0, (Date.now() - t0) / 60000) * speed;
        const rate = 30 + (hash(pid) % 400);
        const views = Math.floor(rate * Math.pow(minutes, 0.85));
        out[pid] = { views, likes: Math.floor(views * 0.06), comments: Math.floor(views * 0.008) };
      }
      return out;
    },
    // Video contoh yang sama di semua sosmed, supaya mencocokkan lintas sosmed bisa dicoba di mode simulasi.
    async listPosts({ tokens }) {
      return { posts: samplePosts(id, tokens.account.id), truncated: false };
    },
    async getPosts({ tokens, ids }) {
      return samplePosts(id, tokens.account.id).filter((p) => ids.includes(p.id));
    },
    async remove() {
      await sleep(120 / Math.max(0.05, speed));
      return { ok: true };
    },
    async revoke() {},
  };
}

module.exports = { createMockAdapter };
