'use strict';
// Menandai video yang sudah tayang dari kanal (lib/sync.js + Publisher.scanChannel/linkPosts). Tidak ada yang diunggah.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const EventEmitter = require('events');

const { parsePostUrl, similarity, matchPosts } = require('../lib/sync');
const { Publisher, ensureSocial } = require('../lib/publisher');
const { Secrets } = require('../lib/secrets');
const { createMockAdapter } = require('../lib/social/mock');
const { createYoutubeAdapter, isoSeconds } = require('../lib/social/youtube');
const Store = require('../lib/store');

const ID1 = 'AbCdEfGhIj1';
const ID2 = 'AbCdEfGhIj2';
const ID3 = 'AbCdEfGhIj3';

// ---------- fungsi murni ----------
test('parsePostUrl: bentuk tautan YouTube dan penolakan host lain', () => {
  assert.equal(parsePostUrl('youtube', `https://www.youtube.com/watch?v=${ID1}&t=3`), ID1);
  assert.equal(parsePostUrl('youtube', `https://youtu.be/${ID1}?si=x`), ID1);
  assert.equal(parsePostUrl('youtube', `youtube.com/shorts/${ID1}`), ID1);
  assert.equal(parsePostUrl('youtube', `https://m.youtube.com/live/${ID1}`), ID1);
  assert.equal(parsePostUrl('youtube', `https://www.youtube.com/embed/${ID1}`), ID1);
  assert.equal(parsePostUrl('youtube', `  ${ID1}  `), ID1, 'ID polos');
  assert.equal(parsePostUrl('youtube', `https://evil.example/watch?v=${ID1}`), null, 'host lain ditolak');
  assert.equal(parsePostUrl('youtube', 'https://www.youtube.com/watch?v=pendek'), null);
  assert.equal(parsePostUrl('youtube', 'javascript:alert(1)'), null);
  assert.equal(parsePostUrl('youtube', ''), null);
  assert.equal(parsePostUrl('tiktok', ID1), null, 'platform lain belum didukung');
});

test('similarity mengabaikan huruf besar, tanda baca, dan aksen', () => {
  assert.equal(similarity('Kenapa Leher Jerapah Panjang?', 'kenapa leher jerapah panjang'), 1);
  assert.equal(similarity('Café Ramai', 'cafe ramai'), 1);
  assert.ok(similarity('Bulan Sebesar Bumi', 'Bagaimana Jika Bulan Sebesar Bumi') >= 0.6);
  assert.equal(similarity('Judul A', 'Sama sekali lain'), 0);
});

test('matchPosts: cocok, perlu dicek (seri mirip), dan tidak ada', () => {
  const jobs = [
    { id: 'a', titles: ['Bulan Sebesar Bumi'], duration: 49.6 },
    { id: 'b', titles: ['Kucing Hologram Berputar ke Kiri atau Kanan'], duration: 30 },
    { id: 'c', titles: ['Pintu Hologram Berputar ke Kiri atau Kanan'], duration: 30 },
    { id: 'd', titles: ['Video tanpa pasangan'], duration: 40 },
    { id: 'e', titles: ['Judul sama durasi beda'], duration: 20 },
  ];
  const posts = [
    { id: 'p1', title: 'Bulan sebesar Bumi!', duration: 50 },
    { id: 'p2', title: 'Kucing Hologram Berputar ke Kiri atau Kanan', duration: 30 },
    { id: 'p3', title: 'Pintu Hologram Berputar ke Kiri atau Kanan', duration: 30 },
    { id: 'p4', title: 'Judul sama durasi beda', duration: 60 },
  ];
  const by = Object.fromEntries(matchPosts(jobs, posts).map((m) => [m.jobId, m]));
  assert.equal(by.a.status, 'match');
  assert.equal(by.a.post.id, 'p1');
  assert.equal(by.b.status, 'check', 'judul seri saling mirip: dua calon, tidak ditebak');
  assert.equal(by.b.post.id, 'p2', 'calon terbaik tetap jadi pilihan awal');
  assert.equal(by.b.alternatives.length, 2);
  assert.equal(by.c.status, 'check');
  assert.equal(by.d.status, 'none');
  assert.equal(by.e.status, 'none', 'durasi beda jauh: bukan video yang sama');
});

test('matchPosts: judul persis dan durasi dekat jadi cocok', () => {
  const [m] = matchPosts([{ id: 'a', titles: ['Bulan Sebesar Bumi'], duration: 49.6 }], [{ id: 'p1', title: 'bulan sebesar bumi', duration: 50 }]);
  assert.equal(m.status, 'match');
  assert.equal(m.post.id, 'p1');
});

test('matchPosts: judul mirip saja atau durasi tidak diketahui perlu dicek', () => {
  const [mirip] = matchPosts([{ id: 'x', titles: ['Bulan Sebesar Bumi'], duration: 49.6 }], [{ id: 'p', title: 'Bagaimana Jika Bulan Sebesar Bumi', duration: 50 }]);
  assert.equal(mirip.status, 'check', 'mirip tetapi tidak persis');
  const [tanpaDurasi] = matchPosts([{ id: 'x', titles: ['Bulan Sebesar Bumi'], duration: null }], [{ id: 'p', title: 'Bulan Sebesar Bumi', duration: 50 }]);
  assert.equal(tanpaDurasi.status, 'check', 'tanpa durasi tidak cukup kuat untuk otomatis');
});

test('matchPosts: seri berjudul sama tidak ditebak', () => {
  const jobs = [
    { id: 'j1', titles: ['Hologram Berputar ke Kiri atau Kanan'], duration: 30 },
    { id: 'j2', titles: ['Hologram Berputar ke Kiri atau Kanan'], duration: 30 },
  ];
  const posts = [
    { id: 'p1', title: 'Hologram Berputar ke Kiri atau Kanan', duration: 30 },
    { id: 'p2', title: 'Hologram Berputar ke Kiri atau Kanan', duration: 30 },
  ];
  const r = matchPosts(jobs, posts);
  assert.deepEqual(r.map((m) => m.status), ['check', 'check']);
  assert.equal(r[0].alternatives.length, 2, 'semua calon ditawarkan');
});

test('matchPosts: satu postingan yang diperebutkan dua video tidak otomatis cocok', () => {
  const jobs = [
    { id: 'j1', titles: ['Dress Code Hitam Putih'], duration: 31 },
    { id: 'j2', titles: ['Dress Code Hitam Putih'], duration: 31 },
  ];
  const r = matchPosts(jobs, [{ id: 'p1', title: 'Dress Code Hitam Putih', duration: 31 }]);
  assert.deepEqual(r.map((m) => m.status), ['check', 'check']);
});

test('isoSeconds membaca durasi YouTube', () => {
  assert.equal(isoSeconds('PT1M4S'), 64);
  assert.equal(isoSeconds('PT45S'), 45);
  assert.equal(isoSeconds('PT1H2M3S'), 3723);
  assert.equal(isoSeconds('nonsense'), null);
});

// ---------- adaptor YouTube dengan fetch tiruan ----------
test('YouTube listPosts: menelusuri halaman playlist lalu mengambil detail', async () => {
  const urls = [];
  const realFetch = global.fetch;
  const video = (id) => ({ id, snippet: { title: `Judul ${id}`, channelId: 'CH1', publishedAt: '2026-12-01T00:00:00Z' }, contentDetails: { duration: 'PT30S' }, statistics: { viewCount: '7' }, status: { privacyStatus: 'public' } });
  global.fetch = async (url) => {
    urls.push(String(url));
    const u = new URL(url);
    const json = (o) => new Response(JSON.stringify(o), { status: 200 });
    if (u.pathname.endsWith('/channels')) return json({ items: [{ contentDetails: { relatedPlaylists: { uploads: 'UP1' } } }] });
    if (u.pathname.endsWith('/playlistItems')) {
      const first = !u.searchParams.get('pageToken');
      return json({ items: [{ contentDetails: { videoId: first ? ID1 : ID2 } }], nextPageToken: first ? 'T2' : undefined });
    }
    return json({ items: u.searchParams.get('id').split(',').map(video) });
  };
  try {
    const yt = createYoutubeAdapter({ googleClientId: 'x', googleClientSecret: 'y' });
    const r = await yt.listPosts({ tokens: { accessToken: 't' } });
    assert.deepEqual(r.posts.map((p) => p.id), [ID1, ID2]);
    assert.equal(r.truncated, false);
    assert.equal(r.posts[0].duration, 30);
    assert.equal(r.posts[0].views, 7);
    assert.equal(r.posts[0].channelId, 'CH1');
    assert.equal(r.posts[0].url, `https://www.youtube.com/watch?v=${ID1}`);
    assert.equal(urls.filter((u) => u.includes('/playlistItems')).length, 2, 'dua halaman');
    assert.ok(urls.every((u) => !u.includes('/upload/')), 'hanya membaca');
  } finally {
    global.fetch = realFetch;
  }
});

// ---------- terpadu dengan Publisher ----------
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-sync-'));
  const store = new Store(dir);
  const orch = new EventEmitter();
  orch.running = new Map();
  orch.log = (job, text) => (job.log = job.log || []).push({ t: Date.now(), text });
  orch.changed = () => {};
  const secrets = new Secrets(path.join(dir, 'secrets'), crypto.randomBytes(32));
  const yt = createMockAdapter({ id: 'youtube' }, { speed: 200, failRate: 0 });
  let uploads = 0;
  const realPublish = yt.publish;
  yt.publish = (o) => (uploads++, realPublish(o));
  const channel = { posts: [], truncated: false };
  yt.listPosts = async () => ({ posts: channel.posts, truncated: channel.truncated });
  yt.getPosts = async ({ ids }) => channel.posts.filter((p) => ids.includes(p.id));
  const cfg = { mockSocial: true, mockSpeed: 200, maxConcurrentUploads: 0, statsIntervalHours: 6 };
  const pub = new Publisher({ store, cfg, orch, secrets, adapters: { youtube: yt }, autoStart: false });
  pub._durationOf = () => 30; // berkas uji bukan MP4 sungguhan
  const div = { id: crypto.randomBytes(6).toString('hex'), name: 'Sains', format: '9:16' };
  ensureSocial(div);
  div.social.targets = ['youtube'];
  store.data.divisions.push(div);
  const mkJob = (title, mdTitle) => {
    const id = crypto.randomBytes(6).toString('hex');
    const jdir = path.join(dir, 'jobs', id);
    fs.mkdirSync(jdir, { recursive: true });
    fs.writeFileSync(path.join(jdir, 'final.mp4'), Buffer.alloc(1024, 1));
    if (mdTitle) fs.writeFileSync(path.join(jdir, '04-publikasi.md'), `# Judul YouTube\n${mdTitle}\n\n# Deskripsi\nIsi deskripsi.\n`);
    const job = { id, divisionId: div.id, title, status: 'done', qc: 'siap', dir: jdir, createdAt: Date.now(), files: [] };
    store.data.jobs.push(job);
    return job;
  };
  const connect = async () => {
    const tokens = await yt.exchangeCode({ code: 'mock-x' });
    secrets.save(div.id, 'youtube', tokens);
    div.social.accounts.youtube = { connected: true, accountId: tokens.account.id, name: tokens.account.name };
    return tokens.account.id;
  };
  const post = (id, title, channelId, o = {}) => ({ id, title, channelId, url: `https://www.youtube.com/watch?v=${id}`, publishedAt: 1765000000000, duration: 30, views: 120, likes: 9, comments: 2, ...o });
  return { store, pub, div, mkJob, connect, post, channel, uploads: () => uploads };
}
const settle = () => new Promise((r) => setTimeout(r, 50));

test('scanChannel: judul dari 04-publikasi.md dicocokkan, hanya membaca', async () => {
  const t = setup();
  const acc = await t.connect();
  const job = t.mkJob('Judul Lama di State', 'Bagaimana Jika Bulan Sebesar Bumi?');
  t.channel.posts = [t.post(ID1, 'Bagaimana Jika Bulan Sebesar Bumi?', acc), t.post(ID2, 'Video lain yang bukan dari kantor', acc, { duration: 90 }), t.post(ID3, 'Milik kanal lain', 'CHLAIN')];
  const r = await t.pub.scanChannel(t.div.id, 'youtube');
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].jobId, job.id);
  assert.equal(r.rows[0].status, 'match');
  assert.equal(r.rows[0].post.id, ID1);
  assert.deepEqual(r.others.map((p) => p.id), [ID2], 'video kanal tanpa pasangan; milik kanal lain tidak muncul');
  assert.equal(job.publish, undefined, 'memindai tidak mengubah apa pun');
  assert.equal(t.uploads(), 0);
});

test('scanChannel: akun belum terhubung ditolak, dan platform tanpa dukungan juga', async () => {
  const t = setup();
  await assert.rejects(t.pub.scanChannel(t.div.id, 'youtube'), /belum dihubungkan/);
  await assert.rejects(t.pub.scanChannel(t.div.id, 'tiktok'), /belum tersedia/);
  await assert.rejects(t.pub.scanChannel('tidakada', 'youtube'), /tidak ditemukan/);
});

test('linkPosts: video ditandai tayang tanpa diunggah, lengkap dengan tautan, tanggal, dan statistik', async () => {
  const t = setup();
  const acc = await t.connect();
  const job = t.mkJob('Bulan', 'Bulan Sebesar Bumi');
  t.channel.posts = [t.post(ID1, 'Bulan Sebesar Bumi', acc)];
  const r = await t.pub.linkPosts(t.div.id, { platform: 'youtube', links: [{ jobId: job.id, post: `https://youtu.be/${ID1}` }] });
  assert.deepEqual(r.results[job.id], { ok: true });
  const p = job.publish;
  assert.equal(p.status, 'published');
  assert.equal(p.targets.youtube.status, 'done');
  assert.equal(p.targets.youtube.postId, ID1);
  assert.equal(p.targets.youtube.url, `https://www.youtube.com/watch?v=${ID1}`);
  assert.equal(p.targets.youtube.publishedAt, 1765000000000);
  assert.equal(p.targets.youtube.linked, true);
  assert.equal(p.publishedAt, 1765000000000);
  assert.equal(p.stats.youtube.views, 120);
  assert.equal(job.activity, 'Selesai, sudah tayang');
  t.pub.tick();
  await settle();
  assert.equal(t.uploads(), 0, 'tidak pernah mengunggah');
  assert.ok(job.log.some((l) => /tidak diunggah ulang/.test(l.text)));
});

test('linkPosts: postingan milik kanal lain atau URL asing ditolak per video, yang benar tetap diproses', async () => {
  const t = setup();
  const acc = await t.connect();
  const a = t.mkJob('A');
  const b = t.mkJob('B');
  const c = t.mkJob('C');
  t.channel.posts = [t.post(ID1, 'A', 'CHLAIN'), t.post(ID2, 'B', acc)];
  const r = await t.pub.linkPosts(t.div.id, {
    platform: 'youtube',
    links: [{ jobId: a.id, post: ID1 }, { jobId: b.id, post: ID2 }, { jobId: c.id, post: `https://evil.example/watch?v=${ID3}` }],
  });
  assert.match(r.results[a.id].error, /bukan milik kanal/);
  assert.equal(r.results[b.id].ok, true);
  assert.match(r.results[c.id].error, /tidak dikenal/);
  assert.equal(a.publish, undefined);
  assert.equal(c.publish, undefined);
});

test('linkPosts: satu postingan tidak bisa dipakai dua video', async () => {
  const t = setup();
  const acc = await t.connect();
  const a = t.mkJob('A');
  const b = t.mkJob('B');
  t.channel.posts = [t.post(ID1, 'A', acc)];
  const dua = await t.pub.linkPosts(t.div.id, { platform: 'youtube', links: [{ jobId: a.id, post: ID1 }, { jobId: b.id, post: ID1 }] });
  assert.equal(dua.results[a.id].ok, true);
  assert.match(dua.results[b.id].error, /dua video/);
  const lagi = await t.pub.linkPosts(t.div.id, { platform: 'youtube', links: [{ jobId: b.id, post: ID1 }] });
  assert.match(lagi.results[b.id].error, /sudah tercatat di video lain/);
  const ulang = await t.pub.linkPosts(t.div.id, { platform: 'youtube', links: [{ jobId: a.id, post: ID1 }] });
  assert.match(ulang.results[a.id].error, /sudah tercatat di kanal itu/);
});

test('linkPosts: video yang sudah dijadwalkan tidak terunggah setelah ditautkan', async () => {
  const t = setup();
  const acc = await t.connect();
  const job = t.mkJob('Antre', 'Antre Dulu');
  t.pub.onQcReady(job); // tanpa antrean: langsung dijadwalkan untuk diunggah
  assert.equal(job.publish.status, 'scheduled');
  t.channel.posts = [t.post(ID1, 'Antre Dulu', acc)];
  const r = await t.pub.linkPosts(t.div.id, { platform: 'youtube', links: [{ jobId: job.id, post: ID1 }] });
  assert.equal(r.results[job.id].ok, true);
  assert.equal(job.publish.status, 'published');
  assert.equal(job.publish.targets.youtube.postId, ID1);
  t.pub.tick();
  await settle();
  assert.equal(t.uploads(), 0, 'sudah tayang: penjadwal tidak mengunggahnya lagi');
});

test('linkPosts: video yang sedang diproses atau sedang diunggah ditolak', async () => {
  const t = setup();
  const acc = await t.connect();
  const running = t.mkJob('Sedang jalan');
  running.status = 'running';
  const busy = t.mkJob('Sedang unggah');
  t.pub.active.add(`${busy.id}:youtube`);
  t.channel.posts = [t.post(ID1, 'x', acc), t.post(ID2, 'y', acc)];
  const r = await t.pub.linkPosts(t.div.id, { platform: 'youtube', links: [{ jobId: running.id, post: ID1 }, { jobId: busy.id, post: ID2 }] });
  assert.match(r.results[running.id].error, /diproses/);
  assert.match(r.results[busy.id].error, /sedang diunggah/);
});

test('linkPosts: tanpa pilihan ditolak', async () => {
  const t = setup();
  await t.connect();
  await assert.rejects(t.pub.linkPosts(t.div.id, { platform: 'youtube', links: [] }), /Pilih video/);
});

// ---------- banyak sosmed ----------
const { captionTitle } = require('../lib/sync');
const { Orchestrator } = require('../lib/orchestrator');

test('parsePostUrl: Facebook, Instagram, dan TikTok', () => {
  assert.equal(parsePostUrl('facebook', 'https://www.facebook.com/reel/1234567890123'), '1234567890123');
  assert.equal(parsePostUrl('facebook', 'https://facebook.com/halaman/videos/1234567890123/'), '1234567890123');
  assert.equal(parsePostUrl('facebook', 'https://facebook.com/halaman/videos/judul-video/1234567890123/'), '1234567890123');
  assert.equal(parsePostUrl('facebook', 'm.facebook.com/watch/?v=1234567890123'), '1234567890123');
  assert.equal(parsePostUrl('facebook', 'https://www.facebook.com/share/r/AbCd123/'), null, 'tautan bagikan tidak memuat ID');
  assert.equal(parsePostUrl('facebook', 'https://fb.watch/abc/'), null);
  assert.equal(parsePostUrl('instagram', 'https://www.instagram.com/akun/reel/DAbc_12-x/?igsh=1'), 'DAbc_12-x');
  assert.equal(parsePostUrl('instagram', 'https://www.instagram.com/akun/'), null);
  assert.equal(parsePostUrl('tiktok', 'https://www.tiktok.com/@akun/video/7301234567890123456?lang=id'), '7301234567890123456');
  assert.equal(parsePostUrl('tiktok', 'https://vm.tiktok.com/ZM123/'), null);
  assert.equal(parsePostUrl('facebook', `https://www.youtube.com/watch?v=${ID1}`), null, 'platform tertukar');
  assert.equal(parsePostUrl('lainnya', '1234567890123'), null);
});

test('judul YouTube dicocokkan dengan caption yang diawali judul itu', () => {
  const job = { id: 'a', titles: ['Bulan Sebesar Bumi'], duration: 50 };
  const run = (o) => matchPosts([job], [{ id: 'f', duration: 50, ...o }])[0].status;
  assert.equal(captionTitle('\n  Bulan Sebesar Bumi! #shorts #sains\n\nlanjutan'), 'Bulan Sebesar Bumi!');
  assert.equal(captionTitle('#sains'), '#sains');
  assert.equal(run({ title: 'Bulan Sebesar Bumi #shorts' }), 'match', 'tagar diabaikan');
  assert.equal(run({ title: 'Bulan sebesar bumi, apa yang akan terjadi pada laut kita nanti?', text: 'Bulan sebesar bumi, apa yang akan terjadi pada laut kita nanti?' }), 'match');
  assert.equal(run({ title: 'Bulan sebesar bumi', text: 'Bulan sebesar bumi', duration: null }), 'check', 'tanpa durasi tidak pernah otomatis');
  assert.equal(matchPosts([{ id: 'a', titles: ['Bulan'], duration: 50 }], [{ id: 'f', title: 'Bulan madu di Bali bersama keluarga', text: 'Bulan madu di Bali bersama keluarga', duration: 50 }])[0].status, 'none', 'judul satu kata bukan bukti');
});

const FB1 = '1000000000001';
const FB2 = '1000000000002';
function multi() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-multi-'));
  const store = new Store(dir);
  const orch = new Orchestrator(store, { dataDir: dir, maxTotalConcurrency: 0, telegramBotToken: 't', telegramChatId: '-1001', archiveEnabled: true, archiveNoTimers: true }, () => assert.fail('Claude tidak boleh dijalankan'));
  clearInterval(orch._tick);
  clearInterval(orch._flush);
  const archived = [];
  orch.archiver.enqueue = (j) => archived.push(j.id);
  const secrets = new Secrets(path.join(dir, 'secrets'), crypto.randomBytes(32));
  const channel = { youtube: [], facebook: [] };
  const stats = {};
  const adapters = {};
  let uploads = 0;
  for (const p of ['youtube', 'facebook']) {
    const a = createMockAdapter({ id: p }, { speed: 200, failRate: 0 });
    a.publish = async () => (uploads++, assert.fail('tidak boleh mengunggah'));
    a.listPosts = async () => ({ posts: channel[p], truncated: false });
    a.getPosts = async ({ ids }) => channel[p].filter((x) => ids.includes(x.id));
    a.fetchStats = async ({ postIds }) => Object.fromEntries(postIds.filter((id) => stats[id]).map((id) => [id, { views: stats[id], likes: 1, comments: 0 }]));
    adapters[p] = a;
  }
  const pub = new Publisher({ store, cfg: { mockSocial: true, mockSpeed: 200, maxConcurrentUploads: 0, statsIntervalHours: 6 }, orch, secrets, adapters, autoStart: false });
  const div = { id: crypto.randomBytes(6).toString('hex'), name: 'Sains', format: '9:16' };
  ensureSocial(div);
  div.social.targets = ['youtube', 'facebook'];
  store.data.divisions.push(div);
  for (const p of ['youtube', 'facebook']) {
    secrets.save(div.id, p, { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600e3, account: { id: `KANAL-${p}`, name: p } });
    div.social.accounts[p] = { connected: true, accountId: `KANAL-${p}`, name: p };
  }
  const yt = (id, title, o = {}) => ({ id, title, channelId: 'KANAL-youtube', url: `https://www.youtube.com/watch?v=${id}`, publishedAt: 1765000000000, duration: 30, views: 100, likes: 5, comments: 1, ...o });
  // Seperti Meta: caption, tanpa angka views.
  const fb = (id, text, o = {}) => ({ id, title: captionTitle(text), text, channelId: 'KANAL-facebook', url: `https://www.facebook.com/reel/${id}`, publishedAt: 1765100000000, duration: 30.2, ...o });
  const total = () => store.data.jobs.reduce((n, j) => n + Object.values((j.publish && j.publish.stats) || {}).reduce((a, s) => a + s.views, 0), 0);
  return { dir, store, orch, pub, div, channel, stats, yt, fb, total, archived, uploads: () => uploads };
}

test('adoptPosts lalu linkPosts: video ditarik dari YouTube ke rak, views Facebook ikut di video yang sama', async () => {
  const t = multi();
  t.channel.youtube = [t.yt(ID1, 'Bulan Sebesar Bumi')];
  t.channel.facebook = [t.fb(FB1, 'Bulan Sebesar Bumi\n\nApa jadinya? #sains')];
  t.stats[FB1] = 40;
  const s1 = await t.pub.scanChannel(t.div.id, 'youtube');
  assert.deepEqual([s1.rows.length, s1.others.map((p) => p.id)], [0, [ID1]], 'rak kosong tetap bisa memindai');

  const a = await t.pub.adoptPosts(t.div.id, { platform: 'youtube', posts: [ID1] });
  const [job] = a.jobs;
  assert.deepEqual(a.results[ID1], { ok: true, jobId: job.id });
  assert.equal(job.external, true);
  assert.equal(job.status, 'done');
  assert.equal(job.title, 'Bulan Sebesar Bumi');
  assert.equal(job.createdAt, 1765000000000, 'tanggal tayang asli');
  assert.equal(job.publish.status, 'published');
  assert.equal(job.publish.targets.youtube.url, `https://www.youtube.com/watch?v=${ID1}`);
  assert.equal(t.total(), 100);
  assert.equal(fs.existsSync(job.dir), false, 'tidak membuat folder kosong');

  const s2 = await t.pub.scanChannel(t.div.id, 'facebook');
  assert.equal(s2.rows[0].jobId, job.id);
  assert.equal(s2.rows[0].status, 'match', 'durasi diambil dari kanal pertama');
  assert.deepEqual(s2.others, []);
  const l = await t.pub.linkPosts(t.div.id, { platform: 'facebook', links: [{ jobId: job.id, post: s2.rows[0].post.id }] });
  assert.equal(l.results[job.id].ok, true);
  await settle();
  assert.equal(t.store.data.jobs.length, 1, 'tetap satu video');
  assert.equal(job.publish.stats.facebook.views, 40, 'views Facebook diambil segera setelah ditautkan');
  assert.equal(t.total(), 140);

  t.stats[ID1] = 250;
  t.stats[FB1] = 90;
  await t.pub.statsTick(true);
  assert.equal(t.total(), 340, 'kedua kanal diperbarui berkala');
  t.pub.tick();
  await settle();
  assert.equal(t.uploads(), 0);
});

test('urutan terbalik: mulai dari Facebook, lalu YouTube; judul memakai judul YouTube', async () => {
  const t = multi();
  t.channel.facebook = [t.fb(FB1, 'Bulan sebesar bumi dan laut kita #sains')];
  t.channel.youtube = [t.yt(ID1, 'Bulan Sebesar Bumi')];
  const { jobs: [job] } = await t.pub.adoptPosts(t.div.id, { platform: 'facebook', posts: [`https://www.facebook.com/reel/${FB1}`] });
  assert.equal(job.title, 'Bulan sebesar bumi dan laut kita');
  const r = await t.pub.linkPosts(t.div.id, { platform: 'youtube', links: [{ jobId: job.id, post: ID1 }] });
  assert.equal(r.results[job.id].ok, true, 'pilihan manual diterima walau judulnya tidak sama');
  assert.equal(job.title, 'Bulan Sebesar Bumi');
  assert.deepEqual(Object.keys(job.publish.targets).sort(), ['facebook', 'youtube']);
});

test('dua catatan untuk video yang sama digabung tanpa views ganda, riwayat ikut pindah', async () => {
  const t = multi();
  t.channel.youtube = [t.yt(ID1, 'Bulan Sebesar Bumi')];
  t.channel.facebook = [t.fb(FB1, 'Caption yang sama sekali lain')];
  t.stats[FB1] = 40;
  t.stats[ID1] = 100;
  const a = (await t.pub.adoptPosts(t.div.id, { platform: 'youtube', posts: [ID1] })).jobs[0];
  const b = (await t.pub.adoptPosts(t.div.id, { platform: 'facebook', posts: [FB1] })).jobs[0];
  await settle();
  const scan = await t.pub.scanChannel(t.div.id, 'facebook');
  assert.equal(scan.rows[0].status, 'none');
  assert.deepEqual(scan.recorded.map((p) => [p.id, p.note]), [[FB1, b.title]], 'bisa dipilih untuk digabung');
  assert.deepEqual(scan.others, [], 'tidak ditawarkan masuk rak dua kali');
  const removed = [];
  t.orch.on('jobDeleted', (id) => removed.push(id));
  const r = await t.pub.linkPosts(t.div.id, { platform: 'facebook', links: [{ jobId: a.id, post: FB1 }] });
  assert.equal(r.results[a.id].ok, true);
  await settle();
  assert.deepEqual(removed, [b.id]);
  assert.deepEqual(t.store.data.jobs.map((j) => j.id), [a.id]);
  assert.equal(t.total(), 140);
  assert.ok(a.publish.stats.facebook.history.length >= 2, 'riwayat lama tetap ada');
});

test('penggabungan ditolak bila kedua catatan punya postingan berbeda di kanal yang sama', async () => {
  const t = multi();
  t.channel.youtube = [t.yt(ID1, 'Satu'), t.yt(ID2, 'Dua')];
  t.channel.facebook = [t.fb(FB1, 'Reel dua')];
  const { jobs: [a, b] } = await t.pub.adoptPosts(t.div.id, { platform: 'youtube', posts: [ID1, ID2] });
  await t.pub.linkPosts(t.div.id, { platform: 'facebook', links: [{ jobId: b.id, post: FB1 }] });
  const r = await t.pub.linkPosts(t.div.id, { platform: 'facebook', links: [{ jobId: a.id, post: FB1 }] });
  assert.match(r.results[a.id].error, /berbeda di YouTube/);
  assert.equal(t.store.data.jobs.length, 2);
  assert.equal(a.publish.targets.facebook, undefined);
});

test('file lama kembali: catatan digantikan video aslinya', async () => {
  const t = multi();
  t.channel.youtube = [t.yt(ID1, 'Bulan Sebesar Bumi')];
  const note = (await t.pub.adoptPosts(t.div.id, { platform: 'youtube', posts: [ID1] })).jobs[0];
  const real = { id: 'abc123', divisionId: t.div.id, title: 'Bulan Sebesar Bumi', status: 'done', qc: 'siap', dir: path.join(t.dir, 'jobs', 'x', 'abc'), createdAt: 1, files: [] };
  t.store.data.jobs.push(real);
  const s = await t.pub.scanChannel(t.div.id, 'youtube');
  assert.equal(s.rows[0].post.note, note.title);
  const r = await t.pub.linkPosts(t.div.id, { platform: 'youtube', links: [{ jobId: real.id, post: ID1 }] });
  assert.equal(r.results[real.id].ok, true);
  assert.deepEqual(t.store.data.jobs.map((j) => j.id), [real.id]);
  assert.equal(t.total(), 100);
});

test('adoptPosts: kanal lain, sudah tercatat, dan permintaan bersamaan tidak membuat catatan ganda', async () => {
  const t = multi();
  t.channel.youtube = [t.yt(ID1, 'Milik sendiri'), t.yt(ID2, 'Milik orang', { channelId: 'LAIN' })];
  const r = await t.pub.adoptPosts(t.div.id, { platform: 'youtube', posts: [ID2, ID3, 'bukan tautan'] });
  assert.match(r.results[ID2].error, /bukan milik kanal/);
  assert.match(r.results[ID3].error, /tidak ditemukan/);
  assert.match(r.results['bukan tautan'].error, /tidak dikenal/);
  const two = await Promise.all([1, 2].map(() => t.pub.adoptPosts(t.div.id, { platform: 'youtube', posts: [ID1] })));
  assert.deepEqual(two.map((x) => x.results[ID1].ok), [true, false]);
  assert.equal(t.store.data.jobs.length, 1);
  await assert.rejects(t.pub.adoptPosts(t.div.id, { platform: 'youtube', posts: [] }), /Pilih video/);
});

test('scanChannel: calon "perlu dicek" tetap bisa dimasukkan ke rak, yang cocok tidak ditawarkan', async () => {
  const t = multi();
  const titles = ['Hologram Kucing Berputar ke Kiri', 'Hologram Pintu Berputar ke Kiri'];
  t.channel.youtube = [t.yt(ID1, titles[0]), t.yt(ID2, titles[1]), t.yt(ID3, 'Bulan Sebesar Bumi')];
  const mk = (id, title) => t.store.data.jobs.push({ id, divisionId: t.div.id, title, status: 'done', qc: 'siap', dir: path.join(t.dir, id), createdAt: 1, files: [] });
  mk('aa', titles[0]);
  mk('bb', 'Bulan Sebesar Bumi');
  t.pub._durationOf = () => 30;
  const s = await t.pub.scanChannel(t.div.id, 'youtube');
  assert.equal(s.rows.find((r) => r.jobId === 'bb').status, 'match');
  assert.deepEqual(s.others.map((p) => [p.id, p.similar]), [[ID1, [titles[0]]], [ID2, [titles[0]]]]);
});

test('catatan tanpa file tidak diarsipkan, tidak bisa direvisi, diterbitkan, atau diunggah ulang', async () => {
  const t = multi();
  t.channel.youtube = [t.yt(ID1, 'Bulan Sebesar Bumi')];
  const { jobs: [job] } = await t.pub.adoptPosts(t.div.id, { platform: 'youtube', posts: [ID1] });
  assert.equal(t.orch._shouldArchive(job), false);
  assert.throws(() => t.orch.archiveJob(job.id), /hanya catatan dari kanal/);
  assert.throws(() => t.orch.addDirective(job.id, 'script', 'ubah', true), /hanya catatan dari kanal/);
  assert.equal(job.status, 'done');
  const e = t.pub.extend(t.div.id, { platform: 'facebook', jobIds: [job.id], mode: 'now' });
  assert.match(e.results[job.id].error, /hanya catatan dari kanal/);
  await t.pub.withdraw(job.id, ['youtube']);
  assert.throws(() => t.pub.republish(job.id), /File video tidak ada/);
  assert.equal(job.publish.status, 'withdrawn');
  // Dimuat ulang dari disk: tetap catatan, tetap tidak diarsipkan.
  t.store.flush();
  const again = new Store(t.dir).data.jobs[0];
  assert.equal(again.external, true);
  assert.equal(again.dir, job.dir);
  assert.deepEqual(t.archived, []);
});

test('draf TikTok yang lalu ditayangkan sendiri bisa ditautkan supaya statistiknya terbaca', async () => {
  const t = multi();
  t.channel.facebook = [t.fb(FB1, 'Draf')];
  const job = { id: 'cc', divisionId: t.div.id, title: 'Draf', status: 'done', qc: 'siap', dir: t.dir, createdAt: 1, files: [], publish: { status: 'published', targets: { facebook: { status: 'done', postId: 'publish-id', draft: true, noStats: true } }, stats: {}, meta: {} } };
  t.store.data.jobs.push(job);
  const r = await t.pub.linkPosts(t.div.id, { platform: 'facebook', links: [{ jobId: 'cc', post: FB1 }] });
  assert.equal(r.results.cc.ok, true);
  assert.equal(job.publish.targets.facebook.postId, FB1);
  assert.ok(!job.publish.targets.facebook.draft && !job.publish.targets.facebook.noStats);
});

test('izin baca yang kurang tidak menandai akun rusak; token mati menandainya', async () => {
  const t = multi();
  const a = t.pub.adapters.facebook;
  a.listPosts = async () => { throw Object.assign(new Error('izin kurang'), { status: 403, auth: true }); };
  await assert.rejects(t.pub.scanChannel(t.div.id, 'facebook'), (e) => e.status === 502 && /izin kurang/.test(e.message));
  assert.equal(t.div.social.accounts.facebook.error, undefined);
  a.listPosts = async () => { throw Object.assign(new Error('token mati'), { status: 400, auth: true, tokenDead: true }); };
  await assert.rejects(t.pub.scanChannel(t.div.id, 'facebook'), /token mati/);
  assert.match(t.div.social.accounts.facebook.error, /token mati/);
});
