'use strict';
// Folder pekerjaan setelah data/ dipindah ke folder atau server lain.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Store = require('../lib/store');

function load(jobs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-store-'));
  fs.mkdirSync(path.join(dir, 'jobs', 'sains-aa', '2026-01-01-j1'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ divisions: [], jobs: jobs(dir) }));
  return { dir, jobs: new Store(dir).data.jobs };
}

test('path pekerjaan dari server lain diarahkan ke folder data sekarang', () => {
  const t = load(() => [{ id: 'j1', dir: '/home/lama/kantor-digital/data/jobs/sains-aa/2026-01-01-j1' }, { id: 'j2', dir: '/home/lama/data/jobs/sains-aa/belum-disalin' }]);
  assert.equal(t.jobs[0].dir, path.join(t.dir, 'jobs', 'sains-aa', '2026-01-01-j1'));
  assert.ok(fs.existsSync(t.jobs[0].dir));
  assert.equal(t.jobs[1].dir, path.join(t.dir, 'jobs', 'sains-aa', 'belum-disalin'), 'berlaku juga bila foldernya baru disalin belakangan');
});

test('path yang masih ada, tidak dikenal, atau berisi ".." tidak diubah', () => {
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-lain-'));
  const kept = path.join(other, 'jobs', 'x', 'y');
  fs.mkdirSync(kept, { recursive: true });
  const t = load((dir) => [{ id: 'a', dir: kept }, { id: 'b', dir: '/entah/di/mana' }, { id: 'c', dir: '/lama/jobs/x/..' }, { id: 'd' }, { id: 'e', dir: path.join(dir, 'jobs', 'sains-aa', '2026-01-01-j1') }]);
  assert.equal(t.jobs[0].dir, kept);
  assert.equal(t.jobs[1].dir, '/entah/di/mana');
  assert.equal(t.jobs[2].dir, '/lama/jobs/x/..');
  assert.equal(t.jobs[3].dir, undefined);
  assert.equal(t.jobs[4].dir, path.join(t.dir, 'jobs', 'sains-aa', '2026-01-01-j1'));
});
