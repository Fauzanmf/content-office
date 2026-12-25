'use strict';
// Asisten CEO: teman diskusi untuk saran apa pun tentang kantor.
// Berjalan sebagai sesi Claude Code yang HANYA bisa membaca (Read/Glob/Grep) di folder data,
// tanpa MCP dan tanpa --dangerously-skip-permissions. Percakapan dilanjutkan dengan --resume.
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Store = require('./store');
const { parseLimit } = require('./limit');

const newId = () => crypto.randomBytes(6).toString('hex');
const fmtUsd = (v) => `$${(v || 0).toFixed(2)}`;
const fmtMin = (ms) => (ms ? `${Math.round(ms / 60000)} mnt` : '-');
const fmtTok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} jt` : n >= 1e3 ? `${Math.round(n / 1e3)} rb` : String(n || 0));

const SYSTEM = [
  'Kamu adalah Asisten CEO di "Kantor Digital": kantor virtual berisi divisi niche yang membuat video animasi pendek dengan agen Claude Code (Brainstorm → Script → Studio/Lemo-Opuscar → QC).',
  'Lawan bicaramu adalah CEO (pemilik kantor). Jadilah teman diskusi yang jujur: beri pendapat, saran, dan ide tentang apa pun yang ia tanyakan, misalnya strategi niche, kualitas ide/naskah, aturan Do & Don\'t, alur kerja, biaya dan pemakaian Claude, beban server, atau rencana kanal YouTube.',
  'Folder kerjamu adalah folder data kantor. Ringkasan terbaru ada di asisten/konteks.md (diperbarui setiap pertanyaan). Baca file itu dulu jika pertanyaan menyangkut keadaan kantor. Untuk saran yang spesifik kamu boleh membaca berkas video di jobs/<divisi>/<id>/ (01-ide.md, 02-script.md, 04-publikasi.md, log.txt, ERROR.md).',
  'Kamu hanya bisa membaca. Jangan berpura-pura sudah mengubah sesuatu. Jika CEO ingin perubahan, jelaskan langkahnya di panel: tambah aturan Do & Don\'t, arahan tetap atau arahan per video untuk staf, ubah pengaturan divisi, atau ubah .env server.',
  'Jawab dalam Bahasa Indonesia yang santai tapi profesional. Ringkas: utamakan poin-poin dan rekomendasi yang bisa langsung dilakukan, sekitar 250 kata kecuali diminta lebih rinci. Sebut angka atau nama file saat itu membantu. Jika datanya tidak ada, katakan terus terang.',
].join('\n');

class Assistant extends EventEmitter {
  constructor({ store, cfg, runner, orch, monitor, stages, mode }) {
    super();
    Object.assign(this, { store, cfg, runner, orch, monitor, stages, mode });
    this.busy = false;
    this.activity = '';
    this.handle = null;
    this.dir = path.join(cfg.dataDir, 'asisten');
  }

  get chat() {
    return this.store.data.assistant;
  }

  publicState() {
    return { busy: this.busy, activity: this.activity, messages: this.chat.messages.slice(-60), hasSession: !!this.chat.sessionId };
  }

  _changed() {
    this.store.save();
    this.emit('state', this.publicState());
  }

  _push(role, text, extra = {}) {
    const m = { id: newId(), role, text: String(text), t: Date.now(), ...extra };
    this.chat.messages.push(m);
    return m;
  }

  ask(text) {
    if (this.busy) throw Object.assign(new Error('Asisten masih menjawab pertanyaan sebelumnya'), { status: 409 });
    this._push('user', text);
    this.busy = true;
    this.activity = '💭 Membaca keadaan kantor…';
    this._changed();
    this._answer(text).catch((e) => console.error('[asisten]', e));
  }

  reset() {
    if (this.busy) throw Object.assign(new Error('Tunggu asisten selesai menjawab, atau hentikan dulu'), { status: 409 });
    this.chat.sessionId = null;
    this.chat.messages = [];
    this._changed();
  }

  cancel() {
    if (this.handle) this.handle.cancel();
  }

  async _answer(text) {
    const startedAt = Date.now();
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(path.join(this.dir, 'konteks.md'), this.buildContext());
    } catch (e) {
      console.error('[asisten] gagal menulis konteks:', e.message);
    }

    if (this.cfg.mockMode) {
      await new Promise((r) => setTimeout(r, 1800));
      const d = this.store.data;
      this._push('assistant', `(mode simulasi) Saya belum terhubung ke Claude, tapi ini ringkasannya: ${d.divisions.length} divisi, ${d.jobs.filter((j) => j.status === 'done').length} video selesai, ${d.rules.length} aturan CEO. Jalankan server dalam mode live agar saya bisa memberi saran sungguhan.`);
      this.busy = false;
      this.activity = '';
      return this._changed();
    }

    const prompt = `${text}\n\n(Catatan sistem: asisten/konteks.md baru diperbarui ${new Date().toLocaleString('id-ID')}.)`;
    const attempt = (resume) => {
      this.handle = this.runner({
        stage: 'assistant',
        prompt,
        cwd: this.cfg.dataDir,
        maxTurns: this.cfg.assistantMaxTurns,
        timeoutMs: this.cfg.assistantTimeoutMin * 60000,
        model: this.store.data.settings.models.assistant || this.cfg.assistantModel || undefined,
        resume,
        // secrets/ berisi kunci enkripsi dan token akun sosmed; state.json berisi data akun Google
        // (nama kanal, statistik video). Keduanya tidak boleh masuk ke percakapan dengan Claude
        // (aturan Read juga berlaku untuk Grep dan Glob).
        claudeArgs: ['--restricted', '--tools', 'Read,Glob,Grep', '--disallowedTools', 'Read(./secrets/**)', 'Read(./state.json*)', '--strict-mcp-config', '--disable-slash-commands', '--append-system-prompt', SYSTEM],
        onActivity: (a) => {
          this.activity = a;
          this.emit('state', this.publicState());
        },
        onLog: () => {},
      });
      return this.handle.promise;
    };

    let res;
    let err;
    try {
      res = await attempt(this.chat.sessionId || undefined);
    } catch (e) {
      err = e;
      // Sesi lama bisa hilang (mis. pindah server): coba sekali lagi dengan percakapan baru.
      // Limit Claude bukan masalah sesi: percakapan dipertahankan.
      if (this.chat.sessionId && !/Dibatalkan|batas waktu/i.test(e.message) && !parseLimit(e.message)) {
        this.chat.sessionId = null;
        this.activity = '🔄 Memulai percakapan baru…';
        this.emit('state', this.publicState());
        try {
          res = await attempt(undefined);
          err = null;
        } catch (e2) {
          err = e2;
        }
      }
    }
    this.handle = null;
    // Akun Claude sama dengan staf: tahan antrean produksi juga agar tidak ada sesi yang langsung gagal.
    if (err) this.orch.noteLimit(err.message);

    const usage = (res && res.usage) || (err && err.usage);
    if (usage && usage.sessionId) this.chat.sessionId = usage.sessionId;
    if (usage) {
      const t = Date.now();
      this.orch.recordSession({ kind: 'assistant', title: text.slice(0, 80), startedAt, endedAt: t, durationMs: t - startedAt, ok: !err, error: err ? err.message.slice(0, 200) : undefined, ...usage });
    }
    if (err) this._push('assistant', `⚠️ Maaf, saya gagal menjawab: ${err.message}`, { error: true });
    else this._push('assistant', (res.text || '').trim() || '(tidak ada jawaban)', { costUsd: usage ? usage.costUsd : 0 });
    this.busy = false;
    this.activity = '';
    this._changed();
  }

  // Ringkasan keadaan kantor untuk dibaca asisten (markdown).
  buildContext() {
    const d = this.store.data;
    const S = this.stages;
    const L = [];
    const co = d.settings.company;
    L.push(`# Konteks Kantor Digital`, `Diperbarui: ${new Date().toLocaleString('id-ID')} · mode server: ${this.mode}`, '');
    L.push(`## Perusahaan`, `- Nama: ${co.name}`, `- Slogan: ${co.tagline || '-'}`, '');
    L.push(
      `## Kapasitas kerja`,
      `- Tahap ringan bersamaan: ${this.cfg.lightConcurrency}, tahap berat (Studio): ${this.cfg.heavyConcurrency}, total maks: ${this.cfg.maxTotalConcurrency}`,
      `- Batas waktu tahap (menit): ${Object.entries(this.cfg.timeoutsMin).map(([k, v]) => `${k} ${v}`).join(', ')}`,
      '',
    );

    L.push(`## Divisi (${d.divisions.length})`);
    for (const v of d.divisions) {
      const own = d.jobs.filter((j) => j.divisionId === v.id);
      const js = own.filter((j) => !j.external);
      const c =(f) => js.filter(f).length;
      const cost = js.reduce((s, j) => s + (j.costUsd || 0), 0);
      L.push(`### ${v.name}`);
      L.push(`- Niche: ${v.niche}`, `- Penonton: ${v.audience || '-'} · Bahasa: ${v.language} · Format: ${v.format} · Durasi: ${v.duration} dtk`);
      if (v.style) L.push(`- Gaya Lemo-Opuscar: ${v.style}`);
      if (v.notes) L.push(`- Catatan gaya: ${v.notes}`);
      if (v.channel) L.push(`- Kanal: ${v.channel}`);
      const notes = Object.entries(v.staffNotes || {}).filter(([, t]) => t);
      if (notes.length) L.push(`- Arahan tetap staf: ${notes.map(([k, t]) => `${k}: "${t}"`).join(' | ')}`);
      L.push(`- Video: ${js.length} total · ${c((j) => j.status === 'done')} selesai · ${c((j) => ['queued', 'running'].includes(j.status))} aktif · ${c((j) => j.status === 'error')} gagal · QC perlu perbaikan: ${c((j) => j.qc === 'perbaikan')} · biaya ≈ ${fmtUsd(cost)}`);
      if (own.length > js.length) L.push(`- Dicatat dari kanal (tayang, file tidak ada di server ini): ${own.length - js.length} video`);
    }
    L.push('');

    L.push(`## Aturan CEO (${d.rules.length})`);
    for (const r of d.rules) {
      const scope = r.scope === 'all' ? 'semua niche' : `hanya ${(d.divisions.find((x) => x.id === r.scope) || {}).name || '?'}`;
      L.push(`- ${r.type === 'do' ? 'LAKUKAN' : 'JANGAN'}: ${r.text} (${scope}${r.active === false ? ', nonaktif' : ''})`);
    }
    if (!d.rules.length) L.push('- (belum ada)');
    L.push('');

    L.push(`## 30 video terbaru`);
    const recent = d.jobs.filter((j) => !j.external).sort((a, b) => b.createdAt - a.createdAt).slice(0, 30);
    for (const j of recent) {
      const div = d.divisions.find((x) => x.id === j.divisionId);
      const stages = S.map((s) => {
        const st = (j.stages || {})[s.id] || {};
        const dur = st.startedAt && st.endedAt ? fmtMin(st.endedAt - st.startedAt) : '';
        return `${s.name}:${st.status || '-'}${dur ? ` ${dur}` : ''}`;
      }).join(', ');
      const rel = j.dir ? path.relative(this.cfg.dataDir, j.dir) : '';
      L.push(`- "${j.title || j.topic || 'tanpa judul'}" [${div ? div.name : 'divisi terhapus'}] status ${j.status}${j.qc ? `, QC ${j.qc}` : ''}, ≈ ${fmtUsd(j.costUsd)} · ${stages}${j.error ? ` · error: ${j.error.slice(0, 160)}` : ''} · folder: ${rel}`);
    }
    if (!recent.length) L.push('- (belum ada)');
    L.push('');

    const u = d.usage;
    const today = u.days[Store.localDay()] || {};
    L.push(
      `## Pemakaian Claude (estimasi dari Claude Code, bukan tagihan)`,
      `- Hari ini: ${today.sessions || 0} sesi, ≈ ${fmtUsd(today.costUsd)}, token keluar ${fmtTok(today.outputTokens)}, cache dibaca ${fmtTok(today.cacheReadTokens)}`,
      `- Total tercatat: ${u.total.sessions} sesi (${u.total.errors} gagal), ≈ ${fmtUsd(u.total.costUsd)}`,
    );
    const byStage = {};
    for (const s of d.sessions.slice(-200)) {
      const k = s.kind === 'assistant' ? 'asisten' : s.stage;
      const b = (byStage[k] = byStage[k] || { n: 0, cost: 0, ms: 0 });
      b.n++;
      b.cost += s.costUsd || 0;
      b.ms += s.durationMs || 0;
    }
    for (const [k, b] of Object.entries(byStage)) L.push(`- Rata-rata ${k}: ≈ ${fmtUsd(b.cost / b.n)} dan ${fmtMin(b.ms / b.n)} per sesi (${b.n} sesi terakhir)`);
    L.push('');

    const m = this.monitor && this.monitor.latest;
    if (m) {
      const gb = (b) => `${(b / 1073741824).toFixed(1)} GB`;
      L.push(
        `## Server`,
        `- CPU ${m.cpu}% (${m.cores} core, load ${m.load.join(' / ')}) · RAM ${m.mem.pct}% dari ${gb(m.mem.total)} · Swap ${m.swap.pct}% · Disk ${m.disk.pct}% dari ${gb(m.disk.total)}`,
        `- Beban kantor: CPU ${m.kantor.cpu}%, RAM ${m.kantor.memMB} MB (${m.kantor.count} proses). Proses lain: CPU ${m.others.cpu}%, RAM ${m.others.memMB} MB`,
        `- Proses lain teratas: ${m.others.top.slice(0, 5).map((p) => `${p.name} (CPU ${p.cpu}%, ${p.memMB} MB)`).join(', ') || '-'}`,
      );
      if (m.services.length) L.push(`- Service dipantau: ${m.services.map((s) => `${s.name}=${s.state}`).join(', ')}`);
      L.push(`- Peringatan: ${m.warnings.map((w) => w.text).join(' | ') || 'tidak ada'}`);
    }
    return L.join('\n') + '\n';
  }
}

module.exports = { Assistant };
