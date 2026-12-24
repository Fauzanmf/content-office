'use strict';
// Uji arsip Telegram tanpa internet: Telegram tiruan di memori.  Jalankan: node lib/archive.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createArchiver, archiveName, partRanges, pruneJobDir, galleryThumbSource, KEEP } = require('./archive');

const TOKEN = '123456:TESTTOKENtesttokenTESTTOKENtesttoken';

function fakeTelegram({ failOnPart } = {}) {
  const files = new Map();
  const sent = [];
  let msgId = 100;
  let docCount = 0;
  const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, arrayBuffer: async () => body });
  async function fetchImpl(url, opts = {}) {
    assert(!String(opts.body || '').includes(TOKEN), 'token tidak boleh ada di body');
    const fileMatch = url.match(/\/file\/bot[^/]+\/(.+)$/);
    if (fileMatch) {
      const buf = files.get(fileMatch[1]);
      return buf ? json(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)) : json({}, 404);
    }
    const method = url.split('/').pop();
    const params = {};
    if (opts.body instanceof FormData) for (const [k, v] of opts.body) params[k] = v;
    else if (opts.body) Object.assign(params, JSON.parse(opts.body));
    sent.push({ method, params });
    if (method === 'sendDocument') {
      docCount++;
      if (failOnPart && docCount === failOnPart) return json({ ok: false, description: 'Bad Request: simulasi gagal' }, 400);
      const buf = Buffer.from(await params.document.arrayBuffer());
      const id = `f${docCount}`;
      files.set(`documents/${id}`, buf);
      return json({ ok: true, result: { message_id: ++msgId, document: { file_id: id, file_size: buf.length } } });
    }
    if (method === 'getFile') return json({ ok: true, result: { file_path: `documents/${params.file_id}` } });
    return json({ ok: true, result: { message_id: ++msgId } });
  }
  return { fetchImpl, sent, files };
}

function makeJobDir(root) {
  const dir = path.join(root, 'jobs', 'div', 'job1');
  fs.mkdirSync(path.join(dir, 'proyek', 'music'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'qc'));
  fs.writeFileSync(path.join(dir, 'final.mp4'), crypto.randomBytes(3000));
  fs.writeFileSync(path.join(dir, '01-ide.md'), '# Judul: Uji Arsip\n');
  fs.writeFileSync(path.join(dir, 'log.txt'), 'log\n');
  fs.writeFileSync(path.join(dir, '.prompt-script.txt'), 'prompt');
  fs.writeFileSync(path.join(dir, 'proyek', 'music', 'stem.wav'), crypto.randomBytes(25000)); // acak → tidak terkompresi
  fs.writeFileSync(path.join(dir, 'qc', 'frame.jpg'), crypto.randomBytes(500));
  return dir;
}

function setup(fake) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-arsip-'));
  const dir = makeJobDir(root);
  const job = { id: 'abc123', divisionId: 'd1', title: 'Uji Arsip: Ép!', createdAt: Date.UTC(2026, 11, 7), status: 'done', dir };
  const store = {
    file: path.join(root, 'state.json'),
    data: { jobs: [job], archiveMeta: { indexMsgId: null } },
    division: () => ({ name: 'Sains Ringan' }),
    save() {},
    flush() {},
  };
  const logs = [];
  const archiver = createArchiver({
    cfg: { archiveEnabled: true, telegramBotToken: TOKEN, telegramChatId: '-1001234567890', dataDir: root, archivePartBytes: 10000, archiveNoTimers: true, telegramApiBase: 'https://tg.test' },
    store,
    hooks: { changed() {}, log: (_j, t) => logs.push(t), refresh() {} },
    fetchImpl: fake.fetchImpl,
    sleep: async () => {},
  });
  return { root, dir, job, archiver, logs };
}

const ls = (dir) => fs.readdirSync(dir).sort();
const hashTree = (dir) => {
  const h = crypto.createHash('sha256');
  const walk = (d) => {
    for (const n of fs.readdirSync(d).sort()) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) walk(p);
      else h.update(path.relative(dir, p)).update(fs.readFileSync(p));
    }
  };
  walk(dir);
  return h.digest('hex');
};

async function main() {
  // Penamaan
  assert.strictEqual(archiveName({ id: 'abc123', title: 'Uji Arsip: Ép!', createdAt: Date.UTC(2026, 11, 7) }, { name: 'Sains Ringan' }), 'sains-ringan__2026-12-07__uji-arsip-ep__abc123');
  assert.match(archiveName({ id: 'x1', revisions: 2 }, null), /^tanpa-judul__\d{4}-\d{2}-\d{2}__tanpa-judul__x1__r2$/);

  // Pembagian part
  assert.deepStrictEqual(partRanges(25, 10), [[0, 10], [10, 20], [20, 25]]);
  assert.deepStrictEqual(partRanges(10, 10), [[0, 10]]);

  // Yang disimpan
  for (const keep of ['final.mp4', '02-script.md', 'log.txt', '.prompt-review.txt', 'thumbnail-final.jpg', 'thumbnail.jpg', 'publikasi.json']) assert(KEEP(keep), keep);
  for (const drop of ['mix.wav', 'patokan.mp4', '.prompt-x.json']) assert(!KEEP(drop), drop);

  // Arsip → pangkas → pulihkan (bolak-balik identik)
  {
    const fake = fakeTelegram();
    const { dir, job, archiver } = setup(fake);
    const before = hashTree(dir);
    await archiver.enqueue(job);
    assert.strictEqual(job.archive.status, 'done', job.archive.error);
    assert(job.archive.pruned);
    assert(job.archive.parts.length >= 3, 'arsip harus terpecah');
    assert.deepStrictEqual(ls(dir), ['.prompt-script.txt', '01-ide.md', 'final.mp4', 'log.txt']);
    assert(job.archive.freedBytes >= 25000);
    assert.strictEqual(job.archive.link, `https://t.me/c/1234567890/${job.archive.headMsgId}`);
    assert(fake.sent.some((s) => s.method === 'sendVideo'), 'video dikirim');
    assert(fake.sent.some((s) => s.method === 'pinChatMessage'), 'indeks di-pin');
    const part1 = fake.sent.find((s) => s.method === 'sendDocument');
    assert.match(part1.params.caption, /^sains-ringan__2026-12-07__uji-arsip-ep__abc123\.tar\.gz\.part01-of-0\d/);

    await archiver.restore(job);
    assert.strictEqual(job.archive.pruned, false);
    assert.strictEqual(hashTree(dir), before, 'isi folder harus sama persis setelah dipulihkan');
  }

  // Gagal di tengah → file kerja TIDAK dihapus
  {
    const fake = fakeTelegram({ failOnPart: 2 });
    const { dir, job, archiver } = setup(fake);
    const before = hashTree(dir);
    await archiver.enqueue(job);
    assert.strictEqual(job.archive.status, 'error');
    assert.match(job.archive.error, /simulasi gagal/);
    assert(!job.archive.error.includes(TOKEN), 'token tidak boleh bocor ke pesan error');
    assert.strictEqual(hashTree(dir), before, 'file kerja harus utuh');
  }

  // Arsip rusak (checksum beda) → tidak diekstrak
  {
    const fake = fakeTelegram();
    const { job, archiver } = setup(fake);
    await archiver.enqueue(job);
    const first = fake.files.get('documents/f1');
    first[0] ^= 0xff;
    await assert.rejects(archiver.restore(job), /Checksum/);
    assert(job.archive.pruned, 'tetap ditandai belum pulih');
  }

  // Tanpa token → fitur mati, tidak ada yang dihapus
  {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-arsip-'));
    const a = createArchiver({ cfg: { dataDir: root }, store: {}, hooks: {} });
    assert.strictEqual(a.enabled, false);
    assert.strictEqual(a.enqueue({}), null);
  }

  // pruneJobDir menghitung byte yang dibebaskan
  {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-arsip-'));
    const dir = makeJobDir(root);
    fs.writeFileSync(path.join(dir, 'thumbnail.jpg'), crypto.randomBytes(200));
    const freed = await pruneJobDir(dir);
    assert.strictEqual(freed, 25000 + 500);
    assert(fs.existsSync(path.join(dir, 'thumbnail.jpg')), 'thumbnail galeri tidak ikut dihapus');
  }

  // Job yang terlanjur diarsipkan tanpa thumbnail.jpg: cari sumber untuk membuatnya lagi
  {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-arsip-'));
    const dir = makeJobDir(root);
    const job = { status: 'done', dir, archive: { status: 'done', pruned: true } };
    assert.deepStrictEqual(galleryThumbSource(job), {}, 'tanpa thumbnail-final.jpg: ambil frame final.mp4');
    fs.writeFileSync(path.join(dir, 'thumbnail-final.jpg'), crypto.randomBytes(100));
    assert.deepStrictEqual(galleryThumbSource(job), { from: path.join(dir, 'thumbnail-final.jpg') }, 'utamakan thumbnail-final.jpg');
    assert.strictEqual(galleryThumbSource({ ...job, archive: { status: 'done', pruned: false } }), null, 'belum dipangkas: tidak disentuh');
    assert.strictEqual(galleryThumbSource({ ...job, archive: undefined }), null, 'belum diarsipkan: tidak disentuh');
    assert.strictEqual(galleryThumbSource({ ...job, status: 'running' }), null);
    assert.strictEqual(galleryThumbSource({ ...job, external: true }), null);
    fs.writeFileSync(path.join(dir, 'thumbnail.jpg'), crypto.randomBytes(100));
    assert.strictEqual(galleryThumbSource(job), null, 'thumbnail.jpg sudah ada');
    fs.rmSync(path.join(dir, 'thumbnail.jpg'));
    fs.rmSync(path.join(dir, 'thumbnail-final.jpg'));
    fs.rmSync(path.join(dir, 'final.mp4'));
    assert.strictEqual(galleryThumbSource(job), null, 'tanpa sumber gambar sama sekali');
  }

  console.log('✔ archive.test.js: semua uji lulus');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
