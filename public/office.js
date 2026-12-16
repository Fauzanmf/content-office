/* Kantor Digital — renderer isometrik 2.5D (canvas, tanpa library). */
(function () {
  'use strict';

  const HW = 32; // setengah lebar tile
  const HH = 16; // setengah tinggi tile
  const WALL_H = 84;
  const RW = 10; // lebar ruang (sumbu x)
  const RD = 8; // kedalaman ruang (sumbu y)
  const GAP = 3;
  const SPEED = 3.6; // tile per detik
  const ROOF = 'atap'; // "lantai" khusus: Ruang CEO dan Ruang Server (bukan lantai bernomor)
  const REDUCED_MOTION = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const SLIDE_SECS = 0.35;
  const floorRank = (f) => (f === ROOF ? Infinity : f);
  const FLOOR_WALL = (WALL_H + 56) * 2; // tinggi dinding gedung pada mode per lantai (kaca di lantai dasar, beton di atasnya)

  // Font titik 5x7 untuk indikator lantai lift (angka, ATAP, panah naik/turun). Dipakai kanvas dan panel lift.
  const PIXEL_GLYPHS = {
    '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
    '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
    '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
    '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
    '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
    '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
    '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
    '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
    '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
    '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
    A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
    T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
    P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
    '^': ['00100', '01110', '10101', '00100', '00100', '00100', '00100'],
    v: ['00100', '00100', '00100', '00100', '10101', '01110', '00100'],
  };
  const LED_ON = '#ff2d20';
  const LED_OFF = '#3b0d0d';
  // Papan views per lantai: warna angka tiap sosmed (terang, terbaca di layar gelap), putih hangat untuk total,
  // dan lama tiap giliran carousel. Warna sosmed dari server (`led`) menang bila ada.
  const PLATFORM_LED = { youtube: '#ff4b4b', tiktok: '#25f4ee', instagram: '#ff7ac6', facebook: '#5aa2ff' };
  const LED_TOTAL = '#fff7e0';
  const CAROUSEL_SECONDS = 5;
  // Gambar teks titik di (x, y) pojok kiri atas; titik mati tetap terlihat redup seperti panel LED asli.
  // Mengembalikan lebar yang terpakai.
  function drawPixelText(g, text, x, y, cell, on = LED_ON, off = LED_OFF) {
    const dot = cell * 0.78;
    let cx = x;
    for (const ch of String(text)) {
      const rows = PIXEL_GLYPHS[ch];
      if (!rows) continue;
      for (let r = 0; r < 7; r++) {
        for (let k = 0; k < 5; k++) {
          g.fillStyle = rows[r][k] === '1' ? on : off;
          g.fillRect(cx + k * cell, y + r * cell, dot, dot);
        }
      }
      cx += 6 * cell;
    }
    return cx - x - cell;
  }
  const pixelTextWidth = (text, cell) => Math.max(0, [...String(text)].filter((ch) => PIXEL_GLYPHS[ch]).length * 6 - 1) * cell;

  const P = (x, y, z = 0) => ({ x: (x - y) * HW, y: (x + y) * HH - z });

  // Posisi relatif dalam ruang divisi.
  const STATIONS = [
    { id: 'brainstorm', tag: { x: 2.9, y: 4.6 }, label: 'Brainstorm', emoji: '💡', seat: { x: 0.95, y: 3.3 }, back: true, hand: { x: 2.0, y: 4.3 }, drop: { x: 2.7, y: 3.2, z: 16 },
      look: { shirt: '#f59e0b', hair: '#3f2a1d', skin: '#f1c27d' } },
    { id: 'script', tag: { x: 7.1, y: 1.7 }, label: 'Script', emoji: '✍️', seat: { x: 5.6, y: 2.35 }, back: true, hand: { x: 4.4, y: 2.4 }, drop: { x: 5.0, y: 1.0, z: 22 },
      look: { shirt: '#3b82f6', hair: '#111827', skin: '#e0ac69' } },
    { id: 'production', tag: { x: 9.5, y: 2.0 }, label: 'Studio', emoji: '🎬', seat: { x: 8.6, y: 4.4 }, back: true, hand: { x: 7.7, y: 2.7 }, drop: { x: 8.65, y: 1.95, z: 14 },
      look: { shirt: '#ef4444', hair: '#6b4423', skin: '#c68642', cap: true } },
    { id: 'review', tag: { x: 4.9, y: 7.6 }, label: 'QC', emoji: '✅', seat: { x: 5.6, y: 5.55 }, back: false, hand: { x: 7.0, y: 5.6 }, drop: { x: 6.25, y: 6.7, z: 22 },
      look: { shirt: '#10b981', hair: '#a16207', skin: '#f5d0a9', glasses: true } },
    // Desainer Thumbnail duduk di area Studio; bekerja setelah QC menyatakan video siap.
    { id: 'thumbnail', tag: { x: 9.3, y: 5.0 }, label: 'Thumbnail', emoji: '🖼️', seat: { x: 8.45, y: 5.5 }, back: false, hand: { x: 8.0, y: 5.2 }, drop: { x: 9.45, y: 5.5, z: 22 },
      look: { shirt: '#ec4899', hair: '#1f2937', skin: '#e8b894' } },
  ];
  // Staf terakhir: Manajer Sosmed (bukan tahap produksi; indeksnya tepat setelah semua tahap).
  const SOCIAL = { id: 'social', tag: { x: 2.5, y: 7.75 }, label: 'Sosmed', emoji: '📤', seat: { x: 2.5, y: 5.6 }, back: false, hand: { x: 3.75, y: 6.1 }, drop: { x: 2.15, y: 6.55, z: 22 },
    look: { shirt: '#8b5cf6', hair: '#1f2937', skin: '#d8a47f', headset: true } };
  const SOCIAL_IDX = STATIONS.length;
  const DESK_STATUSES = ['queued', 'held', 'scheduled', 'uploading', 'failed'];
  // Sudah tayang di minimal satu kanal. Video yang tayang tetapi menunggu kanal baru tetap di rak, tidak pindah ke meja.
  const isLiveSomewhere = (j) => !!(j.publish && Object.values(j.publish.targets || {}).some((t) => t.status === 'done'));
  const onDesk = (j) => j.status === 'done' && j.publish && DESK_STATUSES.includes(j.publish.status) && !(isLiveSomewhere(j) && ['queued', 'held'].includes(j.publish.status));
  const isPublished = (j) => j.publish && (['published', 'partial'].includes(j.publish.status) || isLiveSomewhere(j));
  const viewsOf = (j) => (j.publish ? Object.values(j.publish.stats || {}).reduce((a, s) => a + (s.views || 0), 0) : 0);
  // Views per sosmed dari sekumpulan video; sosmed tanpa statistik sama sekali tidak muncul (bukan 0).
  const platformViews = (jobs) => {
    const out = {};
    for (const j of jobs) for (const [p, s] of Object.entries((j.publish && j.publish.stats) || {})) out[p] = (out[p] || 0) + (s.views || 0);
    return out;
  };
  // Gambar video YouTube dari ID postingannya. ID contoh di mode simulasi tidak punya gambar.
  const youtubeThumb = (j) => {
    const t = j.publish && j.publish.targets && j.publish.targets.youtube;
    return t && t.status === 'done' && /^[\w-]{11}$/.test(t.postId || '') && !t.postId.startsWith('simulasi-') ? `https://i.ytimg.com/vi/${t.postId}/mqdefault.jpg` : null;
  };
  window.youtubeThumb = youtubeThumb;
  const fmtViews = (n) => new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 }).format(n || 0);
  const stationAt = (si) => (si === SOCIAL_IDX ? SOCIAL : STATIONS[si]);
  const INBOX = { hand: { x: 8.1, y: 6.3 }, drop: { x: 8.95, y: 6.95, z: 18 } };
  const SHELF = { hand: { x: 1.1, y: 6.4 } };
  const HUB = { x: 5.0, y: 4.3 };

  // ---------- warna ----------
  function hexToRgb(h) {
    const n = parseInt(h.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mix(a, b, t) {
    const A = hexToRgb(a);
    const B = hexToRgb(b);
    return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
  }
  function shade(h, t) {
    return t >= 0 ? mix(h, '#ffffff', t) : mix(h, '#000000', -t);
  }

  class Office {
    constructor(canvas, opts = {}) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.opts = opts;
      this.divisions = [];
      this.jobs = [];
      this.prev = new Map(); // jobId -> {stageIndex,status}
      this.anims = new Map(); // staffKey -> [anim]
      this.particles = [];
      this.selectedJob = null;
      this.cam = { x: 0, y: 0, zoom: 1 };
      this.userMoved = false;
      this.hits = [];
      this.t = 0;
      this.idleBubbles = new Map();
      this.reactions = new Map();
      this.memos = [];
      this.selectedStaff = null;
      this.thumbs = new Map(); // jobId -> Image (thumbnail rak)
      this.shelfViews = new Map(); // divisionId -> total views (untuk gelembung "+views")
      this.shelfNews = new Map();
      // Mode tampilan: 'classic' (semua ruang sekaligus) atau 'floor' (satu lantai per layar).
      this.view = 'classic';
      this.floor = 1; // angka, atau ROOF
      this.slide = null;
      this.floorNames = {};
      this.hoverSlot = null; // "lantai:slot" grid kosong yang sedang ditunjuk kursor
      this._lift = null; // {t0, dir}: kedatangan lift terakhir (penunjuk arah, lalu pintu membuka)
      this._bindInput();
      this._resize();
      window.addEventListener('resize', () => this._resize());
      // Dibatasi ±30 fps agar ringan; berhenti otomatis saat tab tidak terlihat.
      const loop = (ts) => {
        if (this._last && ts - this._last < 32) {
          requestAnimationFrame(loop);
          return;
        }
        const dt = Math.min(0.1, (ts - (this._last || ts)) / 1000);
        this._last = ts;
        this.t += dt;
        this._update(dt);
        this._draw();
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }

    // ---------- data ----------
    setData(divisions, jobs, initial = false, rules = []) {
      const posKey = (d) => `${d.id}@${d.floor}:${d.slot}`;
      const layoutChanged = !this.rooms || divisions.map(posKey).join() !== this.divisions.map(posKey).join();
      if (!initial && this.rules && rules.length > this.rules.length) {
        const fresh = rules.filter((r) => !this.rules.some((o) => o.id === r.id));
        if (fresh.length) this.ceoNews = { text: `📌 Aturan baru: ${fresh[fresh.length - 1].text}`, until: this.t + 5 };
      }
      this.rules = rules;
      this.divisions = divisions;
      this.jobs = jobs;
      this._layout();
      if (layoutChanged) this._emitFloor();
      for (const j of jobs) {
        const p = this.prev.get(j.id);
        if (!initial && p) this._detectTransition(p, j);
        this.prev.set(j.id, { stageIndex: j.stageIndex, status: j.status, pub: j.publish ? j.publish.status : null });
      }
      // Views rak naik → gelembung singkat "+1,2 rb views".
      for (const d of divisions) {
        const total = jobs.filter((j) => j.divisionId === d.id).reduce((a, j) => a + viewsOf(j), 0);
        const before = this.shelfViews.get(d.id);
        if (!initial && before !== undefined && total > before) this.shelfNews.set(d.id, { text: `📈 +${fmtViews(total - before)} views`, until: this.t + 4 });
        this.shelfViews.set(d.id, total);
      }
      if (layoutChanged && !this.userMoved) this.fit();
    }
    select(jobId) {
      this.selectedJob = jobId;
    }
    selectStaff(key) {
      this.selectedStaff = key;
    }
    setMonitor(m) {
      this.monitor = m || null;
    }
    setUsage(usage) {
      this.usage = usage || null;
    }
    setSettings(s) {
      this.settings = s || null;
    }
    // Status koneksi aplikasi sosmed (dipakai Manager Hubungan Eksternal & Manajer Sosmed).
    setSocial(s) {
      const before = this._extReady;
      this.social = s || null;
      this._extReady = this._platformReady('youtube');
      if (before === false && this._extReady) this.extNews = { text: '✅ Koneksi YouTube siap dipakai semua divisi', until: this.t + 6 };
    }
    _platformReady(id) {
      const s = this.social;
      if (!s) return true; // belum tahu: jangan menakut-nakuti
      if (s.mock) return true;
      const st = s.setup || {};
      return !!(s.secrets && st.publicUrl && st.publicUrl.value && st[id] && st[id].configured);
    }
    setAssistant(a) {
      const prev = this.assistant;
      this.assistant = a || null;
      // Jawaban baru masuk → asisten memberi tahu.
      const last = a && a.messages && a.messages[a.messages.length - 1];
      const prevLast = prev && prev.messages && prev.messages[prev.messages.length - 1];
      if (prev && last && last.role === 'assistant' && (!prevLast || prevLast.id !== last.id)) {
        this.assistantNews = { text: last.error ? '⚠️ Maaf, ada kendala' : '✅ Jawaban saya sudah siap', until: this.t + 5 };
      }
    }

    // Memo terbang dari meja CEO ke staf, lalu staf menjawab.
    memo({ divisionId, stage, kind }) {
      const room = this.roomById && this.roomById.get(divisionId);
      const si = STATIONS.findIndex((s) => s.id === stage);
      if (!room || si < 0 || !this.ceo) return;
      let from = P(this.ceo.ox + 5.0, this.ceo.oy + 3.2, 60);
      if (this.view === 'floor') {
        // CEO ada di Atap: memo hanya terlihat bila ruang tujuan ada di lantai yang sedang tampil,
        // dan masuk dari tepi atas layar.
        if (this.floor === ROOF || room.floor !== this.floor) return;
        from = this.toWorld(this.w / 2, -30);
      }
      const st = this._staffState(room, si);
      const to = P(room.ox + st.x, room.oy + st.y, 50);
      const reply = { redo: '🔁 Siap, saya kerjakan ulang!', directive: '👍 Siap, CEO!', note: '📌 Dicatat, CEO!' }[kind] || '👍 Siap!';
      this.memos.push({ from, to, t0: this.t, dur: 1.4, key: `${divisionId}:${si}`, reply });
      this.ceoNews = { text: `📣 Arahan untuk ${STATIONS[si].label} · ${room.div.name}`, until: this.t + 2.5 };
    }

    // Kabar dari Manajer Sosmed (SSE "publish"): reaksi singkat di atas kepalanya.
    publishEvent(ev) {
      if (!ev || !this.roomById || !this.roomById.has(ev.divisionId)) return;
      const name = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok' }[ev.platform] || 'sosmed';
      const text = { published: `🎉 Tayang di ${name}!`, failed: '😥 Upload gagal', scheduled: '⬆️ Diterbitkan', cancelled: '🗑️ Tidak diunggah', queued: '⏰ Masuk antrean', uploading: `⬆️ Mengunggah ke ${name}…` }[ev.event];
      if (text) this.reactions.set(`${ev.divisionId}:${SOCIAL_IDX}`, { text, until: this.t + 3.5 });
    }

    _layout() {
      const at = ([c, r]) => ({ ox: c * (RW + GAP), oy: r * (RD + GAP) });
      const colorOf = (d) => (/^#[0-9a-f]{6}$/i.test(d.color || '') ? d.color : '#6366f1');
      if (this.view === 'floor') {
        // Per lantai: tiap lantai pelat 3x3 (slot = baris*3 + kolom, baris 0 di belakang).
        // CEO dan Server tinggal di Atap, di luar sembilan slot divisi.
        // Atap: baris belakang, menempel dinding kanan (dinding lift). CEO memanjang 2x1, Server 1x1 tepat di kanannya.
        this.ceo = { ...at([0, 0]), ceo: true, color: '#ca8a04', floor: ROOF, w: 2 * RW + GAP };
        this.server = { ...at([2, 0]), server: true, color: '#06b6d4', floor: ROOF };
        this.rooms = this.divisions.map((d, i) => {
          const ok = Number.isInteger(d.floor) && d.floor >= 1 && Number.isInteger(d.slot) && d.slot >= 0 && d.slot < 9;
          const floor = ok ? d.floor : 1 + Math.floor(i / 9);
          const slot = ok ? d.slot : i % 9;
          return { div: d, floor, slot, ...at([slot % 3, Math.floor(slot / 3)]), color: colorOf(d) };
        });
        this.floorCount = Math.max(1, ...this.rooms.map((r) => r.floor));
        if (this.floor !== ROOF && this.floor > this.floorCount) this.floor = this.floorCount;
      } else {
        // Klasik: Ruang CEO di tengah, Ruang Server di sudut belakang; divisi mengelilinginya (yang terdekat diisi lebih dulu).
        const ring = [[1, 0], [0, 1], [2, 1], [1, 2], [2, 0], [0, 2], [2, 2]];
        const slot = (i) => (i < ring.length ? ring[i] : [(i - ring.length) % 3, 3 + Math.floor((i - ring.length) / 3)]);
        this.ceo = { ...at([1, 1]), ceo: true, color: '#ca8a04' };
        this.server = { ...at([0, 0]), server: true, color: '#06b6d4' };
        this.rooms = this.divisions.map((d, i) => ({ div: d, ...at(slot(i)), color: colorOf(d) }));
      }
      this.roomById = new Map(this.rooms.map((r) => [r.div.id, r]));
      this._applyBounds();
    }

    // Batas gedung (pelat lantai) yang sedang tampil, papan reklame, dan taman di sekitarnya.
    _applyBounds() {
      const all = this._visible();
      let x0, y0, x1, y1;
      if (this.view === 'floor') {
        // Semua lantai, termasuk Atap, memakai pelat 3x3 yang sama supaya terasa satu gedung.
        x0 = -1.5; y0 = -1.5;
        x1 = 3 * RW + 2 * GAP + 1.5;
        y1 = 3 * RD + 2 * GAP + 1.5;
      } else {
        x0 = Math.min(...all.map((r) => r.ox)) - 1.5;
        y0 = Math.min(...all.map((r) => r.oy)) - 1.5;
        x1 = Math.max(...all.map((r) => r.ox + RW)) + 1.5;
        y1 = Math.max(...all.map((r) => r.oy + RD)) + 1.5;
      }
      this.building = { x0, y0, x1, y1 };
      const bw = Math.min(14, Math.max(9, (x1 - x0) * 0.42));
      this.billboard = { x: (x0 + x1) / 2 - bw / 2, y: y0 - 4.5, w: bw, z: WALL_H + 52, h: 118 };
      // Mode per lantai: papan reklame berdiri di sisi kiri gedung dan menghadap ke kanan.
      if (this.view === 'floor') {
        // Lebih besar 10% dari papan reklame klasik, dan menjulang di atas dinding gedung (puncak rangka 36 di atas dinding).
        const bw2 = bw * 1.1, bh2 = 118 * 1.1;
        this.billboard = { orient: 'x', x: x0 - 4.5, y: (y0 + y1) / 2 - bw2 / 2, w: bw2, z: FLOOR_WALL + 36 - 8 - bh2, h: bh2 };
      }
      this._makeGarden();
    }

    // Ruang yang tampil sekarang: semua (klasik), atau satu lantai (per lantai).
    _visible() {
      if (this.view !== 'floor') return [this.ceo, this.server, ...this.rooms];
      if (this.floor === ROOF) return [this.ceo, this.server];
      return this.rooms.filter((r) => r.floor === this.floor);
    }

    // Lantai bernomor 2 ke atas dan Atap tidak punya taman maupun papan reklame.
    _grounded() {
      return this.view !== 'floor' || this.floor === 1;
    }

    setView(mode) {
      const next = mode === 'floor' ? 'floor' : 'classic';
      if (next === this.view) return;
      this.view = next;
      this.slide = null;
      this._layout();
      this.userMoved = false;
      this.fit();
      this._emitFloor();
    }

    // f: nomor lantai (1..floorCount) atau 'atap'. Mengembalikan true bila lantai berpindah.
    setFloor(f) {
      if (this.view !== 'floor') return false;
      if (f !== ROOF) {
        f = Math.round(Number(f));
        if (!(f >= 1)) return false;
        f = Math.min(f, this.floorCount);
      }
      if (f === this.floor) return false;
      const dir = floorRank(f) > floorRank(this.floor) ? -1 : 1; // naik: lantai baru masuk dari atas
      this.floor = f;
      this._applyBounds();
      this.userMoved = false;
      this.fit();
      if (!REDUCED_MOTION) this.slide = { t0: this.t, dir };
      this._lift = { t0: this.t, dir };
      this._emitFloor();
      return true;
    }

    // Nama lantai dari pengguna ({"2": {name}}); kosong = tidak ditampilkan.
    setFloors(f) {
      this.floorNames = f || {};
    }

    _emitFloor() {
      if (this.opts.onFloorChange) this.opts.onFloorChange({ view: this.view, floor: this.floor, count: this.floorCount || 1 });
    }

    // Pindah lantai bila ruang tujuan tidak ada di lantai yang sedang tampil.
    _showRoom(room) {
      if (this.view === 'floor') this.setFloor(room.floor);
    }

    _makeGarden() {
      const { x0, y0, x1, y1 } = this.building;
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      const trees = [];
      const midY = (y0 + y1) / 2;
      for (let i = 0; i < 90 && trees.length < 46; i++) {
        const x = x0 - 14 + rnd() * (x1 - x0 + 28);
        const y = y0 - 14 + rnd() * (y1 - y0 + 28);
        const inside = x > x0 - 3 && x < x1 + 3 && y > y0 - 3 && y < y1 + 3;
        const onPath = x > x1 && Math.abs(y - midY) < 2.2;
        if (inside || onPath) continue;
        if (trees.some((t) => Math.hypot(t.x - x, t.y - y) < 2.2)) continue;
        trees.push({ x, y, s: 0.75 + rnd() * 0.5, kind: rnd() < 0.3 ? 'bush' : 'tree', tone: rnd() });
      }
      const flowers = [];
      for (let i = 0; i < 60; i++) {
        const x = x0 - 10 + rnd() * (x1 - x0 + 20);
        const y = y0 - 10 + rnd() * (y1 - y0 + 20);
        if (x > x0 - 1 && x < x1 + 1 && y > y0 - 1 && y < y1 + 1) continue;
        flowers.push({ x, y, c: ['#fde047', '#f9a8d4', '#ffffff', '#fca5a5'][i % 4] });
      }
      this.garden = { trees, flowers };
    }

    _detectTransition(prev, job) {
      const room = this.roomById.get(job.divisionId);
      if (!room) return;
      // Kotak masuk → Ideator mengambil berkas.
      if (prev.stageIndex === 0 && prev.status === 'queued' && job.stageIndex === 0 && job.status === 'running') {
        const st = STATIONS[0];
        this._queueAnim(room, 0, job.id, [st.seat, INBOX.hand, st.hand, st.seat], { carryFrom: 1, revealAfter: 1 });
        return;
      }
      if (job.stageIndex > prev.stageIndex) {
        const from = Math.min(prev.stageIndex, STATIONS.length - 1);
        const st = STATIONS[from];
        const done = job.stageIndex >= STATIONS.length;
        // Lolos QC dan divisi memakai sosmed → berkas dibawa ke meja Manajer Sosmed, bukan ke rak.
        const toSocial = done && onDesk(job);
        const target = toSocial ? SOCIAL.hand : done ? SHELF.hand : STATIONS[job.stageIndex].hand;
        this._queueAnim(room, from, job.id, [st.seat, HUB, target, HUB, st.seat], {
          carryFrom: 0,
          revealAfter: 1,
          confetti: done && !toSocial,
        });
        return;
      }
      // Sudah tayang → Manajer Sosmed membawa berkas ke rak.
      const pubNow = job.publish ? job.publish.status : null;
      if (job.status === 'done' && !['published', 'partial'].includes(prev.pub) && ['published', 'partial'].includes(pubNow)) {
        this._queueAnim(room, SOCIAL_IDX, job.id, [SOCIAL.seat, SHELF.hand, SOCIAL.seat], { carryFrom: 0, revealAfter: 0, confetti: true });
      }
    }

    _queueAnim(room, stationIdx, jobId, pts, o) {
      // Animasi lama untuk berkas yang sama tidak relevan lagi.
      for (const [k, list] of this.anims) {
        list.forEach((a, i) => {
          if (a.jobId === jobId) a.revealed = true;
          if (a.jobId === jobId && i > 0) a.drop = true;
        });
        this.anims.set(k, list.filter((a) => !a.drop));
      }
      const key = `${room.div.id}:${stationIdx}`;
      const legs = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        if (d < 0.05) continue;
        legs.push({ a, b, d, carry: i >= (o.carryFrom ?? 0) && i <= o.revealAfter });
      }
      const list = this.anims.get(key) || [];
      list.push({ room, jobId, legs, leg: 0, prog: 0, revealAfter: Math.min(o.revealAfter, legs.length - 1), confetti: o.confetti, revealed: false });
      this.anims.set(key, list);
    }

    // ---------- update ----------
    _update(dt) {
      for (const [key, list] of this.anims) {
        const a = list[0];
        if (!a) {
          this.anims.delete(key);
          continue;
        }
        const leg = a.legs[a.leg];
        if (!leg) {
          list.shift();
          continue;
        }
        a.prog += (SPEED * dt) / leg.d;
        if (a.prog >= 1) {
          if (a.leg >= a.revealAfter && !a.revealed) {
            a.revealed = true;
            if (a.confetti) this._confetti(a.room, SHELF.hand);
          }
          a.leg++;
          a.prog = 0;
          if (a.leg >= a.legs.length) list.shift();
        }
      }
      this.memos = this.memos.filter((m) => {
        if (this.t - m.t0 >= m.dur) {
          this.reactions.set(m.key, { text: m.reply, until: this.t + 3.5 });
          return false;
        }
        return true;
      });
      for (const p of this.particles) {
        p.life -= dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += (p.g || 0) * dt;
      }
      this.particles = this.particles.filter((p) => p.life > 0);
    }

    _confetti(room, at) {
      const c = P(room.ox + at.x, room.oy + at.y, 40);
      const colors = ['#f43f5e', '#f59e0b', '#10b981', '#3b82f6', '#a855f7', '#facc15'];
      for (let i = 0; i < 40; i++) {
        this.particles.push({ x: c.x, y: c.y, vx: (Math.random() - 0.5) * 140, vy: -60 - Math.random() * 110, g: 180, life: 1.4 + Math.random(), max: 2.4, color: colors[i % colors.length], kind: 'rect' });
      }
    }

    _staffState(room, si) {
      const key = `${room.div.id}:${si}`;
      const a = (this.anims.get(key) || [])[0];
      if (a && a.legs[a.leg]) {
        const leg = a.legs[a.leg];
        const t = Math.min(1, a.prog);
        return { x: leg.a.x + (leg.b.x - leg.a.x) * t, y: leg.a.y + (leg.b.y - leg.a.y) * t, walking: true, carry: leg.carry, dir: leg.b, from: leg.a, anim: a };
      }
      const st = stationAt(si);
      return { x: st.seat.x, y: st.seat.y, walking: false };
    }

    _hiddenTokens() {
      const hidden = new Set();
      for (const list of this.anims.values()) for (const a of list) if (!a.revealed) hidden.add(a.jobId);
      return hidden;
    }

    // ---------- gambar ----------
    _resize() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const r = this.cv.getBoundingClientRect();
      this.w = Math.max(1, r.width);
      this.h = Math.max(1, r.height);
      this.dpr = dpr;
      this.cv.width = Math.round(this.w * dpr);
      this.cv.height = Math.round(this.h * dpr);
      if (!this.userMoved) this.fit();
      else this._clampCam();
    }

    _bounds(rooms) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const r of rooms) {
        for (const [x, y, z] of [[r.ox - 0.3, r.oy - 0.3, WALL_H + 50], [r.ox + (r.w || RW), r.oy - 0.3, WALL_H + 50], [r.ox - 0.3, r.oy + RD, WALL_H + 50], [r.ox + (r.w || RW), r.oy + RD, 0]]) {
          const p = P(x, y, z);
          minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
          minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
        }
      }
      return { minX, minY, maxX, maxY };
    }

    // Batas seluruh gedung (atau satu lantai) + sedikit taman di sekelilingnya, dalam koordinat dunia.
    _wholeBounds() {
      const { x0, y0, x1, y1 } = this.building;
      const bb = this.billboard;
      const top = this.view === 'floor' ? FLOOR_WALL + 14 : WALL_H + 60;
      const pts = [P(x0 - 3, y0 - 3, top), P(x1 + 3, y0 - 3, top), P(x0 - 3, y1 + 3, 0), P(x1 + 3, y1 + 3, 0)];
      if (this._grounded()) {
        const along = bb.orient === 'x' ? P(bb.x, bb.y + bb.w, bb.z + bb.h + 16) : P(bb.x + bb.w, bb.y, bb.z + bb.h + 16);
        pts.push(P(bb.x, bb.y, bb.z + bb.h + 16), along);
      }
      return { minX: Math.min(...pts.map((p) => p.x)), maxX: Math.max(...pts.map((p) => p.x)), minY: Math.min(...pts.map((p) => p.y)), maxY: Math.max(...pts.map((p) => p.y)) };
    }

    // Lebar yang disisihkan untuk panel lift di kanan (mode per lantai).
    _inset() {
      return this.view === 'floor' ? 58 : 0;
    }

    // Zoom yang membuat seluruh area muat di layar.
    _fitZoom(b) {
      return Math.min(1.6, Math.min((this.w - 40 - this._inset()) / (b.maxX - b.minX), (this.h - 40) / (b.maxY - b.minY)));
    }

    // Mode per lantai: zoom tidak boleh lebih kecil dari ukuran lantai penuh, dan kamera tidak boleh keluar
    // dari lantai. Selama lantai muat penuh di layar, kamera terkunci di tengah (tidak bisa digeser).
    _clampCam() {
      if (this.view !== 'floor' || !this.building || !this.w) return;
      const b = this._wholeBounds();
      const cam = this.cam;
      cam.zoom = Math.min(3, Math.max(this._fitZoom(b), cam.zoom));
      const z = cam.zoom;
      const inset = this._inset();
      const halfW = this.w / (2 * z);
      const halfH = this.h / (2 * z);
      const loX = b.minX + halfW;
      const hiX = b.maxX - halfW + inset / z;
      cam.x = loX > hiX ? (b.minX + b.maxX) / 2 + inset / (2 * z) : Math.min(hiX, Math.max(loX, cam.x));
      const loY = b.minY + halfH;
      const hiY = b.maxY - halfH;
      cam.y = loY > hiY ? (b.minY + b.maxY) / 2 : Math.min(hiY, Math.max(loY, cam.y));
    }

    // Pelat lantai saja (tanpa dinding gedung, taman, papan reklame), dalam koordinat dunia.
    _floorBounds() {
      const { x0, y0, x1, y1 } = this.building;
      const pts = [P(x0, y0, 0), P(x1, y0, 0), P(x0, y1, 0), P(x1, y1, -14)];
      return { minX: Math.min(...pts.map((p) => p.x)), maxX: Math.max(...pts.map((p) => p.x)), minY: Math.min(...pts.map((p) => p.y)), maxY: Math.max(...pts.map((p) => p.y)) };
    }

    // Tampilan awal mode per lantai: pelat lantai memenuhi tinggi layar. Di layar potret (HP) lebarnya
    // boleh melewati tepi dan menimpa sedikit tombol; geser atau cubit untuk melihat sisanya.
    // Di layar lanskap lantai tetap muat penuh, dihitung dari pelat lantai saja.
    _fitFloor() {
      const b = this._floorBounds();
      const pad = 12;
      const zh = (this.h - pad * 2) / (b.maxY - b.minY);
      const zw = (this.w - pad * 2) / (b.maxX - b.minX);
      const zoom = Math.min(1.6, this.h > this.w ? zh : Math.min(zh, zw));
      this.cam = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, zoom };
      this._clampCam();
    }

    fit(rooms) {
      let b;
      if (!rooms && this.building && this.view === 'floor') return this._fitFloor();
      if (!rooms && this.building) {
        b = this._wholeBounds();
      } else {
        rooms = rooms || [];
        if (!rooms.length) {
          this.cam = { x: 0, y: 0, zoom: 1 };
          return;
        }
        b = this._bounds(rooms);
      }
      const bw = b.maxX - b.minX;
      const bh = b.maxY - b.minY;
      // Mode klasik tidak boleh lebih kecil dari 0,3; mode per lantai mengikuti ukuran lantai (muat di HP).
      const inset = this._inset();
      const minZoom = this.view === 'floor' ? 0.05 : 0.3;
      const zoom = Math.max(minZoom, Math.min(1.6, Math.min((this.w - 40 - inset) / bw, (this.h - 40) / bh)));
      this.cam = { x: (b.minX + b.maxX) / 2 + inset / (2 * zoom), y: (b.minY + b.maxY) / 2, zoom };
      this._clampCam();
    }

    focusCeo() {
      if (!this.ceo) return;
      this._showRoom(this.ceo);
      this.userMoved = true;
      this.fit([this.ceo]);
    }

    focusServer() {
      if (!this.server) return;
      this._showRoom(this.server);
      this.userMoved = true;
      this.fit([this.server]);
    }

    focusDivision(id) {
      const r = this.roomById && this.roomById.get(id);
      if (!r) return;
      this._showRoom(r);
      this.userMoved = true;
      this.fit([r]);
    }

    resetView() {
      this.userMoved = false;
      this.fit();
    }

    toScreen(px, py) {
      return { x: (px - this.cam.x) * this.cam.zoom + this.w / 2, y: (py - this.cam.y) * this.cam.zoom + this.h / 2 };
    }
    toWorld(sx, sy) {
      return { x: (sx - this.w / 2) / this.cam.zoom + this.cam.x, y: (sy - this.h / 2) / this.cam.zoom + this.cam.y };
    }

    poly(pts, fill, stroke) {
      const c = this.ctx;
      c.beginPath();
      c.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) c.lineTo(pts[i].x, pts[i].y);
      c.closePath();
      if (fill) {
        c.fillStyle = fill;
        c.fill();
      }
      if (stroke) {
        c.strokeStyle = stroke;
        c.lineWidth = 1;
        c.stroke();
      }
    }

    box(x, y, z, w, d, h, color, o = {}) {
      const top = z + h;
      this.poly([P(x, y + d, top), P(x + w, y + d, top), P(x + w, y + d, z), P(x, y + d, z)], o.faceY || shade(color, -0.12), o.stroke);
      this.poly([P(x + w, y, top), P(x + w, y + d, top), P(x + w, y + d, z), P(x + w, y, z)], o.faceX || shade(color, -0.28), o.stroke);
      this.poly([P(x, y, top), P(x + w, y, top), P(x + w, y + d, top), P(x, y + d, top)], o.top || shade(color, 0.12), o.stroke);
    }

    // Geser masuk saat pindah lantai: kamera digeser sementara, lalu dikembalikan.
    _draw() {
      let off = 0;
      if (this.slide) {
        const k = (this.t - this.slide.t0) / SLIDE_SECS;
        if (k >= 1) this.slide = null;
        else off = Math.pow(1 - k, 3) * this.slide.dir * this.h * 0.4;
      }
      const camY = this.cam.y;
      this.cam.y -= off / this.cam.zoom;
      try {
        this._drawScene();
      } finally {
        this.cam.y = camY;
      }
    }

    _drawScene() {
      const c = this.ctx;
      const { dpr, w, h } = this;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      // Lapangan rumput (lantai dasar dan mode klasik); lantai atas dan Atap berlatar polos.
      if (this._grounded()) {
        c.fillStyle = '#6dbb4c';
        c.fillRect(0, 0, w, h);
      } else {
        this._drawSky();
      }

      this.hits = [];
      const overlays = [];
      if (!this.rooms) this._layout();

      const z = this.cam.zoom;
      c.setTransform(dpr * z, 0, 0, dpr * z, dpr * (w / 2 - this.cam.x * z), dpr * (h / 2 - this.cam.y * z));
      this._drawGround();

      const hidden = this._hiddenTokens();
      const jobsByDiv = new Map();
      for (const j of this.jobs) {
        if (!jobsByDiv.has(j.divisionId)) jobsByDiv.set(j.divisionId, []);
        jobsByDiv.get(j.divisionId).push(j);
      }

      const order = this._visible().sort((a, b) => a.ox + a.oy - (b.ox + b.oy));
      for (const room of order) {
        if (room.ceo) this._drawCeoRoom(room, overlays);
        else if (room.server) this._drawServerRoom(room, overlays);
        else this._drawRoom(room, jobsByDiv.get(room.div.id) || [], hidden, overlays);
      }
      if (this._grounded()) this._drawTrees(false);

      // Partikel
      for (const p of this.particles) {
        const a = Math.max(0, Math.min(1, p.life / (p.max || 1)));
        c.globalAlpha = a;
        if (p.kind === 'rect') {
          c.fillStyle = p.color;
          c.fillRect(p.x - 2, p.y - 3, 4, 6);
        } else {
          c.font = `${p.size || 12}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
          c.textAlign = 'center';
          c.fillText(p.text, p.x, p.y);
        }
        c.globalAlpha = 1;
      }

      // Memo terbang
      for (const m of this.memos) {
        const k = Math.min(1, (this.t - m.t0) / m.dur);
        const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        const x = m.from.x + (m.to.x - m.from.x) * e;
        const y = m.from.y + (m.to.y - m.from.y) * e - Math.sin(Math.PI * k) * 90;
        c.font = '18px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
        c.textAlign = 'center';
        c.fillText('📨', x, y);
      }

      // Lapisan layar (label, gelembung)
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (const fn of this._pendingTags || []) overlays.push({ prio: 1, draw: fn });
      this._pendingTags = [];
      overlays.sort((a, b) => (a.prio || 0) - (b.prio || 0));
      for (const o of overlays) o.draw();
      // Keadaan kosong: lantai bernomor tanpa divisi.
      if (this.view === 'floor' && this.floor !== ROOF && !order.length) {
        c.fillStyle = '#334155';
        c.font = '600 15px system-ui, sans-serif';
        c.textAlign = 'center';
        c.fillText(`Lantai ${this.floor} belum berisi divisi.`, w / 2, h / 2);
        c.textAlign = 'start';
      }
    }

    // Langit biru dengan awan yang melayang pelan (lantai di atas lantai dasar). Makin tinggi, makin pekat.
    _drawSky() {
      const c = this.ctx;
      const { w, h } = this;
      const k = this.floor === ROOF ? 1 : Math.min(1, (this.floor - 1) / Math.max(2, this.floorCount || 2));
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, mix('#6fbcf0', '#2d86dc', k));
      g.addColorStop(1, mix('#d5ecfb', '#9fd0f5', k));
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      if (!this._clouds) {
        let seed = 11;
        const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
        // Posisi awal, ketinggian (pecahan layar), skala, kecepatan (px/dtk)
        this._clouds = Array.from({ length: 7 }, () => ({ p: rnd(), y: 0.06 + rnd() * 0.5, s: 0.7 + rnd() * 0.9, v: 4 + rnd() * 7 }));
      }
      const t = REDUCED_MOTION ? 0 : this.t;
      c.fillStyle = 'rgba(255,255,255,.9)';
      for (const cl of this._clouds) {
        const span = w + 360 * cl.s;
        const x = ((cl.p * span + t * cl.v) % span) - 180 * cl.s;
        const y = cl.y * h;
        const s = cl.s;
        c.beginPath();
        c.arc(x, y, 22 * s, 0, Math.PI * 2);
        c.arc(x + 26 * s, y - 12 * s, 28 * s, 0, Math.PI * 2);
        c.arc(x + 58 * s, y - 4 * s, 24 * s, 0, Math.PI * 2);
        c.arc(x + 84 * s, y + 4 * s, 18 * s, 0, Math.PI * 2);
        c.rect(x, y + 2 * s, 84 * s, 20 * s);
        c.fill();
      }
    }

    // Lantai atas dan Atap: pelat tebal, dinding beton, monitor di dinding, dan lift. Tanpa taman.
    _drawPlate() {
      const c = this.ctx;
      const { x0, y0, x1, y1 } = this.building;
      const GH = FLOOR_WALL;
      const T = 0.7;
      this.box(x0, y0, -34, x1 - x0, y1 - y0, 34, '#8a95a5', { top: '#d6dde6', faceX: '#6b7686', faceY: '#97a2b2' });
      this._drawRightWall();
      this._drawLeftWall();
      this._drawSlotTraces();
    }

    // Dinding beton kanan (bidang y = y0): monitor analitik lantai dan lift. Muka dalamnya tepat di batas pelat.
    _drawRightWall() {
      const c = this.ctx;
      const { x0, y0, x1 } = this.building;
      const T = 0.7;
      this.box(x0, y0 - T, 0, x1 - x0, T, FLOOR_WALL, '#b9c1cc', { top: '#dde2e8', faceY: '#b9c1cc', faceX: '#a2abb8' });
      c.strokeStyle = 'rgba(15,23,42,.10)';
      c.lineWidth = 1;
      c.beginPath();
      for (let x = x0 + 4; x < x1 - 0.1; x += 4) {
        const a = P(x, y0, 0), b = P(x, y0, FLOOR_WALL);
        c.moveTo(a.x, a.y); c.lineTo(b.x, b.y);
      }
      c.stroke();
      if (this.floor !== ROOF) this._drawAnalyticsDisplay();
      this._drawLift();
    }

    // Dinding beton kiri (bidang x = x0): monitor nama perusahaan. Hanya lantai 2 ke atas dan Atap;
    // di lantai dasar sisi kiri berupa kaca dengan papan reklame di belakangnya.
    _drawLeftWall() {
      const c = this.ctx;
      const { x0, y0, y1 } = this.building;
      const T = 0.7;
      this.box(x0 - T, y0 - T, 0, T, y1 - y0 + T, FLOOR_WALL, '#a9b2bf', { top: '#dde2e8', faceX: '#a9b2bf', faceY: '#9099a6' });
      c.strokeStyle = 'rgba(15,23,42,.10)';
      c.lineWidth = 1;
      c.beginPath();
      for (let y = y0 + 4; y < y1 - 0.1; y += 4) {
        const a = P(x0, y, 0), b = P(x0, y, FLOOR_WALL);
        c.moveTo(a.x, a.y); c.lineTo(b.x, b.y);
      }
      c.stroke();
      this._drawCompanyDisplay();
    }

    // Layar LED nama perusahaan di dinding kiri, tampilannya sama dengan papan reklame lantai dasar
    // (ON AIR, teks berjalan, titik LED) tetapi lebih lebar dan menjulang hampir setinggi dinding.
    _drawCompanyDisplay() {
      const { y0, y1, x0 } = this.building;
      const TOP_GAP = 20; // jarak layar dari puncak dinding
      const H = 216;
      const wt = Math.min(22, Math.floor(y1 - y0) - 4);
      const zTop = FLOOR_WALL - TOP_GAP;
      this._planeX(x0, (y0 + y1) / 2 + wt / 2, zTop, wt, H, (g, W, Hh) => {
        this._companyFace(g, W, Hh);
        // Bingkai gelap di tepi layar
        g.strokeStyle = '#0b1220';
        g.lineWidth = 6;
        g.strokeRect(3, 3, W - 6, Hh - 6);
      });
    }

    // Data papan views satu lantai: total, views per sosmed yang terhubung di lantai ini, dan views tiap divisi.
    // Nilai per sosmed bernilai undefined bila belum ada statistik sama sekali (bedanya dengan 0 views).
    _floorLed(rooms) {
      const plats = (this.social && this.social.platforms) || [];
      const meta = (id) => {
        const p = plats.find((x) => x.id === id) || {};
        return { id, name: p.name || id, led: p.led || PLATFORM_LED[id] || '#e2e8f0' };
      };
      const order = plats.length ? plats.map((p) => p.id) : Object.keys(PLATFORM_LED);
      const connected = order.filter((id) => rooms.some((r) => ((r.div.social || {}).accounts || {})[id] && r.div.social.accounts[id].connected));
      const rows = rooms.map((r) => {
        const js = this.jobs.filter((j) => j.divisionId === r.div.id);
        return { name: r.div.name || '', color: r.color, total: js.reduce((a, j) => a + viewsOf(j), 0), per: platformViews(js) };
      });
      const perTotal = {};
      for (const id of connected) perTotal[id] = rows.some((d) => d.per[id] !== undefined) ? rows.reduce((a, d) => a + (d.per[id] || 0), 0) : undefined;
      return { rows, total: rows.reduce((a, d) => a + d.total, 0), connected: connected.map(meta), perTotal };
    }

    // Monitor analitik di dinding kanan, gaya LED yang sama dengan papan nama perusahaan: kiri total views
    // lantai (dan nama lantai bila diisi), kanan daftar divisi di lantai itu dengan views masing-masing.
    // Bila divisi di lantai ini menghubungkan lebih dari satu sosmed, kiri dan kanan bergantian tiap
    // CAROUSEL_SECONDS detik: total semua sosmed, lalu tiap sosmed dengan warna angkanya sendiri.
    _drawAnalyticsDisplay() {
      const { x0, y0 } = this.building;
      const rooms = this.rooms.filter((r) => r.floor === this.floor).sort((a, b) => a.slot - b.slot);
      const led = this._floorLed(rooms);
      const { rows, total, connected, perTotal } = led;
      const multi = connected.length > 1;
      const carousel = multi && !REDUCED_MOTION;
      const f = this.floorNames[this.floor];
      const name = f && f.name ? f.name : '';
      const co = (this.settings && this.settings.company) || {};
      const col = /^#[0-9a-f]{6}$/i.test(co.color || '') ? co.color : '#22d3ee';
      const t = this.t;
      // Hitungan carousel dimulai dari "Total" setiap kali pindah lantai.
      if (this._ledFloor !== this.floor) {
        this._ledFloor = this.floor;
        this._ledT0 = t;
      }
      const slides = carousel ? [{ id: 'total' }, ...connected] : [{ id: 'total' }];
      const since = Math.max(0, t - this._ledT0);
      const slide = slides[carousel ? Math.floor(since / CAROUSEL_SECONDS) % slides.length : 0];
      const phase = since % CAROUSEL_SECONDS;
      const fade = carousel ? Math.max(0, Math.min(1, phase / 0.3, (CAROUSEL_SECONDS - phase) / 0.3)) : 1;
      const isTotal = slide.id === 'total';
      // Total memakai warna netral bila ada beberapa sosmed, karena warna perusahaan bisa mirip warna sosmed.
      const ink = isTotal ? (multi ? LED_TOTAL : col) : slide.led;
      const value = isTotal ? total : perTotal[slide.id];
      const hasValue = value !== undefined;
      const wt = 17;
      this._plane(x0 + 9, y0, FLOOR_WALL - 20, wt, 216, (g, W, H) => {
        const TOP = 14, BOT = 22;
        // Latar layar
        const bg = g.createLinearGradient(0, 0, 0, H);
        bg.addColorStop(0, '#020617');
        bg.addColorStop(1, shade(col, -0.82));
        g.fillStyle = bg;
        g.fillRect(0, 0, W, H);
        // Garis atas: nomor lantai dan jam
        g.fillStyle = shade(col, -0.6);
        g.fillRect(0, 0, W, TOP);
        g.font = '700 8px system-ui, sans-serif';
        g.textAlign = 'left';
        g.fillStyle = '#e2e8f0';
        g.fillText(this.floor === ROOF ? 'ATAP' : `LANTAI ${this.floor}`, 10, 10);
        g.textAlign = 'right';
        g.fillText(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }), W - 8, 10);
        // Kiri: angka besar giliran ini
        const split = Math.round(W * 0.38);
        const mid = TOP + (H - TOP - BOT) / 2;
        g.fillStyle = shade(col, -0.45);
        g.fillRect(split, TOP + 14, 2, H - TOP - BOT - 28);
        g.save();
        g.globalAlpha = fade;
        g.textAlign = 'center';
        const cx = split / 2;
        if (name) {
          g.font = '700 16px system-ui, sans-serif';
          g.fillStyle = shade(col, 0.5);
          let nm = name;
          while (nm.length > 3 && g.measureText(nm).width > split - 24) nm = nm.slice(0, -1);
          g.fillText(nm === name ? nm : `${nm}...`, cx, mid - 40);
        }
        let fs = 60;
        if (hasValue) {
          const num = value ? fmtViews(value) : '0';
          g.font = `800 ${fs}px system-ui, sans-serif`;
          while (fs > 20 && g.measureText(num).width > split - 24) {
            fs -= 2;
            g.font = `800 ${fs}px system-ui, sans-serif`;
          }
          g.shadowColor = ink;
          g.shadowBlur = value ? 12 + Math.sin(t * 2) * 5 : 0;
          const tg = g.createLinearGradient(0, mid - fs, 0, mid + 6);
          tg.addColorStop(0, value ? shade(ink, 0.45) : '#64748b');
          tg.addColorStop(1, value ? ink : '#475569');
          g.fillStyle = tg;
          g.fillText(num, cx, mid + fs * 0.3);
          g.shadowBlur = 0;
        } else {
          g.font = '700 15px system-ui, sans-serif';
          g.fillStyle = '#64748b';
          g.fillText('belum ada statistik', cx, mid + 5);
        }
        // Label di bawah angka: selalu menyebut sosmednya, jadi warna bukan satu-satunya pembeda.
        const ly = mid + 60 * 0.3 + 22;
        g.font = '700 12px system-ui, sans-serif';
        g.fillStyle = isTotal ? '#94a3b8' : ink;
        g.fillText(isTotal ? (multi ? 'total views semua sosmed' : 'total views lantai ini') : `views ${slide.name}`, cx, ly);
        g.restore();
        if (carousel) {
          // Penanda giliran: satu garis per giliran, yang aktif menyala dengan warna gilirannya.
          const bw = 16, gap = 5;
          const sx = cx - (slides.length * bw + (slides.length - 1) * gap) / 2;
          slides.forEach((s, i) => {
            g.fillStyle = s === slide ? (s.id === 'total' ? LED_TOTAL : s.led) : '#334155';
            g.fillRect(sx + i * (bw + gap), ly + 12, bw, 3);
          });
        } else if (multi) {
          // Gerak dikurangi: tidak berganti, rincian per sosmed tampil diam di bawah total.
          g.font = '600 11px system-ui, sans-serif';
          g.textAlign = 'center';
          connected.forEach((p, i) => {
            const v = perTotal[p.id];
            g.fillStyle = p.led;
            g.fillText(`${p.name} ${v === undefined ? '-' : fmtViews(v)}`, cx, ly + 16 + i * 13);
          });
        }
        // Kanan: daftar divisi
        const lx = split + 20, rx = W - 22;
        g.save();
        g.globalAlpha = fade;
        g.textAlign = 'left';
        if (!rows.length) {
          g.font = '600 14px system-ui, sans-serif';
          g.fillStyle = '#64748b';
          g.fillText('Belum ada divisi di lantai ini.', lx, mid + 5);
        } else {
          const areaH = H - TOP - BOT - 16;
          const rowH = Math.min(30, areaH / rows.length);
          const rf = Math.max(9, Math.min(15, Math.round(rowH * 0.6)));
          const y00 = TOP + 8 + (areaH - rowH * rows.length) / 2;
          rows.forEach((d, i) => {
            const y = y00 + i * rowH + rowH / 2;
            const v = isTotal ? d.total : d.per[slide.id];
            g.fillStyle = d.color;
            g.fillRect(lx, y - 4, 8, 8);
            g.font = `700 ${rf}px system-ui, sans-serif`;
            g.textAlign = 'right';
            g.fillStyle = v ? (isTotal && !multi ? shade(col, 0.6) : ink) : '#64748b';
            const val = v === undefined ? '-' : v ? fmtViews(v) : '0';
            g.fillText(val, rx, y + rf * 0.35);
            const room = rx - lx - 20 - g.measureText(val).width - 10;
            g.textAlign = 'left';
            g.font = `600 ${rf}px system-ui, sans-serif`;
            g.fillStyle = '#cbd5e1';
            let nm = d.name;
            while (nm.length > 3 && g.measureText(nm).width > room) nm = nm.slice(0, -1);
            g.fillText(nm === d.name ? nm : `${nm}...`, lx + 16, y + rf * 0.35);
            if (i < rows.length - 1) {
              g.fillStyle = shade(col, -0.7);
              g.fillRect(lx, y + rowH / 2 - 0.5, rx - lx, 1);
            }
          });
        }
        g.restore();
        // Teks berjalan di bawah: semua angka sekaligus, tiap sosmed dengan warnanya sendiri.
        const sep = '     •     ';
        const base = shade(col, 0.5);
        const pieces = [];
        if (name) pieces.push([name + sep, base]);
        pieces.push([`${rows.length} divisi${sep}`, base]);
        if (multi) {
          pieces.push([`${total ? fmtViews(total) : '0'} total${sep}`, LED_TOTAL]);
          for (const p of connected) pieces.push([`${p.name} ${perTotal[p.id] === undefined ? '-' : fmtViews(perTotal[p.id])}${sep}`, p.led]);
        } else pieces.push([`${total ? fmtViews(total) : '0'} total views${sep}`, base]);
        g.font = '600 12px system-ui, sans-serif';
        const widths = pieces.map(([s]) => g.measureText(s).width);
        const tw = widths.reduce((a, b) => a + b, 0);
        g.save();
        g.beginPath();
        g.rect(0, H - BOT, W, BOT);
        g.clip();
        g.fillStyle = 'rgba(0,0,0,.45)';
        g.fillRect(0, H - BOT, W, BOT);
        g.textAlign = 'left';
        const off = REDUCED_MOTION ? 0 : (t * 40) % tw;
        for (let x = -off; x < W; x += tw) {
          let px = x;
          pieces.forEach(([s, c], i) => {
            g.fillStyle = c;
            g.fillText(s, px, H - 7);
            px += widths[i];
          });
        }
        g.restore();
        // Titik LED dan bingkai
        g.fillStyle = this._ledPattern();
        g.fillRect(0, 0, W, H);
        g.strokeStyle = '#0b1220';
        g.lineWidth = 6;
        g.strokeRect(3, 3, W - 6, H - 6);
      });
    }

    // Lift di dinding kanan: indikator digital di atas pintu. Pintu membuka tak lama setelah lantai berganti
    // dan sesekali sendiri; selama berpindah, indikator menunjukkan arah.
    _drawLift() {
      const { x1, y0 } = this.building;
      const t = this.t;
      const wt = 2.5;
      const lx = x1 - 3.25;
      const travelling = !REDUCED_MOTION && this._lift && t - this._lift.t0 < 1.0;
      const ta = this._lift ? this._lift.t0 + 1.0 : 0;
      const p = (((t - ta) % 14) + 14) % 14;
      const open = REDUCED_MOTION || travelling ? 0 : p < 0.6 ? p / 0.6 : p < 2.6 ? 1 : p < 3.2 ? 1 - (p - 2.6) / 0.6 : 0;
      this._plane(lx - 0.35, y0, 124, wt + 0.7, 124, (g, W, H) => {
        g.fillStyle = '#566170';
        g.fillRect(0, 0, W, H);
        const ix = 8, iy = 8, iw = W - 16, ih = H - iy;
        const car = g.createLinearGradient(0, iy, 0, H);
        car.addColorStop(0, '#fff1bd');
        car.addColorStop(1, '#d9b45a');
        g.fillStyle = car;
        g.fillRect(ix, iy, iw, ih);
        const half = iw / 2;
        const pw = half * (1 - open);
        g.fillStyle = '#c3cbd5';
        g.fillRect(ix, iy, pw, ih);
        g.fillRect(ix + iw - pw, iy, pw, ih);
        g.fillStyle = '#8b95a3';
        g.fillRect(ix + pw - 1, iy, 1.5, ih);
        g.fillRect(ix + iw - pw - 0.5, iy, 1.5, ih);
        g.fillStyle = '#3b4452';
        g.fillRect(ix, H - 3, iw, 3);
      });
      this._plane(lx, y0, 154, wt, 26, (g, W, H) => {
        g.fillStyle = '#0b0f14';
        g.fillRect(0, 0, W, H);
        g.strokeStyle = '#475569';
        g.strokeRect(0.5, 0.5, W - 1, H - 1);
        // Panel LED: titik merah menyala di atas titik redup. Saat lift berjalan tampil panah arah.
        const cell = 3;
        const txt = travelling ? (this._lift.dir < 0 ? '^' : 'v') : this.floor === ROOF ? 'ATAP' : String(this.floor);
        const tw = pixelTextWidth(txt, cell);
        drawPixelText(g, txt, Math.round((W - tw) / 2), Math.round((H - 7 * cell) / 2), cell);
      });
    }

    // Grid kosong pada lantai bernomor: garis putus-putus dan tulisan di lantai; bisa diklik untuk menambah divisi.
    _drawSlotTraces() {
      const c = this.ctx;
      if (this.view !== 'floor' || this.floor === ROOF) return;
      const taken = new Set(this.rooms.filter((r) => r.floor === this.floor).map((r) => r.slot));
      for (let s = 0; s < 9; s++) {
        if (taken.has(s)) continue;
        const ox = (s % 3) * (RW + GAP);
        const oy = Math.floor(s / 3) * (RD + GAP);
        const q = [P(ox, oy), P(ox + RW, oy), P(ox + RW, oy + RD), P(ox, oy + RD)];
        const hover = this.hoverSlot === `${this.floor}:${s}`;
        c.save();
        c.beginPath();
        c.moveTo(q[0].x, q[0].y);
        for (let i = 1; i < 4; i++) c.lineTo(q[i].x, q[i].y);
        c.closePath();
        if (hover) {
          c.fillStyle = 'rgba(99,102,241,.2)';
          c.fill();
        }
        c.setLineDash([6, 5]);
        c.strokeStyle = hover ? 'rgba(79,70,229,.9)' : 'rgba(71,85,105,.5)';
        c.lineWidth = 1.5;
        c.stroke();
        // Tulisan terbaring di lantai, searah sumbu x.
        const m = P(ox + RW / 2, oy + RD / 2);
        c.translate(m.x, m.y);
        c.transform(1, 0.5, -1, 0.5, 0, 0);
        c.textAlign = 'center';
        c.fillStyle = hover ? '#4338ca' : 'rgba(51,65,85,.85)';
        c.font = '800 26px system-ui, sans-serif';
        c.fillText('Tambah divisi', 0, 0);
        c.fillStyle = hover ? '#4f46e5' : 'rgba(71,85,105,.8)';
        c.font = '600 14px system-ui, sans-serif';
        c.fillText('Klik grid kosong ini', 0, 22);
        c.restore();
        this.hits.push({ poly: q.map((p) => this.toScreen(p.x, p.y)), emptySlot: true, floor: this.floor, slot: s });
      }
    }

    _drawGround() {
      if (!this._grounded()) return this._drawPlate();
      const c = this.ctx;
      const { x0, y0, x1, y1 } = this.building;
      // Petak rumput lebih terang/gelap agar terasa luas
      for (let gx = Math.floor(x0 - 24); gx < x1 + 24; gx += 4) {
        for (let gy = Math.floor(y0 - 24); gy < y1 + 24; gy += 4) {
          if ((Math.floor(gx / 4) + Math.floor(gy / 4)) % 2) this.poly([P(gx, gy), P(gx + 4, gy), P(gx + 4, gy + 4), P(gx, gy + 4)], '#74c254');
        }
      }
      for (const f of this.garden.flowers) {
        const p = P(f.x, f.y);
        c.fillStyle = f.c;
        c.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
      }
      // Jalan setapak ke pintu masuk
      const my = (y0 + y1) / 2;
      this.poly([P(x1, my - 1), P(x1 + 30, my - 1), P(x1 + 30, my + 1), P(x1, my + 1)], '#e7d7b1');
      this.poly([P(x1, my - 1.15), P(x1 + 30, my - 1.15), P(x1 + 30, my - 1), P(x1, my - 1)], '#cdbb8f');
      this._drawTrees(true);
      this._drawBillboard();
      // Pelat lantai gedung
      this.box(x0, y0, -14, x1 - x0, y1 - y0, 14, '#94a3b8', { top: '#d6dde6', faceX: '#7c8a9c', faceY: '#a3b0c0' });
      this._drawSlotTraces();
      // Dinding kaca gedung (sisi belakang)
      const GH = this.view === 'floor' ? FLOOR_WALL : WALL_H + 40;
      const glass = 'rgba(186,230,253,0.45)';
      const fl = this.view === 'floor';
      if (fl) this._drawRightWall(); // sisi kanan mengikuti dinding lantai lain
      else this.poly([P(x0, y0, 0), P(x1, y0, 0), P(x1, y0, GH), P(x0, y0, GH)], glass);
      this.poly([P(x0, y0, 0), P(x0, y1, 0), P(x0, y1, GH), P(x0, y0, GH)], 'rgba(147,197,253,0.4)');
      c.strokeStyle = 'rgba(71,85,105,.55)';
      c.lineWidth = 1.5;
      for (let x = x0; !fl && x <= x1 + 0.01; x += 2) {
        const a = P(x, y0, 0), b = P(x, y0, GH);
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
      }
      for (let y = y0; y <= y1 + 0.01; y += 2) {
        const a = P(x0, y, 0), b = P(x0, y, GH);
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
      }
      for (const zz of [0, GH]) {
        const a = P(x0, y1, zz), b = P(x0, y0, zz), d = P(x1, y0, zz);
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); if (!fl) c.lineTo(d.x, d.y); c.stroke();
      }
      // Keset pintu masuk
      this.poly([P(x1 - 0.8, my - 0.8), P(x1, my - 0.8), P(x1, my + 0.8), P(x1 - 0.8, my + 0.8)], '#7c2d12');
    }

    _drawTrees(behind) {
      const c = this.ctx;
      const { x0, y0 } = this.building;
      for (const t of this.garden.trees) {
        const isBehind = t.x < x0 || t.y < y0;
        if (isBehind !== behind) continue;
        const p = P(t.x, t.y);
        c.fillStyle = 'rgba(0,0,0,.15)';
        c.beginPath();
        c.ellipse(p.x, p.y, 16 * t.s, 8 * t.s, 0, 0, Math.PI * 2);
        c.fill();
        const g1 = t.tone < 0.5 ? '#2f8f3a' : '#3a9d44';
        const g2 = t.tone < 0.5 ? '#3fae4a' : '#56c25c';
        if (t.kind === 'bush') {
          c.fillStyle = g1;
          c.beginPath(); c.arc(p.x - 6 * t.s, p.y - 6 * t.s, 8 * t.s, 0, Math.PI * 2); c.fill();
          c.fillStyle = g2;
          c.beginPath(); c.arc(p.x + 4 * t.s, p.y - 8 * t.s, 9 * t.s, 0, Math.PI * 2); c.fill();
          continue;
        }
        c.fillStyle = '#7c4a24';
        c.fillRect(p.x - 2.5 * t.s, p.y - 22 * t.s, 5 * t.s, 22 * t.s);
        c.fillStyle = g1;
        c.beginPath(); c.arc(p.x, p.y - 34 * t.s, 16 * t.s, 0, Math.PI * 2); c.fill();
        c.fillStyle = g2;
        c.beginPath(); c.arc(p.x - 5 * t.s, p.y - 40 * t.s, 10 * t.s, 0, Math.PI * 2); c.fill();
        c.beginPath(); c.arc(p.x + 7 * t.s, p.y - 31 * t.s, 8 * t.s, 0, Math.PI * 2); c.fill();
      }
    }

    _drawCeoRoom(room, overlays) {
      const c = this.ctx;
      const { ox, oy } = room;
      const CW = room.w || RW; // lebar ruang: 2x1 di Atap, 1x1 di mode klasik
      const t = this.t;
      const W = (x, y, z) => P(ox + x, oy + y, z);
      const rules = (this.rules || []).filter((r) => r.active !== false);
      const dos = rules.filter((r) => r.type === 'do').length;
      const donts = rules.filter((r) => r.type === 'dont').length;

      // Lantai parket + karpet
      for (let x = 0; x < CW; x++) for (let y = 0; y < RD; y++) this.poly([W(x, y), W(x + 1, y), W(x + 1, y + 1), W(x, y + 1)], (x + y) % 2 ? '#c08a52' : '#b57d45');
      this.poly([W(2.2, 2.2), W(7.8, 2.2), W(7.8, 6.6), W(2.2, 6.6)], '#7f1d1d');
      this.poly([W(2.5, 2.5), W(7.5, 2.5), W(7.5, 6.3), W(2.5, 6.3)], null, '#facc15');
      // Dinding
      this.box(ox - 0.25, oy - 0.25, 0, CW + 0.25, 0.25, WALL_H, '#f5efe3', { faceY: '#efe6d3', top: '#a16207' });
      this.box(ox - 0.25, oy, 0, 0.25, RD, WALL_H, '#f5efe3', { faceX: '#e3d6bb', top: '#a16207' });
      this.poly([W(0, 0, 0), W(CW, 0, 0), W(CW, 0, 8), W(0, 0, 8)], '#ca8a04');
      this.poly([W(0, 0, 0), W(0, RD, 0), W(0, RD, 8), W(0, 0, 8)], '#a16207');

      // Papan aturan: hijau (Lakukan) & merah (Jangan)
      const board = (xa, xb, col, n) => {
        this.poly([W(xa, 0.02, 24), W(xb, 0.02, 24), W(xb, 0.02, 78), W(xa, 0.02, 78)], col, '#78350f');
        c.strokeStyle = 'rgba(255,255,255,.85)';
        c.lineWidth = 1.4;
        for (let k = 0; k < Math.min(n, 8); k++) {
          const zz = 70 - k * 6;
          const a = W(xa + 0.25, 0.03, zz), b = W(xb - 0.25 - (k % 3) * 0.35, 0.03, zz);
          c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
        }
      };
      board(0.8, 4.4, '#15803d', dos);
      board(5.0, 8.6, '#b91c1c', donts);

      // TV analitik di dinding kiri (belum terhubung)
      this.poly([W(0.02, 2.2, 30), W(0.02, 5.6, 30), W(0.02, 5.6, 72), W(0.02, 2.2, 72)], '#0f172a', '#334155');
      const tvc = W(0.02, 3.9, 51);

      const objs = [];
      const add = (depth, fn) => objs.push({ depth, fn });
      // Rak catatan
      add(0.3 + 7.0, () => {
        this.box(ox + 0.02, oy + 6.0, 0, 0.45, 1.8, 60, '#5b3416');
        const cols = ['#fde68a', '#bbf7d0', '#fecaca', '#bfdbfe'];
        for (let k = 0; k < 8; k++) {
          const yy = 6.1 + (k % 4) * 0.42, zz = 8 + Math.floor(k / 4) * 24;
          this.poly([W(0.48, yy, zz), W(0.48, yy + 0.3, zz), W(0.48, yy + 0.3, zz + 15), W(0.48, yy, zz + 15)], cols[k % 4]);
        }
      });
      // Meja CEO
      add(5.0 + 4.3, () => {
        this.box(ox + 3.6, oy + 3.8, 0, 2.8, 1.1, 24, '#5b3416', { top: '#7c4a24' });
        this.box(ox + 4.0, oy + 4.0, 24, 0.7, 0.5, 2, '#e5e7eb');
        this.box(ox + 5.4, oy + 4.6, 24, 0.6, 0.12, 7, '#ca8a04');
        // Tuas jeda darurat sosmed: turun & menyala merah saat semua upload dijeda.
        const pausedAll = !!(this.settings && this.settings.social && this.settings.social.pausedAll);
        this.box(ox + 6.0, oy + 4.0, 24, 0.3, 0.3, 4, '#7f1d1d', { top: '#991b1b' });
        const base = W(6.15, 4.15, 28);
        const tip = pausedAll ? W(6.45, 4.15, 34) : W(6.15, 4.15, 44);
        c.strokeStyle = '#94a3b8';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(base.x, base.y);
        c.lineTo(tip.x, tip.y);
        c.stroke();
        c.fillStyle = pausedAll ? (Math.sin(t * 6) > 0 ? '#ef4444' : '#fca5a5') : '#dc2626';
        c.beginPath();
        c.arc(tip.x, tip.y, 3.2, 0, Math.PI * 2);
        c.fill();
      });
      if (this.settings && this.settings.social && this.settings.social.pausedAll) {
        const lp = W(6.15, 4.15, 70);
        const lq = this.toScreen(lp.x, lp.y);
        overlays.push({ prio: 3, draw: () => this._tag(lq.x, lq.y, '🛑 Semua sosmed dijeda', true) });
      }
      // Sofa tamu
      add(8.2 + 6.4, () => {
        this.box(ox + 7.2, oy + 6.0, 0, 2.0, 0.9, 12, '#1e3a8a');
        this.box(ox + 7.2, oy + 6.75, 12, 2.0, 0.15, 14, '#1e40af');
      });
      // Tanaman sudut
      for (const [px, py] of [[9.4, 0.6], [9.4, 4.6]]) {
        add(px + py, () => {
          this.box(ox + px - 0.2, oy + py - 0.2, 0, 0.45, 0.45, 16, '#c2410c');
          const p = W(px, py, 30);
          c.fillStyle = '#16a34a';
          for (const [dx, dy, r] of [[0, -6, 10], [-7, 0, 8], [7, 0, 8]]) {
            c.beginPath(); c.arc(p.x + dx, p.y + dy, r, 0, Math.PI * 2); c.fill();
          }
        });
      }
      // CEO (kamu)
      add(5.0 + 3.2, () => {
        const p = W(5.0, 3.2, 0);
        const bob = Math.sin(t * 2) * 0.6;
        this._person(p.x, p.y, { shirt: '#111827', hair: '#1f2937', skin: '#e0ac69', back: false, bob, walking: false });
        c.fillStyle = '#ca8a04';
        c.fillRect(p.x - 1, p.y - 28 + bob, 2, 9);
        c.font = '12px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
        c.textAlign = 'center';
        c.fillText('👑', p.x, p.y - 46 + bob);
        const sp = this.toScreen(p.x, p.y - 52);
        this.hits.push({ x: sp.x, y: sp.y + 24, r: 26, ceo: true });
        if (this.ceoNews && this.t < this.ceoNews.until) {
          const txt = this.ceoNews.text;
          overlays.push({ prio: 3, draw: () => this._tag(sp.x, sp.y - 8, txt.length > 48 ? txt.slice(0, 47) + '…' : txt, true) });
          if (Math.random() < 0.08) this.particles.push({ x: p.x, y: p.y - 60, vx: (Math.random() - 0.5) * 30, vy: -25, life: 1.2, max: 1.2, text: '📜', size: 11 });
        }
      });
      // Asisten CEO: berdiri di samping meja dengan tablet; orb hologram berputar saat berpikir.
      add(7.6 + 3.3, () => {
        const a = this.assistant;
        const busy = !!(a && a.busy);
        const p = W(7.6, 3.3, 0);
        const bob = Math.sin(t * (busy ? 6 : 2) + 1) * (busy ? 1 : 0.6);
        this._person(p.x, p.y, { shirt: '#7c3aed', hair: '#312e81', skin: '#f1c27d', back: false, bob, walking: false });
        // tablet
        c.fillStyle = '#0f172a';
        c.fillRect(p.x + 3, p.y - 25 + bob, 8, 10);
        c.fillStyle = busy && Math.sin(t * 8) > 0 ? '#c4b5fd' : '#8b5cf6';
        c.fillRect(p.x + 4, p.y - 24 + bob, 6, 8);
        // orb hologram
        const oy2 = p.y - 55 + Math.sin(t * 2) * 2;
        const glow = c.createRadialGradient(p.x, oy2, 1, p.x, oy2, 11);
        glow.addColorStop(0, 'rgba(196,181,253,0.95)');
        glow.addColorStop(1, 'rgba(139,92,246,0)');
        c.fillStyle = glow;
        c.beginPath();
        c.arc(p.x, oy2, 11, 0, Math.PI * 2);
        c.fill();
        if (busy) {
          for (let k = 0; k < 3; k++) {
            const ang = t * 4 + (k * Math.PI * 2) / 3;
            c.fillStyle = '#ede9fe';
            c.beginPath();
            c.arc(p.x + Math.cos(ang) * 8, oy2 + Math.sin(ang) * 3, 1.6, 0, Math.PI * 2);
            c.fill();
          }
        }
        const sp = this.toScreen(p.x, p.y - 46);
        this.hits.push({ x: sp.x, y: sp.y + 20, r: 24, assistant: true });
        if (busy) {
          const act = (a.activity || '💭 Berpikir…').replace(/\s+/g, ' ');
          overlays.push({ prio: 3, draw: () => this._tag(sp.x, sp.y - 22, act.length > 44 ? act.slice(0, 43) + '…' : act, true) });
        } else if (this.assistantNews && t < this.assistantNews.until) {
          const txt = this.assistantNews.text;
          overlays.push({ prio: 3, draw: () => this._tag(sp.x, sp.y - 22, txt, true) });
        } else {
          let ib = this._asstIdle;
          if (!ib || t > ib.until + 14) {
            const msgs = ['💬 Ada yang ingin dibahas?', '📊 Mau saya analisis?', '💡 Butuh saran?', '☕'];
            ib = this._asstIdle = { start: t + 3, until: t + 6, text: msgs[Math.floor(Math.random() * msgs.length)] };
          }
          if (t >= ib.start && t <= ib.until) overlays.push({ prio: 1, draw: () => this._tag(sp.x + 6, sp.y - 18, ib.text, true) });
        }
        if (this.cam.zoom > 0.75) overlays.push({ prio: 0, draw: () => this._tag(sp.x, sp.y + 64, '🤖 Asisten') });
      });
      // Manager Hubungan Eksternal: meja kecil dengan globe & laptop; mengurus koneksi aplikasi ke platform luar.
      add(2.1 + 6.15, () => {
        this.box(ox + 1.4, oy + 5.8, 0, 1.5, 0.7, 22, '#5b3416', { top: '#7c4a24' });
        // laptop
        this.box(ox + 2.15, oy + 5.95, 22, 0.55, 0.35, 1.5, '#cbd5e1');
        this.box(ox + 2.15, oy + 5.92, 23.5, 0.55, 0.06, 11, '#1f2937', { faceY: this._extReady === false ? (Math.sin(t * 5) > 0 ? '#f59e0b' : '#78350f') : '#0e7490' });
        // globe
        const g = W(1.75, 6.15, 31);
        c.fillStyle = '#78350f';
        c.fillRect(g.x - 1, g.y + 5, 2, 4);
        const grad = c.createRadialGradient(g.x - 2, g.y - 2, 1, g.x, g.y, 7);
        grad.addColorStop(0, '#7dd3fc');
        grad.addColorStop(1, '#0369a1');
        c.fillStyle = grad;
        c.beginPath();
        c.arc(g.x, g.y, 6.5, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = '#4ade80';
        c.lineWidth = 1.4;
        c.beginPath();
        c.arc(g.x + Math.sin(t * 0.8) * 2.5, g.y - 1, 2.6, 0, Math.PI * 2);
        c.stroke();
      });
      add(2.1 + 5.35, () => {
        const p = W(2.1, 5.35, 0);
        const warn = this._extReady === false;
        const bob = Math.sin(t * (warn ? 4 : 2) + 2) * (warn ? 0.9 : 0.6);
        this._person(p.x, p.y, { shirt: '#0e7490', hair: '#3f2a1d', skin: '#c68642', back: false, bob, walking: false });
        // lanyard ID
        c.fillStyle = '#facc15';
        c.fillRect(p.x - 2, p.y - 22 + bob, 4, 5);
        const sp = this.toScreen(p.x, p.y - 46);
        this.hits.push({ x: sp.x, y: sp.y + 20, r: 24, external: true });
        if (this.extNews && t < this.extNews.until) {
          const txt = this.extNews.text;
          overlays.push({ prio: 3, draw: () => this._tag(sp.x, sp.y - 22, txt, true) });
        } else if (warn) {
          overlays.push({ prio: 3, draw: () => this._tag(sp.x, sp.y - 22, '⚠️ Koneksi YouTube belum disetup', true) });
        } else {
          let ib = this._extIdle;
          if (!ib || t > ib.until + 16) {
            const msgs = ['🤝 Semua koneksi aman', '🌐 Siap hubungkan platform baru', '🔐 Kunci aplikasi tersimpan rapi'];
            ib = this._extIdle = { start: t + 5, until: t + 8, text: msgs[Math.floor(Math.random() * msgs.length)] };
          }
          if (t >= ib.start && t <= ib.until) overlays.push({ prio: 1, draw: () => this._tag(sp.x + 6, sp.y - 18, ib.text, true) });
        }
        if (this.cam.zoom > 0.75) overlays.push({ prio: 0, draw: () => this._tag(sp.x, sp.y + 64, '🤝 Hub. Eksternal') });
      });
      // Ruang rapat di sisi kanan (hanya saat ruang 2x1): meja panjang, kursi, jendela, tanaman.
      if (CW > RW) {
        const x0 = RW + GAP;
        for (let k = 0; k < 3; k++) {
          const xa = x0 + 0.8 + k * 3.9;
          this.poly([W(xa, 0.02, 30), W(xa + 3.0, 0.02, 30), W(xa + 3.0, 0.02, 70), W(xa, 0.02, 70)], '#bae6fd', '#78350f');
        }
        add(x0 + 6.5 + 3.4, () => {
          this.box(ox + x0 + 2.5, oy + 2.8, 0, 7.0, 2.4, 22, '#5b3416', { top: '#7c4a24' });
        });
        for (let k = 0; k < 4; k++) {
          const cx = x0 + 3.4 + k * 1.7;
          add(cx + 2.0, () => this.box(ox + cx, oy + 1.8, 0, 0.9, 0.7, 12, '#1e3a8a', { top: '#1e40af' }));
          add(cx + 5.8, () => this.box(ox + cx, oy + 5.5, 0, 0.9, 0.7, 12, '#1e3a8a', { top: '#1e40af' }));
        }
        for (const [px, py] of [[CW - 0.6, 0.6], [CW - 0.6, RD - 1.0]]) {
          add(px + py, () => {
            this.box(ox + px - 0.2, oy + py - 0.2, 0, 0.45, 0.45, 16, '#c2410c');
            const p = W(px, py, 30);
            c.fillStyle = '#16a34a';
            for (const [dx, dy, r] of [[0, -6, 10], [-7, 0, 8], [7, 0, 8]]) {
              c.beginPath(); c.arc(p.x + dx, p.y + dy, r, 0, Math.PI * 2); c.fill();
            }
          });
        }
      }
      objs.sort((a, b) => a.depth - b.depth);
      for (const o of objs) o.fn();

      // Label & keterangan papan
      const lab = W(CW / 2, -0.3, WALL_H + 22);
      const ls = this.toScreen(lab.x, lab.y);
      overlays.push({ prio: 1, draw: () => this._roomLabel(ls.x, ls.y, { div: { name: '👑 Ruang CEO' }, color: '#facc15' }, `✅ ${dos} lakukan · ⛔ ${donts} jangan · 🏷️ ${this.divisions.length} niche`) });
      if (this.cam.zoom > 0.75) {
        const b1 = this.toScreen(W(2.6, 0, 18).x, W(2.6, 0, 18).y);
        const b2 = this.toScreen(W(6.8, 0, 18).x, W(6.8, 0, 18).y);
        const tv = this.toScreen(tvc.x, tvc.y);
        overlays.push({ prio: 0, draw: () => this._tag(b1.x, b1.y, `✅ Lakukan (${dos})`) });
        overlays.push({ prio: 0, draw: () => this._tag(b2.x, b2.y, `⛔ Jangan (${donts})`) });
        overlays.push({ prio: 0, draw: () => this._tag(tv.x, tv.y, '📊 Analitik · segera') });
        const sh = this.toScreen(W(0.5, 7.9, 0).x, W(0.5, 7.9, 0).y);
        overlays.push({ prio: 0, draw: () => this._tag(sh.x, sh.y, '🗂️ Catatan') });
      }
      const corners = [W(0, 0), W(CW, 0), W(CW, RD), W(0, RD)].map((q) => this.toScreen(q.x, q.y));
      this.hits.push({ poly: corners, ceo: true });
    }

    // ---------- papan reklame digital ----------
    _ledPattern() {
      if (this._led) return this._led;
      const oc = document.createElement('canvas');
      oc.width = 3;
      oc.height = 3;
      const g = oc.getContext('2d');
      g.fillStyle = 'rgba(0,0,0,0.38)';
      g.fillRect(0, 0, 3, 3);
      g.clearRect(0, 0, 2, 2);
      this._led = this.ctx.createPattern(oc, 'repeat');
      return this._led;
    }

    // Gambar di bidang dinding yang sejajar sumbu x (menghadap ke depan): koordinat lokal dalam px,
    // 1 tile = 32 px ke kanan, z ke bawah. fn(ctx, lebar, tinggi).
    _plane(x, y, zTop, wTiles, h, fn) {
      const c = this.ctx;
      const o = P(x, y, zTop);
      c.save();
      c.transform(1, 0.5, 0, 1, o.x, o.y);
      fn(c, wTiles * 32, h);
      c.restore();
    }

    // Gambar di bidang dinding yang sejajar sumbu y (dinding kiri, menghadap kanan): mulai dari ujung depan
    // (yFront) ke belakang; 1 tile = 32 px ke kanan, z ke bawah. fn(ctx, lebar, tinggi).
    _planeX(x, yFront, zTop, wTiles, h, fn) {
      const c = this.ctx;
      const o = P(x, yFront, zTop);
      c.save();
      c.transform(1, -0.5, 0, 1, o.x, o.y);
      fn(c, wTiles * 32, h);
      c.restore();
    }

    _thumb(job) {
      const f = (job.files || []).find((x) => x.name === 'thumbnail.jpg');
      const src = f ? `/api/jobs/${job.id}/files/thumbnail.jpg?v=${Math.round(f.mtime)}` : youtubeThumb(job);
      if (!src) return null;
      const key = `${job.id}:${src}`;
      let img = this.thumbs.get(job.id);
      if (!img || img.key !== key) {
        img = new Image();
        img.key = key;
        img.referrerPolicy = 'no-referrer';
        img.src = src;
        this.thumbs.set(job.id, img);
      }
      return img.complete && img.naturalWidth ? img : null;
    }

    // Layar LED nama perusahaan (dipakai papan reklame lantai dasar dan monitor dinding lantai atas).
    // Ukuran nama menyesuaikan tinggi layar; semua posisi lain relatif terhadap W dan H.
    _companyFace(g, W, H) {
      const co = (this.settings && this.settings.company) || { name: 'Kantor Digital', tagline: '', color: '#22d3ee' };
      const col = /^#[0-9a-f]{6}$/i.test(co.color || '') ? co.color : '#22d3ee';
      const t = this.t;
      const done = this.jobs.filter((j) => j.status === 'done' && !j.external).length;
      const running = this.jobs.filter((j) => j.status === 'running').length;
      // Latar layar
      const bg = g.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#020617');
      bg.addColorStop(1, shade(col, -0.82));
      g.fillStyle = bg;
      g.fillRect(0, 0, W, H);
      // Garis atas: status
      g.fillStyle = shade(col, -0.6);
      g.fillRect(0, 0, W, 14);
      g.font = '700 8px system-ui, sans-serif';
      g.textAlign = 'left';
      g.fillStyle = Math.sin(t * 4) > 0 ? '#ef4444' : '#7f1d1d';
      g.beginPath();
      g.arc(9, 7, 3, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#e2e8f0';
      g.fillText('ON AIR', 16, 10);
      g.textAlign = 'right';
      g.fillText(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }), W - 8, 10);
      // Nama perusahaan (ukuran menyesuaikan panjang)
      let fs = Math.round(Math.min(96, Math.max(40, H * 0.43)));
      g.font = `800 ${fs}px system-ui, sans-serif`;
      while (fs > 16 && g.measureText(co.name).width > W - 28) {
        fs -= 2;
        g.font = `800 ${fs}px system-ui, sans-serif`;
      }
      g.textAlign = 'center';
      g.shadowColor = col;
      g.shadowBlur = 12 + Math.sin(t * 2) * 5;
      const tg = g.createLinearGradient(0, 30, 0, 30 + fs);
      tg.addColorStop(0, shade(col, 0.65));
      tg.addColorStop(1, col);
      g.fillStyle = tg;
      g.fillText(co.name, W / 2, 20 + (H - 44) / 2 + fs * 0.36);
      g.shadowBlur = 0;
      // Teks berjalan: slogan + angka kantor
      const ticker = `${co.tagline ? co.tagline + '     •     ' : ''}✔ ${done} video selesai     •     ⚙️ ${running} sedang dikerjakan     •     🏷️ ${this.divisions.length} divisi     •     `;
      g.font = '600 12px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
      const tw = g.measureText(ticker).width;
      g.save();
      g.beginPath();
      g.rect(0, H - 22, W, 22);
      g.clip();
      g.fillStyle = 'rgba(0,0,0,.45)';
      g.fillRect(0, H - 22, W, 22);
      g.fillStyle = shade(col, 0.5);
      g.textAlign = 'left';
      const off = (t * 40) % tw;
      for (let x = -off; x < W; x += tw) g.fillText(ticker, x, H - 7);
      g.restore();
      // Kilau lewat sesekali
      const k = (t % 7) / 7;
      if (k < 0.25) {
        const sx = -60 + (k / 0.25) * (W + 120);
        const sg = g.createLinearGradient(sx - 30, 0, sx + 30, 0);
        sg.addColorStop(0, 'rgba(255,255,255,0)');
        sg.addColorStop(0.5, 'rgba(255,255,255,0.18)');
        sg.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = sg;
        g.fillRect(0, 0, W, H);
      }
      // Titik LED
      g.fillStyle = this._ledPattern();
      g.fillRect(0, 0, W, H);
    }

    _drawBillboard() {
      const c = this.ctx;
      const bb = this.billboard;
      if (!bb) return;
      const co = (this.settings && this.settings.company) || { name: 'Kantor Digital', tagline: '', color: '#22d3ee' };
      const col = /^#[0-9a-f]{6}$/i.test(co.color || '') ? co.color : '#22d3ee';
      const t = this.t;
      // Tiang & rangka
      const X = bb.orient === 'x';
      for (const k of [bb.w * 0.22, bb.w * 0.78 - 0.45]) {
        if (X) this.box(bb.x - 0.1, bb.y + k, 0, 0.45, 0.45, bb.z, '#64748b', { top: '#94a3b8' });
        else this.box(bb.x + k, bb.y - 0.1, 0, 0.45, 0.45, bb.z, '#64748b', { top: '#94a3b8' });
      }
      if (X) {
        this.box(bb.x - 0.05, bb.y + bb.w * 0.15, bb.z - 14, 0.35, bb.w * 0.7, 6, '#475569');
        this.box(bb.x, bb.y - 0.25, bb.z - 8, 0.5, bb.w + 0.5, bb.h + 16, '#0f172a', { top: '#334155', faceX: '#1e293b', faceY: '#111827' });
      } else {
        this.box(bb.x + bb.w * 0.15, bb.y - 0.05, bb.z - 14, bb.w * 0.7, 0.35, 6, '#475569');
        this.box(bb.x - 0.25, bb.y, bb.z - 8, bb.w + 0.5, 0.5, bb.h + 16, '#0f172a', { top: '#334155', faceX: '#111827', faceY: '#1e293b' });
      }
      const face = (g, W, H) => this._companyFace(g, W, H);
      if (X) this._planeX(bb.x + 0.51, bb.y + bb.w, bb.z + bb.h, bb.w, bb.h, face);
      else this._plane(bb.x, bb.y + 0.51, bb.z + bb.h, bb.w, bb.h, face);
      // Lampu sorot di bawah layar
      for (const fx of [0.25, 0.75]) {
        const lp = X ? P(bb.x + 0.6, bb.y + bb.w * fx, bb.z - 8) : P(bb.x + bb.w * fx, bb.y + 0.6, bb.z - 8);
        const lg = c.createRadialGradient(lp.x, lp.y, 2, lp.x, lp.y - 40, 70);
        lg.addColorStop(0, 'rgba(255,255,220,0.35)');
        lg.addColorStop(1, 'rgba(255,255,220,0)');
        c.fillStyle = lg;
        c.beginPath();
        c.moveTo(lp.x, lp.y);
        c.lineTo(lp.x - 60, lp.y - 90);
        c.lineTo(lp.x + 60, lp.y - 60);
        c.closePath();
        c.fill();
        c.fillStyle = '#334155';
        c.fillRect(lp.x - 4, lp.y - 2, 8, 4);
      }
      const ys = bb.y + 0.51;
      const xs = bb.x + 0.51;
      const quad = X
        ? [P(xs, bb.y + bb.w, bb.z), P(xs, bb.y, bb.z), P(xs, bb.y, bb.z + bb.h), P(xs, bb.y + bb.w, bb.z + bb.h)]
        : [P(bb.x, ys, bb.z), P(bb.x + bb.w, ys, bb.z), P(bb.x + bb.w, ys, bb.z + bb.h), P(bb.x, ys, bb.z + bb.h)];
      const corners = quad.map((q) => this.toScreen(q.x, q.y));
      this.hits.push({ poly: corners, billboard: true });
    }

    // ---------- Ruang Server ----------
    _drawServerRoom(room, overlays) {
      const c = this.ctx;
      const { ox, oy } = room;
      const t = this.t;
      const W = (x, y, z) => P(ox + x, oy + y, z);
      const m = this.monitor;
      const bad = m ? m.warnings.some((w) => w.level === 'bad') : false;
      const warn = m ? m.warnings.length > 0 : false;
      const lvl = (v) => (v >= 90 ? '#ef4444' : v >= 75 ? '#f59e0b' : '#22c55e');

      // Lantai panggung (raised floor) dengan kisi
      for (let x = 0; x < RW; x++) {
        for (let y = 0; y < RD; y++) {
          const aisle = y === 3 || y === 6;
          this.poly([W(x, y), W(x + 1, y), W(x + 1, y + 1), W(x, y + 1)], aisle ? '#2b3b57' : (x + y) % 2 ? '#1f2a3d' : '#233048', '#31476a');
        }
      }
      // Dinding gelap dengan aksen cyan
      this.box(ox - 0.25, oy - 0.25, 0, RW + 0.25, 0.25, WALL_H, '#1e293b', { faceY: '#273449', top: '#0891b2' });
      this.box(ox - 0.25, oy, 0, 0.25, RD, WALL_H, '#1e293b', { faceX: '#1b2536', top: '#0891b2' });
      this.poly([W(0, 0, 0), W(RW, 0, 0), W(RW, 0, 6), W(0, 0, 6)], bad ? (Math.sin(t * 6) > 0 ? '#ef4444' : '#7f1d1d') : '#06b6d4');
      this.poly([W(0, 0, 0), W(0, RD, 0), W(0, RD, 6), W(0, 0, 6)], bad ? '#991b1b' : '#0e7490');

      // Dasbor server di dinding belakang
      const hist = (m && m.history) || { cpu: [], kantorCpu: [], mem: [] };
      this._plane(ox + 0.5, oy + 0.02, 80, 5.6, 56, (g, Wd, H) => {
        g.fillStyle = '#020617';
        g.fillRect(0, 0, Wd, H);
        g.strokeStyle = '#0e7490';
        g.lineWidth = 1;
        g.strokeRect(0.5, 0.5, Wd - 1, H - 1);
        g.font = '700 7px system-ui, sans-serif';
        g.textAlign = 'left';
        g.fillStyle = '#67e8f9';
        g.fillText('SERVER', 5, 9);
        g.fillStyle = bad ? '#ef4444' : warn ? '#f59e0b' : '#22c55e';
        g.beginPath();
        g.arc(Wd - 7, 6, 2.5, 0, Math.PI * 2);
        g.fill();
        const rows = m
          ? [['CPU', m.cpu], ['RAM', m.mem.pct], ['SWAP', m.swap.pct], ['DISK', m.disk.pct]]
          : [['CPU', 0], ['RAM', 0], ['SWAP', 0], ['DISK', 0]];
        const bw = Wd * 0.42;
        rows.forEach(([lab, v], i) => {
          const y = 14 + i * 10;
          g.fillStyle = '#94a3b8';
          g.font = '6px system-ui, sans-serif';
          g.fillText(lab, 5, y + 6);
          g.fillStyle = '#1e293b';
          g.fillRect(26, y, bw - 26, 7);
          g.fillStyle = lvl(v);
          g.fillRect(26, y, ((bw - 26) * Math.min(100, v)) / 100, 7);
          g.fillStyle = '#e2e8f0';
          g.fillText(`${Math.round(v)}%`, bw + 3, y + 6);
        });
        // Grafik CPU: total (putih) vs kantor (cyan)
        const gx = bw + 22;
        const gw = Wd - gx - 5;
        const gy = 12;
        const gh = H - 18;
        g.fillStyle = '#0b1220';
        g.fillRect(gx, gy, gw, gh);
        const line = (arr, color) => {
          if (arr.length < 2) return;
          g.strokeStyle = color;
          g.lineWidth = 1;
          g.beginPath();
          arr.forEach((v, i) => {
            const px = gx + (i / (arr.length - 1)) * gw;
            const py = gy + gh - (Math.min(100, v) / 100) * gh;
            i ? g.lineTo(px, py) : g.moveTo(px, py);
          });
          g.stroke();
        };
        line(hist.cpu, '#e2e8f0');
        line(hist.kantorCpu, '#22d3ee');
        g.font = '5px system-ui, sans-serif';
        g.fillStyle = '#e2e8f0';
        g.fillText('total', gx + 2, gy + 6);
        g.fillStyle = '#22d3ee';
        g.fillText('kantor', gx + 16, gy + 6);
      });

      // Layar sesi Claude
      const runningJobs = this.jobs.filter((j) => j.status === 'running').length;
      const asstBusy = !!(this.assistant && this.assistant.busy);
      const today = (this.usage && this.usage.today) || {};
      this._plane(ox + 6.5, oy + 0.02, 74, 3.2, 42, (g, Wd, H) => {
        g.fillStyle = '#1e1033';
        g.fillRect(0, 0, Wd, H);
        g.strokeStyle = '#7c3aed';
        g.strokeRect(0.5, 0.5, Wd - 1, H - 1);
        g.textAlign = 'left';
        g.font = '700 7px system-ui, sans-serif';
        g.fillStyle = '#c4b5fd';
        g.fillText('CLAUDE', 5, 9);
        const n = runningJobs + (asstBusy ? 1 : 0);
        g.font = '800 14px system-ui, sans-serif';
        g.fillStyle = n ? '#f5f3ff' : '#6b7280';
        g.fillText(String(n), 5, 26);
        g.font = '6px system-ui, sans-serif';
        g.fillStyle = '#a78bfa';
        g.fillText('sesi aktif', 5 + g.measureText(String(n)).width * 2.4 + 4, 25);
        g.fillStyle = '#ddd6fe';
        const tok = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}jt` : v >= 1e3 ? `${Math.round(v / 1e3)}rb` : String(v || 0));
        g.fillText(`hari ini ${today.sessions || 0} sesi · ≈$${(today.costUsd || 0).toFixed(2)}`, 5, 34);
        g.fillText(`token keluar ${tok(today.outputTokens)}`, 5, 40);
        if (n) {
          g.fillStyle = Math.sin(t * 5) > 0 ? '#a78bfa' : '#4c1d95';
          g.fillRect(Wd - 9, 4, 4, 4);
        }
      });

      const objs = [];
      const add = (depth, fn) => objs.push({ depth, fn });

      // Rak server: baris belakang = beban kantor (LED cyan), baris depan = service lain (LED hijau).
      const kantorLoad = m ? Math.min(1, m.kantor.cpu / 60) : 0;
      const otherLoad = m ? Math.min(1, m.others.cpu / 60) : 0;
      const rack = (rx, ry, i, load, onColor) => {
        add(rx + 0.45 + ry + 0.4, () => {
          this.box(ox + rx, oy + ry, 0, 0.85, 0.8, 64, '#111827', { top: '#1f2937', faceY: '#0b1220', faceX: '#111827' });
          for (let k = 0; k < 9; k++) {
            const z = 8 + k * 6.3;
            for (let s = 0; s < 3; s++) {
              const seed = i * 13.7 + k * 5.3 + s * 2.1;
              const on = Math.sin(t * (2 + load * 14) + seed) > 0.75 - load * 1.2;
              let col2 = on ? onColor : '#1e293b';
              if (bad && on && (k + s + i) % 5 === 0) col2 = '#ef4444';
              else if (warn && on && (k + s + i) % 7 === 0) col2 = '#f59e0b';
              const p = W(rx + 0.12 + s * 0.12, ry + 0.81, z);
              c.fillStyle = col2;
              c.fillRect(p.x - 1, p.y - 1, 2, 2);
            }
            const q1 = W(rx + 0.5, ry + 0.81, z);
            const q2 = W(rx + 0.75, ry + 0.81, z);
            c.strokeStyle = '#334155';
            c.lineWidth = 1;
            c.beginPath();
            c.moveTo(q1.x, q1.y);
            c.lineTo(q2.x, q2.y);
            c.stroke();
          }
          if (bad) {
            const b = W(rx + 0.42, ry + 0.4, 66);
            c.fillStyle = Math.sin(t * 8 + i) > 0 ? '#ef4444' : '#7f1d1d';
            c.beginPath();
            c.arc(b.x, b.y - 2, 2.5, 0, Math.PI * 2);
            c.fill();
          }
        });
      };
      for (let i = 0; i < 5; i++) rack(0.9 + i * 0.95, 1.9, i, kantorLoad, '#22d3ee');
      for (let i = 0; i < 5; i++) rack(0.9 + i * 0.95, 4.3, i + 5, otherLoad, '#4ade80');

      // UPS
      add(0.45 + 6.7, () => {
        this.box(ox + 0.15, oy + 5.9, 0, 0.6, 1.6, 30, '#0f172a', { top: '#1e293b' });
        const p = W(0.76, 6.7, 22);
        c.fillStyle = '#22c55e';
        c.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
      });
      // Pendingin ruangan
      add(9.2 + 6.4, () => {
        this.box(ox + 8.7, oy + 5.4, 0, 1.0, 2.0, 62, '#e2e8f0', { top: '#f8fafc', faceX: '#cbd5e1', faceY: '#e2e8f0' });
        c.strokeStyle = '#94a3b8';
        c.lineWidth = 1;
        for (let k = 0; k < 8; k++) {
          const a = W(9.71, 5.6, 14 + k * 5);
          const b = W(9.71, 7.2, 14 + k * 5);
          c.beginPath();
          c.moveTo(a.x, a.y);
          c.lineTo(b.x, b.y);
          c.stroke();
        }
        if (Math.random() < 0.04) {
          const p = W(8.6, 6.4, 40);
          this.particles.push({ x: p.x, y: p.y, vx: -18 - Math.random() * 10, vy: 4, life: 1.6, max: 1.6, text: '❄️', size: 9 });
        }
      });
      // Meja teknisi + 3 monitor
      add(8.2 + 2.4, () => {
        this.box(ox + 6.9, oy + 2.0, 0, 2.6, 0.8, 22, '#334155', { top: '#475569' });
        [7.05, 7.9, 8.75].forEach((mx, i) => {
          const scr = bad ? (Math.sin(t * 6) > 0 ? '#ef4444' : '#7f1d1d') : i === 1 ? '#22d3ee' : i === 2 ? '#a78bfa' : '#4ade80';
          this.box(ox + mx, oy + 2.1, 22, 0.7, 0.08, 15, '#0f172a', { faceY: scr });
        });
      });

      // Teknisi server
      add(8.2 + 3.7, () => {
        const p = W(8.2, 3.7, 0);
        const bob = Math.sin(t * (warn ? 9 : 2)) * (warn ? 1.2 : 0.6);
        this._person(p.x, p.y, { shirt: '#0e7490', hair: '#111827', skin: '#c68642', back: true, bob, walking: false, glasses: true });
        // headset
        c.strokeStyle = '#0f172a';
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(p.x, p.y - 37 + bob, 8.5, Math.PI * 1.1, Math.PI * 1.9);
        c.stroke();
        const sp = this.toScreen(p.x, p.y - 46);
        this.hits.push({ x: sp.x, y: sp.y + 22, r: 24, server: true });
        if (warn) {
          const w0 = m.warnings[0].text;
          const txt = this.cam.zoom < 0.75 ? '⚠️' : `⚠️ ${w0.length > 46 ? w0.slice(0, 45) + '…' : w0}`;
          overlays.push({ prio: 3, draw: () => this._tag(sp.x, sp.y - 10, txt, true) });
        } else {
          let ib = this._srvIdle;
          if (!ib || t > ib.until + 10) {
            const msgs = ['✅ Server aman', '☕', m ? `📈 CPU ${m.cpu}% · RAM ${m.mem.pct}%` : '🔌 Mengukur…', runningJobs ? `🤖 ${runningJobs} agen bekerja` : '🎧'];
            ib = this._srvIdle = { start: t + 2, until: t + 5, text: msgs[Math.floor(Math.random() * msgs.length)] };
          }
          if (t >= ib.start && t <= ib.until) overlays.push({ prio: 1, draw: () => this._tag(sp.x + 10, sp.y - 4, ib.text, true) });
        }
      });

      objs.sort((a, b) => a.depth - b.depth);
      for (const o of objs) o.fn();

      // Label & keterangan
      const lab = W(RW / 2, -0.3, WALL_H + 22);
      const ls = this.toScreen(lab.x, lab.y);
      const sub = m ? `CPU ${m.cpu}% · RAM ${m.mem.pct}% · kantor ${m.kantor.cpu}%${warn ? ` · ⚠️ ${m.warnings.length}` : ''}` : 'Mengukur…';
      overlays.push({ prio: 1, draw: () => this._roomLabel(ls.x, ls.y, { div: { name: '🖥️ Ruang Server' }, color: bad ? '#ef4444' : warn ? '#f59e0b' : '#22d3ee' }, sub) });
      if (this.cam.zoom > 0.75) {
        const tag = (x, y, z, text) => {
          const q = W(x, y, z);
          const s = this.toScreen(q.x, q.y);
          overlays.push({ prio: 0, draw: () => this._tag(s.x, s.y, text) });
        };
        tag(3.3, 0, 16, '📊 Dasbor server');
        tag(8.1, 0, 22, '🤖 Sesi Claude');
        tag(3.2, 3.0, 0, '🟦 Rak kantor');
        tag(3.2, 5.4, 0, '🟩 Rak service lain');
        tag(9.2, 7.7, 0, '❄️ Pendingin');
      }
      const corners = [W(0, 0), W(RW, 0), W(RW, RD), W(0, RD)].map((q) => this.toScreen(q.x, q.y));
      this.hits.push({ poly: corners, server: true });
    }

    _drawRoom(room, jobs, hidden, overlays) {
      const c = this.ctx;
      const { ox, oy, color } = room;
      const t = this.t;
      const W = (x, y, z) => P(ox + x, oy + y, z);

      // Status per stasiun
      const active = STATIONS.map((st, i) => jobs.find((j) => j.status === 'running' && j.stageIndex === i && !hidden.has(j.id)) || null);
      const errored = STATIONS.map((st, i) => jobs.find((j) => j.status === 'error' && j.stageIndex === i) || null);

      // Lantai
      const fa = shade(color, 0.86);
      const fb = shade(color, 0.8);
      for (let x = 0; x < RW; x++) {
        for (let y = 0; y < RD; y++) {
          this.poly([W(x, y), W(x + 1, y), W(x + 1, y + 1), W(x, y + 1)], (x + y) % 2 ? fa : fb);
        }
      }
      // Karpet brainstorm & area studio hijau
      this.poly([W(1.4, 2.0), W(4.0, 2.0), W(4.0, 4.6), W(1.4, 4.6)], shade(color, 0.55));
      this.poly([W(7.2, 0), W(9.9, 0), W(9.9, 1.3), W(7.2, 1.3)], '#4ade80');

      // Dinding
      const wall = shade(color, 0.7);
      this.box(ox - 0.25, oy - 0.25, 0, RW + 0.25, 0.25, WALL_H, wall, { faceY: shade(color, 0.62), top: shade(color, 0.35) });
      this.box(ox - 0.25, oy, 0, 0.25, RD, WALL_H, wall, { faceX: shade(color, 0.5), top: shade(color, 0.35) });
      // List warna divisi di bawah dinding
      this.poly([W(0, 0, 0), W(RW, 0, 0), W(RW, 0, 8), W(0, 0, 8)], color);
      this.poly([W(0, 0, 0), W(0, RD, 0), W(0, RD, 8), W(0, 0, 8)], shade(color, -0.15));
      // Jendela di dinding belakang
      for (const wx of [1.0, 3.2]) {
        this.poly([W(wx, 0.01, 34), W(wx + 1.6, 0.01, 34), W(wx + 1.6, 0.01, 72), W(wx, 0.01, 72)], '#bae6fd', shade(color, -0.2));
        this.poly([W(wx + 0.8, 0.01, 34), W(wx + 0.8, 0.01, 72)], null, '#ffffff');
      }
      // Green screen
      this.poly([W(7.2, 0.02, 0), W(9.9, 0.02, 0), W(9.9, 0.02, 76), W(7.2, 0.02, 76)], '#22c55e');
      // Papan tulis di dinding kiri
      this.poly([W(0.02, 2.0, 28), W(0.02, 4.6, 28), W(0.02, 4.6, 72), W(0.02, 2.0, 72)], '#f8fafc', '#94a3b8');
      if (active[0]) {
        // Coretan ide yang terus bertambah
        c.strokeStyle = color;
        c.lineWidth = 1.5;
        const n = 3 + Math.floor((t * 1.5) % 6);
        for (let i = 0; i < n; i++) {
          const yy = 2.2 + ((i * 0.37) % 2.1);
          const zz = 66 - i * 6;
          const a = W(0.03, yy, zz);
          const bb = W(0.03, Math.min(4.4, yy + 0.4 + (i % 3) * 0.3), zz - 2);
          c.beginPath();
          c.moveTo(a.x, a.y);
          c.lineTo(bb.x, bb.y);
          c.stroke();
        }
      }

      // ---------- objek (diurutkan menurut kedalaman) ----------
      const objs = [];
      const add = (depth, fn) => objs.push({ depth, fn });

      // Meja brainstorm
      add(2.7 + 3.2, () => {
        this.box(ox + 2.1, oy + 2.6, 0, 1.2, 1.2, 16, '#b7794b');
      });
      // Meja script + monitor
      add(5.6 + 1.0, () => {
        this.box(ox + 4.6, oy + 0.5, 0, 2.0, 1.0, 22, '#b7794b');
        const on = !!active[1];
        this.box(ox + 5.3, oy + 0.65, 22, 0.8, 0.12, 22, '#1f2937', { faceY: on ? (Math.sin(t * 6) > 0 ? '#60a5fa' : '#93c5fd') : '#334155' });
      });
      // Kamera + lampu studio
      add(8.2 + 3.4, () => {
        const top = W(8.25, 3.45, 40);
        c.strokeStyle = '#111827';
        c.lineWidth = 1.5;
        for (const [dx, dy] of [[-0.3, 0.1], [0.3, -0.1], [0.1, 0.35]]) {
          const f = W(8.25 + dx, 3.45 + dy, 0);
          c.beginPath();
          c.moveTo(top.x, top.y);
          c.lineTo(f.x, f.y);
          c.stroke();
        }
        this.box(ox + 8.0, oy + 3.2, 40, 0.5, 0.4, 16, '#1f2937');
        if (active[2] && Math.sin(t * 5) > 0) {
          const r = W(8.1, 3.6, 53);
          c.fillStyle = '#ef4444';
          c.beginPath();
          c.arc(r.x, r.y, 2.5, 0, Math.PI * 2);
          c.fill();
        }
      });
      add(9.6 + 3.0, () => {
        const base = W(9.6, 3.0, 0);
        const head = W(9.6, 3.0, 64);
        c.strokeStyle = '#475569';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(base.x, base.y);
        c.lineTo(head.x, head.y);
        c.stroke();
        this.box(ox + 9.4, oy + 2.8, 60, 0.4, 0.4, 10, '#e2e8f0');
        if (active[2]) {
          const gl = W(8.8, 1.6, 0);
          const rg = c.createRadialGradient(gl.x, gl.y, 4, gl.x, gl.y, 70);
          rg.addColorStop(0, 'rgba(255,244,200,0.55)');
          rg.addColorStop(1, 'rgba(255,244,200,0)');
          c.fillStyle = rg;
          c.beginPath();
          c.ellipse(gl.x, gl.y, 80, 40, 0, 0, Math.PI * 2);
          c.fill();
        }
      });
      // Meja Thumbnail + monitor (di area studio)
      add(9.0 + 5.5, () => {
        this.box(ox + 9.0, oy + 4.9, 0, 0.9, 1.2, 22, '#b7794b');
        const on = !!active[4];
        this.box(ox + 9.2, oy + 5.2, 22, 0.12, 0.7, 20, '#1f2937', { faceX: on ? (Math.sin(t * 6) > 0 ? '#f9a8d4' : '#fbcfe8') : '#334155' });
      });
      // Kursi untuk naskah di studio
      add(8.65 + 1.95, () => this.box(ox + 8.4, oy + 1.7, 0, 0.5, 0.5, 14, '#78350f'));
      // Meja QC + laptop
      add(5.6 + 6.75, () => {
        this.box(ox + 4.5, oy + 6.3, 0, 2.2, 0.9, 22, '#b7794b');
        this.box(ox + 5.2, oy + 6.45, 22, 0.75, 0.5, 2, '#cbd5e1');
        this.box(ox + 5.2, oy + 6.9, 24, 0.75, 0.06, 18, '#94a3b8', { faceY: active[3] ? '#a7f3d0' : '#94a3b8' });
      });
      // Kotak masuk
      add(8.95 + 6.95, () => {
        this.box(ox + 8.6, oy + 6.6, 0, 0.7, 0.7, 18, '#94a3b8');
      });
      // Rak = galeri mini: thumbnail video yang sudah tayang, lalu buku untuk video selesai lainnya.
      const doneJobs = jobs.filter((j) => j.status === 'done');
      const shelved = doneJobs.filter((j) => !hidden.has(j.id) && !onDesk(j));
      const published = shelved.filter(isPublished).sort((a, b) => (b.publish.publishedAt || 0) - (a.publish.publishedAt || 0));
      const others = shelved.filter((j) => !isPublished(j));
      add(0.3 + 6.5, () => {
        this.box(ox + 0.02, oy + 5.4, 0, 0.45, 2.2, 66, '#7c4a24');
        const cols = ['#f43f5e', '#f59e0b', '#10b981', '#3b82f6', '#a855f7', '#14b8a6'];
        const items = [...published.slice(0, 8), ...others.slice(0, Math.max(0, 8 - published.length))];
        items.forEach((j, k) => {
          const col = k % 4;
          const row = Math.floor(k / 4);
          const yFront = oy + 7.5 - col * 0.53;
          const zTop = 62 - row * 31;
          if (isPublished(j)) {
            const img = this._thumb(j);
            this._planeX(ox + 0.48, yFront, zTop, 0.48, 27, (g, w, h) => {
              g.fillStyle = '#0f172a';
              g.fillRect(0, 0, w, h);
              if (img) {
                const ar = w / h;
                const iar = img.naturalWidth / img.naturalHeight;
                const sw = iar > ar ? img.naturalHeight * ar : img.naturalWidth;
                const sh = iar > ar ? img.naturalHeight : img.naturalWidth / ar;
                g.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0.8, 0.8, w - 1.6, h - 1.6);
              } else {
                g.fillStyle = room.color;
                g.fillRect(1, 1, w - 2, h - 2);
              }
              g.strokeStyle = j.publish.status === 'partial' ? '#f59e0b' : '#facc15';
              g.lineWidth = 0.8;
              g.strokeRect(0.4, 0.4, w - 0.8, h - 0.8);
            });
          } else {
            const yy = yFront - 0.4;
            const zz = zTop - 24;
            this.poly([W(0.48, yy - oy + 0, zz), W(0.48, yy - oy + 0.35, zz), W(0.48, yy - oy + 0.35, zz + 16), W(0.48, yy - oy, zz + 16)], cols[k % cols.length]);
          }
        });
      });
      {
        const sc = W(0.5, 6.5, 40);
        const ss = this.toScreen(sc.x, sc.y);
        this.hits.push({ x: ss.x, y: ss.y, r: 26 * Math.max(0.6, this.cam.zoom), shelf: true, divisionId: room.div.id });
        const totalViews = published.reduce((a, j) => a + viewsOf(j), 0);
        const lab = W(0.3, 6.5, 82);
        const ls2 = this.toScreen(lab.x, lab.y);
        if (doneJobs.length && this.cam.zoom > 0.75) overlays.push({ prio: 1, draw: () => this._tag(ls2.x, ls2.y, `🗂️ Rak video · ${doneJobs.length}${published.length ? ` · 👁 ${fmtViews(totalViews)}` : ''}`) });
        const news = this.shelfNews.get(room.div.id);
        if (news && this.t < news.until) overlays.push({ prio: 4, draw: () => this._tag(ls2.x, ls2.y - 22, news.text, true) });
      }

      // Meja Manajer Sosmed + monitor platform
      const deskJobs = jobs.filter((j) => onDesk(j) && !hidden.has(j.id));
      const uploadingJob = deskJobs.find((j) => j.publish.status === 'uploading');
      const social = room.div.social || {};
      const paused = !!(this.settings && this.settings.social && this.settings.social.pausedAll) || !!social.paused;
      add(2.5 + 6.6, () => {
        this.box(ox + 1.6, oy + 6.2, 0, 1.8, 0.8, 22, '#b7794b');
        this.box(ox + 2.6, oy + 6.35, 22, 0.75, 0.1, 18, '#1f2937', { faceY: '#1f2937' });
        this._plane(ox + 2.62, oy + 6.45, 38, 0.71, 14, (g, w, h) => {
          g.fillStyle = paused ? '#450a0a' : uploadingJob ? '#0b1220' : '#111827';
          g.fillRect(0, 0, w, h);
          if (paused) {
            g.fillStyle = '#ef4444';
            g.font = 'bold 7px system-ui, sans-serif';
            g.textAlign = 'center';
            g.fillText('JEDA', w / 2, h / 2 + 2.5);
            return;
          }
          // Ikon "putar" generik di layar
          const on = !!uploadingJob || deskJobs.length > 0;
          g.fillStyle = on ? '#ef4444' : '#475569';
          roundRect(g, w / 2 - 7, h / 2 - 4.5, 14, 9, 2.5);
          g.fill();
          g.fillStyle = '#fff';
          g.beginPath();
          g.moveTo(w / 2 - 2, h / 2 - 2.5);
          g.lineTo(w / 2 + 3, h / 2);
          g.lineTo(w / 2 - 2, h / 2 + 2.5);
          g.closePath();
          g.fill();
          if (uploadingJob) {
            const pr = Math.max(...Object.values(uploadingJob.publish.targets).map((t) => (t.status === 'uploading' ? t.progress || 0 : 0)));
            g.fillStyle = '#334155';
            g.fillRect(2, h - 3, w - 4, 2);
            g.fillStyle = '#22c55e';
            g.fillRect(2, h - 3, (w - 4) * pr, 2);
          }
        });
        if (uploadingJob && Math.random() < 0.08) {
          const sp = W(2.9, 6.4, 46);
          this.particles.push({ x: sp.x, y: sp.y, vx: 14 + Math.random() * 14, vy: -26 - Math.random() * 14, life: 1.6, max: 1.6, text: '▶️', size: 10 });
        }
      });
      if (paused) {
        const pp = W(3.0, 6.4, 62);
        const ps = this.toScreen(pp.x, pp.y);
        overlays.push({ prio: 2, draw: () => this._tag(ps.x, ps.y, '🛑 Sosmed dijeda', true) });
      }
      // Tanaman
      add(9.4 + 0.6, () => {
        this.box(ox + 9.2, oy + 0.4, 0, 0.45, 0.45, 16, '#c2410c');
        const p = W(9.42, 0.62, 30);
        c.fillStyle = '#16a34a';
        for (const [dx, dy, r] of [[0, -6, 10], [-7, 0, 8], [7, 0, 8], [0, 4, 8]]) {
          c.beginPath();
          c.arc(p.x + dx, p.y + dy, r, 0, Math.PI * 2);
          c.fill();
        }
      });

      // Token / berkas pekerjaan
      const visibleJobs = jobs.filter((j) => !hidden.has(j.id) && j.status !== 'cancelled' && (j.status !== 'done' || onDesk(j)));
      const stacks = new Map();
      for (const j of visibleJobs) {
        let spot;
        let kind = j.status;
        if (onDesk(j)) {
          spot = { ...SOCIAL.drop, key: 'social' };
          kind = `pub:${j.publish.status}`;
        } else if (j.stageIndex === 0 && j.status === 'queued' && (!j.stages || j.stages.brainstorm.status === 'pending')) spot = { ...INBOX.drop, key: 'inbox' };
        else {
          const st = STATIONS[Math.min(j.stageIndex, STATIONS.length - 1)];
          spot = { ...st.drop, key: st.id };
        }
        const n = stacks.get(spot.key) || 0;
        stacks.set(spot.key, n + 1);
        const zz = spot.z + n * 5;
        add(spot.x + spot.y + 0.05, () => this._drawToken(room, j, spot.x, spot.y, zz, kind, overlays));
      }

      // Staf
      STATIONS.forEach((st, si) => {
        const s = this._staffState(room, si);
        const job = active[si];
        const err = errored[si];
        add(s.x + s.y, () => {
          const p = W(s.x, s.y, 0);
          let back = st.back;
          let flip = false;
          if (s.walking) {
            const sd = P(s.dir.x - s.from.x, s.dir.y - s.from.y);
            back = sd.y < 0;
            flip = sd.x < 0;
          }
          const working = !!job && !s.walking;
          const bob = working ? Math.sin(t * 9 + si) * 1.3 : Math.sin(t * 2 + si) * 0.6;
          const walkPhase = s.walking ? t * 14 : 0;
          const staffKey = `${room.div.id}:${si}`;
          if (this.selectedStaff === staffKey) this._ring(p.x, p.y, '#38bdf8');
          else if (this.selectedJob && job && job.id === this.selectedJob) this._ring(p.x, p.y, '#facc15');
          this._person(p.x, p.y, { ...st.look, back, flip, bob, walkPhase, walking: s.walking, carry: s.carry });
          const sp = this.toScreen(p.x, p.y - 46);
          this.hits.push({ x: sp.x, y: sp.y + 22, r: 24, staff: { divisionId: room.div.id, stage: si } });
          // Penanda: 📌 arahan tetap, 📝 ada arahan khusus untuk video yang sedang/akan dikerjakan
          const hasNote = !!(room.div.staffNotes && room.div.staffNotes[st.id]);
          const hasDirective = jobs.some((j) => ['queued', 'running'].includes(j.status) && j.stageIndex <= si && j.directives && (j.directives[st.id] || []).length);
          if ((hasNote || hasDirective) && this.cam.zoom > 0.6) {
            c.font = '10px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
            c.textAlign = 'center';
            c.fillText(`${hasNote ? '📌' : ''}${hasDirective ? '📝' : ''}`, p.x + 13, p.y - 40 + bob);
          }
          const react = this.reactions.get(staffKey);
          if (react && this.t < react.until) {
            overlays.push({ prio: 4, draw: () => this._tag(sp.x, sp.y - 30, react.text, true) });
          }

          // Efek kerja
          if (working && Math.random() < 0.06) {
            const fx = { brainstorm: '✨', script: '⌨️', production: '🎞️', review: '🔍' }[st.id];
            this.particles.push({ x: p.x + (Math.random() - 0.5) * 16, y: p.y - 50, vx: (Math.random() - 0.5) * 10, vy: -22, life: 1.3, max: 1.3, text: fx, size: 11 });
          }
          if (working && st.id === 'brainstorm') {
            const s2 = 12 + Math.sin(t * 5) * 2;
            c.font = `${s2}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
            c.textAlign = 'center';
            c.fillText('💡', p.x, p.y - 52);
          }

          // Gelembung
          if (job && !s.walking) {
            overlays.push({ prio: job.id === this.selectedJob ? 3 : 2, draw: () => this._bubble(sp.x, sp.y - 6, job, st, color, job.id === this.selectedJob, false, { divisionId: room.div.id, stage: si }) });
          } else if (err && !s.walking) {
            overlays.push({ prio: 2, draw: () => this._bubble(sp.x, sp.y - 6, err, st, '#ef4444', err.id === this.selectedJob, true, { divisionId: room.div.id, stage: si }) });
          } else if (!s.walking) {
            this._idleBubble(room, si, sp, overlays);
          }
        });
      });

      // Manajer Sosmed
      {
        const si = SOCIAL_IDX;
        const st = SOCIAL;
        const sMan = this._staffState(room, si);
        add(sMan.x + sMan.y, () => {
          const p = W(sMan.x, sMan.y, 0);
          let back = st.back;
          let flip = false;
          if (sMan.walking) {
            const sd = P(sMan.dir.x - sMan.from.x, sMan.dir.y - sMan.from.y);
            back = sd.y < 0;
            flip = sd.x < 0;
          }
          const working = !!uploadingJob && !sMan.walking;
          const bob = working ? Math.sin(t * 9 + 4) * 1.3 : Math.sin(t * 2 + 4) * 0.6;
          const staffKey = `${room.div.id}:${si}`;
          if (this.selectedStaff === staffKey) this._ring(p.x, p.y, '#38bdf8');
          this._person(p.x, p.y, { ...st.look, back, flip, bob, walkPhase: sMan.walking ? t * 14 : 0, walking: sMan.walking, carry: sMan.carry });
          const sp = this.toScreen(p.x, p.y - 46);
          this.hits.push({ x: sp.x, y: sp.y + 22, r: 24, staff: { divisionId: room.div.id, stage: si } });
          const react = this.reactions.get(staffKey);
          if (react && this.t < react.until) overlays.push({ prio: 4, draw: () => this._tag(sp.x, sp.y - 30, react.text, true) });
          if (sMan.walking) return;
          const waiting = deskJobs.filter((j) => j.publish.status === 'queued').length;
          const held = deskJobs.filter((j) => j.publish.status === 'held').length;
          const failedJob = deskJobs.find((j) => j.publish.status === 'failed');
          const wantsYt = (social.targets || []).includes('youtube');
          const needSetup = wantsYt && !this._platformReady('youtube');
          const ytAcc = (social.accounts || {}).youtube || {};
          const needConnect = wantsYt && !needSetup && (!ytAcc.connected || !!ytAcc.error);
          if (uploadingJob) {
            const tgt = Object.entries(uploadingJob.publish.targets).find(([, x]) => x.status === 'uploading');
            const pct = tgt ? Math.round((tgt[1].progress || 0) * 100) : 0;
            const fake = { title: uploadingJob.title || uploadingJob.topic, activity: `Mengunggah ke ${tgt ? ({ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok' }[tgt[0]] || tgt[0]) : 'sosmed'} · ${pct}%` };
            overlays.push({ prio: 2, draw: () => this._bubble(sp.x, sp.y - 6, fake, st, '#8b5cf6', false, false, { divisionId: room.div.id, stage: si }) });
          } else if (failedJob) {
            const fake = { title: failedJob.title || failedJob.topic, error: failedJob.publish.error || Object.values(failedJob.publish.targets).map((x) => x.error).filter(Boolean)[0] || 'Upload gagal' };
            overlays.push({ prio: 2, draw: () => this._bubble(sp.x, sp.y - 6, fake, st, '#ef4444', false, true, { divisionId: room.div.id, stage: si }) });
          } else if (needSetup) {
            overlays.push({ prio: 2, draw: () => this._tag(sp.x, sp.y - 8, '⚠️ Minta Hub. Eksternal setup YouTube', true) });
          } else if (needConnect) {
            overlays.push({ prio: 2, draw: () => this._tag(sp.x, sp.y - 8, '🔌 Akun YouTube belum dihubungkan', true) });
          } else if (held) {
            overlays.push({ prio: 2, draw: () => this._tag(sp.x, sp.y - 8, `✋ ${held} video di rak, belum masuk antrean`, true) });
          } else if (waiting) {
            overlays.push({ prio: 2, draw: () => this._tag(sp.x, sp.y - 8, `⏰ ${waiting} video di antrean`, true) });
          } else {
            this._idleBubble(room, si, sp, overlays);
          }
        });
      }

      objs.sort((a, b) => a.depth - b.depth);
      for (const o of objs) o.fn();

      // Label ruang
      const lab = W(RW / 2, -0.3, WALL_H + 22);
      const ls = this.toScreen(lab.x, lab.y);
      const running = jobs.filter((j) => j.status === 'running').length;
      const queued = jobs.filter((j) => j.status === 'queued').length;
      const failed = jobs.filter((j) => j.status === 'error').length;
      overlays.push({
        prio: 1,
        draw: () => this._roomLabel(ls.x, ls.y, room, `⚙️ ${running} jalan · ⏳ ${queued} antre · ✔ ${doneJobs.filter((j) => !j.external).length} selesai${failed ? ` · ❗${failed}` : ''}`),
      });
      if (this.cam.zoom > 0.75) {
        for (const st of [...STATIONS, SOCIAL]) {
          const tp = W(st.tag.x, st.tag.y, 0);
          const q = this.toScreen(tp.x, tp.y);
          overlays.push({ prio: 0, draw: () => this._tag(q.x, q.y, `${st.emoji} ${st.label}`) });
        }
        const qi = W(9.5, 7.7, 0);
        const qs = this.toScreen(qi.x, qi.y);
        overlays.push({ prio: 0, draw: () => this._tag(qs.x, qs.y, '📥 Kotak masuk') });
      }

      // Area klik ruang
      const corners = [W(0, 0), W(RW, 0), W(RW, RD), W(0, RD)].map((q) => this.toScreen(q.x, q.y));
      this.hits.push({ poly: corners, divisionId: room.div.id });
    }

    _drawToken(room, job, x, y, z, kind, overlays) {
      const c = this.ctx;
      const p = P(room.ox + x, room.oy + y, z);
      const sel = job.id === this.selectedJob;
      if (sel) this._ring(p.x, p.y + 2, '#facc15');
      const pub = String(kind).startsWith('pub:') ? kind.slice(4) : null;
      const col = kind === 'error' || pub === 'failed' ? '#ef4444' : kind === 'running' || pub === 'uploading' ? '#fbbf24' : pub ? '#c4b5fd' : '#fde68a';
      // Map berkas kecil
      c.fillStyle = shade(col.startsWith('#') ? col : '#fbbf24', -0.25);
      c.fillRect(p.x - 9, p.y - 12, 7, 3);
      c.fillStyle = col;
      c.fillRect(p.x - 9, p.y - 10, 18, 11);
      c.strokeStyle = 'rgba(0,0,0,.35)';
      c.lineWidth = 0.8;
      c.strokeRect(p.x - 9, p.y - 10, 18, 11);
      if (kind === 'queued' || kind === 'error') {
        c.font = '11px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
        c.textAlign = 'center';
        c.fillText(kind === 'error' ? '❗' : '⏳', p.x + 10, p.y - 12 + Math.sin(this.t * 3) * 1.5);
      }
      if (pub) {
        c.font = '11px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
        c.textAlign = 'center';
        const icon = { queued: '⏰', held: '✋', failed: '❗', uploading: '' }[pub] || '';
        if (icon) c.fillText(icon, p.x + 11, p.y - 12 + Math.sin(this.t * 3) * 1.5);
        if (pub === 'uploading') {
          const pr = Math.max(0, ...Object.values(job.publish.targets).map((t) => (t.status === 'uploading' ? t.progress || 0 : 0)));
          c.fillStyle = '#1f2937';
          c.fillRect(p.x - 10, p.y + 3, 20, 3);
          c.fillStyle = '#22c55e';
          c.fillRect(p.x - 10, p.y + 3, 20 * pr, 3);
        }
        if (pub === 'scheduled' && job.publish.scheduledAt && this.cam.zoom > 0.9) {
          const d = new Date(job.publish.scheduledAt);
          const today = new Date().toDateString() === d.toDateString();
          const label = `⏰ ${today ? '' : d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }) + ' '}${d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`;
          const q = this.toScreen(p.x, p.y - 22);
          this._pendingTags = this._pendingTags || [];
          this._pendingTags.push(() => this._tag(q.x, q.y, label));
        }
      }
      const s = this.toScreen(p.x, p.y - 5);
      this.hits.push({ x: s.x, y: s.y, r: 16, jobId: job.id, token: true });
    }

    _ring(x, y, color) {
      const c = this.ctx;
      c.strokeStyle = color;
      c.lineWidth = 2;
      c.globalAlpha = 0.6 + Math.sin(this.t * 5) * 0.3;
      c.beginPath();
      c.ellipse(x, y, 16, 8, 0, 0, Math.PI * 2);
      c.stroke();
      c.globalAlpha = 1;
    }

    _person(x, y, o) {
      const c = this.ctx;
      c.save();
      c.translate(x, y);
      if (o.flip) c.scale(-1, 1);
      // bayangan
      c.fillStyle = 'rgba(0,0,0,.2)';
      c.beginPath();
      c.ellipse(0, 0, 10, 5, 0, 0, Math.PI * 2);
      c.fill();
      const swing = o.walking ? Math.sin(o.walkPhase) * 3 : 0;
      c.fillStyle = '#334155';
      c.fillRect(-5 + swing, -12, 4, 12);
      c.fillRect(1 - swing, -12, 4, 12);
      const by = o.bob;
      // badan
      c.fillStyle = o.shirt;
      roundRect(c, -8, -29 + by, 16, 19, 5);
      c.fill();
      // lengan
      c.fillStyle = shade(o.shirt, -0.15);
      if (o.carry) {
        c.fillRect(-9, -24 + by, 18, 4);
      } else {
        c.fillRect(-10, -26 + by - (o.walking ? swing / 2 : 0), 3, 11);
        c.fillRect(7, -26 + by + (o.walking ? swing / 2 : 0), 3, 11);
      }
      if (o.carry && !o.back) {
        c.fillStyle = '#fbbf24';
        c.fillRect(-7, -27 + by, 14, 10);
        c.strokeStyle = 'rgba(0,0,0,.3)';
        c.strokeRect(-7, -27 + by, 14, 10);
      }
      // kepala
      c.fillStyle = o.skin;
      c.beginPath();
      c.arc(0, -36 + by, 7.5, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = o.hair;
      if (o.back) {
        c.beginPath();
        c.arc(0, -36.5 + by, 7.6, 0, Math.PI * 2);
        c.fill();
      } else {
        c.beginPath();
        c.arc(0, -37 + by, 7.6, Math.PI, Math.PI * 2);
        c.fill();
        c.fillStyle = '#111827';
        c.fillRect(-3.5, -36 + by, 1.8, 2);
        c.fillRect(1.7, -36 + by, 1.8, 2);
        if (o.glasses) {
          c.strokeStyle = '#111827';
          c.lineWidth = 0.8;
          c.strokeRect(-4.6, -37 + by, 3.8, 3.4);
          c.strokeRect(0.8, -37 + by, 3.8, 3.4);
        }
      }
      if (o.headset) {
        c.strokeStyle = '#111827';
        c.lineWidth = 1.6;
        c.beginPath();
        c.arc(0, -37 + by, 8.6, Math.PI * 1.05, Math.PI * 1.95);
        c.stroke();
        c.fillStyle = '#111827';
        c.fillRect(-9.5, -38 + by, 3, 5);
        c.fillRect(6.5, -38 + by, 3, 5);
        if (!o.back) {
          c.beginPath();
          c.moveTo(-8, -34 + by);
          c.quadraticCurveTo(-7, -29 + by, -2, -30 + by);
          c.stroke();
        }
      }
      if (o.cap) {
        c.fillStyle = '#111827';
        c.beginPath();
        c.ellipse(0, -42 + by, 8, 3.5, 0, Math.PI, Math.PI * 2);
        c.fill();
        c.fillRect(-8, -42.5 + by, 16, 2);
      }
      c.restore();
    }

    _idleBubble(room, si, sp, overlays) {
      const key = `${room.div.id}:${si}`;
      let ib = this.idleBubbles.get(key);
      if (!ib || this.t > ib.until + ib.gap) {
        ib = { start: this.t + Math.random() * 6, until: 0, gap: 8 + Math.random() * 12, text: ['☕', '💤', '🎧', '📱', '🤔'][Math.floor(Math.random() * 5)] };
        ib.until = ib.start + 2.2;
        this.idleBubbles.set(key, ib);
      }
      if (this.t >= ib.start && this.t <= ib.until) {
        overlays.push({ prio: 1, draw: () => this._tag(sp.x + 10, sp.y - 4, ib.text, true) });
      }
    }

    _bubble(x, y, job, st, color, selected, isError, staff) {
      const c = this.ctx;
      const compact = this.cam.zoom < 0.55;
      if (compact) {
        this._tag(x, y, isError ? '❗' : st.emoji, true);
        return;
      }
      const title = `${st.emoji} ${job.title || job.topic || 'Ide baru'}`;
      const act = isError ? `Gagal: ${job.error || ''}` : job.activity || '';
      c.font = '600 11px system-ui, sans-serif';
      const l1 = fitText(c, title, 210);
      c.font = '11px system-ui, sans-serif';
      const lines2 = wrap(c, act, 210, 2);
      c.font = '600 11px system-ui, sans-serif';
      let wMax = c.measureText(l1).width;
      c.font = '11px system-ui, sans-serif';
      for (const l of lines2) wMax = Math.max(wMax, c.measureText(l).width);
      const bw = Math.min(230, wMax + 16);
      const bh = 18 + lines2.length * 14 + 6;
      const bx = x - bw / 2;
      const by = y - bh - 8;
      c.fillStyle = isError ? '#fef2f2' : '#ffffff';
      c.strokeStyle = selected ? '#facc15' : color;
      c.lineWidth = selected ? 2.5 : 1.5;
      roundRect(c, bx, by, bw, bh, 8);
      c.fill();
      c.stroke();
      c.beginPath();
      c.moveTo(x - 6, by + bh);
      c.lineTo(x, by + bh + 7);
      c.lineTo(x + 6, by + bh);
      c.closePath();
      c.fill();
      c.textAlign = 'left';
      c.fillStyle = '#0f172a';
      c.font = '600 11px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
      c.fillText(l1, bx + 8, by + 15);
      c.fillStyle = isError ? '#b91c1c' : '#475569';
      c.font = '11px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
      lines2.forEach((l, i) => c.fillText(l, bx + 8, by + 30 + i * 14));
      this.hits.push({ x, y: by + bh / 2, r: Math.max(24, bw / 2), staff, bubble: true });
    }

    _tag(x, y, text, round) {
      const c = this.ctx;
      c.font = '11px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
      const w = c.measureText(text).width + 12;
      c.fillStyle = round ? 'rgba(255,255,255,.92)' : 'rgba(15,23,42,.72)';
      roundRect(c, x - w / 2, y - 9, w, 18, 9);
      c.fill();
      c.fillStyle = round ? '#0f172a' : '#e2e8f0';
      c.textAlign = 'center';
      c.fillText(text, x, y + 4);
    }

    _roomLabel(x, y, room, sub) {
      const c = this.ctx;
      if (this.cam.zoom < 0.55) {
        c.font = '700 11px system-ui, sans-serif';
        const nm = fitText(c, room.div.name, 140);
        const w0 = c.measureText(nm).width + 16;
        c.fillStyle = 'rgba(15,23,42,.88)';
        c.strokeStyle = room.color;
        c.lineWidth = 2;
        roundRect(c, x - w0 / 2, y - 10, w0, 20, 10);
        c.fill();
        c.stroke();
        c.textAlign = 'center';
        c.fillStyle = '#f8fafc';
        c.fillText(nm, x, y + 4);
        return;
      }
      c.font = '700 13px system-ui, sans-serif';
      const name = fitText(c, room.div.name, 240);
      const w1 = c.measureText(name).width;
      c.font = '11px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
      const w2 = c.measureText(sub).width;
      const w = Math.max(w1, w2) + 24;
      c.fillStyle = 'rgba(15,23,42,.88)';
      c.strokeStyle = room.color;
      c.lineWidth = 2;
      roundRect(c, x - w / 2, y - 22, w, 40, 10);
      c.fill();
      c.stroke();
      c.textAlign = 'center';
      c.fillStyle = '#f8fafc';
      c.font = '700 13px system-ui, sans-serif';
      c.fillText(name, x, y - 6);
      c.fillStyle = '#cbd5e1';
      c.font = '11px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
      c.fillText(sub, x, y + 10);
    }

    // ---------- input ----------
    _bindInput() {
      const cv = this.cv;
      const pointers = new Map();
      let down = null;
      let pinch = null;
      cv.addEventListener('pointerdown', (e) => {
        cv.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
        if (pointers.size === 1) down = { x: e.offsetX, y: e.offsetY, moved: 0 };
        if (pointers.size === 2) {
          const [a, b] = [...pointers.values()];
          pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.cam.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
        }
      });
      cv.addEventListener('pointermove', (e) => {
        const prev = pointers.get(e.pointerId);
        if (!prev) return;
        pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
        if (pointers.size === 2 && pinch) {
          const [a, b] = [...pointers.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          // Dua jari bergeser = geser layar; jarak jari berubah = zoom.
          this.cam.x -= (mx - pinch.mx) / this.cam.zoom;
          this.cam.y -= (my - pinch.my) / this.cam.zoom;
          pinch.mx = mx;
          pinch.my = my;
          this._zoomAt(mx, my, (pinch.zoom * d) / pinch.d / this.cam.zoom);
          if (down) down.moved = 99;
          return;
        }
        const dx = e.offsetX - prev.x;
        const dy = e.offsetY - prev.y;
        if (down) down.moved += Math.abs(dx) + Math.abs(dy);
        if (down && down.moved > 4) {
          this.cam.x -= dx / this.cam.zoom;
          this.cam.y -= dy / this.cam.zoom;
          this.userMoved = true;
          this._clampCam();
          cv.style.cursor = 'grabbing';
        }
      });
      const up = (e) => {
        pointers.delete(e.pointerId);
        if (pointers.size < 2) pinch = null;
        if (pointers.size === 0) {
          cv.style.cursor = '';
          if (down && down.moved <= 4) this._click(e.offsetX, e.offsetY);
          down = null;
        }
      };
      cv.addEventListener('pointerup', up);
      // Sorot grid kosong yang ditunjuk kursor (hanya saat tidak menyeret).
      cv.addEventListener('pointermove', (e) => {
        if (e.buttons) return;
        let key = null;
        for (const h of [...this.hits].reverse()) {
          if (h.poly && pointInPoly(e.offsetX, e.offsetY, h.poly)) {
            if (h.emptySlot) key = `${h.floor}:${h.slot}`;
            break;
          }
        }
        this.hoverSlot = key;
        cv.style.cursor = key ? 'pointer' : '';
      });
      cv.addEventListener('pointerleave', () => {
        this.hoverSlot = null;
      });
      cv.addEventListener('pointercancel', (e) => {
        pointers.delete(e.pointerId);
        down = null;
        pinch = null;
      });
      cv.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          if (e.ctrlKey || e.metaKey) {
            // Cubit di trackpad (dikirim browser sebagai Ctrl + scroll) atau Ctrl + scroll mouse: zoom.
            const dy = Math.max(-30, Math.min(30, e.deltaY));
            this._zoomAt(e.offsetX, e.offsetY, Math.exp(-dy * 0.01));
          } else {
            // Scroll mouse atau geser dua jari di trackpad: geser layar.
            this.cam.x += e.deltaX / this.cam.zoom;
            this.cam.y += e.deltaY / this.cam.zoom;
            this.userMoved = true;
            this._clampCam();
          }
        },
        { passive: false },
      );
      // Safari mengirim cubit trackpad sebagai gesture event, bukan wheel.
      let gz = null;
      cv.addEventListener('gesturestart', (e) => {
        e.preventDefault();
        gz = this.cam.zoom;
      });
      cv.addEventListener('gesturechange', (e) => {
        e.preventDefault();
        if (gz === null) return;
        const r = cv.getBoundingClientRect();
        this._zoomAt(e.clientX - r.left, e.clientY - r.top, (gz * e.scale) / this.cam.zoom);
      });
      cv.addEventListener('gestureend', () => {
        gz = null;
      });
    }

    _zoomAt(sx, sy, factor) {
      const before = this.toWorld(sx, sy);
      // Mode per lantai: batas bawah ditentukan _clampCam (ukuran lantai penuh), bukan angka tetap.
      this.cam.zoom = Math.max(this.view === 'floor' ? 0.05 : 0.25, Math.min(3, this.cam.zoom * factor));
      const after = this.toWorld(sx, sy);
      this.cam.x += before.x - after.x;
      this.cam.y += before.y - after.y;
      this.userMoved = true;
      this._clampCam();
    }

    _click(x, y) {
      const near = (pred) => {
        let best = null;
        for (const h of this.hits) {
          if (!pred(h) || h.poly) continue;
          const d = Math.hypot(h.x - x, h.y - y);
          if (d <= h.r && (!best || d < best.d)) best = { d, h };
        }
        return best && best.h;
      };
      const call = (fn, ...a) => this.opts[fn] && this.opts[fn](...a);
      // Urutan: berkas → karakter → gelembung → asisten → CEO → teknisi server → ruangan/papan reklame
      const token = near((h) => h.token);
      if (token) return call('onSelectJob', token.jobId);
      const staff = near((h) => h.staff && !h.bubble) || near((h) => h.staff && h.bubble);
      if (staff) return call('onSelectStaff', staff.staff.divisionId, staff.staff.stage);
      const shelf = near((h) => h.shelf);
      if (shelf) return call('onSelectShelf', shelf.divisionId);
      if (near((h) => h.assistant)) return call('onSelectAssistant');
      if (near((h) => h.external)) return call('onSelectExternal');
      if (near((h) => h.ceo)) return call('onSelectCeo');
      if (near((h) => h.server)) return call('onSelectServer');
      for (const h of [...this.hits].reverse()) {
        if (h.poly && pointInPoly(x, y, h.poly)) {
          if (h.emptySlot) return call('onSelectEmptySlot', h.floor, h.slot);
          if (h.billboard) return call('onSelectBillboard');
          if (h.server) return call('onSelectServer');
          if (h.ceo) return this.opts.onSelectCeo && this.opts.onSelectCeo();
          return this.opts.onSelectDivision && this.opts.onSelectDivision(h.divisionId);
        }
      }
    }
  }

  // ---------- helper ----------
  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }
  function fitText(c, s, max) {
    s = String(s || '');
    if (c.measureText(s).width <= max) return s;
    while (s.length > 1 && c.measureText(s + '…').width > max) s = s.slice(0, -1);
    return s + '…';
  }
  function wrap(c, s, max, maxLines) {
    const words = String(s || '').split(/\s+/);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const test = cur ? cur + ' ' + w : w;
      if (c.measureText(test).width > max && cur) {
        lines.push(cur);
        cur = w;
        if (lines.length === maxLines) break;
      } else cur = test;
    }
    if (lines.length < maxLines && cur) lines.push(cur);
    if (lines.length === maxLines) {
      const usedWords = lines.join(' ').split(/\s+/).length;
      if (usedWords < words.length) lines[maxLines - 1] = fitText(c, lines[maxLines - 1] + ' …', max);
    }
    return lines.map((l) => fitText(c, l, max));
  }
  function pointInPoly(x, y, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  window.Office = Office;
  window.PixelLed = { draw: drawPixelText, width: pixelTextWidth, on: LED_ON, off: LED_OFF };
  window.OFFICE_STATIONS = STATIONS;
  window.OFFICE_SOCIAL = SOCIAL;
})();
