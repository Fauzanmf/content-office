'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createYoutubeAdapter } = require('../lib/social/youtube');

// thumbnails.set dengan fetch tiruan: tidak ada panggilan ke Google.
async function setThumbnailWith(status, body) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kd-yt-')), 'thumb.jpg');
  fs.writeFileSync(file, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, opts) => {
    seen.push({ url: String(url), opts });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const adapter = createYoutubeAdapter({ googleClientId: 'x', googleClientSecret: 'y' });
    return { result: await adapter.setThumbnail({ tokens: { accessToken: 'tok' }, postId: 'abc123', filePath: file }).catch((e) => e), seen };
  } finally {
    globalThis.fetch = real;
  }
}

test('YouTube setThumbnail: mengirim JPEG ke videoId yang benar', async () => {
  const { result, seen } = await setThumbnailWith(200, { items: [] });
  assert.deepEqual(result, { ok: true });
  assert.match(seen[0].url, /thumbnails\/set\?videoId=abc123$/);
  assert.equal(seen[0].opts.headers['Content-Type'], 'image/jpeg');
});

test('YouTube setThumbnail 403: pesan menyuruh verifikasi kanal, bukan hubungkan ulang', async () => {
  const { result } = await setThumbnailWith(403, { error: { code: 403, message: "The authenticated user doesn't have permissions to upload and set custom video thumbnails.", errors: [{ reason: 'forbidden' }] } });
  assert.ok(result instanceof Error);
  assert.match(result.message, /youtube\.com\/verify/);
  assert.match(result.message, /Pasang ulang thumbnail/);
  assert.match(result.message, /403 forbidden/, 'pesan asli dari YouTube tetap ada');
});

test('YouTube setThumbnail selain 403: pesan asli dipakai apa adanya', async () => {
  const { result } = await setThumbnailWith(400, { error: { code: 400, message: 'The thumbnail image file is invalid.', errors: [{ reason: 'invalidImage' }] } });
  assert.match(result.message, /^YouTube thumbnails\.set: 400 invalidImage/);
  assert.doesNotMatch(result.message, /verify/);
});
