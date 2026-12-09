'use strict';
// Menjalankan Claude Code headless (claude -p ... --output-format stream-json)
// atau simulator (MOCK_MODE) dengan antarmuka yang sama.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { THUMBNAIL_FILE, thumbnailSize } = require('./stages');

const clip = (s, n = 140) => {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};

function describeTool(name, input = {}) {
  const base = (p) => (p ? path.basename(String(p)) : '');
  switch (name) {
    case 'Bash':
      return `⚙️ ${clip(input.description || input.command, 110)}`;
    case 'Write':
      return `📝 Menulis ${base(input.file_path)}`;
    case 'Edit':
    case 'MultiEdit':
      return `✏️ Mengedit ${base(input.file_path)}`;
    case 'Read':
      return `📖 Membaca ${base(input.file_path)}`;
    case 'Glob':
    case 'Grep':
      return `🔍 Mencari file (${clip(input.pattern, 50)})`;
    case 'Skill':
      return `🧩 Memakai skill ${clip(input.skill || input.command || input.name, 60)}`;
    case 'WebSearch':
      return `🔎 Riset: ${clip(input.query, 90)}`;
    case 'WebFetch':
      try {
        return `🌐 Membuka ${new URL(input.url).host}`;
      } catch {
        return '🌐 Membuka halaman web';
      }
    case 'TodoWrite':
      return '🗒️ Menyusun rencana kerja';
    case 'Task':
    case 'Agent':
      return `🤝 Mendelegasikan: ${clip(input.description, 80)}`;
    default:
      return `🔧 ${name}`;
  }
}

// Ubah satu event stream-json menjadi teks aktivitas (atau null).
function describeEvent(evt) {
  if (!evt || typeof evt !== 'object') return null;
  if (evt.type === 'system' && evt.subtype === 'init') {
    return [`🔌 Sesi Claude dimulai${evt.model ? ` (${evt.model})` : ''}`];
  }
  if (evt.type === 'assistant' && evt.message && Array.isArray(evt.message.content)) {
    const parts = [];
    for (const c of evt.message.content) {
      if (c.type === 'text' && c.text && c.text.trim()) parts.push(`💬 ${clip(c.text, 160)}`);
      else if (c.type === 'tool_use') parts.push(describeTool(c.name, c.input));
    }
    return parts.length ? parts : null;
  }
  return null;
}

function claudeAvailable(bin) {
  try {
    const r = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 15000 });
    if (r.status === 0) return { ok: true, version: (r.stdout || '').trim() };
    return { ok: false, error: (r.stderr || r.error?.message || 'gagal').trim() };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function killTree(child, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      /* sudah mati */
    }
  }
}

// Ringkasan pemakaian satu sesi dari event "result" Claude Code (stream-json).
function usageOf(result, meta = {}) {
  const u = (result && result.usage) || {};
  const n = (v) => Math.max(0, Number(v) || 0);
  return {
    sessionId: (result && result.session_id) || meta.sessionId || '',
    model: meta.model || Object.keys((result && result.modelUsage) || {})[0] || '',
    inputTokens: n(u.input_tokens),
    outputTokens: n(u.output_tokens),
    cacheReadTokens: n(u.cache_read_input_tokens),
    cacheWriteTokens: n(u.cache_creation_input_tokens),
    costUsd: n(result && result.total_cost_usd),
    turns: n(result && result.num_turns),
    apiMs: n(result && result.duration_api_ms),
    credentialExpiresAt: (result && result.credential_expires_at) || null,
  };
}

// ---------- Runner Claude Code sungguhan ----------
// Agen tidak perlu (dan tidak boleh mudah membaca) rahasia aplikasi: token login & bot Telegram.
const SECRET_ENV = /^(ACCESS_TOKEN|TELEGRAM_.*)$/;
function agentEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !SECRET_ENV.test(k)));
}

function createClaudeRunner(cfg) {
  // claudeArgs/model/resume: dipakai asisten CEO (alat baca saja, tanpa --dangerously-skip-permissions).
  return function run({ prompt, cwd, maxTurns, timeoutMs, onActivity, onLog, claudeArgs, model, resume }) {
    const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--max-turns', String(maxTurns)];
    const mdl = model || cfg.claudeModel;
    if (mdl) args.push('--model', mdl);
    if (resume) args.push('--resume', resume);
    args.push(...(claudeArgs || cfg.claudeArgs));
    const meta = { model: mdl || '', sessionId: '' };

    let child;
    let cancelled = false;
    let timedOut = false;
    const promise = new Promise((resolve, reject) => {
      child = spawn(cfg.claudeBin, args, {
        cwd,
        detached: true,
        // Render Lemo-Opuscar bisa berjalan puluhan menit. Bawaan Claude Code memutus satu perintah Bash
        // setelah 2 menit (maks. 10), sehingga agen terus mengulang perintah tunggu. Bisa diganti lewat .env.
        env: { BASH_DEFAULT_TIMEOUT_MS: '600000', BASH_MAX_TIMEOUT_MS: '3600000', ...agentEnv() },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let buf = '';
      let result = null;
      let stderrTail = '';

      child.stdout.on('data', (d) => {
        buf += d.toString();
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line) continue;
          let evt;
          try {
            evt = JSON.parse(line);
          } catch {
            onLog(clip(line, 300));
            continue;
          }
          if (evt.type === 'system' && evt.subtype === 'init') {
            if (evt.model) meta.model = evt.model;
            if (evt.session_id) meta.sessionId = evt.session_id;
          }
          if (evt.type === 'result') {
            result = evt;
            continue;
          }
          const desc = describeEvent(evt);
          if (desc) for (const t of desc) onActivity(t);
        }
      });
      child.stderr.on('data', (d) => {
        const s = d.toString();
        stderrTail = (stderrTail + s).slice(-2000);
        for (const l of s.split('\n')) if (l.trim()) onLog(`stderr: ${clip(l, 300)}`);
      });
      child.on('error', (e) => {
        reject(new Error(e.code === 'ENOENT' ? `Claude Code tidak ditemukan ("${cfg.claudeBin}"). Pasang dulu di server.` : e.message));
      });
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child, 'SIGTERM');
        setTimeout(() => killTree(child, 'SIGKILL'), 8000);
      }, timeoutMs);
      child.on('close', (code) => {
        clearTimeout(timer);
        const usage = usageOf(result, meta);
        const fail = (msg) => reject(Object.assign(new Error(msg), { cost: usage.costUsd, usage }));
        if (cancelled) return fail('Dibatalkan');
        if (timedOut) return fail(`Melewati batas waktu ${Math.round(timeoutMs / 60000)} menit`);
        if (result && !result.is_error && result.subtype === 'success') {
          return resolve({ cost: usage.costUsd, text: result.result || '', usage });
        }
        if (result) {
          const why = result.subtype === 'error_max_turns' ? 'Batas jumlah langkah (max turns) tercapai' : clip(result.result || result.subtype, 300);
          return fail(`Claude berhenti dengan error: ${why}`);
        }
        fail(`Claude keluar (kode ${code}). ${clip(stderrTail, 300)}`);
      });
    });
    return {
      promise,
      cancel() {
        cancelled = true;
        if (child) {
          killTree(child, 'SIGTERM');
          setTimeout(() => killTree(child, 'SIGKILL'), 5000);
        }
      },
    };
  };
}

// ---------- Simulator (MOCK_MODE) ----------
const MOCK_SCRIPTS = {
  brainstorm: [
    '🗒️ Menyusun rencana kerja',
    '🔎 Riset: tren terbaru di niche ini',
    '💬 Ada 5 ide. Yang paling kuat: hook pertanyaan yang bikin penasaran.',
    '💬 Memilih ide dengan potensi retensi tertinggi',
    '📝 Menulis 01-ide.md',
  ],
  script: [
    '📖 Membaca 01-ide.md',
    '💬 Hook 3 detik: pertanyaan langsung ke penonton',
    '✏️ Menyusun 8 adegan, total ±45 detik',
    '💬 Menyesuaikan panjang narasi dengan durasi',
    '📝 Menulis 02-script.md',
  ],
  production: [
    '🧩 Memakai skill lemo-opuscar',
    '📖 Membaca 02-script.md',
    '💬 Memilih gaya visual yang cocok untuk niche',
    '⚙️ Membuat narasi TTS per adegan',
    '⚙️ Menggambar adegan 1–3 di canvas',
    '⚙️ Menggambar adegan 4–8 di canvas',
    '⚙️ Menyusun musik orisinal dari pustaka sampel',
    '⚙️ Render frame 1920 / 1920',
    '⚙️ Menggabungkan video + audio dengan ffmpeg',
  ],
  review: [
    '⚙️ ffprobe final.mp4',
    '⚙️ Mengambil 3 frame QC',
    '💬 Durasi, resolusi, dan audio sesuai',
    '📝 Menulis 04-publikasi.md',
  ],
  thumbnail: [
    'Mengambil frame kandidat dari final.mp4',
    'Memilih frame paling jelas dan menarik',
    'Menambahkan teks thumbnail',
    'Menyimpan thumbnail-final.jpg',
  ],
};

const MOCK_TITLES = [
  'Kenapa Langit Berwarna Biru?',
  '5 Fakta Gurita yang Bikin Merinding',
  'Bagaimana Jika Bulan Menghilang?',
  'Rahasia Lebah Membuat Madu',
  'Kenapa Kita Menguap?',
  'Kota yang Tenggelam dalam Semalam',
  'Hewan Paling Kuat di Dunia',
  'Apa Jadinya Jika Kita Tidak Tidur?',
];

function createMockRunner(cfg) {
  return function run({ stage, cwd, onActivity, job, division }) {
    const steps = MOCK_SCRIPTS[stage] || ['💬 Bekerja…'];
    const stepMs = (stage === 'production' ? 2600 : 1700) / Math.max(0.05, cfg.mockSpeed);
    const timers = [];
    let rejectFn;
    const promise = new Promise((resolve, reject) => {
      rejectFn = reject;
      steps.forEach((s, i) => timers.push(setTimeout(() => onActivity(s), i * stepMs + 200)));
      timers.push(
        setTimeout(() => {
          try {
            writeMockOutput(stage, cwd, job, division);
            const heavy = stage === 'production';
            const usage = {
              sessionId: `sim-${Date.now().toString(36)}`,
              model: 'simulasi',
              inputTokens: Math.round(20 + Math.random() * 400),
              outputTokens: Math.round((heavy ? 9000 : 1500) * (0.5 + Math.random())),
              cacheReadTokens: Math.round((heavy ? 900000 : 60000) * (0.5 + Math.random())),
              cacheWriteTokens: Math.round((heavy ? 120000 : 30000) * (0.5 + Math.random())),
              costUsd: Number((Math.random() * (heavy ? 2 : 0.15)).toFixed(3)),
              turns: Math.round(heavy ? 40 + Math.random() * 80 : 3 + Math.random() * 8),
              apiMs: 0,
              credentialExpiresAt: null,
            };
            resolve({ cost: usage.costUsd, usage });
          } catch (e) {
            reject(e);
          }
        }, steps.length * stepMs + 400),
      );
    });
    return {
      promise,
      cancel() {
        timers.forEach(clearTimeout);
        rejectFn(new Error('Dibatalkan'));
      },
    };
  };
}

function writeMockOutput(stage, cwd, job, division) {
  const title = job.topic ? job.topic.slice(0, 60) : MOCK_TITLES[Math.floor(Math.random() * MOCK_TITLES.length)];
  if (stage === 'brainstorm') {
    fs.writeFileSync(path.join(cwd, '01-ide.md'), `# Judul: ${title}\n\n## Hook\n(simulasi) Pertanyaan yang langsung bikin penasaran.\n\n## Premis\nIde simulasi untuk divisi ${division.name}.\n`);
  } else if (stage === 'script') {
    fs.writeFileSync(path.join(cwd, '02-script.md'), `# Judul: ${title}\n\n(simulasi) 8 adegan, total ±${division.duration || 45} detik.\n`);
  } else if (stage === 'production') {
    const size = division.format === '16:9' ? '640x360' : '360x640';
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=s=${size}:d=4:r=24`, '-f', 'lavfi', '-i', 'sine=f=440:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(cwd, 'final.mp4')], { timeout: 60000 });
    if (r.status !== 0) fs.writeFileSync(path.join(cwd, 'final.mp4'), '');
  } else if (stage === 'thumbnail') {
    const { w, h } = thumbnailSize(division);
    spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '1', '-i', path.join(cwd, 'final.mp4'), '-frames:v', '1', '-vf', `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`, '-q:v', '3', path.join(cwd, THUMBNAIL_FILE)], { timeout: 60000 });
  } else if (stage === 'review') {
    fs.writeFileSync(path.join(cwd, '04-publikasi.md'), `STATUS: SIAP UPLOAD\n\n## Judul YouTube\n${title}\n\n## Deskripsi\n(simulasi)\n\n## Tag\nsimulasi, animasi\n`);
    const targets = (division.social && division.social.targets) || [];
    if (targets.length) {
      const pub = {};
      for (const p of targets) pub[p] = p === 'youtube' ? { title, description: `(simulasi) Video tentang ${title}.`, tags: ['simulasi', 'animasi'] } : { caption: `(simulasi) ${title}` };
      fs.writeFileSync(path.join(cwd, 'publikasi.json'), JSON.stringify(pub, null, 2));
    }
  }
}

module.exports = { createClaudeRunner, createMockRunner, claudeAvailable, describeEvent, usageOf };
