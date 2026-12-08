'use strict';
// Manajer Sosmed: siklus publikasi terpisah dari produksi. Job produksi tetap "done" setelah QC;
// publikasi punya state machine sendiri di job.publish. Upload dikerjakan kode biasa (bukan Claude).
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PLATFORMS, PLATFORM_IDS } = require('./social');

const BACKOFF = [60e3, 5 * 60e3, 30 * 60e3, 2 * 3600e3, 6 * 3600e3]; // jeda sebelum percobaan ulang ke-1..5
const MAX_HISTORY = 60;
const DAY = 24 * 3600e3;
// Kebijakan YouTube API: data statistik disimpan paling lama 30 hari tanpa diperbarui (III.E.4),
// dan data akun yang aksesnya dicabut wajib dihapus paling lambat 7 hari (III.A.3).
const STATS_KEEP_MS = 30 * DAY;
const AUTH_PURGE_MS = 3 * DAY;
const PLATFORM_NAME = Object.fromEntries(PLATFORMS.map((p) => [p.id, p.name]));

// ---------- pengaturan default per divisi ----------
function socialDefaults(div) {
  return {
    accounts: {},
    targets: [],
    schedule: { tz: 'Asia/Jakarta', slots: ['12:00', '19:00'], days: [1, 2, 3, 4, 5, 6, 0], maxPerDay: 2 },
    mode: 'manual',
    semiDelayHours: 6,
    visibility: { youtube: 'public' },
    madeForKids: false,
    aiLabel: true,
    template: { captionSuffix: '', hashtags: div && div.format === '16:9' ? [] : ['#shorts'] },
    paused: false,
  };
}
function ensureSocial(div) {
  const d = socialDefaults(div);
  const s = div.social && typeof div.social === 'object' ? div.social : {};
  div.social = {
    ...d,
    ...s,
    accounts: { ...(s.accounts || {}) },
    schedule: { ...d.schedule, ...(s.schedule || {}) },
    visibility: { ...d.visibility, ...(s.visibility || {}) },
    template: { ...d.template, ...(s.template || {}) },
    targets: Array.isArray(s.targets) ? s.targets.filter((p) => PLATFORM_IDS.includes(p)) : [],
  };
  return div.social;
}

// ---------- zona waktu & slot ----------
const pad = (n) => String(n).padStart(2, '0');
function validTz(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
const fmtCache = new Map();
function tzParts(ts, tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmtCache.set(tz, f);
  }
  const o = {};
  for (const p of f.formatToParts(new Date(ts))) o[p.type] = p.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: +o.second };
}
function tzOffset(ts, tz) {
  const p = tzParts(ts, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ts / 1000) * 1000;
}
// Jam dinding (y-m-d h:mi) di zona tz → epoch ms.
function zonedTime(y, m, d, h, mi, tz) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const off1 = tzOffset(guess, tz);
  let t = guess - off1;
  const off2 = tzOffset(t, tz);
  if (off2 !== off1) t = guess - off2;
  return t;
}
function dayKey(ts, tz) {
  const p = tzParts(ts, tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}
function parseSlots(slots) {
  return [...new Set((slots || []).filter((s) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(s)))]
    .map((s) => s.split(':').map(Number))
    .sort((a, b) => a[0] * 60 + a[1] - (b[0] * 60 + b[1]));
}
// Slot tayang berikutnya setelah `from` yang belum terpakai dan belum melewati batas per hari.
function nextSlot(schedule, taken = [], from = Date.now()) {
  const tz = schedule && validTz(schedule.tz) ? schedule.tz : 'Asia/Jakarta';
  const slots = parseSlots(schedule && schedule.slots);
  if (!slots.length) return from + 60e3;
  const days = new Set(schedule.days && schedule.days.length ? schedule.days : [0, 1, 2, 3, 4, 5, 6]);
  const max = Math.max(1, schedule.maxPerDay || slots.length);
  const takenSet = new Set(taken);
  const perDay = new Map();
  for (const t of taken) perDay.set(dayKey(t, tz), (perDay.get(dayKey(t, tz)) || 0) + 1);
  const p0 = tzParts(from, tz);
  for (let i = 0; i < 62; i++) {
    const base = new Date(Date.UTC(p0.y, p0.m - 1, p0.d + i));
    const y = base.getUTCFullYear();
    const m = base.getUTCMonth() + 1;
    const d = base.getUTCDate();
    if (!days.has(base.getUTCDay())) continue;
    if ((perDay.get(`${y}-${pad(m)}-${pad(d)}`) || 0) >= max) continue;
    for (const [h, mi] of slots) {
      const t = zonedTime(y, m, d, h, mi, tz);
      if (t > from && !takenSet.has(t)) return t;
    }
  }
  return from + 3600e3;
}
// Jeda sebelum percobaan ulang setelah gagal ke-n; null = berhenti (gagal permanen).
function backoffMs(failures) {
  return failures >= 1 && failures <= BACKOFF.length ? BACKOFF[failures - 1] : null;
}

// ---------- bahan publikasi dari QC ----------
const clean = (s, max) => String(s == null ? '' : s).replace(/\r/g, '').trim().slice(0, max);
function cleanTags(list) {
  const out = [];
  for (const t of [].concat(list || [])) {
    for (const part of String(t).split(/[,\n]/)) {
      const v = part.replace(/^[\s\-*•\d.)]+/, '').replace(/^#/, '').trim().slice(0, 60);
      if (v && !out.some((o) => o.toLowerCase() === v.toLowerCase())) out.push(v);
    }
  }
  return out.slice(0, 30);
}
// Cadangan bila publikasi.json tidak ada/rusak: baca judul, deskripsi, dan tag dari 04-publikasi.md.
function parsePublikasiMd(text) {
  if (!text) return null;
  const sections = [];
  let cur = null;
  for (const line of String(text).split(/\r?\n/)) {
    const h = line.match(/^\s*#{1,6}\s+(.+?)\s*$/) || line.match(/^\s*\*\*(.+?)\*\*\s*:?\s*(.*)$/);
    if (h) {
      cur = { key: h[1].replace(/[:*]/g, '').trim().toLowerCase(), lines: h[2] ? [h[2]] : [] };
      sections.push(cur);
    } else if (cur) cur.lines.push(line);
  }
  const find = (re, not) => sections.find((s) => re.test(s.key) && !(not && not.test(s.key)));
  const body = (s) => (s ? s.lines.join('\n').trim() : '');
  const tSec = find(/judul/, /thumbnail/);
  const title = body(tSec).split('\n').map((l) => l.replace(/^[\s\-*•>"“]+|["”\s]+$/g, '')).find(Boolean) || '';
  const description = body(find(/deskripsi|description/));
  const tags = cleanTags(body(find(/\btag/, /thumbnail/)).split('\n'));
  if (!title) return null;
  return { youtube: { title, description, tags } };
}
function validJson(o, targets) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return 'bukan objek JSON';
  for (const p of targets) {
    const v = o[p];
    if (!v || typeof v !== 'object') return `bagian "${p}" tidak ada`;
    if (p === 'youtube' && !(typeof v.title === 'string' && v.title.trim())) return 'judul YouTube kosong';
    if (p !== 'youtube' && !String(v.caption || v.description || '').trim()) return `caption ${p} kosong`;
  }
  return null;
}
// Gabungkan bahan dari QC dengan template divisi (dikerjakan kode, bukan Claude).
function mergeTemplate(p, raw, div, job) {
  const tpl = (div.social && div.social.template) || {};
  const suffix = clean(tpl.captionSuffix, 1000);
  const hashtags = (tpl.hashtags || []).map((h) => (String(h).startsWith('#') ? h : `#${h}`));
  const tail = [suffix, hashtags.join(' ')].filter(Boolean).join('\n');
  if (p === 'youtube') {
    const title = clean(raw.title || job.title, 100);
    let description = clean(raw.description, 4500);
    if (tail && !description.includes(tail)) description = [description, tail].filter(Boolean).join('\n\n');
    return { title, description: description.slice(0, 4900), tags: cleanTags([...(raw.tags || []), ...hashtags]) };
  }
  let caption = clean(raw.caption || raw.description, 2000);
  if (tail && !caption.includes(tail)) caption = [caption, tail].filter(Boolean).join('\n\n');
  return { caption: caption.slice(0, 2200) };
}

class Publisher extends EventEmitter {
  constructor({ store, cfg, orch, secrets, adapters, notify = () => {}, autoStart = true }) {
    super();
    this.store = store;
    this.cfg = cfg;
    this.orch = orch;
    this.secrets = secrets;
    this.adapters = adapters;
    this.notify = notify;
    this.active = new Set(); // "jobId:platform" yang sedang diunggah
    this.statsBusy = false;
    this.used = new Map(); // nonce state OAuth yang sudah dipakai
    this.stateKey = crypto.randomBytes(32);
    this.statsMs = cfg.mockSocial ? 15000 / Math.max(0.05, cfg.mockSpeed || 1) : cfg.statsIntervalHours * 3600e3;

    if (!store.data.settings.social) store.data.settings.social = { pausedAll: false };
    for (const div of store.data.divisions) ensureSocial(div);
    // Upload yang terputus karena server mati: lanjutkan (sesi upload disimpan), jangan mulai dari nol.
    for (const job of store.data.jobs) {
      const pub = job.publish;
      if (!pub) continue;
      for (const t of Object.values(pub.targets || {})) if (t.status === 'uploading') (t.status = 'pending'), (t.progress = 0);
      if (pub.status === 'uploading') pub.status = 'scheduled';
    }
    store.save();

    orch.on('division', (div) => ensureSocial(div));
    orch.on('qcReady', (job) => this.onQcReady(job));
    orch.on('divisionDeleted', (id) => this._forgetDivision(id));
    if (autoStart) {
      this._tick = setInterval(() => this.tick(), 30000);
      this._stats = setInterval(() => this.statsTick(), Math.min(60000, this.statsMs));
      setTimeout(() => this.tick(), 3000);
    }
  }

  stop() {
    clearInterval(this._tick);
    clearInterval(this._stats);
  }

  // ---------- util ----------
  get pausedAll() {
    return !!(this.store.data.settings.social && this.store.data.settings.social.pausedAll);
  }
  _log(job, text) {
    this.orch.log(job, `📤 ${text}`);
    this.orch.changed(job);
  }
  _divChanged(div) {
    this.store.save();
    this.orch.emit('division', div);
  }
  _event(job, event, extra = {}) {
    this.emit('publish', { jobId: job.id, divisionId: job.divisionId, event, ...extra });
  }
  _err(msg, status = 400) {
    return Object.assign(new Error(msg), { status });
  }
  _job(id) {
    const job = this.store.job(id);
    if (!job) throw this._err('Job tidak ditemukan', 404);
    if (!job.publish) throw this._err('Video ini belum masuk antrean publikasi', 409);
    return job;
  }
  _taken(divisionId, exceptJobId) {
    return this.store.data.jobs
      .filter((j) => j.divisionId === divisionId && j.id !== exceptJobId && j.publish && ['scheduled', 'uploading', 'published', 'partial'].includes(j.publish.status) && j.publish.scheduledAt)
      .map((j) => j.publish.scheduledAt);
  }

  // ---------- dari QC ----------
  buildMeta(job, div) {
    const targets = div.social.targets.filter((p) => this.adapters[p]);
    let raw = null;
    let why = '';
    const jf = path.join(job.dir, 'publikasi.json');
    try {
      const o = JSON.parse(fs.readFileSync(jf, 'utf8'));
      why = validJson(o, targets);
      if (!why) raw = o;
    } catch (e) {
      why = fs.existsSync(jf) ? `tidak bisa dibaca (${e.message.slice(0, 80)})` : 'tidak ada';
    }
    let source = 'publikasi.json';
    if (!raw) {
      try {
        raw = parsePublikasiMd(fs.readFileSync(path.join(job.dir, '04-publikasi.md'), 'utf8'));
      } catch {
        raw = null;
      }
      source = '04-publikasi.md';
      // Platform selain YouTube memakai deskripsi YouTube sebagai caption cadangan.
      if (raw) for (const p of targets) if (!raw[p]) raw[p] = { caption: [raw.youtube.title, raw.youtube.description].filter(Boolean).join('\n\n') };
    }
    if (!raw) throw new Error(`publikasi.json ${why}, dan judul tidak ditemukan di 04-publikasi.md`);
    const meta = {};
    for (const p of targets) meta[p] = mergeTemplate(p, raw[p] || raw.youtube || {}, div, job);
    return { meta, source, why };
  }

  onQcReady(job) {
    const div = this.store.division(job.divisionId);
    if (!div) return;
    ensureSocial(div);
    const targets = div.social.targets.filter((p) => this.adapters[p]);
    if (!targets.length) return; // divisi ini belum memakai sosmed: berkas langsung ke rak seperti biasa
    if (job.publish && ['published', 'partial', 'uploading'].includes(job.publish.status)) {
      this._log(job, 'Video ini sudah pernah diunggah; revisi tidak diunggah ulang otomatis.');
      return;
    }
    const now = Date.now();
    const pub = {
      status: 'waiting_approval',
      createdAt: now,
      scheduledAt: 0,
      approvedAt: 0,
      autoApproveAt: 0,
      decidedBy: null,
      meta: {},
      metaSource: null,
      targets: Object.fromEntries(targets.map((p) => [p, { status: 'pending', attempts: 0, nextTryAt: 0, uploadSession: null, postId: null, url: null, publishedAt: 0, error: null, progress: 0 }])),
      stats: {},
      error: null,
    };
    job.publish = pub;
    try {
      const { meta, source, why } = this.buildMeta(job, div);
      pub.meta = meta;
      pub.metaSource = source;
      if (source !== 'publikasi.json') this._log(job, `publikasi.json ${why}; bahan diambil dari 04-publikasi.md.`);
    } catch (e) {
      pub.status = 'failed';
      pub.error = e.message;
      this._log(job, `✖ Bahan publikasi tidak valid: ${e.message}`);
      this.notify({ title: `Bahan publikasi gagal · ${div.name}`, text: `${job.title || job.topic || job.id}: ${e.message}`, url: `/?division=${div.id}#sosmed` });
      this._event(job, 'failed');
      return;
    }
    const mode = div.social.mode;
    if (mode === 'auto') return this.approve(job.id, { by: 'auto' });
    if (mode === 'semi') pub.autoApproveAt = now + Math.max(0.1, Number(div.social.semiDelayHours) || 6) * 3600e3;
    this._log(job, mode === 'semi' ? `Menunggu persetujuan; terbit otomatis ${this._fmt(pub.autoApproveAt, div)} jika tidak ditolak.` : 'Menunggu persetujuan CEO.');
    this._event(job, 'waiting');
  }

  // Kirim video yang sudah jadi (QC siap) ke meja Sosmed, misalnya yang selesai sebelum platform tujuan diatur.
  enqueue(jobId) {
    const job = this.store.job(jobId);
    if (!job) throw this._err('Job tidak ditemukan', 404);
    if (job.publish) throw this._err('Video ini sudah ada di meja Sosmed', 409);
    if (job.status !== 'done' || job.qc !== 'siap') throw this._err('Hanya video yang selesai dengan QC "siap" yang bisa dikirim ke Sosmed', 409);
    const div = this.store.division(job.divisionId);
    if (!div) throw this._err('Divisi video ini sudah dihapus', 409);
    ensureSocial(div);
    if (!div.social.targets.some((p) => this.adapters[p])) throw this._err('Divisi ini belum punya platform tujuan. Atur di Sosmed → Akun & Pengaturan.', 409);
    if (this.orch.refreshFiles) this.orch.refreshFiles(job);
    this.onQcReady(job);
    if (!job.publish) throw this._err('Gagal memasukkan video ke meja Sosmed', 500);
    this.store.save();
    this.orch.changed(job);
    return job;
  }

  // ---------- aksi ----------
  approve(jobId, { scheduledAt, by = 'manual' } = {}) {
    const job = this._job(jobId);
    const pub = job.publish;
    if (!['waiting_approval', 'rejected', 'cancelled'].includes(pub.status)) throw this._err('Video ini tidak sedang menunggu persetujuan', 409);
    if (!Object.keys(pub.meta || {}).length) throw this._err('Bahan publikasi belum ada. Kerjakan ulang QC dulu.', 409);
    const div = this.store.division(job.divisionId);
    const at = scheduledAt ? this._checkTime(scheduledAt) : nextSlot(div.social.schedule, this._taken(div.id, job.id));
    pub.status = 'scheduled';
    pub.scheduledAt = at;
    pub.approvedAt = Date.now();
    pub.decidedBy = by;
    pub.autoApproveAt = 0;
    delete pub.rejectReason;
    this._log(job, `${by === 'auto' ? 'Mode otomatis' : by === 'semi' ? 'Tidak ditolak, disetujui otomatis' : 'Disetujui CEO'}; tayang ${this._fmt(at, div)}.`);
    this._event(job, 'scheduled');
    setImmediate(() => this.tick());
    return job;
  }
  reject(jobId, reason) {
    const job = this._job(jobId);
    const pub = job.publish;
    if (!['waiting_approval', 'scheduled', 'failed'].includes(pub.status)) throw this._err('Video ini tidak bisa ditolak sekarang', 409);
    pub.status = 'rejected';
    pub.rejectReason = clean(reason, 300) || null;
    pub.autoApproveAt = 0;
    this._log(job, `Ditolak CEO${pub.rejectReason ? `: ${pub.rejectReason}` : ''}. Tidak diunggah.`);
    this._event(job, 'rejected');
    return job;
  }
  reschedule(jobId, scheduledAt) {
    const job = this._job(jobId);
    const pub = job.publish;
    if (!['scheduled', 'waiting_approval'].includes(pub.status)) throw this._err('Hanya video yang menunggu atau terjadwal yang bisa dijadwal ulang', 409);
    if (pub.status === 'waiting_approval') return this.approve(jobId, { scheduledAt });
    pub.scheduledAt = this._checkTime(scheduledAt);
    this._log(job, `Dijadwal ulang ke ${this._fmt(pub.scheduledAt, this.store.division(job.divisionId))}.`);
    setImmediate(() => this.tick());
    return job;
  }
  publishNow(jobId) {
    const job = this._job(jobId);
    const pub = job.publish;
    if (!['waiting_approval', 'scheduled', 'failed', 'partial', 'rejected', 'cancelled'].includes(pub.status)) throw this._err('Video ini sedang diunggah atau sudah tayang', 409);
    if (!Object.keys(pub.meta || {}).length) throw this._err('Bahan publikasi belum ada. Kerjakan ulang QC dulu.', 409);
    for (const t of Object.values(pub.targets)) if (['failed', 'error'].includes(t.status)) Object.assign(t, { status: 'pending', attempts: 0, nextTryAt: 0, error: null });
    pub.status = 'scheduled';
    pub.scheduledAt = Date.now();
    pub.approvedAt = pub.approvedAt || Date.now();
    pub.decidedBy = pub.decidedBy || 'manual';
    pub.autoApproveAt = 0;
    pub.error = null;
    this._log(job, 'Diminta terbit sekarang.');
    this._event(job, 'scheduled');
    setImmediate(() => this.tick());
    return job;
  }
  cancel(jobId) {
    const job = this._job(jobId);
    const pub = job.publish;
    if (!['waiting_approval', 'scheduled', 'failed'].includes(pub.status)) throw this._err('Video ini tidak bisa dibatalkan sekarang', 409);
    pub.status = 'cancelled';
    pub.autoApproveAt = 0;
    this._log(job, 'Publikasi dibatalkan.');
    this._event(job, 'cancelled');
    return job;
  }
  retry(jobId, platform) {
    const job = this._job(jobId);
    const pub = job.publish;
    if (!['failed', 'partial', 'scheduled'].includes(pub.status)) throw this._err('Tidak ada upload gagal untuk dicoba ulang', 409);
    let n = 0;
    for (const [p, t] of Object.entries(pub.targets)) {
      if (platform && p !== platform) continue;
      if (['failed', 'error', 'waiting_account'].includes(t.status)) {
        Object.assign(t, { status: 'pending', attempts: 0, nextTryAt: 0, error: null });
        n++;
      }
    }
    if (!n) throw this._err('Tidak ada upload gagal untuk dicoba ulang', 409);
    pub.status = 'scheduled';
    pub.scheduledAt = Math.min(pub.scheduledAt || Date.now(), Date.now());
    pub.error = null;
    this._log(job, `Coba ulang upload${platform ? ` ${PLATFORM_NAME[platform]}` : ''}.`);
    setImmediate(() => this.tick());
    return job;
  }
  updateMeta(jobId, platform, b) {
    const job = this._job(jobId);
    const pub = job.publish;
    if (['uploading', 'published'].includes(pub.status)) throw this._err('Caption tidak bisa diubah setelah upload dimulai', 409);
    if (!pub.targets[platform]) throw this._err('Platform ini bukan target video ini');
    const cur = { ...(pub.meta[platform] || {}) };
    if (platform === 'youtube') {
      if (b.title !== undefined) cur.title = clean(b.title, 100);
      if (b.description !== undefined) cur.description = clean(b.description, 4900);
      if (b.tags !== undefined) cur.tags = cleanTags(Array.isArray(b.tags) ? b.tags : String(b.tags).split(','));
      if (!cur.title) throw this._err('Judul wajib diisi');
      if (/[<>]/.test(cur.title) || /[<>]/.test(cur.description || '')) throw this._err('YouTube tidak menerima tanda < atau > di judul/deskripsi');
    } else if (b.caption !== undefined) cur.caption = clean(b.caption, 2200);
    pub.meta[platform] = cur;
    // Bahan yang tadinya gagal dibaca sekarang diisi manual: kembali menunggu persetujuan.
    if (pub.status === 'failed' && pub.error) {
      pub.error = null;
      pub.status = 'waiting_approval';
    }
    this._log(job, `Caption ${PLATFORM_NAME[platform]} diperbarui CEO.`);
    return job;
  }
  setPausedAll(paused) {
    this.store.data.settings.social = { ...(this.store.data.settings.social || {}), pausedAll: !!paused };
    this.store.save();
    this.emit('settings');
    if (!paused) setImmediate(() => this.tick());
  }
  saveSocial(divisionId, input) {
    const div = this.store.division(divisionId);
    if (!div) throw this._err('Divisi tidak ditemukan', 404);
    ensureSocial(div);
    const { schedule, visibility, template, ...rest } = input;
    Object.assign(div.social, rest);
    if (schedule) div.social.schedule = { ...div.social.schedule, ...schedule };
    if (visibility) div.social.visibility = { ...div.social.visibility, ...visibility };
    if (template) div.social.template = { ...div.social.template, ...template };
    this._divChanged(div);
    if (input.paused === false) setImmediate(() => this.tick());
    return div;
  }
  approveAllWaiting(divisionId) {
    const jobs = this.store.data.jobs.filter((j) => j.divisionId === divisionId && j.publish && j.publish.status === 'waiting_approval').sort((a, b) => a.createdAt - b.createdAt);
    let n = 0;
    for (const j of jobs) {
      try {
        this.approve(j.id);
        n++;
      } catch {
        /* lewati yang bahannya belum lengkap */
      }
    }
    return n;
  }
  _checkTime(v) {
    const t = typeof v === 'number' ? v : Date.parse(v);
    if (!Number.isFinite(t)) throw this._err('Waktu tayang tidak valid');
    if (t < Date.now() - 60e3) throw this._err('Waktu tayang sudah lewat');
    if (t > Date.now() + 180 * DAY) throw this._err('Waktu tayang terlalu jauh (maks. 180 hari)');
    return t;
  }
  _fmt(t, div) {
    const tz = (div && div.social && validTz(div.social.schedule.tz) && div.social.schedule.tz) || 'Asia/Jakarta';
    return `${new Date(t).toLocaleString('id-ID', { timeZone: tz, weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} (${tz})`;
  }

  // ---------- penjadwal ----------
  heavyRunning() {
    for (const r of this.orch.running.values()) if (r.heavy) return true;
    return false;
  }
  tick() {
    const now = Date.now();
    const jobs = this.store.data.jobs.filter((j) => j.publish);
    // Mode semi: setujui otomatis jika tidak ditolak sampai batas waktu.
    for (const job of jobs) {
      const pub = job.publish;
      const div = this.store.division(job.divisionId);
      if (!div || this.pausedAll || div.social.paused) continue;
      if (pub.status === 'waiting_approval' && pub.autoApproveAt && now >= pub.autoApproveAt) {
        try {
          this.approve(job.id, { by: 'semi' });
        } catch (e) {
          this._log(job, `Gagal menyetujui otomatis: ${e.message}`);
        }
      }
    }
    if (this.pausedAll) return;
    // Satu upload pada satu waktu (VPS kecil) dan tidak berbarengan dengan render Studio.
    if (this.active.size >= this.cfg.maxConcurrentUploads || this.heavyRunning()) return;
    const due = jobs.filter((j) => j.publish.status === 'scheduled' && j.publish.scheduledAt <= now).sort((a, b) => a.publish.scheduledAt - b.publish.scheduledAt);
    for (const job of due) {
      if (this.active.size >= this.cfg.maxConcurrentUploads) break;
      const div = this.store.division(job.divisionId);
      if (!div || div.social.paused) continue;
      if ([...this.active].some((k) => k.startsWith(`${job.id}:`))) continue;
      const entry = Object.entries(job.publish.targets).find(([, t]) => ['pending', 'error'].includes(t.status) && (t.nextTryAt || 0) <= now);
      if (entry) this._upload(job, div, entry[0]);
    }
  }

  async _ensureTokens(div, platform) {
    const adapter = this.adapters[platform];
    let tokens = this.secrets.load(div.id, platform);
    if (!tokens) throw Object.assign(new Error(`Akun ${PLATFORM_NAME[platform]} divisi ini belum dihubungkan`), { waitAccount: true });
    if (!tokens.expiresAt || tokens.expiresAt < Date.now() + 5 * 60e3) {
      try {
        tokens = await adapter.refresh(tokens);
      } catch (e) {
        if (e.auth || e.permanent) e.auth = true;
        e.message = `Token tidak bisa diperbarui (${e.message}). Hubungkan ulang akun.`;
        throw e;
      }
      this.secrets.save(div.id, platform, tokens);
      const acc = div.social.accounts[platform];
      if (acc) acc.tokenExpiresAt = tokens.expiresAt;
    }
    return tokens;
  }

  async _upload(job, div, platform) {
    const key = `${job.id}:${platform}`;
    const pub = job.publish;
    const t = pub.targets[platform];
    const adapter = this.adapters[platform];
    this.active.add(key);
    t.status = 'uploading';
    t.progress = 0;
    t.startedAt = Date.now();
    pub.status = 'uploading';
    this.orch.changed(job);
    this._event(job, 'uploading', { platform });
    let lastEmit = 0;
    try {
      if (!adapter) throw Object.assign(new Error(`${PLATFORM_NAME[platform] || platform} belum didukung`), { permanent: true });
      if (t.postId) {
        t.status = 'done'; // sudah pernah tayang: jangan unggah lagi
        return;
      }
      const tokens = await this._ensureTokens(div, platform);
      const filePath = path.join(job.dir, 'final.mp4');
      const meta = { ...(pub.meta[platform] || {}), privacyStatus: (div.social.visibility && div.social.visibility[platform]) || 'public' };
      const issues = adapter.validate(job, div, filePath, meta);
      if (issues.length) throw Object.assign(new Error(issues.join('; ')), { permanent: true });
      this._log(job, `Mulai upload ke ${PLATFORM_NAME[platform]} (${tokens.account ? tokens.account.name : 'akun divisi'})${t.uploadSession ? ', melanjutkan sesi sebelumnya' : ''}.`);
      const res = await adapter.publish({
        tokens,
        filePath,
        meta,
        division: div,
        onProgress: (f) => {
          t.progress = Math.max(0, Math.min(1, f));
          if (Date.now() - lastEmit > 700) {
            lastEmit = Date.now();
            this.orch.changed(job);
          }
        },
        resume: {
          uploadSession: t.uploadSession,
          onSession: (s) => {
            if (t.uploadSession === s) return;
            t.uploadSession = s;
            this.store.save();
          },
        },
      });
      Object.assign(t, { status: 'done', postId: res.postId, url: res.url, publishedAt: Date.now(), error: null, progress: 1, uploadSession: null, accountId: tokens.account && tokens.account.id });
      pub.stats[platform] = { views: 0, likes: 0, comments: 0, updatedAt: 0, history: [[Date.now(), 0]] };
      this._countQuota(div, platform);
      this._log(job, `✔ Tayang di ${PLATFORM_NAME[platform]}: ${res.url}`);
      this.notify({ title: `Tayang di ${PLATFORM_NAME[platform]} · ${div.name}`, text: job.title || job.topic || '', url: res.url });
      this._event(job, 'published', { platform, url: res.url });
    } catch (e) {
      const msg = String(e.message || e).slice(0, 400);
      if (e.waitAccount || e.auth) {
        t.status = 'waiting_account';
        t.error = msg;
        if (e.auth) this._accountError(div, platform, msg);
        this._log(job, `⏸ ${msg}`);
      } else if (e.permanent) {
        t.status = 'failed';
        t.error = msg;
        this._log(job, `✖ Upload ${PLATFORM_NAME[platform]} gagal permanen: ${msg}`);
      } else {
        t.attempts = (t.attempts || 0) + 1;
        if (e.sessionExpired) t.uploadSession = null;
        const wait = backoffMs(t.attempts);
        t.error = msg;
        if (wait == null) {
          t.status = 'failed';
          this._log(job, `✖ Upload ${PLATFORM_NAME[platform]} gagal setelah ${t.attempts} kali: ${msg}`);
        } else {
          t.status = 'error';
          t.nextTryAt = Date.now() + wait;
          this._log(job, `⚠ Upload ${PLATFORM_NAME[platform]} gagal (percobaan ${t.attempts}): ${msg}. Dicoba lagi pukul ${new Date(t.nextTryAt).toLocaleTimeString('id-ID')}.`);
        }
      }
    } finally {
      this.active.delete(key);
      const before = pub.status;
      this._aggregate(job);
      if (pub.status === 'failed' && before !== 'failed') {
        this.notify({ title: `Upload gagal · ${div.name}`, text: `${job.title || job.topic || job.id}: ${t.error || ''}`, url: `/?division=${div.id}#sosmed` });
        this._event(job, 'failed', { platform });
      }
      this.orch.changed(job);
      setImmediate(() => this.tick());
    }
  }

  _aggregate(job) {
    const pub = job.publish;
    const ts = Object.values(pub.targets);
    const n = (s) => ts.filter((t) => t.status === s).length;
    if (n('uploading')) pub.status = 'uploading';
    else if (n('done') === ts.length) pub.status = 'published';
    else if (n('done') && n('done') + n('failed') === ts.length) pub.status = 'partial';
    else if (n('failed') === ts.length) pub.status = 'failed';
    else pub.status = 'scheduled';
    if (['published', 'partial'].includes(pub.status)) pub.publishedAt = Math.max(...ts.map((t) => t.publishedAt || 0));
  }

  _countQuota(div, platform) {
    const acc = div.social.accounts[platform] || (div.social.accounts[platform] = {});
    const today = dayKey(Date.now(), 'America/Los_Angeles'); // kuota YouTube direset tengah malam waktu Pasifik
    if (!acc.quota || acc.quota.day !== today) acc.quota = { day: today, uploads: 0 };
    acc.quota.uploads++;
    this._divChanged(div);
  }
  _accountError(div, platform, msg) {
    const acc = div.social.accounts[platform] || (div.social.accounts[platform] = {});
    if (!acc.authFailedAt) {
      acc.authFailedAt = Date.now();
      this._divChanged(div);
    }
    if (acc.error === msg) return;
    acc.error = msg;
    this._divChanged(div);
    this.notify({ title: `Akun ${PLATFORM_NAME[platform]} perlu dihubungkan ulang · ${div.name}`, text: msg, url: `/?division=${div.id}#sosmed` });
  }

  // ---------- statistik ----------
  // Hapus statistik semua video divisi ini di satu platform (akun diputus atau aksesnya dicabut).
  purgeStats(divisionId, platform) {
    let n = 0;
    for (const j of this.store.data.jobs) {
      if (j.divisionId !== divisionId || !j.publish || !j.publish.stats || !j.publish.stats[platform]) continue;
      delete j.publish.stats[platform];
      this.orch.changed(j);
      n++;
    }
    return n;
  }
  // Akses ditolak Google terus-menerus lebih dari AUTH_PURGE_MS (dicabut dari akun Google, atau
  // kedaluwarsa): token dan statistiknya dihapus. Menghubungkan ulang sebelum itu membatalkannya.
  _purgeRevoked(now) {
    for (const div of this.store.data.divisions) {
      const accs = (div.social && div.social.accounts) || {};
      for (const [platform, acc] of Object.entries(accs)) {
        if (!acc || !acc.authFailedAt || now - acc.authFailedAt < AUTH_PURGE_MS) continue;
        this.purgeStats(div.id, platform);
        this.secrets.remove(div.id, platform);
        div.social.accounts[platform] = { connected: false, error: 'Akses ke akun ini ditolak Google lebih dari 3 hari, jadi token dan statistiknya sudah dihapus. Hubungkan ulang untuk melanjutkan.' };
        this._divChanged(div);
      }
    }
  }
  async statsTick(force = false) {
    if (this.statsBusy) return;
    this.statsBusy = true;
    try {
      const now = Date.now();
      this._purgeRevoked(now);
      for (const div of this.store.data.divisions) {
        for (const platform of Object.keys(this.adapters)) {
          const jobs = this.store.data.jobs.filter((j) => {
            const t = j.divisionId === div.id && j.publish && j.publish.targets[platform];
            if (!t || t.status !== 'done' || !t.postId) return false;
            const st = j.publish.stats[platform] || {};
            const interval = now - (t.publishedAt || now) <= 30 * DAY ? this.statsMs : DAY;
            return force || now - (st.updatedAt || 0) >= interval;
          });
          if (!jobs.length) continue;
          try {
            const tokens = await this._ensureTokens(div, platform);
            const res = await this.adapters[platform].fetchStats({ tokens, postIds: jobs.map((j) => j.publish.targets[platform].postId) });
            for (const j of jobs) {
              const s = res[j.publish.targets[platform].postId];
              if (!s) continue;
              const st = j.publish.stats[platform] || (j.publish.stats[platform] = { history: [] });
              Object.assign(st, s, { updatedAt: now });
              st.history = [...(st.history || []), [now, s.views]].filter((p) => now - p[0] <= STATS_KEEP_MS).slice(-MAX_HISTORY);
              this.orch.changed(j);
            }
          } catch (e) {
            if (e.auth) this._accountError(div, platform, String(e.message).slice(0, 300));
            else if (!e.waitAccount) console.warn(`[sosmed] statistik ${platform} ${div.name}: ${e.message}`);
          }
        }
      }
    } finally {
      this.statsBusy = false;
    }
  }

  // ---------- hubungkan akun (OAuth) ----------
  _redirectUri(platform) {
    if (this.cfg.mockSocial) return `/api/oauth/${platform}/callback`;
    if (!this.cfg.publicUrl) throw this._err('Alamat kantor belum diisi. Minta Manager Hubungan Eksternal di Ruang CEO untuk menyiapkan koneksi dulu.', 503);
    return `${this.cfg.publicUrl}/api/oauth/${platform}/callback`;
  }
  startAuth(divisionId, platform) {
    const div = this.store.division(divisionId);
    if (!div) throw this._err('Divisi tidak ditemukan', 404);
    const adapter = this.adapters[platform];
    if (!adapter) throw this._err(`${PLATFORM_NAME[platform] || platform} belum tersedia di fase ini`);
    if (!this.secrets.available) throw this._err('Kunci enkripsi (SECRET_KEY) tidak tersedia, jadi akun belum bisa dihubungkan. Cek di Manager Hubungan Eksternal (Ruang CEO).', 503);
    if (!adapter.configured) throw this._err(`Aplikasi ${PLATFORM_NAME[platform] || platform} belum disetup. Minta Manager Hubungan Eksternal di Ruang CEO untuk menyiapkannya dulu, lalu hubungkan lagi.`, 503);
    const redirectUri = this._redirectUri(platform);
    const payload = Buffer.from(JSON.stringify({ d: div.id, p: platform, e: Date.now() + 10 * 60e3, n: crypto.randomBytes(8).toString('hex') })).toString('base64url');
    const sig = crypto.createHmac('sha256', this.stateKey).update(payload).digest('base64url');
    return adapter.authUrl({ state: `${payload}.${sig}`, redirectUri });
  }
  _verifyState(state, platform) {
    const [payload, sig] = String(state || '').split('.');
    if (!payload || !sig) throw this._err('State OAuth tidak valid');
    const good = crypto.createHmac('sha256', this.stateKey).update(payload).digest('base64url');
    if (good.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig))) throw this._err('State OAuth tidak valid');
    const o = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (o.p !== platform) throw this._err('State OAuth tidak cocok dengan platform');
    if (Date.now() > o.e) throw this._err('Sesi login kedaluwarsa (lebih dari 10 menit). Coba lagi.');
    for (const [n, exp] of this.used) if (exp < Date.now()) this.used.delete(n);
    if (this.used.has(o.n)) throw this._err('State OAuth sudah dipakai');
    this.used.set(o.n, o.e);
    return o;
  }
  // Mengembalikan divisionId agar server bisa mengarahkan kembali ke tab Sosmed divisi itu.
  async finishAuth(platform, query) {
    const st = this._verifyState(query.state, platform);
    const div = this.store.division(st.d);
    if (!div) throw this._err('Divisi tidak ditemukan', 404);
    try {
      if (query.error) throw this._err(`Login dibatalkan (${String(query.error).slice(0, 60)})`);
      const tokens = await this.adapters[platform].exchangeCode({ code: String(query.code || ''), redirectUri: this._redirectUri(platform) });
      this.secrets.save(div.id, platform, tokens);
      ensureSocial(div);
      const prev = div.social.accounts[platform] || {};
      div.social.accounts[platform] = {
        connected: true,
        accountId: tokens.account.id,
        name: tokens.account.name,
        connectedAt: Date.now(),
        tokenExpiresAt: tokens.expiresAt,
        error: null,
        quota: prev.quota,
      };
      if (!div.social.targets.includes(platform)) div.social.targets.push(platform);
      this._divChanged(div);
      // Upload yang menunggu akun dilanjutkan.
      for (const j of this.store.data.jobs) {
        const t = j.divisionId === div.id && j.publish && j.publish.targets[platform];
        if (t && t.status === 'waiting_account') {
          Object.assign(t, { status: 'pending', error: null, nextTryAt: 0 });
          this._aggregate(j);
          this._log(j, `Akun ${PLATFORM_NAME[platform]} terhubung; upload dilanjutkan.`);
        }
      }
      setImmediate(() => this.tick());
      return div.id;
    } catch (e) {
      e.divisionId = div.id;
      throw e;
    }
  }
  async disconnect(divisionId, platform) {
    const div = this.store.division(divisionId);
    if (!div) throw this._err('Divisi tidak ditemukan', 404);
    for (const k of this.active) {
      const [jid, p] = k.split(':');
      const j = this.store.job(jid);
      if (p === platform && j && j.divisionId === divisionId) throw this._err('Masih ada upload yang berjalan ke akun ini. Tunggu selesai dulu.', 409);
    }
    const tokens = this.secrets.load(div.id, platform);
    if (tokens && this.adapters[platform]) await this.adapters[platform].revoke(tokens).catch(() => {});
    this.secrets.remove(div.id, platform);
    this.purgeStats(div.id, platform);
    ensureSocial(div);
    div.social.accounts[platform] = { connected: false };
    this._divChanged(div);
    return div;
  }
  // Reset setup platform: putuskan semua divisi (token dari client lama tidak berlaku untuk client baru).
  async disconnectAll(platform) {
    if ([...this.active].some((k) => k.split(':')[1] === platform)) throw this._err('Masih ada upload yang berjalan. Tunggu selesai dulu, lalu reset.', 409);
    let n = 0;
    for (const div of this.store.data.divisions) {
      ensureSocial(div);
      const tokens = this.secrets.load(div.id, platform);
      if (!tokens && !(div.social.accounts[platform] || {}).connected) continue;
      if (tokens && this.adapters[platform]) await this.adapters[platform].revoke(tokens).catch(() => {});
      this.secrets.remove(div.id, platform);
      this.purgeStats(div.id, platform);
      div.social.accounts[platform] = { connected: false };
      this._divChanged(div);
      n++;
    }
    return n;
  }
  async _forgetDivision(id) {
    for (const p of PLATFORM_IDS) {
      const tokens = this.secrets.load(id, p);
      if (tokens && this.adapters[p]) await this.adapters[p].revoke(tokens).catch(() => {});
      this.secrets.remove(id, p);
      this.purgeStats(id, p);
    }
  }

  // ---------- galeri rak ----------
  shelf(divisionId) {
    return this.store.data.jobs
      .filter((j) => j.divisionId === divisionId && j.publish && j.publish.status !== 'cancelled')
      .sort((a, b) => (b.publish.publishedAt || b.publish.scheduledAt || b.createdAt) - (a.publish.publishedAt || a.publish.scheduledAt || a.createdAt))
      .map((j) => ({
        id: j.id,
        title: j.title || j.topic || '',
        status: j.publish.status,
        scheduledAt: j.publish.scheduledAt,
        publishedAt: j.publish.publishedAt || 0,
        thumbnail: (j.files || []).some((f) => f.name === 'thumbnail.jpg'),
        views: Object.values(j.publish.stats || {}).reduce((a, s) => a + (s.views || 0), 0),
        platforms: Object.fromEntries(Object.entries(j.publish.targets).map(([p, t]) => [p, { status: t.status, url: t.url, views: (j.publish.stats[p] || {}).views || 0 }])),
      }));
  }
}

// Data publikasi yang aman dikirim ke browser (tanpa URL sesi upload).
function publicPublish(pub) {
  if (!pub) return pub;
  const targets = {};
  for (const [p, t] of Object.entries(pub.targets || {})) {
    const { uploadSession, ...rest } = t;
    targets[p] = { ...rest, resumable: !!uploadSession };
  }
  return { ...pub, targets };
}

module.exports = { Publisher, socialDefaults, ensureSocial, nextSlot, backoffMs, parsePublikasiMd, mergeTemplate, publicPublish, validTz, zonedTime, BACKOFF };
