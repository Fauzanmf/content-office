'use strict';
// Konfigurasi dari environment (+ file .env sederhana, tanpa dependency).
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    let val = m[2];
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[m[1]] === undefined) process.env[m[1]] = val;
  }
}
loadDotEnv(path.join(ROOT, '.env'));

const env = process.env;
const num = (v, d) => (v === undefined || v === '' || isNaN(Number(v)) ? d : Number(v));
const bool = (v, d = false) => (v === undefined || v === '' ? d : /^(1|true|yes|ya)$/i.test(v));

// Argumen tambahan untuk claude, dipisah spasi (dukung tanda kutip sederhana).
function splitArgs(s) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(s || ''))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

const config = {
  root: ROOT,
  port: num(env.PORT, 8787),
  host: env.HOST || '127.0.0.1',
  accessToken: env.ACCESS_TOKEN || '',
  allowNoAuth: bool(env.ALLOW_NO_AUTH),
  cookieSecure: bool(env.COOKIE_SECURE),
  dataDir: path.resolve(ROOT, env.DATA_DIR || 'data'),

  mockMode: bool(env.MOCK_MODE),
  mockSpeed: num(env.MOCK_SPEED, 1),

  claudeBin: env.CLAUDE_BIN || 'claude',
  claudeArgs: splitArgs(env.CLAUDE_ARGS === undefined ? '--dangerously-skip-permissions' : env.CLAUDE_ARGS),
  claudeModel: env.CLAUDE_MODEL || '',
  // Pilihan model yang bisa diganti dari tab CEO ('' = pakai default .env).
  modelChoices: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'],

  // VPS kecil: default satu tahap ringan + satu tahap berat, maksimal 2 proses sekaligus.
  lightConcurrency: Math.max(1, num(env.LIGHT_CONCURRENCY, 1)),
  heavyConcurrency: Math.max(1, num(env.HEAVY_CONCURRENCY, 1)),
  maxTotalConcurrency: Math.max(1, num(env.MAX_TOTAL_CONCURRENCY, 2)),

  timeoutsMin: {
    brainstorm: num(env.TIMEOUT_BRAINSTORM_MIN, 15),
    script: num(env.TIMEOUT_SCRIPT_MIN, 20),
    production: num(env.TIMEOUT_PRODUCTION_MIN, 150),
    review: num(env.TIMEOUT_REVIEW_MIN, 15),
    thumbnail: num(env.TIMEOUT_THUMBNAIL_MIN, 10),
  },
  maxTurns: {
    brainstorm: num(env.MAX_TURNS_BRAINSTORM, 25),
    script: num(env.MAX_TURNS_SCRIPT, 30),
    production: num(env.MAX_TURNS_PRODUCTION, 600),
    review: num(env.MAX_TURNS_REVIEW, 30),
    thumbnail: num(env.MAX_TURNS_THUMBNAIL, 25),
  },

  // Limit pemakaian Claude: antrean ditahan sampai limit reset, lalu dilanjutkan otomatis setelah jeda ini.
  limitResumeDelayMin: Math.max(0, num(env.LIMIT_RESUME_DELAY_MIN, 2)),

  // Ruang Server: interval sampel (detik) dan service lain di VPS yang ikut dipantau (systemd, dipisah koma).
  monitorIntervalSec: Math.max(2, num(env.MONITOR_INTERVAL_SEC, 5)),
  monitorServices: String(env.MONITOR_SERVICES || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[\w@.-]{1,60}$/.test(s))
    .slice(0, 12),

  // Asisten CEO: hanya bisa membaca (Read/Glob/Grep) di folder data, tanpa MCP.
  assistantModel: env.ASSISTANT_MODEL || '',
  assistantTimeoutMin: Math.max(1, num(env.TIMEOUT_ASSISTANT_MIN, 6)),
  assistantMaxTurns: Math.max(2, num(env.MAX_TURNS_ASSISTANT, 20)),

  // Arsip Telegram: file kerja job selesai dikirim ke channel private lalu dihapus dari disk.
  telegramBotToken: env.TELEGRAM_BOT_TOKEN || '',
  telegramChatId: env.TELEGRAM_CHAT_ID || '',
  archiveEnabled: bool(env.ARCHIVE_ENABLED, true),
  // Tahap berat (render) tidak dimulai jika sisa disk di bawah ini (GB).
  minFreeDiskGb: Math.max(0, num(env.MIN_FREE_DISK_GB, 3)),
  // Agen Sosmed: upload dikerjakan kode biasa (bukan Claude). Token OAuth disimpan terenkripsi.
  publicUrl: String(env.PUBLIC_URL || '').replace(/\/+$/, ''),
  secretKey: env.SECRET_KEY || '',
  mockSocial: bool(env.MOCK_SOCIAL) || bool(env.MOCK_MODE),
  googleClientId: env.GOOGLE_CLIENT_ID || '',
  googleClientSecret: env.GOOGLE_CLIENT_SECRET || '',
  // Kebijakan privasi & ketentuan milik pemasang ini (wajib untuk verifikasi Google dan audit YouTube).
  privacyUrl: String(env.PRIVACY_URL || '').trim(),
  termsUrl: String(env.TERMS_URL || '').trim(),
  metaAppId: env.META_APP_ID || '',
  metaAppSecret: env.META_APP_SECRET || '',
  metaConfigId: env.META_CONFIG_ID || '',
  tiktokClientKey: env.TIKTOK_CLIENT_KEY || '',
  tiktokClientSecret: env.TIKTOK_CLIENT_SECRET || '',
  statsIntervalHours: Math.max(0.25, num(env.STATS_INTERVAL_HOURS, 6)),
  maxConcurrentUploads: Math.max(0, num(env.MAX_CONCURRENT_UPLOADS, 0)), // 0 = tanpa batas global; tiap divisi tetap satu upload sekaligus
  notifyWebhookUrl: env.NOTIFY_WEBHOOK_URL || '',
};

module.exports = config;
