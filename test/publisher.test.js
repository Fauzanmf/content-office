'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const EventEmitter = require('events');

const { nextSlot, backoffMs, parsePublikasiMd, zonedTime, Publisher, ensureSocial } = require('../lib/publisher');
const { Secrets } = require('../lib/secrets');
const { createMockAdapter } = require('../lib/social/mock');
const Store = require('../lib/store');
const { Orchestrator } = require('../lib/orchestrator');

const JKT = { tz: 'Asia/Jakarta', slots: ['12:00', '19:00'], days: [0, 1, 2, 3, 4, 5, 6], maxPerDay: 2 };
const wib = (y, m, d, h, mi = 0) => Date.UTC(y, m - 1, d, h - 7, mi); // WIB = UTC+7, tanpa DST

test('slot berikutnya di zona Asia/Jakarta', () => {
  const from = wib(2026, 12, 7, 10);
  assert.equal(nextSlot(JKT, [], from), wib(2026, 12, 7, 12));
  assert.equal(nextSlot(JKT, [wib(2026, 12, 7, 12)], from), wib(2026, 12, 7, 19), 'slot yang sama tidak dipakai dua video');
  assert.equal(nextSlot(JKT, [], wib(2026, 12, 7, 20)), wib(2026, 12, 8, 12), 'lewat jam terakhir → besok');
  assert.equal(nextSlot(JKT, [], wib(2026, 12, 7, 12)), wib(2026, 12, 7, 19), 'tepat di jam slot → slot berikutnya');
});

test('maksimal per hari dihormati', () => {
  const from = wib(2026, 12, 7, 10);
  assert.equal(nextSlot({ ...JKT, maxPerDay: 1 }, [wib(2026, 12, 7, 12)], from), wib(2026, 12, 8, 12));
  assert.equal(nextSlot(JKT, [wib(2026, 12, 7, 12), wib(2026, 12, 7, 19)], from), wib(2026, 12, 8, 12));
  // Video yang tayang lebih awal di hari yang sama ikut dihitung.
  assert.equal(nextSlot({ ...JKT, maxPerDay: 1 }, [wib(2026, 12, 7, 8)], from), wib(2026, 12, 8, 12));
});

test('hari aktif dihormati', () => {
  const from = wib(2026, 12, 7, 10);
  const t = nextSlot({ ...JKT, days: [3] }, [], from); // hanya Rabu
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jakarta', weekday: 'short' }).format(new Date(t));
  assert.equal(wd, 'Wed');
  assert.ok(t > from);
});

test('zona dengan DST tetap tepat', () => {
  // 8 Maret 2026 New York sudah EDT (UTC-4): 12:00 lokal = 16:00 UTC.
  assert.equal(zonedTime(2026, 3, 8, 12, 0, 'America/New_York'), Date.UTC(2026, 2, 8, 16, 0));
  assert.equal(zonedTime(2026, 1, 8, 12, 0, 'America/New_York'), Date.UTC(2026, 0, 8, 17, 0));
});

test('backoff 1m → 5m → 30m → 2j → 6j lalu berhenti', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(backoffMs), [60e3, 300e3, 1800e3, 7200e3, 21600e3]);
  assert.equal(backoffMs(6), null);
  assert.equal(backoffMs(0), null);
});

test('cadangan dari 04-publikasi.md', () => {
  const md = 'STATUS: SIAP UPLOAD\n\n## Judul YouTube\n"Kenapa Langit Biru?"\n\n## Deskripsi\nBaris satu.\nBaris dua.\n\n## 10 tag\n- sains, langit\n- #cahaya\n\n## Teks thumbnail\nLANGIT BIRU\n';
  const r = parsePublikasiMd(md);
  assert.equal(r.youtube.title, 'Kenapa Langit Biru?');
  assert.equal(r.youtube.description, 'Baris satu.\nBaris dua.');
  assert.deepEqual(r.youtube.tags, ['sains', 'langit', 'cahaya']);
  assert.equal(parsePublikasiMd('STATUS: SIAP UPLOAD\nTanpa judul'), null);
});

// ---------- integrasi publisher dengan adaptor tiruan ----------
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-test-'));
  const store = new Store(dir);
  const orch = new EventEmitter();
  orch.running = new Map();
  orch.log = (job, text) => (job.log = job.log || []).push({ t: Date.now(), text });
  orch.changed = () => {};
  const secrets = new Secrets(path.join(dir, 'secrets'), crypto.randomBytes(32));
  const adapter = createMockAdapter({ id: 'youtube' }, { speed: 200, failRate: 0 });
  let publishCalls = 0;
  const realPublish = adapter.publish;
  adapter.publish = (o) => (publishCalls++, realPublish(o));
  const cfg = { mockSocial: true, mockSpeed: 200, maxConcurrentUploads: 1, statsIntervalHours: 6 };
  const pub = new Publisher({ store, cfg, orch, secrets, adapters: { youtube: adapter }, autoStart: false });
  const mkDiv = (name) => {
    const div = { id: crypto.randomBytes(6).toString('hex'), name, format: '9:16' };
    ensureSocial(div);
    div.social.targets = ['youtube'];
    store.data.divisions.push(div);
    return div;
  };
  const mkJob = (div, title) => {
    const id = crypto.randomBytes(6).toString('hex');
    const jdir = path.join(dir, 'jobs', id);
    fs.mkdirSync(jdir, { recursive: true });
    fs.writeFileSync(path.join(jdir, 'final.mp4'), Buffer.alloc(1024, 1));
    fs.writeFileSync(path.join(jdir, 'publikasi.json'), JSON.stringify({ youtube: { title, description: 'd', tags: ['a'] } }));
    const job = { id, divisionId: div.id, title, status: 'done', qc: 'siap', dir: jdir, createdAt: Date.now(), files: [] };
    store.data.jobs.push(job);
    return job;
  };
  const connect = async (div) => {
    const tokens = await adapter.exchangeCode({ code: 'mock-x' });
    secrets.save(div.id, 'youtube', tokens);
    div.social.accounts.youtube = { connected: true, accountId: tokens.account.id, name: tokens.account.name };
    return tokens;
  };
  const until = async (fn, ms = 5000) => {
    const t0 = Date.now();
    while (!fn()) {
      if (Date.now() - t0 > ms) throw new Error('timeout menunggu kondisi');
      pub.tick();
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  return { dir, store, orch, pub, secrets, mkDiv, mkJob, connect, until, calls: () => publishCalls };
}

test('video divisi A tidak pernah terunggah ke akun divisi B', async () => {
  const { pub, mkDiv, mkJob, connect, until, store } = setup();
  const A = mkDiv('Sains');
  const B = mkDiv('Dongeng');
  const tA = await connect(A);
  const tB = await connect(B);
  assert.notEqual(tA.account.id, tB.account.id);
  const jobs = [mkJob(A, 'Video A1'), mkJob(B, 'Video B1'), mkJob(A, 'Video A2')];
  for (const j of jobs) {
    pub.onQcReady(j);
    assert.equal(j.publish.status, 'waiting_approval', 'mode manual menunggu persetujuan');
    pub.publishNow(j.id);
  }
  await until(() => jobs.every((j) => j.publish.status === 'published'));
  for (const j of jobs) {
    const want = j.divisionId === A.id ? tA.account.id : tB.account.id;
    assert.equal(j.publish.targets.youtube.accountId, want);
    assert.ok(j.publish.targets.youtube.postId.includes(want));
  }
  // Tidak ada token di state yang disimpan.
  store.flush();
  const raw = fs.readFileSync(store.file, 'utf8');
  for (const t of [tA, tB]) assert.ok(!raw.includes(t.accessToken) && !raw.includes(t.refreshToken), 'token tidak boleh ada di state.json');
});

test('Tolak berarti tidak diunggah; Setujui menjadwalkan ke slot mendatang', async () => {
  const { pub, mkDiv, mkJob, connect, calls } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  const j1 = mkJob(A, 'Ditolak');
  const j2 = mkJob(A, 'Disetujui');
  pub.onQcReady(j1);
  pub.onQcReady(j2);
  pub.reject(j1.id, 'kurang menarik');
  pub.approve(j2.id);
  assert.equal(j1.publish.status, 'rejected');
  assert.equal(j2.publish.status, 'scheduled');
  assert.ok(j2.publish.scheduledAt > Date.now(), 'dijadwalkan di slot mendatang');
  pub.tick();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls(), 0, 'belum waktunya tayang, tidak ada upload');
});

test('jeda darurat (semua & divisi) menghentikan upload baru', async () => {
  const { pub, mkDiv, mkJob, connect, calls } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  const j = mkJob(A, 'Jeda');
  pub.onQcReady(j);
  pub.setPausedAll(true);
  pub.publishNow(j.id);
  pub.tick();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls(), 0);
  assert.equal(j.publish.status, 'scheduled');
  pub.setPausedAll(false);
  A.social.paused = true;
  pub.tick();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls(), 0, 'jeda divisi juga menahan upload');
});

test('restart saat upload tidak menghasilkan video ganda', async () => {
  const { pub, mkDiv, mkJob, connect, calls, store, orch, secrets } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  const j = mkJob(A, 'Sudah tayang');
  pub.onQcReady(j);
  pub.publishNow(j.id);
  // Seolah server mati tepat setelah platform menerima video: postId tersimpan, status masih "uploading".
  Object.assign(j.publish.targets.youtube, { status: 'uploading', postId: 'abc123', url: 'https://example.com/abc123' });
  j.publish.status = 'uploading';
  const pub2 = new Publisher({ store, cfg: pub.cfg, orch, secrets, adapters: pub.adapters, autoStart: false });
  assert.equal(j.publish.status, 'scheduled', 'status dipulihkan setelah restart');
  const t0 = Date.now();
  while (j.publish.status !== 'published') {
    if (Date.now() - t0 > 3000) throw new Error('timeout');
    pub2.tick();
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(calls(), 0, 'tidak diunggah ulang');
  assert.equal(j.publish.targets.youtube.postId, 'abc123');
});

test('akun belum terhubung → menunggu akun, bukan dicoba ulang terus', async () => {
  const { pub, mkDiv, mkJob, until } = setup();
  const A = mkDiv('Sains');
  const j = mkJob(A, 'Tanpa akun');
  pub.onQcReady(j);
  pub.publishNow(j.id);
  await until(() => j.publish.targets.youtube.status === 'waiting_account');
  assert.equal(j.publish.targets.youtube.attempts, 0);
});

test('QC "PERLU PERBAIKAN" tidak pernah masuk antrean; QC "SIAP" masuk', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-orch-'));
  const store = new Store(dir);
  let qcText = 'STATUS: PERLU PERBAIKAN\n';
  const outputs = { brainstorm: '01-ide.md', script: '02-script.md', production: 'final.mp4', review: '04-publikasi.md' };
  const runner = ({ stage, cwd }) => {
    fs.writeFileSync(path.join(cwd, outputs[stage]), stage === 'review' ? `${qcText}\n## Judul YouTube\nJudul Uji\n` : '# Judul: Judul Uji\n');
    return { promise: Promise.resolve({ cost: 0 }), cancel() {} };
  };
  const cfg = { dataDir: dir, maxTotalConcurrency: 2, lightConcurrency: 1, heavyConcurrency: 1, maxTurns: {}, timeoutsMin: { brainstorm: 1, script: 1, production: 1, review: 1 }, mockSocial: true, maxConcurrentUploads: 1, statsIntervalHours: 6 };
  const orch = new Orchestrator(store, cfg, runner);
  orch.makeThumbnail = () => {};
  const pub = new Publisher({ store, cfg, orch, secrets: new Secrets(path.join(dir, 's'), crypto.randomBytes(32)), adapters: { youtube: createMockAdapter({ id: 'youtube' }, { speed: 200, failRate: 0 }) }, autoStart: false });
  const div = orch.createDivision({ name: 'Uji', niche: 'uji', format: '9:16' });
  div.social.targets = ['youtube'];
  const waitDone = async (job) => {
    const t0 = Date.now();
    while (job.status !== 'done') {
      if (Date.now() - t0 > 5000) throw new Error(`job macet di status ${job.status}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  try {
    const [bad] = orch.createJobs(div.id, 'uji', 1);
    await waitDone(bad);
    assert.equal(bad.qc, 'perbaikan');
    assert.equal(bad.publish, undefined);
    qcText = 'STATUS: SIAP UPLOAD\n';
    const [good] = orch.createJobs(div.id, 'uji', 1);
    await waitDone(good);
    assert.equal(good.qc, 'siap');
    assert.equal(good.publish.status, 'waiting_approval');
    assert.equal(good.publish.meta.youtube.title, 'Judul Uji');
    assert.equal(good.publish.metaSource, '04-publikasi.md', 'cadangan dipakai karena publikasi.json tidak ada');
  } finally {
    clearInterval(orch._tick);
    clearInterval(orch._flush);
    pub.stop();
    store.flush();
  }
});

test('video yang sudah selesai bisa dikirim ke meja Sosmed sekali saja', () => {
  const { pub, mkDiv, mkJob } = setup();
  const A = mkDiv('Sains');
  const j = mkJob(A, 'Video lama');
  pub.enqueue(j.id);
  assert.equal(j.publish.status, 'waiting_approval');
  assert.throws(() => pub.enqueue(j.id), /sudah ada/);
  const B = mkDiv('Tanpa sosmed');
  B.social.targets = [];
  assert.throws(() => pub.enqueue(mkJob(B, 'x').id), /platform tujuan/);
  const k = mkJob(A, 'Belum siap');
  k.qc = 'perbaikan';
  assert.throws(() => pub.enqueue(k.id), /QC/);
});

// ---------- kebijakan data YouTube API ----------
const DAY_MS = 24 * 3600e3;
const withStats = (div, job, views = 10) => {
  job.publish = job.publish || { targets: {}, stats: {} };
  job.publish.targets.youtube = { status: 'done', postId: `v-${job.id}`, publishedAt: Date.now() - 40 * DAY_MS };
  job.publish.stats.youtube = { views, likes: 1, comments: 0, updatedAt: Date.now(), history: [[Date.now(), views]] };
};

test('putuskan akun menghapus token dan statistik divisi itu saja', async () => {
  const { pub, secrets, mkDiv, mkJob, connect } = setup();
  const A = mkDiv('A');
  const B = mkDiv('B');
  await connect(A);
  await connect(B);
  const ja = mkJob(A, 'a');
  const jb = mkJob(B, 'b');
  withStats(A, ja);
  withStats(B, jb);
  await pub.disconnect(A.id, 'youtube');
  assert.equal(secrets.load(A.id, 'youtube'), null);
  assert.equal(ja.publish.stats.youtube, undefined);
  assert.ok(jb.publish.stats.youtube, 'divisi lain tidak tersentuh');
  assert.ok(secrets.load(B.id, 'youtube'));
});

test('akses ditolak Google > 3 hari: token dan statistik dihapus; < 3 hari: dibiarkan', async () => {
  const { pub, secrets, mkDiv, mkJob, connect } = setup();
  const A = mkDiv('Lama');
  const B = mkDiv('Baru');
  await connect(A);
  await connect(B);
  const ja = mkJob(A, 'a');
  const jb = mkJob(B, 'b');
  withStats(A, ja);
  withStats(B, jb);
  pub._accountError(A, 'youtube', 'invalid_grant');
  pub._accountError(B, 'youtube', 'invalid_grant');
  A.social.accounts.youtube.authFailedAt = Date.now() - 4 * DAY_MS;
  pub._purgeRevoked(Date.now());
  assert.equal(ja.publish.stats.youtube, undefined);
  assert.equal(secrets.load(A.id, 'youtube'), null);
  assert.equal(A.social.accounts.youtube.connected, false);
  assert.ok(jb.publish.stats.youtube, 'masih dalam masa tenggang');
  assert.ok(secrets.load(B.id, 'youtube'));
});

test('riwayat statistik hanya menyimpan titik 30 hari terakhir', async () => {
  const { pub, mkDiv, mkJob, connect } = setup();
  const A = mkDiv('A');
  await connect(A);
  const j = mkJob(A, 'a');
  withStats(A, j);
  j.publish.stats.youtube.history = [[Date.now() - 45 * DAY_MS, 1], [Date.now() - 31 * DAY_MS, 2], [Date.now() - 2 * DAY_MS, 3]];
  await pub.statsTick(true);
  const h = j.publish.stats.youtube.history;
  assert.ok(h.every(([t]) => Date.now() - t <= 30 * DAY_MS), JSON.stringify(h));
  assert.equal(h.length, 2);
});

test('disconnectAll memutus semua divisi yang terhubung', async () => {
  const { pub, secrets, mkDiv, mkJob, connect } = setup();
  const A = mkDiv('A');
  const B = mkDiv('B');
  mkDiv('Tanpa akun');
  await connect(A);
  await connect(B);
  const ja = mkJob(A, 'a');
  withStats(A, ja);
  assert.equal(await pub.disconnectAll('youtube'), 2);
  assert.equal(secrets.load(A.id, 'youtube'), null);
  assert.equal(secrets.load(B.id, 'youtube'), null);
  assert.equal(ja.publish.stats.youtube, undefined);
  assert.equal(B.social.accounts.youtube.connected, false);
});
