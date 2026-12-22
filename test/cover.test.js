'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { coverUrl, checkCover, reachableFromInternet, COVER_TTL_MS } = require('../lib/social/cover');

const key = crypto.randomBytes(32);
const now = Date.UTC(2026, 11, 22, 8, 0, 0);
const pathOf = (url) => new URL(url).pathname;

test('URL sampul sah untuk job itu sampai kedaluwarsa', () => {
  const url = coverUrl({ publicUrl: 'https://kantor.contoh.id/', key, jobId: 'abc123', now });
  assert.match(url, /^https:\/\/kantor\.contoh\.id\/api\/cover\/abc123\/\d+\/[a-f0-9]{32}\.jpg$/);
  assert.equal(checkCover({ key, path: pathOf(url), now }), 'abc123');
  assert.equal(checkCover({ key, path: pathOf(url), now: now + COVER_TTL_MS - 1000 }), 'abc123');
  assert.equal(checkCover({ key, path: pathOf(url), now: now + COVER_TTL_MS + 1000 }), null, 'kedaluwarsa');
});

test('URL sampul yang diubah atau dari kunci lain ditolak', () => {
  const p = pathOf(coverUrl({ publicUrl: 'https://kantor.contoh.id', key, jobId: 'abc123', now }));
  assert.equal(checkCover({ key: crypto.randomBytes(32), path: p, now }), null);
  assert.equal(checkCover({ key, path: p.replace('abc123', 'abc124'), now }), null, 'job lain');
  const exp = p.split('/')[4];
  assert.equal(checkCover({ key, path: p.replace(`/${exp}/`, `/${Number(exp) + 3600}/`), now }), null, 'kedaluwarsa diperpanjang');
  assert.equal(checkCover({ key, path: '/api/cover/abc123/../../final.mp4', now }), null);
  assert.equal(checkCover({ key: null, path: p, now }), null, 'tanpa kunci tidak ada yang sah');
});

test('tanpa kunci, alamat kantor, atau dengan alamat lokal: tidak ada URL', () => {
  assert.equal(coverUrl({ publicUrl: 'https://kantor.contoh.id', key: null, jobId: 'abc', now }), null);
  assert.equal(coverUrl({ publicUrl: '', key, jobId: 'abc', now }), null);
  assert.equal(coverUrl({ publicUrl: 'https://kantor.contoh.id', key, jobId: '../x', now }), null);
  assert.equal(coverUrl({ publicUrl: 'http://localhost:8787', key, jobId: 'abc', now }), null);
  for (const u of ['http://localhost:8787', 'http://127.0.0.1:8787', 'http://192.168.1.5', 'http://10.0.0.2', 'http://172.20.0.1', 'http://kantor.local', 'http://[::1]:8787', 'bukan url']) {
    assert.equal(reachableFromInternet(u), false, u);
  }
  for (const u of ['https://kantor.contoh.id', 'http://203.0.113.7:8787', 'http://172.32.0.1']) assert.equal(reachableFromInternet(u), true, u);
});
