'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { assignSlot, floorCount, legacyPosition, migrate, SLOTS } = require('./floors');

const at = (id, floor, slot) => ({ id, floor, slot });
const fullFloor = (floor) => Array.from({ length: SLOTS }, (_, s) => at(`f${floor}s${s}`, floor, s));

test('assignSlot tanpa permintaan: slot kosong pertama, dimulai dari Lt 1 posisi 1', () => {
  assert.deepEqual(assignSlot([]), { floor: 1, slot: 0 });
  assert.deepEqual(assignSlot([at('a', 1, 0)]), { floor: 1, slot: 1 });
});

test('assignSlot mengisi lubang terendah lebih dulu, bukan menumpuk di akhir', () => {
  const divs = [at('a', 1, 0), at('b', 1, 2), at('c', 2, 0)];
  assert.deepEqual(assignSlot(divs), { floor: 1, slot: 1 });
});

test('assignSlot membuat lantai baru saat semua lantai penuh', () => {
  assert.deepEqual(assignSlot([...fullFloor(1), ...fullFloor(2)]), { floor: 3, slot: 0 });
});

test('assignSlot dengan posisi yang diminta: valid dan kosong diterima', () => {
  assert.deepEqual(assignSlot([at('a', 1, 0)], { floor: 1, slot: 4 }), { floor: 1, slot: 4 });
  assert.deepEqual(assignSlot([at('a', 1, 0)], { floor: '1', slot: '4' }), { floor: 1, slot: 4 });
});

test('assignSlot menolak slot terisi dengan 409', () => {
  assert.throws(() => assignSlot([at('a', 2, 3)], { floor: 2, slot: 3 }), (e) => e.status === 409);
});

test('assignSlot menolak batas yang salah dengan 400', () => {
  const bad = (w) => assert.throws(() => assignSlot([at('a', 1, 0)], w), (e) => e.status === 400, JSON.stringify(w));
  bad({ floor: 1, slot: 9 });
  bad({ floor: 1, slot: -1 });
  bad({ floor: 0, slot: 0 });
  bad({ floor: 1.5, slot: 0 });
  bad({ floor: 'x', slot: 0 });
  bad({ floor: 1 });
  bad({ slot: 2 });
  bad({ floor: 3, slot: 0 }); // lantai 3 padahal tertinggi baru Lt 1
});

test('assignSlot: lantai maksimal jumlahLantai + 1', () => {
  assert.deepEqual(assignSlot([at('a', 1, 0)], { floor: 2, slot: 8 }), { floor: 2, slot: 8 });
});

test('assignSlot dengan exceptId: slot sendiri dianggap kosong saat memindahkan divisi', () => {
  const divs = [at('a', 1, 0), at('b', 1, 1)];
  assert.deepEqual(assignSlot(divs, { floor: 1, slot: 0 }, 'a'), { floor: 1, slot: 0 });
  assert.throws(() => assignSlot(divs, { floor: 1, slot: 1 }, 'a'), (e) => e.status === 409);
  // satu-satunya divisi di Lt 2 tidak dihitung saat memindahkan dirinya, jadi Lt 3 tetap terlalu tinggi
  assert.throws(() => assignSlot([at('a', 1, 0), at('b', 2, 0)], { floor: 3, slot: 0 }, 'b'), (e) => e.status === 400);
});

test('floorCount: tertinggi yang terisi, minimal 1, lantai kosong di tengah tetap dihitung', () => {
  assert.equal(floorCount([]), 1);
  assert.equal(floorCount([at('a', 1, 0)]), 1);
  assert.equal(floorCount([at('a', 1, 0), at('b', 4, 2)]), 4);
  assert.equal(floorCount([at('a', 1, 0), at('b', 4, 2)], 'b'), 1);
});

test('legacyPosition meniru layout lama: 7 pertama di Lt 1 (slot 0 dan 4 kosong), sisanya di Lt 2', () => {
  const first7 = Array.from({ length: 7 }, (_, i) => legacyPosition(i));
  assert.ok(first7.every((p) => p.floor === 1));
  assert.deepEqual(first7.map((p) => p.slot).sort((a, b) => a - b), [1, 2, 3, 5, 6, 7, 8]);
  assert.deepEqual(legacyPosition(7), { floor: 2, slot: 0 });
  assert.deepEqual(legacyPosition(9), { floor: 2, slot: 2 });
  assert.deepEqual(legacyPosition(10), { floor: 2, slot: 3 });
});

test('migrate: 11 divisi tanpa posisi menjadi 7 di Lt 1 dan 4 di Lt 2, tanpa benturan', () => {
  const divs = Array.from({ length: 11 }, (_, i) => ({ id: `d${i}` }));
  assert.equal(migrate(divs), 11);
  assert.equal(divs.filter((d) => d.floor === 1).length, 7);
  assert.equal(divs.filter((d) => d.floor === 2).length, 4);
  assert.equal(new Set(divs.map((d) => `${d.floor}:${d.slot}`)).size, 11);
  assert.ok(!divs.some((d) => d.floor === 1 && (d.slot === 0 || d.slot === 4)));
});

test('migrate idempoten dan tidak mengubah posisi yang sudah valid', () => {
  const divs = [at('a', 3, 5), { id: 'b' }, at('c', 1, 1)];
  assert.equal(migrate(divs), 1);
  assert.deepEqual([divs[0].floor, divs[0].slot], [3, 5]);
  assert.deepEqual([divs[2].floor, divs[2].slot], [1, 1]);
  assert.equal(migrate(divs), 0);
});

test('migrate memperbaiki posisi ganda, di luar batas, dan bukan angka', () => {
  const divs = [at('a', 1, 1), at('b', 1, 1), at('c', 1, 99), { id: 'd', floor: 'x', slot: 'y' }];
  assert.equal(migrate(divs), 3);
  const keys = divs.map((d) => `${d.floor}:${d.slot}`);
  assert.equal(new Set(keys).size, 4);
  assert.deepEqual([divs[0].floor, divs[0].slot], [1, 1]);
  assert.ok(divs.every((d) => Number.isInteger(d.floor) && d.floor >= 1 && d.slot >= 0 && d.slot < SLOTS));
});

test('migrate: bentrok dengan posisi lama jatuh ke slot kosong pertama', () => {
  // divisi ke-0 ingin Lt 1 slot 1 (posisi lama), tapi sudah dipakai divisi ke-1
  const divs = [{ id: 'a' }, at('b', 1, 1)];
  assert.equal(migrate(divs), 1);
  assert.deepEqual([divs[0].floor, divs[0].slot], [1, 0]);
});
