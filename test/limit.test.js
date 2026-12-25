'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { parseLimit } = require('../lib/limit');
const Store = require('../lib/store');
const { Orchestrator, STAGES } = require('../lib/orchestrator');

const wib = (y, m, d, h, mi = 0) => Date.UTC(y, m - 1, d, h - 7, mi); // WIB = UTC+7, tanpa DST
const NOW = wib(2026, 12, 25, 13, 0);

test('parseLimit: pesan limit 5 jam dari Claude Code', () => {
  const r = parseLimit("Claude berhenti dengan error: You've hit your 5-hour limit · resets 4:20pm (Asia/Jakarta)", NOW);
  assert.equal(r.kind, '5 jam');
  assert.equal(r.resetAt, wib(2026, 12, 25, 16, 20));
  assert.equal(r.zone, 'Asia/Jakarta');
  assert.equal(r.guessed, false);
  assert.equal(r.text, "You've hit your 5-hour limit · resets 4:20pm (Asia/Jakarta)");
});

test('parseLimit: jam yang sudah lewat hari ini berarti besok', () => {
  assert.equal(parseLimit("You've hit your 5-hour limit · resets 5am (Asia/Jakarta)", NOW).resetAt, wib(2026, 12, 26, 5, 0));
  assert.equal(parseLimit("You've hit your 5-hour limit · resets 12am (Asia/Jakarta)", NOW).resetAt, wib(2026, 12, 26, 0, 0));
  assert.equal(parseLimit("You've hit your 5-hour limit · resets 12:30pm (Asia/Jakarta)", NOW).resetAt, wib(2026, 12, 26, 12, 30));
});

test('parseLimit: limit mingguan dengan tanggal, termasuk lewat pergantian tahun', () => {
  const r = parseLimit("You've hit your weekly limit · resets Dec 30, 8pm (Asia/Jakarta)", NOW);
  assert.equal(r.kind, 'mingguan');
  assert.equal(r.resetAt, wib(2026, 12, 30, 20, 0));
  assert.equal(parseLimit("You've hit your weekly limit · resets Jan 2, 9am (Asia/Jakarta)", wib(2026, 12, 28, 10)).resetAt, wib(2027, 1, 2, 9, 0));
  assert.equal(parseLimit("You've hit your Opus weekly limit · resets Dec 30, 8pm (Asia/Jakarta)", NOW).kind, 'mingguan Opus');
});

test('parseLimit: tanggal yang sudah lewat (pesan basi) dicoba lagi segera', () => {
  const r = parseLimit("You've hit your weekly limit · resets Dec 8, 8pm (Asia/Jakarta)", NOW);
  assert.equal(r.resetAt, NOW + 60000);
});

test('parseLimit: zona lain dan zona tidak dikenal', () => {
  // 9 pagi New York pada musim panas = 13.00 UTC (EDT, UTC-4).
  const summer = Date.UTC(2026, 6, 1, 10, 0);
  assert.equal(parseLimit("You've hit your 5-hour limit · resets 9am (America/New_York)", summer).resetAt, Date.UTC(2026, 6, 1, 13, 0));
  // Zona tidak dikenal: pakai zona cadangan yang diberikan.
  assert.equal(parseLimit("You've hit your 5-hour limit · resets 4:20pm (Bukan/Zona)", NOW, 'Asia/Jakarta').resetAt, wib(2026, 12, 25, 16, 20));
});

test('parseLimit: format lama, rate limit API, dan waktu yang tidak terbaca', () => {
  assert.equal(parseLimit('Claude AI usage limit reached|1798190400', NOW).resetAt, 1798190400 * 1000);
  const rate = parseLimit('Claude keluar (kode 1). API Error: 429 {"type":"error","error":{"type":"rate_limit_error"}}', NOW);
  assert.equal(rate.guessed, true);
  assert.equal(rate.resetAt, NOW + 10 * 60000);
  const vague = parseLimit("You've hit your limit", NOW);
  assert.equal(vague.guessed, true);
  assert.equal(vague.resetAt, NOW + 60 * 60000);
});

test('parseLimit: error lain bukan limit', () => {
  for (const m of ['Claude berhenti dengan error: Batas jumlah langkah (max turns) tercapai', 'Melewati batas waktu 15 menit', 'File hasil 01-ide.md tidak ditemukan.', 'Dibatalkan', '', null]) {
    assert.equal(parseLimit(m, NOW), null, String(m));
  }
});

const OUTPUTS = { brainstorm: '01-ide.md', script: '02-script.md', production: 'final.mp4', review: '04-publikasi.md' };
const waitFor = async (cond, what) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > 5000) throw new Error(`tidak tercapai: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};
const cfgFor = (dir) => ({ dataDir: dir, maxTotalConcurrency: 2, lightConcurrency: 1, heavyConcurrency: 1, maxTurns: {}, timeoutsMin: {}, limitResumeDelayMin: 0 });
const stop = (orch, store) => {
  clearInterval(orch._tick);
  clearInterval(orch._flush);
  store.flush();
};

test('limit Claude: tahap kembali ke antrean, antrean ditahan, lalu dilanjutkan setelah reset', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-limit-'));
  const store = new Store(dir);
  const ran = [];
  let limited = true;
  const resetSec = Math.floor(Date.now() / 1000) + 3600;
  const runner = ({ stage, cwd }) => {
    ran.push(stage);
    if (limited) return { promise: Promise.reject(Object.assign(new Error(`Claude berhenti dengan error: Claude AI usage limit reached|${resetSec}`), { usage: { costUsd: 0 } })), cancel() {} };
    fs.writeFileSync(path.join(cwd, OUTPUTS[stage] || 'x'), stage === 'review' ? 'STATUS: PERLU PERBAIKAN\n' : '# Judul: Uji Limit\n');
    return { promise: Promise.resolve({ cost: 0 }), cancel() {} };
  };
  const orch = new Orchestrator(store, cfgFor(dir), runner);
  orch.makeThumbnail = () => Promise.resolve();
  const events = [];
  orch.on('claudeLimit', (l) => events.push(l));
  try {
    const div = orch.createDivision({ name: 'Uji', niche: 'uji', format: '9:16' });
    const [a, b] = orch.createJobs(div.id, 'uji', 2);
    await waitFor(() => orch.limitInfo() && !orch.running.size, 'limit tercatat');
    assert.equal(orch.limitInfo().until, resetSec * 1000);
    for (const j of [a, b]) {
      assert.equal(j.status, 'queued', 'bukan gagal');
      assert.equal(j.error, null);
      assert.equal(j.stageIndex, 0);
      assert.equal(j.stages.brainstorm.status, 'pending');
    }
    assert.match(a.activity, /Menunggu limit Claude reset/);
    assert.ok(a.log.some((l) => /terhenti karena limit Claude/.test(l.text)));
    assert.equal(ran.length, 1, 'job kedua tidak ikut dicoba selama limit berlaku');

    // Penahan tersimpan di state.json dan terbaca lagi setelah server dimulai ulang.
    store.flush();
    assert.equal(new Store(dir).data.claudeLimit.until, resetSec * 1000);

    orch.tick();
    assert.equal(ran.length, 1, 'tick selama limit tidak menjalankan apa pun');

    // Limit reset.
    limited = false;
    store.data.claudeLimit.until = Date.now() - 1;
    orch.tick();
    await waitFor(() => a.status === 'done' && b.status === 'done', 'kedua job selesai');
    assert.equal(orch.limitInfo(), null);
    assert.equal(store.data.claudeLimit, undefined);
    assert.ok(a.log.some((l) => /Limit Claude sudah reset/.test(l.text)));
    assert.equal(events.at(-1), null, 'UI diberi tahu bahwa penahan dilepas');
  } finally {
    stop(orch, store);
  }
});

test('limit Claude: CEO bisa melepas penahan lebih awal', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-limit-'));
  const store = new Store(dir);
  const orch = new Orchestrator(store, cfgFor(dir), () => ({ promise: new Promise(() => {}), cancel() {} }));
  try {
    assert.ok(orch.noteLimit("You've hit your 5-hour limit · resets 4:20pm (Asia/Jakarta)"));
    assert.equal(orch.noteLimit('Melewati batas waktu 15 menit'), null);
    const first = orch.limitInfo().until;
    // Pesan dengan reset lebih awal tidak memperpendek penahan.
    orch.noteLimit(`Claude AI usage limit reached|${Math.floor(Date.now() / 1000) + 120}`);
    assert.equal(orch.limitInfo().until, Math.max(first, (Math.floor(Date.now() / 1000) + 120) * 1000));
    orch.clearLimit();
    assert.equal(orch.limitInfo(), null);
  } finally {
    stop(orch, store);
  }
});

test('limit Claude: job yang dulu gagal karena limit diantrekan ulang saat server mulai', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-limit-'));
  const store = new Store(dir);
  const mk = (error) => {
    const jdir = path.join(dir, 'jobs', 'uji', String(store.data.jobs.length));
    fs.mkdirSync(jdir, { recursive: true });
    const job = { id: `j${store.data.jobs.length}`, divisionId: 'x', status: 'error', stageIndex: 2, error, stages: Object.fromEntries(STAGES.map((s, i) => [s.id, { status: i < 2 ? 'done' : i === 2 ? 'error' : 'pending' }])), log: [], dir };
    store.data.jobs.push(job);
    return job;
  };
  const limitJob = mk("Claude berhenti dengan error: You've hit your 5-hour limit · resets 12:20am (Asia/Jakarta)");
  const otherJob = mk('Melewati batas waktu 150 menit');
  // Runner tidak pernah selesai: cukup untuk melihat status sebelum tahap dimulai.
  const orch = new Orchestrator(store, cfgFor(dir), () => ({ promise: new Promise(() => {}), cancel() {} }));
  clearInterval(orch._tick);
  try {
    assert.equal(limitJob.status, 'queued');
    assert.equal(limitJob.error, null);
    assert.equal(limitJob.stageIndex, 2, 'dilanjutkan dari tahap yang terhenti');
    assert.equal(limitJob.stages.production.status, 'pending');
    assert.equal(limitJob.stages.script.status, 'done', 'tahap yang sudah selesai tidak diulang');
    assert.equal(otherJob.status, 'error', 'error lain tetap menunggu tombol Ulangi');
  } finally {
    stop(orch, store);
  }
});
