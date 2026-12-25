'use strict';
// Kantor Digital — server HTTP tanpa dependency (Node 20+).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const cfg = require('./lib/config');
const Store = require('./lib/store');
const { Orchestrator, STAGES } = require('./lib/orchestrator');
const { createClaudeRunner, createMockRunner, claudeAvailable } = require('./lib/runner');
const { Monitor } = require('./lib/monitor');
const { Assistant } = require('./lib/assistant');
const { Secrets } = require('./lib/secrets');
const { AppSetup } = require('./lib/appsetup');
const { createAdapters, PLATFORMS, PLATFORM_IDS } = require('./lib/social');
const { PRIVACY_LEVELS } = require('./lib/social/tiktok');
const { Publisher, publicPublish, validTz, validateQueues } = require('./lib/publisher');
const { createNotifier } = require('./lib/notify');
const { checkCover } = require('./lib/social/cover');
const { THUMBNAIL_FILE } = require('./lib/stages');

// ---------- persiapan ----------
if (!cfg.accessToken && !cfg.allowNoAuth) {
  console.error('ACCESS_TOKEN belum diisi. Isi di file .env (lihat .env.example), atau ALLOW_NO_AUTH=1 untuk uji lokal saja.');
  process.exit(1);
}

let claudeInfo = { ok: false, error: 'mode simulasi' };
if (!cfg.mockMode) {
  claudeInfo = claudeAvailable(cfg.claudeBin);
  if (!claudeInfo.ok) console.warn(`[peringatan] Claude Code tidak bisa dijalankan: ${claudeInfo.error}`);
  else console.log(`[info] ${claudeInfo.version}`);
}
const mode = cfg.mockMode ? 'simulasi' : claudeInfo.ok ? 'live' : 'claude-tidak-ditemukan';

const store = new Store(cfg.dataDir);
const runner = cfg.mockMode ? createMockRunner(cfg) : createClaudeRunner(cfg);
const orch = new Orchestrator(store, cfg, runner);
const monitor = new Monitor(cfg);
// Asisten selalu memakai Claude sungguhan (alat baca saja); di mode simulasi ia menjawab dengan teks contoh.
const assistant = new Assistant({ store, cfg, runner: createClaudeRunner(cfg), orch, monitor, stages: STAGES, mode });
// Manajer Sosmed: upload oleh kode biasa; adaptor tiruan di mode simulasi (MOCK_SOCIAL=1).
const secrets = Secrets.fromConfig(cfg);
// Kredensial aplikasi & alamat kantor bisa diatur dari UI; diisi ke cfg sebelum adaptor dipakai.
const appSetup = new AppSetup({ cfg, secrets, store, onChange: () => broadcast({ type: 'social', social: socialInfo() }) });
const adapters = createAdapters(cfg);
const publisher = new Publisher({ store, cfg, orch, secrets, adapters, notify: createNotifier(cfg) });
if (!cfg.mockSocial && !secrets.available) console.warn('[peringatan] Kunci enkripsi tidak tersedia: menghubungkan akun sosmed dimatikan.');

// ---------- auth ----------
const SESSION = cfg.accessToken ? crypto.createHmac('sha256', cfg.accessToken).update('kantor-digital-session-v1').digest('hex') : '';

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function authed(req) {
  if (!cfg.accessToken) return true;
  const c = cookies(req).kd_session;
  return !!c && safeEqual(c, SESSION);
}
const loginAttempts = new Map(); // ip -> {n, t}
function rateLimited(ip) {
  const e = loginAttempts.get(ip);
  const t = Date.now();
  if (!e || t - e.t > 15 * 60000) {
    loginAttempts.set(ip, { n: 1, t });
    return false;
  }
  e.n++;
  return e.n > 10;
}

// ---------- util HTTP ----------
function send(res, code, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(code, {
    'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(isObj ? JSON.stringify(body) : body);
}
function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    if (!/application\/json/i.test(req.headers['content-type'] || '')) return reject(Object.assign(new Error('Content-Type harus application/json'), { status: 415 }));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('Body terlalu besar'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(Object.assign(new Error('JSON tidak valid'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.ico': 'image/x-icon',
};

function serveFile(req, res, file, extraHeaders = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Tidak ditemukan');
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const range = req.headers.range;
    const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', ...extraHeaders };
    if (range) {
      const m = range.match(/bytes=(\d*)-(\d*)/);
      let start = m && m[1] ? parseInt(m[1], 10) : 0;
      let end = m && m[2] ? parseInt(m[2], 10) : st.size - 1;
      if (m && !m[1] && m[2]) {
        start = Math.max(0, st.size - parseInt(m[2], 10));
        end = st.size - 1;
      }
      if (start >= st.size || end >= st.size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
        return res.end();
      }
      res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...base, 'Content-Length': st.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

// ---------- data publik ----------
function publicJob(job, full = false) {
  const { dir, cancelRequested, archive, publish, ...rest } = job;
  // Ringkasan arsip untuk UI (tanpa daftar file_id Telegram).
  const a = archive && { status: archive.status, error: archive.error, progress: archive.progress, pruned: !!archive.pruned, size: archive.size, freedBytes: archive.freedBytes, parts: (archive.parts || []).length, link: archive.link, at: archive.at };
  return { ...rest, archive: a || null, publish: publicPublish(publish), log: full ? job.log : (job.log || []).slice(-40) };
}
function socialInfo() {
  return {
    mock: cfg.mockSocial,
    secrets: secrets.available,
    publicUrl: cfg.publicUrl || null,
    setup: appSetup.info(),
    platforms: PLATFORMS.map((p) => ({ ...p, available: !!adapters[p.id], configured: !!(adapters[p.id] && adapters[p.id].configured), canWithdraw: !!(adapters[p.id] && typeof adapters[p.id].remove === 'function'), canSync: !!(adapters[p.id] && typeof adapters[p.id].listPosts === 'function'), canThumbnail: !!(adapters[p.id] && typeof adapters[p.id].setThumbnail === 'function') })),
    uploading: [...publisher.active],
  };
}
function snapshot() {
  return {
    mode,
    claude: claudeInfo.ok ? claudeInfo.version : null,
    stages: STAGES.map(({ id, name, staff, heavy }) => ({ id, name, staff, heavy })),
    limits: { light: cfg.lightConcurrency, heavy: cfg.heavyConcurrency, total: cfg.maxTotalConcurrency },
    claudeLimit: orch.limitInfo(),
    divisions: store.data.divisions,
    floors: store.data.floors,
    rules: store.data.rules,
    jobs: store.data.jobs.map((j) => publicJob(j)),
    settings: store.data.settings,
    modelChoices: cfg.modelChoices,
    archiveEnabled: orch.archiver.enabled,
    defaultModels: { staff: cfg.claudeModel, assistant: cfg.assistantModel || cfg.claudeModel },
    usage: usageSummary(),
    sessions: store.data.sessions.slice(-100),
    monitor: monitor.latest,
    assistant: assistant.publicState(),
    social: socialInfo(),
  };
}
// Rekap pemakaian Claude: total, hari ini, dan 14 hari terakhir.
function usageSummary() {
  const u = store.data.usage;
  const days = Object.keys(u.days).sort().slice(-14).map((day) => ({ day, ...u.days[day] }));
  const last = [...store.data.sessions].reverse().find((s) => s.credentialExpiresAt);
  return { total: u.total, today: u.days[Store.localDay()] || null, days, credentialExpiresAt: last ? last.credentialExpiresAt : null };
}
function cleanSettings(b) {
  const c = b && typeof b.company === 'object' ? b.company : {};
  const name = String(c.name ?? '').trim().slice(0, 40);
  if (!name) throw Object.assign(new Error('Nama perusahaan wajib diisi'), { status: 400 });
  return {
    company: {
      name,
      tagline: String(c.tagline ?? '').trim().slice(0, 120),
      color: /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '#22d3ee',
    },
  };
}
function cleanModels(b) {
  const out = {};
  for (const k of ['staff', 'assistant']) {
    const v = String((b && b[k]) ?? '');
    if (v && !cfg.modelChoices.includes(v)) throw Object.assign(new Error(`Model tidak dikenal: ${v.slice(0, 60)}`), { status: 400 });
    out[k] = v;
  }
  return out;
}

// ---------- SSE ----------
const clients = new Set();
function broadcast(msg) {
  const data = `data: ${JSON.stringify(msg)}\n\n`;
  for (const res of clients) res.write(data);
}
orch.on('job', (job) => broadcast({ type: 'job', job: publicJob(job) }));
orch.on('jobDeleted', (id) => broadcast({ type: 'jobDeleted', id }));
orch.on('division', (division) => broadcast({ type: 'division', division }));
orch.on('divisionDeleted', (id) => broadcast({ type: 'divisionDeleted', id }));
orch.on('rules', (rules) => broadcast({ type: 'rules', rules }));
orch.on('memo', (memo) => broadcast({ type: 'memo', memo }));
orch.on('claudeLimit', (claudeLimit) => broadcast({ type: 'claudeLimit', claudeLimit }));
orch.on('session', (session) => broadcast({ type: 'session', session, usage: usageSummary() }));
assistant.on('state', (a) => broadcast({ type: 'assistant', assistant: a }));
publisher.on('publish', (ev) => broadcast({ type: 'publish', ...ev }));
publisher.on('settings', () => broadcast({ type: 'settings', settings: store.data.settings }));
monitor.on('sample', (m) => {
  if (clients.size) broadcast({ type: 'monitor', monitor: m });
});
setInterval(() => {
  for (const res of clients) res.write(': ping\n\n');
  // Buang catatan percobaan login yang sudah kedaluwarsa agar Map tidak tumbuh tanpa batas.
  const cutoff = Date.now() - 15 * 60000;
  for (const [ip, e] of loginAttempts) if (e.t < cutoff) loginAttempts.delete(ip);
}, 25000);

// ---------- validasi ----------
function cleanDivision(b, partial = false) {
  const str = (v, max) => String(v ?? '').trim().slice(0, max);
  const out = {};
  const req = (k) => !partial || b[k] !== undefined;
  if (req('name')) {
    out.name = str(b.name, 40);
    if (!out.name) throw Object.assign(new Error('Nama divisi wajib diisi'), { status: 400 });
  }
  if (req('niche')) {
    out.niche = str(b.niche, 400);
    if (!out.niche) throw Object.assign(new Error('Deskripsi niche wajib diisi'), { status: 400 });
  }
  if (req('audience')) out.audience = str(b.audience, 200);
  if (req('language')) out.language = str(b.language, 40) || 'Indonesia';
  if (req('format')) out.format = b.format === '16:9' ? '16:9' : '9:16';
  if (req('duration')) out.duration = Math.min(600, Math.max(10, parseInt(b.duration, 10) || 45));
  if (req('style')) out.style = str(b.style, 200);
  if (req('notes')) out.notes = str(b.notes, 800);
  if (req('channel')) out.channel = str(b.channel, 200);
  if (req('color')) out.color = /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#6366f1';
  // Posisi di gedung: opsional. Nilai divalidasi dan dicek bentrok di lib/floors.js (assignSlot).
  for (const k of ['floor', 'slot']) {
    if (b[k] !== undefined && b[k] !== null && b[k] !== '') out[k] = Number(b[k]);
  }
  return out;
}

// Pengaturan sosmed per divisi (token tidak pernah lewat sini).
function cleanSocial(b) {
  const out = {};
  const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
  if (b.targets !== undefined) out.targets = [...new Set([].concat(b.targets || []).filter((p) => PLATFORM_IDS.includes(p)))];
  // Zona waktu dan antrean divisi. Daftar antrean kosong berarti video langsung terbit.
  if (b.tz !== undefined || b.queues !== undefined) {
    const tz = String(b.tz || 'Asia/Jakarta').trim();
    if (!validTz(tz)) throw bad(`Zona waktu "${tz}" tidak dikenal`);
    out.tz = tz;
    if (b.queues !== undefined) out.queues = validateQueues(b.queues, tz);
  }
  if (b.visibility !== undefined) {
    out.visibility = {};
    const allowed = { tiktok: PRIVACY_LEVELS };
    for (const [p, v] of Object.entries(b.visibility || {})) if (PLATFORM_IDS.includes(p) && (allowed[p] || ['public', 'unlisted', 'private']).includes(v)) out.visibility[p] = v;
  }
  if (b.tiktokMode !== undefined) {
    if (!['direct', 'inbox'].includes(b.tiktokMode)) throw bad('Mode TikTok harus "direct" atau "inbox"');
    out.tiktokMode = b.tiktokMode;
  }
  for (const k of ['madeForKids', 'aiLabel', 'paused']) if (b[k] !== undefined) out[k] = !!b[k];
  if (b.template !== undefined) {
    const t = b.template || {};
    const tags = [].concat(t.hashtags || []).flatMap((x) => String(x).split(/[\s,]+/)).map((x) => x.trim()).filter(Boolean);
    for (const h of tags) if (!/^#?[\p{L}\p{N}_]{1,50}$/u.test(h)) throw bad(`Hashtag "${h}" tidak valid`);
    out.template = { captionSuffix: String(t.captionSuffix || '').trim().slice(0, 1000), hashtags: [...new Set(tags.map((h) => (h.startsWith('#') ? h : `#${h}`)))].slice(0, 15) };
  }
  return out;
}

function cleanRule(b, partial = false) {
  const out = {};
  if (!partial || b.type !== undefined) out.type = b.type === 'dont' ? 'dont' : 'do';
  if (!partial || b.text !== undefined) {
    out.text = String(b.text ?? '').trim().slice(0, 500);
    if (!out.text) throw Object.assign(new Error('Isi aturan wajib diisi'), { status: 400 });
  }
  if (!partial || b.scope !== undefined) {
    const sc = String(b.scope || 'all');
    if (sc !== 'all' && !store.division(sc)) throw Object.assign(new Error('Divisi untuk aturan ini tidak ditemukan'), { status: 400 });
    out.scope = sc;
  }
  if (b.active !== undefined) out.active = !!b.active;
  return out;
}

// ---------- router ----------
const PUBLIC_DIR = path.join(cfg.root, 'public');

async function handle(req, res) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  // X-Forwarded-For hanya dipercaya jika request datang dari proxy lokal (nginx).
  const remote = req.socket.remoteAddress || '';
  const fromLocalProxy = /^(127\.|::1$|::ffff:127\.)/.test(remote);
  const ip = (fromLocalProxy && req.headers['x-forwarded-for']?.split(',')[0].trim()) || remote;

  // API tanpa login
  if (p === '/api/login' && req.method === 'POST') {
    if (rateLimited(ip)) return send(res, 429, { error: 'Terlalu banyak percobaan. Tunggu 15 menit.' });
    const b = await readJson(req);
    if (!cfg.accessToken || safeEqual(b.token || '', cfg.accessToken)) {
      const flags = ['HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=2592000'];
      if (cfg.cookieSecure) flags.push('Secure');
      return send(res, 200, { ok: true }, { 'Set-Cookie': `kd_session=${SESSION}; ${flags.join('; ')}` });
    }
    return send(res, 401, { error: 'Token salah' });
  }
  // Callback OAuth: cookie sesi (SameSite=Strict) tidak ikut saat dialihkan dari Google/Meta,
  // jadi keabsahan diperiksa lewat `state` (acak + HMAC + kedaluwarsa 10 menit + sekali pakai).
  const oc = p.match(/^\/api\/oauth\/([a-z]+)\/callback$/);
  if (oc && req.method === 'GET') {
    const q = Object.fromEntries(u.searchParams);
    const back = (divId, params) => send(res, 302, '', { Location: `/?${new URLSearchParams({ division: divId || '', ...params })}#sosmed` });
    try {
      const divId = await publisher.finishAuth(oc[1], q);
      return back(divId, { sosmed: 'connected', platform: oc[1] });
    } catch (e) {
      console.warn(`[oauth] ${oc[1]}: ${e.message}`);
      return back(e.divisionId, { sosmed: 'error', msg: String(e.message).slice(0, 300) });
    }
  }
  // Sampul untuk Instagram: server Meta mengunduhnya tanpa cookie, jadi keabsahan diperiksa dari
  // tanda tangan dan kedaluwarsa di URL (lib/social/cover.js). Hanya berkas sampul yang dilayani.
  if (p.startsWith('/api/cover/') && (req.method === 'GET' || req.method === 'HEAD')) {
    const jobId = checkCover({ key: secrets.key, path: p });
    const job = jobId && store.job(jobId);
    if (!job) return send(res, 404, 'Tidak ditemukan');
    return serveFile(req, res, path.join(job.dir, THUMBNAIL_FILE), { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  }
  if (p === '/api/logout' && req.method === 'POST') {
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'kd_session=; Path=/; Max-Age=0' });
  }

  if (p.startsWith('/api/')) {
    if (!authed(req)) return send(res, 401, { error: 'Belum login' });

    if (p === '/api/me') return send(res, 200, { ok: true, mode, auth: !!cfg.accessToken });
    if (p === '/api/state') return send(res, 200, snapshot());

    if (p === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(`data: ${JSON.stringify({ type: 'snapshot', state: snapshot() })}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    // divisi
    if (p === '/api/divisions' && req.method === 'POST') {
      const div = orch.createDivision(cleanDivision(await readJson(req)));
      return send(res, 201, div);
    }
    let m = p.match(/^\/api\/divisions\/([a-f0-9]+)$/);
    if (m && req.method === 'PUT') {
      const div = orch.updateDivision(m[1], cleanDivision(await readJson(req), true));
      return div ? send(res, 200, div) : send(res, 404, { error: 'Divisi tidak ditemukan' });
    }
    // nama lantai (opsional); nama kosong menghapusnya
    const fm = p.match(/^\/api\/floors\/([1-9]\d{0,2})$/);
    if (fm && req.method === 'PUT') {
      const name = String((await readJson(req)).name ?? '').trim().slice(0, 30);
      const floors = { ...store.data.floors };
      if (name) floors[fm[1]] = { name };
      else delete floors[fm[1]];
      store.data.floors = floors;
      store.save();
      broadcast({ type: 'floors', floors });
      return send(res, 200, floors);
    }
    const sm = p.match(/^\/api\/divisions\/([a-f0-9]+)\/staff\/([a-z]+)$/);
    if (sm && req.method === 'PUT') {
      if (!STAGES.some((s) => s.id === sm[2])) return send(res, 400, { error: 'Tahap tidak dikenal' });
      const b = await readJson(req);
      const div = orch.setStaffNote(sm[1], sm[2], String(b.text || '').trim().slice(0, 1500));
      return div ? send(res, 200, div) : send(res, 404, { error: 'Divisi tidak ditemukan' });
    }
    if (m && req.method === 'DELETE') {
      return orch.deleteDivision(m[1]) ? send(res, 200, { ok: true }) : send(res, 404, { error: 'Divisi tidak ditemukan' });
    }

    // identitas perusahaan (papan reklame)
    if (p === '/api/settings' && req.method === 'PUT') {
      store.data.settings = { ...store.data.settings, ...cleanSettings(await readJson(req)) };
      store.save();
      broadcast({ type: 'settings', settings: store.data.settings });
      return send(res, 200, store.data.settings);
    }

    // model Claude (berlaku untuk sesi berikutnya)
    if (p === '/api/settings/models' && req.method === 'PUT') {
      store.data.settings = { ...store.data.settings, models: cleanModels(await readJson(req)) };
      store.save();
      broadcast({ type: 'settings', settings: store.data.settings });
      return send(res, 200, store.data.settings);
    }

    // limit Claude: lepas penahan antrean sebelum waktunya (misalnya paket sudah dinaikkan)
    if (p === '/api/claude-limit/clear' && req.method === 'POST') {
      orch.clearLimit();
      return send(res, 200, { ok: true });
    }

    // asisten CEO
    if (p === '/api/assistant' && req.method === 'POST') {
      const text = String((await readJson(req)).text || '').trim().slice(0, 4000);
      if (!text) return send(res, 400, { error: 'Pertanyaan masih kosong' });
      assistant.ask(text);
      return send(res, 202, assistant.publicState());
    }
    if (p === '/api/assistant/reset' && req.method === 'POST') {
      assistant.reset();
      return send(res, 200, assistant.publicState());
    }
    if (p === '/api/assistant/cancel' && req.method === 'POST') {
      assistant.cancel();
      return send(res, 200, { ok: true });
    }

    // ---------- sosmed ----------
    const os = p.match(/^\/api\/oauth\/([a-z]+)\/start$/);
    if (os && req.method === 'GET') {
      try {
        return send(res, 302, '', { Location: publisher.startAuth(String(u.searchParams.get('division') || ''), os[1]) });
      } catch (e) {
        const params = new URLSearchParams({ division: String(u.searchParams.get('division') || ''), sosmed: 'error', msg: e.message });
        return send(res, 302, '', { Location: `/?${params}#sosmed` });
      }
    }
    // Terbitkan video yang sudah ada ke kanal yang baru ditambahkan divisi
    const ex = p.match(/^\/api\/divisions\/([a-f0-9]+)\/social\/extend$/);
    if (ex && req.method === 'POST') {
      const b = await readJson(req);
      if (!PLATFORM_IDS.includes(b.platform)) return send(res, 400, { error: 'Platform tidak dikenal' });
      const r = publisher.extend(ex[1], { platform: b.platform, jobIds: Array.isArray(b.jobIds) ? b.jobIds.map(String) : [], mode: b.mode === 'now' ? 'now' : 'queue', queueId: String(b.queueId || '') });
      return send(res, 200, { results: r.results, jobs: r.jobs.map((j) => publicJob(j)) });
    }
    // Tandai video yang sudah tayang di kanal (tidak ada yang diunggah)
    const sy = p.match(/^\/api\/divisions\/([a-f0-9]+)\/social\/([a-z]+)\/(scan|link|adopt)$/);
    if (sy && req.method === 'POST') {
      if (!PLATFORM_IDS.includes(sy[2])) return send(res, 400, { error: 'Platform tidak dikenal' });
      if (sy[3] === 'scan') return send(res, 200, await publisher.scanChannel(sy[1], sy[2]));
      const b = await readJson(req);
      if (sy[3] === 'adopt') {
        // Video yang hanya ada di kanal dicatat di rak, tanpa file
        const a = await publisher.adoptPosts(sy[1], { platform: sy[2], posts: Array.isArray(b.posts) ? b.posts.map((x) => String(x || '').slice(0, 300)) : [] });
        return send(res, 200, { results: a.results, jobs: a.jobs.map((j) => publicJob(j)) });
      }
      const r = await publisher.linkPosts(sy[1], { platform: sy[2], links: Array.isArray(b.links) ? b.links.map((l) => ({ jobId: String((l && l.jobId) || ''), post: String((l && l.post) || '').slice(0, 300) })) : [] });
      return send(res, 200, { results: r.results, jobs: r.jobs.map((j) => publicJob(j)) });
    }
    const qd = p.match(/^\/api\/divisions\/([a-f0-9]+)\/social\/queues(?:\/([a-f0-9]+))?$/);
    if (qd && !qd[2] && req.method === 'POST') {
      const b = await readJson(req);
      return send(res, 200, publisher.addQueue(qd[1], { start: b.start, end: b.end, repeat: b.repeat, date: b.date, days: b.days, slots: b.slots }));
    }
    if (qd && qd[2] && req.method === 'DELETE') return send(res, 200, publisher.removeQueue(qd[1], qd[2]));
    const sm2 = p.match(/^\/api\/divisions\/([a-f0-9]+)\/(social|shelf)(?:\/([a-z]+))?$/);
    if (sm2 && sm2[2] === 'social' && !sm2[3] && req.method === 'POST') {
      return send(res, 200, publisher.saveSocial(sm2[1], cleanSocial(await readJson(req))));
    }
    if (sm2 && sm2[2] === 'social' && sm2[3] && PLATFORM_IDS.includes(sm2[3]) && req.method === 'DELETE') {
      return send(res, 200, await publisher.disconnect(sm2[1], sm2[3]));
    }
    if (sm2 && sm2[2] === 'shelf' && !sm2[3] && req.method === 'GET') {
      if (!store.division(sm2[1])) return send(res, 404, { error: 'Divisi tidak ditemukan' });
      return send(res, 200, { items: publisher.shelf(sm2[1]) });
    }
    // setup aplikasi sosmed dari UI (rahasia hanya masuk, tidak pernah keluar)
    if (p === '/api/social/setup/public-url' && req.method === 'PUT') {
      appSetup.setPublicUrl((await readJson(req)).url);
      return send(res, 200, socialInfo());
    }
    if (p === '/api/social/setup/youtube' && req.method === 'PUT') {
      appSetup.saveYoutube(await readJson(req));
      return send(res, 200, socialInfo());
    }
    if (p === '/api/social/setup/youtube' && req.method === 'DELETE') {
      appSetup.clearYoutube();
      return send(res, 200, socialInfo());
    }
    if (p === '/api/social/setup/youtube/reset' && req.method === 'POST') {
      const r = await appSetup.resetYoutube((platform) => publisher.disconnectAll(platform));
      return send(res, 200, { ...socialInfo(), disconnected: r.disconnected });
    }
    if (p === '/api/social/setup/tiktok' && req.method === 'PUT') {
      appSetup.saveTiktok(await readJson(req));
      return send(res, 200, socialInfo());
    }
    if (p === '/api/social/setup/tiktok' && req.method === 'DELETE') {
      appSetup.clearTiktok();
      return send(res, 200, socialInfo());
    }
    if (p === '/api/social/setup/tiktok/reset' && req.method === 'POST') {
      const r = await appSetup.resetTiktok((platform) => publisher.disconnectAll(platform));
      return send(res, 200, { ...socialInfo(), disconnected: r.disconnected });
    }
    if (p === '/api/social/setup/meta' && req.method === 'PUT') {
      appSetup.saveMeta(await readJson(req));
      return send(res, 200, socialInfo());
    }
    if (p === '/api/social/setup/meta/reset' && req.method === 'POST') {
      const r = await appSetup.resetMeta((platform) => publisher.disconnectAll(platform));
      return send(res, 200, { ...socialInfo(), disconnected: r.disconnected });
    }
    const pg = p.match(/^\/api\/divisions\/([a-f0-9]+)\/social\/(facebook|instagram)\/page$/);
    if (pg && req.method === 'POST') {
      return send(res, 200, publisher.choosePage(pg[1], pg[2], String((await readJson(req)).pageId || '')));
    }
    if (p === '/api/social/setup/policy' && req.method === 'PUT') {
      const b = await readJson(req);
      appSetup.setPolicyLinks({ privacyUrl: b.privacyUrl, termsUrl: b.termsUrl });
      return send(res, 200, socialInfo());
    }
    // rak video: ambil statistik terbaru dari semua kanal sekarang juga
    if (p === '/api/social/stats/refresh' && req.method === 'POST') {
      await publisher.statsTick(true);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/settings/social-pause' && req.method === 'POST') {
      publisher.setPausedAll(!!(await readJson(req)).paused);
      return send(res, 200, store.data.settings);
    }
    const qm = p.match(/^\/api\/jobs\/([a-f0-9]+)\/publish$/);
    if (qm && req.method === 'POST') return send(res, 200, publicJob(publisher.enqueue(qm[1])));
    const pm = p.match(/^\/api\/jobs\/([a-f0-9]+)\/publish\/(now|cancel|requeue|unqueue|assign|retry|meta|withdraw|republish|thumbnail)$/);
    if (pm) {
      const b = await readJson(req);
      const [, id, act] = pm;
      let job;
      if (act === 'meta' && req.method === 'PUT') {
        if (!PLATFORM_IDS.includes(b.platform)) return send(res, 400, { error: 'Platform tidak dikenal' });
        job = publisher.updateMeta(id, b.platform, b);
      } else if (req.method !== 'POST') return send(res, 405, { error: 'Metode tidak didukung' });
      else if (act === 'now') job = publisher.publishNow(id);
      else if (act === 'cancel') job = publisher.cancel(id);
      else if (act === 'requeue') job = publisher.requeue(id);
      else if (act === 'unqueue') job = publisher.unqueue(id);
      else if (act === 'assign') job = publisher.assign(id, String(b.queueId || ''));
      else if (act === 'retry') job = publisher.retry(id, PLATFORM_IDS.includes(b.platform) ? b.platform : undefined);
      else if (act === 'republish') job = publisher.republish(id, b.platforms === 'all' || b.platforms === undefined ? 'all' : [].concat(b.platforms).filter((x) => PLATFORM_IDS.includes(x)));
      else if (act === 'thumbnail') {
        if (!PLATFORM_IDS.includes(b.platform)) return send(res, 400, { error: 'Platform tidak dikenal' });
        job = await publisher.reapplyThumbnail(id, b.platform);
      }
      else if (act === 'withdraw') {
        // Aksi merusak: klien wajib mengirim confirm:true setelah dua langkah konfirmasi di layar.
        if (b.confirm !== true) return send(res, 400, { error: 'Penarikan belum dikonfirmasi' });
        const r = await publisher.withdraw(id, b.platforms === 'all' ? 'all' : [].concat(b.platforms || []).filter((x) => PLATFORM_IDS.includes(x)));
        return send(res, 200, { job: publicJob(r.job), results: r.results });
      }
      else return send(res, 405, { error: 'Metode tidak didukung' });
      return send(res, 200, publicJob(job));
    }

    // aturan CEO
    if (p === '/api/rules' && req.method === 'POST') return send(res, 201, orch.createRule(cleanRule(await readJson(req))));
    const rm = p.match(/^\/api\/rules\/([a-f0-9]+)$/);
    if (rm && req.method === 'PUT') {
      const r = orch.updateRule(rm[1], cleanRule(await readJson(req), true));
      return r ? send(res, 200, r) : send(res, 404, { error: 'Aturan tidak ditemukan' });
    }
    if (rm && req.method === 'DELETE') return orch.deleteRule(rm[1]) ? send(res, 200, { ok: true }) : send(res, 404, { error: 'Aturan tidak ditemukan' });

    // job
    if (p === '/api/jobs' && req.method === 'POST') {
      const b = await readJson(req);
      const count = Math.min(10, Math.max(1, parseInt(b.count, 10) || 1));
      const jobs = orch.createJobs(String(b.divisionId || ''), String(b.topic || '').trim().slice(0, 600), count);
      return send(res, 201, { jobs: jobs.map((j) => publicJob(j)) });
    }
    const dm = p.match(/^\/api\/jobs\/([a-f0-9]+)\/directives(?:\/([a-f0-9]+))?$/);
    if (dm && req.method === 'POST' && !dm[2]) {
      const b = await readJson(req);
      const text = String(b.text || '').trim().slice(0, 1500);
      if (!text && !b.redo) return send(res, 400, { error: 'Arahan masih kosong' });
      const job = orch.addDirective(dm[1], String(b.stage || ''), text, !!b.redo);
      return job ? send(res, 200, publicJob(job)) : send(res, 404, { error: 'Job tidak ditemukan' });
    }
    if (dm && dm[2] && req.method === 'DELETE') {
      const job = orch.removeDirective(dm[1], dm[2]);
      return job ? send(res, 200, publicJob(job)) : send(res, 404, { error: 'Tidak ditemukan' });
    }
    m = p.match(/^\/api\/jobs\/([a-f0-9]+)(?:\/(cancel|retry|archive|restore|log|files\/(.+)))?$/);
    if (m) {
      const job = store.job(m[1]);
      if (!job) return send(res, 404, { error: 'Job tidak ditemukan' });
      const action = m[2];
      if (!action && req.method === 'GET') return send(res, 200, publicJob(job, true));
      if (!action && req.method === 'DELETE') {
        orch.removeJob(job.id);
        return send(res, 200, { ok: true });
      }
      if (action === 'cancel' && req.method === 'POST') return send(res, 200, publicJob(orch.cancel(job.id)));
      if (action === 'retry' && req.method === 'POST') {
        const j = orch.retry(job.id);
        return j ? send(res, 200, publicJob(j)) : send(res, 409, { error: 'Job ini tidak bisa diulang' });
      }
      if (action === 'archive' && req.method === 'POST') return send(res, 202, publicJob(orch.archiveJob(job.id)));
      if (action === 'restore' && req.method === 'POST') return send(res, 202, publicJob(orch.restoreJob(job.id)));
      if (action === 'log' && req.method === 'GET') {
        const f = path.join(job.dir, 'log.txt');
        if (!fs.existsSync(f)) return send(res, 200, '');
        const st = fs.statSync(f);
        const start = Math.max(0, st.size - 300 * 1024);
        const buf = Buffer.alloc(st.size - start);
        const fd = fs.openSync(f, 'r');
        fs.readSync(fd, buf, 0, buf.length, start);
        fs.closeSync(fd);
        return send(res, 200, buf.toString('utf8'));
      }
      if (m[3] && (req.method === 'GET' || req.method === 'HEAD')) {
        const name = decodeURIComponent(m[3]);
        if (name.includes('/') || name.includes('\\') || name.startsWith('.')) return send(res, 400, 'Nama file tidak valid');
        const file = path.join(job.dir, name);
        if (path.dirname(file) !== path.resolve(job.dir)) return send(res, 400, 'Nama file tidak valid');
        const dl = u.searchParams.get('download') ? { 'Content-Disposition': `attachment; filename="${name.replace(/"/g, '')}"` } : {};
        // Thumbnail dipanggil dengan ?v=<mtime>, jadi aman di-cache browser (galeri tidak berkedip).
        const cache = name === 'thumbnail.jpg' && u.searchParams.get('v') ? 'private, max-age=86400' : 'no-store';
        return serveFile(req, res, file, { 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff', ...dl });
      }
    }
    return send(res, 404, { error: 'Tidak ditemukan' });
  }

  // file statis
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Metode tidak didukung');
  const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const file = path.resolve(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 400, 'Path tidak valid');
  serveFile(req, res, file, { 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!res.headersSent) send(res, e.status || 500, { error: e.message || 'Kesalahan server' });
    if (!e.status) console.error(e);
  });
});
server.requestTimeout = 0; // SSE berjalan lama

server.listen(cfg.port, cfg.host, () => {
  console.log(`Kantor Digital berjalan di http://${cfg.host}:${cfg.port}  (mode: ${mode})`);
  if (!cfg.accessToken) console.warn('[peringatan] Tanpa login (ALLOW_NO_AUTH=1). Jangan dipakai di internet.');
});

function shutdown() {
  console.log('Menyimpan dan mematikan…');
  for (const id of orch.running.keys()) orch.cancel(id);
  assistant.cancel();
  publisher.stop();
  store.flush();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
