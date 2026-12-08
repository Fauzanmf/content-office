'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Secrets } = require('../lib/secrets');
const { AppSetup, cleanPublicUrl } = require('../lib/appsetup');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kd-setup-'));
const fakeStore = () => ({ data: { settings: { social: { pausedAll: false } } }, saved: 0, save() { this.saved++; } });
const ID = '123456-abcdef.apps.googleusercontent.com';
const SECRET = 'GOCSPX-rahasia_contoh-123';

test('kunci otomatis dibuat sekali (mode 600) dan dipakai ulang setelah restart', () => {
  const dir = tmp();
  const cfg = { dataDir: dir, secretKey: '', mockSocial: false };
  const a = Secrets.fromConfig(cfg);
  assert.equal(a.keySource, 'auto');
  const keyFile = path.join(dir, 'secrets', '.master-key');
  assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600);
  a.saveApp('youtube', { x: 1 });
  const b = Secrets.fromConfig(cfg);
  assert.deepEqual(b.loadApp('youtube'), { x: 1 });
});

test('SECRET_KEY di .env menang atas kunci otomatis', () => {
  const s = Secrets.fromConfig({ dataDir: tmp(), secretKey: 'a'.repeat(64), mockSocial: false });
  assert.equal(s.keySource, 'env');
});

test('client Google disimpan terenkripsi, tidak bocor lewat info(), dan termuat setelah restart', () => {
  const dir = tmp();
  const cfg = { dataDir: dir, secretKey: '', mockSocial: false, publicUrl: '', googleClientId: '', googleClientSecret: '' };
  const store = fakeStore();
  const secrets = Secrets.fromConfig(cfg);
  let changes = 0;
  const setup = new AppSetup({ cfg, secrets, store, onChange: () => changes++ });
  assert.equal(setup.info().youtube.configured, false);

  setup.setPublicUrl('http://localhost:8787/');
  const info = setup.saveYoutube({ clientId: ` ${ID} `, clientSecret: SECRET });
  assert.equal(changes, 2);
  assert.equal(cfg.googleClientId, ID);
  assert.equal(info.youtube.configured, true);
  assert.equal(info.youtube.source, 'app');
  assert.ok(!JSON.stringify(info).includes(ID) && !JSON.stringify(info).includes(SECRET), 'info() tidak boleh memuat client ID/secret');

  const raw = fs.readFileSync(path.join(dir, 'secrets', '_app-youtube.json'), 'utf8');
  assert.ok(!raw.includes(SECRET) && !raw.includes(ID), 'file harus terenkripsi');
  assert.equal(store.data.settings.social.publicUrl, 'http://localhost:8787');

  const cfg2 = { dataDir: dir, secretKey: '', mockSocial: false, publicUrl: '', googleClientId: '', googleClientSecret: '' };
  new AppSetup({ cfg: cfg2, secrets: Secrets.fromConfig(cfg2), store });
  assert.equal(cfg2.googleClientSecret, SECRET);
  assert.equal(cfg2.publicUrl, 'http://localhost:8787');

  setup.clearYoutube();
  assert.equal(cfg.googleClientId, '');
  assert.equal(secrets.loadApp('youtube'), null);
});

test('nilai dari .env tidak bisa ditimpa dari aplikasi', () => {
  const cfg = { dataDir: tmp(), secretKey: '', mockSocial: false, publicUrl: 'https://a.test', googleClientId: ID, googleClientSecret: SECRET };
  const setup = new AppSetup({ cfg, secrets: Secrets.fromConfig(cfg), store: fakeStore() });
  assert.throws(() => setup.setPublicUrl('https://b.test'), /\.env/);
  assert.throws(() => setup.saveYoutube({ clientId: ID, clientSecret: SECRET }), /\.env/);
  assert.equal(setup.info().youtube.source, 'env');
});

test('validasi input', () => {
  const cfg = { dataDir: tmp(), secretKey: '', mockSocial: false, publicUrl: '', googleClientId: '', googleClientSecret: '' };
  const setup = new AppSetup({ cfg, secrets: Secrets.fromConfig(cfg), store: fakeStore() });
  assert.throws(() => setup.saveYoutube({ clientId: 'bukan-id', clientSecret: SECRET }), /Client ID/);
  assert.throws(() => setup.saveYoutube({ clientId: ID, clientSecret: 'x' }), /secret/);
  assert.equal(cleanPublicUrl('https://kantor.test/'), 'https://kantor.test');
  assert.throws(() => cleanPublicUrl('http://kantor.test'), /https/);
  assert.throws(() => cleanPublicUrl('https://kantor.test/sub'), /path/);
  assert.throws(() => cleanPublicUrl('javascript:alert(1)'), /https/);
});
