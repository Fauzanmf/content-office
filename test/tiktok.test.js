'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTiktokAdapter, apiError, planChunks } = require('../lib/social/tiktok');

const cfg = { tiktokClientKey: 'awabcdef12345', tiktokClientSecret: 'rahasia-contoh-123' };
const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers });
const ok = (data) => json({ data, error: { code: 'ok', message: '', log_id: 'x' } });
const tokens = { accessToken: 'act', refreshToken: 'rft', expiresAt: Date.now() + 3600e3, openId: 'OPEN1' };

function tmpFile(size) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-tt-'));
  const file = path.join(dir, 'final.mp4');
  const fd = fs.openSync(file, 'w');
  fs.ftruncateSync(fd, size); // berkas jarang: cukup untuk menguji pembagian potongan
  fs.closeSync(fd);
  return file;
}

// fetch palsu: handlers dicocokkan dari URL; semua panggilan dicatat.
function fake(handlers) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const c = { url: String(url), method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body };
    calls.push(c);
    for (const [frag, h] of handlers) if (c.url.includes(frag)) return typeof h === 'function' ? h(c, calls) : h;
    throw new Error(`fetch tak terduga: ${c.url}`);
  };
  return { fetchImpl, calls };
}
const adapterWith = (handlers, opts = {}) => {
  const f = fake(handlers);
  return { ...f, adapter: createTiktokAdapter(cfg, { fetchImpl: f.fetchImpl, sleep: async () => {}, pollMs: 0, ...opts }) };
};
const bodyOf = (c) => JSON.parse(c.body);

test('URL otorisasi memuat client_key, scope dipisah koma, redirect_uri, dan state', () => {
  const { adapter } = adapterWith([]);
  const u = new URL(adapter.authUrl({ state: 'st.sig', redirectUri: 'https://kantor.contoh.id/api/oauth/tiktok/callback' }));
  assert.equal(u.origin + u.pathname, 'https://www.tiktok.com/v2/auth/authorize/');
  assert.equal(u.searchParams.get('client_key'), cfg.tiktokClientKey);
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.equal(u.searchParams.get('scope'), 'user.info.basic,video.publish,video.upload,video.list');
  assert.equal(u.searchParams.get('state'), 'st.sig');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://kantor.contoh.id/api/oauth/tiktok/callback');
});

test('configured mengikuti cfg setiap kali dipakai', () => {
  const c = { tiktokClientKey: '', tiktokClientSecret: '' };
  const a = createTiktokAdapter(c);
  assert.equal(a.configured, false);
  c.tiktokClientKey = 'k'.repeat(12);
  c.tiktokClientSecret = 's'.repeat(12);
  assert.equal(a.configured, true);
});

test('planChunks: berkas kecil utuh; selebihnya potongan 10 MB dan potongan terakhir menampung sisa', () => {
  assert.deepEqual(planChunks(4194304), { chunkSize: 4194304, count: 1 });
  assert.deepEqual(planChunks(10_000_000), { chunkSize: 10_000_000, count: 1 });
  assert.deepEqual(planChunks(14_999_999), { chunkSize: 10_000_000, count: 1 });
  assert.deepEqual(planChunks(50_000_123), { chunkSize: 10_000_000, count: 5 });
});

test('exchangeCode menyimpan token, kedaluwarsa refresh, dan nama akun', async () => {
  const { adapter, calls } = adapterWith([
    ['/oauth/token/', json({ access_token: 'a1', refresh_token: 'r1', expires_in: 7200, refresh_expires_in: 15552000, open_id: 'OPEN9', scope: 'user.info.basic,video.publish' })],
    ['/user/info/', ok({ user: { open_id: 'OPEN9', display_name: 'Kantor Digital' } })],
  ]);
  const t = await adapter.exchangeCode({ code: 'kode', redirectUri: 'https://k.id/cb' });
  assert.equal(t.accessToken, 'a1');
  assert.equal(t.refreshToken, 'r1');
  assert.deepEqual(t.account, { id: 'OPEN9', name: 'Kantor Digital' });
  assert.ok(t.expiresAt > Date.now() + 7000e3);
  assert.ok(t.refreshExpiresAt > Date.now() + 15_000_000e3);
  const form = new URLSearchParams(String(calls[0].body));
  assert.equal(form.get('grant_type'), 'authorization_code');
  assert.equal(form.get('code'), 'kode');
  assert.equal(form.get('client_key'), cfg.tiktokClientKey);
  assert.equal(calls[1].headers.Authorization, 'Bearer a1');
});

test('refresh menyimpan refresh token baru (berganti tiap pemakaian); kedaluwarsa → minta hubungkan ulang', async () => {
  const { adapter } = adapterWith([['/oauth/token/', json({ access_token: 'a2', refresh_token: 'r2', expires_in: 7200, refresh_expires_in: 100 })]]);
  const t = await adapter.refresh({ ...tokens, account: { id: 'OPEN1', name: 'n' } });
  assert.equal(t.accessToken, 'a2');
  assert.equal(t.refreshToken, 'r2');
  assert.deepEqual(t.account, { id: 'OPEN1', name: 'n' });
  await assert.rejects(adapter.refresh({ ...tokens, refreshExpiresAt: Date.now() - 1 }), (e) => e.auth === true);
});

test('error: kode TikTok diklasifikasikan auth / ulang / permanen, token tidak bocor', async () => {
  const code = (status, c) => apiError(status, { error: { code: c, message: 'pesan', log_id: 'L1' } }, 'uji');
  assert.equal(code(401, 'access_token_invalid').auth, true);
  assert.equal(code(401, 'scope_not_authorized').auth, true);
  assert.equal(apiError(400, { error: 'invalid_grant', error_description: 'x', log_id: 'L2' }, 'token').auth, true);
  assert.equal(code(429, 'rate_limit_exceeded').retryable, true);
  assert.equal(code(503, 'internal_error').retryable, true);
  assert.equal(code(403, 'spam_risk_too_many_pending_share').retryable, true);
  const aud = code(403, 'unaudited_client_can_only_post_to_private_accounts');
  assert.equal(aud.permanent, true);
  assert.match(aud.message, /belum lolos audit/);
  assert.match(aud.message, /log L1/);
  assert.equal(code(400, 'invalid_param').permanent, true);

  // HTTP 200 dengan error.code selain "ok" tetap error.
  const { adapter } = adapterWith([
    ['/user/info/', json({ data: {}, error: { code: 'access_token_invalid', message: 'x', log_id: 'z' } })],
    ['/oauth/token/', json({ access_token: 'act', refresh_token: 'rft' })],
  ]);
  await assert.rejects(adapter.exchangeCode({ code: 'c', redirectUri: 'u' }), (e) => e.auth === true && !/act|rft/.test(e.message));
});

test('mode draf (inbox): init tanpa caption, potongan dengan Content-Range benar, hasil draft', async () => {
  const size = 25_000_123;
  const file = tmpFile(size);
  const puts = [];
  const sessions = [];
  const { adapter, calls } = adapterWith([
    ['/inbox/video/init/', ok({ publish_id: 'v_inbox_file~v2-1.111', upload_url: 'https://upload.tiktok.test/u?x=1' })],
    ['upload.tiktok.test', (c) => (puts.push(c), new Response(null, { status: puts.length === 2 ? 201 : 206 }))],
    ['/status/fetch/', ok({ status: 'SEND_TO_USER_INBOX' })],
  ]);
  const progress = [];
  const r = await adapter.publish({
    tokens,
    filePath: file,
    meta: { caption: 'tidak dikirim di mode draf' },
    division: { social: { tiktokMode: 'inbox' } },
    onProgress: (v) => progress.push(v),
    resume: { uploadSession: null, onSession: (s) => sessions.push(s) },
  });
  assert.deepEqual(r, { postId: 'v_inbox_file~v2-1.111', url: null, draft: true, noStats: true });
  assert.deepEqual(sessions, ['v_inbox_file~v2-1.111']);
  const init = bodyOf(calls[0]);
  assert.deepEqual(init, { source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: 10_000_000, total_chunk_count: 2 } });
  assert.equal(puts.length, 2);
  assert.equal(puts[0].headers['Content-Range'], `bytes 0-9999999/${size}`);
  assert.equal(puts[0].headers['Content-Length'], '10000000');
  assert.equal(puts[1].headers['Content-Range'], `bytes 10000000-${size - 1}/${size}`);
  assert.equal(puts[1].headers['Content-Length'], String(size - 10_000_000)); // potongan terakhir menampung sisa
  assert.equal(puts[0].headers['Content-Type'], 'video/mp4');
  assert.ok(progress.every((v, i) => i === 0 || v >= progress[i - 1]) && progress.at(-1) === 1);
});

test('Direct Post: privasi yang tidak tersedia jatuh ke SELF_ONLY dan video privat tidak punya ID publik', async () => {
  const file = tmpFile(2_000_000);
  const statuses = [{ status: 'PROCESSING_UPLOAD' }, { status: 'PUBLISH_COMPLETE' }];
  const { adapter, calls } = adapterWith([
    ['/creator_info/query/', ok({ privacy_level_options: ['SELF_ONLY'], comment_disabled: true, duet_disabled: false, stitch_disabled: false })],
    ['/video/init/', ok({ publish_id: 'v_pub_file~v2-1.222', upload_url: 'https://upload.tiktok.test/d' })],
    ['upload.tiktok.test', new Response(null, { status: 201 })],
    ['/status/fetch/', () => ok(statuses.shift())],
  ]);
  const r = await adapter.publish({
    tokens,
    filePath: file,
    meta: { caption: 'Halo #tiktok', privacyStatus: 'PUBLIC_TO_EVERYONE' },
    division: { social: { tiktokMode: 'direct', aiLabel: true } },
  });
  assert.deepEqual(r, { postId: 'v_pub_file~v2-1.222', url: null, noStats: true });
  const init = bodyOf(calls.find((c) => c.url.endsWith('/post/publish/video/init/')));
  assert.equal(init.post_info.privacy_level, 'SELF_ONLY');
  assert.equal(init.post_info.title, 'Halo #tiktok');
  assert.equal(init.post_info.disable_comment, true);
  assert.equal(init.post_info.is_aigc, true);
  assert.deepEqual(init.source_info, { source: 'FILE_UPLOAD', video_size: 2_000_000, chunk_size: 2_000_000, total_chunk_count: 1 });
});

test('Direct Post publik: ID video 19 digit tidak terpotong dan tautan diambil dari share_url', async () => {
  const file = tmpFile(1_000_000);
  const BIG = '7077642457847994444'; // lebih besar dari 2^53: rusak kalau lewat JSON.parse
  const { adapter } = adapterWith([
    ['/creator_info/query/', ok({ privacy_level_options: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'] })],
    ['/video/init/', ok({ publish_id: 'v_pub_file~v2-1.333', upload_url: 'https://upload.tiktok.test/d' })],
    ['upload.tiktok.test', new Response(null, { status: 201 })],
    ['/status/fetch/', new Response(`{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[${BIG}]},"error":{"code":"ok","message":"","log_id":"x"}}`, { status: 200 })],
    ['/video/query/', ok({ videos: [{ id: BIG, share_url: 'https://www.tiktok.com/@kantor/video/7077642457847994444?utm=1' }] })],
  ]);
  const r = await adapter.publish({ tokens, filePath: file, meta: { caption: 'c', privacyStatus: 'PUBLIC_TO_EVERYONE' }, division: { social: { tiktokMode: 'direct' } } });
  assert.equal(r.postId, BIG);
  assert.equal(r.url, 'https://www.tiktok.com/@kantor/video/7077642457847994444?utm=1');
  assert.ok(!r.noStats && !r.draft);
});

test('resume: publish_id yang sudah selesai tidak diinisialisasi atau diunggah ulang', async () => {
  const file = tmpFile(1_000_000);
  const { adapter, calls } = adapterWith([['/status/fetch/', ok({ status: 'SEND_TO_USER_INBOX' })]]);
  const r = await adapter.publish({ tokens, filePath: file, meta: {}, division: { social: { tiktokMode: 'inbox' } }, resume: { uploadSession: 'v_inbox_file~v2-1.444', onSession() {} } });
  assert.equal(r.draft, true);
  assert.equal(r.postId, 'v_inbox_file~v2-1.444');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.includes('/status/fetch/'));
});

test('resume: unggahan sudah penuh tapi masih diproses → hanya menunggu status, tanpa unggah ulang', async () => {
  const file = tmpFile(1_000_000);
  const seq = [{ status: 'PROCESSING_UPLOAD', uploaded_bytes: 1_000_000 }, { status: 'PUBLISH_COMPLETE' }];
  const { adapter, calls } = adapterWith([['/status/fetch/', () => ok(seq.shift())]]);
  const r = await adapter.publish({ tokens, filePath: file, meta: {}, division: { social: { tiktokMode: 'direct' } }, resume: { uploadSession: 'v_pub_file~v2-1.555', onSession() {} } });
  assert.equal(r.postId, 'v_pub_file~v2-1.555');
  assert.ok(calls.every((c) => c.url.includes('/status/fetch/')));
});

test('status FAILED: alasan permanen, auth, dan yang boleh diulang dibedakan', async () => {
  const run = async (failReason) => {
    const { adapter } = adapterWith([
      ['/inbox/video/init/', ok({ publish_id: 'p1', upload_url: 'https://upload.tiktok.test/u' })],
      ['upload.tiktok.test', new Response(null, { status: 201 })],
      ['/status/fetch/', ok({ status: 'FAILED', fail_reason: failReason })],
    ]);
    return adapter.publish({ tokens, filePath: tmpFile(1000), meta: {}, division: { social: {} } }).catch((e) => e);
  };
  const f = await run('file_format_check_failed');
  assert.equal(f.permanent, true);
  assert.match(f.message, /format video/);
  assert.equal((await run('internal')).retryable, true);
  assert.equal((await run('auth_removed')).auth, true);
});

test('upload ditolak karena alamat kedaluwarsa (403) → sesi dimulai ulang, bukan gagal permanen', async () => {
  const { adapter } = adapterWith([
    ['/inbox/video/init/', ok({ publish_id: 'p1', upload_url: 'https://upload.tiktok.test/u' })],
    ['upload.tiktok.test', new Response('{}', { status: 403 })],
  ]);
  const e = await adapter.publish({ tokens, filePath: tmpFile(1000), meta: {}, division: { social: {} } }).catch((x) => x);
  assert.equal(e.sessionExpired, true);
  assert.equal(e.retryable, true);
  assert.ok(!e.permanent && !e.auth);
});

test('waktu tunggu pemrosesan habis → boleh dicoba ulang', async () => {
  const { adapter } = adapterWith(
    [
      ['/inbox/video/init/', ok({ publish_id: 'p1', upload_url: 'https://upload.tiktok.test/u' })],
      ['upload.tiktok.test', new Response(null, { status: 201 })],
      ['/status/fetch/', () => ok({ status: 'PROCESSING_UPLOAD' })],
    ],
    { pollTimeoutMs: 0 },
  );
  const e = await adapter.publish({ tokens, filePath: tmpFile(1000), meta: {}, division: { social: {} } }).catch((x) => x);
  assert.equal(e.retryable, true);
  assert.match(e.message, /10 menit/);
});

test('fetchStats membagi permintaan per 20 ID dan memetakan hitungan', async () => {
  const ids = Array.from({ length: 45 }, (_, i) => String(7000000000000000000n + BigInt(i)));
  const { adapter, calls } = adapterWith([['/video/query/', (c) => ok({ videos: bodyOf(c).filters.video_ids.map((id) => ({ id, view_count: 10, like_count: 2, comment_count: 1 })) })]]);
  const out = await adapter.fetchStats({ tokens, postIds: ids });
  assert.deepEqual(calls.map((c) => bodyOf(c).filters.video_ids.length), [20, 20, 5]);
  assert.ok(calls[0].url.includes('fields=id,view_count,like_count,comment_count'));
  assert.equal(Object.keys(out).length, 45);
  assert.deepEqual(out[ids[44]], { views: 10, likes: 2, comments: 1 });
});

test('validate: berkas, caption, dan mode', () => {
  const { adapter } = adapterWith([]);
  const file = tmpFile(1000);
  const direct = { social: { tiktokMode: 'direct' } };
  assert.deepEqual(adapter.validate({}, direct, file, { caption: 'ok' }), []);
  assert.deepEqual(adapter.validate({}, { social: { tiktokMode: 'inbox' } }, file, {}), [], 'draf tidak butuh caption');
  assert.ok(adapter.validate({}, direct, file, { caption: '' }).some((m) => /Caption TikTok kosong/.test(m)));
  assert.ok(adapter.validate({}, direct, file, { caption: 'a'.repeat(2201) }).some((m) => /2\.200/.test(m)));
  assert.ok(adapter.validate({}, direct, path.join(os.tmpdir(), 'tidak-ada.mp4'), { caption: 'x' }).some((m) => /tidak ditemukan/.test(m)));
});

test('listPosts: menelusuri kursor, ID 19 digit utuh, dan getPosts memakai video/query', async () => {
  const BIG_ID = '7301234567890123456';
  const { adapter, calls } = adapterWith([
    ['video/list/', (c) => (bodyOf(c).cursor ? ok({ videos: [{ id: '2', title: 'B' }], cursor: 5, has_more: false }) : new Response(`{"data":{"videos":[{"id":${BIG_ID},"video_description":"Bulan Besar #sains","duration":30,"create_time":1765000000,"share_url":"https://www.tiktok.com/@a/video/1","view_count":7}],"cursor":1765000000000,"has_more":true},"error":{"code":"ok"}}`))],
    ['video/query/', () => ok({ videos: [{ id: BIG_ID, video_description: 'Bulan Besar' }] })],
  ]);
  const r = await adapter.listPosts({ tokens });
  assert.deepEqual(r.posts.map((p) => p.id), [BIG_ID, '2']);
  assert.equal(r.truncated, false);
  assert.equal(r.posts[0].title, 'Bulan Besar');
  assert.equal(r.posts[0].publishedAt, 1765000000000);
  assert.equal(r.posts[0].views, 7);
  assert.equal(bodyOf(calls[0]).max_count, 20);
  assert.deepEqual((await adapter.getPosts({ tokens, ids: [BIG_ID] })).map((p) => p.id), [BIG_ID]);
});
