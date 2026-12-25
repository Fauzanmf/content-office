'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');
const { createMetaAdapter, apiError } = require('../lib/social/meta');
const { inspectMp4 } = require('../lib/social/mp4');
const { Secrets } = require('../lib/secrets');
const { AppSetup } = require('../lib/appsetup');
const { Publisher } = require('../lib/publisher');

const cfg = { metaAppId: '1234567890', metaAppSecret: 'a'.repeat(32), metaConfigId: '' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kd-meta-'));

// MP4 minimal: ftyp, moov (mvhd + trak/tkhd), mdat.
function box(type, ...parts) {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
}
function mp4({ seconds = 45, width = 1080, height = 1920, faststart = true } = {}) {
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12);
  mvhd.writeUInt32BE(seconds * 1000, 16);
  const tkhd = Buffer.alloc(84);
  tkhd.writeInt32BE(0x10000, 40); // matriks identitas
  tkhd.writeUInt32BE(width * 65536, 76);
  tkhd.writeUInt32BE(height * 65536, 80);
  const moov = box('moov', box('mvhd', mvhd), box('trak', box('tkhd', tkhd)));
  const mdat = box('mdat', Buffer.alloc(64));
  const ftyp = box('ftyp', Buffer.from('isom0000'));
  const file = path.join(tmp(), 'final.mp4');
  fs.writeFileSync(file, Buffer.concat(faststart ? [ftyp, moov, mdat] : [ftyp, mdat, moov]));
  return file;
}

// fetch palsu: handler dipilih dari metode + URL; semua panggilan dicatat.
function fake(handlers) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const c = { url: String(url), method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body };
    calls.push(c);
    const key = `${c.method} ${c.url}`;
    for (const [re, h] of handlers) if (re.test(key)) return typeof h === 'function' ? h(c, calls) : json(h);
    throw new Error(`fetch tak terduga: ${key}`);
  };
  return { fetchImpl, calls };
}
const make = (platform, handlers, opts = {}) => {
  const f = fake(handlers);
  return { ...f, adapter: createMetaAdapter(platform, cfg, { fetchImpl: f.fetchImpl, sleep: async () => {}, pollMs: 0, ...opts }) };
};
const form = (c) => Object.fromEntries(new URLSearchParams(String(c.body)));
const sessions = () => {
  const saved = [];
  return { saved, resume: (uploadSession) => ({ uploadSession, onSession: (s) => saved.push(JSON.parse(s)) }) };
};
const page = (id, name, ig) => ({ id, name, access_token: `tok-${id}`, ...(ig ? { instagram_business_account: ig } : {}) });
const login = (pages) => [
  [/fb_exchange_token/, { access_token: 'panjang' }],
  [/oauth\/access_token/, { access_token: 'pendek' }],
  [/me\/accounts/, { data: pages }],
];

test('URL login memakai scope per platform, atau config_id bila diisi', () => {
  const u = new URL(make('instagram', []).adapter.authUrl({ state: 's.t', redirectUri: 'https://k.id/api/oauth/instagram/callback' }));
  assert.equal(u.hostname, 'www.facebook.com');
  assert.match(u.searchParams.get('scope'), /instagram_content_publish/);
  assert.equal(u.searchParams.get('state'), 's.t');
  const withConfig = createMetaAdapter('facebook', { ...cfg, metaConfigId: '999999' });
  const c = new URL(withConfig.authUrl({ state: 's', redirectUri: 'https://k.id/cb' }));
  assert.equal(c.searchParams.get('config_id'), '999999');
  assert.equal(c.searchParams.get('scope'), null);
});

test('satu Halaman langsung terhubung dengan token Halaman', async () => {
  const { adapter } = make('facebook', login([page('11', 'Sains Seru')]));
  const t = await adapter.exchangeCode({ code: 'k', redirectUri: 'https://k.id/cb' });
  assert.equal(t.accessToken, 'tok-11');
  assert.equal(t.pageId, '11');
  assert.equal(t.noExpiry, true);
  assert.deepEqual(t.account, { id: '11', name: 'Sains Seru' });
});

test('lebih dari satu akun Instagram menghasilkan pilihan; Halaman tanpa Instagram dilewati', async () => {
  const { adapter } = make('instagram', login([page('1', 'A', { id: '901', username: 'akun_a' }), page('2', 'B'), page('3', 'C', { id: '903', username: 'akun_c' })]));
  const out = await adapter.exchangeCode({ code: 'k', redirectUri: 'https://k.id/cb' });
  assert.deepEqual(out.choices.map((c) => [c.id, c.name, c.detail]), [['901', '@akun_a', 'Halaman A'], ['903', '@akun_c', 'Halaman C']]);
  assert.equal(adapter.tokensFor(out.choices[1]).igUserId, '903');
});

const granted = (...perms) => ({ data: perms.map((permission) => ({ permission, status: 'granted' })) });
const IG_PERMS = ['pages_show_list', 'pages_read_engagement', 'instagram_basic', 'instagram_content_publish', 'instagram_manage_insights'];

test('tanpa akun Instagram terhubung: pesan menyebut Halaman yang diberikan', async () => {
  const { adapter } = make('instagram', [[/me\/permissions/, granted(...IG_PERMS)], ...login([page('2', 'Sains Seru')])]);
  await assert.rejects(adapter.exchangeCode({ code: 'k', redirectUri: 'x' }), /Halaman yang diberikan saat login \(Sains Seru\) tidak tertaut/);
});

test('Instagram yang hanya ada di connected_instagram_account tetap bisa dipilih', async () => {
  const { adapter, calls } = make('instagram', [
    [/fb_exchange_token/, { access_token: 'panjang' }],
    [/oauth\/access_token/, { access_token: 'pendek' }],
    [/me\/accounts.*connected_instagram_account/, { data: [{ id: '2', name: 'B', access_token: 'tok-2', connected_instagram_account: { id: '902', username: 'akun_b' } }] }],
    [/me\/accounts/, { data: [page('2', 'B')] }],
  ]);
  const t = await adapter.exchangeCode({ code: 'k', redirectUri: 'x' });
  assert.equal(t.igUserId, '902');
  assert.deepEqual(t.account, { id: '902', name: '@akun_b' });
  assert.equal(calls.filter((c) => /me\/accounts/.test(c.url)).length, 2);
});

test('Halaman portofolio bisnis yang diizinkan tetapi tidak ada di me/accounts diambil langsung', async () => {
  const { adapter, calls } = make('facebook', [
    [/debug_token/, { data: { granular_scopes: [{ scope: 'pages_show_list', target_ids: ['11', '33'] }, { scope: 'pages_manage_posts', target_ids: ['11', '33'] }] } }],
    [/GET https:\/\/graph\.facebook\.com\/v[\d.]+\/33\?/, { id: '33', name: 'Jika Jika', access_token: 'tok-33' }],
    ...login([page('11', 'Sains Seru')]),
  ]);
  const out = await adapter.exchangeCode({ code: 'k', redirectUri: 'x' });
  assert.deepEqual(out.choices.map((c) => [c.id, c.name]), [['11', 'Sains Seru'], ['33', 'Jika Jika']]);
  assert.equal(adapter.tokensFor(out.choices[1]).accessToken, 'tok-33');
  const dbg = calls.find((c) => /debug_token/.test(c.url));
  assert.equal(dbg.headers.Authorization, `Bearer ${cfg.metaAppId}|${cfg.metaAppSecret}`);
  assert.doesNotMatch(dbg.url, /access_token=/);
});

test('Instagram di Halaman portofolio bisnis ikut terbaca', async () => {
  const { adapter } = make('instagram', [
    [/debug_token/, { data: { granular_scopes: [{ scope: 'pages_show_list', target_ids: ['33'] }] } }],
    [/\/33\?/, { id: '33', name: 'Jika Jika', access_token: 'tok-33', instagram_business_account: { id: '933', username: 'jikajika' } }],
    ...login([page('11', 'Sains Seru')]),
  ]);
  const t = await adapter.exchangeCode({ code: 'k', redirectUri: 'x' });
  assert.equal(t.igUserId, '933');
  assert.equal(t.pageId, '33');
});

test('izin yang tidak disetujui disebut namanya', async () => {
  const { adapter } = make('instagram', [[/me\/permissions/, granted('pages_show_list', 'instagram_content_publish')], ...login([page('2', 'B')])]);
  await assert.rejects(adapter.exchangeCode({ code: 'k', redirectUri: 'x' }), (e) => e.permanent && /Izin pages_read_engagement, instagram_basic, instagram_manage_insights tidak diberikan/.test(e.message));
});

test('tanpa Halaman sama sekali: minta centang Halaman saat login', async () => {
  const { adapter, calls } = make('instagram', [[/me\/permissions/, granted(...IG_PERMS)], ...login([])]);
  await assert.rejects(adapter.exchangeCode({ code: 'k', redirectUri: 'x' }), /tidak memberikan satu pun Halaman/);
  assert.equal(calls.filter((c) => /me\/accounts/.test(c.url)).length, 1);
});

test('daftar izin gagal dibaca: tetap memberi pesan Halaman', async () => {
  const { adapter } = make('instagram', [[/me\/permissions/, () => json({ error: { code: 1, message: 'x' } }, 500)], ...login([page('2', 'B')])]);
  await assert.rejects(adapter.exchangeCode({ code: 'k', redirectUri: 'x' }), /\(B\) tidak tertaut/);
});

test('inspectMp4 membaca durasi, ukuran, dan letak moov', () => {
  assert.deepEqual(inspectMp4(mp4({ seconds: 30 })), { duration: 30, width: 1080, height: 1920, faststart: true });
  assert.equal(inspectMp4(mp4({ faststart: false })).faststart, false);
  const junk = path.join(tmp(), 'x.mp4');
  fs.writeFileSync(junk, Buffer.alloc(32));
  assert.equal(inspectMp4(junk), null);
});

test('validate: batas durasi dan orientasi per platform', () => {
  const fb = createMetaAdapter('facebook', cfg);
  const ig = createMetaAdapter('instagram', cfg);
  assert.deepEqual(fb.validate({}, {}, mp4({ seconds: 45 }), {}), []);
  assert.match(fb.validate({}, {}, mp4({ seconds: 120 }), {}).join(), /3 sampai 90 detik/);
  assert.deepEqual(ig.validate({}, {}, mp4({ seconds: 120 }), {}), []);
  assert.match(fb.validate({}, {}, mp4({ width: 1920, height: 1080 }), {}).join(), /vertikal/);
});

test('Facebook: mulai, unggah, terbitkan dengan label AI, lalu tunggu sampai tayang', async () => {
  const file = mp4();
  const { adapter, calls } = make('facebook', [
    [/POST .*\/11\/video_reels/, (c) => json(form(c).upload_phase === 'start' ? { video_id: '555' } : { success: true })],
    [/POST https:\/\/rupload/, { success: true }],
    [/GET .*\/555\?/, { status: { video_status: 'ready', publishing_phase: { status: 'complete' } }, permalink_url: '/reel/555/' }],
  ]);
  const s = sessions();
  const out = await adapter.publish({ tokens: { accessToken: 'tok', pageId: '11' }, filePath: file, meta: { caption: 'Halo' }, division: { social: {} }, resume: s.resume() });
  assert.deepEqual(out, { postId: '555', url: 'https://www.facebook.com/reel/555/' });
  assert.deepEqual(s.saved.map((x) => x.stage), ['uploading', 'finishing']);
  const up = calls.find((c) => c.url.startsWith('https://rupload'));
  assert.equal(up.headers.Authorization, 'OAuth tok');
  assert.equal(up.headers.offset, '0');
  assert.equal(up.headers.file_size, String(fs.statSync(file).size));
  const finish = form(calls.filter((c) => c.method === 'POST' && /video_reels/.test(c.url))[1]);
  assert.equal(finish.video_state, 'PUBLISHED');
  assert.equal(finish.description, 'Halo');
  assert.equal(finish.is_ai_generated, 'true');
  assert.ok(calls.every((c) => !c.url.includes('access_token=tok')), 'token tidak boleh ada di URL');
});

test('Facebook: unggahan terputus dilanjutkan dari byte terakhir', async () => {
  const file = mp4();
  let asked = 0;
  const { adapter, calls } = make('facebook', [
    [/GET .*\/555\?/, () => json(asked++ === 0 ? { status: { video_status: 'uploading', uploading_phase: { status: 'in_progress', bytes_transfered: 100 } } } : { status: { publishing_phase: { status: 'complete' } } })],
    [/POST https:\/\/rupload/, { success: true }],
    [/POST .*\/video_reels/, { success: true }],
  ]);
  await adapter.publish({ tokens: { accessToken: 't', pageId: '11' }, filePath: file, meta: {}, resume: sessions().resume(JSON.stringify({ v: '555', stage: 'uploading' })) });
  const up = calls.find((c) => c.url.startsWith('https://rupload'));
  assert.equal(up.headers.offset, '100');
  assert.equal(up.body.size, fs.statSync(file).size - 100);
});

test('Facebook: perintah terbit yang sudah diterima tidak dikirim ulang', async () => {
  let asked = 0;
  const { adapter, calls } = make('facebook', [[/GET .*\/555\?/, () => json({ status: { publishing_phase: { status: asked++ ? 'complete' : 'in_progress' } } })]]);
  const out = await adapter.publish({ tokens: { accessToken: 't', pageId: '11' }, filePath: mp4(), meta: {}, resume: sessions().resume(JSON.stringify({ v: '555', stage: 'finishing' })) });
  assert.equal(out.postId, '555');
  assert.equal(calls.filter((c) => c.method === 'POST').length, 0);
});

test('Instagram: wadah, unggah, tunggu FINISHED, terbitkan', async () => {
  let polls = 0;
  const remuxed = [];
  const { adapter, calls } = make(
    'instagram',
    [
      [/POST .*\/901\/media_publish/, { id: '7001' }],
      [/POST .*\/901\/media$/, { id: 'c1', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/c1' }],
      [/POST https:\/\/rupload/, { success: true }],
      [/GET .*\/c1\?/, () => json({ status_code: polls++ ? 'FINISHED' : 'IN_PROGRESS' })],
      [/GET .*\/7001\?/, { permalink: 'https://www.instagram.com/reel/abc/' }],
    ],
    {
      remux: async (src, out) => {
        remuxed.push(out);
        fs.copyFileSync(src, out);
      },
    },
  );
  const s = sessions();
  const out = await adapter.publish({ tokens: { accessToken: 't', igUserId: '901' }, filePath: mp4({ faststart: false }), meta: { caption: 'Hai' }, division: { social: { aiLabel: false } }, resume: s.resume() });
  assert.deepEqual(out, { postId: '7001', url: 'https://www.instagram.com/reel/abc/' });
  assert.deepEqual(s.saved.map(({ c, stage }) => ({ c, stage })), [{ c: 'c1', stage: 'uploading' }, { c: 'c1', stage: 'uploaded' }]);
  assert.ok(s.saved.every((x) => x.at > 0 && x.at === s.saved[0].at), 'sesi mencatat waktu wadah dibuat');
  const container = form(calls[0]);
  assert.equal(container.upload_type, 'resumable');
  assert.equal(container.media_type, 'REELS');
  assert.equal(container.is_ai_generated, 'false');
  assert.equal(remuxed.length, 1, 'moov di belakang: disalin ulang dulu');
  assert.equal(fs.existsSync(remuxed[0]), false, 'berkas sementara dihapus');
});

test('Instagram: rupload membalas ProcessingFailedError tetapi wadah FINISHED, tetap diterbitkan', async () => {
  const { adapter } = make('instagram', [
    [/POST .*\/901\/media_publish/, { id: '7002' }],
    [/POST .*\/901\/media$/, { id: 'c2', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/c2' }],
    [/POST https:\/\/rupload/, () => json({ debug_info: { retriable: false, type: 'ProcessingFailedError', message: 'Request processing failed' } }, 400)],
    [/GET .*\/c2\?/, { status_code: 'FINISHED' }],
    [/GET .*\/7002\?/, { permalink: 'https://www.instagram.com/reel/def/' }],
  ]);
  const s = sessions();
  const notes = [];
  const out = await adapter.publish({ tokens: { accessToken: 't', igUserId: '901' }, filePath: mp4(), meta: {}, onNote: (t) => notes.push(t), resume: s.resume() });
  assert.deepEqual(out, { postId: '7002', url: 'https://www.instagram.com/reel/def/' });
  assert.equal(notes.length, 1, 'error rupload yang dilewati dicatat ke log');
  assert.match(notes[0], /ProcessingFailedError.*wadah c2 berstatus FINISHED.*dilanjutkan/);
  assert.deepEqual({ ...s.saved.at(-1), at: 0 }, { c: 'c2', stage: 'uploaded', at: 0 });
});

test('Instagram: unggah gagal dan wadah belum menerima video, error asli diteruskan', async () => {
  const { adapter, calls } = make('instagram', [
    [/POST .*\/901\/media$/, { id: 'c3', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/c3' }],
    [/POST https:\/\/rupload/, () => json({ debug_info: { retriable: false, type: 'ProcessingFailedError', message: 'Request processing failed' } }, 400)],
    [/GET .*\/c3\?/, { status_code: 'ERROR', status: 'Error: gagal' }],
  ]);
  await assert.rejects(adapter.publish({ tokens: { accessToken: 't', igUserId: '901' }, filePath: mp4(), meta: {}, resume: sessions().resume() }), (e) => e.permanent && /ProcessingFailedError/.test(e.message));
  assert.equal(calls.filter((c) => /media_publish/.test(c.url)).length, 0);
});

test('Instagram: wadah yang sudah terbit tidak diterbitkan dua kali', async () => {
  const { adapter, calls } = make('instagram', [[/GET .*\/c1\?/, { status_code: 'PUBLISHED' }]]);
  const out = await adapter.publish({ tokens: { accessToken: 't', igUserId: '901' }, filePath: mp4(), meta: {}, resume: sessions().resume(JSON.stringify({ c: 'c1', stage: 'uploaded' })) });
  assert.equal(out.postId, 'c1');
  assert.equal(out.url, null);
  assert.equal(out.noStats, true);
  assert.match(out.warnings[0], /tidak memberi ID postingannya/, 'alasan tanpa tautan dan statistik ikut dikirim');
  assert.equal(calls.length, 1);
});

// Wadah lama c0 masih IN_PROGRESS; wadah baru c5 langsung FINISHED.
const stuckHandlers = () => [
  [/GET .*\/c0\?/, { status_code: 'IN_PROGRESS' }],
  [/POST .*\/901\/media_publish/, (c) => json({ id: form(c).creation_id === 'c5' ? '7005' : '7000' })],
  [/POST .*\/901\/media$/, { id: 'c5', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/c5' }],
  [/POST https:\/\/rupload/, { success: true }],
  [/GET .*\/c5\?/, { status_code: 'FINISHED' }],
  [/GET .*\/700\d\?/, { permalink: 'https://www.instagram.com/reel/baru/' }],
];
const NOW = 1_800_000_000_000;

test('Instagram: wadah lama yang baru sebentar diproses ditunggu, tidak diunggah ulang', async () => {
  let polls = 0;
  const h = stuckHandlers();
  h[0] = [/GET .*\/c0\?/, () => json({ status_code: polls++ ? 'FINISHED' : 'IN_PROGRESS' })];
  const { adapter, calls } = make('instagram', h, { now: () => NOW });
  const session = JSON.stringify({ c: 'c0', stage: 'uploaded', at: NOW - 20 * 60e3 });
  const out = await adapter.publish({ tokens: { accessToken: 't', igUserId: '901' }, filePath: mp4(), meta: {}, resume: sessions().resume(session) });
  assert.equal(out.postId, '7000');
  assert.equal(calls.filter((c) => /\/901\/media$/.test(c.url)).length, 0, 'tidak ada wadah baru');
});

test('Instagram: wadah lama macet lebih dari 1 jam ditinggalkan, video diunggah ulang dari awal', async () => {
  const { adapter, calls } = make('instagram', stuckHandlers(), { now: () => NOW });
  const s = sessions();
  const notes = [];
  const session = JSON.stringify({ c: 'c0', stage: 'uploaded', at: NOW - 61 * 60e3 });
  const out = await adapter.publish({ tokens: { accessToken: 't', igUserId: '901' }, filePath: mp4(), meta: {}, onNote: (t) => notes.push(t), resume: s.resume(session) });
  assert.equal(out.postId, '7005');
  assert.equal(out.url, 'https://www.instagram.com/reel/baru/');
  assert.match(notes.join(' '), /Wadah c0 .*lebih dari 60 menit.*diunggah ulang dari awal/);
  const published = calls.filter((c) => /media_publish/.test(c.url)).map((c) => form(c).creation_id);
  assert.deepEqual(published, ['c5'], 'wadah lama tidak pernah diterbitkan');
  assert.deepEqual(s.saved.at(-1), { c: 'c5', stage: 'uploaded', at: NOW });
});

test('Instagram: sesi lama tanpa catatan waktu dianggap macet dan diunggah ulang', async () => {
  const { adapter, calls } = make('instagram', stuckHandlers(), { now: () => NOW });
  const notes = [];
  const out = await adapter.publish({ tokens: { accessToken: 't', igUserId: '901' }, filePath: mp4(), meta: {}, onNote: (t) => notes.push(t), resume: sessions().resume(JSON.stringify({ c: 'c0', stage: 'uploaded' })) });
  assert.equal(out.postId, '7005');
  assert.match(notes.join(' '), /sejak sebelum waktu unggah dicatat/);
  assert.deepEqual(calls.filter((c) => /media_publish/.test(c.url)).map((c) => form(c).creation_id), ['c5']);
});

test('Instagram: tautan gagal diambil tidak membatalkan posting, tetapi dicatat sebagai peringatan', async () => {
  const { adapter } = make('instagram', [
    [/POST .*\/901\/media_publish/, { id: '7002' }],
    [/GET .*\/c9\?/, { status_code: 'FINISHED' }],
    [/GET .*\/7002\?/, () => json({ error: { code: 10, message: 'izin tautan kurang' } }, 400)],
  ]);
  const out = await adapter.publish({ tokens: { accessToken: 't', igUserId: '901' }, filePath: mp4(), meta: {}, resume: sessions().resume(JSON.stringify({ c: 'c9', stage: 'uploaded' })) });
  assert.equal(out.postId, '7002');
  assert.equal(out.url, null);
  assert.equal(out.warnings.length, 1);
  assert.match(out.warnings[0], /Tautan postingan tidak didapat/);
  assert.match(out.warnings[0], /izin tautan kurang/);
});

const igOk = (cid, postId, { onCreate, status = () => 'FINISHED' } = {}) => [
  [/POST .*\/901\/media_publish/, { id: postId }],
  [/POST .*\/901\/media$/, (c, calls) => (onCreate ? onCreate(c, calls) : json({ id: cid, uri: `https://rupload.facebook.com/ig-api-upload/v27.0/${cid}` }))],
  [/POST https:\/\/rupload/, { success: true }],
  [/GET .*\/c\d+\?/, (c) => json({ status_code: status(c) })],
  [new RegExp(`GET .*/${postId}\\?`), { permalink: 'https://www.instagram.com/reel/x/' }],
];
const igPublish = (adapter, extra = {}) => adapter.publish({ tokens: { accessToken: 't', igUserId: '901' }, filePath: mp4(), meta: {}, resume: sessions().resume(), ...extra });

test('Instagram: sampul Studio dikirim sebagai cover_url saat membuat wadah', async () => {
  const { adapter, calls } = make('instagram', igOk('c1', '7101'));
  const out = await igPublish(adapter, { thumbnailPath: '/x/thumbnail-final.jpg', thumbnailUrl: 'https://kantor.contoh.id/api/cover/ab/1/s.jpg' });
  assert.deepEqual(out, { postId: '7101', url: 'https://www.instagram.com/reel/x/' });
  const container = form(calls[0]);
  assert.equal(container.cover_url, 'https://kantor.contoh.id/api/cover/ab/1/s.jpg');
  assert.equal(container.thumb_offset, undefined);
});

test('Instagram: tanpa URL sampul, frame detik ke-1 dipakai dan alasannya dicatat', async () => {
  const { adapter, calls } = make('instagram', igOk('c1', '7102'));
  const out = await igPublish(adapter, { thumbnailPath: '/x/thumbnail-final.jpg', thumbnailUrl: null });
  const container = form(calls[0]);
  assert.equal(container.cover_url, undefined);
  assert.equal(container.thumb_offset, '1000');
  assert.equal(out.warnings.length, 1);
  assert.match(out.warnings[0], /alamat kantor/);
  const plain = make('instagram', igOk('c1', '7103'));
  const out2 = await igPublish(plain.adapter);
  assert.equal(form(plain.calls[0]).thumb_offset, '1000');
  assert.equal(out2.warnings, undefined, 'tanpa berkas sampul tidak ada catatan');
});

test('Instagram: wadah dengan sampul gagal diproses, diunggah ulang sekali dengan frame detik ke-1', async () => {
  let made = 0;
  const { adapter, calls } = make(
    'instagram',
    igOk('c1', '7104', {
      onCreate: () => (made++, json({ id: `c${made}`, uri: `https://rupload.facebook.com/ig-api-upload/v27.0/c${made}` })),
      status: (c) => (/\/c1\?/.test(c.url) ? 'ERROR' : 'FINISHED'),
    }),
  );
  const out = await igPublish(adapter, { thumbnailPath: '/x/t.jpg', thumbnailUrl: 'https://kantor.contoh.id/api/cover/ab/1/s.jpg' });
  assert.equal(out.postId, '7104');
  const creates = calls.filter((c) => c.method === 'POST' && /\/901\/media$/.test(c.url)).map(form);
  assert.equal(creates.length, 2);
  assert.ok(creates[0].cover_url);
  assert.equal(creates[1].cover_url, undefined);
  assert.equal(creates[1].thumb_offset, '1000');
  assert.match(out.warnings.at(-1), /menolak sampul dari Studio/);
});

test('Instagram: video bermasalah tetap gagal setelah satu percobaan tanpa sampul', async () => {
  let made = 0;
  const { adapter, calls } = make(
    'instagram',
    igOk('c1', '7105', {
      onCreate: () => (made++, json({ id: `c${made}`, uri: `https://rupload.facebook.com/ig-api-upload/v27.0/c${made}` })),
      status: () => 'ERROR',
    }),
  );
  await assert.rejects(igPublish(adapter, { thumbnailPath: '/x/t.jpg', thumbnailUrl: 'https://kantor.contoh.id/api/cover/ab/1/s.jpg' }), (e) => e.permanent && /gagal memproses video/.test(e.message));
  assert.equal(calls.filter((c) => c.method === 'POST' && /\/901\/media$/.test(c.url)).length, 2);
  assert.equal(calls.filter((c) => /media_publish/.test(c.url)).length, 0);
});

test('Instagram: unggahan gagal tidak diulang tanpa sampul', async () => {
  const { adapter, calls } = make('instagram', [
    [/POST .*\/901\/media$/, { id: 'c3', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/c3' }],
    [/POST https:\/\/rupload/, () => json({ debug_info: { retriable: false, type: 'ProcessingFailedError', message: 'Request processing failed' } }, 400)],
    [/GET .*\/c3\?/, { status_code: 'ERROR', status: 'Error: gagal' }],
  ]);
  await assert.rejects(igPublish(adapter, { thumbnailPath: '/x/t.jpg', thumbnailUrl: 'https://kantor.contoh.id/api/cover/ab/1/s.jpg' }), /ProcessingFailedError/);
  assert.equal(calls.filter((c) => c.method === 'POST' && /\/901\/media$/.test(c.url)).length, 1);
});

test('alamat unggah di luar host Meta ditolak sebelum token dikirim', async () => {
  const { adapter, calls } = make('instagram', [[/POST .*\/media$/, { id: 'c1', uri: 'https://jahat.example/u' }]]);
  await assert.rejects(adapter.publish({ tokens: { accessToken: 't', igUserId: '901' }, filePath: mp4(), meta: {}, resume: sessions().resume() }), /tidak dikenal/);
  assert.equal(calls.length, 1);
});

test('klasifikasi error Graph API', () => {
  const err = (status, error) => apiError('facebook', status, { error }, 'x');
  assert.equal(err(400, { code: 190 }).auth, true);
  assert.equal(err(403, { code: 200 }).auth, true);
  assert.equal(err(400, { code: 4 }).retryable, true);
  assert.equal(err(400, { code: 9, error_subcode: 2207042 }).retryable, true);
  assert.equal(err(400, { code: 100 }).permanent, true);
  assert.equal(err(500, {}).retryable, true);
});

test('statistik: izin kurang tidak dianggap akun putus; token mati dianggap putus', async () => {
  const denied = make('facebook', [[/video_insights/, () => json({ error: { code: 200, message: 'izin' } }, 403)]]);
  await assert.rejects(denied.adapter.fetchStats({ tokens: { accessToken: 't' }, postIds: ['1'] }), (e) => !e.auth);
  const dead = make('facebook', [[/video_insights/, () => json({ error: { code: 190 } }, 400)]]);
  await assert.rejects(dead.adapter.fetchStats({ tokens: { accessToken: 't' }, postIds: ['1'] }), (e) => e.auth === true);
  const ig = make('instagram', [[/insights/, { data: [{ name: 'views', values: [{ value: 9 }] }, { name: 'likes', total_value: { value: 2 } }] }]]);
  assert.deepEqual(await ig.adapter.fetchStats({ tokens: { accessToken: 't' }, postIds: ['1'] }), { 1: { views: 9, likes: 2, comments: 0 } });
});

test('aplikasi Meta disimpan sekali untuk Facebook dan Instagram, rahasia tidak keluar lewat info()', async () => {
  const c = { dataDir: tmp(), secretKey: '', mockSocial: false, publicUrl: '', metaAppId: '', metaAppSecret: '', metaConfigId: '' };
  const store = { data: { settings: { social: {} } }, save() {} };
  const secrets = Secrets.fromConfig(c);
  const setup = new AppSetup({ cfg: c, secrets, store });
  assert.throws(() => setup.saveMeta({ appId: 'abc', appSecret: 'x'.repeat(32) }), /App ID/);
  setup.saveMeta({ appId: '1234567890', appSecret: 's'.repeat(32) });
  const info = setup.info();
  assert.equal(info.facebook.configured, true);
  assert.equal(info.instagram.configured, true);
  assert.ok(!JSON.stringify(info).includes('s'.repeat(32)));
  const again = { ...c, metaAppId: '', metaAppSecret: '' };
  new AppSetup({ cfg: again, secrets, store });
  assert.equal(again.metaAppId, '1234567890');
  const cut = [];
  await setup.resetMeta(async (p) => (cut.push(p), 1));
  assert.deepEqual(cut, ['facebook', 'instagram']);
  assert.equal(setup.info().facebook.configured, false);
});

test('Publisher: pilihan Halaman disimpan tanpa token di state, lalu dipakai setelah dipilih', async () => {
  const c = { dataDir: tmp(), secretKey: '', mockSocial: false, publicUrl: 'https://k.id', statsIntervalHours: 6, ...cfg };
  const div = { id: 'abc123', name: 'Sains', social: {} };
  const store = { data: { settings: {}, divisions: [div], jobs: [] }, save() {}, division: (id) => (id === div.id ? div : null), job: () => null };
  const orch = Object.assign(new EventEmitter(), { changed() {}, log() {} });
  const secrets = Secrets.fromConfig(c);
  const { fetchImpl } = fake(login([page('1', 'A'), page('2', 'B')]));
  const adapter = createMetaAdapter('facebook', c, { fetchImpl });
  const pub = new Publisher({ store, cfg: c, orch, secrets, adapters: { facebook: adapter }, autoStart: false });

  const state = new URL(pub.startAuth(div.id, 'facebook')).searchParams.get('state');
  await pub.finishAuth('facebook', { state, code: 'k' });
  const waiting = div.social.accounts.facebook;
  assert.equal(waiting.connected, false);
  assert.deepEqual(waiting.choose.map((x) => x.name), ['A', 'B']);
  assert.ok(!JSON.stringify(div).includes('tok-'), 'token Halaman tidak masuk state');
  await assert.rejects(pub._ensureTokens(div, 'facebook'), (e) => e.waitAccount === true);
  assert.throws(() => pub.choosePage(div.id, 'facebook', '9'), /Pilih salah satu/);

  pub.choosePage(div.id, 'facebook', '2');
  assert.equal(div.social.accounts.facebook.name, 'B');
  assert.equal(div.social.accounts.facebook.choose, undefined);
  assert.equal(div.social.accounts.facebook.tokenExpiresAt, 0);
  assert.equal(secrets.load(div.id, 'facebook').accessToken, 'tok-2');
  assert.throws(() => pub.choosePage(div.id, 'facebook', '2'), /Hubungkan ulang/);
  pub.stop();
});

test('listPosts Facebook: halaman berikutnya, caption jadi judul, tautan lengkap', async () => {
  const { adapter, calls } = make('facebook', [
    [/video_reels.*after=K2/, { data: [{ id: '22', description: '', created_time: '2026-12-02T00:00:00+0000' }] }],
    [/video_reels/, { data: [{ id: '11', description: 'Bulan Besar #sains\n\nisi', created_time: '2026-12-01T00:00:00+0000', length: 30.5, permalink_url: '/reel/11/' }], paging: { next: 'x', cursors: { after: 'K2' } } }],
  ]);
  const r = await adapter.listPosts({ tokens: { accessToken: 't', pageId: 'P1' } });
  assert.equal(r.truncated, false);
  assert.deepEqual(r.posts[0], { id: '11', title: 'Bulan Besar', text: 'Bulan Besar #sains\n\nisi', url: 'https://www.facebook.com/reel/11/', publishedAt: Date.UTC(2026, 11, 1), duration: 30.5, channelId: 'P1' });
  assert.equal(r.posts[1].duration, null);
  assert.equal(r.posts[1].url, 'https://www.facebook.com/reel/22');
  assert.ok(calls.every((c) => c.method === 'GET' && c.url.includes('/P1/video_reels') && !c.url.includes('access_token')), 'hanya membaca, token lewat header');
});

test('listPosts Facebook: field tambahan ditolak, diulang dengan field dasar; token mati tidak diulang', async () => {
  const { adapter } = make('facebook', [
    [/permalink_url/, () => json({ error: { code: 100, message: 'field tidak ada' } }, 400)],
    [/video_reels/, { data: [{ id: '11', description: 'A', updated_time: '2026-12-01T00:00:00+0000' }] }],
  ]);
  const r = await adapter.listPosts({ tokens: { accessToken: 't', pageId: 'P1' } });
  assert.equal(r.posts[0].publishedAt, Date.UTC(2026, 11, 1));
  const dead = make('facebook', [[/video_reels/, () => json({ error: { code: 190 } }, 400)]]);
  await assert.rejects(dead.adapter.listPosts({ tokens: { accessToken: 't', pageId: 'P1' } }), (e) => e.tokenDead === true);
  assert.equal(dead.calls.length, 1);
});

test('listPosts dan getPosts Instagram: hanya Reels, shortcode dikenali', async () => {
  const { adapter } = make('instagram', [[/IG1\/media/, { data: [
    { id: '1', caption: 'Foto', media_type: 'IMAGE', media_product_type: 'FEED', shortcode: 'FOTO1' },
    { id: '2', caption: 'Bulan Besar', media_type: 'VIDEO', media_product_type: 'REELS', shortcode: 'DAbc12', permalink: 'https://www.instagram.com/reel/DAbc12/', timestamp: '2026-12-01T00:00:00+0000' },
  ] }]]);
  const tokens = { accessToken: 't', pageId: 'P1', igUserId: 'IG1' };
  assert.deepEqual((await adapter.listPosts({ tokens })).posts.map((p) => [p.id, p.duration, p.channelId]), [['2', null, 'IG1']]);
  assert.deepEqual((await adapter.getPosts({ tokens, ids: ['DAbc12'] })).map((p) => p.id), ['2']);
  assert.deepEqual(await adapter.getPosts({ tokens, ids: ['FOTO1', '99'] }), []);
});
