'use strict';
// Antrean dan alur kerja: setiap job melewati Brainstorm, Script, Studio, QC, lalu Thumbnail (hanya bila QC siap).
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { STAGES, THUMBNAIL_FILE, prompts, rulesMarkdown, thumbnailSize, qcFromText } = require('./stages');
const { createArchiver, galleryThumbSource } = require('./archive');
const { assignSlot } = require('./floors');
const { hasLive, dropPending, aggregateStatus } = require('./distribution');
const { parseLimit } = require('./limit');

const now = () => Date.now();
const newId = () => crypto.randomBytes(6).toString('hex');
const slug = (s) =>
  String(s || 'divisi')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'divisi';

const VISIBLE_EXT = /\.(md|mp4|mov|webm|png|jpg|jpeg|webp|gif|txt|json|srt|vtt|mp3|wav)$/i;

const EXTERNAL_ONLY = 'Video ini hanya catatan dari kanal; file kerjanya tidak ada di server ini';

class Orchestrator extends EventEmitter {
  constructor(store, cfg, runner) {
    super();
    this.store = store;
    this.cfg = cfg;
    this.runner = runner;
    this.running = new Map(); // jobId -> { handle, heavy }
    this.dirty = new Set();

    // Job yang sedang berjalan saat server mati ditandai gagal agar bisa diulang.
    for (const job of store.data.jobs) {
      if (job.status === 'running') {
        const st = STAGES[job.stageIndex];
        job.status = 'error';
        job.error = 'Server dimulai ulang saat tahap ini berjalan. Klik "Ulangi".';
        if (st) job.stages[st.id].status = 'error';
      }
      // Sebelum ada tahap Thumbnail, job selesai berhenti di indeks 4. Anggap semua tahap sudah lewat.
      if (job.status === 'done' && job.stageIndex < STAGES.length) job.stageIndex = STAGES.length;
      if (job.status === 'restoring') {
        job.status = 'done';
        job.activity = 'Pemulihan arsip terputus karena server dimulai ulang. Minta revisi lagi.';
      }
      this._restoreLostQc(job);
      // Job yang gagal karena limit Claude (sebelum ada antre ulang otomatis) diantrekan lagi.
      // Bila limit masih berlaku, percobaan pertama memasang lagi penahan antrean dengan waktu reset terbaru.
      if (job.status === 'error' && !job.external && parseLimit(job.error)) this._waitForLimit(job, 'Sebelumnya gagal karena limit Claude. Diantrekan ulang otomatis.');
    }
    if (store.data.claudeLimit && !(store.data.claudeLimit.until > 0)) delete store.data.claudeLimit;
    store.save();

    this.archiver = createArchiver({
      cfg,
      store,
      hooks: { changed: (j) => this.changed(j), log: (j, t) => this.log(j, t), refresh: (j) => this.refreshFiles(j) },
    });
    // Job selesai yang belum (atau terputus saat) diarsipkan → antrekan lagi.
    setImmediate(() => {
      for (const job of store.data.jobs) if (this._shouldArchive(job)) this.archiver.enqueue(job);
      this.restoreGalleryThumbs().catch((e) => console.error('[arsip] thumbnail galeri gagal dibuat ulang:', e.message));
    });

    this._tick = setInterval(() => this.tick(), 1000);
    this._flush = setInterval(() => this.flushChanges(), 300);
  }

  // Perbaikan data lama: revisi thumbnail dulu ikut mengosongkan hasil QC, jadi video berstatus selesai
  // tanpa QC dan tombol kirim ke Sosmed hilang. Hasil QC dibaca lagi dari awal 04-publikasi.md.
  // Video tidak diantrekan otomatis; CEO mengirimnya ke Sosmed sendiri.
  _restoreLostQc(job) {
    const review = STAGES.find((s) => s.id === 'review');
    if (job.status !== 'done' || job.external || job.qc || !job.dir) return;
    if (!job.stages || !job.stages[review.id] || job.stages[review.id].status !== 'done') return;
    let head;
    try {
      const fd = fs.openSync(path.join(job.dir, review.output), 'r');
      try {
        const buf = Buffer.alloc(400);
        head = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, 400, 0));
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return; // file kerja ada di arsip atau hilang
    }
    if (qcFromText(head) !== 'siap') return;
    job.qc = 'siap';
    this.log(job, 'Hasil QC "siap" dipulihkan dari 04-publikasi.md. Sebelumnya terhapus oleh revisi thumbnail. Kirim ke Sosmed dari kartu video.');
  }

  // ---------- arsip ----------
  _shouldArchive(job) {
    const a = job.archive;
    return job.status === 'done' && !job.external && job.qc !== 'perbaikan' && (!a || ['queued', 'uploading', 'superseded'].includes(a.status));
  }
  archiveJob(id) {
    const job = this.store.job(id);
    if (!job) return null;
    if (job.external) throw Object.assign(new Error(EXTERNAL_ONLY), { status: 409 });
    if (!this.archiver.enabled) throw Object.assign(new Error('Arsip Telegram belum diatur (isi TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID di .env)'), { status: 409 });
    if (job.status !== 'done') throw Object.assign(new Error('Hanya job yang sudah selesai yang bisa diarsipkan'), { status: 409 });
    if (this.archiver.busy(job)) throw Object.assign(new Error('Job ini sedang diarsipkan'), { status: 409 });
    if (job.archive && job.archive.pruned) throw Object.assign(new Error('Job ini sudah diarsipkan'), { status: 409 });
    this.archiver.enqueue(job);
    return job;
  }
  restoreJob(id) {
    const job = this.store.job(id);
    if (!job) return null;
    if (!job.archive || !job.archive.pruned) throw Object.assign(new Error('File kerja job ini masih ada di server'), { status: 409 });
    if (job.status !== 'done') throw Object.assign(new Error('Job sedang diproses'), { status: 409 });
    this._restoreThen(job, () => {});
    return job;
  }
  // Ambil file kerja dari Telegram dulu, baru lanjutkan (dipakai otomatis saat revisi).
  _restoreThen(job, next) {
    job.status = 'restoring';
    job.activity = 'Mengambil file kerja dari arsip Telegram.';
    this.changed(job);
    this.archiver
      .restore(job)
      .then(() => {
        job.status = 'done';
        job.activity = 'File kerja dipulihkan dari arsip';
        next();
      })
      .catch((e) => {
        job.status = 'done';
        job.activity = `Gagal memulihkan arsip: ${e.message}`;
        this.log(job, job.activity);
      })
      .finally(() => this.changed(job));
  }
  _lowDisk() {
    try {
      const st = fs.statfsSync(this.cfg.dataDir);
      return (st.bavail * st.bsize) / 1024 ** 3 < this.cfg.minFreeDiskGb;
    } catch {
      return false; // statfs tidak tersedia: jangan blokir pekerjaan
    }
  }

  // ---------- limit Claude ----------
  // Saat limit tercapai, semua tahap ditahan sampai limit reset (plus jeda kecil), lalu antrean berjalan lagi.
  limitInfo() {
    const l = this.store.data.claudeLimit;
    return l && l.until > now() ? l : null;
  }
  // Catat pesan error bila itu limit Claude. Dipakai juga oleh asisten CEO (akun Claude yang sama).
  noteLimit(message) {
    const info = parseLimit(message);
    if (!info) return null;
    const until = info.resetAt + (this.cfg.limitResumeDelayMin ?? 2) * 60000;
    const cur = this.limitInfo();
    if (!cur || until > cur.until) {
      this.store.data.claudeLimit = { until, resetAt: info.resetAt, kind: info.kind, zone: info.zone, guessed: info.guessed, text: info.text, since: cur ? cur.since : now() };
      this.store.save();
      console.log(`[limit] Limit Claude${info.kind ? ` ${info.kind}` : ''} tercapai. Antrean ditahan sampai ${new Date(until).toISOString()}${info.guessed ? ' (perkiraan)' : ''}.`);
      this.emit('claudeLimit', this.store.data.claudeLimit);
      for (const j of this.store.data.jobs) if (j.status === 'queued') this._limitActivity(j);
    }
    return this.store.data.claudeLimit;
  }
  // CEO memaksa antrean jalan lagi (misalnya paket sudah dinaikkan).
  clearLimit() {
    if (!this.store.data.claudeLimit) return;
    delete this.store.data.claudeLimit;
    this.store.save();
    console.log('[limit] Penahan antrean dilepas oleh CEO.');
    this.emit('claudeLimit', null);
    setImmediate(() => this.tick());
  }
  _limitText(l) {
    const at = new Date(l.until).toLocaleString('id-ID', { timeZone: l.zone || undefined, ...(l.until - now() > 20 * 3600000 ? { day: 'numeric', month: 'short' } : {}), hour: '2-digit', minute: '2-digit' });
    return `Menunggu limit Claude reset. Dilanjutkan otomatis ${l.guessed ? 'sekitar' : 'pukul'} ${at}`;
  }
  _limitActivity(job) {
    const l = this.limitInfo();
    if (!l) return;
    const msg = this._limitText(l);
    if (job.activity !== msg) {
      job.activity = msg;
      this.changed(job);
    }
  }
  // Kembalikan tahap yang terhenti karena limit ke antrean, tanpa menandainya gagal.
  _waitForLimit(job, note) {
    const st = STAGES[job.stageIndex];
    if (st) job.stages[st.id] = { status: 'pending' };
    job.status = 'queued';
    job.error = null;
    job.activity = note;
    this.log(job, note);
    this.changed(job);
  }

  // ---------- util ----------
  changed(job) {
    job.updatedAt = now();
    this.dirty.add(job.id);
  }
  flushChanges() {
    if (!this.dirty.size) return;
    for (const id of this.dirty) {
      const job = this.store.job(id);
      if (job) this.emit('job', job);
    }
    this.dirty.clear();
    this.store.save();
  }
  log(job, text) {
    const line = { t: now(), text: String(text) };
    job.log = job.log || [];
    job.log.push(line);
    if (job.log.length > 300) job.log.splice(0, job.log.length - 300);
    try {
      fs.appendFileSync(path.join(job.dir, 'log.txt'), `[${new Date(line.t).toISOString()}] ${line.text}\n`);
    } catch {
      /* folder mungkin sudah dihapus */
    }
  }
  refreshFiles(job) {
    try {
      job.files = fs
        .readdirSync(job.dir, { withFileTypes: true })
        .filter((d) => d.isFile() && !d.name.startsWith('.') && VISIBLE_EXT.test(d.name))
        .map((d) => {
          const st = fs.statSync(path.join(job.dir, d.name));
          return { name: d.name, size: st.size, mtime: st.mtimeMs };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      job.files = [];
    }
  }

  // ---------- divisi ----------
  createDivision(input) {
    // Tanpa floor/slot: slot kosong pertama (lantai baru kalau semua penuh). Dengan keduanya: harus kosong (409 kalau terisi).
    const pos = assignSlot(this.store.data.divisions, input);
    const div = { id: newId(), createdAt: now(), ...input, ...pos };
    this.store.data.divisions.push(div);
    this.store.save();
    this.emit('division', div);
    return div;
  }
  updateDivision(id, input) {
    const div = this.store.division(id);
    if (!div) return null;
    // Pindah ruang: floor dan slot harus diisi bersamaan dan menuju slot kosong.
    const moving = input.floor !== undefined || input.slot !== undefined;
    const pos = moving ? assignSlot(this.store.data.divisions, input, id) : {};
    Object.assign(div, input, pos);
    this.store.save();
    this.emit('division', div);
    return div;
  }
  deleteDivision(id) {
    const active = this.store.data.jobs.some((j) => j.divisionId === id && ['queued', 'running'].includes(j.status));
    if (active) throw Object.assign(new Error('Divisi masih punya pekerjaan aktif. Batalkan dulu.'), { status: 409 });
    const i = this.store.data.divisions.findIndex((d) => d.id === id);
    if (i < 0) return false;
    this.store.data.divisions.splice(i, 1);
    const nRules = this.store.data.rules.length;
    this.store.data.rules = this.store.data.rules.filter((r) => r.scope !== id);
    if (this.store.data.rules.length !== nRules) this.emit('rules', this.store.data.rules);
    this.store.save();
    this.emit('divisionDeleted', id);
    return true;
  }

  // ---------- aturan CEO ----------
  createRule(input) {
    const rule = { id: newId(), createdAt: now(), active: true, ...input };
    this.store.data.rules.push(rule);
    this.store.save();
    this.emit('rules', this.store.data.rules);
    return rule;
  }
  updateRule(id, input) {
    const rule = this.store.data.rules.find((r) => r.id === id);
    if (!rule) return null;
    Object.assign(rule, input, { updatedAt: now() });
    this.store.save();
    this.emit('rules', this.store.data.rules);
    return rule;
  }
  deleteRule(id) {
    const before = this.store.data.rules.length;
    this.store.data.rules = this.store.data.rules.filter((r) => r.id !== id);
    if (this.store.data.rules.length === before) return false;
    this.store.save();
    this.emit('rules', this.store.data.rules);
    return true;
  }

  // ---------- job ----------
  createJobs(divisionId, topic, count = 1) {
    const div = this.store.division(divisionId);
    if (!div) throw Object.assign(new Error('Divisi tidak ditemukan'), { status: 404 });
    const jobs = [];
    for (let i = 0; i < count; i++) {
      const id = newId();
      const created = new Date();
      const stamp = created.toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const dir = path.join(this.cfg.dataDir, 'jobs', `${slug(div.name)}-${div.id}`, `${stamp}-${id}`);
      fs.mkdirSync(dir, { recursive: true });
      const job = {
        id,
        divisionId,
        topic: topic || '',
        title: null,
        status: 'queued',
        stageIndex: 0,
        stages: Object.fromEntries(STAGES.map((s) => [s.id, { status: 'pending' }])),
        activity: 'Menunggu di kotak masuk',
        log: [],
        files: [],
        costUsd: 0,
        error: null,
        qc: null,
        dir,
        createdAt: created.getTime(),
        updatedAt: created.getTime(),
      };
      this.store.data.jobs.push(job);
      this.log(job, `Perintah diterima untuk divisi ${div.name}${topic ? `: ${topic}` : ''}`);
      this.changed(job);
      jobs.push(job);
    }
    setImmediate(() => this.tick());
    return jobs;
  }

  // Catatan untuk video yang tayang di kanal tetapi filenya tidak ada di server ini (misalnya tertinggal di server lama).
  // Tidak masuk antrean produksi dan foldernya tidak dibuat; dipakai untuk analitik dan supaya idenya tidak diulang.
  adoptJob(div, { title, createdAt }) {
    const id = newId();
    const t = createdAt || now();
    const stamp = new Date(t).toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const job = {
      id,
      divisionId: div.id,
      external: true,
      topic: '',
      title: String(title || '').slice(0, 120) || 'Tanpa judul',
      status: 'done',
      stageIndex: STAGES.length,
      stages: Object.fromEntries(STAGES.map((s) => [s.id, { status: 'pending' }])),
      activity: 'Tayang, tanpa file',
      log: [],
      files: [],
      costUsd: 0,
      error: null,
      qc: null,
      dir: path.join(this.cfg.dataDir, 'jobs', `${slug(div.name)}-${div.id}`, `${stamp}-${id}`),
      createdAt: t,
      updatedAt: now(),
    };
    this.store.data.jobs.push(job);
    return job;
  }

  cancel(id) {
    const job = this.store.job(id);
    if (!job) return null;
    const r = this.running.get(id);
    if (r) {
      job.cancelRequested = true;
      r.handle.cancel();
    } else if (job.status === 'queued') {
      job.status = 'cancelled';
      job.activity = 'Dibatalkan';
      this.log(job, 'Dibatalkan oleh produser');
      this.changed(job);
    }
    return job;
  }

  retry(id) {
    const job = this.store.job(id);
    if (!job || !['error', 'cancelled'].includes(job.status)) return null;
    const st = STAGES[job.stageIndex];
    if (st) job.stages[st.id] = { status: 'pending' };
    job.status = 'queued';
    job.error = null;
    job.cancelRequested = false;
    job.activity = `Diulang dari tahap ${st ? st.name : '?'}`;
    this.log(job, job.activity);
    this.changed(job);
    setImmediate(() => this.tick());
    return job;
  }

  removeJob(id) {
    const job = this.store.job(id);
    if (!job) return false;
    if (this.running.has(id)) throw Object.assign(new Error('Job masih berjalan. Batalkan dulu.'), { status: 409 });
    if (job.publish && job.publish.status === 'uploading') throw Object.assign(new Error('Video ini sedang diunggah ke sosmed. Tunggu selesai dulu.'), { status: 409 });
    this.store.data.jobs = this.store.data.jobs.filter((j) => j.id !== id);
    this.store.save();
    this.emit('jobDeleted', id);
    return true;
  }

  // ---------- arahan langsung ke staf ----------
  setStaffNote(divisionId, stageId, text) {
    const div = this.store.division(divisionId);
    if (!div) return null;
    div.staffNotes = { ...(div.staffNotes || {}), [stageId]: text };
    if (!text) delete div.staffNotes[stageId];
    this.store.save();
    this.emit('division', div);
    this.emit('memo', { divisionId, stage: stageId, kind: 'note' });
    return div;
  }

  addDirective(jobId, stageId, text, redo) {
    const job = this.store.job(jobId);
    if (!job) return null;
    const idx = STAGES.findIndex((s) => s.id === stageId);
    if (idx < 0) throw Object.assign(new Error('Tahap tidak dikenal'), { status: 400 });
    if (job.external) throw Object.assign(new Error(EXTERNAL_ONLY), { status: 409 });
    job.directives = job.directives || {};
    if (text) {
      job.directives[stageId] = job.directives[stageId] || [];
      job.directives[stageId].push({ id: newId(), text, t: now() });
      this.log(job, `📨 Arahan CEO untuk ${STAGES[idx].staff}: ${text}`);
    }
    if (redo) this.redoFrom(job, idx);
    this.changed(job);
    this.emit('memo', { divisionId: job.divisionId, stage: stageId, jobId, kind: redo ? 'redo' : 'directive' });
    return job;
  }

  removeDirective(jobId, directiveId) {
    const job = this.store.job(jobId);
    if (!job || !job.directives) return null;
    for (const k of Object.keys(job.directives)) job.directives[k] = job.directives[k].filter((d) => d.id !== directiveId);
    this.changed(job);
    return job;
  }

  // Kerjakan ulang mulai tahap idx (versi lama diarsipkan agar tidak tertukar).
  redoFrom(job, idx) {
    if (this.archiver.busy(job)) throw Object.assign(new Error('Job ini sedang diarsipkan ke Telegram. Tunggu sebentar lalu coba lagi.'), { status: 409 });
    if (job.status === 'restoring') throw Object.assign(new Error('File kerja sedang dipulihkan dari arsip. Tunggu sebentar.'), { status: 409 });
    if (job.archive && job.archive.pruned) return this._restoreThen(job, () => this._resetFrom(job, idx));
    if (['queued'].includes(job.status) && job.stageIndex <= idx) return; // belum sampai; arahan cukup dititipkan
    if (job.status === 'running') {
      const r = this.running.get(job.id);
      if (job.stageIndex < idx) return; // tahap itu belum dimulai; arahan akan dipakai nanti
      job.restartFrom = idx;
      job.cancelRequested = true;
      job.activity = `Dihentikan untuk revisi dari tahap ${STAGES[idx].name}`;
      this.log(job, `🔁 ${job.activity}`);
      if (r) r.handle.cancel();
      return;
    }
    this._resetFrom(job, idx);
  }

  _resetFrom(job, idx) {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const archive = path.join('versi-lama', stamp);
    let moved = 0;
    job.revisionOf = {};
    for (let i = idx; i < STAGES.length; i++) {
      const out = path.join(job.dir, STAGES[i].output);
      if (fs.existsSync(out)) {
        fs.mkdirSync(path.join(job.dir, archive), { recursive: true });
        fs.renameSync(out, path.join(job.dir, archive, STAGES[i].output));
        moved++;
        job.revisionOf[STAGES[i].id] = archive;
      }
      job.stages[STAGES[i].id] = { status: 'pending' };
    }
    const err = path.join(job.dir, 'ERROR.md');
    if (fs.existsSync(err)) fs.renameSync(err, path.join(job.dir, `ERROR-${stamp}.md`));
    // Publikasi yang belum tayang dibuang; QC versi baru akan membuat antrean baru.
    if (job.publish && hasLive(job.publish) && ['queued', 'held', 'scheduled', 'cancelled'].includes(job.publish.status)) {
      // Sudah tayang di satu kanal dan sedang menunggu kanal baru: hanya kanal yang belum tayang yang dibatalkan.
      // Tautan dan statistik kanal yang tayang tetap ada.
      dropPending(job.publish);
      delete job.publish.queueId;
      delete job.publish.session;
      delete job.publish.backfill;
      job.publish.etaAt = 0;
      aggregateStatus(job.publish);
      this.log(job, '📤 Penerbitan ke kanal baru dibatalkan karena revisi. Kanal yang sudah tayang tidak diubah.');
    } else if (job.publish && !['published', 'partial', 'uploading', 'withdrawn'].includes(job.publish.status)) {
      delete job.publish;
      this.log(job, '📤 Antrean publikasi versi lama dibatalkan karena revisi.');
    }
    job.revisions = (job.revisions || 0) + 1;
    // Versi baru akan diarsipkan lagi saat selesai; arsip lama tetap ada di channel.
    if (job.archive && job.archive.status === 'done') job.archive = { ...job.archive, status: 'superseded' };
    job.stageIndex = idx;
    job.status = 'queued';
    job.error = null;
    // Hasil QC hanya dibuang bila tahap QC ikut diulang. Revisi thumbnail saja tetap memakai QC lama,
    // supaya video masuk antrean Sosmed lagi setelah thumbnail baru jadi.
    if (idx <= STAGES.findIndex((s) => s.id === 'review')) job.qc = null;
    job.activity = `Revisi: kembali ke ${STAGES[idx].staff} (${STAGES[idx].name})`;
    this.log(job, `🔁 ${job.activity}${moved ? `; versi lama disimpan di ${archive}/` : ''}`);
    this.refreshFiles(job);
    this.changed(job);
    setImmediate(() => this.tick());
  }

  // ---------- pemakaian Claude ----------
  recordSession(rec) {
    const saved = this.store.addSession({ id: newId(), ...rec });
    this.emit('session', saved, this.store.data.usage);
    return saved;
  }
  _recordStage(job, stage, st, usage, error) {
    if (!usage) return;
    const t = now();
    this.recordSession({
      kind: 'stage',
      jobId: job.id,
      divisionId: job.divisionId,
      stage: stage.id,
      title: job.title || job.topic || '',
      startedAt: st.startedAt || t,
      endedAt: t,
      durationMs: t - (st.startedAt || t),
      ok: !error,
      error: error ? String(error).slice(0, 200) : undefined,
      ...usage,
    });
  }

  // Serahkan job ke tahap berikutnya, atau selesaikan. Thumbnail dilewati bila QC tidak menyatakan siap.
  _advance(job) {
    job.stageIndex++;
    let next = STAGES[job.stageIndex];
    if (next && next.id === 'thumbnail' && job.qc !== 'siap') {
      job.stageIndex = STAGES.length;
      next = null;
    }
    if (next) {
      job.status = 'queued';
      job.activity = `Diserahkan ke ${next.staff} (${next.name})`;
      return;
    }
    job.status = 'done';
    job.activity = job.qc === 'perbaikan' ? 'Selesai, tapi QC minta perbaikan' : 'Selesai, siap diunggah';
    if (this._shouldArchive(job)) setImmediate(() => this.archiver.enqueue(job));
    // Hanya QC "SIAP" yang boleh masuk antrean publikasi (Manajer Sosmed), setelah thumbnail jadi.
    if (job.qc === 'siap') {
      this.refreshFiles(job);
      try {
        this.emit('qcReady', job);
      } catch (e) {
        this.log(job, `Gagal menyiapkan publikasi: ${e.message}`);
      }
      if (job.publish) job.activity = { queued: 'Di meja Sosmed, menunggu antrean', scheduled: 'Di meja Sosmed, sedang diterbitkan', failed: 'Di meja Sosmed: bahan publikasi bermasalah', withdrawn: 'Ditarik dari penayangan, ada di rak' }[job.publish.status] || job.activity;
    }
  }

  // Pastikan thumbnail final ada dan layak dipakai (JPEG, maks 2 MB, sesuai batas YouTube).
  // Bila hasil Claude hilang atau rusak, ambil cuplikan dari video. Lalu buat thumbnail kecil untuk galeri rak.
  finishThumbnail(job, div) {
    const out = path.join(job.dir, THUMBNAIL_FILE);
    const valid = () => {
      try {
        const st = fs.statSync(out);
        if (!st.size || st.size > 2 * 1024 * 1024) return false;
        const fd = fs.openSync(out, 'r');
        const b = Buffer.alloc(3);
        fs.readSync(fd, b, 0, 3, 0);
        fs.closeSync(fd);
        return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
      } catch {
        return false;
      }
    };
    if (!valid()) {
      this.log(job, `${THUMBNAIL_FILE} tidak ada atau tidak layak. Mengambil cuplikan dari video.`);
      try {
        fs.rmSync(out, { force: true });
      } catch {}
      const { w, h } = thumbnailSize(div);
      const src = path.join(job.dir, 'final.mp4');
      const vf = `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`;
      for (const pre of [['-ss', '1'], []]) {
        const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...pre, '-i', src, '-frames:v', '1', '-vf', vf, '-q:v', '3', out], { timeout: 60000 });
        if (r.status === 0 && valid()) break;
      }
      if (!valid()) {
        this.log(job, 'Thumbnail tidak bisa dibuat. Video tetap lanjut tanpa thumbnail khusus.');
        try {
          fs.rmSync(out, { force: true });
        } catch {}
        return;
      }
    }
    this.makeThumbnail(job, out);
  }

  // Thumbnail kecil untuk galeri rak (dibuat kode, bukan Claude). Gagal tidak menghentikan pekerjaan.
  // `from` (opsional) = gambar thumbnail final; tanpa itu diambil dari frame video.
  // Selesai (berhasil atau tidak) saat Promise-nya resolve; tidak pernah reject.
  makeThumbnail(job, from) {
    const src = from || path.join(job.dir, 'final.mp4');
    const out = path.join(job.dir, 'thumbnail.jpg');
    try {
      if (!fs.statSync(src).size) return Promise.resolve();
    } catch {
      return Promise.resolve();
    }
    const ffmpeg = (args) =>
      new Promise((resolve) => {
        const p = spawn('ffmpeg', ['-y', '-loglevel', 'error', ...args, '-frames:v', '1', '-vf', 'scale=480:-2', out], { stdio: 'ignore' });
        const timer = setTimeout(() => p.kill('SIGKILL'), 60000);
        p.on('error', () => (clearTimeout(timer), resolve(false)));
        p.on('close', (code) => (clearTimeout(timer), resolve(code === 0 && fs.existsSync(out))));
      });
    return (async () => {
      // Video sangat pendek: detik ke-1 tidak ada, ambil frame pertama.
      if (!(await ffmpeg([...(from ? [] : ['-ss', '1']), '-i', src])) && !from) await ffmpeg(['-i', src]);
      this.refreshFiles(job);
      this.changed(job);
    })();
  }

  // Job yang diarsipkan sebelum thumbnail.jpg dipertahankan: buat lagi satu per satu supaya ffmpeg tidak berjalan bersamaan.
  async restoreGalleryThumbs() {
    for (const job of this.store.data.jobs) {
      const src = galleryThumbSource(job);
      if (src) await this.makeThumbnail(job, src.from);
    }
  }

  // ---------- penjadwal ----------
  tick() {
    const lim = this.store.data.claudeLimit;
    if (lim) {
      if (now() < lim.until) {
        for (const j of this.store.data.jobs) if (j.status === 'queued') this._limitActivity(j);
        return;
      }
      delete this.store.data.claudeLimit;
      this.store.save();
      console.log('[limit] Limit Claude sudah reset. Antrean dilanjutkan.');
      this.emit('claudeLimit', null);
      for (const j of this.store.data.jobs) {
        if (j.status !== 'queued') continue;
        j.activity = 'Limit Claude sudah reset. Menunggu giliran.';
        this.log(j, j.activity);
        this.changed(j);
      }
    }
    let light = 0;
    let heavy = 0;
    for (const r of this.running.values()) r.heavy ? heavy++ : light++;
    const queued = this.store.data.jobs.filter((j) => j.status === 'queued').sort((a, b) => a.createdAt - b.createdAt);
    for (const job of queued) {
      if (light + heavy >= this.cfg.maxTotalConcurrency) break;
      const stage = STAGES[job.stageIndex];
      if (!stage) continue;
      if (stage.heavy ? heavy >= this.cfg.heavyConcurrency : light >= this.cfg.lightConcurrency) continue;
      if (stage.heavy && this._lowDisk()) {
        const msg = `Menunggu: sisa disk di bawah ${this.cfg.minFreeDiskGb} GB. Kosongkan disk atau aktifkan arsip Telegram.`;
        if (job.activity !== msg) {
          job.activity = msg;
          this.changed(job);
        }
        continue;
      }
      stage.heavy ? heavy++ : light++;
      this.runStage(job, stage);
    }
  }

  async runStage(job, stage) {
    const div = this.store.division(job.divisionId);
    const st = job.stages[stage.id];
    if (!div) {
      job.status = 'error';
      job.error = 'Divisi sudah dihapus';
      this.changed(job);
      return;
    }
    job.status = 'running';
    st.status = 'running';
    st.startedAt = now();
    delete st.endedAt;
    job.activity = `${stage.staff} mulai mengerjakan ${stage.name}`;
    this.log(job, `▶ Tahap ${stage.name} dimulai`);
    this.changed(job);

    const previousTitles = this.store.data.jobs
      .filter((j) => j.divisionId === div.id && j.title && j.id !== job.id)
      .map((j) => j.title);
    const rules = this.store.data.rules;
    const prompt = prompts[stage.id](div, job, { previousTitles, rules, previousVersion: job.revisionOf && job.revisionOf[stage.id], revision: job.revisions || 0 });
    fs.writeFileSync(path.join(job.dir, `.prompt-${stage.id}.txt`), prompt);
    // Salinan aturan CEO yang berlaku saat tahap ini dijalankan (jejak audit).
    fs.writeFileSync(path.join(job.dir, 'aturan-ceo.md'), rulesMarkdown(rules, div));

    const handle = this.runner({
      stage: stage.id,
      prompt,
      cwd: job.dir,
      job,
      division: div,
      maxTurns: this.cfg.maxTurns[stage.id],
      model: this.store.data.settings.models.staff || undefined,
      timeoutMs: this.cfg.timeoutsMin[stage.id] * 60000,
      onActivity: (text) => {
        job.activity = text;
        this.log(job, text);
        this.changed(job);
      },
      onLog: (text) => {
        this.log(job, text);
        this.changed(job);
      },
    });
    this.running.set(job.id, { handle, heavy: stage.heavy });

    try {
      let res;
      try {
        res = await handle.promise;
      } catch (e) {
        // Thumbnail hanya pelengkap: kegagalan Claude tidak boleh menahan video. Pakai cuplikan video sebagai gantinya.
        if (stage.id !== 'thumbnail' || job.cancelRequested) throw e;
        this.noteLimit(e.message);
        this.log(job, `Desainer Thumbnail gagal: ${e.message}. Memakai cuplikan video sebagai gantinya.`);
        res = { cost: e.cost || 0, usage: e.usage };
      }
      job.costUsd = Number(((job.costUsd || 0) + (res.cost || 0)).toFixed(4));
      this._recordStage(job, stage, st, res.usage, null);
      if (stage.id === 'thumbnail') {
        this.finishThumbnail(job, div);
        st.status = 'done';
        st.endedAt = now();
        this.log(job, `✔ Tahap ${stage.name} selesai`);
        return this._advance(job);
      }
      const outPath = path.join(job.dir, stage.output);
      if (!fs.existsSync(outPath)) {
        const errFile = path.join(job.dir, 'ERROR.md');
        const extra = fs.existsSync(errFile) ? ` Isi ERROR.md: ${fs.readFileSync(errFile, 'utf8').slice(0, 300)}` : '';
        throw new Error(`File hasil ${stage.output} tidak ditemukan.${extra}`);
      }
      const head = fs.readFileSync(outPath, 'utf8').slice(0, 400);
      if (stage.id === 'brainstorm' || stage.id === 'script') {
        const m = head.match(/^#\s*Judul\s*:\s*(.+)$/im);
        if (m) job.title = m[1].trim().slice(0, 120);
      }
      if (stage.id === 'review') {
        job.qc = qcFromText(head);
      }
      if (stage.id === 'production') this.makeThumbnail(job);
      st.status = 'done';
      st.endedAt = now();
      this.log(job, `✔ Tahap ${stage.name} selesai`);
      this._advance(job);
    } catch (e) {
      if (e.cost) job.costUsd = Number(((job.costUsd || 0) + e.cost).toFixed(4));
      // Sesi yang sudah berjalan tetap dihitung walau gagal; error "file hasil tidak ada" sudah tercatat di atas.
      if (e.usage) this._recordStage(job, stage, st, e.usage, e.message);
      st.endedAt = now();
      const limit = !job.cancelRequested && this.noteLimit(e.message);
      if (limit) {
        this._waitForLimit(job, `Tahap ${stage.name} terhenti karena limit Claude (${limit.text}). Diulang otomatis setelah limit reset.`);
        this._limitActivity(job);
      } else if (job.cancelRequested && job.restartFrom !== undefined) {
        // Dihentikan untuk revisi; tahap disusun ulang di finally.
      } else if (job.cancelRequested) {
        st.status = 'pending';
        job.status = 'cancelled';
        job.activity = 'Dibatalkan';
        this.log(job, 'Dibatalkan oleh produser');
      } else {
        st.status = 'error';
        job.status = 'error';
        job.error = e.message;
        job.activity = `Gagal: ${e.message}`;
        this.log(job, `✖ ${e.message}`);
      }
      job.cancelRequested = false;
    } finally {
      this.running.delete(job.id);
      if (job.restartFrom !== undefined) {
        const from = job.restartFrom;
        delete job.restartFrom;
        job.cancelRequested = false;
        this._resetFrom(job, from);
      }
      this.refreshFiles(job);
      this.changed(job);
      setImmediate(() => this.tick());
    }
  }
}

module.exports = { Orchestrator, STAGES };
