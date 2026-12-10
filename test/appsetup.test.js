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

test('tautan kebijakan: https wajib, tersimpan di settings, dan .env tidak bisa ditimpa', () => {
  const dir = tmp();
  const cfg = { dataDir: dir, secretKey: '', mockSocial: false, publicUrl: '', googleClientId: '', googleClientSecret: '', privacyUrl: '', termsUrl: 'https://env.example/terms' };
  const store = fakeStore();
  const setup = new AppSetup({ cfg, secrets: Secrets.fromConfig(cfg), store });
  assert.throws(() => setup.setPolicyLinks({ privacyUrl: 'http://contoh.id/policy' }), /https/);
  assert.throws(() => setup.setPolicyLinks({ privacyUrl: 'javascript:alert(1)' }), /https/);
  const info = setup.setPolicyLinks({ privacyUrl: 'https://zanetc.id/policy', termsUrl: 'https://lain.id/terms' });
  assert.equal(info.policy.privacyUrl, 'https://zanetc.id/policy');
  assert.equal(info.policy.termsUrl, 'https://env.example/terms', 'nilai .env tetap');
  assert.equal(store.data.settings.social.privacyUrl, 'https://zanetc.id/policy');
  assert.equal(store.data.settings.social.termsUrl, undefined);
  // termuat setelah restart
  const cfg2 = { ...cfg, privacyUrl: '' };
  const again = new AppSetup({ cfg: cfg2, secrets: Secrets.fromConfig(cfg2), store });
  assert.equal(again.info().policy.privacyUrl, 'https://zanetc.id/policy');
  // dikosongkan
  assert.equal(again.setPolicyLinks({ privacyUrl: '' }).policy.privacyUrl, null);
});

test('reset YouTube: memutus semua divisi lalu menghapus client; ditolak jika client dari .env', async () => {
  const dir = tmp();
  const cfg = { dataDir: dir, secretKey: '', mockSocial: false, publicUrl: 'https://kantor.contoh.id', googleClientId: '', googleClientSecret: '' };
  const store = fakeStore();
  const secrets = Secrets.fromConfig(cfg);
  const setup = new AppSetup({ cfg, secrets, store });
  setup.saveYoutube({ clientId: ID, clientSecret: SECRET });
  let called = null;
  const r = await setup.resetYoutube(async (platform) => ((called = platform), 2));
  assert.equal(called, 'youtube');
  assert.equal(r.disconnected, 2);
  assert.equal(r.youtube.configured, false);
  assert.equal(secrets.loadApp('youtube'), null);
  assert.equal(cfg.publicUrl, 'https://kantor.contoh.id', 'alamat kantor tetap');

  const envCfg = { dataDir: tmp(), secretKey: '', mockSocial: false, publicUrl: '', googleClientId: ID, googleClientSecret: SECRET };
  const envSetup = new AppSetup({ cfg: envCfg, secrets: Secrets.fromConfig(envCfg), store: fakeStore() });
  let touched = false;
  await assert.rejects(envSetup.resetYoutube(async () => ((touched = true), 0)), /\.env/);
  assert.equal(touched, false, 'akun tidak diputus jika reset ditolak');
});

const TT_KEY = 'awabcdef12345xyz';
const TT_SECRET = 'rahasia-tiktok_contoh-987';

test('client TikTok disimpan terenkripsi, tidak bocor lewat info(), dan termuat setelah restart', async () => {
  const dir = tmp();
  const mk = () => ({ dataDir: dir, secretKey: '', mockSocial: false, publicUrl: '', googleClientId: '', googleClientSecret: '', tiktokClientKey: '', tiktokClientSecret: '' });
  const cfg = mk();
  const secrets = Secrets.fromConfig(cfg);
  const setup = new AppSetup({ cfg, secrets, store: fakeStore() });
  assert.equal(setup.info().tiktok.configured, false);

  assert.throws(() => setup.saveTiktok({ clientKey: 'pendek', clientSecret: TT_SECRET }), /Client key/);
  assert.throws(() => setup.saveTiktok({ clientKey: TT_KEY, clientSecret: 'x y' }), /Client secret/);
  const info = setup.saveTiktok({ clientKey: ` ${TT_KEY} `, clientSecret: TT_SECRET });
  assert.equal(info.tiktok.configured, true);
  assert.equal(info.tiktok.source, 'app');
  assert.equal(cfg.tiktokClientKey, TT_KEY);
  assert.ok(!JSON.stringify(info).includes(TT_KEY) && !JSON.stringify(info).includes(TT_SECRET), 'info() tidak boleh memuat key/secret');
  const raw = fs.readFileSync(path.join(dir, 'secrets', '_app-tiktok.json'), 'utf8');
  assert.ok(!raw.includes(TT_SECRET) && !raw.includes(TT_KEY), 'file harus terenkripsi');

  const cfg2 = mk();
  new AppSetup({ cfg: cfg2, secrets: Secrets.fromConfig(cfg2), store: fakeStore() });
  assert.equal(cfg2.tiktokClientSecret, TT_SECRET);

  let called = null;
  const r = await setup.resetTiktok(async (p) => ((called = p), 2));
  assert.equal(called, 'tiktok');
  assert.equal(r.disconnected, 2);
  assert.equal(r.tiktok.configured, false);
  assert.equal(secrets.loadApp('tiktok'), null);
  assert.equal(cfg.tiktokClientKey, '');
});

test('client TikTok dari .env menang dan tidak bisa diubah, dihapus, atau direset dari aplikasi', async () => {
  const cfg = { dataDir: tmp(), secretKey: '', mockSocial: false, publicUrl: '', tiktokClientKey: TT_KEY, tiktokClientSecret: TT_SECRET };
  const setup = new AppSetup({ cfg, secrets: Secrets.fromConfig(cfg), store: fakeStore() });
  assert.equal(setup.info().tiktok.source, 'env');
  assert.throws(() => setup.saveTiktok({ clientKey: 'b'.repeat(12), clientSecret: TT_SECRET }), /\.env/);
  assert.throws(() => setup.clearTiktok(), /\.env/);
  let touched = false;
  await assert.rejects(setup.resetTiktok(async () => ((touched = true), 0)), /\.env/);
  assert.equal(touched, false);
  assert.equal(cfg.tiktokClientKey, TT_KEY);
});
