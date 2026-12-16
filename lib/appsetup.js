'use strict';
// Setup aplikasi sosmed dari dalam kantor (tanpa mengedit .env):
// - alamat publik kantor (untuk callback OAuth) → disimpan di settings (bukan rahasia)
// - OAuth client per platform (misal Google client ID + secret) → disimpan terenkripsi lewat Secrets
// Nilai di .env selalu menang. Rahasia tidak pernah dikirim balik ke browser: info() hanya melaporkan "sudah diisi".

const GOOGLE_ID = /^[A-Za-z0-9-]{5,120}\.apps\.googleusercontent\.com$/;
const GOOGLE_SECRET = /^[A-Za-z0-9_-]{10,120}$/;
const TIKTOK_KEY = /^[A-Za-z0-9]{10,40}$/;
const TIKTOK_SECRET = /^[A-Za-z0-9_-]{10,80}$/;
const META_ID = /^\d{5,25}$/; // App ID dan Configuration ID
const META_SECRET = /^[A-Za-z0-9]{16,80}$/;

function cleanPublicUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw Object.assign(new Error('Alamat tidak valid. Contoh: https://kantor.domainmu.com atau http://localhost:8787'), { status: 400 });
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) {
    throw Object.assign(new Error('Google, Meta, dan TikTok hanya menerima https://. Untuk uji lokal, Google dan Meta masih menerima http://localhost; TikTok tidak.'), { status: 400 });
  }
  if (u.username || u.password || u.search || u.hash || (u.pathname && u.pathname !== '/')) {
    throw Object.assign(new Error('Isi alamat dasar saja, tanpa path. Contoh: https://kantor.domainmu.com'), { status: 400 });
  }
  return u.origin;
}

// Tautan kebijakan privasi / ketentuan: https wajib (syarat Google), boleh kosong untuk menghapus.
function cleanPolicyUrl(input, label) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw Object.assign(new Error(`${label} tidak valid. Contoh: https://domainmu.com/policy`), { status: 400 });
  }
  if (u.protocol !== 'https:' || u.username || u.password) throw Object.assign(new Error(`${label} harus alamat https:// biasa.`), { status: 400 });
  return u.href;
}

class AppSetup {
  constructor({ cfg, secrets, store, onChange }) {
    this.cfg = cfg;
    this.secrets = secrets;
    this.store = store;
    this.onChange = onChange || (() => {});
    this.fromEnv = { publicUrl: !!cfg.publicUrl, youtube: !!(cfg.googleClientId && cfg.googleClientSecret), tiktok: !!(cfg.tiktokClientKey && cfg.tiktokClientSecret), meta: !!(cfg.metaAppId && cfg.metaAppSecret), privacyUrl: !!cfg.privacyUrl, termsUrl: !!cfg.termsUrl };
    this.updated = {};
    this._load();
  }

  _load() {
    const social = this.store.data.settings.social || {};
    for (const k of ['publicUrl', 'privacyUrl', 'termsUrl']) {
      if (!this.fromEnv[k] && social[k]) this.cfg[k] = social[k];
    }
    if (!this.fromEnv.youtube) {
      const yt = this.secrets.loadApp('youtube');
      if (yt && yt.clientId && yt.clientSecret) {
        this.cfg.googleClientId = yt.clientId;
        this.cfg.googleClientSecret = yt.clientSecret;
        this.updated.youtube = yt.savedAt || null;
      }
    }
    if (!this.fromEnv.tiktok) {
      const tt = this.secrets.loadApp('tiktok');
      if (tt && tt.clientKey && tt.clientSecret) {
        this.cfg.tiktokClientKey = tt.clientKey;
        this.cfg.tiktokClientSecret = tt.clientSecret;
        this.updated.tiktok = tt.savedAt || null;
      }
    }
    if (!this.fromEnv.meta) {
      const mt = this.secrets.loadApp('meta');
      if (mt && mt.appId && mt.appSecret) {
        this.cfg.metaAppId = mt.appId;
        this.cfg.metaAppSecret = mt.appSecret;
        this.cfg.metaConfigId = mt.configId || this.cfg.metaConfigId || '';
        this.updated.meta = mt.savedAt || null;
      }
    }
  }

  info() {
    const yt = !!(this.cfg.googleClientId && this.cfg.googleClientSecret);
    const tt = !!(this.cfg.tiktokClientKey && this.cfg.tiktokClientSecret);
    const mt = !!(this.cfg.metaAppId && this.cfg.metaAppSecret);
    // Facebook dan Instagram memakai satu aplikasi Meta yang sama.
    const meta = { configured: mt, source: this.fromEnv.meta ? 'env' : mt ? 'app' : null, savedAt: this.updated.meta || null, hasConfigId: !!this.cfg.metaConfigId };
    return {
      facebook: meta,
      instagram: meta,
      keySource: this.secrets.keySource || null,
      publicUrl: { value: this.cfg.publicUrl || null, source: this.fromEnv.publicUrl ? 'env' : this.cfg.publicUrl ? 'app' : null },
      youtube: { configured: yt, source: this.fromEnv.youtube ? 'env' : yt ? 'app' : null, savedAt: this.updated.youtube || null },
      tiktok: { configured: tt, source: this.fromEnv.tiktok ? 'env' : tt ? 'app' : null, savedAt: this.updated.tiktok || null },
      policy: {
        privacyUrl: this.cfg.privacyUrl || null,
        termsUrl: this.cfg.termsUrl || null,
        source: { privacyUrl: this.fromEnv.privacyUrl ? 'env' : 'app', termsUrl: this.fromEnv.termsUrl ? 'env' : 'app' },
      },
    };
  }

  setPublicUrl(input) {
    if (this.fromEnv.publicUrl) throw Object.assign(new Error('Alamat kantor diatur dari .env (PUBLIC_URL), jadi tidak bisa diubah di sini.'), { status: 409 });
    const url = cleanPublicUrl(input);
    this.store.data.settings.social = { ...this.store.data.settings.social, publicUrl: url };
    this.store.save();
    this.cfg.publicUrl = url;
    this.onChange();
    return this.info();
  }

  // Nilai dari .env tidak bisa diubah di sini; yang lain disimpan di settings (bukan rahasia).
  setPolicyLinks({ privacyUrl, termsUrl }) {
    const next = {};
    if (privacyUrl !== undefined && !this.fromEnv.privacyUrl) next.privacyUrl = cleanPolicyUrl(privacyUrl, 'Tautan kebijakan privasi');
    if (termsUrl !== undefined && !this.fromEnv.termsUrl) next.termsUrl = cleanPolicyUrl(termsUrl, 'Tautan ketentuan layanan');
    this.store.data.settings.social = { ...this.store.data.settings.social, ...next };
    this.store.save();
    Object.assign(this.cfg, next);
    this.onChange();
    return this.info();
  }

  // Mulai dari nol saat setup macet: putuskan akun YouTube semua divisi (token dicabut di Google,
  // statistik dihapus), lalu hapus client. Alamat kantor dan tautan kebijakan tetap.
  async resetYoutube(disconnectAll) {
    if (this.fromEnv.youtube) throw Object.assign(new Error('Client Google diatur dari .env. Kosongkan GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET di .env, restart, lalu reset lagi.'), { status: 409 });
    const disconnected = disconnectAll ? await disconnectAll('youtube') : 0;
    this.secrets.removeApp('youtube');
    this.cfg.googleClientId = '';
    this.cfg.googleClientSecret = '';
    this.updated.youtube = null;
    console.log(`[info] Setup YouTube direset (${disconnected} akun divisi diputus).`);
    this.onChange();
    return { ...this.info(), disconnected };
  }

  saveYoutube({ clientId, clientSecret }) {
    if (this.fromEnv.youtube) throw Object.assign(new Error('Client Google diatur dari .env, jadi tidak bisa diubah di sini.'), { status: 409 });
    const id = String(clientId || '').trim();
    const secret = String(clientSecret || '').trim();
    if (!GOOGLE_ID.test(id)) throw Object.assign(new Error('Client ID tidak valid. Bentuknya: angka-huruf.apps.googleusercontent.com'), { status: 400 });
    if (!GOOGLE_SECRET.test(secret)) throw Object.assign(new Error('Client secret tidak valid. Biasanya diawali GOCSPX-'), { status: 400 });
    const savedAt = Date.now();
    this.secrets.saveApp('youtube', { clientId: id, clientSecret: secret, savedAt });
    this.cfg.googleClientId = id;
    this.cfg.googleClientSecret = secret;
    this.updated.youtube = savedAt;
    console.log('[info] Client Google (YouTube) disimpan dari aplikasi.');
    this.onChange();
    return this.info();
  }

  clearYoutube() {
    if (this.fromEnv.youtube) throw Object.assign(new Error('Client Google diatur dari .env, jadi tidak bisa dihapus di sini.'), { status: 409 });
    this.secrets.removeApp('youtube');
    this.cfg.googleClientId = '';
    this.cfg.googleClientSecret = '';
    this.updated.youtube = null;
    console.log('[info] Client Google (YouTube) dihapus dari aplikasi.');
    this.onChange();
    return this.info();
  }

  // Mulai dari nol: putuskan akun TikTok semua divisi (token dicabut, statistik dihapus), lalu hapus client.
  async resetTiktok(disconnectAll) {
    if (this.fromEnv.tiktok) throw Object.assign(new Error('Client TikTok diatur dari .env. Kosongkan TIKTOK_CLIENT_KEY dan TIKTOK_CLIENT_SECRET di .env, restart, lalu reset lagi.'), { status: 409 });
    const disconnected = disconnectAll ? await disconnectAll('tiktok') : 0;
    this._dropTiktok();
    console.log(`[info] Setup TikTok direset (${disconnected} akun divisi diputus).`);
    this.onChange();
    return { ...this.info(), disconnected };
  }

  saveTiktok({ clientKey, clientSecret }) {
    if (this.fromEnv.tiktok) throw Object.assign(new Error('Client TikTok diatur dari .env, jadi tidak bisa diubah di sini.'), { status: 409 });
    const key = String(clientKey || '').trim();
    const secret = String(clientSecret || '').trim();
    if (!TIKTOK_KEY.test(key)) throw Object.assign(new Error('Client key tidak valid. Isinya huruf dan angka saja, 10 sampai 40 karakter.'), { status: 400 });
    if (!TIKTOK_SECRET.test(secret)) throw Object.assign(new Error('Client secret tidak valid. Salin utuh dari halaman aplikasi di TikTok for Developers.'), { status: 400 });
    const savedAt = Date.now();
    this.secrets.saveApp('tiktok', { clientKey: key, clientSecret: secret, savedAt });
    this.cfg.tiktokClientKey = key;
    this.cfg.tiktokClientSecret = secret;
    this.updated.tiktok = savedAt;
    console.log('[info] Client TikTok disimpan dari aplikasi.');
    this.onChange();
    return this.info();
  }

  clearTiktok() {
    if (this.fromEnv.tiktok) throw Object.assign(new Error('Client TikTok diatur dari .env, jadi tidak bisa dihapus di sini.'), { status: 409 });
    this._dropTiktok();
    console.log('[info] Client TikTok dihapus dari aplikasi.');
    this.onChange();
    return this.info();
  }

  saveMeta({ appId, appSecret, configId }) {
    if (this.fromEnv.meta) throw Object.assign(new Error('Aplikasi Meta diatur dari .env, jadi tidak bisa diubah di sini.'), { status: 409 });
    const id = String(appId || '').trim();
    const secret = String(appSecret || '').trim();
    const config = String(configId || '').trim();
    if (!META_ID.test(id)) throw Object.assign(new Error('App ID tidak valid. Isinya angka saja, ada di App settings, Basic.'), { status: 400 });
    if (!META_SECRET.test(secret)) throw Object.assign(new Error('App secret tidak valid. Salin utuh dari App settings, Basic (klik Show).'), { status: 400 });
    if (config && !META_ID.test(config)) throw Object.assign(new Error('Configuration ID tidak valid. Isinya angka saja, atau kosongkan.'), { status: 400 });
    const savedAt = Date.now();
    this.secrets.saveApp('meta', { appId: id, appSecret: secret, configId: config, savedAt });
    this.cfg.metaAppId = id;
    this.cfg.metaAppSecret = secret;
    this.cfg.metaConfigId = config;
    this.updated.meta = savedAt;
    console.log('[info] Aplikasi Meta (Facebook dan Instagram) disimpan dari aplikasi.');
    this.onChange();
    return this.info();
  }

  // Mulai dari nol: putuskan Facebook dan Instagram semua divisi (statistik dihapus), lalu hapus aplikasi.
  async resetMeta(disconnectAll) {
    if (this.fromEnv.meta) throw Object.assign(new Error('Aplikasi Meta diatur dari .env. Kosongkan META_APP_ID dan META_APP_SECRET di .env, restart, lalu reset lagi.'), { status: 409 });
    let disconnected = 0;
    if (disconnectAll) for (const platform of ['facebook', 'instagram']) disconnected += await disconnectAll(platform);
    this.secrets.removeApp('meta');
    this.cfg.metaAppId = '';
    this.cfg.metaAppSecret = '';
    this.cfg.metaConfigId = '';
    this.updated.meta = null;
    console.log(`[info] Setup Meta direset (${disconnected} akun divisi diputus).`);
    this.onChange();
    return { ...this.info(), disconnected };
  }

  _dropTiktok() {
    this.secrets.removeApp('tiktok');
    this.cfg.tiktokClientKey = '';
    this.cfg.tiktokClientSecret = '';
    this.updated.tiktok = null;
  }
}

module.exports = { AppSetup, cleanPublicUrl, cleanPolicyUrl };
