'use strict';
// Manajer Sosmed: siklus publikasi terpisah dari produksi. Job produksi tetap "done" setelah QC;
// publikasi punya state machine sendiri di job.publish. Upload dikerjakan kode biasa (bukan Claude).
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PLATFORMS, PLATFORM_IDS } = require('./social');
const { THUMBNAIL_FILE } = require('./stages');
const { hasLive, extendIssue, dropPending, aggregateStatus, deriveMeta } = require('./distribution');
const { parsePostUrl, matchPosts, captionTitle } = require('./sync');
const { inspectMp4 } = require('./social/mp4');
const { coverUrl } = require('./social/cover');

const BACKOFF = [60e3, 5 * 60e3, 30 * 60e3, 2 * 3600e3, 6 * 3600e3]; // jeda sebelum percobaan ulang ke-1..5
const MAX_HISTORY = 60;
const DAY = 24 * 3600e3;
// Kebijakan YouTube API: data statistik disimpan paling lama 30 hari tanpa diperbarui (III.E.4),
// dan data akun yang aksesnya dicabut wajib dihapus paling lambat 7 hari (III.A.3).
const STATS_KEEP_MS = 30 * DAY;
const AUTH_PURGE_MS = 3 * DAY;
const STATS_MISS_NOTE = 2; // gagal ambil statistik sebanyak ini berturut-turut baru dicatat di video
const PLATFORM_NAME = Object.fromEntries(PLATFORMS.map((p) => [p.id, p.name]));

// ---------- pengaturan default per divisi ----------
function socialDefaults(div) {
  return {
    accounts: {},
    targets: [],
    tz: 'Asia/Jakarta',
    queues: [], // kosong = video yang lolos QC langsung terbit
    // TikTok: 'inbox' mengirim video sebagai draf (pemilik akun menayangkan sendiri), 'direct' langsung tayang.
    visibility: { youtube: 'public', tiktok: 'SELF_ONLY' },
    tiktokMode: 'inbox',
    madeForKids: false,
    aiLabel: true,
    template: { captionSuffix: '', hashtags: div && div.format === '16:9' ? [] : ['#shorts'] },
    paused: false,
  };
}
function ensureSocial(div) {
  const d = socialDefaults(div);
  const s = div.social && typeof div.social === 'object' ? div.social : {};
  // Jadwal/persetujuan versi lama diganti antrean; zona waktunya dipertahankan.
  const tz = [s.tz, s.schedule && s.schedule.tz].find((z) => typeof z === 'string' && validTz(z)) || d.tz;
  div.social = {
    ...d,
    ...s,
    tz,
    accounts: { ...(s.accounts || {}) },
    queues: Array.isArray(s.queues) ? s.queues.filter(isQueue) : [],
    visibility: { ...d.visibility, ...(s.visibility || {}) },
    template: { ...d.template, ...(s.template || {}) },
    targets: Array.isArray(s.targets) ? s.targets.filter((p) => PLATFORM_IDS.includes(p)) : [],
  };
  for (const k of ['schedule', 'mode', 'semiDelayHours']) delete div.social[k];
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
const HM = /^([01]?\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const toMin = (hm) => {
  const [h, m] = hm.split(':').map(Number);
  return h * 60 + m;
};
// Hari antrean mingguan: 0 = Minggu sampai 6 = Sabtu (seperti Date#getUTCDay).
const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const validDays = (days) => Array.isArray(days) && days.length > 0 && days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6);
const weekday = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
function isQueue(q) {
  if (!q || typeof q.id !== 'string' || !HM.test(q.start) || !HM.test(q.end) || toMin(q.start) >= toMin(q.end) || !Number.isInteger(q.slots) || q.slots < 1) return false;
  if (q.repeat === 'daily') return true;
  if (q.repeat === 'weekly') return validDays(q.days);
  return q.repeat === 'date' && DATE.test(q.date);
}
// Periksa dan rapikan daftar antrean dari pengguna; melempar error 400 bila ada yang salah.
function validateQueues(list, tz, now = Date.now()) {
  const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
  if (!Array.isArray(list)) throw bad('Daftar antrean tidak valid');
  if (list.length > 20) throw bad('Maksimal 20 antrean per divisi');
  const today = dayKey(now, tz);
  const ids = new Set();
  return list.map((q) => {
    q = q || {};
    const start = String(q.start || '').trim();
    const end = String(q.end || '').trim();
    if (!HM.test(start) || !HM.test(end)) throw bad('Jam antrean harus berformat 12:00');
    if (toMin(start) >= toMin(end)) throw bad('Jam selesai harus setelah jam mulai');
    let repeat = ['daily', 'weekly', 'date'].includes(q.repeat) ? q.repeat : null;
    if (!repeat) throw bad('Pilih jenis antrean: setiap hari, hari tertentu, atau tanggal tertentu');
    let date = null;
    let days = null;
    if (repeat === 'weekly') {
      days = [...new Set([].concat(q.days || []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b);
      if (!days.length) throw bad('Pilih minimal satu hari untuk antrean hari tertentu');
      if (days.length === 7) {
        repeat = 'daily'; // semua hari dicentang = setiap hari
        days = null;
      }
    }
    if (repeat === 'date') {
      date = String(q.date || '').trim();
      const m = DATE.test(date) && date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const dt = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
      if (!dt || dt.getUTCFullYear() !== +m[1] || dt.getUTCMonth() !== +m[2] - 1 || dt.getUTCDate() !== +m[3]) throw bad(`Tanggal "${date}" tidak valid`);
      if (date < today) throw bad(`Tanggal ${date} sudah lewat`);
      if (date === today && zonedTime(+m[1], +m[2], +m[3], ...end.split(':').map(Number), tz) <= now) throw bad('Sesi hari ini sudah lewat');
    }
    const slots = Number(q.slots);
    if (!Number.isInteger(slots) || slots < 1 || slots > 20) throw bad('Slot per sesi harus 1 sampai 20');
    let id = typeof q.id === 'string' && /^[a-f0-9]{6,16}$/.test(q.id) && !ids.has(q.id) ? q.id : null;
    while (!id || ids.has(id)) id = crypto.randomBytes(4).toString('hex');
    ids.add(id);
    return { id, start: start.padStart(5, '0'), end: end.padStart(5, '0'), repeat, date, days, slots };
  });
}

// Satu sesi = satu antrean pada satu hari: jendela [start, end) dengan `slots` video yang boleh diunggah.
function sessionsOn(queues, tz, y, m, d) {
  const key = `${y}-${pad(m)}-${pad(d)}`;
  const out = [];
  for (const q of queues) {
    if (q.repeat === 'date' && q.date !== key) continue;
    if (q.repeat === 'weekly' && !q.days.includes(weekday(y, m, d))) continue;
    const [sh, sm] = q.start.split(':').map(Number);
    const [eh, em] = q.end.split(':').map(Number);
    out.push({ queue: q, key: `${q.id}:${key}`, slots: q.slots, start: zonedTime(y, m, d, sh, sm, tz), end: zonedTime(y, m, d, eh, em, tz) });
  }
  return out.sort((a, b) => a.start - b.start);
}
// Sesi yang sedang terbuka saat ini.
function openSessions(queues, tz, now = Date.now()) {
  const p = tzParts(now, tz);
  return sessionsOn(queues, tz, p.y, p.m, p.d).filter((s) => s.start <= now && now < s.end);
}
// Kapan sesi berikutnya dibuka (null bila tidak ada dalam 62 hari).
function nextSessionStart(queues, tz, now = Date.now()) {
  const p0 = tzParts(now, tz);
  for (let i = 0; i < 63; i++) {
    const b = new Date(Date.UTC(p0.y, p0.m - 1, p0.d + i));
    const next = sessionsOn(queues, tz, b.getUTCFullYear(), b.getUTCMonth() + 1, b.getUTCDate()).find((s) => s.start > now);
    if (next) return next.start;
  }
  return null;
}
// Perkiraan jam tayang untuk `n` video yang menunggu, mengikuti slot sesi yang masih kosong.
function estimate(queues, tz, n, used = new Map(), now = Date.now()) {
  const out = [];
  const p0 = tzParts(now, tz);
  for (let i = 0; i < 63 && out.length < n; i++) {
    const b = new Date(Date.UTC(p0.y, p0.m - 1, p0.d + i));
    for (const s of sessionsOn(queues, tz, b.getUTCFullYear(), b.getUTCMonth() + 1, b.getUTCDate())) {
      if (s.end <= now) continue;
      for (let k = s.slots - (used.get(s.key) || 0); k > 0 && out.length < n; k--) out.push(Math.max(s.start, now));
    }
  }
  return out;
}
// Antrean tanggal yang tugasnya selesai: tanggalnya lewat, jamnya habis, atau semua slot terpakai dan uploadnya beres.
function finishedDateQueues(queues, tz, now, used = new Map(), busy = new Map()) {
  const today = dayKey(now, tz);
  return queues.filter((q) => {
    if (q.repeat !== 'date') return false;
    if (q.date < today) return true;
    if (q.date > today) return false;
    const [y, m, d] = q.date.split('-').map(Number);
    const [eh, em] = q.end.split(':').map(Number);
    const key = `${q.id}:${q.date}`;
    return now >= zonedTime(y, m, d, eh, em, tz) || ((used.get(key) || 0) >= q.slots && !(busy.get(key) || 0));
  });
}
// Nama singkat antrean untuk log: "12:00-15:00 setiap hari", "12:00-15:00 setiap Senin, Rabu" atau "12:00-15:00 pada 2026-12-10".
const queueText = (q) => `${q.start}-${q.end} ${q.repeat === 'daily' ? 'setiap hari' : q.repeat === 'weekly' ? `setiap ${[...q.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAY_NAMES[d]).join(', ')}` : `pada ${q.date}`}`;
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
  const hashtags = (tpl.hashtags || []).map((h) => (String(h).startsWith('#') ? h : `#${h}`)).filter((h) => p === 'youtube' || h.toLowerCase() !== '#shorts');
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

// Kanal yang sudah pasti postingannya: tidak boleh diganti lewat sinkron. Tayang tanpa statistik belum pasti.
const isFixed = (t) => !!t && (['uploading', 'withdrawn'].includes(t.status) || (t.status === 'done' && !t.noStats));
// Platform (selain yang sedang ditautkan) tempat kedua video punya postingan berbeda; null bila bisa digabung.
function mergeConflict(job, note, platform) {
  const mine = (job.publish && job.publish.targets) || {};
  return Object.keys(note.publish.targets).find((p) => p !== platform && isFixed(mine[p]) && mine[p].postId !== note.publish.targets[p].postId) || null;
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
    this.thumbBusy = new Set(); // "jobId:platform:thumbnail" yang sedang dipasang ulang
    this.statsBusy = false;
    this.used = new Map(); // nonce state OAuth yang sudah dipakai
    this.stateKey = crypto.randomBytes(32);
    this.autoStart = autoStart;
    this.statsMs = cfg.mockSocial ? 15000 / Math.max(0.05, cfg.mockSpeed || 1) : cfg.statsIntervalHours * 3600e3;

    if (!store.data.settings.social) store.data.settings.social = { pausedAll: false };
    for (const div of store.data.divisions) ensureSocial(div);
    // Upload yang terputus karena server mati: lanjutkan (sesi upload disimpan), jangan mulai dari nol.
    for (const job of store.data.jobs) {
      const pub = job.publish;
      if (!pub) continue;
      // Persetujuan sudah dihapus. Video yang dulu menunggu disetujui ditahan (bukan diunggah otomatis) sampai CEO memutuskan.
      if (pub.status === 'waiting_approval') pub.status = 'held';
      if (pub.status === 'rejected') pub.status = 'cancelled';
      delete pub.autoApproveAt;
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
    clearTimeout(this._sessionTimer);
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
    // Video yang sudah tayang di satu kanal tidak boleh ditimpa walau statusnya sedang menunggu kanal baru.
    if (job.publish && (['published', 'partial', 'uploading', 'withdrawn'].includes(job.publish.status) || hasLive(job.publish))) {
      this._log(job, 'Video ini sudah pernah diunggah; revisi tidak diunggah ulang otomatis.');
      return;
    }
    const now = Date.now();
    const pub = {
      status: 'queued',
      createdAt: now,
      queuedAt: now,
      scheduledAt: 0,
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
    this._admit(job, div);
  }

  // Video yang siap terbit masuk alur: tanpa antrean langsung terbit; dengan antrean masuk ke antrean yang
  // bisa menampungnya (paling cepat tayang), atau menunggu di rak bila tidak ada yang bisa.
  _admit(job, div) {
    const pub = job.publish;
    const now = Date.now();
    pub.queuedAt = now;
    pub.error = null;
    pub.etaAt = 0;
    delete pub.session;
    delete pub.queueId;
    if (div.social.queues.length) {
      const q = this._pickQueue(div, now, job.id);
      if (q) this._place(job, q);
      else this._shelve(job, 'Belum ada antrean yang bisa menampung video ini; video menunggu di rak.');
    } else {
      pub.status = 'scheduled';
      pub.scheduledAt = now;
      this._log(job, 'Tidak ada antrean; langsung diterbitkan.');
      this._event(job, 'scheduled');
    }
    setImmediate(() => this.tick());
  }
  // Taruh video di antrean tertentu (menunggu sesi antrean itu).
  _place(job, q) {
    const pub = job.publish;
    pub.status = 'queued';
    pub.queueId = q.id;
    pub.scheduledAt = 0;
    pub.queuedAt = Date.now();
    pub.etaAt = 0;
    pub.error = null;
    delete pub.session;
    this._log(job, `Masuk antrean ${queueText(q)}; diunggah saat sesi antrean terbuka.`);
    this._event(job, 'queued');
  }
  // Kembalikan video ke rak: tidak ada di antrean mana pun dan tidak diunggah otomatis.
  _shelve(job, why) {
    const pub = job.publish;
    if (hasLive(pub)) return this._revertToLive(job, why);
    pub.status = 'held';
    pub.scheduledAt = 0;
    pub.etaAt = 0;
    delete pub.queueId;
    delete pub.session;
    this._log(job, why);
    this._event(job, 'held');
  }
  // Video yang sudah tayang di kanal lain tidak boleh jadi "di rak" atau "dibatalkan" hanya karena kanal barunya
  // batal: kanal yang belum tayang dibuang dan video kembali berstatus tayang. Kanal baru bisa ditambah lagi nanti.
  _revertToLive(job, why) {
    const pub = job.publish;
    dropPending(pub);
    pub.scheduledAt = 0;
    pub.etaAt = 0;
    delete pub.queueId;
    delete pub.session;
    delete pub.backfill;
    aggregateStatus(pub);
    if (job.status === 'done' && ['published', 'partial'].includes(pub.status)) job.activity = pub.status === 'partial' ? 'Tayang di sebagian kanal' : 'Selesai, sudah tayang';
    this._log(job, `${why} Video tetap tayang di kanal yang sudah ada.`);
    return job;
  }
  // Antrean tanggal hanya menampung sebanyak slotnya; antrean harian dan hari tertentu tanpa batas. `used` = pemakaian slot per sesi.
  _accepts(div, q, now, used, excludeId) {
    if (q.repeat !== 'date') return true;
    if (finishedDateQueues([q], div.social.tz, now, used).length) return false;
    const waiting = this.store.data.jobs.filter((j) => j.id !== excludeId && j.divisionId === div.id && j.publish && j.publish.status === 'queued' && j.publish.queueId === q.id).length;
    return waiting + (used.get(`${q.id}:${q.date}`) || 0) < q.slots;
  }
  // Antrean yang bisa menampung dan paling cepat mengunggah satu video lagi; null bila tidak ada.
  _pickQueue(div, now, excludeId) {
    const { used } = this._sessionStats(div.id);
    let best = null;
    for (const q of div.social.queues) {
      if (!this._accepts(div, q, now, used, excludeId)) continue;
      const n = this.store.data.jobs.filter((j) => j.id !== excludeId && j.divisionId === div.id && j.publish && j.publish.status === 'queued' && j.publish.queueId === q.id).length;
      const at = estimate([q], div.social.tz, n + 1, used, now)[n];
      if (at === undefined) continue;
      if (!best || at < best.at || (at === best.at && n < best.n)) best = { q, at, n };
    }
    return best && best.q;
  }
  // Antrean dihapus: semua video yang menunggu di dalamnya kembali ke rak.
  _releaseQueues(div, ids) {
    let n = 0;
    for (const j of this.store.data.jobs) {
      const pub = j.divisionId === div.id && j.publish;
      if (pub && pub.status === 'queued' && ids.includes(pub.queueId)) {
        this._shelve(j, 'Antrean dihapus; video dikembalikan ke rak.');
        n++;
      }
    }
    return n;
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

  // Bahan publikasi untuk kanal yang baru ditambahkan: bagian kanal itu di publikasi.json bila ada,
  // kalau tidak diturunkan dari kanal yang sudah tayang. Keduanya lewat template divisi.
  _metaFor(job, div, platform) {
    let raw = null;
    try {
      const v = (JSON.parse(fs.readFileSync(path.join(job.dir, 'publikasi.json'), 'utf8')) || {})[platform];
      const text = v && typeof v === 'object' && (platform === 'youtube' ? v.title : v.caption || v.description);
      if (String(text || '').trim()) raw = v;
    } catch {
      raw = null;
    }
    raw = raw || deriveMeta(platform, job.publish, job);
    return raw ? mergeTemplate(platform, raw, div, job) : null;
  }

  // Terbitkan video yang sudah ada ke kanal yang baru ditambahkan divisi. Kanal yang sudah tayang tidak disentuh.
  // mode "queue": video tayang masuk antrean `queueId` (video baru tetap didahulukan); video yang belum tayang
  // cukup ditambah targetnya dan tetap di tempatnya. mode "now": hanya satu video, langsung diunggah.
  extend(divisionId, { platform, jobIds, mode, queueId } = {}) {
    const div = this.store.division(divisionId);
    if (!div) throw this._err('Divisi tidak ditemukan', 404);
    ensureSocial(div);
    const name = PLATFORM_NAME[platform] || platform;
    const adapter = this.adapters[platform];
    if (!adapter) throw this._err(`${name} belum tersedia`);
    if (!div.social.targets.includes(platform)) throw this._err(`${name} bukan platform tujuan divisi ini. Atur di Sosmed, Akun & Pengaturan.`, 409);
    const acc = div.social.accounts[platform];
    if (!acc || !acc.connected || acc.error) throw this._err(`Akun ${name} divisi ini belum dihubungkan`, 409);
    const ids = [...new Set([].concat(jobIds || []).map(String))];
    if (!ids.length) throw this._err('Pilih video yang ingin diterbitkan');
    if (ids.length > 100) throw this._err('Maksimal 100 video sekali jalan');
    mode = mode === 'now' ? 'now' : 'queue';
    if (mode === 'now' && ids.length > 1) throw this._err('Terbitkan sekarang hanya untuk satu video. Untuk beberapa video, pilih antrean.');
    const q = mode === 'queue' && queueId ? div.social.queues.find((x) => x.id === queueId) : null;
    if (mode === 'queue' && queueId && !q) throw this._err('Antrean tidak ditemukan', 404);
    const now = Date.now();
    const { used } = this._sessionStats(div.id);
    const results = {};
    const jobs = [];
    for (const id of ids) {
      const job = this.store.job(id);
      const fail = (error) => (results[id] = { ok: false, error });
      if (!job || job.divisionId !== div.id) {
        fail('Video tidak ditemukan di divisi ini');
        continue;
      }
      const issue = extendIssue(job, platform);
      if (issue) {
        fail(issue);
        continue;
      }
      const filePath = path.join(job.dir, 'final.mp4');
      if ([...this.active].some((k) => k.startsWith(`${job.id}:`))) fail('Video ini sedang diunggah atau ditarik. Tunggu selesai dulu.');
      else if (!fs.existsSync(filePath)) fail('final.mp4 tidak ditemukan. Pulihkan file kerja dari arsip dulu.');
      else {
        const pub = job.publish;
        const live = hasLive(pub);
        const needsSlot = live && mode === 'queue';
        let meta = null;
        let problem = null;
        if (needsSlot && !q) problem = 'Pilih antrean dulu. Divisi tanpa antrean bisa menerbitkan satu video sekarang.';
        else if (needsSlot && !this._accepts(div, q, now, used, job.id)) problem = 'Antrean ini sudah penuh atau sesinya sudah lewat';
        else if (!(meta = this._metaFor(job, div, platform))) problem = 'Bahan caption tidak ditemukan';
        else {
          const issues = adapter.validate(job, div, filePath, { ...meta, privacyStatus: (div.social.visibility && div.social.visibility[platform]) || 'public' });
          if (issues.length) problem = issues.join('; ');
        }
        if (problem) {
          fail(problem);
          continue;
        }
        pub.targets[platform] = { status: 'pending', attempts: 0, nextTryAt: 0, uploadSession: null, postId: null, url: null, publishedAt: 0, error: null, progress: 0 };
        pub.meta[platform] = meta;
        if (!live) {
          this._log(job, `Kanal ${name} ditambahkan; diunggah bersama kanal lain.`);
        } else {
          pub.backfill = true;
          this._log(job, `Video yang sudah tayang diterbitkan juga ke ${name}.`);
          if (mode === 'now') {
            pub.status = 'scheduled';
            pub.scheduledAt = now;
            pub.etaAt = 0;
            delete pub.queueId;
            delete pub.session;
            job.activity = `Menerbitkan ke ${name}`;
            this._event(job, 'scheduled');
          } else {
            this._place(job, q);
            job.activity = `Tayang, menunggu antrean ${name}`;
          }
        }
        results[id] = { ok: true };
        jobs.push(job);
        this.orch.changed(job);
      }
    }
    if (jobs.length) {
      this.store.save();
      setImmediate(() => this.tick());
    }
    return { results, jobs };
  }

  // ---------- sinkron dari kanal ----------
  // Judul-judul yang dikenal sebuah video, untuk dicocokkan dengan judul atau caption di kanal mana pun: video yang
  // sama bisa memakai judul YouTube di Facebook. Berkas yang sudah diarsipkan tetap menyisakan 04-publikasi.md.
  _titlesOf(job) {
    const out = [];
    const add = (v) => {
      if (!v || typeof v !== 'object') return;
      if (v.title) out.push(v.title);
      out.push(captionTitle(v.caption || (v.title ? '' : v.description)));
    };
    Object.values((job.publish && job.publish.meta) || {}).forEach(add);
    try {
      const o = JSON.parse(fs.readFileSync(path.join(job.dir, 'publikasi.json'), 'utf8')) || {};
      for (const p of PLATFORM_IDS) add(o[p]);
    } catch {
      /* tidak ada atau rusak */
    }
    try {
      const md = parsePublikasiMd(fs.readFileSync(path.join(job.dir, '04-publikasi.md'), 'utf8'));
      if (md && md.youtube) out.push(md.youtube.title);
    } catch {
      /* tidak ada */
    }
    out.push(job.title, job.topic);
    return [...new Set(out.filter(Boolean).map(String))];
  }
  // Durasi dari berkas, atau dari kanal lain tempat video ini sudah ditautkan (catatan tanpa berkas).
  _durationOf(job) {
    try {
      const info = inspectMp4(path.join(job.dir, 'final.mp4'));
      if (info && Number.isFinite(info.duration)) return info.duration;
    } catch {
      /* berkas tidak ada */
    }
    const t = Object.values((job.publish && job.publish.targets) || {}).find((x) => Number.isFinite(x.duration));
    return t ? t.duration : null;
  }
  // Alasan video ini belum boleh ditautkan ke postingan di `platform`; null bila boleh. Yang tayang tanpa statistik
  // (draf TikTok yang lalu ditayangkan sendiri, misalnya) boleh ditautkan ke postingan aslinya.
  _linkable(job, platform) {
    const t = job.publish && job.publish.targets && job.publish.targets[platform];
    if (job.status !== 'done') return 'Video ini sedang diproses atau direvisi';
    if (isFixed(t)) return t.status === 'withdrawn' ? 'Video ini sudah ditarik dari kanal itu. Pakai Unggah ulang.' : 'Video ini sudah tercatat di kanal itu';
    if ([...this.active].some((k) => k.startsWith(`${job.id}:`))) return 'Video ini sedang diunggah atau ditarik. Tunggu selesai dulu.';
    return null;
  }
  // Video yang sudah memakai postingan ini di `platform` (divisi mana pun).
  _ownerOf(platform, postId, exceptId) {
    return this.store.data.jobs.find((j) => j.id !== exceptId && j.publish && j.publish.targets && j.publish.targets[platform] && j.publish.targets[platform].postId === postId);
  }
  async _syncSession(divisionId, platform) {
    const div = this.store.division(divisionId);
    if (!div) throw this._err('Divisi tidak ditemukan', 404);
    ensureSocial(div);
    const name = PLATFORM_NAME[platform] || platform;
    const adapter = this.adapters[platform];
    if (!adapter || typeof adapter.listPosts !== 'function' || typeof adapter.getPosts !== 'function') throw this._err(`Sinkron dari kanal belum tersedia untuk ${name}`, 409);
    const acc = div.social.accounts[platform];
    if (!acc || !acc.connected || acc.error) throw this._err(`Akun ${name} divisi ini belum dihubungkan`, 409);
    let tokens;
    try {
      tokens = await this._ensureTokens(div, platform);
    } catch (e) {
      if (e.auth) this._accountError(div, platform, String(e.message).slice(0, 300));
      throw this._err(String(e.message).slice(0, 300), e.waitAccount ? 409 : 502);
    }
    return { div, adapter, tokens, name };
  }
  // Membaca kanal. Izin baca yang kurang tidak menandai akun rusak, karena unggahan ke akun itu masih bisa berjalan;
  // hanya token yang benar-benar mati yang ditandai.
  async _readChannel(div, platform, fn) {
    try {
      return await fn();
    } catch (e) {
      const msg = String(e.message || e).slice(0, 300);
      if (e.tokenDead || (e.auth && e.status === 401 && e.reason !== 'scope_not_authorized')) this._accountError(div, platform, msg);
      throw this._err(msg, 502);
    }
  }
  // Hanya membaca: daftar video di kanal dicocokkan dengan video divisi yang belum tercatat tayang di sana.
  // others: ada di kanal, belum ada di rak (similar = judul video rak yang mirip). recorded: milik catatan tanpa berkas
  // di divisi ini, yang bisa digabung ke video lain.
  async scanChannel(divisionId, platform) {
    const { div, adapter, tokens } = await this._syncSession(divisionId, platform);
    const { posts, truncated } = await this._readChannel(div, platform, () => adapter.listPosts({ tokens }));
    const owners = new Map();
    for (const j of this.store.data.jobs) {
      const t = j.publish && j.publish.targets && j.publish.targets[platform];
      if (t && t.postId) owners.set(t.postId, j);
    }
    const note = (p) => {
      const o = owners.get(p.id);
      return o && o.external && o.divisionId === div.id ? o : null;
    };
    const free = posts.filter((p) => (!owners.has(p.id) || note(p)) && (!p.channelId || !tokens.account || p.channelId === tokens.account.id));
    const jobs = this.store.data.jobs.filter((j) => j.divisionId === div.id && !this._linkable(j, platform));
    const matches = matchPosts(jobs.map((j) => ({ id: j.id, titles: this._titlesOf(j), duration: this._durationOf(j) })), free);
    const shape = (p) => p && { id: p.id, title: p.title, url: p.url, publishedAt: p.publishedAt, duration: p.duration, views: p.views, privacy: p.privacy, note: note(p) ? note(p).title : undefined };
    const byId = new Map(jobs.map((j) => [j.id, j]));
    const titleOf = (j) => j.title || j.topic || '';
    const rows = matches.map((m) => ({ jobId: m.jobId, title: titleOf(byId.get(m.jobId)), duration: this._durationOf(byId.get(m.jobId)), status: m.status, post: shape(m.post), alternatives: m.alternatives.map(shape) }));
    const matched = new Set(rows.filter((r) => r.status === 'match').map((r) => r.post.id));
    const similar = new Map();
    for (const r of rows) if (r.status === 'check') for (const a of r.alternatives) similar.set(a.id, [...(similar.get(a.id) || []), r.title]);
    const left = free.filter((p) => !matched.has(p.id));
    return {
      platform, total: posts.length, truncated, rows,
      others: left.filter((p) => !note(p)).map((p) => ({ ...shape(p), similar: similar.get(p.id) || [] })),
      recorded: left.filter(note).map(shape),
    };
  }
  // Tandai video sebagai sudah tayang di postingan yang dipilih. Tidak ada yang diunggah. Server mengecek ulang
  // setiap postingan ke platform: harus milik kanal divisi ini dan belum dipakai video lain. Postingan milik catatan
  // tanpa berkas digabungkan ke video yang dipilih, supaya satu video hanya dihitung sekali.
  async linkPosts(divisionId, { platform, links } = {}) {
    const { div, adapter, tokens, name } = await this._syncSession(divisionId, platform);
    const list = [].concat(links || []).slice(0, 100);
    if (!list.length) throw this._err('Pilih video yang ingin ditandai tayang');
    const results = {};
    const todo = [];
    for (const l of list) {
      const jobId = String(l && l.jobId);
      const id = parsePostUrl(platform, l && (l.post || l.postId));
      const job = this.store.job(jobId);
      if (!job || job.divisionId !== div.id) results[jobId] = { ok: false, error: 'Video tidak ditemukan di divisi ini' };
      else if (!id) results[jobId] = { ok: false, error: `Tautan atau ID ${name} tidak dikenal. Pakai tautan lengkap ke videonya, atau pilih dari daftar video kanal.` };
      else if (todo.some((t) => t.id === id)) results[jobId] = { ok: false, error: 'Postingan yang sama dipilih untuk dua video' };
      else todo.push({ job, id });
    }
    const fetched = todo.length ? await this._readChannel(div, platform, () => adapter.getPosts({ tokens, ids: todo.map((t) => t.id) })) : [];
    const now = Date.now();
    const jobs = [];
    const seen = new Set();
    for (const { job, id } of todo) {
      const fail = (error) => (results[job.id] = { ok: false, error });
      const post = fetched.find((p) => p.id === id || p.code === id);
      // Dicek ulang setelah menunggu platform: status video bisa berubah selama itu.
      const issue = this.store.job(job.id) ? this._linkable(job, platform) : 'Video tidak ditemukan di divisi ini';
      const owner = post && this._ownerOf(platform, post.id, job.id);
      if (issue) fail(issue);
      else if (!post) fail(`Postingan tidak ditemukan di kanal ${name} divisi ini`);
      else if (tokens.account && post.channelId && post.channelId !== tokens.account.id) fail(`Postingan ini bukan milik kanal ${name} yang terhubung ke divisi ini`);
      else if (seen.has(post.id)) fail('Postingan yang sama dipilih untuk dua video');
      else if (owner && !(owner.external && owner.divisionId === div.id)) fail(`Postingan ini sudah tercatat di video lain: ${owner.title || owner.id}`);
      else if (owner && mergeConflict(job, owner, platform)) fail(`Tidak bisa digabung dengan catatan "${owner.title}": keduanya punya postingan berbeda di ${PLATFORM_NAME[mergeConflict(job, owner, platform)]}`);
      else {
        if (owner) this._mergeNote(job, owner, now);
        this._markLive(job, platform, post, tokens, now);
        seen.add(post.id);
        results[job.id] = { ok: true };
        jobs.push(job);
      }
    }
    this._afterSync(platform, jobs);
    return { results, jobs };
  }
  // Masukkan video yang hanya ada di kanal ke rak sebagai catatan tanpa berkas, supaya statistiknya ikut terpantau.
  // Tidak ada yang diunggah atau diunduh. Hasil per postingan, dengan kunci seperti yang dikirim pemanggil.
  async adoptPosts(divisionId, { platform, posts } = {}) {
    const { div, adapter, tokens, name } = await this._syncSession(divisionId, platform);
    const list = [...new Set([].concat(posts || []).map(String))];
    if (!list.length) throw this._err('Pilih video yang ingin dimasukkan ke rak');
    if (list.length > 100) throw this._err('Maksimal 100 video sekali jalan');
    const results = {};
    const todo = [];
    for (const key of list) {
      const id = parsePostUrl(platform, key);
      if (id) todo.push({ key, id });
      else results[key] = { ok: false, error: `Tautan atau ID ${name} tidak dikenal` };
    }
    const fetched = todo.length ? await this._readChannel(div, platform, () => adapter.getPosts({ tokens, ids: todo.map((t) => t.id) })) : [];
    const now = Date.now();
    const jobs = [];
    // Dari sini tidak ada jeda: dua permintaan bersamaan tidak bisa membuat catatan ganda.
    if (!this.store.division(div.id)) throw this._err('Divisi tidak ditemukan', 404);
    for (const { key, id } of todo) {
      const post = fetched.find((p) => p.id === id || p.code === id);
      const owner = post && this._ownerOf(platform, post.id);
      const fail = (error) => (results[key] = { ok: false, error });
      if (!post) fail(`Postingan tidak ditemukan di kanal ${name} divisi ini`);
      else if (tokens.account && post.channelId && post.channelId !== tokens.account.id) fail(`Postingan ini bukan milik kanal ${name} yang terhubung ke divisi ini`);
      else if (owner) fail(`Postingan ini sudah tercatat di rak: ${owner.title || owner.id}`);
      else {
        const job = this.orch.adoptJob(div, { title: post.title || captionTitle(post.text), createdAt: post.publishedAt || now });
        this._markLive(job, platform, post, tokens, now, true);
        results[key] = { ok: true, jobId: job.id };
        jobs.push(job);
      }
    }
    this._afterSync(platform, jobs);
    return { results, jobs };
  }
  _afterSync(platform, jobs) {
    if (!jobs.length) return;
    this.store.save();
    for (const j of jobs) this.orch.changed(j);
    setImmediate(() => this.tick());
    // Daftar Facebook dan Instagram tidak memuat views: ambil segera, tanpa menahan jawaban ke layar.
    if (jobs.some((j) => !j.publish.stats[platform].updatedAt)) setImmediate(() => this.statsTick());
  }
  _pubOf(job, now) {
    const pub = job.publish || (job.publish = { status: 'published', createdAt: now, queuedAt: now, scheduledAt: 0, meta: {}, metaSource: 'sinkron', targets: {}, stats: {}, error: null });
    pub.targets = pub.targets || {};
    pub.meta = pub.meta || {};
    pub.stats = pub.stats || {};
    return pub;
  }
  // Pindahkan semua kanal dan riwayat statistik dari catatan tanpa berkas ke `job`, lalu hapus catatannya.
  _mergeNote(job, note, now) {
    const pub = this._pubOf(job, now);
    for (const [p, t] of Object.entries(note.publish.targets)) {
      if (isFixed(pub.targets[p])) continue;
      pub.targets[p] = t;
      if (note.publish.stats[p]) pub.stats[p] = note.publish.stats[p];
      if (!pub.meta[p] && note.publish.meta[p]) pub.meta[p] = note.publish.meta[p];
    }
    this._log(job, `Digabung dengan catatan kanal "${note.title}".`);
    this.orch.removeJob(note.id);
  }
  _markLive(job, platform, post, tokens, now, adopted = false) {
    const name = PLATFORM_NAME[platform] || platform;
    const pub = this._pubOf(job, now);
    const same = pub.targets[platform] && pub.targets[platform].postId === post.id;
    const history = (same && pub.stats[platform] && pub.stats[platform].history) || [];
    pub.targets[platform] = {
      status: 'done', attempts: 0, nextTryAt: 0, uploadSession: null, postId: post.id, url: post.url || null, publishedAt: post.publishedAt || now,
      error: null, progress: 1, linked: true, noStats: false, accountId: tokens.account && tokens.account.id, duration: Number.isFinite(post.duration) ? post.duration : null,
    };
    if (!pub.meta[platform]) pub.meta[platform] = platform === 'youtube' ? { title: post.title, description: post.description || '', tags: post.tags || [] } : { caption: post.text || post.title || '' };
    if (job.external && platform === 'youtube' && post.title) job.title = post.title.slice(0, 120); // judul lebih jelas daripada caption
    // Tanpa angka dari daftar kanal: updatedAt 0 membuat statsTick mengambilnya pada putaran berikutnya.
    if (Number.isFinite(post.views)) pub.stats[platform] = { views: post.views, likes: post.likes || 0, comments: post.comments || 0, updatedAt: now, history: [...history, [now, post.views]].slice(-MAX_HISTORY) };
    else pub.stats[platform] = { views: 0, likes: 0, comments: 0, ...(same ? pub.stats[platform] : {}), updatedAt: 0, history };
    // Video yang sudah ada di antrean atau rak tidak boleh terunggah lagi ke kanal yang sama.
    const pending = Object.values(pub.targets).some((t) => ['pending', 'error', 'waiting_account'].includes(t.status));
    if (pending) {
      if (['cancelled', 'failed'].includes(pub.status)) pub.status = 'held';
    } else {
      pub.scheduledAt = 0;
      pub.etaAt = 0;
      delete pub.queueId;
      delete pub.session;
      delete pub.backfill;
      aggregateStatus(pub);
    }
    if (!job.external && job.status === 'done' && ['published', 'partial'].includes(pub.status)) job.activity = 'Selesai, sudah tayang';
    this._log(job, adopted ? `Dicatat dari kanal ${name}, tanpa file: ${post.url || post.id}` : `Ditandai sudah tayang di ${name} dari kanal (tidak diunggah ulang): ${post.url || post.id}`);
  }

  // ---------- aksi ----------
  publishNow(jobId) {
    const job = this._job(jobId);
    const pub = job.publish;
    if (!['queued', 'held', 'scheduled', 'failed', 'partial', 'cancelled'].includes(pub.status)) throw this._err('Video ini sedang diunggah atau sudah tayang', 409);
    if (!Object.keys(pub.meta || {}).length) throw this._err('Bahan publikasi belum ada. Kerjakan ulang QC dulu.', 409);
    for (const t of Object.values(pub.targets)) if (['failed', 'error'].includes(t.status)) Object.assign(t, { status: 'pending', attempts: 0, nextTryAt: 0, error: null });
    pub.status = 'scheduled';
    pub.scheduledAt = Date.now();
    pub.error = null;
    pub.etaAt = 0;
    delete pub.queueId;
    this._log(job, 'Diminta terbit sekarang, di luar antrean.');
    this._event(job, 'scheduled');
    setImmediate(() => this.tick());
    return job;
  }
  cancel(jobId) {
    const job = this._job(jobId);
    const pub = job.publish;
    if (!['queued', 'held', 'scheduled', 'failed'].includes(pub.status)) throw this._err('Video ini tidak bisa dibatalkan sekarang', 409);
    if (hasLive(pub)) {
      this._revertToLive(job, 'Penerbitan ke kanal baru dibatalkan.');
      this._event(job, 'cancelled');
      return job;
    }
    pub.status = 'cancelled';
    pub.etaAt = 0;
    delete pub.queueId;
    this._log(job, 'Publikasi dibatalkan.');
    this._event(job, 'cancelled');
    return job;
  }
  // Masukkan lagi video yang ditahan, dibatalkan, atau gagal ke alur normal (antrean, atau langsung terbit bila tanpa antrean).
  requeue(jobId) {
    const job = this._job(jobId);
    const pub = job.publish;
    if (!['held', 'cancelled', 'failed'].includes(pub.status)) throw this._err('Video ini tidak bisa dimasukkan ke antrean sekarang', 409);
    if (!Object.keys(pub.meta || {}).length) throw this._err('Bahan publikasi belum ada. Kerjakan ulang QC dulu.', 409);
    const div = this.store.division(job.divisionId);
    if (!div) throw this._err('Divisi video ini sudah dihapus', 409);
    for (const t of Object.values(pub.targets)) if (['failed', 'error'].includes(t.status)) Object.assign(t, { status: 'pending', attempts: 0, nextTryAt: 0, error: null });
    ensureSocial(div);
    this._admit(job, div);
    return job;
  }
  // Masukkan video dari rak (atau pindahkan dari antrean lain) ke antrean pilihan.
  assign(jobId, queueId) {
    const job = this._job(jobId);
    const pub = job.publish;
    if (!['held', 'cancelled', 'failed', 'queued'].includes(pub.status)) throw this._err('Video ini tidak bisa dimasukkan ke antrean sekarang', 409);
    if (!Object.keys(pub.meta || {}).length) throw this._err('Bahan publikasi belum ada. Kerjakan ulang QC dulu.', 409);
    const div = this.store.division(job.divisionId);
    if (!div) throw this._err('Divisi video ini sudah dihapus', 409);
    ensureSocial(div);
    const q = div.social.queues.find((x) => x.id === queueId);
    if (!q) throw this._err('Antrean tidak ditemukan', 404);
    if (pub.status === 'queued' && pub.queueId === q.id) return job;
    const { used } = this._sessionStats(div.id);
    if (!this._accepts(div, q, Date.now(), used, job.id)) throw this._err('Antrean ini sudah penuh atau sesinya sudah lewat', 409);
    for (const t of Object.values(pub.targets)) if (['failed', 'error'].includes(t.status)) Object.assign(t, { status: 'pending', attempts: 0, nextTryAt: 0, error: null });
    this._place(job, q);
    setImmediate(() => this.tick());
    return job;
  }
  // Keluarkan video dari antrean; ia kembali ke rak.
  unqueue(jobId) {
    const job = this._job(jobId);
    if (job.publish.status !== 'queued') throw this._err('Video ini tidak sedang menunggu di antrean', 409);
    this._shelve(job, 'Dikeluarkan dari antrean; video kembali ke rak.');
    return job;
  }
  // Tarik video dari penayangan di kanal yang dipilih (kanal yang tayang saja). Kanal tanpa API hapus
  // (TikTok, atau kiriman ke draf) hanya ditandai ditarik; videonya dihapus sendiri di aplikasi platform.
  // Bila tidak ada kanal yang tayang lagi, video kembali ke rak dan tidak pernah diunggah otomatis.
  async withdraw(jobId, platforms) {
    const job = this._job(jobId);
    const pub = job.publish;
    const live = Object.entries(pub.targets).filter(([, t]) => t.status === 'done').map(([p]) => p);
    if (!live.length) throw this._err('Video ini tidak sedang tayang di kanal mana pun', 409);
    const want = platforms === 'all' || platforms === undefined ? live : [].concat(platforms).map(String);
    if (!want.length) throw this._err('Pilih kanal yang ingin ditarik');
    for (const p of want) if (!live.includes(p)) throw this._err(`${PLATFORM_NAME[p] || p} bukan kanal tempat video ini tayang`);
    const key = `${job.id}:withdraw`;
    if (pub.status === 'uploading' || [...this.active].some((k) => k.startsWith(`${job.id}:`))) throw this._err('Video ini sedang diunggah atau ditarik. Tunggu selesai dulu.', 409);
    const div = this.store.division(job.divisionId);
    this.active.add(key);
    const results = {};
    try {
      for (const p of [...new Set(want)]) {
        const t = pub.targets[p];
        const adapter = this.adapters[p];
        const manual = !adapter || typeof adapter.remove !== 'function' || !!t.draft;
        try {
          if (!manual) {
            if (!div) throw Object.assign(new Error('Divisi video ini sudah dihapus'), { permanent: true });
            const tokens = await this._ensureTokens(div, p);
            try {
              await adapter.remove({ tokens, postId: t.postId });
            } catch (e) {
              if (e.status !== 404) throw e; // sudah tidak ada di platform: tujuan tercapai
            }
          }
          Object.assign(t, { status: 'withdrawn', withdrawnAt: Date.now(), withdrawnManual: manual, error: null, progress: 0 });
          results[p] = { ok: true, manual };
          this._log(job, manual ? `Ditandai ditarik dari ${PLATFORM_NAME[p]}. Hapus videonya sendiri di aplikasi ${PLATFORM_NAME[p]}.` : `Ditarik dari penayangan ${PLATFORM_NAME[p]} (video dihapus dari kanal).`);
        } catch (e) {
          const msg = String(e.message || e).slice(0, 300);
          if (e.auth && div) this._accountError(div, p, msg);
          results[p] = { ok: false, error: msg };
          this._log(job, `✖ Gagal menarik dari ${PLATFORM_NAME[p]}: ${msg}`);
        }
      }
    } finally {
      this.active.delete(key);
    }
    const done = Object.values(results).some((r) => r.ok);
    if (done) {
      // Tidak ada kanal yang tayang lagi: kanal baru yang masih menunggu ikut dibatalkan, bukan naik sendiri.
      if (!hasLive(pub)) dropPending(pub);
      this._aggregate(job);
      if (pub.status === 'withdrawn') {
        pub.withdrawnAt = Date.now();
        pub.scheduledAt = 0;
        pub.etaAt = 0;
        delete pub.queueId;
        delete pub.session;
        job.activity = 'Ditarik dari penayangan, ada di rak';
        this._log(job, 'Semua kanal sudah ditarik; video kembali ke rak dan hanya bisa diunggah ulang manual.');
        this.notify({ title: `Video ditarik dari penayangan · ${(div && div.name) || ''}`.trim(), text: job.title || job.topic || '', url: `/?division=${job.divisionId}#sosmed` });
      }
      this._event(job, 'withdrawn', { platforms: Object.keys(results).filter((p) => results[p].ok) });
    }
    this.store.save();
    this.orch.changed(job);
    return { job, results };
  }
  // Unggah ulang manual kanal yang sudah ditarik. Tidak pernah dipanggil penjadwal: hanya lewat aksi CEO.
  republish(jobId, platforms) {
    const job = this._job(jobId);
    const pub = job.publish;
    const withdrawn = Object.entries(pub.targets).filter(([, t]) => t.status === 'withdrawn').map(([p]) => p);
    if (!withdrawn.length) throw this._err('Tidak ada kanal yang ditarik untuk diunggah ulang', 409);
    const want = platforms === undefined || platforms === 'all' ? withdrawn : [].concat(platforms).map(String);
    if (!want.length) throw this._err('Pilih kanal yang ingin diunggah ulang');
    for (const p of want) if (!withdrawn.includes(p)) throw this._err(`${PLATFORM_NAME[p] || p} tidak dalam keadaan ditarik`, 409);
    if (!fs.existsSync(path.join(job.dir, 'final.mp4'))) throw this._err('File video tidak ada di server ini, jadi tidak bisa diunggah ulang', 409);
    if (pub.status === 'uploading' || [...this.active].some((k) => k.startsWith(`${job.id}:`))) throw this._err('Video ini sedang diunggah atau ditarik. Tunggu selesai dulu.', 409);
    if (!Object.keys(pub.meta || {}).length) throw this._err('Bahan publikasi belum ada. Kerjakan ulang QC dulu.', 409);
    for (const p of want) {
      const t = pub.targets[p];
      Object.assign(t, { status: 'pending', attempts: 0, nextTryAt: 0, uploadSession: null, postId: null, url: null, publishedAt: 0, error: null, progress: 0, draft: false, noStats: false });
      delete t.thumbnail;
      delete t.notes;
      delete t.statsMiss;
      delete t.withdrawnAt;
      delete t.withdrawnManual;
      delete pub.stats[p];
    }
    pub.status = 'scheduled';
    pub.scheduledAt = Date.now();
    pub.etaAt = 0;
    pub.error = null;
    delete pub.queueId;
    delete pub.session;
    delete pub.withdrawnAt;
    this._log(job, `Diunggah ulang secara manual ke ${want.map((p) => PLATFORM_NAME[p]).join(', ')}, di luar antrean.`);
    this._event(job, 'scheduled');
    setImmediate(() => this.tick());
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
    if (!pub.targets[platform]) throw this._err('Platform ini bukan target video ini');
    // Terkunci per kanal: kanal yang sudah tayang atau sedang diunggah tidak bisa diubah, kanal baru yang menunggu masih bisa.
    if (['uploading', 'done'].includes(pub.targets[platform].status)) throw this._err('Caption tidak bisa diubah setelah upload dimulai', 409);
    const cur = { ...(pub.meta[platform] || {}) };
    if (platform === 'youtube') {
      if (b.title !== undefined) cur.title = clean(b.title, 100);
      if (b.description !== undefined) cur.description = clean(b.description, 4900);
      if (b.tags !== undefined) cur.tags = cleanTags(Array.isArray(b.tags) ? b.tags : String(b.tags).split(','));
      if (!cur.title) throw this._err('Judul wajib diisi');
      if (/[<>]/.test(cur.title) || /[<>]/.test(cur.description || '')) throw this._err('YouTube tidak menerima tanda < atau > di judul/deskripsi');
    } else if (b.caption !== undefined) cur.caption = clean(b.caption, 2200);
    pub.meta[platform] = cur;
    this._log(job, `Caption ${PLATFORM_NAME[platform]} diperbarui CEO.`);
    // Bahan yang tadinya gagal dibaca sekarang diisi manual: masuk alur normal.
    if (pub.status === 'failed' && pub.error) {
      const div = this.store.division(job.divisionId);
      if (div) this._admit(job, ensureSocial(div) && div);
    }
    return job;
  }
  // Tambah satu antrean (divalidasi sendiri, tidak terganggu antrean lain yang sudah ada).
  addQueue(divisionId, input) {
    const div = this.store.division(divisionId);
    if (!div) throw this._err('Divisi tidak ditemukan', 404);
    ensureSocial(div);
    if (div.social.queues.length >= 20) throw this._err('Maksimal 20 antrean per divisi', 400);
    const [q] = validateQueues([{ ...input, id: '' }], div.social.tz);
    while (div.social.queues.some((x) => x.id === q.id)) q.id = crypto.randomBytes(4).toString('hex');
    div.social.queues.push(q);
    this._divChanged(div);
    setImmediate(() => this.tick());
    return div;
  }
  // Hapus antrean; video yang menunggu di dalamnya kembali ke rak.
  removeQueue(divisionId, queueId) {
    const div = this.store.division(divisionId);
    if (!div) throw this._err('Divisi tidak ditemukan', 404);
    ensureSocial(div);
    if (!div.social.queues.some((q) => q.id === queueId)) throw this._err('Antrean tidak ditemukan', 404);
    this._releaseQueues(div, [queueId]);
    div.social.queues = div.social.queues.filter((q) => q.id !== queueId);
    this._divChanged(div);
    setImmediate(() => this.tick());
    return div;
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
    const { queues, visibility, template, ...rest } = input;
    Object.assign(div.social, rest);
    if (queues) {
      this._releaseQueues(div, div.social.queues.filter((q) => !queues.some((n) => n.id === q.id)).map((q) => q.id));
      div.social.queues = queues;
    }
    if (visibility) div.social.visibility = { ...div.social.visibility, ...visibility };
    if (template) div.social.template = { ...div.social.template, ...template };
    this._divChanged(div);
    setImmediate(() => this.tick()); // perubahan antrean atau jeda berlaku saat itu juga
    return div;
  }
  _fmt(t, div) {
    const tz = (div && div.social && validTz(div.social.tz) && div.social.tz) || 'Asia/Jakarta';
    return `${new Date(t).toLocaleString('id-ID', { timeZone: tz, weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} (${tz})`;
  }

  // ---------- penjadwal ----------
  // Pemakaian slot tiap sesi, dihitung dari job: `used` = video yang diambil sesi (belum dibatalkan),
  // `busy` = yang masih menunggu atau sedang diunggah.
  _sessionStats(divisionId) {
    const used = new Map();
    const busy = new Map();
    for (const j of this.store.data.jobs) {
      const pub = j.divisionId === divisionId && j.publish;
      if (!pub || !pub.session || ['cancelled', 'held', 'queued'].includes(pub.status)) continue;
      used.set(pub.session, (used.get(pub.session) || 0) + 1);
      if (['scheduled', 'uploading'].includes(pub.status)) busy.set(pub.session, (busy.get(pub.session) || 0) + 1);
    }
    return { used, busy };
  }
  // Pindahkan video yang menunggu ke "siap unggah": semuanya bila tanpa antrean, atau sesuai slot sesi yang terbuka.
  _promote(now) {
    for (const div of this.store.data.divisions) {
      ensureSocial(div);
      const { used, busy } = this._sessionStats(div.id);
      const done = finishedDateQueues(div.social.queues, div.social.tz, now, used, busy);
      if (done.length) {
        this._releaseQueues(div, done.map((q) => q.id)); // sisa video di antrean yang selesai kembali ke rak
        div.social.queues = div.social.queues.filter((q) => !done.includes(q));
        this._divChanged(div);
      }
      const queues = div.social.queues;
      let waiting = this.store.data.jobs
        .filter((j) => j.divisionId === div.id && j.publish && j.publish.status === 'queued')
        // Video baru didahulukan; video lama yang disusulkan ke kanal baru (backfill) mengisi slot sisa.
        .sort((a, b) => !!a.publish.backfill - !!b.publish.backfill || (a.publish.queuedAt || a.createdAt) - (b.publish.queuedAt || b.createdAt));
      if (!waiting.length) continue;
      const take = (job, session) => {
        const pub = job.publish;
        pub.status = 'scheduled';
        pub.scheduledAt = now;
        pub.etaAt = 0;
        if (session) pub.session = session;
        this._log(job, session ? 'Sesi antrean terbuka; mulai diunggah.' : 'Tidak ada antrean; langsung diterbitkan.');
        this._event(job, 'scheduled');
      };
      // Video yang antreannya tidak jelas (data lama): masukkan ke antrean yang bisa, atau kembalikan ke rak.
      if (queues.length) {
        for (const j of waiting) {
          if (queues.some((q) => q.id === j.publish.queueId)) continue;
          const q = this._pickQueue(div, now, j.id);
          if (q) this._place(j, q);
          else this._shelve(j, 'Antrean video ini tidak ada lagi; video dikembalikan ke rak.');
        }
        waiting = waiting.filter((j) => j.publish.status === 'queued');
      }
      if (this.pausedAll || div.social.paused) continue;
      if (!queues.length) {
        for (const j of waiting) take(j, null);
        continue;
      }
      // Tiap antrean mengambil videonya sendiri (urutan masuk) sesuai slot sesi yang terbuka.
      for (const s of openSessions(queues, div.social.tz, now)) {
        const mine = waiting.filter((j) => j.publish.queueId === s.queue.id);
        for (let free = s.slots - (used.get(s.key) || 0); free > 0 && mine.length; free--) take(mine.shift(), s.key);
      }
      // Perkiraan jam tayang video yang masih menunggu, per antrean (hanya disiarkan ke layar bila berubah).
      for (const q of queues) {
        const mine = waiting.filter((j) => j.publish.status === 'queued' && j.publish.queueId === q.id);
        const eta = estimate([q], div.social.tz, mine.length, used, now);
        mine.forEach((j, i) => {
          const at = eta[i] ? Math.floor(eta[i] / 60e3) * 60e3 : 0;
          if (j.publish.etaAt !== at) {
            j.publish.etaAt = at;
            this.orch.changed(j);
          }
        });
      }
    }
  }
  _armTimer() {
    clearTimeout(this._sessionTimer);
    if (!this.autoStart) return;
    const now = Date.now();
    let at = null;
    for (const div of this.store.data.divisions) {
      if (div.social.paused || !this.store.data.jobs.some((j) => j.divisionId === div.id && j.publish && j.publish.status === 'queued')) continue;
      const t = nextSessionStart(div.social.queues, div.social.tz, now);
      if (t && (at === null || t < at)) at = t;
    }
    if (at === null) return;
    this._sessionTimer = setTimeout(() => this.tick(), Math.min(2 ** 31 - 1, Math.max(500, at - now + 300)));
    if (this._sessionTimer.unref) this._sessionTimer.unref();
  }
  // Upload berjalan sendiri: tidak menunggu render Studio maupun upload divisi lain.
  // Dalam satu divisi hanya satu upload pada satu waktu supaya urutan antrean terjaga.
  tick() {
    if (this.pausedAll) return;
    const now = Date.now();
    this._promote(now);
    const limit = this.cfg.maxConcurrentUploads || 0; // 0 = tanpa batas global
    const busyDivs = new Set([...this.active].map((k) => (this.store.job(k.split(':')[0]) || {}).divisionId));
    const due = this.store.data.jobs.filter((j) => j.publish && j.publish.status === 'scheduled' && j.publish.scheduledAt <= now).sort((a, b) => a.publish.scheduledAt - b.publish.scheduledAt);
    for (const job of due) {
      if (limit && this.active.size >= limit) break;
      const div = this.store.division(job.divisionId);
      if (!div || div.social.paused || busyDivs.has(div.id)) continue;
      const entry = Object.entries(job.publish.targets).find(([, t]) => ['pending', 'error'].includes(t.status) && (t.nextTryAt || 0) <= now);
      if (!entry) continue;
      busyDivs.add(div.id);
      this._upload(job, div, entry[0]);
    }
    this._armTimer();
  }

  // Pasang thumbnail pada postingan yang sudah tayang. Kegagalan tidak membatalkan posting: video sudah tayang.
  async _applyThumbnail(job, platform, adapter, tokens, t, thumbnailPath) {
    if (!thumbnailPath || typeof adapter.setThumbnail !== 'function') return;
    try {
      await adapter.setThumbnail({ tokens, postId: t.postId, filePath: thumbnailPath });
      t.thumbnail = { status: 'set', error: null };
      this._log(job, `Thumbnail terpasang di ${PLATFORM_NAME[platform]}.`);
    } catch (e) {
      const msg = String(e.message || e).slice(0, 300);
      t.thumbnail = { status: 'failed', error: msg };
      this._log(job, `Thumbnail belum terpasang di ${PLATFORM_NAME[platform]}: ${msg}`);
    }
  }

  // Pasang ulang thumbnail final ke postingan yang sudah tayang, misalnya setelah kanal YouTube diverifikasi.
  async reapplyThumbnail(jobId, platform) {
    const job = this._job(jobId);
    const t = job.publish.targets[platform];
    const adapter = this.adapters[platform];
    const name = PLATFORM_NAME[platform] || platform;
    if (!t || t.status !== 'done' || !t.postId || t.draft) throw this._err(`Video ini belum tayang di ${name}`, 409);
    if (!adapter || typeof adapter.setThumbnail !== 'function') throw this._err(`${name} tidak menerima thumbnail lewat API. Ganti dari aplikasi ${name}.`, 409);
    const thumbPath = path.join(job.dir, THUMBNAIL_FILE);
    if (!fs.existsSync(thumbPath) || !fs.statSync(thumbPath).size) throw this._err(`Berkas ${THUMBNAIL_FILE} tidak ada di server ini`, 409);
    const key = `${job.id}:${platform}:thumbnail`;
    if (this.thumbBusy.has(key)) throw this._err('Thumbnail video ini sedang dipasang. Tunggu selesai dulu.', 409);
    this.thumbBusy.add(key);
    try {
      const div = this.store.data.divisions.find((x) => x.id === job.divisionId);
      if (!div) throw this._err('Divisi video ini tidak ditemukan', 404);
      let tokens;
      try {
        tokens = await this._ensureTokens(div, platform);
      } catch (e) {
        if (e.auth) this._accountError(div, platform, String(e.message).slice(0, 300));
        throw this._err(String(e.message || e).slice(0, 300), 409);
      }
      if (t.accountId && tokens.account && tokens.account.id && tokens.account.id !== t.accountId) {
        throw this._err(`Akun ${name} yang terhubung sekarang bukan tempat video ini tayang. Hubungkan akun itu dulu.`, 409);
      }
      await this._applyThumbnail(job, platform, adapter, tokens, t, thumbPath);
      this.store.save();
      return job;
    } finally {
      this.thumbBusy.delete(key);
    }
  }

  // Catatan per kanal untuk masalah dari sosmed yang tidak menghalangi video tayang (statistik, tautan).
  // Disimpan per jenis supaya pesan yang sama tidak menumpuk.
  _setNote(job, t, kind, text) {
    const notes = t.notes || (t.notes = {});
    const msg = String(text || '').slice(0, 300);
    if (notes[kind] && notes[kind].text === msg) return;
    notes[kind] = { text: msg, at: Date.now() };
    this.orch.changed(job);
  }
  _clearNote(job, t, kind) {
    if (!t.notes || !t.notes[kind]) return;
    delete t.notes[kind];
    if (!Object.keys(t.notes).length) delete t.notes;
    this.orch.changed(job);
  }
  // Statistik yang gagal sekali bisa saja gangguan sesaat. Catatan baru muncul setelah gagal berturut-turut.
  _statsMiss(job, t, text) {
    t.statsMiss = (t.statsMiss || 0) + 1;
    if (t.statsMiss >= STATS_MISS_NOTE) this._setNote(job, t, 'stats', text);
  }

  async _ensureTokens(div, platform) {
    const adapter = this.adapters[platform];
    let tokens = this.secrets.load(div.id, platform);
    if (!tokens || tokens.choices) throw Object.assign(new Error(`Akun ${PLATFORM_NAME[platform]} divisi ini belum dihubungkan`), { waitAccount: true });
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
      if (acc) acc.tokenExpiresAt = tokens.noExpiry ? 0 : tokens.expiresAt;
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
      // Thumbnail dari tahap Thumbnail (Studio). Tanpa berkas itu, platform memakai thumbnail bawaannya.
      const thumbPath = path.join(job.dir, THUMBNAIL_FILE);
      const thumbnailPath = fs.existsSync(thumbPath) ? thumbPath : null;
      // Instagram mengunduh sampul sendiri dari URL publik; null bila alamat kantor kosong atau lokal.
      const thumbnailUrl = thumbnailPath ? coverUrl({ publicUrl: this.cfg.publicUrl, key: this.secrets && this.secrets.key, jobId: job.id }) : null;
      const res = await adapter.publish({
        tokens,
        filePath,
        thumbnailPath,
        thumbnailUrl,
        meta,
        division: div,
        onProgress: (f) => {
          t.progress = Math.max(0, Math.min(1, f));
          if (Date.now() - lastEmit > 700) {
            lastEmit = Date.now();
            this.orch.changed(job);
          }
        },
        onNote: (text) => this._log(job, `Catatan dari ${PLATFORM_NAME[platform]}: ${String(text).slice(0, 400)}`),
        resume: {
          uploadSession: t.uploadSession,
          onSession: (s) => {
            if (t.uploadSession === s) return;
            t.uploadSession = s;
            this.store.save();
          },
        },
      });
      // draft: terkirim ke draf platform (belum tayang). noStats: belum ada ID publik, jadi statistik belum bisa ditarik.
      Object.assign(t, { status: 'done', postId: res.postId, url: res.url || null, draft: !!res.draft, noStats: !!(res.draft || res.noStats), publishedAt: Date.now(), error: null, progress: 1, uploadSession: null, accountId: tokens.account && tokens.account.id });
      if (!t.noStats) pub.stats[platform] = { views: 0, likes: 0, comments: 0, updatedAt: 0, history: [[Date.now(), 0]] };
      // warnings: masalah dari platform yang tidak membatalkan posting (misal tautan postingan tidak didapat).
      const warnings = (Array.isArray(res.warnings) ? res.warnings : []).map(String).filter(Boolean);
      if (warnings.length) {
        this._setNote(job, t, 'publish', warnings.join(' '));
        this._log(job, `Catatan dari ${PLATFORM_NAME[platform]}: ${warnings.join(' ')}`);
      }
      await this._applyThumbnail(job, platform, adapter, tokens, t, thumbnailPath);
      this._countQuota(div, platform);
      const name = PLATFORM_NAME[platform];
      if (res.draft) {
        this._log(job, `✔ Terkirim ke draf ${name}. Tayangkan dari aplikasi ${name}.`);
        this.notify({ title: `Draf ${name} siap ditayangkan · ${div.name}`, text: job.title || job.topic || '', url: `/?division=${div.id}#sosmed` });
      } else {
        this._log(job, `✔ Tayang di ${name}${res.url ? `: ${res.url}` : ' (privat)'}`);
        this.notify({ title: `Tayang di ${name} · ${div.name}`, text: job.title || job.topic || '', url: res.url || `/?division=${div.id}#sosmed` });
      }
      this._event(job, 'published', { platform, url: res.url || null, draft: !!res.draft });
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
      if (job.status === 'done') {
        const done = Object.values(pub.targets).filter((x) => x.status === 'done');
        const allDraft = done.length && done.every((x) => x.draft);
        const act = { published: allDraft ? 'Selesai, terkirim ke draf' : 'Selesai, sudah tayang', partial: 'Tayang di sebagian kanal', failed: 'Di meja Sosmed: upload gagal' }[pub.status];
        if (act) job.activity = act;
      }
      if (pub.status === 'failed' && before !== 'failed') {
        this.notify({ title: `Upload gagal · ${div.name}`, text: `${job.title || job.topic || job.id}: ${t.error || ''}`, url: `/?division=${div.id}#sosmed` });
        this._event(job, 'failed', { platform });
      }
      this.orch.changed(job);
      setImmediate(() => this.tick());
    }
  }

  _aggregate(job) {
    aggregateStatus(job.publish);
  }

  _countQuota(div, platform) {
    const acc = div.social.accounts[platform] || (div.social.accounts[platform] = {});
    // Kuota YouTube direset tengah malam waktu Pasifik; TikTok memakai hari UTC.
    const today = dayKey(Date.now(), platform === 'tiktok' ? 'UTC' : 'America/Los_Angeles');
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
        div.social.accounts[platform] = { connected: false, error: `Akses ke akun ini ditolak ${PLATFORM_NAME[platform] || 'platform'} lebih dari 3 hari, jadi token dan statistiknya sudah dihapus. Hubungkan ulang untuk melanjutkan.` };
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
            if (!t || t.status !== 'done' || !t.postId || t.noStats) return false;
            const st = j.publish.stats[platform] || {};
            const interval = now - (t.publishedAt || now) <= 30 * DAY ? this.statsMs : DAY;
            return force || now - (st.updatedAt || 0) >= interval;
          });
          if (!jobs.length) continue;
          try {
            const tokens = await this._ensureTokens(div, platform);
            const res = await this.adapters[platform].fetchStats({ tokens, postIds: jobs.map((j) => j.publish.targets[platform].postId) });
            for (const j of jobs) {
              const t = j.publish.targets[platform];
              const s = res[t.postId];
              if (!s) {
                this._statsMiss(j, t, `Statistik ${PLATFORM_NAME[platform]} tidak bisa diambil untuk video ini. Videonya mungkin sudah dihapus, dijadikan privat, atau masih diproses di ${PLATFORM_NAME[platform]}.`);
                continue;
              }
              t.statsMiss = 0;
              this._clearNote(j, t, 'stats');
              const st = j.publish.stats[platform] || (j.publish.stats[platform] = { history: [] });
              Object.assign(st, s, { updatedAt: now });
              st.history = [...(st.history || []), [now, s.views]].filter((p) => now - p[0] <= STATS_KEEP_MS).slice(-MAX_HISTORY);
              this.orch.changed(j);
            }
          } catch (e) {
            if (e.auth) this._accountError(div, platform, String(e.message).slice(0, 300));
            else if (!e.waitAccount) {
              console.warn(`[sosmed] statistik ${platform} ${div.name}: ${e.message}`);
              const msg = `Statistik ${PLATFORM_NAME[platform]} gagal diambil: ${String(e.message || e).slice(0, 200)}`;
              for (const j of jobs) this._statsMiss(j, j.publish.targets[platform], msg);
            }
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
      ensureSocial(div);
      // Login Meta bisa membawa beberapa Halaman: simpan dulu, pengguna memilih satu.
      if (tokens.choices) this._awaitChoice(div, platform, tokens);
      else this._connect(div, platform, tokens);
      return div.id;
    } catch (e) {
      e.divisionId = div.id;
      throw e;
    }
  }
  _awaitChoice(div, platform, pending) {
    this.secrets.save(div.id, platform, pending);
    const prev = div.social.accounts[platform] || {};
    div.social.accounts[platform] = { connected: false, choose: pending.choices.map(({ id, name, detail }) => ({ id, name, detail })), quota: prev.quota };
    if (!div.social.targets.includes(platform)) div.social.targets.push(platform);
    this._divChanged(div);
  }
  choosePage(divisionId, platform, pageId) {
    const div = this.store.division(divisionId);
    if (!div) throw this._err('Divisi tidak ditemukan', 404);
    ensureSocial(div);
    const adapter = this.adapters[platform];
    const pending = this.secrets.load(div.id, platform);
    if (!adapter || !adapter.tokensFor || !pending || !pending.choices) throw this._err('Tidak ada pilihan Halaman yang menunggu. Hubungkan ulang akun.', 409);
    const choice = pending.choices.find((c) => c.id === pageId);
    if (!choice) throw this._err('Pilih salah satu Halaman dari daftar');
    this._connect(div, platform, adapter.tokensFor(choice));
    return div;
  }
  _connect(div, platform, tokens) {
    this.secrets.save(div.id, platform, tokens);
    const prev = div.social.accounts[platform] || {};
    div.social.accounts[platform] = {
      connected: true,
      accountId: tokens.account.id,
      name: tokens.account.name,
      connectedAt: Date.now(),
      tokenExpiresAt: tokens.noExpiry ? 0 : tokens.expiresAt,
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
    const { uploadSession, statsMiss, ...rest } = t;
    targets[p] = { ...rest, resumable: !!uploadSession };
  }
  return { ...pub, targets };
}

module.exports = { Publisher, socialDefaults, ensureSocial, validateQueues, openSessions, nextSessionStart, estimate, finishedDateQueues, backoffMs, parsePublikasiMd, mergeTemplate, publicPublish, validTz, zonedTime, BACKOFF };
