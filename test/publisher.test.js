'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const EventEmitter = require('events');

const { backoffMs, parsePublikasiMd, zonedTime, Publisher, ensureSocial, validateQueues, openSessions, nextSessionStart, estimate, finishedDateQueues, publicPublish } = require('../lib/publisher');
const { Secrets } = require('../lib/secrets');
const { createMockAdapter } = require('../lib/social/mock');
const { checkCover } = require('../lib/social/cover');
const Store = require('../lib/store');
const { Orchestrator, STAGES } = require('../lib/orchestrator');

// Awal berkas JPEG yang sah (cukup untuk pemeriksaan tipe berkas).
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const TZ = 'Asia/Jakarta';
const wib = (y, m, d, h, mi = 0) => Date.UTC(y, m - 1, d, h - 7, mi); // WIB = UTC+7, tanpa DST
const Q = (o) => ({ id: 'aa11bb', start: '12:00', end: '15:00', repeat: 'daily', date: null, slots: 1, ...o });

test('sesi antrean harian terbuka hanya di dalam rentang jam', () => {
  const qs = [Q()];
  assert.equal(openSessions(qs, TZ, wib(2026, 12, 7, 11, 59)).length, 0);
  assert.equal(openSessions(qs, TZ, wib(2026, 12, 7, 12)).length, 1, 'tepat di jam mulai sudah terbuka');
  assert.equal(openSessions(qs, TZ, wib(2026, 12, 7, 14, 59))[0].key, 'aa11bb:2026-12-07');
  assert.equal(openSessions(qs, TZ, wib(2026, 12, 7, 15)).length, 0, 'jam selesai tidak termasuk');
});

test('antrean tanggal tertentu hanya terbuka di tanggal itu', () => {
  const qs = [Q({ repeat: 'date', date: '2026-12-08' })];
  assert.equal(openSessions(qs, TZ, wib(2026, 12, 7, 13)).length, 0);
  assert.equal(openSessions(qs, TZ, wib(2026, 12, 8, 13)).length, 1);
  assert.equal(nextSessionStart(qs, TZ, wib(2026, 12, 7, 13)), wib(2026, 12, 8, 12));
  assert.equal(nextSessionStart(qs, TZ, wib(2026, 12, 8, 13)), null, 'tidak ada sesi lagi setelah tanggalnya lewat');
});

test('perkiraan jam tayang mengikuti slot kosong: 1 slot harian = 1 video per hari', () => {
  const qs = [Q()];
  const now = wib(2026, 12, 7, 10);
  assert.deepEqual(estimate(qs, TZ, 3, new Map(), now), [wib(2026, 12, 7, 12), wib(2026, 12, 8, 12), wib(2026, 12, 9, 12)]);
  // Slot hari ini sudah terpakai: video pertama menunggu sampai besok.
  assert.deepEqual(estimate(qs, TZ, 1, new Map([['aa11bb:2026-12-07', 1]]), now), [wib(2026, 12, 8, 12)]);
  // Sesi yang sudah terbuka: bisa diunggah sekarang juga.
  assert.deepEqual(estimate([Q({ slots: 2 })], TZ, 3, new Map(), wib(2026, 12, 7, 13)), [wib(2026, 12, 7, 13), wib(2026, 12, 7, 13), wib(2026, 12, 8, 12)]);
  assert.deepEqual(estimate([], TZ, 2, new Map(), now), []);
});

test('antrean tanggal selesai: slot habis dan upload beres, jam habis, atau tanggal lewat', () => {
  const q = Q({ repeat: 'date', date: '2026-12-08' });
  const key = 'aa11bb:2026-12-08';
  const at = wib(2026, 12, 8, 13);
  assert.equal(finishedDateQueues([q], TZ, at, new Map(), new Map()).length, 0, 'masih ada slot kosong');
  assert.equal(finishedDateQueues([q], TZ, at, new Map([[key, 1]]), new Map([[key, 1]])).length, 0, 'slot habis tapi upload belum beres');
  assert.equal(finishedDateQueues([q], TZ, at, new Map([[key, 1]]), new Map()).length, 1);
  assert.equal(finishedDateQueues([q], TZ, wib(2026, 12, 8, 15), new Map(), new Map()).length, 1, 'jam selesai lewat');
  assert.equal(finishedDateQueues([q], TZ, wib(2026, 12, 9, 8), new Map(), new Map()).length, 1, 'tanggal lewat');
  assert.equal(finishedDateQueues([Q()], TZ, wib(2026, 12, 9, 16), new Map(), new Map()).length, 0, 'antrean harian tidak pernah selesai');
});

test('validateQueues menolak masukan yang salah dan merapikan yang benar', () => {
  const now = wib(2026, 12, 8, 10);
  const bad = (q, re) => assert.throws(() => validateQueues([q], TZ, now), re);
  bad({ start: '15:00', end: '12:00', repeat: 'daily', slots: 1 }, /Jam selesai/);
  bad({ start: '12:00', end: '12:00', repeat: 'daily', slots: 1 }, /Jam selesai/);
  bad({ start: '25:00', end: '26:00', repeat: 'daily', slots: 1 }, /berformat/);
  bad({ start: '12:00', end: '15:00', repeat: 'monthly', slots: 1 }, /jenis antrean/);
  bad({ start: '12:00', end: '15:00', repeat: 'weekly', slots: 1 }, /minimal satu hari/);
  bad({ start: '12:00', end: '15:00', repeat: 'weekly', days: [7, -1, 'x'], slots: 1 }, /minimal satu hari/);
  bad({ start: '12:00', end: '15:00', repeat: 'daily', slots: 0 }, /Slot/);
  bad({ start: '12:00', end: '15:00', repeat: 'daily', slots: 21 }, /Slot/);
  bad({ start: '12:00', end: '15:00', repeat: 'date', date: '2026-12-07', slots: 1 }, /sudah lewat/);
  bad({ start: '06:00', end: '09:00', repeat: 'date', date: '2026-12-08', slots: 1 }, /Sesi hari ini sudah lewat/);
  bad({ start: '12:00', end: '15:00', repeat: 'date', date: '2026-02-31', slots: 1 }, /tidak valid/);
  assert.throws(() => validateQueues(Array.from({ length: 21 }, () => Q()), TZ, now), /Maksimal/);
  const [ok, ok2] = validateQueues([{ start: '9:00', end: '10:30', repeat: 'daily', slots: '2' }, { start: '12:00', end: '15:00', repeat: 'date', date: '2026-12-08', slots: 1 }], TZ, now);
  assert.equal(ok.start, '09:00');
  assert.equal(ok.slots, 2);
  assert.match(ok.id, /^[a-f0-9]{8}$/);
  assert.notEqual(ok.id, ok2.id);
  assert.deepEqual(validateQueues([], TZ, now), []);
  const [wk] = validateQueues([{ start: '12:00', end: '15:00', repeat: 'weekly', days: [5, '1', 3, 1], slots: 1 }], TZ, now);
  assert.equal(wk.repeat, 'weekly');
  assert.deepEqual(wk.days, [1, 3, 5], 'hari dirapikan: unik dan berurutan');
  assert.equal(wk.date, null);
  const [all] = validateQueues([{ start: '12:00', end: '15:00', repeat: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], slots: 1 }], TZ, now);
  assert.equal(all.repeat, 'daily', 'semua hari dicentang = setiap hari');
  assert.equal(all.days, null);
});

test('antrean hari tertentu hanya terbuka di hari yang dipilih', () => {
  // 2026-12-07 = Senin. Antrean Senin dan Rabu.
  const qs = [Q({ repeat: 'weekly', days: [1, 3] })];
  assert.equal(openSessions(qs, TZ, wib(2026, 12, 7, 13)).length, 1, 'Senin terbuka');
  assert.equal(openSessions(qs, TZ, wib(2026, 12, 8, 13)).length, 0, 'Selasa tidak');
  assert.equal(nextSessionStart(qs, TZ, wib(2026, 12, 7, 16)), wib(2026, 12, 9, 12), 'sesi berikutnya Rabu');
  // 1 slot per sesi: tiga video menunggu tayang Senin, Rabu, lalu Senin depan.
  assert.deepEqual(estimate(qs, TZ, 3, new Map(), wib(2026, 12, 7, 10)), [wib(2026, 12, 7, 12), wib(2026, 12, 9, 12), wib(2026, 12, 14, 12)]);
  assert.equal(finishedDateQueues(qs, TZ, wib(2027, 1, 30, 16), new Map(), new Map()).length, 0, 'antrean hari tertentu tidak pernah selesai');
  assert.ok(ensureSocial({ social: { queues: qs } }).queues.length === 1, 'tersimpan dan terbaca lagi');
  assert.equal(ensureSocial({ social: { queues: [Q({ repeat: 'weekly', days: [] })] } }).queues.length, 0, 'data rusak dibuang');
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
  const cfg = { mockSocial: true, mockSpeed: 200, maxConcurrentUploads: 0, statsIntervalHours: 6 };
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
    assert.equal(j.publish.status, 'scheduled', 'tanpa antrean langsung terbit, tanpa persetujuan');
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

test('saat server menyala: QC "siap" yang terhapus oleh revisi thumbnail dipulihkan tanpa langsung diantrekan', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-orch-'));
  const store = new Store(dir);
  const mk = (title, o = {}, qcLine = 'STATUS: SIAP UPLOAD') => {
    const id = crypto.randomBytes(6).toString('hex');
    const jdir = path.join(dir, 'jobs', id);
    fs.mkdirSync(jdir, { recursive: true });
    fs.writeFileSync(path.join(jdir, '04-publikasi.md'), `${qcLine}\n\n## Judul YouTube\n${title}\n`);
    const job = { id, divisionId: 'd1', title, status: 'done', qc: null, revisions: 1, dir: jdir, stageIndex: STAGES.length, stages: { review: { status: 'done' }, thumbnail: { status: 'done' } }, createdAt: 1, files: [], ...o };
    store.data.jobs.push(job);
    return job;
  };
  const lost = mk('Hujan Batu');
  const bad = mk('QC minta perbaikan', {}, 'STATUS: PERLU PERBAIKAN');
  const running = mk('Sedang dikerjakan ulang', { status: 'queued' });
  const external = mk('Dari kanal', { external: true });
  const noReview = mk('QC belum jalan', { stages: { review: { status: 'pending' } } });
  const archived = mk('File kerja di arsip');
  fs.rmSync(path.join(archived.dir, '04-publikasi.md'));
  const late = mk('STATUS jauh di bawah', {}, `${'x'.repeat(400)}\nSTATUS: SIAP UPLOAD`);

  const orch = new Orchestrator(store, { dataDir: dir, maxTotalConcurrency: 1, lightConcurrency: 1, heavyConcurrency: 1, maxTurns: {}, timeoutsMin: {} }, () => {
    throw new Error('runner tidak boleh dipanggil');
  });
  try {
    assert.equal(lost.qc, 'siap');
    assert.equal(lost.publish, undefined, 'tidak diantrekan otomatis; dikirim ke Sosmed dari kartu video');
    assert.ok(lost.log.some((l) => /dipulihkan dari 04-publikasi\.md/.test(l.text)));
    for (const j of [bad, running, external, noReview, archived, late]) assert.equal(j.qc, null, j.title);
  } finally {
    clearInterval(orch._tick);
    clearInterval(orch._flush);
    store.flush();
  }
});

test('revisi dari Script (sebelum QC) tetap mengosongkan hasil QC', () => {
  const fake = { log() {}, refreshFiles() {}, changed() {}, tick() {} };
  const job = { id: 'x', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'kd-rev-')), status: 'done', qc: 'siap', stages: {}, stageIndex: STAGES.length };
  Orchestrator.prototype._resetFrom.call(fake, job, STAGES.findIndex((s) => s.id === 'script'));
  assert.equal(job.qc, null);
  job.qc = 'siap';
  Orchestrator.prototype._resetFrom.call(fake, job, STAGES.findIndex((s) => s.id === 'thumbnail'));
  assert.equal(job.qc, 'siap', 'revisi thumbnail tidak menyentuh QC');
});

test('tanpa antrean: video lolos QC langsung terbit tanpa aksi apa pun', async () => {
  const { pub, mkDiv, mkJob, connect, until, calls } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  const j = mkJob(A, 'Langsung');
  pub.onQcReady(j);
  assert.equal(j.publish.status, 'scheduled');
  await until(() => j.publish.status === 'published');
  assert.equal(calls(), 1);
});

test('upload tidak menunggu render Studio (job heavy) maupun divisi lain', async () => {
  const { pub, orch, mkDiv, mkJob, connect, until } = setup();
  orch.running.set('studio-job', { heavy: true });
  const A = mkDiv('Sains');
  const B = mkDiv('Dongeng');
  await connect(A);
  await connect(B);
  const ja = mkJob(A, 'A');
  const jb = mkJob(B, 'B');
  pub.onQcReady(ja);
  pub.onQcReady(jb);
  pub.tick();
  assert.deepEqual([ja.publish.status, jb.publish.status], ['uploading', 'uploading'], 'dua divisi diunggah bersamaan walau Studio sedang render');
  await until(() => [ja, jb].every((j) => j.publish.status === 'published'));
});

test('satu divisi mengunggah satu video sekaligus (urutan terjaga)', async () => {
  const { pub, mkDiv, mkJob, connect, until } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  const [j1, j2] = [mkJob(A, '1'), mkJob(A, '2')];
  pub.onQcReady(j1);
  pub.onQcReady(j2);
  pub.tick();
  assert.equal(j1.publish.status, 'uploading');
  assert.equal(j2.publish.status, 'scheduled', 'menunggu giliran divisi yang sama');
  await until(() => [j1, j2].every((j) => j.publish.status === 'published'));
  assert.ok(j1.publish.targets.youtube.publishedAt <= j2.publish.targets.youtube.publishedAt);
});

test('ada antrean: semua video ditampung, hanya sebanyak slot yang diunggah per sesi', async () => {
  const { pub, mkDiv, mkJob, connect, until, calls } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  // Sesi harian yang selalu terbuka (00:00-23:59), 1 slot.
  A.social.queues = [Q({ start: '00:00', end: '23:59', slots: 1 })];
  const jobs = [mkJob(A, '1'), mkJob(A, '2'), mkJob(A, '3')];
  jobs.forEach((j, i) => ((j.createdAt += i), pub.onQcReady(j), (j.publish.queuedAt += i)));
  assert.deepEqual(jobs.map((j) => j.publish.status), ['queued', 'queued', 'queued'], 'semua masuk antrean dulu');
  pub.tick();
  assert.deepEqual(jobs.map((j) => j.publish.status), ['uploading', 'queued', 'queued'], 'FIFO: hanya satu yang diambil sesi');
  await until(() => jobs[0].publish.status === 'published');
  pub.tick();
  assert.deepEqual(jobs.slice(1).map((j) => j.publish.status), ['queued', 'queued'], 'slot sesi hari ini sudah terpakai');
  assert.equal(calls(), 1);
  assert.ok(jobs[1].publish.etaAt > Date.now(), 'perkiraan jatuh di sesi berikutnya (besok)');
  // Membatalkan video yang sudah diambil sesi membebaskan slotnya.
  const stats = pub._sessionStats(A.id);
  assert.equal([...stats.used.values()][0], 1);
});

test('di luar rentang jam antrean tidak ada yang diunggah', async () => {
  const { pub, mkDiv, mkJob, connect, calls } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  const nowWib = new Date(Date.now() + 7 * 3600e3);
  const h = nowWib.getUTCHours();
  const hh = (n) => String(n).padStart(2, '0');
  // Sesi 2 jam yang dimulai 3 jam lagi (sesi hari berikutnya bila lewat tengah malam).
  const start = (h + 3) % 24;
  if (start + 2 > 23) return; // terlalu dekat tengah malam: lewati agar tes tidak flaky
  A.social.queues = [Q({ start: `${hh(start)}:00`, end: `${hh(start + 2)}:00` })];
  const j = mkJob(A, 'Menunggu sesi');
  pub.onQcReady(j);
  pub.tick();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(j.publish.status, 'queued');
  assert.equal(calls(), 0);
  assert.ok(j.publish.etaAt > Date.now());
});

test('antrean tanggal menampung sebanyak slotnya, lalu terhapus setelah tugasnya selesai', async () => {
  const { pub, mkDiv, mkJob, connect, until } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  A.social.queues = [Q({ id: 'dd22ee', start: '00:00', end: '23:59', repeat: 'date', date: today, slots: 1 })];
  const [j1, j2] = [mkJob(A, '1'), mkJob(A, '2')];
  pub.onQcReady(j1);
  pub.onQcReady(j2);
  assert.equal(j1.publish.queueId, 'dd22ee');
  assert.equal(j2.publish.status, 'held', 'antrean tanggal 1 slot sudah penuh: video kedua menunggu di rak');
  assert.equal(j2.publish.queueId, undefined);
  pub.tick();
  assert.equal(j1.publish.status, 'uploading');
  assert.equal(A.social.queues.length, 1, 'antrean masih ada selama upload berjalan');
  await until(() => j1.publish.status === 'published');
  await until(() => A.social.queues.length === 0); // slot terpakai dan upload beres: antrean terhapus
  assert.equal(j2.publish.status, 'held', 'video di rak tidak diunggah otomatis');
  assert.throws(() => pub.assign(j2.id, 'dd22ee'), /tidak ditemukan/);
});

test('menghapus antrean mengembalikan semua videonya ke rak, tidak diunggah otomatis', async () => {
  const { pub, mkDiv, mkJob, connect, calls } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  A.social.queues = [Q({ id: 'aa11bb', start: '00:00', end: '00:01' }), Q({ id: 'bb22cc', start: '00:00', end: '00:01' })];
  const [a, b, c] = [mkJob(A, 'a'), mkJob(A, 'b'), mkJob(A, 'c')];
  [a, b, c].forEach((j) => pub.onQcReady(j));
  assert.deepEqual([a, b, c].map((j) => j.publish.status), ['queued', 'queued', 'queued']);
  const inFirst = [a, b, c].filter((j) => j.publish.queueId === 'aa11bb');
  const inSecond = [a, b, c].filter((j) => j.publish.queueId === 'bb22cc');
  assert.equal(inFirst.length + inSecond.length, 3);
  pub.removeQueue(A.id, 'aa11bb');
  assert.deepEqual(A.social.queues.map((q) => q.id), ['bb22cc']);
  for (const j of inFirst) assert.equal(j.publish.status, 'held', 'kembali ke rak');
  for (const j of inSecond) assert.equal(j.publish.status, 'queued', 'antrean lain tidak tersentuh');
  pub.removeQueue(A.id, 'bb22cc');
  assert.deepEqual([a, b, c].map((j) => j.publish.status), ['held', 'held', 'held'], 'antrean terakhir dihapus: semua ke rak');
  pub.tick();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls(), 0);
  assert.throws(() => pub.removeQueue(A.id, 'bb22cc'), /tidak ditemukan/);
});

test('hapus lewat saveSocial juga mengembalikan video ke rak', () => {
  const { pub, mkDiv, mkJob } = setup();
  const A = mkDiv('Sains');
  A.social.queues = [Q({ start: '00:00', end: '00:01' })];
  const j = mkJob(A, 'Menunggu');
  pub.onQcReady(j);
  assert.equal(j.publish.status, 'queued');
  pub.saveSocial(A.id, { queues: [] });
  assert.equal(j.publish.status, 'held');
});

test('keluarkan video dari antrean (x) dan masukkan dari rak ke antrean pilihan', () => {
  const { pub, mkDiv, mkJob } = setup();
  const A = mkDiv('Sains');
  A.social.queues = [Q({ id: 'aa11bb', start: '00:00', end: '00:01' }), Q({ id: 'bb22cc', start: '00:00', end: '00:01' })];
  const j = mkJob(A, 'Pindah');
  pub.onQcReady(j);
  const first = j.publish.queueId;
  pub.unqueue(j.id);
  assert.equal(j.publish.status, 'held');
  assert.equal(j.publish.queueId, undefined);
  assert.throws(() => pub.unqueue(j.id), /tidak sedang menunggu/);
  const other = first === 'aa11bb' ? 'bb22cc' : 'aa11bb';
  pub.assign(j.id, other);
  assert.equal(j.publish.status, 'queued');
  assert.equal(j.publish.queueId, other);
  pub.assign(j.id, first); // pindah antrean
  assert.equal(j.publish.queueId, first);
  assert.throws(() => pub.assign(j.id, 'ffffff'), /tidak ditemukan/);
});

test('video baru memilih antrean yang paling cepat mengunggah', () => {
  const { pub, mkDiv, mkJob } = setup();
  const A = mkDiv('Sains');
  // Antrean pertama sudah punya satu video menunggu (1 slot per hari); yang kedua masih kosong.
  A.social.queues = [Q({ id: 'aa11bb', start: '00:00', end: '23:59' }), Q({ id: 'bb22cc', start: '00:00', end: '23:59' })];
  const [x, y] = [mkJob(A, 'x'), mkJob(A, 'y')];
  pub.onQcReady(x);
  pub.onQcReady(y);
  assert.notEqual(x.publish.queueId, y.publish.queueId, 'video kedua tidak menumpuk di antrean yang sama');
});

test('addQueue memeriksa antrean baru saja dan mengisi id', () => {
  const { pub, mkDiv } = setup();
  const A = mkDiv('Sains');
  pub.addQueue(A.id, { start: '12:00', end: '15:00', repeat: 'daily', slots: 2 });
  assert.equal(A.social.queues.length, 1);
  assert.match(A.social.queues[0].id, /^[a-f0-9]{8}$/);
  assert.throws(() => pub.addQueue(A.id, { start: '15:00', end: '12:00', repeat: 'daily', slots: 1 }), /setelah jam mulai/);
  assert.throws(() => pub.addQueue(A.id, { start: '12:00', end: '15:00', repeat: 'date', date: '2020-01-01', slots: 1 }), /sudah lewat/);
  assert.equal(A.social.queues.length, 1);
  pub.addQueue(A.id, { start: '19:00', end: '20:00', repeat: 'weekly', days: [6, 0], slots: 1 });
  assert.deepEqual(A.social.queues[1].days, [0, 6]);
});

test('batal, tahan, dan masukkan lagi ke antrean', async () => {
  const { pub, mkDiv, mkJob, connect, calls } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  A.social.queues = [Q({ start: '00:00', end: '00:01' })];
  const j = mkJob(A, 'Dibatalkan');
  pub.onQcReady(j);
  pub.cancel(j.id);
  assert.equal(j.publish.status, 'cancelled');
  pub.tick();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls(), 0, 'yang dibatalkan tidak diunggah');
  pub.requeue(j.id);
  assert.equal(j.publish.status, 'queued');
  assert.throws(() => pub.requeue(j.id), /tidak bisa dimasukkan/);
});

test('video lama yang menunggu persetujuan ditahan, tidak diunggah otomatis', async () => {
  const { pub, mkDiv, mkJob, connect, store, orch, secrets, calls } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  const j = mkJob(A, 'Lama');
  pub.onQcReady(j);
  Object.assign(j.publish, { status: 'waiting_approval', autoApproveAt: Date.now() - 1000, scheduledAt: 0 });
  const old = mkJob(A, 'Ditolak');
  pub.onQcReady(old);
  old.publish.status = 'rejected';
  delete A.social.tz; // data lama: zona waktu hanya ada di schedule
  delete A.social.queues;
  A.social.schedule = { tz: 'Asia/Makassar', slots: ['12:00'], days: [1], maxPerDay: 1 };
  A.social.mode = 'manual';
  const pub2 = new Publisher({ store, cfg: pub.cfg, orch, secrets, adapters: pub.adapters, autoStart: false });
  assert.equal(j.publish.status, 'held');
  assert.equal(j.publish.autoApproveAt, undefined);
  assert.equal(old.publish.status, 'cancelled');
  assert.equal(A.social.tz, 'Asia/Makassar', 'zona waktu lama dipertahankan');
  assert.deepEqual(A.social.queues, []);
  assert.equal(A.social.schedule, undefined);
  assert.equal(A.social.mode, undefined);
  pub2.tick();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(j.publish.status, 'held');
  assert.equal(calls(), 0);
  pub2.requeue(j.id);
  assert.equal(j.publish.status, 'scheduled', 'dimasukkan lagi tanpa antrean: langsung terbit');
});

test('jeda darurat (semua & divisi) menghentikan upload baru', async () => {
  const { pub, mkDiv, mkJob, connect, calls } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  const j = mkJob(A, 'Jeda');
  pub.setPausedAll(true);
  pub.onQcReady(j);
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
  await until(() => j.publish.targets.youtube.status === 'waiting_account');
  assert.equal(j.publish.targets.youtube.attempts, 0);
});

test('QC "PERLU PERBAIKAN" tidak pernah masuk antrean; QC "SIAP" masuk', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-orch-'));
  const store = new Store(dir);
  let qcText = 'STATUS: PERLU PERBAIKAN\n';
  const outputs = { brainstorm: '01-ide.md', script: '02-script.md', production: 'final.mp4', review: '04-publikasi.md', thumbnail: 'thumbnail-final.jpg' };
  const ran = [];
  const runner = ({ stage, cwd }) => {
    ran.push(stage);
    fs.writeFileSync(path.join(cwd, outputs[stage]), stage === 'review' ? `${qcText}\n## Judul YouTube\nJudul Uji\n` : stage === 'thumbnail' ? JPEG : '# Judul: Judul Uji\n');
    return { promise: Promise.resolve({ cost: 0 }), cancel() {} };
  };
  const cfg = { dataDir: dir, maxTotalConcurrency: 2, lightConcurrency: 1, heavyConcurrency: 1, maxTurns: {}, timeoutsMin: { brainstorm: 1, script: 1, production: 1, review: 1, thumbnail: 1 }, mockSocial: true, maxConcurrentUploads: 1, statsIntervalHours: 6 };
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
    assert.ok(!ran.includes('thumbnail'), 'QC minta perbaikan: tahap Thumbnail dilewati');
    assert.equal(bad.stageIndex, STAGES.length);
    qcText = 'STATUS: SIAP UPLOAD\n';
    const [good] = orch.createJobs(div.id, 'uji', 1);
    await waitDone(good);
    assert.equal(good.qc, 'siap');
    assert.deepEqual(ran.slice(-2), ['review', 'thumbnail'], 'Thumbnail dikerjakan setelah QC');
    assert.ok(fs.existsSync(path.join(good.dir, 'thumbnail-final.jpg')));
    assert.equal(good.publish.status, 'scheduled', 'tanpa antrean langsung terbit');
    assert.equal(good.publish.meta.youtube.title, 'Judul Uji');
    assert.equal(good.publish.metaSource, '04-publikasi.md', 'cadangan dipakai karena publikasi.json tidak ada');

    // Revisi thumbnail saja: QC tidak diulang, jadi hasil QC lama tetap dipakai dan video masuk antrean lagi.
    pub.setPausedAll(true);
    const before = ran.length;
    orch.addDirective(good.id, 'thumbnail', 'ganti warna latar', true);
    assert.equal(good.qc, 'siap', 'QC tidak dibuang oleh revisi thumbnail');
    assert.equal(good.publish, undefined, 'antrean lama dibatalkan dulu');
    await waitDone(good);
    assert.deepEqual(ran.slice(before), ['thumbnail'], 'hanya Thumbnail yang dikerjakan ulang');
    assert.equal(good.qc, 'siap');
    assert.ok(good.publish, 'video masuk meja Sosmed lagi');
    assert.equal(good.publish.meta.youtube.title, 'Judul Uji');

    // Revisi yang mengulang QC tetap membuang hasil QC lama.
    orch._resetFrom(good, STAGES.findIndex((s) => s.id === 'review'));
    assert.equal(good.qc, null);
    await waitDone(good);
    assert.equal(good.qc, 'siap');
  } finally {
    clearInterval(orch._tick);
    clearInterval(orch._flush);
    pub.stop();
    store.flush();
  }
});

test('tahap Thumbnail gagal: video tetap lanjut ke Sosmed, dengan cadangan atau tanpa thumbnail', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-orch-'));
  const store = new Store(dir);
  const outputs = { brainstorm: '01-ide.md', script: '02-script.md', production: 'final.mp4', review: '04-publikasi.md' };
  const runner = ({ stage, cwd }) => {
    if (stage === 'thumbnail') return { promise: Promise.reject(new Error('sesi Claude putus')), cancel() {} };
    fs.writeFileSync(path.join(cwd, outputs[stage]), stage === 'review' ? 'STATUS: SIAP UPLOAD\n\n## Judul YouTube\nJudul Uji\n' : '# Judul: Judul Uji\n');
    return { promise: Promise.resolve({ cost: 0 }), cancel() {} };
  };
  const cfg = { dataDir: dir, maxTotalConcurrency: 2, lightConcurrency: 1, heavyConcurrency: 1, maxTurns: {}, timeoutsMin: {}, mockSocial: true, maxConcurrentUploads: 0, statsIntervalHours: 6 };
  const orch = new Orchestrator(store, cfg, runner);
  orch.makeThumbnail = () => {};
  const pub = new Publisher({ store, cfg, orch, secrets: new Secrets(path.join(dir, 's'), crypto.randomBytes(32)), adapters: { youtube: createMockAdapter({ id: 'youtube' }, { speed: 200, failRate: 0 }) }, autoStart: false });
  const div = orch.createDivision({ name: 'Uji', niche: 'uji', format: '9:16' });
  div.social.targets = ['youtube'];
  try {
    const [job] = orch.createJobs(div.id, 'uji', 1);
    const t0 = Date.now();
    while (job.status !== 'done') {
      if (Date.now() - t0 > 5000) throw new Error(`job macet di status ${job.status}`);
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(job.stages.thumbnail.status, 'done', 'kegagalan Claude tidak menahan job');
    assert.ok(job.publish, 'tetap masuk meja Sosmed');
    assert.ok((job.log || []).some((l) => /Desainer Thumbnail gagal/.test(l.text || l)));
  } finally {
    clearInterval(orch._tick);
    clearInterval(orch._flush);
    pub.stop();
    store.flush();
  }
});

test('thumbnail dari tahap Thumbnail dikirim ke adaptor dan dipasang setelah tayang', async () => {
  const { pub, mkDiv, mkJob, connect, until, store } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  const adapter = pub.adapters.youtube;
  const seen = { publish: null, url: null, thumb: null };
  const realPublish = adapter.publish;
  adapter.publish = (o) => ((seen.publish = o.thumbnailPath), (seen.url = o.thumbnailUrl), realPublish(o));
  pub.cfg.publicUrl = 'https://kantor.contoh.id';
  adapter.setThumbnail = async (o) => ((seen.thumb = o), { ok: true });
  const j = mkJob(A, 'Dengan thumbnail');
  fs.writeFileSync(path.join(j.dir, 'thumbnail-final.jpg'), JPEG);
  const k = mkJob(A, 'Tanpa thumbnail');
  pub.onQcReady(j);
  await until(() => j.publish.status === 'published');
  assert.equal(seen.publish, path.join(j.dir, 'thumbnail-final.jpg'));
  assert.equal(checkCover({ key: pub.secrets.key, path: new URL(seen.url).pathname }), j.id, 'URL sampul untuk Instagram sah dan menunjuk job ini');
  assert.equal(seen.thumb.postId, j.publish.targets.youtube.postId);
  assert.equal(j.publish.targets.youtube.thumbnail.status, 'set');
  seen.publish = 'x';
  seen.thumb = null;
  pub.onQcReady(k);
  await until(() => k.publish.status === 'published');
  assert.equal(seen.publish, null, 'tanpa berkas thumbnail, tidak ada yang dikirim');
  assert.equal(seen.url, null);
  assert.equal(seen.thumb, null);
  assert.equal(k.publish.targets.youtube.thumbnail, undefined);
  void store;
});

test('thumbnail gagal dipasang: video tetap tayang dan kegagalan tercatat', async () => {
  const { pub, mkDiv, mkJob, connect, until } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  pub.adapters.youtube.setThumbnail = async () => {
    throw new Error('YouTube thumbnails.set: 403 forbidden');
  };
  const j = mkJob(A, 'Kanal belum terverifikasi');
  fs.writeFileSync(path.join(j.dir, 'thumbnail-final.jpg'), JPEG);
  pub.onQcReady(j);
  await until(() => j.publish.status === 'published');
  assert.equal(j.publish.targets.youtube.status, 'done');
  assert.equal(j.publish.targets.youtube.thumbnail.status, 'failed');
  assert.match(j.publish.targets.youtube.thumbnail.error, /403/);
});

test('pasang ulang thumbnail: berhasil setelah kanal diverifikasi, dan menolak keadaan yang tidak bisa', async () => {
  const { pub, mkDiv, mkJob, connect, until } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  let allowed = false;
  const asked = [];
  pub.adapters.youtube.setThumbnail = async (o) => {
    asked.push(o.postId);
    if (!allowed) throw new Error('YouTube thumbnails.set: 403 forbidden');
    return { ok: true };
  };
  const j = mkJob(A, 'Sebelum verifikasi');
  fs.writeFileSync(path.join(j.dir, 'thumbnail-final.jpg'), JPEG);
  pub.onQcReady(j);
  await until(() => j.publish.status === 'published');
  const t = j.publish.targets.youtube;
  assert.equal(t.thumbnail.status, 'failed');

  allowed = true;
  await pub.reapplyThumbnail(j.id, 'youtube');
  assert.equal(t.thumbnail.status, 'set');
  assert.deepEqual(asked, [t.postId, t.postId], 'dikirim ke postingan yang sama, tanpa unggah ulang video');
  assert.equal(t.status, 'done');

  // Gagal lagi tidak melempar: alasannya tercatat di kanal itu.
  allowed = false;
  await pub.reapplyThumbnail(j.id, 'youtube');
  assert.equal(t.thumbnail.status, 'failed');

  await assert.rejects(pub.reapplyThumbnail(j.id, 'tiktok'), (e) => e.status === 409);
  fs.unlinkSync(path.join(j.dir, 'thumbnail-final.jpg'));
  await assert.rejects(pub.reapplyThumbnail(j.id, 'youtube'), (e) => e.status === 409 && /thumbnail-final\.jpg/.test(e.message));

  const k = mkJob(A, 'Belum tayang');
  fs.writeFileSync(path.join(k.dir, 'thumbnail-final.jpg'), JPEG);
  pub.enqueue(k.id);
  k.publish.targets.youtube.status = 'pending';
  await assert.rejects(pub.reapplyThumbnail(k.id, 'youtube'), (e) => e.status === 409 && /belum tayang/.test(e.message));
});

test('pasang ulang thumbnail ditolak bila akun yang terhubung bukan tempat video tayang', async () => {
  const { pub, mkDiv, mkJob, connect, until, secrets } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  const j = mkJob(A, 'Pindah akun');
  fs.writeFileSync(path.join(j.dir, 'thumbnail-final.jpg'), JPEG);
  pub.onQcReady(j);
  await until(() => j.publish.status === 'published');
  const other = await pub.adapters.youtube.exchangeCode({ code: 'mock-lain' });
  secrets.save(A.id, 'youtube', other);
  await assert.rejects(pub.reapplyThumbnail(j.id, 'youtube'), (e) => e.status === 409 && /bukan tempat video ini tayang/.test(e.message));
});

test('catatan sosmed: statistik yang hilang berturut-turut dicatat di video, lalu hilang saat pulih', async () => {
  const { pub, mkDiv, mkJob, connect, until } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  const j = mkJob(A, 'Statistik bermasalah');
  pub.onQcReady(j);
  await until(() => j.publish.status === 'published');
  const t = j.publish.targets.youtube;
  let mode = 'missing';
  pub.adapters.youtube.fetchStats = async ({ postIds }) => {
    if (mode === 'error') throw Object.assign(new Error('YouTube videos.list: 500 backendError'), { retryable: true });
    if (mode === 'missing') return {};
    return Object.fromEntries(postIds.map((id) => [id, { views: 5, likes: 1, comments: 0 }]));
  };
  await pub.statsTick(true);
  assert.equal(t.notes, undefined, 'gagal sekali belum dicatat');
  await pub.statsTick(true);
  assert.match(t.notes.stats.text, /tidak bisa diambil/);
  mode = 'error';
  await pub.statsTick(true);
  assert.match(t.notes.stats.text, /500 backendError/, 'pesan dari platform ikut ditampilkan');
  mode = 'ok';
  await pub.statsTick(true);
  assert.equal(t.notes, undefined, 'catatan dihapus begitu statistik kembali');
  assert.equal(j.publish.stats.youtube.views, 5);
  assert.equal(publicPublish(j.publish).targets.youtube.statsMiss, undefined, 'penghitung internal tidak dikirim ke UI');
});

test('catatan sosmed: peringatan dari adaptor saat tayang disimpan di kanal itu, dan hilang saat diunggah ulang', async () => {
  const { pub, mkDiv, mkJob, connect, until } = setup();
  const A = mkDiv('Sains');
  await connect(A);
  const adapter = pub.adapters.youtube;
  const realPublish = adapter.publish;
  adapter.publish = async (o) => ({ ...(await realPublish(o)), warnings: ['Tautan postingan tidak didapat.'] });
  const j = mkJob(A, 'Dengan peringatan');
  pub.onQcReady(j);
  await until(() => j.publish.status === 'published');
  const t = j.publish.targets.youtube;
  assert.equal(t.status, 'done', 'peringatan tidak menghalangi tayang');
  assert.equal(t.notes.publish.text, 'Tautan postingan tidak didapat.');
  assert.ok((j.log || []).some((l) => /Catatan dari YouTube/.test(l.text)));
  t.status = 'withdrawn';
  j.publish.status = 'withdrawn';
  adapter.publish = realPublish;
  pub.republish(j.id, ['youtube']);
  assert.equal(t.notes, undefined);
});

test('video yang sudah selesai bisa dikirim ke meja Sosmed sekali saja', () => {
  const { pub, mkDiv, mkJob } = setup();
  const A = mkDiv('Sains');
  const j = mkJob(A, 'Video lama');
  pub.enqueue(j.id);
  assert.equal(j.publish.status, 'scheduled');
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

// ---------- TikTok: draf, statistik, kuota ----------
function withTiktok(adapterResult) {
  const env = setup();
  const tt = createMockAdapter({ id: 'tiktok' }, { speed: 200, failRate: 0 });
  tt.publish = async () => adapterResult;
  env.pub.adapters.tiktok = tt;
  const div = env.mkDiv('Tarian');
  div.social.targets = ['tiktok'];
  div.social.accounts.tiktok = { connected: true, accountId: 'OPEN1', name: '@tarian' };
  env.secrets.save(div.id, 'tiktok', { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600e3, account: { id: 'OPEN1', name: '@tarian' } });
  const job = env.mkJob(div, 'Judul uji');
  fs.writeFileSync(path.join(job.dir, 'publikasi.json'), JSON.stringify({ tiktok: { caption: 'Halo #tiktok' } }));
  return { ...env, div, job };
}

test('TikTok mode draf: target selesai sebagai draf, tanpa statistik dan tanpa tautan', async () => {
  const { pub, job, div, until } = withTiktok({ postId: 'v_inbox_file~v2-1.1', url: null, draft: true, noStats: true });
  pub.onQcReady(job);
  await until(() => job.publish.targets.tiktok.status === 'done');
  const t = job.publish.targets.tiktok;
  assert.equal(t.draft, true);
  assert.equal(t.noStats, true);
  assert.equal(t.url, null);
  assert.equal(job.publish.stats.tiktok, undefined, 'draf belum punya statistik');
  assert.equal(job.activity, 'Selesai, terkirim ke draf');
  assert.ok(job.log.some((l) => /draf TikTok/.test(l.text)));
  assert.equal(div.social.accounts.tiktok.quota.uploads, 1);
});

test('TikTok: video privat (tanpa ID publik) tayang tanpa tautan dan tidak ikut penarikan statistik', async () => {
  const { pub, job, until } = withTiktok({ postId: 'v_pub_file~v2-1.2', url: null, noStats: true });
  pub.onQcReady(job);
  await until(() => job.publish.targets.tiktok.status === 'done');
  const t = job.publish.targets.tiktok;
  assert.ok(!t.draft && t.noStats);
  assert.equal(job.activity, 'Selesai, sudah tayang');
  let asked = 0;
  pub.adapters.tiktok.fetchStats = async () => (asked++, {});
  await pub.statsTick(true);
  assert.equal(asked, 0, 'publish_id bukan ID video: jangan ditanyakan ke video.query');
});

test('TikTok: kuota harian dihitung per hari UTC, YouTube per hari Pasifik', () => {
  const { pub, div } = withTiktok({});
  pub._countQuota(div, 'tiktok');
  pub._countQuota(div, 'youtube');
  assert.equal(div.social.accounts.tiktok.quota.day, new Date().toISOString().slice(0, 10));
  assert.equal(div.social.accounts.youtube.quota.day, new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }));
});

test('pengaturan default: TikTok memakai mode draf dan privasi "Hanya saya"', () => {
  const div = { id: 'd', name: 'x', format: '9:16' };
  const s = ensureSocial(div);
  assert.equal(s.tiktokMode, 'inbox');
  assert.equal(s.visibility.tiktok, 'SELF_ONLY');
  assert.equal(s.visibility.youtube, 'public');
  div.social.tiktokMode = 'direct';
  assert.equal(ensureSocial(div).tiktokMode, 'direct', 'pilihan divisi dipertahankan');
});

// ---------- tarik dari penayangan ----------
async function liveOnTwo() {
  const env = setup();
  const tt = createMockAdapter({ id: 'tiktok' }, { speed: 200, failRate: 0 }); // tanpa remove: TikTok tidak punya API hapus
  delete tt.remove;
  env.pub.adapters.tiktok = tt;
  const removed = [];
  const yt = env.pub.adapters.youtube;
  yt.remove = async ({ postId }) => (removed.push(postId), { ok: true });
  const div = env.mkDiv('Tarik');
  div.social.targets = ['youtube', 'tiktok'];
  await env.connect(div);
  div.social.accounts.tiktok = { connected: true, accountId: 'T1', name: '@t' };
  env.secrets.save(div.id, 'tiktok', { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600e3, account: { id: 'T1', name: '@t' } });
  const job = env.mkJob(div, 'Judul tarik');
  fs.writeFileSync(path.join(job.dir, 'publikasi.json'), JSON.stringify({ youtube: { title: 'Judul tarik', description: 'd' }, tiktok: { caption: 'c' } }));
  env.pub.onQcReady(job);
  await env.until(() => job.publish.status === 'published');
  return { ...env, div, job, removed, yt };
}

test('tarik satu kanal: kanal lain tetap tayang dan status tetap tayang', async () => {
  const { pub, job, removed } = await liveOnTwo();
  const ytId = job.publish.targets.youtube.postId;
  const r = await pub.withdraw(job.id, ['youtube']);
  assert.equal(r.results.youtube.ok, true);
  assert.equal(r.results.youtube.manual, false);
  assert.deepEqual(removed, [ytId], 'YouTube dihapus lewat API');
  assert.equal(job.publish.targets.youtube.status, 'withdrawn');
  assert.equal(job.publish.targets.tiktok.status, 'done');
  assert.equal(job.publish.status, 'published');
});

test('tarik semua kanal: video kembali ke rak berstatus ditarik, kanal tanpa API hanya ditandai', async () => {
  const { pub, job, removed, calls } = await liveOnTwo();
  const before = calls();
  const r = await pub.withdraw(job.id, 'all');
  assert.equal(r.results.tiktok.manual, true, 'TikTok tidak punya API hapus');
  assert.equal(removed.length, 1, 'hanya YouTube yang dihapus lewat API');
  assert.equal(job.publish.status, 'withdrawn');
  assert.equal(job.activity, 'Ditarik dari penayangan, ada di rak');
  assert.ok(job.publish.withdrawnAt > 0);
  assert.ok(pub.shelf(job.divisionId).some((i) => i.id === job.id && i.status === 'withdrawn'), 'tetap tampil di rak');
  // Tidak pernah naik lagi dengan sendirinya: penjadwal dan QC ulang tidak menyentuhnya.
  for (let i = 0; i < 5; i++) pub.tick();
  pub.onQcReady(job);
  await new Promise((r2) => setTimeout(r2, 100));
  assert.equal(job.publish.status, 'withdrawn');
  assert.equal(calls(), before, 'tidak ada unggahan baru');
});

test('tarik dari penayangan ditolak untuk kanal yang tidak tayang atau video yang belum tayang', async () => {
  const { pub, job, mkJob, div } = await liveOnTwo();
  await assert.rejects(pub.withdraw(job.id, ['instagram']), /bukan kanal tempat video ini tayang/);
  await assert.rejects(pub.withdraw(job.id, []), /Pilih kanal/);
  const other = mkJob(div, 'Belum tayang');
  other.publish = { status: 'held', targets: { youtube: { status: 'pending' } }, stats: {}, meta: {} };
  await assert.rejects(pub.withdraw(other.id, 'all'), /tidak sedang tayang/);
});

test('tarik gagal di platform: kanal tidak ditandai ditarik dan pesan kesalahan dicatat', async () => {
  const { pub, job, yt } = await liveOnTwo();
  yt.remove = async () => {
    throw Object.assign(new Error('Izin akun YouTube belum mencakup penghapusan video.'), { status: 403, auth: true });
  };
  const r = await pub.withdraw(job.id, ['youtube']);
  assert.equal(r.results.youtube.ok, false);
  assert.match(r.results.youtube.error, /Izin akun YouTube/);
  assert.equal(job.publish.targets.youtube.status, 'done', 'masih tayang');
  assert.equal(job.publish.status, 'published');
});

test('video yang sudah tidak ada di platform (404) tetap dianggap ditarik', async () => {
  const { pub, job, yt } = await liveOnTwo();
  yt.remove = async () => {
    throw Object.assign(new Error('tidak ditemukan'), { status: 404 });
  };
  const r = await pub.withdraw(job.id, ['youtube']);
  assert.equal(r.results.youtube.ok, true);
  assert.equal(job.publish.targets.youtube.status, 'withdrawn');
});

test('unggah ulang hanya manual, membuat postingan baru, dan statistik lama dibuang', async () => {
  const { pub, job, until, calls } = await liveOnTwo();
  const oldId = job.publish.targets.youtube.postId;
  await pub.withdraw(job.id, 'all');
  await assert.rejects(Promise.resolve().then(() => pub.republish(job.id, ['instagram'])), /tidak dalam keadaan ditarik/);
  const before = calls();
  pub.republish(job.id, ['youtube']);
  assert.equal(job.publish.status, 'scheduled');
  assert.equal(job.publish.stats.youtube, undefined);
  await until(() => job.publish.targets.youtube.status === 'done');
  assert.equal(calls(), before + 1, 'hanya kanal yang dipilih diunggah');
  assert.notEqual(job.publish.targets.youtube.postId, oldId);
  assert.equal(job.publish.targets.tiktok.status, 'withdrawn', 'kanal lain tetap ditarik');
  assert.equal(job.publish.status, 'published', 'kanal yang ditarik tidak dihitung; YouTube tayang lagi');
});
