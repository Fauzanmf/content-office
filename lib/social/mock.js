'use strict';
// Adaptor tiruan untuk mode simulasi: login palsu, upload dengan progres, error acak, dan views yang naik pelan.
const crypto = require('crypto');
const fs = require('fs');

const rand = (n = 6) => crypto.randomBytes(n).toString('hex');
const hash = (s) => parseInt(crypto.createHash('md5').update(s).digest('hex').slice(0, 8), 16);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
        const t0 = parseInt(String(pid).split('_')[2], 36) || Date.now();
        const minutes = Math.max(0, (Date.now() - t0) / 60000) * speed;
        const rate = 30 + (hash(pid) % 400);
        const views = Math.floor(rate * Math.pow(minutes, 0.85));
        out[pid] = { views, likes: Math.floor(views * 0.06), comments: Math.floor(views * 0.008) };
      }
      return out;
    },
    async listPosts() {
      return { posts: [], truncated: false };
    },
    async getPosts({ tokens, ids }) {
      return ids.map((id) => ({ id, title: id, channelId: tokens.account.id, publishedAt: Date.now(), duration: null, url: `https://example.com/simulasi/${id}`, views: 0, likes: 0, comments: 0 }));
    },
    async remove() {
      await sleep(120 / Math.max(0.05, speed));
      return { ok: true };
    },
    async revoke() {},
  };
}

module.exports = { createMockAdapter };
