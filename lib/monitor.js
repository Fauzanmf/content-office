'use strict';
// Ruang Server: memantau keadaan mesin dan memisahkan beban Kantor Digital (server + agen Claude + render)
// dari proses/service lain, agar terlihat apakah kantor mengganggu service lain di VPS yang sama.
// Tanpa dependency: Linux membaca /proc, macOS memakai ps/vm_stat/sysctl.
const os = require('os');
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const { execFile } = require('child_process');

const HISTORY = 120; // jumlah sampel yang disimpan untuk grafik
const LINUX = process.platform === 'linux';
const MAC = process.platform === 'darwin';
const CLK_TCK = 100; // jiffies per detik (nilai standar Linux)

function run(cmd, args, timeout = 4000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => resolve(err && !stdout ? '' : String(stdout || '')));
  });
}
const round1 = (v) => Math.round(v * 10) / 10;
const pct = (used, total) => (total > 0 ? round1((used / total) * 100) : 0);

function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    for (const v of Object.values(c.times)) total += v;
    idle += c.times.idle;
  }
  return { idle, total };
}

// ---------- memori ----------
async function memory() {
  const total = os.totalmem();
  if (LINUX) {
    try {
      const kv = {};
      for (const line of fs.readFileSync('/proc/meminfo', 'utf8').split('\n')) {
        const m = line.match(/^(\w+):\s+(\d+)/);
        if (m) kv[m[1]] = Number(m[2]) * 1024;
      }
      const t = kv.MemTotal || total;
      const avail = kv.MemAvailable ?? kv.MemFree ?? os.freemem();
      return { mem: { total: t, used: t - avail }, swap: { total: kv.SwapTotal || 0, used: (kv.SwapTotal || 0) - (kv.SwapFree || 0) } };
    } catch {
      /* jatuh ke cara umum */
    }
  }
  if (MAC) {
    // os.freemem() di macOS tidak menghitung cache yang bisa dipakai ulang; vm_stat lebih mendekati.
    const vm = await run('vm_stat', []);
    const ps = Number((vm.match(/page size of (\d+)/) || [])[1]) || 4096;
    const pages = (k) => Number((vm.match(new RegExp(`${k}:\\s+(\\d+)`)) || [])[1]) || 0;
    const avail = vm ? (pages('Pages free') + pages('Pages inactive') + pages('Pages speculative') + pages('Pages purgeable')) * ps : os.freemem();
    const sw = await run('sysctl', ['-n', 'vm.swapusage']);
    const mb = (k) => (Number((sw.match(new RegExp(`${k} = ([\\d.]+)M`)) || [])[1]) || 0) * 1024 * 1024;
    return { mem: { total, used: Math.max(0, total - avail) }, swap: { total: mb('total'), used: mb('used') } };
  }
  return { mem: { total, used: total - os.freemem() }, swap: { total: 0, used: 0 } };
}

function disk(dir) {
  try {
    const s = fs.statfsSync(dir);
    const total = s.blocks * s.bsize;
    return { total, used: total - s.bavail * s.bsize };
  } catch {
    return { total: 0, used: 0 };
  }
}

// ---------- proses ----------
// Hasil: [{pid, ppid, name, cpu (% satu core), rss (byte)}]
class ProcReader {
  constructor() {
    this.prev = new Map(); // pid -> ticks (Linux)
    this.prevAt = 0;
  }
  async read() {
    return LINUX ? this._linux() : this._ps();
  }
  _linux() {
    const at = Date.now();
    const dt = this.prevAt ? (at - this.prevAt) / 1000 : 0;
    const next = new Map();
    const out = [];
    let names;
    try {
      names = fs.readdirSync('/proc');
    } catch {
      return [];
    }
    for (const n of names) {
      if (!/^\d+$/.test(n)) continue;
      let raw;
      try {
        raw = fs.readFileSync(`/proc/${n}/stat`, 'utf8');
      } catch {
        continue; // proses sudah selesai
      }
      const a = raw.indexOf('(');
      const b = raw.lastIndexOf(')');
      const f = raw.slice(b + 2).split(' ');
      const pid = Number(n);
      const ticks = Number(f[11]) + Number(f[12]);
      next.set(pid, ticks);
      const before = this.prev.get(pid);
      const cpu = dt > 0 && before !== undefined ? Math.max(0, ((ticks - before) / CLK_TCK / dt) * 100) : 0;
      out.push({ pid, ppid: Number(f[1]), name: raw.slice(a + 1, b), cpu, rss: Number(f[21]) * 4096 });
    }
    this.prev = next;
    this.prevAt = at;
    return out;
  }
  async _ps() {
    // macOS/BSD: %cpu dari ps adalah rata-rata yang meluruh, cukup untuk perbandingan.
    const txt = await run('ps', ['-Ao', 'pid=,ppid=,pcpu=,rss=,comm=']);
    const out = [];
    for (const line of txt.split('\n')) {
      const m = line.trim().match(/^(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(.+)$/);
      if (m) out.push({ pid: Number(m[1]), ppid: Number(m[2]), cpu: Number(m[3]), rss: Number(m[4]) * 1024, name: path.basename(m[5]) });
    }
    return out;
  }
}

// Nama yang mudah dibaca untuk proses milik kantor.
function kantorLabel(name) {
  const n = name.toLowerCase();
  if (n.startsWith('claude')) return '🤖 Claude Code (agen)';
  if (n.includes('chrom') || n.includes('headless')) return '🌐 Browser render';
  if (n.startsWith('ffmpeg') || n.startsWith('ffprobe')) return '🎞️ ffmpeg';
  if (n.startsWith('python')) return '🐍 Python (TTS/musik)';
  if (n.startsWith('node')) return '🟢 Node (server/render)';
  if (/^(sh|bash|zsh|dash|timeout|sleep|pgrep|tail|cat)$/.test(n)) return '⌨️ Shell';
  return n;
}

function group(list, labelFn) {
  const m = new Map();
  for (const p of list) {
    const k = labelFn(p.name);
    const g = m.get(k) || { name: k, cpu: 0, rss: 0, count: 0 };
    g.cpu += p.cpu;
    g.rss += p.rss;
    g.count++;
    m.set(k, g);
  }
  return [...m.values()];
}

class Monitor extends EventEmitter {
  constructor(cfg) {
    super();
    this.cfg = cfg;
    this.cores = os.cpus().length || 1;
    this.prevCpu = cpuTimes();
    this.procs = new ProcReader();
    this.history = { t: [], cpu: [], mem: [], kantorCpu: [] };
    this.services = cfg.monitorServices.map((name) => ({ name, state: LINUX ? 'memeriksa…' : 'hanya di Linux' }));
    this.latest = null;
    this.sampling = false;
    this.cpuStreak = 0;
    this.procs.read().then(() => setTimeout(() => this.sample(), 1500)); // dasar hitungan CPU per proses
    this._timer = setInterval(() => this.sample(), cfg.monitorIntervalSec * 1000);
    if (LINUX && this.services.length) {
      this.checkServices();
      this._svcTimer = setInterval(() => this.checkServices(), 15000);
    }
  }

  async checkServices() {
    await Promise.all(
      this.services.map(async (s) => {
        s.state = (await run('systemctl', ['is-active', s.name], 3000)).trim() || 'tidak diketahui';
      }),
    );
  }

  async sample() {
    if (this.sampling) return;
    this.sampling = true;
    try {
      const nowCpu = cpuTimes();
      const dTotal = nowCpu.total - this.prevCpu.total;
      const dIdle = nowCpu.idle - this.prevCpu.idle;
      this.prevCpu = nowCpu;
      const cpu = dTotal > 0 ? round1(Math.min(100, Math.max(0, (1 - dIdle / dTotal) * 100))) : 0;

      const { mem, swap } = await memory();
      const dsk = disk(this.cfg.dataDir);
      const procs = await this.procs.read();

      // Pohon proses milik kantor: server ini dan semua turunannya (agen Claude, render, ffmpeg, dll.).
      const children = new Map();
      for (const p of procs) {
        if (!children.has(p.ppid)) children.set(p.ppid, []);
        children.get(p.ppid).push(p.pid);
      }
      const mine = new Set([process.pid]);
      const stack = [process.pid];
      while (stack.length) {
        for (const c of children.get(stack.pop()) || []) {
          if (!mine.has(c)) {
            mine.add(c);
            stack.push(c);
          }
        }
      }
      const kantorProcs = procs.filter((p) => mine.has(p.pid));
      const otherProcs = procs.filter((p) => !mine.has(p.pid) && p.pid > 2);

      // CPU proses dinyatakan sebagai % dari seluruh mesin agar sebanding dengan angka CPU total.
      const toMachine = (g) => ({ name: g.name, count: g.count, cpu: round1(g.cpu / this.cores), memMB: Math.round(g.rss / 1048576), memPct: pct(g.rss, mem.total) });
      const kGroups = group(kantorProcs, kantorLabel).map(toMachine).sort((a, b) => b.cpu - a.cpu || b.memMB - a.memMB);
      const oGroups = group(otherProcs, (n) => n).map(toMachine);
      const kantorCpu = round1(Math.min(100, kantorProcs.reduce((s, p) => s + p.cpu, 0) / this.cores));
      const kantorRss = kantorProcs.reduce((s, p) => s + p.rss, 0);

      const memPct = pct(mem.used, mem.total);
      const swapPct = pct(swap.used, swap.total);
      const diskPct = pct(dsk.used, dsk.total);
      const load = os.loadavg().map(round1);

      const h = this.history;
      h.t.push(Date.now());
      h.cpu.push(cpu);
      h.mem.push(memPct);
      h.kantorCpu.push(kantorCpu);
      for (const k of Object.keys(h)) if (h[k].length > HISTORY) h[k].shift();

      // Peringatan
      this.cpuStreak = cpu >= 90 ? this.cpuStreak + 1 : 0;
      const share = (v, total) => (total > 0 ? Math.round((v / total) * 100) : 0);
      const warnings = [];
      if (this.cpuStreak >= 3) warnings.push({ level: 'bad', text: `CPU ${cpu}% terus-menerus. Kantor memakai ${kantorCpu}% dari itu.` });
      if (memPct >= 90) warnings.push({ level: 'bad', text: `RAM hampir habis (${memPct}%). Kantor memakai ${Math.round(kantorRss / 1048576)} MB (${share(kantorRss, mem.used)}% dari yang terpakai).` });
      else if (memPct >= 80) warnings.push({ level: 'warn', text: `RAM ${memPct}% terpakai.` });
      if (swap.total > 0 && swapPct >= 50) warnings.push({ level: swapPct >= 80 ? 'bad' : 'warn', text: `Swap terpakai ${swapPct}%: mesin kekurangan RAM, semua service bisa melambat.` });
      if (diskPct >= 95) warnings.push({ level: 'bad', text: `Disk hampir penuh (${diskPct}%). Render bisa gagal.` });
      else if (diskPct >= 85) warnings.push({ level: 'warn', text: `Disk ${diskPct}% terpakai.` });
      if (load[0] > this.cores * 1.5) warnings.push({ level: 'warn', text: `Load ${load[0]} melebihi jumlah core (${this.cores}): proses saling antre CPU.` });
      for (const s of this.services) if (LINUX && !['active', 'memeriksa…'].includes(s.state)) warnings.push({ level: 'bad', text: `Service ${s.name}: ${s.state}` });

      this.latest = {
        t: Date.now(),
        platform: process.platform,
        cores: this.cores,
        uptimeSec: Math.round(os.uptime()),
        serverUptimeSec: Math.round(process.uptime()),
        load,
        cpu,
        mem: { total: mem.total, used: mem.used, pct: memPct },
        swap: { total: swap.total, used: swap.used, pct: swapPct },
        disk: { total: dsk.total, used: dsk.used, pct: diskPct },
        kantor: { cpu: kantorCpu, memMB: Math.round(kantorRss / 1048576), memPct: pct(kantorRss, mem.total), count: kantorProcs.length, procs: kGroups.slice(0, 8) },
        others: {
          cpu: round1(Math.max(0, cpu - kantorCpu)),
          memMB: Math.round(Math.max(0, mem.used - kantorRss) / 1048576),
          top: [...oGroups].sort((a, b) => b.cpu - a.cpu || b.memMB - a.memMB).slice(0, 8),
        },
        services: this.services.map((s) => ({ ...s })),
        warnings,
        history: { t: [...h.t], cpu: [...h.cpu], mem: [...h.mem], kantorCpu: [...h.kantorCpu] },
        intervalSec: this.cfg.monitorIntervalSec,
      };
      this.emit('sample', this.latest);
    } catch (e) {
      console.error('[monitor]', e.message);
    } finally {
      this.sampling = false;
    }
  }
}

module.exports = { Monitor };
