'use strict';
// Adaptor Facebook (Reels di Halaman) dan Instagram (Reels) lewat Facebook Login for Business.
// Satu aplikasi Meta dipakai keduanya. Akun Instagram harus Professional dan terhubung ke Halaman Facebook,
// karena unggah langsung dari berkas (tanpa URL publik) hanya tersedia di jalur ini.
// Rujukan: developers.facebook.com/documentation/instagram-platform/content-publishing
// dan developers.facebook.com/documentation/video-api/guides/reels-publishing.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { inspectMp4 } = require('./mp4');
const { captionTitle } = require('../sync');

const VERSION = 'v27.0';
const DIALOG_URL = `https://www.facebook.com/${VERSION}/dialog/oauth`;
const GRAPH = `https://graph.facebook.com/${VERSION}`;
const RUPLOAD = 'https://rupload.facebook.com';
const SCOPES = {
  facebook: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_manage_engagement', 'pages_read_user_content', 'read_insights'],
  instagram: ['pages_show_list', 'pages_read_engagement', 'instagram_basic', 'instagram_content_publish', 'instagram_manage_insights'],
};
const NAME = { facebook: 'Facebook', instagram: 'Instagram' };
const LIMITS = {
  facebook: { min: 3, max: 90 }, // detik
  instagram: { min: 3, max: 15 * 60, size: 300 * 1000 * 1000 },
};
const MAX_CAPTION = 2200;
const POLL_MS = 10e3;
const POLL_TIMEOUT_MS = 10 * 60e3;
// Wadah Instagram yang masih IN_PROGRESS selama ini dianggap macet: ditinggalkan dan video diunggah ulang.
// Aman dari posting ganda karena wadah hanya tayang lewat media_publish, yang tidak dikirim untuk wadah lama.
const IG_STUCK_MS = 60 * 60e3;
const MAX_LISTED = 500; // video kanal yang dibaca saat mencocokkan
const MAX_LIST_PAGES = 20; // Instagram mencampur foto dan video, jadi jumlah halamannya juga dibatasi
// Token Halaman yang dibuat dari token pengguna berumur panjang tidak punya tanggal kedaluwarsa.
const NO_EXPIRY = () => Date.now() + 100 * 365 * 24 * 3600e3;

const TOKEN_CODES = new Set([102, 190]);
const RETRY_CODES = new Set([1, 2, 4, 17, 32, 341, 368, 613, 80001]);
const RETRY_SUBCODES = new Set([2207027, 2207042]); // media belum siap, batas publikasi harian

function parseJson(t) {
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}

// Klasifikasi error: auth → minta hubungkan ulang; retryable → coba lagi dengan backoff; selain itu permanen.
function apiError(platform, status, body, where) {
  const e = (body && typeof body === 'object' && body.error) || {};
  const debug = (body && typeof body === 'object' && body.debug_info) || null;
  const code = Number(e.code || 0);
  const sub = Number(e.error_subcode || 0);
  const msg = e.error_user_msg || e.message || (debug && debug.message) || (typeof body === 'string' ? body.slice(0, 200) : '');
  const tag = code ? ` kode ${code}${sub ? `/${sub}` : ''}` : debug && debug.type ? ` ${debug.type}` : '';
  const err = new Error(`${NAME[platform]} ${where}: ${status}${tag}${msg ? ` — ${msg}` : ''}`.slice(0, 400));
  err.status = status;
  err.code = code;
  if (TOKEN_CODES.has(code)) err.auth = err.tokenDead = true;
  else if (e.is_transient || RETRY_CODES.has(code) || RETRY_SUBCODES.has(sub) || status === 429 || status >= 500 || (debug && debug.retriable)) err.retryable = true;
  else if (status === 401 || code === 10 || code === 283 || (code >= 200 && code <= 299)) err.auth = true;
  else if (status >= 400 && status < 500 && status !== 408) err.permanent = true;
  else err.retryable = true;
  return err;
}

const fail = (message, flags) => Object.assign(new Error(message), flags);
const num = (v) => Number(v || 0);

function parseSession(s) {
  const o = s ? parseJson(s) : null;
  return o && typeof o === 'object' ? o : null;
}

// Salin ulang (tanpa encode ulang) supaya "moov" berada di depan, seperti syarat Instagram.
function ffmpegFaststart(src, out) {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-c', 'copy', '-movflags', '+faststart', out], { timeout: 5 * 60e3 }, (err) => (err ? reject(err) : resolve()));
  });
}

function createMetaAdapter(platform, cfg, { fetchImpl, sleep, pollMs = POLL_MS, pollTimeoutMs = POLL_TIMEOUT_MS, stuckMs = IG_STUCK_MS, now = Date.now, remux = ffmpegFaststart } = {}) {
  const f = (...a) => (fetchImpl || fetch)(...a);
  const wait = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const limits = LIMITS[platform];
  const name = NAME[platform];

  async function request(url, opts, where, timeout = 60000) {
    const res = await f(url, { ...opts, signal: AbortSignal.timeout(timeout) });
    const body = parseJson(await res.text());
    if (!res.ok || (body && typeof body === 'object' && body.error)) throw apiError(platform, res.status, body, where);
    return body;
  }

  // Token dikirim lewat header, bukan URL, supaya tidak tercatat di log server perantara.
  function graph(method, pathname, { token, params = {}, where = pathname } = {}) {
    const q = new URLSearchParams(params).toString();
    const post = method === 'POST';
    return request(
      `${GRAPH}/${pathname}${!post && q ? `?${q}` : ''}`,
      { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: post ? new URLSearchParams(params) : undefined },
      where,
    );
  }

  async function upload(url, token, file, offset, where) {
    // Token hanya boleh dikirim ke host unggah Meta.
    if (!String(url).startsWith(`${RUPLOAD}/`)) throw fail(`${name} memberi alamat unggah yang tidak dikenal`, { permanent: true });
    const blob = await fs.openAsBlob(file);
    return request(
      url,
      { method: 'POST', headers: { Authorization: `OAuth ${token}`, offset: String(offset), file_size: String(blob.size) }, body: offset ? blob.slice(offset) : blob },
      where,
      30 * 60e3,
    );
  }

  // Tanya status berulang sampai `check` mengembalikan hasil. Waktu habis boleh dicoba ulang: sesi sudah tersimpan.
  async function poll(check) {
    const until = Date.now() + pollTimeoutMs;
    for (;;) {
      const out = await check();
      if (out) return out;
      if (Date.now() >= until) throw fail(`${name} belum selesai memproses video setelah 10 menit. Status dicek lagi pada percobaan berikutnya.`, { retryable: true });
      await wait(pollMs);
    }
  }

  async function listPages(userToken, igField = 'instagram_business_account') {
    const out = [];
    let after = '';
    for (let i = 0; i < 10; i++) {
      const body = await graph('GET', 'me/accounts', {
        token: userToken,
        params: { fields: `id,name,access_token,${igField}{id,username}`, limit: '100', ...(after ? { after } : {}) },
        where: 'daftar Halaman',
      });
      out.push(...(body.data || []));
      after = body.paging && body.paging.next && body.paging.cursors ? body.paging.cursors.after : '';
      if (!after) break;
    }
    return out;
  }

  // ID Halaman yang benar-benar diizinkan saat login. Halaman yang dikelola lewat portofolio bisnis
  // sering tidak ikut di me/accounts, tetapi tetap tercatat di granular_scopes token. null bila tidak terbaca.
  async function grantedPageIds(userToken) {
    try {
      const body = await graph('GET', 'debug_token', {
        token: `${cfg.metaAppId}|${cfg.metaAppSecret}`,
        params: { input_token: userToken },
        where: 'cek token',
      });
      const scopes = (body.data && body.data.granular_scopes) || [];
      const ids = scopes.filter((g) => g.scope === 'pages_show_list').flatMap((g) => g.target_ids || []);
      return [...new Set(ids.map(String))];
    } catch {
      return null;
    }
  }

  // me/accounts ditambah Halaman yang diizinkan tetapi tidak ada di sana, diambil satu per satu.
  async function allPages(userToken, igField) {
    const pages = await listPages(userToken, igField);
    const granted = await grantedPageIds(userToken);
    const known = new Set(pages.map((p) => String(p.id)));
    const missing = (granted || []).filter((id) => !known.has(id)).slice(0, 25);
    for (const id of missing) {
      try {
        const p = await graph('GET', id, { token: userToken, params: { fields: `id,name,access_token,${igField}{id,username}` }, where: 'data Halaman' });
        if (p && p.id) pages.push(p);
      } catch {
        // Halaman yang tidak bisa dibaca dilewati; sisanya tetap dipakai.
      }
    }
    if (missing.length) console.info(`[oauth] ${platform}: ${missing.length} Halaman diizinkan tetapi tidak ada di daftar Meta, diambil langsung (${pages.length} Halaman terbaca).`);
    return pages;
  }

  // Halaman yang bisa dipakai platform ini, dalam bentuk token siap simpan.
  function choicesFrom(pages) {
    return pages.flatMap((p) => {
      if (!p.access_token) return [];
      const base = { accessToken: p.access_token, pageId: String(p.id), noExpiry: true };
      if (platform === 'facebook') return [{ id: String(p.id), name: p.name || String(p.id), detail: '', tokens: base }];
      const ig = p.instagram_business_account || p.connected_instagram_account;
      if (!ig || !ig.id) return [];
      const handle = ig.username ? `@${ig.username}` : String(ig.id);
      return [{ id: String(ig.id), name: handle, detail: `Halaman ${p.name || p.id}`, tokens: { ...base, igUserId: String(ig.id) } }];
    });
  }

  // Izin platform ini yang tidak disetujui saat login. null bila Meta tidak menjawab.
  async function missingScopes(userToken) {
    try {
      const body = await graph('GET', 'me/permissions', { token: userToken, where: 'daftar izin' });
      const granted = new Set((body.data || []).filter((p) => p.status === 'granted').map((p) => p.permission));
      return SCOPES[platform].filter((s) => !granted.has(s));
    } catch {
      return null;
    }
  }

  // Sebab paling mungkin login tidak menghasilkan akun, supaya pengguna (dan log server) tahu langkah berikutnya.
  async function noAccountMessage(userToken, pages) {
    const missing = await missingScopes(userToken);
    if (missing && missing.length) {
      return `Izin ${missing.join(', ')} tidak diberikan saat login. Hubungkan ulang dan setujui semua izin. Bila izin itu tidak ditanyakan, tambahkan ke kasus penggunaan aplikasi Meta (docs/SETUP-META.md).`;
    }
    if (platform === 'facebook') return 'Tidak ada Halaman Facebook yang bisa dikelola. Saat login, centang Halaman divisi ini.';
    if (!pages.length) return 'Meta tidak memberikan satu pun Halaman Facebook. Saat login, pada langkah memilih Halaman, centang Halaman yang tertaut ke akun Instagram.';
    const names = pages.slice(0, 3).map((p) => p.name || p.id).join(', ') + (pages.length > 3 ? `, dan ${pages.length - 3} lainnya` : '');
    return `Halaman yang diberikan saat login (${names}) tidak tertaut ke akun Instagram Professional. Tautkan Instagram di pengaturan Halaman itu, atau centang Halaman yang tertaut saat login.`;
  }

  const tokensFor = (choice) => ({ ...choice.tokens, expiresAt: NO_EXPIRY(), account: { id: choice.id, name: choice.name } });

  const adapter = {
    id: platform,
    get configured() {
      return !!(cfg.metaAppId && cfg.metaAppSecret);
    },
    authUrl({ state, redirectUri }) {
      const q = new URLSearchParams({ client_id: cfg.metaAppId, redirect_uri: redirectUri, state, response_type: 'code' });
      // Facebook Login for Business: bila ada konfigurasi, daftar izin diambil dari konfigurasi itu.
      if (cfg.metaConfigId) {
        q.set('config_id', cfg.metaConfigId);
        q.set('override_default_response_type', 'true');
      } else q.set('scope', SCOPES[platform].join(','));
      return `${DIALOG_URL}?${q}`;
    },

    // Satu Halaman → langsung terhubung. Lebih dari satu → { choices } dan pengguna memilih.
    async exchangeCode({ code, redirectUri }) {
      const app = { client_id: cfg.metaAppId, client_secret: cfg.metaAppSecret };
      const short = await graph('GET', 'oauth/access_token', { params: { ...app, redirect_uri: redirectUri, code }, where: 'token' });
      if (!short.access_token) throw fail(`${name} tidak memberi token akses. Coba hubungkan ulang.`, { permanent: true });
      const long = await graph('GET', 'oauth/access_token', { params: { ...app, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token }, where: 'token' });
      const userToken = long.access_token || short.access_token;
      const pages = await allPages(userToken, 'instagram_business_account');
      let choices = choicesFrom(pages);
      if (!choices.length && platform === 'instagram' && pages.length) {
        // Instagram yang ditautkan dari pengaturan Halaman kadang hanya muncul di connected_instagram_account.
        choices = choicesFrom(await allPages(userToken, 'connected_instagram_account').catch(() => []));
      }
      if (!choices.length) throw fail(await noAccountMessage(userToken, pages), { permanent: true });
      return choices.length === 1 ? tokensFor(choices[0]) : { choices };
    },
    tokensFor,

    async refresh(tokens) {
      return { ...tokens, expiresAt: NO_EXPIRY() };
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
      if (limits.size && size > limits.size) issues.push(`final.mp4 lebih dari 300 MB, batas ${name}`);
      const info = size > 0 ? inspectMp4(filePath) : null;
      if (info && info.duration != null && (info.duration < limits.min || info.duration > limits.max)) {
        issues.push(`Durasi ${Math.round(info.duration)} detik di luar batas Reels ${name} (${limits.min} sampai ${limits.max} detik)`);
      }
      if (platform === 'facebook' && info && info.width && info.width >= info.height) issues.push('Reels Facebook hanya menerima video vertikal 9:16');
      if ([...String((meta && meta.caption) || '')].length > MAX_CAPTION) issues.push(`Caption ${name} lebih dari 2.200 karakter`);
      return issues;
    },

    async fetchStats({ tokens, postIds }) {
      const out = {};
      let lastError = null;
      for (const id of postIds.map(String)) {
        try {
          out[id] = await statsOf(tokens.accessToken, id);
        } catch (e) {
          if (e.tokenDead) throw e;
          // Satu video bermasalah (dihapus, izin statistik kurang) tidak menghentikan yang lain.
          lastError = e;
        }
      }
      if (lastError && !Object.keys(out).length) throw fail(lastError.message, { retryable: true });
      return out;
    },

    // Video di kanal yang terhubung, terbaru lebih dulu (hanya membaca). Views tidak ikut di daftar; diambil fetchStats.
    async listPosts({ tokens }) {
      const posts = [];
      let cursor = '';
      for (let i = 0; i < MAX_LIST_PAGES; i++) {
        const body = await listPage(tokens, cursor ? { limit: '50', after: cursor } : { limit: '50' });
        posts.push(...(body.data || []).map((x) => toPost(x, tokens)).filter(Boolean));
        const paging = body.paging || {};
        cursor = paging.next && paging.cursors ? paging.cursors.after || '' : '';
        if (!cursor || posts.length >= MAX_LISTED) break;
      }
      return { posts: posts.slice(0, MAX_LISTED), truncated: !!cursor || posts.length > MAX_LISTED };
    },
    // Diambil dari daftar kanal sendiri: postingan yang ada di sana pasti milik kanal ini (API tidak selalu memberi pemiliknya).
    async getPosts({ tokens, ids }) {
      const want = new Set(ids.map(String));
      return (await adapter.listPosts({ tokens })).posts.filter((p) => want.has(p.id) || (p.code && want.has(p.code)));
    },

    // Izin tidak dicabut dari sini: mencabutnya memutus SEMUA Halaman dan akun Instagram yang dihubungkan
    // dengan login Facebook yang sama, termasuk milik divisi lain. Token cukup dihapus dari kantor.
    async revoke() {},
  };

  let statsOf;
  let listPage; // satu halaman daftar video kanal
  let toPost; // bentuk yang sama di semua adaptor: { id, code?, title, text, url, publishedAt, duration, channelId }

  if (platform === 'facebook') {
    // Field lengkap belum dipastikan diterima di daftar Reels. Bila ditolak, pakai field yang ada di contoh resminya.
    const FULL = 'id,title,description,created_time,updated_time,length,permalink_url';
    const BASIC = 'id,description,updated_time';
    listPage = async (tokens, params) => {
      const get = (fields) => graph('GET', `${tokens.pageId}/video_reels`, { token: tokens.accessToken, params: { ...params, fields }, where: 'daftar Reels' });
      try {
        return await get(FULL);
      } catch (e) {
        if (!e.permanent) throw e;
        return get(BASIC);
      }
    };
    toPost = (v, tokens) => {
      const text = String(v.description || '');
      const length = Number(v.length);
      return {
        id: String(v.id), title: captionTitle(text) || String(v.title || ''), text, url: linkOf(v, v.id),
        publishedAt: Date.parse(v.created_time || v.updated_time || '') || 0, duration: length > 0 ? length : null, channelId: tokens.pageId,
      };
    };

    const done = (s) => {
      const p = (s && s.publishing_phase) || {};
      return ['complete', 'completed'].includes(p.status) || p.publish_status === 'published';
    };
    const uploaded = (s) => ['complete', 'completed'].includes(((s && s.uploading_phase) || {}).status);
    const broken = (s) => {
      if (!s) return '';
      const phase = [s.uploading_phase, s.processing_phase, s.publishing_phase].find((p) => p && p.status === 'error');
      if (phase) return (phase.error && phase.error.message) || 'pemrosesan gagal';
      return ['error', 'expired', 'upload_failed'].includes(s.video_status) ? s.video_status : '';
    };
    const videoInfo = (token, id) => graph('GET', id, { token, params: { fields: 'status,permalink_url' }, where: 'status' });
    const linkOf = (info, id) => {
      const u = info && info.permalink_url;
      return u ? new URL(u, 'https://www.facebook.com').href : `https://www.facebook.com/reel/${id}`;
    };

    adapter.publish = async ({ tokens, filePath, meta, division, onProgress, resume }) => {
      const token = tokens.accessToken;
      const progress = (v) => onProgress && onProgress(v);
      const save = (s) => resume && resume.onSession && resume.onSession(JSON.stringify(s));
      const aiLabel = ((division && division.social) || {}).aiLabel !== false;
      const finished = (info, id) => (progress(1), { postId: id, url: linkOf(info, id) });

      let videoId = null;
      let offset = 0;
      let stage = 'new';
      const prev = parseSession(resume && resume.uploadSession);
      if (prev && prev.v) {
        let info = null;
        try {
          info = await videoInfo(token, prev.v);
        } catch (e) {
          if (e.auth || e.retryable) throw e;
        }
        const s = info && info.status;
        if (done(s)) return finished(info, prev.v);
        if (s && !broken(s)) {
          videoId = prev.v;
          const publishing = ((s.publishing_phase || {}).status || 'not_started') !== 'not_started';
          // Perintah terbit yang sudah diterima tidak dikirim dua kali.
          if (prev.stage === 'finishing' && publishing) stage = 'wait';
          else if (uploaded(s)) stage = 'finish';
          else {
            stage = 'upload';
            offset = num((s.uploading_phase || {}).bytes_transfered);
          }
        }
      }

      if (stage === 'new') {
        const start = await graph('POST', `${tokens.pageId}/video_reels`, { token, params: { upload_phase: 'start' }, where: 'mulai unggah' });
        if (!start.video_id) throw fail('Facebook tidak memberi video_id', { retryable: true });
        videoId = String(start.video_id);
        save({ v: videoId, stage: 'uploading' });
        stage = 'upload';
      }
      if (stage === 'upload') {
        progress(0.1);
        await upload(`${RUPLOAD}/video-upload/${VERSION}/${videoId}`, token, filePath, offset, 'unggah');
        stage = 'finish';
      }
      progress(0.7);
      if (stage === 'finish') {
        save({ v: videoId, stage: 'finishing' });
        await graph('POST', `${tokens.pageId}/video_reels`, {
          token,
          params: { upload_phase: 'finish', video_id: videoId, video_state: 'PUBLISHED', description: String(meta.caption || ''), is_ai_generated: String(aiLabel) },
          where: 'terbitkan',
        });
      }
      progress(0.9);
      const info = await poll(async () => {
        const i = await videoInfo(token, videoId);
        const why = broken(i.status);
        if (why) throw fail(`Facebook gagal memproses video: ${why}`, { permanent: true });
        return done(i.status) ? i : null;
      });
      return finished(info, videoId);
    };

    // Sampul Reels. Gagal di sini tidak membatalkan posting (ditangani Publisher).
    adapter.setThumbnail = async ({ tokens, postId, filePath }) => {
      const form = new FormData();
      form.set('source', await fs.openAsBlob(filePath, { type: 'image/jpeg' }), 'thumbnail.jpg');
      form.set('is_preferred', 'true');
      await request(`${GRAPH}/${postId}/thumbnails`, { method: 'POST', headers: { Authorization: `Bearer ${tokens.accessToken}` }, body: form }, 'thumbnail');
      return { ok: true };
    };

    adapter.remove = async ({ tokens, postId }) => {
      await graph('DELETE', String(postId), { token: tokens.accessToken, where: 'hapus' });
      return { ok: true };
    };

    statsOf = async (token, id) => {
      const insights = await graph('GET', `${id}/video_insights`, { token, params: { metric: 'blue_reels_play_count', period: 'lifetime' }, where: 'views' });
      const row = (insights.data || [])[0];
      const out = { views: num(row && row.values && row.values[0] && row.values[0].value), likes: 0, comments: 0 };
      try {
        const v = await graph('GET', id, { token, params: { fields: 'likes.summary(true).limit(0),comments.summary(true).limit(0)' }, where: 'suka' });
        out.likes = num(v.likes && v.likes.summary && v.likes.summary.total_count);
        out.comments = num(v.comments && v.comments.summary && v.comments.summary.total_count);
      } catch (e) {
        if (e.tokenDead) throw e;
      }
      return out;
    };
  } else {
    listPage = (tokens, params) =>
      graph('GET', `${tokens.igUserId}/media`, { token: tokens.accessToken, params: { ...params, fields: 'id,caption,media_type,media_product_type,permalink,shortcode,timestamp' }, where: 'daftar Reels' });
    // Foto dan carousel dilewati. Instagram tidak memberi durasi video.
    toPost = (m, tokens) => {
      if (m.media_product_type ? m.media_product_type !== 'REELS' : m.media_type !== 'VIDEO') return null;
      const text = String(m.caption || '');
      return { id: String(m.id), code: m.shortcode || null, title: captionTitle(text), text, url: m.permalink || null, publishedAt: Date.parse(m.timestamp || '') || 0, duration: null, channelId: tokens.igUserId };
    };

    const containerStatus = async (token, id) => (await graph('GET', id, { token, params: { fields: 'status_code,status' }, where: 'status' })) || {};
    const waitReady = (token, id) =>
      poll(async () => {
        const s = await containerStatus(token, id);
        if (s.status_code === 'FINISHED' || s.status_code === 'PUBLISHED') return s.status_code;
        if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw fail(`Instagram gagal memproses video (${s.status || s.status_code})`, { permanent: true });
        return null;
      });
    // Terbit tetapi ID postingnya tidak sempat diterima (server mati di tengah jalan): tandai tanpa statistik.
    const unknownPost = (containerId) => ({ postId: containerId, url: null, noStats: true, warnings: ['Instagram sudah menayangkan video ini, tetapi tidak memberi ID postingannya, jadi tautan dan statistik tidak tersedia di sini.'] });

    async function release(tokens, containerId, progress) {
      const published = await graph('POST', `${tokens.igUserId}/media_publish`, { token: tokens.accessToken, params: { creation_id: containerId }, where: 'terbitkan' });
      if (!published.id) throw fail('Instagram tidak memberi ID postingan', { retryable: true });
      let url = null;
      const warnings = [];
      try {
        url = (await graph('GET', String(published.id), { token: tokens.accessToken, params: { fields: 'permalink' }, where: 'tautan' })).permalink || null;
      } catch (e) {
        // Tautan hanya pelengkap; videonya sudah tayang.
        warnings.push(`Tautan postingan tidak didapat dari Instagram (${String(e.message || e).slice(0, 150)}). Buka videonya dari aplikasi Instagram.`);
      }
      progress(1);
      return { postId: String(published.id), url, ...(warnings.length ? { warnings } : {}) };
    }

    adapter.publish = async ({ tokens, filePath, thumbnailPath, thumbnailUrl, meta, division, onProgress, onNote, resume }) => {
      const token = tokens.accessToken;
      const progress = (v) => onProgress && onProgress(v);
      // Catatan yang langsung masuk log video, walau unggahannya belum selesai atau gagal.
      const note = (text) => onNote && onNote(text);
      const save = (s) => resume && resume.onSession && resume.onSession(JSON.stringify(s));
      const aiLabel = ((division && division.social) || {}).aiLabel !== false;

      const prev = parseSession(resume && resume.uploadSession);
      if (prev && prev.c) {
        let s = null;
        try {
          s = await containerStatus(token, prev.c);
        } catch (e) {
          if (e.auth || e.retryable) throw e;
        }
        const code = s && s.status_code;
        if (code === 'PUBLISHED') return progress(1), unknownPost(prev.c);
        if (code === 'FINISHED') return release(tokens, prev.c, progress);
        // Sesi tanpa waktu dibuat (tersimpan sebelum aturan ini ada) dianggap sudah macet.
        const stuck = !(Number(prev.at) > 0) || now() - Number(prev.at) >= stuckMs;
        if (code === 'IN_PROGRESS' && prev.stage === 'uploaded' && !stuck) {
          await waitReady(token, prev.c);
          return release(tokens, prev.c, progress);
        }
        if (code === 'IN_PROGRESS' && prev.stage === 'uploaded') {
          const age = Number(prev.at) > 0 ? `lebih dari ${Math.round(stuckMs / 60e3)} menit` : 'sejak sebelum waktu unggah dicatat';
          note(`Wadah ${prev.c} masih diproses Instagram ${age}. Wadah itu ditinggalkan dan video diunggah ulang dari awal.`);
        }
        // Selain itu wadah lama tidak bisa dipakai lagi: buat baru.
      }

      const info = inspectMp4(filePath);
      let file = filePath;
      let temp = null;
      try {
        if (info && !info.faststart) {
          temp = path.join(os.tmpdir(), `kd-ig-${crypto.randomBytes(8).toString('hex')}.mp4`);
          try {
            await remux(filePath, temp);
          } catch (e) {
            throw fail(`Video tidak bisa disiapkan untuk Instagram (ffmpeg): ${String(e.message).slice(0, 150)}`, { retryable: true });
          }
          file = temp;
        }
        // Satu percobaan wadah baru. step mencatat letak kegagalan: hanya gagal saat membuat wadah atau
        // saat Instagram memproses video yang mungkin disebabkan sampul.
        const attempt = async (cover) => {
          let step = 'create';
          try {
            const container = await graph('POST', `${tokens.igUserId}/media`, {
              token,
              params: { media_type: 'REELS', upload_type: 'resumable', caption: String(meta.caption || ''), share_to_feed: 'true', is_ai_generated: String(aiLabel), ...cover },
              where: 'buat wadah',
            });
            if (!container.id) throw fail('Instagram tidak memberi ID wadah', { retryable: true });
            const id = String(container.id);
            const at = now();
            save({ c: id, stage: 'uploading', at });
            progress(0.1);
            step = 'upload';
            try {
              await upload(container.uri || `${RUPLOAD}/ig-api-upload/${VERSION}/${id}`, token, file, 0, 'unggah');
            } catch (e) {
              // rupload kadang membalas 400 ProcessingFailedError padahal berkasnya sudah diterima.
              // Status wadah yang menentukan: bila Instagram sudah memegang videonya, lanjutkan.
              if (e.auth || !e.status) throw e;
              const st = await containerStatus(token, id).catch(() => ({}));
              if (st.status_code !== 'FINISHED' && st.status_code !== 'IN_PROGRESS') throw e;
              note(`Instagram membalas error saat menerima video (${String(e.message || e).slice(0, 200)}), tetapi wadah ${id} berstatus ${st.status_code}, jadi unggahan dilanjutkan.`);
            }
            save({ c: id, stage: 'uploaded', at });
            progress(0.7);
            step = 'process';
            const code = await waitReady(token, id);
            progress(0.9);
            step = 'release';
            return code === 'PUBLISHED' ? unknownPost(id) : await release(tokens, id, progress);
          } catch (e) {
            if (e && typeof e === 'object') e.coverStep = step;
            throw e;
          }
        };

        // Sampul dari Studio lewat URL publik bertanda tangan. Tanpa URL itu, frame detik ke-1 (sama dengan
        // cuplikan cadangan kantor) agar sampul tidak jatuh di frame pembuka yang sering masih hitam.
        const FRAME = { thumb_offset: '1000' };
        const warnings = [];
        if (thumbnailPath && !thumbnailUrl) {
          warnings.push('Sampul dari Studio tidak dikirim ke Instagram karena alamat kantor belum diatur atau hanya bisa dibuka dari jaringan lokal. Instagram memakai frame detik ke-1 sebagai sampul.');
        }
        let out;
        try {
          out = await attempt(thumbnailUrl ? { cover_url: thumbnailUrl } : FRAME);
        } catch (e) {
          const coverMayCause = e && (e.coverStep === 'create' || e.coverStep === 'process');
          if (!thumbnailUrl || !coverMayCause || e.auth || e.retryable) throw e;
          // Instagram mungkin gagal mengunduh sampul. Unggah ulang sekali tanpa sampul Studio;
          // bila videonya sendiri yang bermasalah, percobaan ini gagal juga dan error-nya diteruskan.
          warnings.push(`Instagram menolak sampul dari Studio (${String(e.message || e).slice(0, 150)}), jadi video diunggah ulang dengan frame detik ke-1 sebagai sampul. Pastikan alamat kantor bisa dibuka dari internet.`);
          out = await attempt(FRAME);
        }
        return warnings.length ? { ...out, warnings: [...(out.warnings || []), ...warnings] } : out;
      } finally {
        if (temp) fs.rmSync(temp, { force: true });
      }
    };

    // Instagram tidak diberi fungsi hapus di sini, jadi penarikan dilakukan manual di aplikasinya.

    statsOf = async (token, id) => {
      const body = await graph('GET', `${id}/insights`, { token, params: { metric: 'views,likes,comments' }, where: 'statistik' });
      const by = {};
      for (const m of body.data || []) by[m.name] = num((m.total_value && m.total_value.value) ?? (m.values && m.values[0] && m.values[0].value));
      return { views: by.views || 0, likes: by.likes || 0, comments: by.comments || 0 };
    };
  }

  return adapter;
}

module.exports = { createMetaAdapter, apiError, SCOPES, VERSION };
