'use strict';
// Arsip file kerja job ke channel Telegram private, lalu hapus dari disk. Dipulihkan otomatis saat revisi.
// Tanpa dependency: fetch/FormData/Blob bawaan Node 20+, `tar` dari sistem.
//
// Batas Bot API yang membentuk desain ini:
//   - upload maks 50 MB per file, unduh (getFile) maks 20 MB → arsip dipecah per 19 MB;
//   - bot tidak bisa mencari riwayat channel → indeks disimpan di state.json + index.json ter-pin di channel.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const MB = 1024 * 1024;
const PART_BYTES = 19 * MB;
const VIDEO_MAX = 49 * MB;
const CAPTION_MAX = 1024;
const HOUR = 3600000;

// File level atas yang tetap di server setelah diarsipkan (selain itu dihapus).
// thumbnail-final.jpg dan publikasi.json tetap ada supaya video bisa diterbitkan ke kanal yang ditambahkan belakangan.
// thumbnail.jpg (gambar kecil galeri rak dan daftar video) tetap ada supaya video yang belum tayang tidak tampil tanpa gambar.
const KEEP = (name) =>
  name === 'final.mp4' ||
  name === 'thumbnail-final.jpg' ||
  name === 'thumbnail.jpg' ||
  name === 'publikasi.json' ||
  name === 'log.txt' ||
  /\.md$/i.test(name) ||
  /^\.prompt-[a-z]+\.txt$/.test(name);

const nonEmpty = (p) => {
  try {
    return fs.statSync(p).size > 0;
  } catch {
    return false;
  }
};

/**
 * Job yang sudah diarsipkan sebelum thumbnail.jpg dipertahankan kehilangan gambar galerinya.
 * Mengembalikan sumber untuk membuatnya lagi: { from } = thumbnail-final.jpg, {} = frame final.mp4, null = tidak perlu/tidak bisa.
 */
function galleryThumbSource(job) {
  if (!job || job.status !== 'done' || job.external || !job.dir || !(job.archive && job.archive.pruned)) return null;
  if (nonEmpty(path.join(job.dir, 'thumbnail.jpg'))) return null;
  const final = path.join(job.dir, 'thumbnail-final.jpg');
  if (nonEmpty(final)) return { from: final };
  if (nonEmpty(path.join(job.dir, 'final.mp4'))) return {};
  return null;
}

const slug = (s, max) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, max)
    .replace(/-$/, '') || 'tanpa-judul';
const mb = (n) => (n / MB).toFixed(1);
const pad = (i) => String(i).padStart(2, '0');

/** Nama arsip yang mudah dicari: divisi__tanggal__judul__jobId[__rN] */
function archiveName(job, div) {
  const day = new Date(job.createdAt || Date.now()).toISOString().slice(0, 10);
  const rev = job.revisions ? `__r${job.revisions}` : '';
  return `${slug(div && div.name, 24)}__${day}__${slug(job.title || job.topic, 40)}__${job.id}${rev}`;
}

/** Pecah [0,size) menjadi rentang [start,end) maksimal partBytes. */
function partRanges(size, partBytes) {
  const out = [];
  for (let s = 0; s < size; s += partBytes) out.push([s, Math.min(size, s + partBytes)]);
  return out;
}

function run(cmd, args) {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { maxBuffer: 4 * MB }, (err, stdout, stderr) =>
      err ? reject(new Error(`${cmd} gagal: ${String(stderr || err.message).trim().slice(0, 300)}`)) : resolve(stdout),
    ),
  );
}

async function sha256File(file) {
  const h = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}

async function readRange(file, start, end) {
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(end - start);
    await fh.read(buf, 0, buf.length, start);
    return buf;
  } finally {
    await fh.close();
  }
}

async function diskUsage(p) {
  const st = await fsp.lstat(p);
  if (!st.isDirectory()) return st.size;
  let total = 0;
  for (const name of await fsp.readdir(p)) total += await diskUsage(path.join(p, name));
  return total;
}

/** Hapus semua isi folder job kecuali KEEP. Mengembalikan jumlah byte yang dibebaskan. */
async function pruneJobDir(dir) {
  let freed = 0;
  for (const d of await fsp.readdir(dir, { withFileTypes: true })) {
    if (d.isFile() && KEEP(d.name)) continue;
    const p = path.join(dir, d.name);
    freed += await diskUsage(p);
    await fsp.rm(p, { recursive: true, force: true });
  }
  return freed;
}

// ---------- klien Telegram Bot API ----------
const fileField = (buf, filename) => ({ blob: new Blob([buf]), filename });

function telegram({ token, base, fetchImpl, sleep }) {
  const hide = (s) => String(s).split(token).join('***'); // token tidak boleh muncul di log/UI

  async function withRetry(fn, attempt = 0) {
    try {
      return await fn();
    } catch (e) {
      if (e.retryAfter && attempt < 5) {
        await sleep(e.retryAfter * 1000);
        return withRetry(fn, attempt + 1);
      }
      if (!e.permanent && attempt < 3) {
        await sleep(2000 * 2 ** attempt);
        return withRetry(fn, attempt + 1);
      }
      throw new Error(hide(e.message));
    }
  }

  function call(method, params) {
    return withRetry(async () => {
      const hasFile = Object.values(params).some((v) => v && v.blob);
      let body;
      const headers = {};
      if (hasFile) {
        body = new FormData();
        for (const [k, v] of Object.entries(params)) {
          if (v === undefined) continue;
          if (v && v.blob) body.append(k, v.blob, v.filename);
          else body.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
        }
      } else {
        body = JSON.stringify(params);
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetchImpl(`${base}/bot${token}/${method}`, { method: 'POST', body, headers, signal: AbortSignal.timeout(5 * 60000) });
      const json = await res.json();
      if (json.ok) return json.result;
      const retryAfter = res.status === 429 ? (json.parameters && json.parameters.retry_after) || 5 : 0;
      throw Object.assign(new Error(`Telegram ${method}: ${json.description || res.status}`), { retryAfter, permanent: res.status >= 400 && res.status < 500 && !retryAfter });
    });
  }

  function download(filePath) {
    return withRetry(async () => {
      const res = await fetchImpl(`${base}/file/bot${token}/${filePath}`, { signal: AbortSignal.timeout(5 * 60000) });
      if (!res.ok) throw Object.assign(new Error(`Unduh arsip gagal: HTTP ${res.status}`), { permanent: res.status === 404 });
      return Buffer.from(await res.arrayBuffer());
    });
  }

  return { call, download };
}

// ---------- pengarsip ----------
/**
 * @param {{cfg: object, store: object, hooks: {changed: Function, log: Function, refresh: Function}, fetchImpl?: Function, sleep?: Function}} opts
 */
function createArchiver({ cfg, store, hooks, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const enabled = !!(cfg.archiveEnabled && cfg.telegramBotToken && cfg.telegramChatId);
  const chat = cfg.telegramChatId;
  const partBytes = cfg.archivePartBytes || PART_BYTES;
  const tmpRoot = path.join(cfg.dataDir, 'tmp-arsip');
  const tg = enabled ? telegram({ token: cfg.telegramBotToken, base: cfg.telegramApiBase || 'https://api.telegram.org', fetchImpl, sleep }) : null;

  // Satu arsip/pemulihan pada satu waktu (hemat RAM & bandwidth VPS kecil).
  let chain = Promise.resolve();
  const queue = (fn) => {
    const p = chain.then(fn);
    chain = p.catch(() => {});
    return p;
  };
  const set = (job, patch) => {
    job.archive = { ...(job.archive || {}), ...patch };
    hooks.changed(job);
  };

  // Link pesan di channel private: t.me/c/<id tanpa -100>/<pesan>
  const link = (msgId) => (msgId ? `https://t.me/c/${String(chat).replace(/^-100/, '')}/${msgId}` : null);

  function caption(job, div, name, size, sha256, n) {
    const tag = (s) => slug(s, 30).replace(/-/g, '_');
    const lines = [
      `🎬 ${job.title || job.topic || 'Tanpa judul'}`,
      `Divisi: ${(div && div.name) || '-'} · ${new Date(job.createdAt || Date.now()).toISOString().slice(0, 10)}${job.qc ? ` · QC: ${job.qc}` : ''}`,
      `Arsip: ${name}.tar.gz (${n} part, ${mb(size)} MB)`,
      `sha256: ${sha256}`,
      `#job_${job.id} #div_${tag(div && div.name)}`,
      'Pulihkan manual: unduh semua part → cat *.part* > arsip.tar.gz && tar -xzf arsip.tar.gz',
    ];
    return lines.join('\n').slice(0, CAPTION_MAX);
  }

  async function doArchive(job) {
    const div = store.division(job.divisionId);
    const name = archiveName(job, div);
    const tmp = path.join(tmpRoot, job.id);
    set(job, { status: 'uploading', error: null, startedAt: Date.now() });
    hooks.log(job, `📦 Mengarsipkan file kerja ke Telegram (${name})`);
    try {
      await fsp.rm(tmp, { recursive: true, force: true });
      await fsp.mkdir(tmp, { recursive: true });
      const tgz = path.join(tmp, `${name}.tar.gz`);
      await run('tar', ['-czf', tgz, '-C', job.dir, '.']);
      const size = (await fsp.stat(tgz)).size;
      const sha256 = await sha256File(tgz);
      const ranges = partRanges(size, partBytes);
      const text = caption(job, div, name, size, sha256, ranges.length);

      const video = path.join(job.dir, 'final.mp4');
      const vSize = fs.existsSync(video) ? fs.statSync(video).size : 0;
      const head =
        vSize > 0 && vSize <= VIDEO_MAX
          ? await tg.call('sendVideo', { chat_id: chat, video: fileField(await fsp.readFile(video), `${name}.mp4`), caption: text, supports_streaming: true })
          : await tg.call('sendMessage', { chat_id: chat, text });

      const parts = [];
      for (let i = 0; i < ranges.length; i++) {
        const [start, end] = ranges[i];
        const fname = `${name}.tar.gz.part${pad(i + 1)}-of-${pad(ranges.length)}`;
        const msg = await tg.call('sendDocument', {
          chat_id: chat,
          document: fileField(await readRange(tgz, start, end), fname),
          caption: `${fname}\n#job_${job.id}`,
          reply_parameters: { message_id: head.message_id },
          disable_notification: true,
        });
        const doc = msg.document || {};
        if (!doc.file_id || (doc.file_size !== undefined && doc.file_size !== end - start)) throw new Error(`Part ${i + 1} tidak terkonfirmasi utuh oleh Telegram`);
        parts.push({ msgId: msg.message_id, fileId: doc.file_id, size: end - start });
        set(job, { progress: `${i + 1}/${ranges.length}` });
      }

      // Semua part terkonfirmasi → baru aman menghapus file kerja.
      set(job, { status: 'done', name, size, sha256, headMsgId: head.message_id, link: link(head.message_id), parts, pruned: false, progress: null, at: Date.now() });
      const freed = await pruneJobDir(job.dir);
      set(job, { pruned: true, freedBytes: freed });
      hooks.refresh(job);
      hooks.log(job, `✔ Arsip selesai: ${parts.length} part (${mb(size)} MB). ${mb(freed)} MB file kerja dihapus dari server.`);
      await updateIndex().catch((e) => hooks.log(job, `⚠️ index.json di Telegram gagal diperbarui: ${e.message}`));
    } catch (e) {
      set(job, { status: 'error', error: e.message, progress: null });
      hooks.log(job, `✖ Arsip gagal (file kerja TIDAK dihapus): ${e.message}`);
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true });
    }
  }

  async function doRestore(job) {
    const a = job.archive;
    if (!a || !a.pruned) return;
    if (!enabled) throw new Error('Arsip Telegram belum diatur (isi TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID di .env)');
    const tmp = path.join(tmpRoot, `${job.id}-pulih`);
    hooks.log(job, `📥 Mengambil file kerja dari arsip Telegram (${a.parts.length} part)`);
    try {
      await fsp.rm(tmp, { recursive: true, force: true });
      await fsp.mkdir(tmp, { recursive: true });
      const tgz = path.join(tmp, 'pulih.tar.gz');
      const fh = await fsp.open(tgz, 'w');
      try {
        for (const [i, p] of a.parts.entries()) {
          const f = await tg.call('getFile', { file_id: p.fileId });
          const buf = await tg.download(f.file_path);
          if (buf.length !== p.size) throw new Error(`Part ${i + 1} terunduh tidak utuh`);
          await fh.write(buf);
          set(job, { progress: `pulih ${i + 1}/${a.parts.length}` });
        }
      } finally {
        await fh.close();
      }
      if ((await sha256File(tgz)) !== a.sha256) throw new Error('Checksum arsip tidak cocok — arsip rusak, file tidak dipulihkan');
      // Jangan timpa final.mp4/.md di server (bisa lebih baru dari arsip).
      // GNU tar (Linux): --skip-old-files tidak boleh dikombinasikan dengan --no-overwrite-dir. bsdtar (macOS): -k.
      await run('tar', ['-xzf', tgz, '-C', job.dir, '--no-same-owner', '--no-same-permissions', process.platform === 'linux' ? '--skip-old-files' : '-k']);
      set(job, { pruned: false, progress: null, restoredAt: Date.now() });
      hooks.refresh(job);
      hooks.log(job, '✔ File kerja dipulihkan dari arsip (checksum cocok)');
    } catch (e) {
      set(job, { progress: null });
      throw e;
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true });
    }
  }

  // index.json ter-pin di channel: peta lengkap arsip, cukup untuk memulihkan walau server hilang.
  async function updateIndex() {
    const items = store.data.jobs
      .filter((j) => j.archive && j.archive.status === 'done')
      .map((j) => {
        const { name, size, sha256, headMsgId, parts } = j.archive;
        return { id: j.id, title: j.title || j.topic, division: (store.division(j.divisionId) || {}).name, createdAt: j.createdAt, name, size, sha256, headMsgId, parts };
      });
    const buf = Buffer.from(JSON.stringify({ updatedAt: new Date().toISOString(), chatId: chat, items }, null, 1));
    const msg = await tg.call('sendDocument', { chat_id: chat, document: fileField(buf, 'index.json'), caption: `📇 Indeks arsip: ${items.length} job`, disable_notification: true });
    const old = store.data.archiveMeta.indexMsgId;
    await tg.call('pinChatMessage', { chat_id: chat, message_id: msg.message_id, disable_notification: true });
    store.data.archiveMeta = { ...store.data.archiveMeta, indexMsgId: msg.message_id };
    store.save();
    // Indeks lama boleh tetap ada jika gagal dihapus; yang ter-pin selalu yang terbaru.
    if (old) await tg.call('deleteMessage', { chat_id: chat, message_id: old }).catch(() => {});
  }

  async function backupState() {
    if (Date.now() - (store.data.archiveMeta.lastStateBackup || 0) < 24 * HOUR) return;
    store.flush();
    const day = new Date().toISOString().slice(0, 10);
    await tg.call('sendDocument', { chat_id: chat, document: fileField(await fsp.readFile(store.file), `state-${day}.json`), caption: `🗂 Cadangan harian state.json (${day})`, disable_notification: true });
    store.data.archiveMeta = { ...store.data.archiveMeta, lastStateBackup: Date.now() };
    store.save();
  }
  if (enabled && !cfg.archiveNoTimers) {
    const t = setInterval(() => queue(backupState).catch((e) => console.error('[arsip] cadangan state.json gagal:', e.message)), HOUR);
    t.unref();
  }

  return {
    enabled,
    /** Antrekan arsip job yang sudah selesai. */
    enqueue(job) {
      if (!enabled) return null;
      set(job, { status: 'queued', error: null });
      return queue(() => doArchive(job));
    },
    /** Pulihkan file kerja (no-op jika belum dihapus). Melempar error jika gagal. */
    restore(job) {
      return queue(() => doRestore(job));
    },
    busy: (job) => !!job.archive && ['queued', 'uploading'].includes(job.archive.status),
  };
}

module.exports = { createArchiver, archiveName, partRanges, pruneJobDir, galleryThumbSource, KEEP, PART_BYTES };
