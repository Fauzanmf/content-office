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
  ];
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
      const layoutChanged = !this.rooms || divisions.map((d) => d.id).join() !== this.divisions.map((d) => d.id).join();
      if (!initial && this.rules && rules.length > this.rules.length) {
        const fresh = rules.filter((r) => !this.rules.some((o) => o.id === r.id));
        if (fresh.length) this.ceoNews = { text: `📌 Aturan baru: ${fresh[fresh.length - 1].text}`, until: this.t + 5 };
      }
      this.rules = rules;
      this.divisions = divisions;
      this.jobs = jobs;
      this._layout();
      for (const j of jobs) {
        const p = this.prev.get(j.id);
        if (!initial && p) this._detectTransition(p, j);
        this.prev.set(j.id, { stageIndex: j.stageIndex, status: j.status });
      }
      if (layoutChanged && !this.userMoved) this.fit();
    }
    select(jobId) {
      this.selectedJob = jobId;
    }
    selectStaff(key) {
      this.selectedStaff = key;
    }

    // Memo terbang dari meja CEO ke staf, lalu staf menjawab.
    memo({ divisionId, stage, kind }) {
      const room = this.roomById && this.roomById.get(divisionId);
      const si = STATIONS.findIndex((s) => s.id === stage);
      if (!room || si < 0 || !this.ceo) return;
      const from = P(this.ceo.ox + 5.0, this.ceo.oy + 3.2, 60);
      const st = this._staffState(room, si);
      const to = P(room.ox + st.x, room.oy + st.y, 50);
      const reply = { redo: '🔁 Siap, saya kerjakan ulang!', directive: '👍 Siap, CEO!', note: '📌 Dicatat, CEO!' }[kind] || '👍 Siap!';
      this.memos.push({ from, to, t0: this.t, dur: 1.4, key: `${divisionId}:${si}`, reply });
      this.ceoNews = { text: `📣 Arahan untuk ${STATIONS[si].label} · ${room.div.name}`, until: this.t + 2.5 };
    }

    _layout() {
      // Ruang CEO di tengah; divisi mengelilinginya (yang terdekat diisi lebih dulu).
      const ring = [[1, 0], [0, 1], [2, 1], [1, 2], [0, 0], [2, 0], [0, 2], [2, 2]];
      const slot = (i) => (i < ring.length ? ring[i] : [(i - ring.length) % 3, 3 + Math.floor((i - ring.length) / 3)]);
      const at = ([c, r]) => ({ ox: c * (RW + GAP), oy: r * (RD + GAP) });
      this.ceo = { ...at([1, 1]), ceo: true, color: '#ca8a04' };
      this.rooms = this.divisions.map((d, i) => ({
        div: d,
        ...at(slot(i)),
        color: /^#[0-9a-f]{6}$/i.test(d.color || '') ? d.color : '#6366f1',
      }));
      this.roomById = new Map(this.rooms.map((r) => [r.div.id, r]));
      // Batas gedung (pelat lantai) dan taman di sekitarnya.
      const all = [this.ceo, ...this.rooms];
      const x0 = Math.min(...all.map((r) => r.ox)) - 1.5;
      const y0 = Math.min(...all.map((r) => r.oy)) - 1.5;
      const x1 = Math.max(...all.map((r) => r.ox + RW)) + 1.5;
      const y1 = Math.max(...all.map((r) => r.oy + RD)) + 1.5;
      this.building = { x0, y0, x1, y1 };
      this._makeGarden();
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
        const target = done ? SHELF.hand : STATIONS[job.stageIndex].hand;
        this._queueAnim(room, from, job.id, [st.seat, HUB, target, HUB, st.seat], {
          carryFrom: 0,
          revealAfter: 1,
          confetti: done,
        });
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
      const st = STATIONS[si];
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
    }

    _bounds(rooms) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const r of rooms) {
        for (const [x, y, z] of [[r.ox - 0.3, r.oy - 0.3, WALL_H + 50], [r.ox + RW, r.oy - 0.3, WALL_H + 50], [r.ox - 0.3, r.oy + RD, WALL_H + 50], [r.ox + RW, r.oy + RD, 0]]) {
          const p = P(x, y, z);
          minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
          minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
        }
      }
      return { minX, minY, maxX, maxY };
    }

    fit(rooms) {
      let b;
      if (!rooms && this.building) {
        // Seluruh gedung + sedikit taman di sekelilingnya.
        const { x0, y0, x1, y1 } = this.building;
        const pts = [P(x0 - 3, y0 - 3, WALL_H + 60), P(x1 + 3, y0 - 3, WALL_H + 60), P(x0 - 3, y1 + 3, 0), P(x1 + 3, y1 + 3, 0)];
        b = { minX: Math.min(...pts.map((p) => p.x)), maxX: Math.max(...pts.map((p) => p.x)), minY: Math.min(...pts.map((p) => p.y)), maxY: Math.max(...pts.map((p) => p.y)) };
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
      const zoom = Math.max(0.3, Math.min(1.6, Math.min((this.w - 40) / bw, (this.h - 40) / bh)));
      this.cam = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, zoom };
    }

    focusCeo() {
      if (!this.ceo) return;
      this.userMoved = true;
      this.fit([this.ceo]);
    }

    focusDivision(id) {
      const r = this.roomById && this.roomById.get(id);
      if (!r) return;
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

    _draw() {
      const c = this.ctx;
      const { dpr, w, h } = this;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      // Lapangan rumput
      c.fillStyle = '#6dbb4c';
      c.fillRect(0, 0, w, h);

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

      const order = [this.ceo, ...this.rooms].sort((a, b) => a.ox + a.oy - (b.ox + b.oy));
      for (const room of order) {
        if (room.ceo) this._drawCeoRoom(room, overlays);
        else this._drawRoom(room, jobsByDiv.get(room.div.id) || [], hidden, overlays);
      }
      this._drawTrees(false);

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
      overlays.sort((a, b) => (a.prio || 0) - (b.prio || 0));
      for (const o of overlays) o.draw();
    }

    _drawGround() {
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
      // Pelat lantai gedung
      this.box(x0, y0, -14, x1 - x0, y1 - y0, 14, '#94a3b8', { top: '#d6dde6', faceX: '#7c8a9c', faceY: '#a3b0c0' });
      // Dinding kaca gedung (sisi belakang)
      const GH = WALL_H + 40;
      const glass = 'rgba(186,230,253,0.45)';
      this.poly([P(x0, y0, 0), P(x1, y0, 0), P(x1, y0, GH), P(x0, y0, GH)], glass);
      this.poly([P(x0, y0, 0), P(x0, y1, 0), P(x0, y1, GH), P(x0, y0, GH)], 'rgba(147,197,253,0.4)');
      c.strokeStyle = 'rgba(71,85,105,.55)';
      c.lineWidth = 1.5;
      for (let x = x0; x <= x1 + 0.01; x += 2) {
        const a = P(x, y0, 0), b = P(x, y0, GH);
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
      }
      for (let y = y0; y <= y1 + 0.01; y += 2) {
        const a = P(x0, y, 0), b = P(x0, y, GH);
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
      }
      for (const zz of [0, GH]) {
        const a = P(x0, y1, zz), b = P(x0, y0, zz), d = P(x1, y0, zz);
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.lineTo(d.x, d.y); c.stroke();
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
      const t = this.t;
      const W = (x, y, z) => P(ox + x, oy + y, z);
      const rules = (this.rules || []).filter((r) => r.active !== false);
      const dos = rules.filter((r) => r.type === 'do').length;
      const donts = rules.filter((r) => r.type === 'dont').length;

      // Lantai parket + karpet
      for (let x = 0; x < RW; x++) for (let y = 0; y < RD; y++) this.poly([W(x, y), W(x + 1, y), W(x + 1, y + 1), W(x, y + 1)], (x + y) % 2 ? '#c08a52' : '#b57d45');
      this.poly([W(2.2, 2.2), W(7.8, 2.2), W(7.8, 6.6), W(2.2, 6.6)], '#7f1d1d');
      this.poly([W(2.5, 2.5), W(7.5, 2.5), W(7.5, 6.3), W(2.5, 6.3)], null, '#facc15');
      // Dinding
      this.box(ox - 0.25, oy - 0.25, 0, RW + 0.25, 0.25, WALL_H, '#f5efe3', { faceY: '#efe6d3', top: '#a16207' });
      this.box(ox - 0.25, oy, 0, 0.25, RD, WALL_H, '#f5efe3', { faceX: '#e3d6bb', top: '#a16207' });
      this.poly([W(0, 0, 0), W(RW, 0, 0), W(RW, 0, 8), W(0, 0, 8)], '#ca8a04');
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
      });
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
      objs.sort((a, b) => a.depth - b.depth);
      for (const o of objs) o.fn();

      // Label & keterangan papan
      const lab = W(RW / 2, -0.3, WALL_H + 22);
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
      const corners = [W(0, 0), W(RW, 0), W(RW, RD), W(0, RD)].map((q) => this.toScreen(q.x, q.y));
      this.hits.push({ poly: corners, ceo: true });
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
      // Rak selesai
      const doneJobs = jobs.filter((j) => j.status === 'done');
      add(0.3 + 6.5, () => {
        this.box(ox + 0.02, oy + 5.4, 0, 0.45, 2.2, 66, '#7c4a24');
        const books = Math.min(doneJobs.length, 12);
        const cols = ['#f43f5e', '#f59e0b', '#10b981', '#3b82f6', '#a855f7', '#14b8a6'];
        for (let k = 0; k < books; k++) {
          const yy = 5.55 + (k % 4) * 0.5;
          const zz = 6 + Math.floor(k / 4) * 20;
          this.poly([W(0.48, yy, zz), W(0.48, yy + 0.35, zz), W(0.48, yy + 0.35, zz + 16), W(0.48, yy, zz + 16)], cols[k % cols.length]);
        }
      });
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
      const visibleJobs = jobs.filter((j) => !hidden.has(j.id) && j.status !== 'cancelled' && j.status !== 'done');
      const stacks = new Map();
      for (const j of visibleJobs) {
        let spot;
        let kind = j.status;
        if (j.stageIndex === 0 && j.status === 'queued' && (!j.stages || j.stages.brainstorm.status === 'pending')) spot = { ...INBOX.drop, key: 'inbox' };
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
        draw: () => this._roomLabel(ls.x, ls.y, room, `⚙️ ${running} jalan · ⏳ ${queued} antre · ✔ ${doneJobs.length} selesai${failed ? ` · ❗${failed}` : ''}`),
      });
      if (this.cam.zoom > 0.75) {
        for (const st of STATIONS) {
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
      const col = kind === 'error' ? '#ef4444' : kind === 'running' ? '#fbbf24' : '#fde68a';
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
          pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.cam.zoom };
        }
      });
      cv.addEventListener('pointermove', (e) => {
        const prev = pointers.get(e.pointerId);
        if (!prev) return;
        pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
        if (pointers.size === 2 && pinch) {
          const [a, b] = [...pointers.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          this._zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, (pinch.zoom * d) / pinch.d / this.cam.zoom);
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
      cv.addEventListener('pointercancel', (e) => {
        pointers.delete(e.pointerId);
        down = null;
        pinch = null;
      });
      cv.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          this._zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015));
        },
        { passive: false },
      );
    }

    _zoomAt(sx, sy, factor) {
      const before = this.toWorld(sx, sy);
      this.cam.zoom = Math.max(0.25, Math.min(3, this.cam.zoom * factor));
      const after = this.toWorld(sx, sy);
      this.cam.x += before.x - after.x;
      this.cam.y += before.y - after.y;
      this.userMoved = true;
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
      // Urutan: berkas → karakter → gelembung → CEO → ruangan
      const token = near((h) => h.token);
      if (token) return this.opts.onSelectJob && this.opts.onSelectJob(token.jobId);
      const staff = near((h) => h.staff && !h.bubble) || near((h) => h.staff && h.bubble);
      if (staff) return this.opts.onSelectStaff && this.opts.onSelectStaff(staff.staff.divisionId, staff.staff.stage);
      if (near((h) => h.ceo)) return this.opts.onSelectCeo && this.opts.onSelectCeo();
      for (const h of [...this.hits].reverse()) {
        if (h.poly && pointInPoly(x, y, h.poly)) {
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
  window.OFFICE_STATIONS = STATIONS;
})();
