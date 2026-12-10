'use strict';
// Terbitkan video yang sudah tayang ke kanal yang baru ditambahkan (lib/distribution.js + Publisher.extend).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const EventEmitter = require('events');

const { hasLive, missingPlatforms, extendIssue, dropPending, aggregateStatus, deriveMeta } = require('../lib/distribution');
const { Publisher, ensureSocial } = require('../lib/publisher');
const { Secrets } = require('../lib/secrets');
const { createMockAdapter } = require('../lib/social/mock');
const Store = require('../lib/store');
const { Orchestrator, STAGES } = require('../lib/orchestrator');

const done = (o = {}) => ({ status: 'done', postId: 'p1', url: 'https://x/1', publishedAt: 1000, ...o });
const pend = (o = {}) => ({ status: 'pending', attempts: 0, nextTryAt: 0, uploadSession: null, postId: null, ...o });

// ---------- fungsi murni ----------
test('hasLive dan missingPlatforms', () => {
  assert.equal(hasLive({ targets: { youtube: done() } }), true);
  assert.equal(hasLive({ targets: { youtube: pend() } }), false);
  assert.equal(hasLive(undefined), false);
  const div = { social: { targets: ['youtube', 'tiktok', 'instagram'] } };
  const job = { publish: { targets: { youtube: done() } } };
  assert.deepEqual(missingPlatforms(job, div, { youtube: {}, tiktok: {} }), ['tiktok'], 'instagram belum punya adaptor');
});

test('extendIssue: kondisi yang boleh dan yang ditolak', () => {
  const mk = (status, targets, o = {}) => ({ status: 'done', qc: 'siap', publish: { status, targets }, ...o });
  assert.equal(extendIssue(mk('published', { youtube: done() }), 'tiktok'), null);
  assert.equal(extendIssue(mk('partial', { youtube: done(), instagram: { status: 'failed' } }), 'tiktok'), null);
  assert.equal(extendIssue(mk('queued', { youtube: pend() }), 'tiktok'), null, 'belum tayang di mana pun: target ditambah di tempat');
  assert.equal(extendIssue(mk('held', { youtube: pend() }), 'tiktok'), null);
  assert.match(extendIssue(mk('queued', { youtube: done(), instagram: pend() }), 'tiktok'), /menunggu giliran/);
  assert.match(extendIssue(mk('withdrawn', { youtube: { status: 'withdrawn' } }), 'tiktok'), /Unggah ulang/);
  assert.match(extendIssue(mk('uploading', { youtube: { status: 'uploading' } }), 'tiktok'), /sedang diunggah/);
  assert.match(extendIssue(mk('published', { youtube: done(), tiktok: done() }), 'tiktok'), /sudah punya kanal/);
  assert.match(extendIssue(mk('published', { youtube: done() }, { qc: 'perbaikan' }), 'tiktok'), /QC/);
  assert.match(extendIssue(mk('published', { youtube: done() }, { status: 'running' }), 'tiktok'), /diproses/);
  assert.match(extendIssue({ status: 'done', qc: 'siap' }, 'tiktok'), /belum masuk meja Sosmed/);
});

test('dropPending membuang kanal yang belum tayang, kecuali yang sudah punya sesi upload', () => {
  const pub = {
    targets: { youtube: done(), tiktok: pend(), instagram: pend({ uploadSession: 'sesi-1' }), facebook: { status: 'withdrawn' } },
    meta: { youtube: { title: 'a' }, tiktok: { caption: 'b' }, instagram: { caption: 'c' } },
  };
  assert.equal(dropPending(pub), 2);
  assert.deepEqual(Object.keys(pub.targets).sort(), ['facebook', 'instagram', 'youtube']);
  assert.equal(pub.targets.youtube.postId, 'p1', 'yang tayang tidak disentuh');
  assert.equal(pub.targets.instagram.status, 'failed', 'sesi upload dijaga supaya Coba ulang melanjutkan');
  assert.equal(pub.targets.instagram.uploadSession, 'sesi-1');
  assert.equal(pub.meta.tiktok, undefined);
  assert.ok(pub.meta.youtube && pub.meta.instagram);
});

test('aggregateStatus: video yang menunggu antrean tidak otomatis jadi scheduled', () => {
  const pub = { status: 'queued', backfill: true, targets: { youtube: done(), tiktok: pend() } };
  assert.equal(aggregateStatus(pub), 'queued');
  assert.equal(pub.backfill, true);
  pub.targets.tiktok = done({ publishedAt: 2000 });
  assert.equal(aggregateStatus(pub), 'published');
  assert.equal(pub.publishedAt, 2000);
  assert.equal(pub.backfill, undefined, 'tanda susulan dihapus setelah tayang');
  pub.targets.tiktok = { status: 'failed' };
  assert.equal(aggregateStatus(pub), 'partial');
  const sched = { status: 'scheduled', targets: { youtube: pend() } };
  assert.equal(aggregateStatus(sched), 'scheduled');
  assert.equal(aggregateStatus({ status: 'published', targets: { youtube: { status: 'withdrawn' } } }), 'withdrawn');
});

test('deriveMeta: YouTube ke caption, caption ke YouTube', () => {
  const job = { title: 'Kenapa langit biru' };
  const pubYt = {
    targets: { youtube: done() },
    meta: { youtube: { title: 'Kenapa langit biru?', description: 'Paragraf pertama.\n\nParagraf kedua.\n\n#shorts', tags: ['sains anak', 'langit', 'fisika', 'cahaya', 'warna', 'ketujuh'] } },
  };
  const cap = deriveMeta('tiktok', pubYt, job).caption;
  assert.ok(cap.startsWith('Kenapa langit biru?'));
  assert.ok(cap.includes('Paragraf pertama.') && !cap.includes('Paragraf kedua'));
  assert.ok(cap.includes('#sainsanak #langit #fisika #cahaya #warna') && !cap.includes('ketujuh'), 'maksimal 5 tag, spasi dibuang');

  const pubTt = { targets: { tiktok: done() }, meta: { tiktok: { caption: 'Seru <banget> #sains #anak' } } };
  const yt = deriveMeta('youtube', pubTt, job);
  assert.equal(yt.title, 'Kenapa langit biru');
  assert.ok(!/[<>]/.test(yt.description), 'YouTube menolak < dan >');
  assert.deepEqual(yt.tags, ['sains', 'anak']);
  assert.deepEqual(deriveMeta('instagram', pubTt, job), { caption: 'Seru <banget> #sains #anak' }, 'caption ke caption disalin apa adanya');
  assert.equal(deriveMeta('tiktok', { targets: { youtube: pend() }, meta: {} }, job), null, 'tanpa bahan tidak ada sumber');
  const waiting = { targets: { youtube: pend() }, meta: { youtube: { title: 'Belum tayang', description: 'Isi.', tags: [] } } };
  assert.ok(deriveMeta('tiktok', waiting, job).caption.startsWith('Belum tayang'), 'video yang belum tayang memakai bahan kanal yang menunggu');
});

// ---------- terpadu dengan Publisher ----------
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-ext-'));
  const store = new Store(dir);
  const orch = new EventEmitter();
  orch.running = new Map();
  orch.log = (job, text) => (job.log = job.log || []).push({ t: Date.now(), text });
  orch.changed = () => {};
  const secrets = new Secrets(path.join(dir, 'secrets'), crypto.randomBytes(32));
  const adapters = {};
  const calls = { youtube: 0, tiktok: 0 };
  for (const id of ['youtube', 'tiktok']) {
    const a = createMockAdapter({ id }, { speed: 200, failRate: 0 });
    const real = a.publish;
    a.publish = (o) => (calls[id]++, real(o));
    adapters[id] = a;
  }
  adapters.youtube.remove = async () => ({ ok: true });
  const cfg = { mockSocial: true, mockSpeed: 200, maxConcurrentUploads: 0, statsIntervalHours: 6 };
  const pub = new Publisher({ store, cfg, orch, secrets, adapters, autoStart: false });
  const mkDiv = (name) => {
    const div = { id: crypto.randomBytes(6).toString('hex'), name, format: '9:16' };
    ensureSocial(div);
    div.social.targets = ['youtube'];
    store.data.divisions.push(div);
    return div;
  };
  // `extra`: bagian platform tambahan di publikasi.json (video yang lolos QC setelah kanal baru terhubung punya bagian itu).
  const mkJob = (div, title, extra = {}) => {
    const id = crypto.randomBytes(6).toString('hex');
    const jdir = path.join(dir, 'jobs', id);
    fs.mkdirSync(jdir, { recursive: true });
    fs.writeFileSync(path.join(jdir, 'final.mp4'), Buffer.alloc(1024, 1));
    fs.writeFileSync(path.join(jdir, 'publikasi.json'), JSON.stringify({ youtube: { title, description: `Deskripsi ${title}.\n\nLanjutan.`, tags: ['a', 'b'] }, ...extra }));
    const job = { id, divisionId: div.id, title, status: 'done', qc: 'siap', dir: jdir, createdAt: Date.now(), files: [] };
    store.data.jobs.push(job);
    return job;
  };
  const connect = async (div, platform) => {
    const tokens = await adapters[platform].exchangeCode({ code: 'mock-x' });
    secrets.save(div.id, platform, tokens);
    div.social.accounts[platform] = { connected: true, accountId: tokens.account.id, name: tokens.account.name };
    if (!div.social.targets.includes(platform)) div.social.targets.push(platform);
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
  return { dir, store, orch, pub, secrets, adapters, calls, mkDiv, mkJob, connect, until };
}

const clone = (o) => JSON.parse(JSON.stringify(o));
const ALWAYS = { id: 'aa11bb', start: '00:00', end: '23:59', repeat: 'daily', date: null, slots: 1 };

// Divisi dengan satu video yang sudah tayang di YouTube; TikTok baru dihubungkan sesudahnya.
async function liveOnYoutube() {
  const env = setup();
  const div = env.mkDiv('Susul');
  await env.connect(div, 'youtube');
  const job = env.mkJob(div, 'Judul susul');
  env.pub.onQcReady(job);
  await env.until(() => job.publish.status === 'published');
  await env.connect(div, 'tiktok'); // sosmed B baru
  return { ...env, div, job };
}

test('tambah kanal sekarang: hanya kanal baru yang diunggah, kanal lama tidak berubah sedikit pun', async () => {
  const { pub, div, job, calls, until } = await liveOnYoutube();
  const before = clone(job.publish.targets.youtube);
  const statsBefore = clone(job.publish.stats.youtube);
  assert.equal(calls.youtube, 1);
  const r = pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id], mode: 'now' });
  assert.deepEqual(r.results[job.id], { ok: true });
  assert.equal(job.publish.status, 'scheduled');
  assert.ok(job.publish.meta.tiktok.caption.includes('Judul susul'), 'caption diturunkan dari YouTube');
  await until(() => job.publish.status === 'published');
  assert.equal(calls.tiktok, 1);
  assert.equal(calls.youtube, 1, 'YouTube tidak diunggah lagi');
  assert.deepEqual(job.publish.targets.youtube, before);
  assert.deepEqual(job.publish.stats.youtube, statsBefore);
  assert.equal(job.publish.targets.tiktok.status, 'done');
  assert.equal(job.publish.backfill, undefined);
});

test('tambah kanal lewat antrean: video baru didahulukan, video lama mengisi slot sisa', async () => {
  const { pub, div, job, mkJob, calls, until } = await liveOnYoutube();
  div.social.queues = [{ ...ALWAYS }];
  pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id], mode: 'queue', queueId: 'aa11bb' });
  assert.equal(job.publish.status, 'queued');
  assert.equal(job.publish.queueId, 'aa11bb');
  assert.equal(job.publish.backfill, true);
  // Video baru lolos QC sesudahnya, walau masuk antrean lebih belakangan ia yang diambil sesi lebih dulu.
  const fresh = mkJob(div, 'Video baru', { tiktok: { caption: 'Caption video baru' } });
  pub.onQcReady(fresh);
  fresh.publish.queuedAt = job.publish.queuedAt + 5;
  pub.tick();
  assert.equal(fresh.publish.status, 'uploading', 'video baru didahulukan');
  assert.equal(job.publish.status, 'queued', 'susulan menunggu slot sisa');
  await until(() => fresh.publish.status === 'published');
  assert.equal(job.publish.status, 'queued', 'slot sesi hari ini sudah terpakai');
  assert.equal(calls.tiktok, 1, 'hanya video baru yang naik ke TikTok');
});

test('video susulan naik saat slot kosong', async () => {
  const { pub, div, job, calls, until } = await liveOnYoutube();
  div.social.queues = [{ ...ALWAYS }];
  pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id], mode: 'queue', queueId: 'aa11bb' });
  await until(() => job.publish.status === 'published');
  assert.equal(calls.tiktok, 1);
  assert.equal(job.publish.targets.tiktok.status, 'done');
});

test('batal, keluar antrean, dan hapus antrean mengembalikan video ke tayang, kanal lama utuh', async () => {
  for (const undo of ['cancel', 'unqueue', 'removeQueue']) {
    const { pub, div, job } = await liveOnYoutube();
    div.social.queues = [{ ...ALWAYS }];
    pub.setPausedAll(true); // supaya tidak keburu naik
    const before = clone(job.publish.targets.youtube);
    pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id], mode: 'queue', queueId: 'aa11bb' });
    assert.equal(job.publish.status, 'queued', undo);
    if (undo === 'removeQueue') pub.removeQueue(div.id, 'aa11bb');
    else pub[undo](job.id);
    assert.equal(job.publish.status, 'published', `${undo}: tidak jadi "dibatalkan" atau "di rak"`);
    assert.deepEqual(job.publish.targets.youtube, before, undo);
    assert.equal(job.publish.targets.tiktok, undefined, undo);
    assert.equal(job.publish.meta.tiktok, undefined, undo);
    assert.equal(job.publish.queueId, undefined, undo);
    assert.ok(pub.shelf(div.id).some((i) => i.id === job.id), `${undo}: tetap di rak`);
    // Kanal bisa ditawarkan lagi.
    const again = pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id], mode: 'now' });
    assert.equal(again.results[job.id].ok, true, undo);
  }
});

test('QC ulang dan revisi saat kanal baru mengantre: kanal lama tidak hilang dan tidak terunggah dua kali', async () => {
  const { pub, div, job, calls } = await liveOnYoutube();
  div.social.queues = [{ ...ALWAYS }];
  pub.setPausedAll(true);
  pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id], mode: 'queue', queueId: 'aa11bb' });
  const ref = job.publish;
  const ytId = job.publish.targets.youtube.postId;

  pub.onQcReady(job); // QC ulang
  assert.equal(job.publish, ref, 'publish tidak ditimpa');
  assert.equal(job.publish.targets.tiktok.status, 'pending', 'kanal baru tetap menunggu');

  // Revisi: Orchestrator._resetFrom dijalankan dengan pengganti ringan.
  const fake = { log() {}, refreshFiles() {}, changed() {}, tick() {} };
  job.stages = {};
  Orchestrator.prototype._resetFrom.call(fake, job, 1);
  assert.ok(job.publish, 'job.publish tidak dibuang');
  assert.equal(job.publish.targets.youtube.postId, ytId);
  assert.equal(job.publish.targets.tiktok, undefined, 'hanya kanal yang belum tayang dibatalkan');
  assert.equal(job.publish.status, 'published');
  assert.equal(calls.youtube, 1);
  assert.ok(STAGES.length > 1);
  pub.setPausedAll(false);
  for (let i = 0; i < 3; i++) pub.tick();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls.youtube, 1, 'tidak ada unggahan ke YouTube lagi');
  assert.equal(calls.tiktok, 0);
});

test('tarik semua kanal saat kanal baru mengantre: kanal baru ikut dibatalkan, tidak naik sendiri', async () => {
  const { pub, div, job, calls } = await liveOnYoutube();
  div.social.queues = [{ ...ALWAYS }];
  pub.setPausedAll(true);
  pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id], mode: 'queue', queueId: 'aa11bb' });
  const r = await pub.withdraw(job.id, ['youtube']);
  assert.equal(r.results.youtube.ok, true);
  assert.equal(job.publish.targets.youtube.status, 'withdrawn');
  assert.equal(job.publish.targets.tiktok, undefined, 'tidak ada yang tayang lagi: kanal baru ikut dibatalkan');
  assert.equal(job.publish.status, 'withdrawn');
  pub.setPausedAll(false);
  for (let i = 0; i < 3; i++) pub.tick();
  await new Promise((r2) => setTimeout(r2, 50));
  assert.equal(calls.tiktok, 0);
});

test('tarik satu dari dua kanal tayang saat kanal ketiga mengantre: tetap menunggu di antrean', async () => {
  const { pub, div, job } = await liveOnYoutube();
  // TikTok tayang juga, lalu satu kanal lagi (disimulasikan lewat target pending) menunggu di antrean.
  job.publish.targets.tiktok = done({ postId: 'tt1' });
  job.publish.targets.instagram = pend();
  job.publish.status = 'queued';
  job.publish.queueId = 'aa11bb';
  div.social.queues = [{ ...ALWAYS }];
  pub.setPausedAll(true);
  await pub.withdraw(job.id, ['youtube']);
  assert.equal(job.publish.status, 'queued', 'tidak otomatis jadi scheduled');
  assert.equal(job.publish.targets.instagram.status, 'pending');
});

test('caption: kanal yang tayang terkunci, kanal baru yang menunggu masih bisa diedit', async () => {
  const { pub, div, job } = await liveOnYoutube();
  pub.setPausedAll(true);
  div.social.queues = [{ ...ALWAYS }];
  pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id], mode: 'queue', queueId: 'aa11bb' });
  assert.throws(() => pub.updateMeta(job.id, 'youtube', { title: 'Ganti' }), /setelah upload dimulai/);
  pub.updateMeta(job.id, 'tiktok', { caption: 'Caption TikTok baru' });
  assert.equal(job.publish.meta.tiktok.caption, 'Caption TikTok baru');
});

test('caption kanal baru memakai bagiannya di publikasi.json bila ada', async () => {
  const { pub, div, job } = await liveOnYoutube();
  fs.writeFileSync(path.join(job.dir, 'publikasi.json'), JSON.stringify({ youtube: { title: 'Judul susul', description: 'd' }, tiktok: { caption: 'Caption khusus TikTok' } }));
  pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id], mode: 'now' });
  assert.ok(job.publish.meta.tiktok.caption.startsWith('Caption khusus TikTok'));
});

test('restart di tengah unggahan kanal baru: batal lalu Coba ulang melanjutkan sesi yang sama, tanpa video ganda', async () => {
  const { pub, div, job, calls, until } = await liveOnYoutube();
  div.social.queues = [{ ...ALWAYS }];
  pub.setPausedAll(true);
  pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id], mode: 'queue', queueId: 'aa11bb' });
  job.publish.targets.tiktok.uploadSession = 'mock-session:6'; // unggahan sudah separuh jalan sebelum server mati
  pub.cancel(job.id);
  assert.equal(job.publish.status, 'partial');
  assert.equal(job.publish.targets.tiktok.status, 'failed');
  assert.equal(job.publish.targets.tiktok.uploadSession, 'mock-session:6', 'sesi dijaga');
  pub.setPausedAll(false);
  pub.retry(job.id, 'tiktok');
  await until(() => job.publish.status === 'published');
  assert.equal(calls.tiktok, 1);
  assert.equal(calls.youtube, 1);
});

test('penolakan: akun belum terhubung, platform bukan tujuan, banyak video untuk "sekarang", tanpa antrean', async () => {
  const { pub, div, job, mkJob } = await liveOnYoutube();
  div.social.accounts.tiktok = { connected: false };
  assert.throws(() => pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id], mode: 'now' }), /belum dihubungkan/);
  div.social.accounts.tiktok = { connected: true, accountId: 'T1', name: '@t' };
  div.social.targets = ['youtube'];
  assert.throws(() => pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id], mode: 'now' }), /bukan platform tujuan/);
  div.social.targets = ['youtube', 'tiktok'];
  const other = mkJob(div, 'Lain');
  other.publish = { status: 'published', targets: { youtube: done({ postId: 'p2' }) }, stats: {}, meta: { youtube: { title: 'Lain', description: 'x' } } };
  assert.throws(() => pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id, other.id], mode: 'now' }), /hanya untuk satu video/);
  assert.throws(() => pub.extend(div.id, { platform: 'tiktok', jobIds: [] }), /Pilih video/);
  assert.throws(() => pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id], mode: 'queue', queueId: 'tidakada' }), /Antrean tidak ditemukan/);
  const r = pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id, other.id], mode: 'queue' });
  assert.match(r.results[job.id].error, /Pilih antrean/, 'divisi tanpa antrean');
  assert.equal(job.publish.targets.tiktok, undefined, 'penolakan tidak mengubah apa pun');
  assert.equal(r.jobs.length, 0);
  // Video yang ditarik, QC perbaikan, atau bukan video divisi ini ditolak per video.
  other.publish = { status: 'withdrawn', targets: { youtube: { status: 'withdrawn' } }, stats: {}, meta: {} };
  const bad = mkJob(div, 'QC buruk');
  bad.qc = 'perbaikan';
  bad.publish = { status: 'published', targets: { youtube: done() }, stats: {}, meta: { youtube: { title: 'x' } } };
  div.social.queues = [{ ...ALWAYS }];
  const r2 = pub.extend(div.id, { platform: 'tiktok', jobIds: [other.id, bad.id, 'bukanvideo'], mode: 'queue', queueId: 'aa11bb' });
  assert.match(r2.results[other.id].error, /ditarik/);
  assert.match(r2.results[bad.id].error, /QC/);
  assert.match(r2.results.bukanvideo.error, /tidak ditemukan/);
});

test('video yang belum tayang tetap di tempatnya: kanal baru ditambahkan dan terbit bersama', async () => {
  const env = setup();
  const div = env.mkDiv('Belum tayang');
  await env.connect(div, 'youtube');
  div.social.queues = [{ ...ALWAYS }];
  env.pub.setPausedAll(true);
  const job = env.mkJob(div, 'Masih antre');
  env.pub.onQcReady(job);
  assert.equal(job.publish.status, 'queued');
  await env.connect(div, 'tiktok');
  const r = env.pub.extend(div.id, { platform: 'tiktok', jobIds: [job.id], mode: 'queue', queueId: 'aa11bb' });
  assert.equal(r.results[job.id].ok, true);
  assert.equal(job.publish.status, 'queued', 'posisi antrean tidak berubah');
  assert.equal(job.publish.backfill, undefined);
  assert.ok(job.publish.targets.tiktok);
  env.pub.setPausedAll(false);
  await env.until(() => job.publish.status === 'published');
  assert.equal(env.calls.youtube, 1);
  assert.equal(env.calls.tiktok, 1);
});
