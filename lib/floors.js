'use strict';
// Penempatan divisi ke lantai dan slot (grid 3x3 per lantai). Modul murni: tanpa I/O.
//   slot = baris*3 + kolom, baris 0 = belakang (atas layar), kolom 0 = kiri. Ditampilkan sebagai "posisi 1-9".
// Ruang CEO dan Ruang Server berada di Atap dan tidak memakai slot.

const COLS = 3;
const SLOTS = 9;

// Letak divisi di layout lama ([kolom, baris]) berdasarkan urutan pembuatan. Dipakai hanya untuk migrasi.
const LEGACY_RING = [[1, 0], [0, 1], [2, 1], [1, 2], [2, 0], [0, 2], [2, 2]];

const err = (message, status) => Object.assign(new Error(message), { status });
const key = (floor, slot) => `${floor}:${slot}`;
const validPos = (floor, slot) => Number.isInteger(floor) && floor >= 1 && Number.isInteger(slot) && slot >= 0 && slot < SLOTS;

function takenKeys(divisions, exceptId) {
  const taken = new Set();
  for (const d of divisions) if (d.id !== exceptId && validPos(d.floor, d.slot)) taken.add(key(d.floor, d.slot));
  return taken;
}

/** Jumlah lantai = lantai tertinggi yang terisi (minimal 1). Lantai kosong di tengah tetap dihitung. */
function floorCount(divisions, exceptId) {
  let n = 1;
  for (const d of divisions) if (d.id !== exceptId && validPos(d.floor, d.slot)) n = Math.max(n, d.floor);
  return n;
}

function firstFree(taken) {
  for (let floor = 1; ; floor++) {
    for (let slot = 0; slot < SLOTS; slot++) if (!taken.has(key(floor, slot))) return { floor, slot };
  }
}

/**
 * Tentukan lantai dan slot untuk sebuah divisi.
 * - tanpa wanted: slot kosong pertama (lantai terendah, slot terkecil), lantai baru kalau semua penuh;
 * - dengan wanted {floor, slot}: harus valid dan kosong, lantai maksimal jumlahLantai + 1.
 * exceptId: divisi yang sedang dipindah (slotnya sendiri dianggap kosong).
 * Melempar Error dengan .status 400 (tidak valid) atau 409 (sudah terisi).
 */
function assignSlot(divisions, wanted = {}, exceptId) {
  const has = (v) => v !== undefined && v !== null && v !== '';
  const taken = takenKeys(divisions, exceptId);
  if (!has(wanted.floor) && !has(wanted.slot)) return firstFree(taken);
  if (has(wanted.floor) !== has(wanted.slot)) throw err('Isi lantai dan posisi bersamaan', 400);
  const floor = Number(wanted.floor);
  const slot = Number(wanted.slot);
  if (!Number.isInteger(floor) || floor < 1) throw err('Lantai tidak valid', 400);
  if (!Number.isInteger(slot) || slot < 0 || slot >= SLOTS) throw err('Posisi harus antara 1 dan 9', 400);
  if (floor > floorCount(divisions, exceptId) + 1) throw err('Lantai terlalu tinggi: buat lantai satu per satu', 400);
  if (taken.has(key(floor, slot))) throw err('Posisi ini sudah terisi', 409);
  return { floor, slot };
}

/** Posisi baru yang paling dekat dengan layout lama untuk divisi ke-i (urutan pembuatan). */
function legacyPosition(i) {
  const n = LEGACY_RING.length;
  const [col, row] = i < n ? LEGACY_RING[i] : [(i - n) % COLS, 3 + Math.floor((i - n) / COLS)];
  return { floor: 1 + Math.floor(row / COLS), slot: (row % COLS) * COLS + col };
}

/**
 * Beri floor/slot pada divisi yang belum punya (atau punya yang tidak valid / bentrok).
 * Mengubah array di tempat dan mengembalikan jumlah divisi yang diubah. Idempoten.
 */
function migrate(divisions) {
  const taken = new Set();
  const pending = [];
  divisions.forEach((d, i) => {
    if (validPos(d.floor, d.slot) && !taken.has(key(d.floor, d.slot))) taken.add(key(d.floor, d.slot));
    else pending.push(i);
  });
  for (const i of pending) {
    let pos = legacyPosition(i);
    if (taken.has(key(pos.floor, pos.slot))) pos = firstFree(taken);
    divisions[i].floor = pos.floor;
    divisions[i].slot = pos.slot;
    taken.add(key(pos.floor, pos.slot));
  }
  return pending.length;
}

module.exports = { COLS, SLOTS, validPos, floorCount, assignSlot, legacyPosition, migrate };
