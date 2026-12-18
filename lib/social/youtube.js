'use strict';
// Adaptor YouTube: OAuth Google, upload resumable per potongan (tidak membaca seluruh file ke memori),
// statistik dari videos.list. Verifikasi ulang nama field ke dokumentasi resmi bila API berubah.
const fs = require('fs');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const API = 'https://www.googleapis.com/youtube/v3';
const UPLOAD_URL = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';
const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly', // channels.list (nama kanal) + videos.list (views)
  'https://www.googleapis.com/auth/youtube.force-ssl', // videos.delete (tarik dari penayangan)
];
const CHUNK = 8 * 1024 * 1024; // kelipatan 256 KiB

// Klasifikasi error: auth → minta hubungkan ulang; permanent → jangan diulang; selain itu boleh dicoba ulang.
function apiError(status, body, where) {
  let reason = '';
  let message = '';
  try {
    const j = typeof body === 'string' ? JSON.parse(body) : body;
    const e = j.error || {};
    reason = (e.errors && e.errors[0] && e.errors[0].reason) || (typeof j.error === 'string' ? j.error : '') || e.status || '';
    message = e.message || j.error_description || '';
  } catch {
    message = String(body || '').slice(0, 200);
  }
  const err = new Error(`YouTube ${where}: ${status}${reason ? ` ${reason}` : ''}${message ? ` — ${message}` : ''}`.slice(0, 400));
  err.status = status;
  err.reason = reason;
  if (status === 401 || reason === 'invalid_grant' || reason === 'unauthorized_client') err.auth = true;
  else if (/quota|rateLimit|uploadLimitExceeded/i.test(reason)) err.retryable = true;
  else if (status === 403 && /forbidden|insufficientPermissions/i.test(reason)) err.auth = true;
  else if (status >= 400 && status < 500 && ![408, 429].includes(status)) err.permanent = true;
  else err.retryable = true;
  return err;
}

async function readBody(res) {
  const t = await res.text();
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}

// "PT1M4S" -> 64 (detik)
function isoSeconds(d) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(d || ''));
  return m ? Number(m[1] || 0) * 86400 + Number(m[2] || 0) * 3600 + Number(m[3] || 0) * 60 + Number(m[4] || 0) : null;
}
const MAX_LISTED = 500;

function createYoutubeAdapter(cfg) {
  // Dibaca setiap kali dipakai: client bisa diisi/diganti dari aplikasi tanpa restart.
  const clientId = () => cfg.googleClientId;
  const clientSecret = () => cfg.googleClientSecret;

  async function tokenRequest(params) {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId(), client_secret: clientSecret(), ...params }),
      signal: AbortSignal.timeout(30000),
    });
    const body = await readBody(res);
    if (!res.ok) throw apiError(res.status, body, 'token');
    return body;
  }

  async function api(tokens, pathQuery) {
    const res = await fetch(`${API}/${pathQuery}`, { headers: { Authorization: `Bearer ${tokens.accessToken}` }, signal: AbortSignal.timeout(30000) });
    const body = await readBody(res);
    if (!res.ok) throw apiError(res.status, body, pathQuery.split('?')[0]);
    return body;
  }

  const toPost = (v) => ({
    id: v.id,
    title: (v.snippet && v.snippet.title) || '',
    description: (v.snippet && v.snippet.description) || '',
    tags: (v.snippet && v.snippet.tags) || [],
    channelId: v.snippet && v.snippet.channelId,
    publishedAt: v.snippet && v.snippet.publishedAt ? Date.parse(v.snippet.publishedAt) : 0,
    duration: isoSeconds(v.contentDetails && v.contentDetails.duration),
    privacy: v.status && v.status.privacyStatus,
    url: `https://www.youtube.com/watch?v=${v.id}`,
    views: Number((v.statistics && v.statistics.viewCount) || 0),
    likes: Number((v.statistics && v.statistics.likeCount) || 0),
    comments: Number((v.statistics && v.statistics.commentCount) || 0),
  });

  async function getPosts({ tokens, ids }) {
    const out = [];
    for (let i = 0; i < ids.length; i += 50) {
      const r = await api(tokens, `videos?part=snippet,contentDetails,statistics,status&id=${ids.slice(i, i + 50).map(encodeURIComponent).join(',')}`);
      out.push(...(r.items || []).map(toPost));
    }
    return out;
  }

  return {
    id: 'youtube',
    get configured() {
      return !!(clientId() && clientSecret());
    },
    authUrl({ state, redirectUri }) {
      const q = new URLSearchParams({
        client_id: clientId(),
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: SCOPES.join(' '),
        access_type: 'offline',
        // select_account: selalu tampilkan pemilih akun, supaya tiap divisi bisa memakai akun Google berbeda.
        prompt: 'select_account consent',
        include_granted_scopes: 'true',
        state,
      });
      return `${AUTH_URL}?${q}`;
    },

    async exchangeCode({ code, redirectUri }) {
      const t = await tokenRequest({ code, redirect_uri: redirectUri, grant_type: 'authorization_code' });
      if (!t.refresh_token) throw Object.assign(new Error('Google tidak memberi refresh token. Cabut akses aplikasi di akun Google lalu hubungkan ulang.'), { permanent: true });
      const tokens = { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + (t.expires_in || 3600) * 1000, scope: t.scope };
      const ch = await api(tokens, 'channels?part=snippet&mine=true');
      const item = ch.items && ch.items[0];
      if (!item) throw Object.assign(new Error('Akun Google ini belum punya kanal YouTube.'), { permanent: true });
      tokens.account = { id: item.id, name: item.snippet.customUrl || item.snippet.title };
      return tokens;
    },

    async refresh(tokens) {
      const t = await tokenRequest({ refresh_token: tokens.refreshToken, grant_type: 'refresh_token' });
      return { ...tokens, accessToken: t.access_token, expiresAt: Date.now() + (t.expires_in || 3600) * 1000, refreshToken: t.refresh_token || tokens.refreshToken };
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
      const m = meta || {};
      if (!m.title || !String(m.title).trim()) issues.push('Judul YouTube kosong');
      if (String(m.title || '').length > 100) issues.push('Judul YouTube lebih dari 100 karakter');
      if (/[<>]/.test(m.title || '') || /[<>]/.test(m.description || '')) issues.push('Judul/deskripsi tidak boleh berisi tanda < atau >');
      if (Buffer.byteLength(m.description || '') > 5000) issues.push('Deskripsi YouTube lebih dari 5.000 byte');
      if ((m.tags || []).join(',').length > 500) issues.push('Total tag lebih dari 500 karakter');
      return issues;
    },

    // resume: { uploadSession, onSession(url) }. onSession dipanggil segera agar sesi bisa dilanjutkan setelah restart.
    async publish({ tokens, filePath, meta, division, onProgress, resume }) {
      const size = fs.statSync(filePath).size;
      const auth = { Authorization: `Bearer ${tokens.accessToken}` };
      let session = resume && resume.uploadSession;
      let offset = 0;

      const nextOffset = (res) => {
        const r = res.headers.get('range'); // "bytes=0-12345"
        const m = r && r.match(/-(\d+)$/);
        return m ? Number(m[1]) + 1 : 0;
      };
      const done = (v) => {
        if (!v || !v.id) throw Object.assign(new Error('Respons upload YouTube tidak berisi ID video'), { retryable: true });
        return { postId: v.id, url: `https://www.youtube.com/watch?v=${v.id}` };
      };

      if (session) {
        // Tanyakan sudah sampai byte ke berapa.
        const res = await fetch(session, { method: 'PUT', headers: { ...auth, 'Content-Range': `bytes */${size}`, 'Content-Length': '0' }, signal: AbortSignal.timeout(60000) });
        if (res.status === 200 || res.status === 201) return done(await readBody(res));
        if (res.status === 308) offset = nextOffset(res);
        else session = null; // sesi kedaluwarsa (404/410): mulai sesi baru
      }

      if (!session) {
        const social = (division && division.social) || {};
        const body = {
          snippet: { title: meta.title, description: meta.description || '', tags: meta.tags || [], categoryId: meta.categoryId || '22' },
          status: {
            privacyStatus: meta.privacyStatus || 'private',
            selfDeclaredMadeForKids: !!social.madeForKids,
            // Penanda konten sintetis/AI (status.containsSyntheticMedia).
            containsSyntheticMedia: social.aiLabel !== false,
          },
        };
        const res = await fetch(UPLOAD_URL, {
          method: 'POST',
          headers: { ...auth, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'video/mp4' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(60000),
        });
        if (!res.ok) throw apiError(res.status, await readBody(res), 'videos.insert');
        session = res.headers.get('location');
        if (!session) throw Object.assign(new Error('YouTube tidak memberi URL sesi upload'), { retryable: true });
        offset = 0;
      }
      if (resume && resume.onSession) resume.onSession(session);

      const fd = fs.openSync(filePath, 'r');
      try {
        while (offset < size) {
          const len = Math.min(CHUNK, size - offset);
          const buf = Buffer.alloc(len);
          fs.readSync(fd, buf, 0, len, offset);
          const res = await fetch(session, {
            method: 'PUT',
            headers: { ...auth, 'Content-Length': String(len), 'Content-Range': `bytes ${offset}-${offset + len - 1}/${size}`, 'Content-Type': 'video/mp4' },
            body: buf,
            signal: AbortSignal.timeout(10 * 60000),
          });
          if (res.status === 200 || res.status === 201) {
            onProgress && onProgress(1);
            return done(await readBody(res));
          }
          if (res.status === 308) {
            offset = nextOffset(res);
            onProgress && onProgress(offset / size);
            continue;
          }
          const e = apiError(res.status, await readBody(res), 'upload');
          if (res.status === 404 || res.status === 410) e.sessionExpired = true;
          throw e;
        }
        throw Object.assign(new Error('Upload selesai tanpa konfirmasi dari YouTube'), { retryable: true });
      } finally {
        fs.closeSync(fd);
      }
    },

    // Pasang thumbnail kustom pada video yang sudah tayang. Kanal harus sudah terverifikasi di YouTube agar diterima.
    async setThumbnail({ tokens, postId, filePath }) {
      const buf = fs.readFileSync(filePath);
      const res = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(postId)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.accessToken}`, 'Content-Type': 'image/jpeg', 'Content-Length': String(buf.length) },
        body: buf,
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) {
        const e = apiError(res.status, await readBody(res), 'thumbnails.set');
        // 403 di sini berarti kanal belum boleh memasang thumbnail kustom, bukan token yang rusak.
        if (res.status === 403) e.message = `Kanal YouTube ini belum diizinkan memasang thumbnail kustom. Verifikasi kanal lewat youtube.com/verify, lalu tekan Pasang ulang thumbnail. (${e.message})`.slice(0, 400);
        throw e;
      }
      return { ok: true };
    },

    // Video di kanal yang terhubung, terbaru lebih dulu (hanya membaca). truncated: masih ada yang lebih lama.
    async listPosts({ tokens }) {
      const ch = await api(tokens, 'channels?part=contentDetails&mine=true');
      const uploads = ch.items && ch.items[0] && ch.items[0].contentDetails.relatedPlaylists.uploads;
      if (!uploads) return { posts: [], truncated: false };
      const ids = [];
      let page = '';
      do {
        const r = await api(tokens, `playlistItems?part=contentDetails&maxResults=50&playlistId=${encodeURIComponent(uploads)}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`);
        ids.push(...(r.items || []).map((x) => x.contentDetails.videoId));
        page = r.nextPageToken || '';
      } while (page && ids.length < MAX_LISTED);
      return { posts: await getPosts({ tokens, ids: ids.slice(0, MAX_LISTED) }), truncated: !!page || ids.length > MAX_LISTED };
    },

    getPosts,

    async fetchStats({ tokens, postIds }) {
      const out = {};
      for (let i = 0; i < postIds.length; i += 50) {
        const ids = postIds.slice(i, i + 50);
        const r = await api(tokens, `videos?part=statistics&id=${ids.map(encodeURIComponent).join(',')}`);
        for (const it of r.items || []) {
          const s = it.statistics || {};
          out[it.id] = { views: Number(s.viewCount || 0), likes: Number(s.likeCount || 0), comments: Number(s.commentCount || 0) };
        }
      }
      return out;
    },

    // Hapus video dari kanal (videos.delete, balasan 204). 404 dibaca pemanggil sebagai "sudah tidak ada".
    async remove({ tokens, postId }) {
      const res = await fetch(`${API}/videos?id=${encodeURIComponent(postId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${tokens.accessToken}` }, signal: AbortSignal.timeout(30000) });
      if (res.status === 204 || res.ok) return { ok: true };
      const body = await readBody(res);
      const e = apiError(res.status, body, 'videos.delete');
      if (res.status === 403 && /insufficientPermissions|forbidden/i.test(e.reason || '')) e.message = 'Izin akun YouTube belum mencakup penghapusan video. Hubungkan ulang akun YouTube divisi ini, lalu coba lagi.';
      throw e;
    },

    async revoke(tokens) {
      const token = tokens.refreshToken || tokens.accessToken;
      if (!token) return;
      await fetch(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15000) }).catch(() => {});
    },
  };
}

module.exports = { createYoutubeAdapter, apiError, isoSeconds };
