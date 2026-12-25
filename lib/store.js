'use strict';
// Penyimpanan JSON sederhana dengan penulisan atomik (tmp + rename).
const fs = require('fs');
const path = require('path');
const { migrate: migrateFloors } = require('./floors');

const MAX_SESSIONS = 300; // riwayat sesi Claude yang disimpan
const MAX_DAYS = 90; // rekap pemakaian harian
const MAX_CHAT = 120; // pesan asisten yang disimpan

const DEFAULT_SETTINGS = { company: { name: 'Kantor Digital', tagline: 'Studio video animasi bertenaga AI', color: '#22d3ee' }, social: { pausedAll: false }, models: { staff: '', assistant: '' } };

function emptyUsage() {
  return { sessions: 0, errors: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, durationMs: 0, turns: 0 };
}

// Folder pekerjaan disimpan sebagai path absolut. Setelah data/ dipindah ke folder atau server lain, path lama tidak ada:
// arahkan ke folder data yang sekarang. Path yang masih ada di disk tidak disentuh.
function relocateJobDirs(jobs, dataDir) {
  let n = 0;
  for (const job of jobs) {
    const m = typeof job.dir === 'string' && job.dir.match(/[\\/]jobs[\\/]([^\\/]+)[\\/]([^\\/]+)[\\/]?$/);
    if (!m || [m[1], m[2]].some((x) => x === '.' || x === '..')) continue;
    const dir = path.join(dataDir, 'jobs', m[1], m[2]);
    if (dir === path.normalize(job.dir) || fs.existsSync(job.dir)) continue;
    job.dir = dir;
    n++;
  }
  return n;
}

class Store {
  constructor(dataDir) {
    this.dir = dataDir;
    this.file = path.join(dataDir, 'state.json');
    fs.mkdirSync(dataDir, { recursive: true });
    this.data = {
      divisions: [],
      jobs: [],
      rules: [],
      settings: structuredClone(DEFAULT_SETTINGS),
      sessions: [],
      usage: { total: emptyUsage(), days: {} },
      assistant: { sessionId: null, messages: [] },
      archiveMeta: { indexMsgId: null, lastStateBackup: 0 },
      floors: {}, // nama lantai opsional: { "1": { name: "Hiburan" } }
    };
    if (fs.existsSync(this.file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        const arr = (v) => (Array.isArray(v) ? v : []);
        const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
        this.data.divisions = arr(parsed.divisions);
        this.data.jobs = arr(parsed.jobs);
        this.data.rules = arr(parsed.rules);
        this.data.sessions = arr(parsed.sessions);
        const s = obj(parsed.settings);
        if (s && obj(s.company)) this.data.settings.company = { ...DEFAULT_SETTINGS.company, ...s.company };
        if (s && obj(s.models)) this.data.settings.models = { ...DEFAULT_SETTINGS.models, ...s.models };
        if (s && obj(s.social)) {
          this.data.settings.social = { pausedAll: !!s.social.pausedAll };
          if (typeof s.social.publicUrl === 'string' && /^https?:\/\/[^\s/]+$/.test(s.social.publicUrl)) this.data.settings.social.publicUrl = s.social.publicUrl;
        }
        const u = obj(parsed.usage);
        if (u) this.data.usage = { total: { ...emptyUsage(), ...obj(u.total) }, days: obj(u.days) || {} };
        const a = obj(parsed.assistant);
        if (a) this.data.assistant = { sessionId: a.sessionId || null, messages: arr(a.messages) };
        // Penahan antrean saat limit Claude tercapai (lihat Orchestrator.noteLimit).
        const cl = obj(parsed.claudeLimit);
        if (cl && Number.isFinite(cl.until)) this.data.claudeLimit = cl;
        const am = obj(parsed.archiveMeta);
        if (am) this.data.archiveMeta = { ...this.data.archiveMeta, ...am };
        const fl = obj(parsed.floors) || {};
        for (const [n, v] of Object.entries(fl)) {
          const name = v && typeof v.name === 'string' ? v.name.trim().slice(0, 30) : '';
          if (/^[1-9]\d{0,2}$/.test(n) && name) this.data.floors[n] = { name };
        }
      } catch (e) {
        const bak = this.file + '.rusak-' + Date.now();
        fs.copyFileSync(this.file, bak);
        console.error(`[store] state.json tidak terbaca, disalin ke ${bak}:`, e.message);
      }
    }
    this._timer = null;
    const moved = relocateJobDirs(this.data.jobs, dataDir);
    if (moved) console.log(`[store] ${moved} folder pekerjaan diarahkan ke ${dataDir} (data dipindah dari folder atau server lain)`);
    // Divisi lama (tanpa lantai/posisi) ditempatkan sekali, lalu langsung disimpan.
    const placed = migrateFloors(this.data.divisions);
    if (placed) {
      console.log(`[store] ${placed} divisi diberi lantai dan posisi (gedung bertingkat)`);
      this.flush();
    }
  }

  save() {
    if (this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.flush();
    }, 400);
  }

  flush() {
    const d = this.data;
    d.sessions = d.sessions.slice(-MAX_SESSIONS);
    d.assistant.messages = d.assistant.messages.slice(-MAX_CHAT);
    const days = Object.keys(d.usage.days).sort();
    for (const k of days.slice(0, Math.max(0, days.length - MAX_DAYS))) delete d.usage.days[k];
    const out = {
      divisions: d.divisions,
      rules: d.rules,
      settings: d.settings,
      usage: d.usage,
      sessions: d.sessions,
      assistant: d.assistant,
      archiveMeta: d.archiveMeta,
      floors: d.floors,
      ...(d.claudeLimit ? { claudeLimit: d.claudeLimit } : {}),
      // Log di state.json dipotong; log lengkap ada di log.txt tiap folder job.
      jobs: d.jobs.map((j) => ({ ...j, log: (j.log || []).slice(-80) })),
    };
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out, null, 2));
    fs.renameSync(tmp, this.file);
  }

  division(id) {
    return this.data.divisions.find((d) => d.id === id);
  }
  job(id) {
    return this.data.jobs.find((j) => j.id === id);
  }

  // Satu sesi Claude selesai (tahap staf atau pertanyaan ke asisten): simpan dan rekap per hari.
  addSession(rec) {
    this.data.sessions.push(rec);
    const day = localDay(rec.endedAt);
    const add = (u) => {
      u.sessions++;
      if (!rec.ok) u.errors++;
      u.inputTokens += rec.inputTokens || 0;
      u.outputTokens += rec.outputTokens || 0;
      u.cacheReadTokens += rec.cacheReadTokens || 0;
      u.cacheWriteTokens += rec.cacheWriteTokens || 0;
      u.costUsd = Number((u.costUsd + (rec.costUsd || 0)).toFixed(4));
      u.durationMs += rec.durationMs || 0;
      u.turns += rec.turns || 0;
    };
    add(this.data.usage.total);
    add((this.data.usage.days[day] = { ...emptyUsage(), ...this.data.usage.days[day] }));
    this.save();
    return rec;
  }
}

function localDay(t) {
  const d = new Date(t || Date.now());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

Store.localDay = localDay;
module.exports = Store;
