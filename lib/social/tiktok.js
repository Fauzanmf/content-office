'use strict';
// Adaptor TikTok: Login Kit (OAuth), Content Posting API (Direct Post atau kirim ke Inbox/draf),
// upload berpotongan dari berkas (tidak membaca seluruh video ke memori), dan statistik dari video.list.
// Rujukan: developers.tiktok.com/doc (login-kit-web, content-posting-api-*, tiktok-api-v2-video-query).
// Endpoint token/refresh/revoke mengikuti bentuk standar v2 dan belum bisa dicocokkan ke halaman resminya
// (halaman itu menolak pengambilan otomatis). Cocokkan ulang saat uji dengan akun Sandbox.
const fs = require('fs');
const { captionTitle } = require('../sync');

const AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/';
const API = 'https://open.tiktokapis.com/v2';
const SCOPES = ['user.info.basic', 'video.publish', 'video.upload', 'video.list']; // dipisah koma
const MB = 1000 * 1000; // contoh dokumentasi memakai 10.000.000 byte per potongan
const CHUNK = 10 * MB; // batas TikTok per potongan: 5 MB sampai 64 MB, potongan terakhir boleh sampai 128 MB
const SINGLE_MAX = 5 * MB; // berkas lebih kecil dari ini dikirim utuh dalam satu permintaan
const MAX_SIZE = 4 * 1000 * MB; // batas TikTok: 4 GB
const MAX_CAPTION = 2200;
const POLL_MS = 5000; // batas status/fetch: 30 permintaan per menit
const POLL_TIMEOUT_MS = 10 * 60e3;
const PRIVACY_LEVELS = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'];

const AUTH_CODES = new Set(['access_token_invalid', 'scope_not_authorized', 'invalid_grant', 'invalid_token', 'auth_removed', 'token_expired']);
const RETRY_CODES = new Set(['rate_limit_exceeded', 'internal_error', 'internal', 'server_error', 'video_pull_failed', 'reached_active_user_cap', 'spam_risk_too_many_pending_share', 'spam_risk_too_many_posts']);
// Pesan untuk kode yang sering muncul. Kode lain memakai pesan dari TikTok.
const FRIENDLY = {
  unaudited_client_can_only_post_to_private_accounts:
    'Aplikasi TikTok ini belum lolos audit, jadi video hanya boleh diposting ke akun privat dengan privasi "Hanya saya". Ubah akun ke privat, pakai mode draf, atau selesaikan audit TikTok.',
  privacy_level_option_mismatch: 'Pilihan privasi tidak tersedia untuk akun TikTok ini. Pilih privasi lain di pengaturan sosmed divisi.',
  scope_not_authorized: 'Izin akun TikTok kurang (scope belum disetujui). Hubungkan ulang akun.',
  access_token_invalid: 'Token TikTok tidak berlaku lagi. Hubungkan ulang akun.',
  spam_risk_too_many_posts: 'Batas posting harian akun TikTok ini tercapai.',
  spam_risk_too_many_pending_share: 'Terlalu banyak draf TikTok yang belum ditayangkan (maksimal 5 per 24 jam). Tayangkan atau hapus draf yang menumpuk.',
  spam_risk_user_banned_from_posting: 'Akun TikTok ini sedang dibatasi untuk posting.',
  reached_active_user_cap: 'Kuota harian aplikasi TikTok habis. Dicoba lagi nanti.',
  file_format_check_failed: 'TikTok menolak format video.',
  duration_check_failed: 'TikTok menolak durasi video (terlalu panjang atau pendek untuk akun ini).',
  frame_rate_check_failed: 'TikTok menolak frame rate video (harus 23 sampai 60 fps).',
  picture_size_check_failed: 'TikTok menolak resolusi video (sisi harus 360 sampai 4096 piksel).',
  publish_cancelled: 'Posting dibatalkan di sisi TikTok.',
  spam_risk_text: 'TikTok menandai caption sebagai berisiko spam.',
  spam_risk: 'TikTok menandai posting ini sebagai berisiko spam.',
};

// Klasifikasi error: auth → minta hubungkan ulang; retryable → coba lagi dengan backoff; selain itu permanen.
function apiError(status, body, where) {
  let code = '';
  let message = '';
  let logId = '';
  try {
    const j = typeof body === 'string' ? JSON.parse(body) : body || {};
    const e = j.error;
    if (e && typeof e === 'object') {
      code = String(e.code || '');
      message = e.message || '';
      logId = e.log_id || e.logid || '';
    } else if (typeof e === 'string') {
      code = e; // endpoint token: { error, error_description, log_id }
      message = j.error_description || '';
      logId = j.log_id || '';
    }
  } catch {
    message = String(body || '').slice(0, 200);
  }
  const shown = FRIENDLY[code] || message;
  const text = `TikTok ${where}: ${status}${code ? ` ${code}` : ''}${shown ? ` — ${shown}` : ''}${logId ? ` (log ${logId})` : ''}`;
  const err = new Error(text.slice(0, 400));
  err.status = status;
  err.reason = code;
  if (status === 401 || AUTH_CODES.has(code)) err.auth = true;
  else if (status === 429 || status >= 500 || RETRY_CODES.has(code)) err.retryable = true;
  else if (status >= 400 && status < 500 && status !== 408) err.permanent = true;
  else err.retryable = true;
  return err;
}

// Rencana potongan: berkas kecil dikirim utuh; selain itu potongan 10 MB dan potongan terakhir menampung sisa.
function planChunks(size) {
  if (size <= CHUNK) return { chunkSize: size, count: 1 };
  return { chunkSize: CHUNK, count: Math.floor(size / CHUNK) };
}

function parseJson(t) {
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}

const MAX_LISTED = 500; // video kanal yang dibaca saat mencocokkan
const POST_FIELDS = 'id,title,video_description,duration,create_time,share_url,view_count,like_count,comment_count';
// ID 19 digit diberi tanda kutip dulu supaya tidak dibulatkan JSON.parse.
function videosFrom(raw) {
  const body = parseJson(raw.replace(/"id"\s*:\s*(\d{15,})/g, '"id":"$1"'));
  const d = (body && body.data) || {};
  return { videos: d.videos || [], cursor: d.cursor, more: !!d.has_more };
}
function toPost(v) {
  const text = String(v.video_description || v.title || '');
  return {
    id: String(v.id), title: captionTitle(text), text, url: v.share_url || `https://www.tiktok.com/@/video/${v.id}`,
    publishedAt: Number(v.create_time || 0) * 1000, duration: Number(v.duration) > 0 ? Number(v.duration) : null,
    views: Number(v.view_count || 0), likes: Number(v.like_count || 0), comments: Number(v.comment_count || 0),
  };
}

function createTiktokAdapter(cfg, { fetchImpl, sleep, pollMs = POLL_MS, pollTimeoutMs = POLL_TIMEOUT_MS } = {}) {
  const f = (...a) => (fetchImpl || fetch)(...a);
  const wait = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  // Dibaca setiap kali dipakai: client bisa diisi/diganti dari aplikasi tanpa restart.
  const clientKey = () => cfg.tiktokClientKey;
  const clientSecret = () => cfg.tiktokClientSecret;

  async function tokenRequest(params) {
    const res = await f(`${API}/oauth/token/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' },
      body: new URLSearchParams({ client_key: clientKey(), client_secret: clientSecret(), ...params }),
      signal: AbortSignal.timeout(30000),
    });
    const body = parseJson(await res.text());
    if (!res.ok || (body && body.error)) throw apiError(res.status, body, 'token');
    return body;
  }

  // Panggilan API biasa. Teks mentah ikut dikembalikan: ID video TikTok berupa int64 dan rusak bila lewat JSON.parse.
  async function call(tokens, method, pathQuery, jsonBody, where) {
    const res = await f(`${API}/${pathQuery}`, {
      method,
      headers: { Authorization: `Bearer ${tokens.accessToken}`, ...(jsonBody !== undefined ? { 'Content-Type': 'application/json; charset=UTF-8' } : {}) },
      body: jsonBody !== undefined ? JSON.stringify(jsonBody) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    const raw = await res.text();
    const body = parseJson(raw);
    // TikTok bisa membalas HTTP 200 dengan error.code selain "ok".
    const e = body && typeof body === 'object' && body.error;
    if (!res.ok || (e && e.code && e.code !== 'ok')) throw apiError(res.status, body, where || pathQuery.split('?')[0]);
    return { body, raw };
  }

  function toTokens(t, prev) {
    const now = Date.now();
    return {
      accessToken: t.access_token,
      refreshToken: t.refresh_token || (prev && prev.refreshToken),
      expiresAt: now + (t.expires_in || 7200) * 1000,
      refreshExpiresAt: t.refresh_expires_in ? now + t.refresh_expires_in * 1000 : prev && prev.refreshExpiresAt,
      scope: t.scope || (prev && prev.scope),
      openId: t.open_id || (prev && prev.openId),
    };
  }

  // Status posting. Daftar ID publik dibaca dari teks mentah supaya angka 19 digit tidak terpotong.
  async function fetchStatus(tokens, publishId) {
    const { body, raw } = await call(tokens, 'POST', 'post/publish/status/fetch/', { publish_id: publishId }, 'status');
    const d = (body && body.data) || {};
    const m = raw.match(/"publicaly_available_post_id"\s*:\s*\[([^\]]*)\]/);
    const ids = m ? m[1].split(',').map((s) => s.replace(/["\s]/g, '')).filter(Boolean) : [];
    return { status: d.status, failReason: d.fail_reason, uploadedBytes: Number(d.uploaded_bytes || 0), publicIds: ids };
  }

  async function shareUrl(tokens, id) {
    try {
      const { body } = await call(tokens, 'POST', 'video/query/?fields=id,share_url', { filters: { video_ids: [id] } }, 'video.query');
      const v = body && body.data && body.data.videos && body.data.videos[0];
      if (v && v.share_url) return v.share_url;
    } catch {
      // Tautan hanya pelengkap. Tanpa scope video.list pakai bentuk umum.
    }
    return `https://www.tiktok.com/@/video/${id}`;
  }

  function failedError(st) {
    const reason = st.failReason || 'unknown';
    const msg = FRIENDLY[reason] || `TikTok gagal memproses video (${reason})`;
    const err = new Error(`TikTok: ${msg}`);
    err.reason = reason;
    if (reason === 'auth_removed') err.auth = true;
    else if (reason === 'internal' || reason === 'video_pull_failed') err.retryable = true;
    else err.permanent = true;
    return err;
  }

  // Tunggu sampai TikTok selesai memproses. Waktu habis → boleh dicoba ulang; publish_id sudah tersimpan,
  // jadi percobaan berikutnya hanya mengecek status, tidak mengunggah ulang.
  async function waitDone(tokens, publishId, onProgress) {
    const until = Date.now() + pollTimeoutMs;
    for (;;) {
      const st = await fetchStatus(tokens, publishId);
      if (st.status === 'PUBLISH_COMPLETE' || st.status === 'SEND_TO_USER_INBOX') return st;
      if (st.status === 'FAILED') throw failedError(st);
      onProgress && onProgress(0.95);
      if (Date.now() >= until) throw Object.assign(new Error('TikTok belum selesai memproses video setelah 10 menit. Status dicek lagi pada percobaan berikutnya.'), { retryable: true });
      await wait(pollMs);
    }
  }

  async function sendChunks({ uploadUrl, filePath, size, plan, onProgress }) {
    const fd = fs.openSync(filePath, 'r');
    try {
      let offset = 0;
      for (let i = 0; i < plan.count; i++) {
        const last = i === plan.count - 1;
        const len = last ? size - offset : plan.chunkSize;
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, offset);
        let res;
        for (let attempt = 0; ; attempt++) {
          try {
            res = await f(uploadUrl, {
              method: 'PUT',
              headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(len), 'Content-Range': `bytes ${offset}-${offset + len - 1}/${size}` },
              body: buf,
              signal: AbortSignal.timeout(10 * 60000),
            });
          } catch (e) {
            if (attempt < 2) {
              await wait(2000);
              continue;
            }
            throw Object.assign(new Error(`Upload ke TikTok terputus: ${e.message}`), { retryable: true });
          }
          if (res.status >= 500 && attempt < 2) {
            await wait(2000);
            continue;
          }
          break;
        }
        if (res.status !== 206 && res.status !== 201) {
          const e = apiError(res.status, parseJson(await res.text()), 'upload');
          // 403 (alamat upload kedaluwarsa), 404 (tugas tidak ada), 416 (rentang tidak cocok): mulai ulang dari init.
          if ([403, 404, 416].includes(res.status)) {
            e.permanent = false;
            e.auth = false;
            e.retryable = true;
            e.sessionExpired = true;
          }
          throw e;
        }
        offset += len;
        onProgress && onProgress(0.9 * (offset / size));
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  return {
    id: 'tiktok',
    get configured() {
      return !!(clientKey() && clientSecret());
    },
    authUrl({ state, redirectUri }) {
      const q = new URLSearchParams({ client_key: clientKey(), response_type: 'code', scope: SCOPES.join(','), redirect_uri: redirectUri, state });
      return `${AUTH_URL}?${q}`;
    },

    async exchangeCode({ code, redirectUri }) {
      const t = await tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: redirectUri });
      if (!t.access_token || !t.refresh_token) throw Object.assign(new Error('TikTok tidak memberi token akses. Coba hubungkan ulang.'), { permanent: true });
      const tokens = toTokens(t);
      const { body } = await call(tokens, 'GET', 'user/info/?fields=open_id,display_name', undefined, 'user.info');
      const u = (body.data && body.data.user) || {};
      tokens.account = { id: u.open_id || tokens.openId, name: u.display_name || u.open_id || tokens.openId };
      if (!tokens.account.id) throw Object.assign(new Error('TikTok tidak memberi ID akun.'), { permanent: true });
      return tokens;
    },

    // Refresh token berganti setiap kali dipakai: yang baru wajib disimpan.
    async refresh(tokens) {
      if (tokens.refreshExpiresAt && tokens.refreshExpiresAt < Date.now()) {
        throw Object.assign(new Error('Izin akun TikTok sudah kedaluwarsa (180 hari). Hubungkan ulang akun.'), { auth: true });
      }
      const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken });
      return { ...tokens, ...toTokens(t, tokens) };
    },

    validate(job, division, filePath, meta) {
      const issues = [];
      let size = -1;
      try {
        size = fs.statSync(filePath).size;
      } catch {
        issues.push('final.mp4 tidak ditemukan');
      }
      if (size === 0) issues.push('final.mp4 kosong (0 byte)');
      if (size > MAX_SIZE) issues.push('final.mp4 lebih dari 4 GB');
      const caption = String((meta && meta.caption) || '').trim();
      const direct = ((division && division.social && division.social.tiktokMode) || 'inbox') === 'direct';
      if (direct && !caption) issues.push('Caption TikTok kosong');
      if ([...caption].length > MAX_CAPTION) issues.push('Caption TikTok lebih dari 2.200 karakter');
      return issues;
    },

    // resume: { uploadSession, onSession(publishId) }. publish_id disimpan segera agar restart tidak menggandakan video.
    async publish({ tokens, filePath, meta, division, onProgress, resume }) {
      const size = fs.statSync(filePath).size;
      const social = (division && division.social) || {};
      const inbox = (social.tiktokMode || 'inbox') !== 'direct';
      const progress = (v) => onProgress && onProgress(v);

      async function finish(st, publishId) {
        progress(1);
        if (inbox || st.status === 'SEND_TO_USER_INBOX') return { postId: publishId, url: null, draft: true, noStats: true };
        const id = st.publicIds[0];
        // Tanpa ID publik (video privat atau belum lolos moderasi), publish_id dipakai sebagai penanda.
        if (!id) return { postId: publishId, url: null, noStats: true };
        return { postId: id, url: await shareUrl(tokens, id) };
      }

      // Sudah pernah dikirim sebelum restart/timeout? Cek status dulu, jangan unggah ulang.
      const prev = resume && resume.uploadSession;
      if (prev) {
        let st = null;
        try {
          st = await fetchStatus(tokens, prev);
        } catch (e) {
          if (e.auth || e.retryable) throw e;
        }
        if (st && (st.status === 'PUBLISH_COMPLETE' || st.status === 'SEND_TO_USER_INBOX')) return finish(st, prev);
        if (st && st.status && st.status.startsWith('PROCESSING') && st.uploadedBytes >= size) {
          return finish(await waitDone(tokens, prev, progress), prev);
        }
        if (st && st.status === 'FAILED' && !['internal', 'video_pull_failed'].includes(st.failReason)) throw failedError(st);
        // Selain itu unggahan lama tidak bisa dilanjutkan: mulai init baru.
      }

      const plan = planChunks(size);
      const source_info = { source: 'FILE_UPLOAD', video_size: size, chunk_size: plan.chunkSize, total_chunk_count: plan.count };
      let initPath;
      let body;
      if (inbox) {
        initPath = 'post/publish/inbox/video/init/';
        body = { source_info }; // API Inbox tidak menerima caption; pemilik akun mengisinya di aplikasi TikTok
      } else {
        const { body: ci } = await call(tokens, 'POST', 'post/publish/creator_info/query/', undefined, 'creator_info');
        const info = (ci && ci.data) || {};
        const options = info.privacy_level_options || [];
        let privacy = PRIVACY_LEVELS.includes(meta.privacyStatus) ? meta.privacyStatus : 'SELF_ONLY';
        if (!options.includes(privacy)) privacy = options.includes('SELF_ONLY') ? 'SELF_ONLY' : options[0];
        if (!privacy) throw Object.assign(new Error('TikTok tidak memberi pilihan privasi untuk akun ini.'), { permanent: true });
        initPath = 'post/publish/video/init/';
        body = {
          post_info: {
            title: String(meta.caption || '').trim(),
            privacy_level: privacy,
            disable_comment: !!info.comment_disabled,
            disable_duet: !!info.duet_disabled,
            disable_stitch: !!info.stitch_disabled,
            brand_content_toggle: false,
            brand_organic_toggle: false,
            is_aigc: social.aiLabel !== false,
          },
          source_info,
        };
      }
      const { body: init } = await call(tokens, 'POST', initPath, body, inbox ? 'inbox.init' : 'video.init');
      const publishId = init && init.data && init.data.publish_id;
      const uploadUrl = init && init.data && init.data.upload_url;
      if (!publishId || !uploadUrl) throw Object.assign(new Error('TikTok tidak memberi publish_id atau alamat upload'), { retryable: true });
      if (resume && resume.onSession) resume.onSession(publishId);

      await sendChunks({ uploadUrl, filePath, size, plan, onProgress: progress });
      return finish(await waitDone(tokens, publishId, progress), publishId);
    },

    // TikTok tidak menerima gambar sampul lewat API, jadi tidak ada setThumbnail.

    // Video publik di akun yang terhubung, terbaru lebih dulu (hanya membaca). Draf dan video privat tidak ikut.
    async listPosts({ tokens }) {
      const posts = [];
      let cursor;
      let more = false;
      do {
        const { raw } = await call(tokens, 'POST', `video/list/?fields=${POST_FIELDS}`, { max_count: 20, ...(cursor ? { cursor } : {}) }, 'video.list');
        const d = videosFrom(raw);
        posts.push(...d.videos.map(toPost));
        more = d.more && !!d.cursor && d.cursor !== cursor;
        cursor = d.cursor;
      } while (more && posts.length < MAX_LISTED);
      return { posts: posts.slice(0, MAX_LISTED), truncated: more || posts.length > MAX_LISTED };
    },
    // video/query hanya mengembalikan video milik akun yang terhubung, jadi ID milik akun lain tidak muncul.
    async getPosts({ tokens, ids }) {
      const out = [];
      for (let i = 0; i < ids.length; i += 20) {
        const { raw } = await call(tokens, 'POST', `video/query/?fields=${POST_FIELDS}`, { filters: { video_ids: ids.slice(i, i + 20).map(String) } }, 'video.query');
        out.push(...videosFrom(raw).videos.map(toPost));
      }
      return out;
    },

    async fetchStats({ tokens, postIds }) {
      const out = {};
      for (let i = 0; i < postIds.length; i += 20) {
        const ids = postIds.slice(i, i + 20).map(String);
        const { body } = await call(tokens, 'POST', 'video/query/?fields=id,view_count,like_count,comment_count', { filters: { video_ids: ids } }, 'video.query');
        for (const v of (body.data && body.data.videos) || []) {
          out[String(v.id)] = { views: Number(v.view_count || 0), likes: Number(v.like_count || 0), comments: Number(v.comment_count || 0) };
        }
      }
      return out;
    },

    async revoke(tokens) {
      const token = tokens.accessToken || tokens.refreshToken;
      if (!token) return;
      await f(`${API}/oauth/revoke/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_key: clientKey(), client_secret: clientSecret(), token }),
        signal: AbortSignal.timeout(15000),
      }).catch(() => {});
    },
  };
}

module.exports = { createTiktokAdapter, apiError, planChunks, PRIVACY_LEVELS };
