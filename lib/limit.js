'use strict';
// Mengenali pesan limit pemakaian Claude dan menghitung kapan limit itu reset.
// Contoh pesan dari Claude Code (lihat log job):
//   "You've hit your 5-hour limit · resets 4:20pm (Asia/Jakarta)"
//   "You've hit your 5-hour limit · resets 5am (Asia/Jakarta)"
//   "You've hit your weekly limit · resets Dec 8, 8pm (Asia/Jakarta)"
//   "Claude AI usage limit reached|1735689600" (format lama, detik Unix)
// Tanpa dependency: zona waktu dihitung dengan Intl.

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const FALLBACK_MS = 60 * 60 * 1000; // waktu reset tidak terbaca: coba lagi 1 jam lagi
const RATE_MS = 10 * 60 * 1000; // rate limit API (429): biasanya pulih dalam hitungan menit
const MAX_MS = 8 * 24 * 60 * 60 * 1000; // limit mingguan paling lama 7 hari; lebih dari itu dianggap salah baca

const LIMIT_RE = /hit your\b.{0,40}?\blimit|usage limit reached|(?:5-hour|weekly|session|daily)\s+limit\s+reached/i;
const RATE_RE = /rate_limit_error|API Error:\s*429\b/i;

function validZone(zone) {
  if (!zone) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

// Tanggal dan jam dinding di zona `zone` pada saat t.
function wall(zone, t) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
  return { y: p.year, mo: p.month - 1, d: p.day, h: p.hour % 24, mi: p.minute, s: p.second };
}

// Jam dinding di zona `zone` menjadi epoch ms. Date.UTC menormalkan hari/bulan yang meluap.
function fromWall(zone, y, mo, d, h, mi) {
  const target = Date.UTC(y, mo, d, h, mi);
  const offsetAt = (t) => {
    const w = wall(zone, t);
    return Date.UTC(w.y, w.mo, w.d, w.h, w.mi, w.s) - Math.floor(t / 1000) * 1000;
  };
  let t = target - offsetAt(target);
  t = target - offsetAt(t); // koreksi sekali untuk pergantian DST
  return t;
}

function kindOf(text) {
  const m = text.match(/hit your\b(.{0,40}?)\blimit/i) || text.match(/(5-hour|weekly|session|daily)\s+limit/i);
  const raw = m ? m[1].trim().toLowerCase() : '';
  if (/5-hour|session/.test(raw)) return '5 jam';
  if (/weekly/.test(raw)) return raw.includes('opus') ? 'mingguan Opus' : raw.includes('sonnet') ? 'mingguan Sonnet' : 'mingguan';
  if (/daily/.test(raw)) return 'harian';
  return raw;
}

// Kembalikan { kind, zone, resetAt, guessed, text } bila pesan adalah limit Claude; selain itu null.
function parseLimit(message, nowMs = Date.now(), localZone) {
  const text = String(message || '');
  const rate = RATE_RE.test(text);
  if (!LIMIT_RE.test(text) && !rate) return null;
  const snippet = text.replace(/^Claude berhenti dengan error:\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 200);
  let zone = validZone(localZone) || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const done = (resetAt, guessed, kind) => ({
    kind,
    zone,
    resetAt: Math.min(nowMs + MAX_MS, Math.max(nowMs + 60 * 1000, resetAt)),
    guessed,
    text: snippet,
  });

  const unix = text.match(/usage limit reached\|(\d{10,13})/i);
  if (unix) {
    const n = Number(unix[1]);
    return done(n < 1e12 ? n * 1000 : n, false, kindOf(text));
  }
  if (!LIMIT_RE.test(text)) return done(nowMs + RATE_MS, true, 'rate API');

  const kind = kindOf(text);
  const m = text.match(/resets\s+(?:(?:at|on)\s+)?(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(([^)]+)\))?/i);
  if (!m) return done(nowMs + FALLBACK_MS, true, kind);
  const [, mon, day, hh, mm, ap, tz] = m;
  let h = Number(hh);
  const mi = Number(mm || 0);
  if (ap) {
    if (h < 1 || h > 12) return done(nowMs + FALLBACK_MS, true, kind);
    h = (h % 12) + (ap.toLowerCase() === 'pm' ? 12 : 0);
  }
  if (h > 23 || mi > 59) return done(nowMs + FALLBACK_MS, true, kind);
  zone = validZone(tz && tz.trim()) || zone;
  const today = wall(zone, nowMs);

  let t;
  if (mon) {
    const mo = MONTHS.indexOf(mon.toLowerCase());
    if (mo < 0) return done(nowMs + FALLBACK_MS, true, kind);
    t = fromWall(zone, today.y, mo, Number(day), h, mi);
    // "resets Jan 2" yang dibaca pada akhir Desember berarti tahun depan. Tanggal yang sudah lewat
    // dan tahun depannya terlalu jauh berarti pesan basi: limit sudah reset, coba lagi segera.
    if (t < nowMs - 2 * 24 * 60 * 60 * 1000) {
      const next = fromWall(zone, today.y + 1, mo, Number(day), h, mi);
      t = next - nowMs <= MAX_MS ? next : nowMs;
    }
  } else {
    t = fromWall(zone, today.y, today.mo, today.d, h, mi);
    if (t <= nowMs) t = fromWall(zone, today.y, today.mo, today.d + 1, h, mi);
  }
  return done(t, false, kind);
}

module.exports = { parseLimit };
