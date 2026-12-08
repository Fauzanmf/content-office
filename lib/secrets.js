'use strict';
// Penyimpanan token OAuth terenkripsi (AES-256-GCM). Token tidak pernah masuk state.json, log, atau browser.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SAFE = /^[a-z0-9-]{1,64}$/i;

class Secrets {
  // key: 32 byte (Buffer). Tanpa key, penyimpanan token dimatikan.
  constructor(dir, key) {
    this.dir = dir;
    this.key = key || null;
  }

  // Urutan kunci: SECRET_KEY di .env → kunci tiruan (mode simulasi) → kunci otomatis di data/secrets/.master-key.
  // Kunci otomatis membuat semuanya bisa diatur dari aplikasi tanpa mengedit .env.
  static fromConfig(cfg) {
    const dir = path.join(cfg.dataDir, 'secrets');
    if (/^[0-9a-f]{64}$/i.test(cfg.secretKey)) return Object.assign(new Secrets(dir, Buffer.from(cfg.secretKey, 'hex')), { keySource: 'env' });
    if (cfg.secretKey) {
      console.warn('[peringatan] SECRET_KEY harus 64 karakter hex (openssl rand -hex 32). Penyimpanan token dimatikan.');
      return new Secrets(dir, null);
    }
    if (cfg.mockSocial) return Object.assign(new Secrets(dir, crypto.createHash('sha256').update('kantor-digital-mock-social').digest()), { keySource: 'mock' });
    try {
      return Object.assign(new Secrets(dir, Secrets.autoKey(dir)), { keySource: 'auto' });
    } catch (e) {
      console.warn(`[peringatan] Tidak bisa membuat kunci enkripsi otomatis: ${e.message}`);
      return new Secrets(dir, null);
    }
  }

  static autoKey(dir) {
    const file = path.join(dir, '.master-key');
    try {
      const hex = fs.readFileSync(file, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
      throw new Error(`${file} rusak (harus 64 karakter hex)`);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const key = crypto.randomBytes(32);
    fs.writeFileSync(file, key.toString('hex'), { mode: 0o600, flag: 'wx' });
    console.log(`[info] Kunci enkripsi dibuat otomatis: ${file} (ikutkan saat backup folder data).`);
    return key;
  }

  get available() {
    return !!this.key;
  }

  _file(divisionId, platform) {
    if (!SAFE.test(divisionId) || !SAFE.test(platform)) throw new Error('ID tidak valid');
    return path.join(this.dir, `${divisionId}-${platform}.json`);
  }

  save(divisionId, platform, tokens) {
    // divisionId+platform dipakai sebagai AAD: file milik divisi A tidak bisa dipindah ke divisi B.
    this._write(this._file(divisionId, platform), `${divisionId}:${platform}`, tokens);
  }

  load(divisionId, platform) {
    return this._read(this._file(divisionId, platform), `${divisionId}:${platform}`);
  }

  remove(divisionId, platform) {
    this._unlink(this._file(divisionId, platform));
  }

  // Kredensial aplikasi per platform (misal OAuth client Google). Nama file diawali "_" agar tidak
  // pernah bentrok dengan file token divisi (ID divisi tidak boleh berisi "_").
  _appFile(name) {
    if (!SAFE.test(name)) throw new Error('Nama tidak valid');
    return path.join(this.dir, `_app-${name}.json`);
  }
  saveApp(name, obj) {
    this._write(this._appFile(name), `app:${name}`, obj);
  }
  loadApp(name) {
    return this._read(this._appFile(name), `app:${name}`);
  }
  removeApp(name) {
    this._unlink(this._appFile(name));
  }

  _write(file, aad, value) {
    if (!this.key) throw Object.assign(new Error('Kunci enkripsi tidak tersedia (cek SECRET_KEY di .env atau izin tulis folder data)'), { status: 503 });
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    c.setAAD(Buffer.from(aad));
    const data = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
    const out = { v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
    fs.renameSync(tmp, file);
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      /* sistem file tanpa izin POSIX */
    }
  }

  _read(file, aad) {
    if (!this.key) return null;
    if (!fs.existsSync(file)) return null;
    try {
      const o = JSON.parse(fs.readFileSync(file, 'utf8'));
      const d = crypto.createDecipheriv('aes-256-gcm', this.key, Buffer.from(o.iv, 'base64'));
      d.setAAD(Buffer.from(aad));
      d.setAuthTag(Buffer.from(o.tag, 'base64'));
      return JSON.parse(Buffer.concat([d.update(Buffer.from(o.data, 'base64')), d.final()]).toString('utf8'));
    } catch {
      return null; // kunci berubah atau file rusak: perlu hubungkan ulang
    }
  }

  _unlink(file) {
    try {
      fs.unlinkSync(file);
    } catch {
      /* sudah tidak ada */
    }
  }
}

module.exports = { Secrets };
