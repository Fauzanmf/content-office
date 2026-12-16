'use strict';
// Pembaca MP4 seperlunya: durasi, ukuran gambar, dan apakah atom "moov" berada di depan "mdat".
// Hanya membaca kepala kotak dan isi "moov", bukan seluruh video. Berkas yang tidak dikenali menghasilkan null.
const fs = require('fs');

const MAX_MOOV = 16 * 1024 * 1024;

// Kotak-kotak di dalam buffer [start, end): { type, start (isi), end }.
function* boxes(buf, start, end) {
  let p = start;
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p);
    let head = 8;
    if (size === 1 && p + 16 <= end) {
      size = Number(buf.readBigUInt64BE(p + 8));
      head = 16;
    } else if (size === 0) size = end - p;
    if (size < head || p + size > end) return;
    yield { type: buf.toString('latin1', p + 4, p + 8), start: p + head, end: p + size };
    p += size;
  }
}

function readMoov(moov) {
  const out = { duration: null, width: null, height: null };
  for (const box of boxes(moov, 0, moov.length)) {
    if (box.type === 'mvhd') {
      const v1 = moov[box.start] === 1;
      const at = box.start + (v1 ? 20 : 12);
      if (at + (v1 ? 12 : 8) > box.end) continue;
      const scale = moov.readUInt32BE(at);
      const dur = v1 ? Number(moov.readBigUInt64BE(at + 4)) : moov.readUInt32BE(at + 4);
      if (scale) out.duration = dur / scale;
    } else if (box.type === 'trak') {
      for (const t of boxes(moov, box.start, box.end)) {
        if (t.type !== 'tkhd' || t.end - t.start < 84) continue;
        // Lebar dan tinggi (16.16) ada di 8 byte terakhir; matriks rotasi 36 byte sebelumnya.
        const w = moov.readUInt32BE(t.end - 8) / 65536;
        const h = moov.readUInt32BE(t.end - 4) / 65536;
        if (!w || !h) continue;
        const rotated = moov.readInt32BE(t.end - 44) === 0; // elemen [0][0] nol = diputar 90 atau 270 derajat
        out.width = rotated ? h : w;
        out.height = rotated ? w : h;
      }
    }
  }
  return out;
}

function inspectMp4(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const size = fs.fstatSync(fd).size;
    const head = Buffer.alloc(16);
    let pos = 0;
    let mdatSeen = false;
    while (pos + 8 <= size) {
      fs.readSync(fd, head, 0, 16, pos);
      let len = head.readUInt32BE(0);
      let headLen = 8;
      if (len === 1) {
        len = Number(head.readBigUInt64BE(8));
        headLen = 16;
      } else if (len === 0) len = size - pos;
      if (len < headLen) return null;
      const type = head.toString('latin1', 4, 8);
      if (type === 'mdat') mdatSeen = true;
      if (type === 'moov') {
        const n = len - headLen;
        if (n > MAX_MOOV || pos + len > size) return null;
        const moov = Buffer.alloc(n);
        fs.readSync(fd, moov, 0, n, pos + headLen);
        return { ...readMoov(moov), faststart: !mdatSeen };
      }
      pos += len;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

module.exports = { inspectMp4 };
