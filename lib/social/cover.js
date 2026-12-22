'use strict';
// URL sampul untuk Instagram. Instagram tidak menerima berkas sampul lewat unggahan: server Meta
// mengunduh gambarnya sendiri dari cover_url, tanpa cookie login kantor. URL ini ditandatangani
// (HMAC) dan kedaluwarsa, jadi yang bisa diunduh hanya sampul job yang diminta, dan hanya sementara.
const crypto = require('crypto');

// Wadah Instagram kedaluwarsa 24 jam setelah dibuat; URL tidak perlu hidup lebih lama.
const COVER_TTL_MS = 24 * 3600e3;
const COVER_PATH = /^\/api\/cover\/([a-f0-9]{1,64})\/(\d{1,12})\/([a-f0-9]{32})\.jpg$/;

// Kunci turunan: kunci enkripsi token tidak dipakai langsung untuk keperluan lain.
const deriveKey = (key) => crypto.createHmac('sha256', key).update('kantor-digital-cover-v1').digest();
const sign = (key, jobId, exp) => crypto.createHmac('sha256', deriveKey(key)).update(`${jobId}:${exp}`).digest('hex').slice(0, 32);

// Alamat yang hanya bisa dibuka dari mesin atau jaringan sendiri tidak bisa dijangkau Meta.
function reachableFromInternet(publicUrl) {
  let host;
  try {
    host = new URL(publicUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '0.0.0.0') return false;
  if (host.startsWith('[')) return !/^\[(::1?|f[cd][0-9a-f]*:.*|fe80:.*)\]$/.test(host);
  return !/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
}

// URL sampul, atau null bila tidak bisa dibuat (kunci tidak ada, alamat kantor kosong atau lokal).
function coverUrl({ publicUrl, key, jobId, now = Date.now(), ttlMs = COVER_TTL_MS }) {
  if (!key || !publicUrl || !/^[a-f0-9]{1,64}$/.test(String(jobId)) || !reachableFromInternet(publicUrl)) return null;
  const exp = Math.floor((now + ttlMs) / 1000);
  return `${String(publicUrl).replace(/\/+$/, '')}/api/cover/${jobId}/${exp}/${sign(key, jobId, exp)}.jpg`;
}

// ID job dari path URL sampul yang sah dan belum kedaluwarsa; selain itu null.
function checkCover({ key, path, now = Date.now() }) {
  const m = key && String(path).match(COVER_PATH);
  if (!m) return null;
  const [, jobId, exp, sig] = m;
  if (Number(exp) * 1000 < now) return null;
  const want = Buffer.from(sign(key, jobId, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && crypto.timingSafeEqual(want, got) ? jobId : null;
}

module.exports = { coverUrl, checkCover, reachableFromInternet, COVER_TTL_MS };
