/* Kantor Digital — panel kontrol & koneksi realtime. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const S = {
    mode: null,
    stages: [],
    limits: null,
    divisions: [],
    rules: [],
    jobs: new Map(),
    selectedJob: null,
    staff: null,
    editingDivision: null,
    es: null,
    monitor: null,
    usage: null,
    sessions: [],
    settings: null,
    assistant: { busy: false, activity: '', messages: [], hasSession: false },
    tab: null, // tab yang sedang terbuka di modal; null = modal tertutup
    social: null,
    sosmed: { divisionId: null, view: 'queue', jobId: null, staff: false, formFor: null },
    shelf: { divisionId: null, jobId: null, filter: '' },
  };

  // ---------- util ----------
  function el(tag, props = {}, children = []) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'style') n.style.cssText = v;
      else n.setAttribute(k, v);
    }
    for (const c of [].concat(children)) if (c !== null && c !== undefined && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
    return n;
  }
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
    if (res.status === 401 && path !== '/api/login') {
      showLogin();
      throw new Error('Belum login');
    }
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : await res.text();
    if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
    return data;
  }
  const fmtDur = (ms) => {
    if (!ms || ms < 0) return '';
    const s = Math.round(ms / 1000);
    if (s < 60) return `${s} dtk`;
    const m = Math.floor(s / 60);
    return m < 60 ? `${m} mnt ${s % 60} dtk` : `${Math.floor(m / 60)} j ${m % 60} mnt`;
  };
  const fmtSize = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b > 1e3 ? `${Math.round(b / 1e3)} KB` : `${b} B`);
  const fmtTime = (t) => new Date(t).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const STATUS_LABEL = { queued: 'Antre', running: 'Dikerjakan', restoring: 'Memulihkan arsip', done: 'Selesai', error: 'Gagal', cancelled: 'Dibatalkan' };
  const divOf = (id) => S.divisions.find((d) => d.id === id);
  const jobsSorted = () => [...S.jobs.values()].sort((a, b) => b.createdAt - a.createdAt);

  // ---------- kantor ----------
  const office = new window.Office($('office'), {
    onFloorChange: (info) => {
      if (info.view === 'floor') storeSet(FLOOR_KEY, String(info.floor));
      renderLift();
    },
    onSelectEmptySlot: (floor, slot) => {
      if (S.selectedJob) closeJob();
      switchTab('ceo');
      openDivisionForm(null, { floor, slot });
    },
    onSelectJob: (id) => openJob(id),
    onSelectDivision: (id) => {
      $('cmdDivision').value = id;
      switchTab('command');
      office.focusDivision(id);
    },
    onSelectStaff: (divisionId, stage) => (stage === S.stages.length ? openSocial(divisionId, { staff: true, view: 'queue' }) : openStaff(divisionId, stage)),
    onSelectShelf: (divisionId) => openShelf(divisionId),
    onSelectExternal: () => openExternal(),
    onSelectCeo: () => {
      if (S.selectedJob) closeJob();
      switchTab('ceo');
      office.focusCeo();
    },
    onSelectServer: () => {
      if (S.selectedJob) closeJob();
      switchTab('server');
      office.focusServer();
    },
    onSelectAssistant: () => {
      if (S.selectedJob) closeJob();
      switchTab('assistant');
      setTimeout(() => $('chatInput').focus(), 50);
    },
    onSelectBillboard: () => {
      if (S.selectedJob) closeJob();
      switchTab('ceo');
      $('companySection').scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(() => $('coName').focus(), 300);
    },
  });
  $('fitBtn').onclick = () => office.resetView();
  window.kantor = { office, state: S };

  // ---------- tampilan: klasik atau per lantai ----------
  let viewApplied = false;
  const VIEW_KEY = 'kantor.view';
  const FLOOR_KEY = 'kantor.floor';
  function storeGet(k) {
    try { return localStorage.getItem(k); } catch { return null; }
  }
  function storeSet(k, v) {
    try { localStorage.setItem(k, v); } catch { /* penyimpanan dimatikan: pilihan tidak diingat */ }
  }
  const HINT_CLASSIC = 'Klik karakter, rak, atau ruangan untuk membuka detail · seret atau geser dua jari untuk menggeser · cubit atau Ctrl + scroll untuk zoom';
  const HINT_FLOOR = 'Klik ruangan atau grid kosong · cubit atau Ctrl + scroll untuk zoom, lalu seret untuk menggeser · pindah lantai lewat tombol naik dan turun di kanan';
  const floorName = (f) => (S.floors && S.floors[f] && S.floors[f].name) || '';
  const floorLabel = (f) => (f === 'atap' ? 'Atap' : `Lantai ${f}`) + (f !== 'atap' && floorName(f) ? `: ${floorName(f)}` : '');

  function applyView(mode, persist = true) {
    const saved = storeGet(FLOOR_KEY); // dibaca sebelum setView, yang ikut memicu penyimpanan
    office.setView(mode);
    if (mode === 'floor') {
      if (saved) office.setFloor(saved === 'atap' ? 'atap' : Number(saved));
    }
    $('viewClassic').setAttribute('aria-pressed', String(mode !== 'floor'));
    $('viewFloor').setAttribute('aria-pressed', String(mode === 'floor'));
    $('officeHint').textContent = mode === 'floor' ? HINT_FLOOR : HINT_CLASSIC;
    if (persist) storeSet(VIEW_KEY, mode);
    renderLift();
  }
  $('viewClassic').onclick = () => applyView('classic');
  $('viewFloor').onclick = () => applyView('floor');

  // Lantai yang punya video gagal (keadaan nyata); Atap ikut bila Ruang Server menandai masalah.
  function troubledFloors() {
    const out = new Set();
    for (const j of S.jobs.values()) {
      if (j.status !== 'error') continue;
      const r = office.roomById && office.roomById.get(j.divisionId);
      if (r && r.floor) out.add(r.floor);
    }
    if (!$('serverDot').classList.contains('hidden')) out.add('atap');
    return out;
  }

  // Kontrol lantai: tombol naik, layar LED merah berisi lantai aktif, tombol turun.
  // Titik merah pada tombol menandai ada lantai bermasalah ke arah itu.
  const CHEVRON = (up) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${up ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'}"/></svg>`;
  const floorRank = (f) => (f === 'atap' ? Infinity : f);

  function drawLiftLed(text) {
    const cv = $('liftLed');
    if (!cv || !window.PixelLed) return;
    const g = cv.getContext('2d');
    const cell = text.length > 2 ? 2 : 3; // "ATAP" lebih lebar dari angka
    const dpr = window.devicePixelRatio || 1;
    const w = 54, h = 31;
    if (cv.width !== w * dpr) {
      cv.width = w * dpr;
      cv.height = h * dpr;
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0b0f14';
    g.fillRect(0, 0, w, h);
    const tw = window.PixelLed.width(text, cell);
    window.PixelLed.draw(g, text, Math.round((w - tw) / 2), Math.round((h - 7 * cell) / 2), cell);
  }

  function renderLift() {
    const lift = $('lift');
    const on = office.view === 'floor';
    lift.classList.toggle('hidden', !on);
    if (!on) return;
    const n = office.floorCount || 1;
    if (!$('liftLed')) {
      // Dibangun sekali, supaya fokus keyboard tidak hilang saat layar diperbarui.
      const step = (up) => {
        const b = el('button', { type: 'button', class: 'step', 'data-step': up ? 'up' : 'down' });
        b.innerHTML = CHEVRON(up); // SVG statis, tanpa data pengguna
        b.append(el('i', { class: 'flr-dot hidden', 'aria-hidden': 'true' }));
        return b;
      };
      lift.append(
        step(true),
        el('canvas', { id: 'liftLed', class: 'lift-led', role: 'img' }),
        el('span', { id: 'liftNow', class: 'sr-only', 'aria-live': 'polite' }),
        step(false),
      );
    }
    const f = office.floor;
    const upTo = f === 'atap' ? null : f === n ? 'atap' : f + 1;
    const downTo = f === 'atap' ? n : f > 1 ? f - 1 : null;
    const bad = troubledFloors();
    const setStep = (b, to, up) => {
      const word = up ? 'Naik' : 'Turun';
      const warn = [...bad].some((x) => (up ? floorRank(x) > floorRank(f) : floorRank(x) < floorRank(f)));
      const label = to == null ? `${word}: tidak ada lantai lagi` : `${word} ke ${floorLabel(to)}${warn ? ', ada lantai yang perlu perhatian' : ''}`;
      b.title = label;
      b.setAttribute('aria-label', label);
      b.disabled = to == null;
      b.onclick = to == null ? null : () => office.setFloor(to);
      b.querySelector('.flr-dot').classList.toggle('hidden', !warn);
    };
    const upBtn = lift.querySelector('[data-step="up"]');
    const downBtn = lift.querySelector('[data-step="down"]');
    const had = document.activeElement;
    setStep(upBtn, upTo, true);
    setStep(downBtn, downTo, false);
    // Tombol yang sedang difokus jadi nonaktif di ujung gedung: pindahkan fokus ke tombol arah sebaliknya.
    if (had && had.disabled && (had === upBtn || had === downBtn)) (had === upBtn ? downBtn : upBtn).focus();
    const now = floorLabel(f) + (bad.has(f) ? ', perlu perhatian' : '');
    $('liftLed').setAttribute('aria-label', `Lantai aktif: ${now}`);
    if ($('liftNow').textContent !== now) $('liftNow').textContent = now;
    drawLiftLed(f === 'atap' ? 'ATAP' : String(f));
  }

  // ---------- login ----------
  function showLogin() {
    $('login').classList.remove('hidden');
    if (S.es) {
      S.es.close();
      S.es = null;
    }
    setTimeout(() => $('tokenInput').focus(), 50);
  }
  $('loginForm').onsubmit = async (e) => {
    e.preventDefault();
    $('loginError').textContent = '';
    try {
      await api('/api/login', { method: 'POST', body: { token: $('tokenInput').value } });
      $('login').classList.add('hidden');
      $('tokenInput').value = '';
      connect();
    } catch (err) {
      $('loginError').textContent = err.message;
    }
  };
  $('logoutBtn').onclick = async () => {
    await api('/api/logout', { method: 'POST', body: {} }).catch(() => {});
    showLogin();
  };

  // ---------- realtime ----------
  let reconnectTimer = null;
  function connect() {
    if (S.es) S.es.close();
    const es = new EventSource('/api/events');
    S.es = es;
    es.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'snapshot') {
        const st = msg.state;
        S.mode = st.mode;
        S.stages = st.stages;
        S.limits = st.limits;
        S.claudeLimit = st.claudeLimit || null;
        S.divisions = st.divisions;
        S.rules = st.rules || [];
        S.floors = st.floors || {};
        office.setFloors(S.floors);
        S.jobs = new Map(st.jobs.map((j) => [j.id, j]));
        S.settings = st.settings;
        S.modelChoices = st.modelChoices || [];
        S.archiveEnabled = !!st.archiveEnabled;
        S.defaultModels = st.defaultModels || {};
        S.usage = st.usage;
        S.sessions = st.sessions || [];
        S.monitor = st.monitor;
        S.assistant = st.assistant || S.assistant;
        S.social = st.social || null;
        office.setSettings(S.settings);
        office.setSocial(S.social);
        office.setUsage(S.usage);
        office.setMonitor(S.monitor);
        office.setAssistant(S.assistant);
        office.setData(S.divisions, jobsSorted(), true, S.rules);
        if (!viewApplied) {
          viewApplied = true;
          if (storeGet(VIEW_KEY) === 'floor') applyView('floor', false);
        }
        renderLift();
        renderAll();
        renderCompany(true);
        renderSocial();
        handleOauthReturn();
        renderAssistant();
        renderServer();
      } else if (msg.type === 'job') {
        S.jobs.set(msg.job.id, msg.job);
        scheduleRender(msg.job.id);
      } else if (msg.type === 'jobDeleted') {
        S.jobs.delete(msg.id);
        if (S.selectedJob === msg.id) closeJob();
        scheduleRender();
      } else if (msg.type === 'division') {
        const i = S.divisions.findIndex((d) => d.id === msg.division.id);
        if (i >= 0) S.divisions[i] = msg.division;
        else S.divisions.push(msg.division);
        scheduleRender();
      } else if (msg.type === 'floors') {
        S.floors = msg.floors || {};
        office.setFloors(S.floors);
        renderLift();
      } else if (msg.type === 'memo') {
        office.memo(msg.memo);
      } else if (msg.type === 'rules') {
        S.rules = msg.rules;
        scheduleRender();
      } else if (msg.type === 'divisionDeleted') {
        S.divisions = S.divisions.filter((d) => d.id !== msg.id);
        scheduleRender();
      } else if (msg.type === 'claudeLimit') {
        S.claudeLimit = msg.claudeLimit || null;
        renderClaudeLimit();
      } else if (msg.type === 'monitor') {
        S.monitor = msg.monitor;
        office.setMonitor(S.monitor);
        renderStats();
        if (S.tab === 'server') renderServer();
      } else if (msg.type === 'session') {
        S.sessions.push(msg.session);
        if (S.sessions.length > 100) S.sessions.shift();
        S.usage = msg.usage;
        office.setUsage(S.usage);
        if (S.tab === 'server') renderServer();
      } else if (msg.type === 'assistant') {
        S.assistant = msg.assistant;
        office.setAssistant(S.assistant);
        renderAssistant();
      } else if (msg.type === 'settings') {
        S.settings = msg.settings;
        office.setSettings(S.settings);
        renderCompany(false);
        renderSocial();
      } else if (msg.type === 'social') {
        S.social = msg.social;
        office.setSocial(S.social);
        renderSocial();
      } else if (msg.type === 'publish') {
        office.publishEvent(msg);
      }
    };
    es.onerror = () => {
      es.close();
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(async () => {
        try {
          await api('/api/me');
          connect();
        } catch {
          /* showLogin sudah dipanggil jika 401; selain itu coba lagi */
          if ($('login').classList.contains('hidden')) reconnectTimer = setTimeout(connect, 3000);
        }
      }, 1500);
    };
  }

  let renderPending = false;
  let changedJobs = new Set();
  function scheduleRender(jobId) {
    if (jobId) changedJobs.add(jobId);
    if (renderPending) return;
    renderPending = true;
    requestAnimationFrame(() => {
      renderPending = false;
      office.setData(S.divisions, jobsSorted(), false, S.rules);
      renderLift();
      renderStats();
      renderRules();
      renderDivisionSelects();
      renderDivisionList();
      renderJobList();
      if (S.selectedJob && (changedJobs.has(S.selectedJob) || !changedJobs.size)) renderJobDetail();
      if (S.staff) renderStaff();
      renderSocial();
      changedJobs = new Set();
    });
  }

  // Limit Claude tercapai: staf berhenti sementara, antrean berjalan lagi sendiri saat limit reset.
  function renderClaudeLimit() {
    const box = $('limitBanner');
    const l = S.claudeLimit;
    if (!l || !(l.until > Date.now())) {
      box.classList.add('hidden');
      box.replaceChildren();
      return;
    }
    const long = l.until - Date.now() > 20 * 3600000;
    const at = new Date(l.until).toLocaleString('id-ID', { ...(long ? { day: 'numeric', month: 'short' } : {}), hour: '2-digit', minute: '2-digit' });
    const kind = l.kind ? ` ${l.kind}` : '';
    const text = l.guessed
      ? `Limit Claude${kind} tercapai, tapi waktu resetnya tidak terbaca. Antrean dicoba lagi sekitar ${at}.`
      : `Limit Claude${kind} tercapai. Staf berhenti sampai ${at}, lalu antrean dilanjutkan otomatis.`;
    box.replaceChildren(
      el('span', { text, title: l.text || '' }),
      el('button', {
        class: 'btn small',
        type: 'button',
        text: 'Coba sekarang',
        onclick: async (ev) => {
          if (!confirm('Jalankan antrean sekarang? Bila limit belum reset, tahap pertama yang dicoba akan ditahan lagi.')) return;
          ev.target.disabled = true;
          try {
            await api('/api/claude-limit/clear', { method: 'POST' });
          } catch (e) {
            ev.target.disabled = false;
            alert(`Gagal: ${e.message}`);
          }
        },
      }),
    );
    box.classList.remove('hidden');
  }

  function renderAll() {
    renderMode();
    renderClaudeLimit();
    renderRules();
    renderStats();
    renderDivisionSelects();
    renderDivisionList();
    renderJobList();
    if (S.selectedJob) renderJobDetail();
    if (S.limits) $('limitsInfo').textContent = `Server mengerjakan maksimal ${S.limits.total} tahap sekaligus (Studio: ${S.limits.heavy}). Pekerjaan lain menunggu giliran.`;
  }

  function renderMode() {
    const b = $('modeBadge');
    const banner = $('banner');
    banner.classList.add('hidden');
    if (S.mode === 'live') {
      b.textContent = '● LIVE · Claude Code';
      b.className = 'badge live';
    } else if (S.mode === 'simulasi') {
      b.textContent = '◐ SIMULASI';
      b.className = 'badge sim';
    } else {
      b.textContent = 'Claude Code tidak ditemukan';
      b.className = 'badge bad';
      banner.textContent = 'Claude Code belum terpasang atau belum login di server. Pekerjaan akan gagal sampai ini diperbaiki (lihat README).';
      banner.classList.remove('hidden');
    }
  }

  function renderStats() {
    const all = [...S.jobs.values()].filter((j) => !j.external); // catatan dari kanal bukan hasil produksi
    const c = (s) => all.filter((j) => j.status === s).length;
    const cost = all.reduce((a, j) => a + (j.costUsd || 0), 0);
    const box = $('stats');
    box.replaceChildren(
      ...[
      el('span', { text: `${S.divisions.length} divisi` }),
      el('span', { text: `${c('running')} jalan` }),
      el('span', { text: `${c('queued')} antre` }),
      el('span', { text: `${c('done')} selesai` }),
      cost ? el('span', { title: 'Estimasi biaya dari Claude Code', text: `≈ $${cost.toFixed(2)}` }) : null,
      S.monitor
        ? el('span', {
            class: `srv-mini ${S.monitor.warnings.some((w) => w.level === 'bad') ? 'bad' : S.monitor.warnings.length ? 'warn' : ''}`,
            title: 'Keadaan server · klik untuk membuka Ruang Server',
            style: 'cursor:pointer',
            onclick: () => (switchTab('server'), office.focusServer()),
            text: `CPU ${Math.round(S.monitor.cpu)}% · RAM ${Math.round(S.monitor.mem.pct)}%${S.monitor.warnings.length ? ` · ${S.monitor.warnings.length} peringatan` : ''}`,
          })
        : null,
      ].filter(Boolean),
    );
    const dot = $('serverDot');
    const w = S.monitor ? S.monitor.warnings : [];
    dot.classList.toggle('hidden', !w.length);
    dot.classList.toggle('bad', w.some((x) => x.level === 'bad'));
  }

  // ---------- menu samping + modal ----------
  // Semua panel tampil di satu modal. Bisa dibuka dari menu samping atau dengan mengklik karakter/benda di kantor.
  const TAB_TITLE = {
    command: 'Perintah kerja',
    jobs: 'Pekerjaan',
    ceo: 'Ruang CEO',
    social: 'Manajer Sosmed',
    shelf: 'Rak Video',
    external: 'Manager Hubungan Eksternal',
    assistant: 'Asisten CEO',
    server: 'Ruang Server',
    staff: 'Arahan staf',
  };
  function switchTab(name) {
    if (name !== 'staff' && S.staff) {
      S.staff = null;
      office.selectStaff(null);
    }
    const reopen = S.tab !== name;
    S.tab = name;
    $('modalTitle').textContent = TAB_TITLE[name] || '';
    $('modal').classList.remove('hidden');
    $('modal').setAttribute('aria-hidden', 'false');
    if (reopen) document.querySelector('.modal-body').scrollTop = 0;
    document.querySelectorAll('.tab').forEach((t) => {
      const on = t.dataset.tab === name;
      t.classList.toggle('active', on);
      if (on) t.setAttribute('aria-current', 'page');
      else t.removeAttribute('aria-current');
    });
    document.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${name}`));
    if (name === 'server') renderServer();
    if (name === 'assistant') renderAssistant(true);
    if (name === 'shelf') renderShelf();
    if (name === 'external') renderExternal();
    if (name === 'social') renderSocial();
    else if (S.sosmed && S.sosmed.staff) {
      S.sosmed.staff = false;
      office.selectStaff(null);
    }
  }
  function closeModal() {
    if (!S.tab) return;
    S.tab = null;
    if (S.slotTarget) closeDivisionForm(); // jangan biarkan target grid menempel ke formulir berikutnya
    $('modal').classList.add('hidden');
    $('modal').setAttribute('aria-hidden', 'true');
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    if (S.staff) {
      S.staff = null;
      office.selectStaff(null);
    }
    if (S.sosmed && S.sosmed.staff) {
      S.sosmed.staff = false;
      office.selectStaff(null);
    }
    if (S.selectedJob) closeJob();
  }
  // Klik menu yang sedang terbuka = tutup modal.
  document.querySelectorAll('.tab').forEach((t) => (t.onclick = () => (S.tab === t.dataset.tab ? closeModal() : switchTab(t.dataset.tab))));
  $('modalClose').onclick = closeModal;
  $('modal').addEventListener('mousedown', (e) => {
    if (e.target === $('modal')) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('viewer').classList.contains('hidden')) $('viewer').classList.add('hidden');
    else if (!$('dialog').classList.contains('hidden')) closeDialog();
    else closeModal();
  });

  // ---------- perintah ----------
  function renderDivisionSelects() {
    for (const [id, emptyLabel] of [['cmdDivision', null], ['jobFilter', 'Semua divisi'], ['ruleScope', 'Semua niche']]) {
      const sel = $(id);
      const cur = sel.value;
      const opts = [];
      if (emptyLabel) opts.push(el('option', { value: id === 'ruleScope' ? 'all' : '', text: emptyLabel }));
      else if (!S.divisions.length) opts.push(el('option', { value: '', text: '— buat divisi dulu —' }));
      for (const d of S.divisions) opts.push(el('option', { value: d.id, text: id === 'ruleScope' ? `Hanya: ${d.name}` : d.name }));
      sel.replaceChildren(...opts);
      if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
    }
  }
  $('commandForm').onsubmit = async (e) => {
    e.preventDefault();
    const msg = $('cmdMsg');
    const divisionId = $('cmdDivision').value;
    if (!divisionId) {
      msg.textContent = 'Buat divisi dulu di tab Ruang CEO.';
      return;
    }
    try {
      const r = await api('/api/jobs', { method: 'POST', body: { divisionId, topic: $('cmdTopic').value, count: $('cmdCount').value } });
      msg.textContent = `${r.jobs.length} pekerjaan masuk ke kotak masuk divisi ${divOf(divisionId)?.name || ''}.`;
      $('cmdTopic').value = '';
      office.focusDivision(divisionId);
      for (const j of r.jobs) S.jobs.set(j.id, j);
      scheduleRender();
    } catch (err) {
      msg.textContent = `Gagal: ${err.message}`;
    }
  };

  // ---------- bicara dengan staf ----------
  const STAFF_FACE = ['🧠', '✍️', '🎬', '🔍'];
  const STAFF_COLOR = ['#f59e0b', '#3b82f6', '#ef4444', '#10b981'];
  function stageInfo(si) {
    return S.stages[si] || { id: '', name: '', staff: '' };
  }
  function relation(job, si) {
    if (!job) return 'none';
    if (job.status === 'running' && job.stageIndex === si) return 'now';
    if (job.stageIndex < si && ['queued', 'running'].includes(job.status)) return 'before';
    if (job.stageIndex === si && job.status === 'queued') return 'waiting';
    return 'after'; // sudah lewat, selesai, gagal, atau dibatalkan
  }

  function openStaff(divisionId, si) {
    if (S.selectedJob) closeJob();
    S.staff = { divisionId, si, jobPicked: false };
    switchTab('staff');
    office.selectStaff(`${divisionId}:${si}`);
    const d = divOf(divisionId);
    const st = stageInfo(si);
    $('staffNote').value = (d && d.staffNotes && d.staffNotes[st.id]) || '';
    $('staffNoteTitle').textContent = `Arahan tetap untuk ${st.staff}`;
    $('staffText').value = '';
    $('staffMsg').textContent = '';
    $('staffNoteMsg').textContent = '';
    renderStaff();
  }

  function renderStaff() {
    if (!S.staff) return;
    const { divisionId, si } = S.staff;
    const d = divOf(divisionId);
    if (!d) return switchTab('command');
    const st = stageInfo(si);
    const jobs = jobsSorted().filter((j) => j.divisionId === divisionId && j.status !== 'cancelled' && !j.external);
    const working = jobs.find((j) => j.status === 'running' && j.stageIndex === si);
    const waiting = jobs.filter((j) => ['queued', 'running'].includes(j.status) && j.stageIndex <= si && j !== working).length;

    $('staffHead').replaceChildren(
      el('div', { class: 'staff-avatar', style: `background:${STAFF_COLOR[si]}33;border:2px solid ${STAFF_COLOR[si]}`, text: STAFF_FACE[si] }),
      el('div', {}, [el('h3', { text: `${st.staff} · ${st.name}` }), el('div', { class: 'muted small', text: `Divisi ${d.name}` })]),
    );
    $('staffStatus').textContent = working
      ? `Sedang mengerjakan “${working.title || working.topic || 'ide baru'}” — ${working.activity || ''}`
      : `Sedang santai.${waiting ? ` ${waiting} video akan sampai ke meja ini.` : ''}`;

    // Pilihan video (pertahankan pilihan pengguna)
    const sel = $('staffJob');
    const cur = sel.value;
    const label = { now: 'sedang di tahap ini', waiting: 'menunggu di meja ini', before: 'belum sampai sini', after: 'sudah lewat tahap ini', none: '' };
    sel.replaceChildren(
      ...(jobs.length ? jobs.slice(0, 60).map((j) => el('option', { value: j.id, text: `${j.title || j.topic || 'Ide baru'} — ${label[relation(j, si)]}` })) : [el('option', { value: '', text: '— belum ada video di divisi ini —' })]),
    );
    if (S.staff.jobPicked && jobs.some((j) => j.id === cur)) sel.value = cur;
    else {
      const def = working || jobs.find((j) => relation(j, si) === 'waiting') || jobs.find((j) => relation(j, si) === 'before') || jobs[0];
      if (def) sel.value = def.id;
    }
    const job = S.jobs.get(sel.value);
    const rel = relation(job, si);
    $('staffRelation').textContent = {
      now: `${st.staff} sedang mengerjakan video ini. "Titipkan" = dipakai saat tahap ini diulang nanti. "Kerjakan ulang" = hentikan sekarang & mulai lagi tahap ini dengan arahanmu.`,
      waiting: `Video ini menunggu giliran di meja ${st.staff}. Arahanmu langsung dipakai saat mulai.`,
      before: `Video ini belum sampai ke ${st.staff}. Arahanmu dititipkan dan dipakai saat tiba di sini.`,
      after: `Tahap ini sudah lewat. Pakai "Kerjakan ulang" untuk revisi: ${st.staff} mengulang tahapnya dengan arahanmu, lalu tahap sesudahnya ikut diperbarui. Versi lama disimpan.`,
      none: 'Belum ada video. Arahan tetap di bawah tetap bisa diisi.',
    }[rel];
    $('staffSend').disabled = !job;
    $('staffRedo').disabled = !job || rel === 'before' || rel === 'waiting';

    const dirs = (job && job.directives && job.directives[st.id]) || [];
    $('staffDirectives').replaceChildren(
      ...dirs.map((x) =>
        el('div', { class: 'directive' }, [
          el('span', { text: x.text }),
          el('button', { class: 'btn small quiet danger', text: 'Hapus', onclick: () => api(`/api/jobs/${job.id}/directives/${x.id}`, { method: 'DELETE' }).catch((e) => alert(e.message)) }),
        ]),
      ),
    );
  }
  $('staffJob').onchange = () => {
    if (S.staff) S.staff.jobPicked = true;
    renderStaff();
  };
  async function sendDirective(redo) {
    const job = S.jobs.get($('staffJob').value);
    if (!job || !S.staff) return;
    const st = stageInfo(S.staff.si);
    const text = $('staffText').value.trim();
    if (!text && !redo) {
      $('staffMsg').textContent = 'Tulis arahannya dulu.';
      return;
    }
    if (redo && !confirm(`${st.staff} akan mengerjakan ulang tahap ${st.name}${relation(job, S.staff.si) === 'now' ? ' (proses yang sedang berjalan dihentikan)' : ''}, lalu tahap sesudahnya ikut diulang. Lanjutkan?`)) return;
    try {
      const j = await api(`/api/jobs/${job.id}/directives`, { method: 'POST', body: { stage: st.id, text, redo } });
      S.jobs.set(j.id, j);
      S.staff.jobPicked = true;
      $('staffText').value = '';
      $('staffMsg').textContent = redo ? `${st.staff} mulai mengerjakan ulang.` : `Arahan dititipkan ke ${st.staff}.`;
      renderStaff();
    } catch (err) {
      $('staffMsg').textContent = `Gagal: ${err.message}`;
    }
  }
  $('staffSend').onclick = () => sendDirective(false);
  $('staffRedo').onclick = () => sendDirective(true);
  $('staffNoteSave').onclick = async () => {
    if (!S.staff) return;
    const st = stageInfo(S.staff.si);
    try {
      await api(`/api/divisions/${S.staff.divisionId}/staff/${st.id}`, { method: 'PUT', body: { text: $('staffNote').value } });
      $('staffNoteMsg').textContent = $('staffNote').value.trim() ? 'Arahan tetap disimpan.' : 'Arahan tetap dikosongkan.';
    } catch (err) {
      $('staffNoteMsg').textContent = `Gagal: ${err.message}`;
    }
  };

  // ---------- aturan CEO ----------
  function renderRules() {
    const box = $('ruleList');
    if (!S.rules.length) {
      box.replaceChildren(el('div', { class: 'empty', text: 'Belum ada aturan. Tambahkan saat kamu melihat sesuatu yang boleh atau tidak boleh di konten.' }));
      return;
    }
    const sorted = [...S.rules].sort((a, b) => (a.type === b.type ? a.createdAt - b.createdAt : a.type === 'do' ? -1 : 1));
    box.replaceChildren(
      ...sorted.map((r) => {
        const scope = r.scope === 'all' ? 'Berlaku untuk semua niche' : `Hanya divisi ${divOf(r.scope)?.name || '(terhapus)'}`;
        return el('div', { class: `rule ${r.type}${r.active === false ? ' off' : ''}` }, [
          el('span', { class: 'rtype', text: r.type === 'do' ? 'Lakukan' : 'Jangan' }),
          el('div', { class: 'rtext' }, [r.text, el('span', { class: 'rscope', text: `${scope}${r.active === false ? ' · nonaktif' : ''}` })]),
          el('button', {
            class: 'btn small ghost',
            title: r.active === false ? 'Aktifkan' : 'Nonaktifkan sementara',
            text: r.active === false ? 'Aktifkan' : 'Jeda',
            onclick: () => api(`/api/rules/${r.id}`, { method: 'PUT', body: { active: r.active === false } }).catch((e) => alert(e.message)),
          }),
          el('button', {
            class: 'btn small quiet danger',
            text: 'Hapus',
            onclick: () => confirm('Hapus aturan ini?') && api(`/api/rules/${r.id}`, { method: 'DELETE' }).catch((e) => alert(e.message)),
          }),
        ]);
      }),
    );
  }
  $('ruleForm').onsubmit = async (e) => {
    e.preventDefault();
    $('ruleMsg').textContent = '';
    try {
      await api('/api/rules', { method: 'POST', body: { type: $('ruleType').value, scope: $('ruleScope').value || 'all', text: $('ruleText').value } });
      $('ruleText').value = '';
      office.focusCeo();
    } catch (err) {
      $('ruleMsg').textContent = err.message;
    }
  };

  // ---------- divisi ----------
  function renderDivisionList() {
    const box = $('divisionList');
    if (!S.divisions.length) {
      box.replaceChildren(el('div', { class: 'empty', text: 'Belum ada divisi. Buat satu untuk tiap niche.' }));
      return;
    }
    const all = [...S.jobs.values()].filter((j) => !j.external);
    box.replaceChildren(
      ...S.divisions.map((d) => {
        const js = all.filter((j) => j.divisionId === d.id);
        const act = js.filter((j) => ['queued', 'running'].includes(j.status)).length;
        const done = js.filter((j) => j.status === 'done').length;
        return el('div', { class: 'item', onclick: () => office.focusDivision(d.id) }, [
          el('div', { class: 'item-head' }, [el('span', { class: 'dot', style: `background:${d.color}` }), el('span', { class: 'item-title', text: d.name }), el('span', { class: 'pill', text: `${d.format} · ${d.duration} dtk` })]),
          el('div', { class: 'item-sub', text: d.niche }),
          el('div', { class: 'facts' }, [
            el('span', {}, [el('b', { text: String(act) }), ' aktif']),
            el('span', {}, [el('b', { text: String(done) }), ' selesai']),
            d.channel ? el('span', { text: d.channel }) : null,
          ]),
          el('div', { class: 'item-actions' }, [
            el('button', { class: 'btn small primary', text: 'Beri perintah', onclick: (e) => (e.stopPropagation(), ($('cmdDivision').value = d.id), switchTab('command')) }),
            el('button', { class: 'btn small ghost', text: 'Edit', onclick: (e) => (e.stopPropagation(), openDivisionForm(d)) }),
            el('button', {
              class: 'btn small quiet danger push',
              text: 'Hapus',
              onclick: async (e) => {
                e.stopPropagation();
                if (!confirm(`Hapus divisi "${d.name}"? File video yang sudah dibuat tetap tersimpan di server.`)) return;
                try {
                  await api(`/api/divisions/${d.id}`, { method: 'DELETE' });
                } catch (err) {
                  alert(err.message);
                }
              },
            }),
          ]),
        ]);
      }),
    );
  }

  const PALETTE = ['#6366f1', '#ec4899', '#14b8a6', '#f59e0b', '#8b5cf6', '#06b6d4', '#84cc16', '#f43f5e'];
  // slot = {floor, slot}: formulir dibuka dari grid kosong di kanvas, jadi ruang baru menempati grid itu.
  function openDivisionForm(d, slot) {
    S.editingDivision = d ? d.id : null;
    S.slotTarget = !d && slot ? slot : null;
    $('tab-ceo').classList.toggle('slot-mode', !!S.slotTarget);
    $('divSlotNote').classList.toggle('hidden', !S.slotTarget);
    if (S.slotTarget) {
      $('divSlotNote').textContent = `Ruang baru ini menempati grid kosong yang kamu pilih di Lantai ${slot.floor}.`;
      $('modalTitle').textContent = `Divisi baru di Lantai ${slot.floor}`;
    }
    $('divisionFormTitle').textContent = d ? `Edit divisi: ${d.name}` : 'Divisi baru';
    $('divName').value = d?.name || '';
    $('divNiche').value = d?.niche || '';
    $('divAudience').value = d?.audience || '';
    $('divLanguage').value = d?.language || 'Indonesia';
    $('divFormat').value = d?.format || '9:16';
    $('divDuration').value = d?.duration || 45;
    $('divColor').value = d?.color || PALETTE[S.divisions.length % PALETTE.length];
    $('divStyle').value = d?.style || '';
    $('divNotes').value = d?.notes || '';
    $('divChannel').value = d?.channel || '';
    $('divMsg').textContent = '';
    $('divisionForm').classList.remove('hidden');
    $('newDivisionBtn').classList.add('hidden');
    $('divName').focus();
  }
  function closeDivisionForm() {
    S.slotTarget = null;
    $('tab-ceo').classList.remove('slot-mode');
    $('divSlotNote').classList.add('hidden');
    $('divisionForm').classList.add('hidden');
    $('newDivisionBtn').classList.remove('hidden');
  }
  $('newDivisionBtn').onclick = () => openDivisionForm(null);
  $('divCancel').onclick = () => {
    const fromSlot = !!S.slotTarget;
    closeDivisionForm();
    if (fromSlot) closeModal();
  };
  $('divisionForm').onsubmit = async (e) => {
    e.preventDefault();
    const body = {
      name: $('divName').value,
      niche: $('divNiche').value,
      audience: $('divAudience').value,
      language: $('divLanguage').value,
      format: $('divFormat').value,
      duration: $('divDuration').value,
      color: $('divColor').value,
      style: $('divStyle').value,
      notes: $('divNotes').value,
      channel: $('divChannel').value,
    };
    if (!S.editingDivision && S.slotTarget) {
      body.floor = S.slotTarget.floor;
      body.slot = S.slotTarget.slot;
    }
    const fromSlot = !!S.slotTarget;
    try {
      if (S.editingDivision) await api(`/api/divisions/${S.editingDivision}`, { method: 'PUT', body });
      else {
        const d = await api('/api/divisions', { method: 'POST', body });
        $('cmdDivision').value = d.id;
      }
      closeDivisionForm();
      if (fromSlot) closeModal();
    } catch (err) {
      $('divMsg').textContent = err.message;
    }
  };

  // ---------- pekerjaan ----------
  $('jobFilter').onchange = renderJobList;
  $('jobStatusFilter').onchange = renderJobList;

  function stepBars(job) {
    return el(
      'div',
      { class: 'steps' },
      S.stages.map((s) => el('div', { class: `step ${job.stages?.[s.id]?.status || ''}`, title: s.name })),
    );
  }

  // Teks panjang: tampil ringkas, sisanya di balik "Selengkapnya".
  function longText(text, limit = 140) {
    const t = String(text || '').trim();
    if (!t) return null;
    if (t.length <= limit) return el('div', { class: 'clamp', text: t });
    return el('details', { class: 'more' }, [el('summary', { text: `${t.slice(0, limit).trimEnd()}… Selengkapnya` }), el('div', { text: t })]);
  }
  // Daftar fakta: label di kiri, nilai di kanan. Baris kosong dibuang.
  function kv(rows) {
    const dl = el('dl', { class: 'kv' });
    for (const [k, v] of rows) {
      if (v == null || v === '') continue;
      dl.append(el('dt', { text: k }), el('dd', { text: String(v) }));
    }
    return dl;
  }
  const section = (title, body, extra) => el('section', { class: 'sec' }, [el('h4', {}, [title, extra || null]), ...[].concat(body)]);

  function renderJobList() {
    const box = $('jobList');
    if (S.selectedJob) return;
    const fDiv = $('jobFilter').value;
    const fSt = $('jobStatusFilter').value;
    const list = jobsSorted().filter(
      (j) =>
        !j.external &&
        (!fDiv || j.divisionId === fDiv) &&
        (!fSt || (fSt === 'active' ? ['queued', 'running'].includes(j.status) : fSt === 'error' ? ['error', 'cancelled'].includes(j.status) : j.status === fSt)),
    );
    if (!list.length) {
      box.replaceChildren(el('div', { class: 'empty', text: 'Belum ada pekerjaan.' }));
      return;
    }
    box.replaceChildren(
      ...list.slice(0, 200).map((j) => {
        const d = divOf(j.divisionId);
        return el('div', { class: 'item', onclick: () => openJob(j.id) }, [
          el('div', { class: 'item-head' }, [
            el('span', { class: 'dot', style: `background:${d?.color || '#64748b'}` }),
            el('span', { class: 'item-title', text: j.title || j.topic || 'Ide baru (sedang dipikirkan)' }),
            el('span', { class: `pill ${j.status}`, text: STATUS_LABEL[j.status] || j.status }),
          ]),
          el('div', { class: 'item-sub one', text: `${d?.name || 'Divisi terhapus'} · ${fmtTime(j.createdAt)}` }),
          j.error ? el('div', { class: 'item-sub', style: 'color:#fca5a5', text: j.error }) : j.activity ? el('div', { class: 'item-sub', text: j.activity }) : null,
          stepBars(j),
        ]);
      }),
    );
  }

  function openJob(id) {
    S.selectedJob = id;
    office.select(id);
    switchTab('jobs');
    $('jobList').classList.add('hidden');
    $('jobFilter').parentElement.classList.add('hidden');
    $('jobDetail').classList.remove('hidden');
    $('jobDetail').replaceChildren();
    renderJobDetail();
  }
  function closeJob() {
    S.selectedJob = null;
    office.select(null);
    $('jobDetail').classList.add('hidden');
    $('jobDetail').replaceChildren();
    $('jobList').classList.remove('hidden');
    $('jobFilter').parentElement.classList.remove('hidden');
    renderJobList();
  }

  async function viewFile(job, name) {
    $('viewerTitle').textContent = name;
    $('viewerBody').textContent = 'Memuat…';
    $('viewer').classList.remove('hidden');
    try {
      const txt = await api(`/api/jobs/${job.id}/files/${encodeURIComponent(name)}`);
      $('viewerBody').textContent = typeof txt === 'string' ? txt : JSON.stringify(txt, null, 2);
    } catch (err) {
      $('viewerBody').textContent = `Gagal memuat: ${err.message}`;
    }
  }
  $('viewerClose').onclick = () => $('viewer').classList.add('hidden');
  $('viewer').onclick = (e) => {
    if (e.target === $('viewer')) $('viewer').classList.add('hidden');
  };

  function buildTimeline(job) {
    return el(
      'div',
      { class: 'timeline' },
      S.stages.map((s) => {
        const st = job.stages?.[s.id] || {};
        const status = st.status || 'pending';
        const dur = st.startedAt ? fmtDur((st.endedAt || Date.now()) - st.startedAt) : '';
        return el('div', { class: 'tl' }, [el('span', { class: `tl-dot ${status}`, title: status }), el('span', { class: 'name', text: `${s.name} · ${s.staff}` }), el('span', { class: 'muted small', text: dur })]);
      }),
    );
  }

  function directivesSummary(job) {
    const items = [];
    S.stages.forEach((s, si) => {
      for (const d of (job.directives && job.directives[s.id]) || []) {
        items.push(el('div', { class: 'directive', style: 'cursor:pointer', title: `Buka dialog ${s.staff}`, onclick: () => openStaff(job.divisionId, si) }, [el('span', { text: `${s.staff}: ${d.text}` })]));
      }
    });
    if (!items.length && !job.revisions) return null;
    return el('div', { class: 'list' }, [
      el('h4', { style: 'margin:0;font-size:13px;color:var(--muted);font-weight:600', text: `Arahan CEO${job.revisions ? ` · ${job.revisions} kali revisi` : ''}` }),
      ...items,
    ]);
  }

  function renderJobDetail() {
    const job = S.jobs.get(S.selectedJob);
    const box = $('jobDetail');
    if (!job) return closeJob();
    const d = divOf(job.divisionId);

    // Pertahankan elemen video agar pemutaran tidak terputus saat update.
    const mp4 = (job.files || []).find((f) => /\.(mp4|webm|mov)$/i.test(f.name) && f.size > 0);
    let video = box.querySelector('video');
    const videoKey = mp4 ? `${mp4.name}:${mp4.mtime}` : '';
    if (!mp4) video = null;
    else if (!video || video.dataset.key !== videoKey) {
      video = el('video', { controls: '', preload: 'metadata', playsinline: '' });
      video.dataset.key = videoKey;
      video.src = `/api/jobs/${job.id}/files/${encodeURIComponent(mp4.name)}?v=${Math.round(mp4.mtime)}`;
    }

    const logBox = box.querySelector('.log');
    const keepBottom = !logBox || logBox.scrollTop + logBox.clientHeight >= logBox.scrollHeight - 10;
    const prevScroll = logBox ? logBox.scrollTop : 0;

    const timeline = buildTimeline(job);

    const running = ['queued', 'running'].includes(job.status);
    const canPublish = !job.publish && job.status === 'done' && job.qc === 'siap';
    const actions = el('div', { class: 'actionbar' }, [
      running ? el('button', { class: 'btn small danger', text: 'Batalkan', onclick: () => api(`/api/jobs/${job.id}/cancel`, { method: 'POST', body: {} }).catch((e) => alert(e.message)) }) : null,
      ['error', 'cancelled'].includes(job.status) ? el('button', { class: 'btn small primary', text: 'Ulangi', onclick: () => api(`/api/jobs/${job.id}/retry`, { method: 'POST', body: {} }).catch((e) => alert(e.message)) }) : null,
      canPublish
        ? el('button', { class: 'btn small primary', text: 'Kirim ke meja Sosmed', onclick: async (e) => {
            if (!confirmSend(job)) return;
            e.target.disabled = true;
            try {
              await api(`/api/jobs/${job.id}/publish`, { method: 'POST', body: {} });
            } catch (err) {
              alert(err.message);
              e.target.disabled = false;
            }
          } })
        : null,
      ...(divOf(job.divisionId) ? syncBtns(divOf(job.divisionId), job) : []),
      ...archiveButtons(job),
      job.publish ? el('span', { class: `pill ${PUB_PILL[job.publish.status] || ''}`, text: pubLabel(job) }) : null,
      job.publish ? el('button', { class: 'btn small ghost', text: 'Buka di Sosmed', onclick: () => openSocial(job.divisionId, { jobId: job.id }) }) : null,
      job.status === 'done' || hasVideo(job) ? el('button', { class: 'btn small ghost', text: 'Rak video', onclick: () => openShelf(job.divisionId, job.id) }) : null,
      !running && job.status !== 'restoring'
        ? el('button', {
            class: 'btn small quiet danger push',
            text: 'Hapus dari daftar',
            onclick: async () => {
              if (!confirm('Hapus pekerjaan ini dari daftar? File di server tidak ikut terhapus.')) return;
              await api(`/api/jobs/${job.id}`, { method: 'DELETE' }).catch((e) => alert(e.message));
            },
          })
        : null,
    ]);

    const fileRows = (job.files || []).map((f) =>
      el('div', { class: 'file' }, [
        el('span', { class: 'fname', title: f.name, text: f.name }),
        el('span', { class: 'muted small', text: fmtSize(f.size) }),
        /\.(md|txt|json|srt|vtt)$/i.test(f.name) ? el('button', { class: 'btn small ghost', text: 'Lihat', onclick: () => viewFile(job, f.name) }) : null,
        el('a', { class: 'btn small ghost', href: `/api/jobs/${job.id}/files/${encodeURIComponent(f.name)}?download=1`, text: 'Unduh' }),
      ]),
    );
    const files = el('div', { class: 'files' }, fileRows.length ? fileRows : [el('div', { class: 'muted small', text: running ? 'File muncul saat tahap produksi selesai.' : 'Tidak ada file untuk pekerjaan ini.' })]);

    const log = el('div', { class: 'log' }, (job.log || []).map((l) => `${new Date(l.t).toLocaleTimeString('id-ID')}  ${l.text}\n`).join(''));
    const logWasOpen = box.querySelector('details.logfold') && box.querySelector('details.logfold').open;
    const logFold = el('details', { class: 'fold logfold', open: logWasOpen || job.status === 'error' ? '' : undefined }, [
      el('summary', { text: `Log aktivitas (${(job.log || []).length} baris)` }),
      el('div', { class: 'fold-body' }, [log, el('a', { class: 'btn small ghost', style: 'align-self:flex-start', href: `/api/jobs/${job.id}/log`, target: '_blank', rel: 'noopener', text: 'Buka log lengkap' })]),
    ]);
    const dirs = directivesSummary(job);

    box.replaceChildren(
      el('div', { class: 'detail' }, [
        el('div', {}, [el('button', { class: 'btn small ghost', text: 'Kembali ke daftar', onclick: closeJob })]),
        el('div', { class: 'item-head' }, [
          el('span', { class: 'dot', style: `background:${d?.color || '#64748b'}` }),
          el('h3', { class: 'item-title', style: 'white-space:normal', text: job.title || job.topic || 'Ide baru (sedang dipikirkan)' }),
          el('span', { class: `pill ${job.status}`, text: STATUS_LABEL[job.status] || job.status }),
        ]),
        archiveInfo(job),
        kv([
          ['Divisi', d?.name || 'Divisi terhapus'],
          ['Dibuat', fmtTime(job.createdAt)],
          ['Biaya', job.costUsd ? `≈ $${job.costUsd.toFixed(2)}` : ''],
          ['QC', job.qc ? (job.qc === 'siap' ? 'Siap diunggah' : 'Perlu perbaikan') : ''],
        ]),
        job.topic && job.topic !== job.title ? el('div', {}, [el('div', { class: 'muted small', text: 'Arahan' }), longText(job.topic, 160)]) : null,
        job.error || job.activity ? el('div', { class: 'activity', style: job.error ? 'border-color:rgba(239,68,68,.6);color:#fecaca' : '', text: job.error || job.activity }) : null,
        actions,
        video,
        section('Tahapan', timeline),
        dirs ? el('section', { class: 'sec' }, [dirs]) : null,
        section('File hasil', files),
        logFold,
      ]),
    );
    log.scrollTop = keepBottom ? log.scrollHeight : prevScroll;
  }

  // ---------- arsip Telegram ----------
  function archiveInfo(job) {
    const a = job.archive;
    if (!a) return S.archiveEnabled && job.status === 'done' && job.qc === 'perbaikan' ? el('div', { class: 'muted small', text: 'Belum diarsipkan karena QC minta perbaikan. Arsipkan manual jika sudah final.' }) : null;
    const label = {
      queued: 'Menunggu giliran diarsipkan ke Telegram.',
      uploading: `Mengunggah arsip ke Telegram${a.progress ? ` (${a.progress})` : ''}.`,
      done: a.pruned
        ? `Diarsipkan di Telegram (${a.parts} part, ${fmtSize(a.size)}). File kerja ${fmtSize(a.freedBytes || 0)} dihapus dari server dan otomatis diambil lagi saat revisi.`
        : `Diarsipkan di Telegram (${a.parts} part). File kerja masih ada di server${a.progress ? ` (${a.progress})` : ''}.`,
      superseded: 'Arsip versi lama ada di Telegram. Versi revisi diarsipkan setelah selesai.',
      error: `Arsip gagal: ${a.error || 'tidak diketahui'}. File kerja tetap aman di server.`,
    }[a.status];
    return el('div', { class: `muted small archive ${a.status}` }, [
      el('span', { text: label || a.status }),
      a.link ? el('a', { href: a.link, target: '_blank', rel: 'noopener', text: ' Buka di Telegram' }) : null,
    ]);
  }
  function archiveButtons(job) {
    if (!S.archiveEnabled || job.status !== 'done') return [];
    const a = job.archive;
    const post = (action) => () => api(`/api/jobs/${job.id}/${action}`, { method: 'POST', body: {} }).catch((e) => alert(e.message));
    if (a && a.pruned) return [el('button', { class: 'btn small ghost', text: 'Pulihkan file kerja', onclick: post('restore') })];
    if (!a || ['error', 'superseded'].includes(a.status) || (a.status === 'done' && !a.pruned)) {
      return [el('button', { class: 'btn small ghost', text: a && a.status === 'error' ? 'Arsipkan ulang' : 'Arsipkan sekarang', onclick: post('archive') })];
    }
    return [];
  }

  // Perbarui durasi tahap yang berjalan tiap detik.
  setInterval(() => {
    const j = S.selectedJob && S.jobs.get(S.selectedJob);
    const tl = $('jobDetail').querySelector('.timeline');
    if (j && j.status === 'running' && tl) tl.replaceWith(buildTimeline(j));
  }, 1000);

  // ---------- Manajer Sosmed ----------
  const PUB_LABEL = { queued: 'Dalam antrean', held: 'Di rak', scheduled: 'Diterbitkan', uploading: 'Mengunggah', published: 'Tayang', partial: 'Tayang sebagian', failed: 'Gagal', cancelled: 'Dibatalkan', withdrawn: 'Ditarik dari penayangan' };
  const PUB_PILL = { queued: 'queued', held: 'error', scheduled: 'running', uploading: 'running', published: 'done', partial: 'error', failed: 'error', cancelled: 'cancelled', withdrawn: 'cancelled' };
  const TARGET_LABEL = { pending: 'menunggu giliran', uploading: 'mengunggah', done: 'tayang', error: 'gagal, akan dicoba lagi', failed: 'gagal', waiting_account: 'menunggu akun dihubungkan', withdrawn: 'ditarik' };
  const fmtViews = (n) => new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 }).format(n || 0);
  const platformsInfo = () => (S.social && S.social.platforms) || [];
  const pInfo = (id) => platformsInfo().find((p) => p.id === id) || { id, name: id, emoji: '📤' };
  // Kanal/akun yang terhubung per platform untuk divisi ini, misal "▶️ @kanal-a · 📸 belum terhubung".
  function chanLabel(d) {
    const s = d.social || {};
    const acc = s.accounts || {};
    const ids = [...new Set([...(s.targets || []), ...Object.keys(acc).filter((p) => acc[p] && acc[p].connected)])];
    if (!ids.length) return 'belum ada';
    return ids.map((p) => `${pInfo(p).name}: ${acc[p] && acc[p].connected ? acc[p].name || acc[p].accountId || 'terhubung' : 'belum terhubung'}`).join(' · ');
  }
  const viewsOf = (j) => (j.publish ? Object.values(j.publish.stats || {}).reduce((a, s) => a + (s.views || 0), 0) : 0);
  const socialJobs = (divId) => jobsSorted().filter((j) => j.divisionId === divId && j.publish);
  // ---- Video yang sudah tayang di satu kanal dan bisa diterbitkan juga ke kanal yang baru dihubungkan ----
  const hasLiveTarget = (pub) => !!pub && Object.values(pub.targets || {}).some((t) => t.status === 'done');
  // Nama kanal yang masih menunggu (belum tayang) pada video ini.
  const pendingNames = (j) => Object.entries(j.publish.targets).filter(([, t]) => ['pending', 'error', 'waiting_account', 'uploading'].includes(t.status)).map(([p]) => pInfo(p).name).join(', ');
  // Label status video. Video yang sudah tayang tetapi sedang menunggu kanal baru disebut begitu, bukan "Dalam antrean".
  const pubLabel = (j) => {
    const st = j.publish.status;
    if (hasLiveTarget(j.publish) && ['queued', 'scheduled', 'uploading'].includes(st)) return `Tayang, ${st === 'queued' ? 'menunggu antrean' : st === 'uploading' ? 'mengunggah ke' : 'menerbitkan ke'} ${pendingNames(j)}`;
    return PUB_LABEL[st] || st;
  };
  const cancelLabel = (j) => (hasLiveTarget(j.publish) ? 'Batalkan kanal baru' : 'Batalkan');
  const cancelConfirm = (j) => (hasLiveTarget(j.publish) ? 'Batalkan penerbitan ke kanal baru? Video tetap tayang di kanal yang sudah ada.' : 'Batalkan publikasi video ini?');
  // Cermin aturan server (lib/distribution.js extendIssue). Server tetap yang memutuskan.
  const extendIssueOf = (j, p) => {
    const pub = j.publish;
    if (!pub || j.status !== 'done' || j.qc !== 'siap') return 'Belum siap';
    if (pub.targets[p]) return 'Sudah punya kanal ini';
    if (!(j.files || []).some((f) => f.name === 'final.mp4' && f.size > 0)) return 'Berkas video tidak ada';
    if (['published', 'partial'].includes(pub.status)) return null;
    if (['queued', 'held'].includes(pub.status)) return hasLiveTarget(pub) ? 'Sedang menunggu giliran terbit di kanal lain' : null;
    return 'Tidak bisa sekarang';
  };
  // Kanal tujuan divisi yang akunnya terhubung dan sehat: hanya ke sini video bisa disusulkan.
  const extendPlatforms = (d) => {
    const s = d.social || {};
    return (s.targets || []).filter((p) => {
      const a = (s.accounts || {})[p];
      return pInfo(p).available !== false && a && a.connected && !a.error;
    });
  };
  const extendCandidates = (d, p) => socialJobs(d.id).filter((j) => !extendIssueOf(j, p)).sort((a, b) => viewsOf(b) - viewsOf(a));
  const extendBtns = (d, j) => extendPlatforms(d).filter((p) => !extendIssueOf(j, p)).map((p) => el('button', { type: 'button', class: 'btn small', text: `Terbitkan ke ${pInfo(p).name}`, onclick: () => openExtend(d, p, [j.id]) }));
  const pausedAll = () => !!(S.settings && S.settings.social && S.settings.social.pausedAll);
  const tzOf = (d) => (d && d.social && d.social.tz) || 'Asia/Jakarta';
  const fmtAt = (t, d) => new Date(t).toLocaleString('id-ID', { timeZone: tzOf(d), weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  // Hari antrean "hari tertentu": 0 = Minggu sampai 6 = Sabtu (sama dengan server). Ditampilkan mulai Senin.
  const WEEK = [[1, 'Sen', 'Senin'], [2, 'Sel', 'Selasa'], [3, 'Rab', 'Rabu'], [4, 'Kam', 'Kamis'], [5, 'Jum', 'Jumat'], [6, 'Sab', 'Sabtu'], [0, 'Min', 'Minggu']];
  const weekdayOf = (key) => new Date(`${key}T12:00:00Z`).getUTCDay();
  // Kapan antrean berjalan: "Setiap hari", "Setiap Senin, Rabu", atau tanggalnya.
  const repeatText = (q, long) =>
    q.repeat === 'daily' ? 'Setiap hari'
      : q.repeat === 'weekly' ? `Setiap ${WEEK.filter(([n]) => (q.days || []).includes(n)).map((w) => w[long ? 2 : 1]).join(', ')}`
        : new Date(`${q.date}T12:00:00Z`).toLocaleDateString('id-ID', long ? { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' } : { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  const queueLabel = (q) => `${q.start} sampai ${q.end} · ${repeatText(q, false)} · ${q.slots} slot`;

  function openSocial(divisionId, o = {}) {
    if (S.selectedJob) closeJob();
    const d = divOf(divisionId) || S.divisions[0];
    S.sosmed.divisionId = d ? d.id : null;
    if (o.view) S.sosmed.view = o.view;
    S.sosmed.jobId = o.jobId || null;
    S.sosmed.staff = !!o.staff;
    S.sosmed.formFor = null;
    $('socMsg').textContent = o.msg || '';
    switchTab('social');
    office.selectStaff(o.staff && d ? `${d.id}:${S.stages.length}` : null);
    if (d) office.focusDivision(d.id);
  }
  async function pubAction(job, act, body = {}, okMsg, msgId = 'socMsg') {
    try {
      const j = await api(`/api/jobs/${job.id}/publish/${act}`, { method: act === 'meta' ? 'PUT' : 'POST', body });
      S.jobs.set(j.id, j);
      if (okMsg) $(msgId).textContent = okMsg;
      renderSocial();
    } catch (err) {
      $(msgId).textContent = `Gagal: ${err.message}`;
    }
  }

  // Tarik dari penayangan: langkah 1 memilih kanal (atau semua), langkah 2 meminta konfirmasi dengan mengetik TARIK.
  const WITHDRAW_WORD = 'TARIK';
  function openWithdraw(j, msgId = 'socMsg') {
    const pub = j.publish;
    const live = Object.entries(pub.targets).filter(([, t]) => t.status === 'done');
    if (!live.length) return;
    const canApi = (p, t) => !t.draft && !!pInfo(p).canWithdraw;
    const title = titleOfPub(j);
    const body = el('div', { class: 'form' });
    const showPick = () => {
      const boxes = live.map(([p, t]) => {
        const cb = el('input', { type: 'checkbox', value: p });
        const note = canApi(p, t) ? '' : t.draft ? 'Ada di draf aplikasi; hapus sendiri di sana, di sini hanya ditandai.' : `${pInfo(p).name} tidak menyediakan penghapusan lewat aplikasi lain; hapus sendiri di aplikasi ${pInfo(p).name}, di sini hanya ditandai.`;
        return { p, cb, row: el('label', { class: 'check' }, [cb, el('span', {}, [` ${pInfo(p).name}`, el('span', { class: 'muted small', text: t.url ? ` · ${t.url}` : '' }), note ? el('div', { class: 'muted small', text: note }) : null])]) };
      });
      const all = el('input', { type: 'checkbox' });
      const next = el('button', { class: 'btn small primary', type: 'submit', text: 'Lanjut', disabled: '' });
      const sync = () => {
        const on = boxes.filter((b) => b.cb.checked).length;
        all.checked = on === boxes.length;
        next.disabled = !on;
      };
      all.onchange = () => (boxes.forEach((b) => (b.cb.checked = all.checked)), sync());
      boxes.forEach((b) => (b.cb.onchange = sync));
      const form = el('form', { class: 'form' }, [
        el('div', { class: 'muted small', text: `Pilih kanal tempat “${title}” ditarik dari penayangan.` }),
        el('div', { class: 'wlist' }, [el('label', { class: 'check' }, [all, el('b', { text: ' Semua kanal' })]), ...boxes.map((b) => b.row)]),
        el('div', { class: 'row end' }, [el('button', { class: 'btn small ghost', type: 'button', text: 'Batal', onclick: closeDialog }), next]),
      ]);
      form.onsubmit = (e) => (e.preventDefault(), showConfirm(boxes.filter((b) => b.cb.checked).map((b) => b.p)));
      body.replaceChildren(form);
    };
    const showConfirm = (picked) => {
      const names = picked.map((p) => pInfo(p).name).join(', ');
      const fullyOut = live.every(([p]) => picked.includes(p));
      const manual = picked.filter((p) => !canApi(p, pub.targets[p]));
      const word = el('input', { autocomplete: 'off', spellcheck: 'false', 'aria-label': `Ketik ${WITHDRAW_WORD} untuk mengonfirmasi` });
      const go = el('button', { class: 'btn small danger', type: 'submit', text: 'Tarik dari penayangan', disabled: '' });
      word.oninput = () => (go.disabled = word.value.trim().toUpperCase() !== WITHDRAW_WORD);
      const form = el('form', { class: 'form' }, [
        el('div', { class: 'alert bad' }, [
          el('div', { text: `Video “${title}” akan ditarik dari: ${names}.` }),
          el('div', { class: 'small', text: 'Postingan di kanal itu dihapus, termasuk views, suka, dan komentarnya. Ini tidak bisa dibatalkan; mengunggah lagi membuat postingan baru dari nol.' }),
          !hasVideo(j) ? el('div', { class: 'small', text: 'File video ini tidak ada di server, jadi video tidak bisa diunggah lagi dari kantor setelah ditarik.' }) : null,
          fullyOut ? el('div', { class: 'small', text: 'Tidak ada kanal yang tersisa, jadi video kembali ke rak dengan status ditarik dari penayangan. Video tidak akan diunggah otomatis lagi.' }) : null,
          manual.length ? el('div', { class: 'small', text: `${manual.map((p) => pInfo(p).name).join(', ')}: hanya ditandai di sini. Hapus videonya sendiri di aplikasinya.` }) : null,
        ]),
        el('label', {}, [`Ketik ${WITHDRAW_WORD} untuk melanjutkan`, word]),
        el('div', { class: 'row end' }, [el('button', { class: 'btn small ghost', type: 'button', text: 'Kembali', onclick: showPick }), go]),
      ]);
      form.onsubmit = async (e) => {
        e.preventDefault();
        go.disabled = true;
        word.disabled = true;
        go.textContent = 'Menarik…';
        try {
          const r = await api(`/api/jobs/${j.id}/publish/withdraw`, { method: 'POST', body: { platforms: picked, confirm: true } });
          S.jobs.set(r.job.id, r.job);
          renderSocial();
          renderShelf();
          showResult(r.results);
        } catch (err) {
          go.textContent = 'Tarik dari penayangan';
          word.disabled = false;
          go.disabled = false;
          form.querySelector('.alert').append(el('div', { class: 'small error', text: `Gagal: ${err.message}` }));
        }
      };
      body.replaceChildren(form);
    };
    const showResult = (results) => {
      const rows = Object.entries(results).map(([p, r]) => el('div', { class: 'small' }, [el('b', { text: `${pInfo(p).name}: ` }), el('span', { class: r.ok ? 'muted' : 'error', text: r.ok ? (r.manual ? 'ditandai ditarik; hapus videonya sendiri di aplikasinya' : 'ditarik, postingan sudah dihapus') : `gagal. ${r.error}` })]));
      const okAny = Object.values(results).some((r) => r.ok);
      if (okAny) $(msgId).textContent = 'Video ditarik dari penayangan.';
      body.replaceChildren(el('div', { class: 'form' }, [...rows, el('div', { class: 'row end' }, [el('button', { class: 'btn small primary', type: 'button', text: 'Tutup', onclick: closeDialog })])]));
    };
    showPick();
    openDialog('Tarik dari penayangan', body);
  }
  const titleOfPub = (j) => (j.publish && j.publish.meta && j.publish.meta.youtube && j.publish.meta.youtube.title) || j.title || j.topic || 'Tanpa judul';
  const withdrawBtn = (j, msgId) => (j.publish && Object.values(j.publish.targets).some((t) => t.status === 'done') ? el('button', { class: 'btn small quiet danger push', text: 'Tarik dari penayangan', onclick: () => openWithdraw(j, msgId) }) : null);
  // Tanpa file video tidak ada yang bisa diunggah ulang.
  const republishBtn = (j, platforms, msgId, text = 'Unggah ulang') => hasVideo(j) &&
    el('button', { class: 'btn small', text, title: 'Diunggah sekarang, hanya karena Anda menekan tombol ini', onclick: () => confirm(`Unggah ulang video ini${platforms ? ` ke ${platforms.map((p) => pInfo(p).name).join(', ')}` : ''} sekarang? Ini membuat postingan baru.`) && pubAction(j, 'republish', platforms ? { platforms } : {}, 'Mulai diunggah ulang.', msgId) });

  // ---- Catatan sosmed per kanal: masalah yang tidak menghalangi video tayang ----
  const NOTE_LABEL = { stats: 'Statistik', publish: 'Postingan' };
  const hasThumbFile = (j) => (j.files || []).some((f) => f.name === 'thumbnail-final.jpg' && f.size > 0);
  // Daftar catatan satu kanal. Thumbnail yang gagal juga termasuk, karena videonya tetap tayang.
  const targetIssues = (t) => [
    ...(t.thumbnail && t.thumbnail.status === 'failed' ? [['Thumbnail', t.thumbnail.error || 'belum terpasang', 0]] : []),
    ...Object.entries(t.notes || {}).map(([k, n]) => [NOTE_LABEL[k] || 'Catatan', n.text, n.at]),
  ];
  // Kanal yang punya catatan, untuk penanda di kartu rak.
  const notedPlatforms = (j) => (j.publish ? Object.entries(j.publish.targets).filter(([, t]) => t.status === 'done' && targetIssues(t).length).map(([p]) => pInfo(p).name) : []);
  function thumbBtn(j, p, msgId) {
    const t = j.publish && j.publish.targets[p];
    if (!t || t.status !== 'done' || !t.postId || t.draft || !pInfo(p).canThumbnail || !hasThumbFile(j)) return null;
    const name = pInfo(p).name;
    return el('button', { type: 'button', class: 'btn small', text: 'Pasang ulang thumbnail', title: `Kirim thumbnail-final.jpg ke postingan ${name} ini`, onclick: async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      b.textContent = 'Memasang thumbnail…';
      try {
        const nj = await api(`/api/jobs/${j.id}/publish/thumbnail`, { method: 'POST', body: { platform: p } });
        S.jobs.set(nj.id, nj);
        const th = nj.publish.targets[p].thumbnail || {};
        $(msgId).textContent = th.status === 'set' ? `Thumbnail terpasang di ${name}.` : `Thumbnail belum terpasang di ${name}. Alasannya ada di kartu ${name}.`;
        renderSocial();
      } catch (err) {
        $(msgId).textContent = `Gagal: ${err.message}`;
        b.disabled = false;
        b.textContent = 'Pasang ulang thumbnail';
      }
    } });
  }
  // Keadaan thumbnail, catatan dari sosmed, dan tombol pasang ulang untuk satu kanal yang sudah tayang.
  function targetNotes(j, p, t, msgId) {
    if (t.status !== 'done') return [];
    const issues = targetIssues(t);
    const btn = thumbBtn(j, p, msgId);
    return [
      t.thumbnail && t.thumbnail.status === 'set' ? el('div', { class: 'muted small', text: 'Thumbnail kustom terpasang.' }) : null,
      issues.length ? el('ul', { class: 'pnotes', 'aria-label': `Catatan dari ${pInfo(p).name}` }, issues.map(([label, text, at]) => el('li', {}, [el('b', { text: `${label}: ` }), text, at ? el('span', { class: 'muted', text: ` (sejak ${fmtTime(at)})` }) : null]))) : null,
      btn ? el('div', { class: 'actionbar' }, [btn]) : null,
    ];
  }

  // ---- Tandai video yang sudah tayang dari kanal. Tidak ada yang diunggah. ----
  // Kanal tujuan divisi yang akunnya sehat dan daftar videonya bisa dibaca.
  const syncPlatforms = (d) => {
    const s = d.social || {};
    return (s.targets || []).filter((p) => {
      const a = (s.accounts || {})[p];
      return pInfo(p).canSync && a && a.connected && !a.error;
    });
  };
  // Cermin aturan server (Publisher._linkable). Server tetap yang memutuskan.
  const syncIssueOf = (j, p) => {
    const t = j.publish && j.publish.targets && j.publish.targets[p];
    if (j.status !== 'done') return 'Belum siap';
    if (t && (['uploading', 'withdrawn'].includes(t.status) || (t.status === 'done' && !t.noStats))) return 'Sudah tercatat';
    return null;
  };
  const syncMissing = (d, p) => jobsSorted().filter((j) => j.divisionId === d.id && !syncIssueOf(j, p)).length;
  // Satu tombol untuk semua kanal yang belum tercatat; kanalnya dipilih di dialog bila lebih dari satu.
  const syncBtns = (d, j) => {
    const ps = syncPlatforms(d).filter((p) => !syncIssueOf(j, p));
    if (!ps.length) return [];
    return [el('button', { type: 'button', class: 'btn small ghost', text: ps.length > 1 ? 'Sudah tayang, tempel URL' : `Sudah tayang di ${pInfo(ps[0]).name}, tempel URL`, title: 'Hanya menandai tayang, tidak mengunggah', onclick: () => openLinkOne(d, ps, j) })];
  };
  const fmtClip = (s) => (Number.isFinite(s) ? `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}` : '');
  // Kirim ke meja Sosmed mengunggah video; minta kepastian dulu karena video lama yang sudah tayang akan terunggah dua kali.
  function confirmSend(j) {
    const d = divOf(j.divisionId);
    if (!d || !((d.social || {}).targets || []).length) return true;
    return confirm('Video ini akan diunggah ke kanal tujuan (langsung, atau saat sesi antrean). Kalau video ini sudah pernah tayang, batalkan dan pakai "Sudah tayang, tempel URL" supaya tidak terunggah dua kali. Kirim sekarang?');
  }

  // Satu baris per sosmed yang terhubung: berapa video rak yang belum tercatat di sana, dan tombol untuk mencocokkan.
  const syncRows = (d) => syncPlatforms(d).map((p) => {
    const n = syncMissing(d, p);
    const name = pInfo(p).name;
    return el('div', { class: 'syncrow' }, [
      el('div', { class: 'grow' }, [el('div', { class: 'item-title', text: name }), el('div', { class: 'muted small', text: n ? `${n} video di rak belum tercatat tayang di sini` : shelfJobs(d.id).some((j) => j.status === 'done') ? 'Semua video jadi di rak sudah tercatat di sini' : 'Belum ada video jadi di rak' })]),
      el('button', { type: 'button', class: 'btn small', text: 'Cocokkan', 'aria-label': `Cocokkan dengan kanal ${name}`, onclick: () => openSync(d, p) }),
    ]);
  });
  const SYNC_HINT = 'Untuk video yang sudah tayang tetapi belum tercatat di kantor, misalnya setelah pindah server. Video yang hanya ada di kanal bisa dimasukkan ke rak supaya statistiknya terpantau. Tidak ada yang diunggah.';
  function syncSections(d) {
    const rows = syncRows(d);
    return rows.length ? [el('h4', { text: 'Cocokkan dengan kanal' }), el('div', { class: 'muted small', text: SYNC_HINT }), ...rows] : [];
  }

  // Satu video: tempel URL postingan yang sudah tayang.
  function openLinkOne(d, platforms, j) {
    const sel = platforms.length > 1 ? el('select', {}, platforms.map((p) => el('option', { value: p, text: pInfo(p).name }))) : null;
    const cur = () => (sel ? sel.value : platforms[0]);
    const url = el('input', { type: 'text', autocomplete: 'off' });
    const urlText = el('span');
    const msg = el('div', { class: 'small error', role: 'alert' });
    const go = el('button', { class: 'btn small primary', type: 'submit', text: 'Tandai tayang' });
    const paint = () => {
      const name = pInfo(cur()).name;
      urlText.textContent = `URL ${name}`;
      url.placeholder = `Tempel URL video ${name}`;
      msg.textContent = '';
    };
    if (sel) sel.onchange = paint;
    paint();
    const form = el('form', { class: 'form' }, [
      el('div', { class: 'muted small', text: `Tempel tautan video yang sudah tayang untuk "${titleOfPub(j)}". Video tidak diunggah ulang; tautan, tanggal tayang, dan statistik diambil dari kanal.` }),
      sel ? el('label', {}, ['Kanal', sel]) : null,
      el('label', {}, [urlText, url]),
      msg,
      el('div', { class: 'row end' }, [el('button', { class: 'btn small ghost', type: 'button', text: 'Batal', onclick: closeDialog }), go]),
    ]);
    const fail = (text) => {
      msg.textContent = text;
      go.disabled = false;
      go.textContent = 'Tandai tayang';
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!url.value.trim()) return (msg.textContent = 'Isi URL videonya dulu.');
      go.disabled = true;
      go.textContent = 'Memproses…';
      try {
        const r = await api(`/api/divisions/${d.id}/social/${cur()}/link`, { method: 'POST', body: { links: [{ jobId: j.id, post: url.value.trim() }] } });
        for (const nj of r.jobs) S.jobs.set(nj.id, nj);
        renderSocial();
        renderShelf();
        const res = r.results[j.id];
        if (!res || !res.ok) return fail((res && res.error) || 'Tidak bisa ditandai tayang.');
        $('socMsg').textContent = $('shelfMsg').textContent = 'Video ditandai tayang.';
        closeDialog();
      } catch (err) {
        fail(`Gagal: ${err.message}`);
      }
    };
    openDialog(sel ? 'Video sudah tayang' : `Sudah tayang di ${pInfo(cur()).name}`, form);
  }

  // Baca daftar video di kanal, cocokkan dengan video divisi, lalu terapkan yang dipilih.
  function openSync(d, p) {
    const name = pInfo(p).name;
    const body = el('div', { class: 'form' }, [el('div', { class: 'muted small', role: 'status', text: `Membaca daftar video di kanal ${name}…` })]);
    openDialog(`Cocokkan dengan kanal ${name}`, body);
    api(`/api/divisions/${d.id}/social/${p}/scan`, { method: 'POST', body: {} })
      .then((r) => renderSyncResult(d, p, body, r))
      .catch((err) => body.replaceChildren(
        el('div', { class: 'alert bad', text: `Gagal membaca kanal: ${err.message}` }),
        el('div', { class: 'row end' }, [el('button', { class: 'btn small ghost', type: 'button', text: 'Tutup', onclick: closeDialog }), el('button', { class: 'btn small primary', type: 'button', text: 'Coba lagi', onclick: () => openSync(d, p) })]),
      ));
  }

  // Hasil penerapan, dengan langkah berikutnya: sosmed terhubung lain yang masih punya video rak belum tercatat.
  function syncDone(d, p, body, done) {
    const others = syncPlatforms(d).filter((q) => q !== p && syncMissing(d, q));
    const parts = [done.linked ? `${done.linked} video ditandai tayang` : '', done.adopted ? `${done.adopted} video masuk rak` : ''].filter(Boolean);
    const text = parts.length ? `${parts.join(', ')}. Tidak ada yang diunggah.` : 'Tidak ada video yang bisa diterapkan.';
    if (parts.length) $('socMsg').textContent = $('shelfMsg').textContent = text;
    body.replaceChildren(el('div', { class: 'form' }, [
      el('div', { class: parts.length ? 'alert ok' : 'alert bad', role: 'status', text }),
      ...done.errors.map((e) => el('div', { class: 'small' }, [el('b', { text: `${e.title}: ` }), el('span', { class: 'error', text: e.error })])),
      others.length ? el('div', { class: 'muted small', text: 'Kalau video yang sama juga tayang di sosmed lain, cocokkan juga supaya views-nya dijumlahkan di video yang sama.' }) : null,
      el('div', { class: 'row end' }, [
        el('button', { class: 'btn small ghost', type: 'button', text: 'Kembali ke daftar', onclick: () => openSync(d, p) }),
        ...others.map((q) => el('button', { class: 'btn small', type: 'button', text: `Lanjut cocokkan dengan ${pInfo(q).name}`, onclick: () => openSync(d, q) })),
        el('button', { class: 'btn small primary', type: 'button', text: 'Selesai', onclick: closeDialog }),
      ]),
    ]));
    body.querySelector('.btn.primary').focus();
  }

  const PICK_MAX = 60; // pilihan manual per video: cukup yang durasinya paling dekat
  function renderSyncResult(d, p, body, r) {
    const name = pInfo(p).name;
    const postTitle = (po) => po.title || 'Tanpa judul';
    const facts = (po) => [fmtClip(po.duration), po.publishedAt ? fmtAt(po.publishedAt, d) : '', Number.isFinite(po.views) ? `${fmtViews(po.views)} views` : '', po.privacy && po.privacy !== 'public' ? po.privacy : ''].filter(Boolean).join(' · ');
    const line = (po) => [postTitle(po), facts(po)].filter(Boolean).join(' · ');
    const noteText = (po) => (po.note ? 'Sudah ada di rak sebagai catatan tersendiri; keduanya akan digabung.' : '');
    const loose = [...(r.others || []), ...(r.recorded || [])];
    const nearest = (row) => {
      const gap = (po) => (Number.isFinite(row.duration) && Number.isFinite(po.duration) ? Math.abs(row.duration - po.duration) : 1e6);
      return loose.slice().sort((x, y) => gap(x) - gap(y) || (y.publishedAt || 0) - (x.publishedAt || 0)).slice(0, PICK_MAX);
    };
    const items = r.rows.map((row) => {
      const found = !!row.post;
      const opts = found ? row.alternatives : nearest(row);
      const cb = el('input', { type: 'checkbox' });
      cb.checked = row.status === 'match';
      const option = (o) => el('option', { value: o.id, text: line(o) });
      const sel = found
        ? opts.length > 1 ? el('select', { 'aria-label': `Pilih video kanal untuk ${row.title}` }, opts.map(option)) : null
        : opts.length ? el('select', { 'aria-label': `Pilih video kanal untuk ${row.title}` }, [el('option', { value: '', text: `Pilih video ${name} yang sama` }), ...opts.map(option)]) : null;
      const url = row.status === 'match' ? null : el('input', { type: 'text', placeholder: sel || found ? `Atau tempel URL ${name}` : `Tempel URL ${name} bila sudah tayang`, 'aria-label': `URL ${name} untuk ${row.title}`, autocomplete: 'off' });
      const cur = () => (sel ? opts.find((o) => o.id === sel.value) : row.post);
      const open = el('a', { class: 'btn small ghost open', target: '_blank', rel: 'noopener noreferrer', text: 'Buka di kanal' });
      const info = el('div', { class: 'muted small' });
      const paint = () => {
        const po = cur();
        info.textContent = po ? [sel ? '' : line(po), noteText(po)].filter(Boolean).join('. ') : '';
        info.classList.toggle('hidden', !info.textContent);
        open.classList.toggle('hidden', !po || !po.url);
        if (po && po.url) open.href = po.url;
      };
      paint();
      const head = found ? el('label', { class: 'check' }, [cb, el('span', { text: row.title })]) : el('div', { class: 'srow-title', text: [row.title, fmtClip(row.duration)].filter(Boolean).join(' · ') });
      const pick = () => {
        const typed = url && url.value.trim();
        if (typed) return typed;
        const po = cur();
        return po && (!found || cb.checked) ? po.id : null;
      };
      return { row, cb, sel, url, paint, pick, node: el('div', { class: 'srow' }, [head, sel, info, open, url]) };
    });
    // Ada di kanal, belum ada di rak.
    const adds = (r.others || []).map((po) => {
      const cb = el('input', { type: 'checkbox' });
      const near = po.similar && po.similar.length ? `Mirip dengan "${po.similar[0]}" di rak. Kalau videonya sama, pilih di bagian Perlu dicek.` : '';
      return { po, cb, node: el('div', { class: 'srow' }, [
        el('label', { class: 'check' }, [cb, el('span', {}, [postTitle(po), el('div', { class: 'muted small', text: facts(po) }), near ? el('div', { class: 'muted small', text: near }) : null])]),
        po.url ? el('a', { class: 'btn small ghost open', href: po.url, target: '_blank', rel: 'noopener noreferrer', text: 'Buka di kanal', 'aria-label': `Buka ${postTitle(po)} di kanal` }) : null,
      ]) };
    });
    const links = () => items.map((it) => ({ jobId: it.row.jobId, post: it.pick() })).filter((x) => x.post);
    // Postingan yang dipilih untuk video rak tidak ikut dibuatkan catatan baru.
    const newIds = () => {
      const used = new Set(links().map((l) => l.post));
      return adds.filter((a) => a.cb.checked && !used.has(a.po.id)).map((a) => a.po.id);
    };
    const all = el('input', { type: 'checkbox' });
    const msg = el('div', { class: 'small error', role: 'alert' });
    const go = el('button', { class: 'btn small primary', type: 'button' });
    const refresh = () => {
      const l = links().length;
      const a = newIds().length;
      go.textContent = l && a ? `Tandai ${l} tayang, masukkan ${a} ke rak` : l ? `Tandai tayang (${l})` : a ? `Masukkan ke rak (${a})` : 'Belum ada yang dipilih';
      go.disabled = !l && !a;
      all.checked = !!adds.length && adds.every((x) => x.cb.checked);
    };
    for (const it of items) {
      it.cb.onchange = refresh;
      if (it.sel) it.sel.onchange = () => (it.paint(), refresh());
      if (it.url) it.url.oninput = refresh;
    }
    for (const a of adds) a.cb.onchange = refresh;
    all.onchange = () => (adds.forEach((a) => (a.cb.checked = all.checked)), refresh());
    const group = (status, title, hint) => {
      const list = items.filter((it) => it.row.status === status);
      return list.length ? [el('h4', { text: `${title} (${list.length})` }), el('div', { class: 'muted small', text: hint }), ...list.map((it) => it.node)] : [];
    };
    // Server menerima paling banyak 100 per permintaan.
    const inBatches = async (list, act, make, each) => {
      for (let i = 0; i < list.length; i += 100) {
        const res = await api(`/api/divisions/${d.id}/social/${p}/${act}`, { method: 'POST', body: make(list.slice(i, i + 100)) });
        for (const j of res.jobs) S.jobs.set(j.id, j);
        for (const [key, x] of Object.entries(res.results)) each(key, x);
      }
    };
    go.onclick = async () => {
      const l = links();
      const a = newIds();
      const done = { linked: 0, adopted: 0, errors: [] };
      const rowTitle = new Map(items.map((it) => [it.row.jobId, it.row.title]));
      const addTitle = new Map(adds.map((x) => [x.po.id, postTitle(x.po)]));
      go.disabled = true;
      go.textContent = 'Memproses…';
      msg.textContent = '';
      let failed = null;
      try {
        await inBatches(l, 'link', (links) => ({ links }), (id, x) => (x.ok ? done.linked++ : done.errors.push({ title: rowTitle.get(id) || id, error: x.error })));
        await inBatches(a, 'adopt', (posts) => ({ posts }), (id, x) => (x.ok ? done.adopted++ : done.errors.push({ title: addTitle.get(id) || id, error: x.error })));
      } catch (err) {
        failed = err;
      }
      renderSocial();
      renderShelf();
      if (failed && !done.linked && !done.adopted) {
        msg.textContent = `Gagal: ${failed.message}`;
        return refresh();
      }
      if (failed) done.errors.push({ title: 'Sebagian belum diproses', error: failed.message });
      syncDone(d, p, body, done);
    };
    const empty = !items.length && !adds.length;
    body.replaceChildren(el('div', { class: 'form' }, [
      el('div', { class: 'muted small', text: r.total ? `${r.total} video terbaca di kanal${r.truncated ? ' (hanya yang terbaru)' : ''}. Tidak ada yang diunggah.` : `Tidak ada video${p === 'facebook' || p === 'instagram' ? ' Reels' : ''} yang terbaca di kanal ${name} ini.` }),
      empty && r.total ? el('div', { class: 'alert ok', text: 'Semua video kanal ini sudah tercatat di rak.' }) : null,
      ...group('match', 'Cocok', 'Judul dan durasinya sama dengan satu video di kanal. Periksa lalu lepas centang yang salah.'),
      ...group('check', 'Perlu dicek', 'Mirip tetapi belum pasti. Pilih video kanal yang benar lalu centang, atau tempel URL-nya.'),
      ...group('none', 'Tidak ditemukan', `Tidak ada judul yang mirip di kanal. Kalau videonya tayang di ${name} dengan judul lain, pilih sendiri. Kalau belum tayang, biarkan kosong.`),
      ...(adds.length ? [
        el('h4', { text: `Ada di kanal, belum ada di rak (${adds.length})` }),
        el('div', { class: 'muted small', text: 'Dicatat di rak tanpa file video, supaya views-nya terpantau dan idenya tidak diulang. Pilih hanya yang milik divisi ini.' }),
        adds.length > 1 ? el('label', { class: 'check' }, [all, el('b', { text: 'Pilih semua' })]) : null,
        ...adds.map((a) => a.node),
      ] : []),
      msg,
      el('div', { class: 'row end syncfoot' }, [el('button', { class: 'btn small ghost', type: 'button', text: 'Tutup', onclick: closeDialog }), empty ? null : go]),
    ]));
    refresh();
  }

  // Bagian tab Antrean: video yang belum ada di kanal yang baru dihubungkan, per kanal.
  function extendSections(d) {
    return extendPlatforms(d).flatMap((p) => {
      const n = extendCandidates(d, p).length;
      if (!n) return [];
      const name = pInfo(p).name;
      return [
        el('h4', { text: `Belum ada di ${name} (${n})` }),
        el('div', { class: 'muted small', text: `Video ini belum diterbitkan ke ${name}. Pilih yang ingin ikut; kanal yang sudah tayang tidak diubah.` }),
        el('div', { class: 'row' }, [el('button', { type: 'button', class: 'btn small', text: 'Pilih video', onclick: () => openExtend(d, p) })]),
      ];
    });
  }

  // Terbitkan video yang sudah ada ke kanal yang baru dihubungkan. `only` (opsional) membatasi pilihan ke video tertentu.
  function openExtend(d, p, only) {
    const name = pInfo(p).name;
    const cands = extendCandidates(d, p).filter((j) => !only || only.includes(j.id));
    if (!cands.length) return;
    const queues = (d.social && d.social.queues) || [];
    const body = el('div', { class: 'form' });
    const boxes = cands.map((j) => {
      const cb = el('input', { type: 'checkbox', value: j.id });
      if (only) cb.checked = true;
      const live = Object.entries(j.publish.targets).filter(([, t]) => t.status === 'done').map(([q]) => pInfo(q).name).join(', ');
      return { j, cb, row: el('label', { class: 'check' }, [cb, el('span', {}, [` ${titleOfPub(j)}`, el('div', { class: 'muted small', text: `${live ? `Tayang di ${live}` : 'Belum tayang'} · ${fmtViews(viewsOf(j))} views` })])]) };
    });
    const all = el('input', { type: 'checkbox' });
    const target = el('select', { 'aria-label': `Cara menerbitkan ke ${name}` }, [
      ...queues.map((q) => el('option', { value: q.id, text: `Antrean ${queueLabel(q)}` })),
      el('option', { value: 'now', text: 'Sekarang, di luar antrean (satu video)' }),
    ]);
    const msg = el('div', { class: 'small error' });
    const go = el('button', { class: 'btn small primary', type: 'submit', text: 'Masukkan antrean', disabled: '' });
    const picked = () => boxes.filter((b) => b.cb.checked).map((b) => b.j.id);
    const sync = () => {
      const n = picked().length;
      const now = target.value === 'now';
      all.checked = n === boxes.length;
      go.textContent = now ? 'Terbitkan sekarang' : 'Masukkan antrean';
      go.disabled = !n || (now && n > 1);
      msg.textContent = now && n > 1 ? 'Terbitkan sekarang hanya untuk satu video. Pilih antrean untuk beberapa video.' : '';
    };
    all.onchange = () => (boxes.forEach((b) => (b.cb.checked = all.checked)), sync());
    boxes.forEach((b) => (b.cb.onchange = sync));
    target.onchange = sync;
    const notes = [
      queues.length ? 'Video baru tetap didahulukan; video yang dipilih mengisi slot yang tersisa.' : 'Divisi ini belum punya antrean, jadi beberapa video belum bisa dicicil. Buat antrean di tab Antrean, atau terbitkan satu video sekarang.',
      p === 'tiktok' && (d.social || {}).tiktokMode !== 'direct' ? 'TikTok mode draf: video masuk ke draf aplikasi TikTok (maksimal 5 draf per 24 jam) dan caption disalin sendiri dari detail video.' : null,
    ].filter(Boolean);
    const showResult = (results) => {
      const title = (id) => { const j = S.jobs.get(id); return j ? titleOfPub(j) : id; };
      const okN = Object.values(results).filter((r) => r.ok).length;
      const bad = Object.entries(results).filter(([, r]) => !r.ok);
      if (okN) $('socMsg').textContent = `${okN} video diterbitkan ke ${name}.`;
      body.replaceChildren(el('div', { class: 'form' }, [
        el('div', { class: okN ? 'alert ok' : 'alert bad', text: okN ? `${okN} video masuk proses terbit ke ${name}.` : `Tidak ada video yang bisa diterbitkan ke ${name}.` }),
        ...bad.map(([id, r]) => el('div', { class: 'small' }, [el('b', { text: `${title(id)}: ` }), el('span', { class: 'error', text: r.error })])),
        el('div', { class: 'row end' }, [el('button', { class: 'btn small primary', type: 'button', text: 'Tutup', onclick: closeDialog })]),
      ]));
    };
    const form = el('form', { class: 'form' }, [
      el('div', { class: 'muted small', text: `Pilih video yang ingin diterbitkan juga ke ${name}. Kanal yang sudah tayang tidak diubah.` }),
      syncPlatforms(d).includes(p) ? el('div', { class: 'muted small', text: `Kalau ada yang sudah pernah tayang di ${name}, cocokkan dulu dengan kanalnya supaya tidak terunggah dua kali.` }) : null,
      el('div', { class: 'wlist' }, [only ? null : el('label', { class: 'check' }, [all, el('b', { text: ' Pilih semua' })]), ...boxes.map((b) => b.row)].filter(Boolean)),
      el('label', {}, ['Terbitkan lewat', target]),
      ...notes.map((t) => el('div', { class: 'muted small', text: t })),
      msg,
      el('div', { class: 'row end' }, [el('button', { class: 'btn small ghost', type: 'button', text: 'Batal', onclick: closeDialog }), go]),
    ]);
    form.onsubmit = async (e) => {
      e.preventDefault();
      go.disabled = true;
      go.textContent = 'Memproses…';
      try {
        const now = target.value === 'now';
        const r = await api(`/api/divisions/${d.id}/social/extend`, { method: 'POST', body: { platform: p, jobIds: picked(), mode: now ? 'now' : 'queue', queueId: now ? '' : target.value } });
        for (const j of r.jobs) S.jobs.set(j.id, j);
        renderSocial();
        renderShelf();
        showResult(r.results);
      } catch (err) {
        msg.textContent = `Gagal: ${err.message}`;
        sync();
      }
    };
    body.replaceChildren(form);
    sync();
    openDialog(`Terbitkan ke ${name}`, body);
  }

  function sparkline(history, w = 300, h = 64) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('class', 'spark');
    const pts = (history || []).filter((p) => Array.isArray(p) && p.length === 2);
    if (pts.length < 2) {
      const t = document.createElementNS(NS, 'text');
      t.setAttribute('x', '8');
      t.setAttribute('y', String(h / 2 + 4));
      t.textContent = 'Grafik muncul setelah statistik diambil beberapa kali.';
      svg.append(t);
      return svg;
    }
    const t0 = pts[0][0];
    const t1 = pts[pts.length - 1][0] || t0 + 1;
    const vmax = Math.max(1, ...pts.map((p) => p[1]));
    const xy = pts.map(([t, v]) => [4 + ((t - t0) / Math.max(1, t1 - t0)) * (w - 8), h - 4 - (v / vmax) * (h - 12)]);
    const line = document.createElementNS(NS, 'polyline');
    line.setAttribute('points', xy.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' '));
    const area = document.createElementNS(NS, 'polygon');
    area.setAttribute('points', `${xy[0][0]},${h - 4} ${line.getAttribute('points')} ${xy[xy.length - 1][0]},${h - 4}`);
    area.setAttribute('class', 'area');
    svg.append(area, line);
    return svg;
  }

  function renderSocialDot() {
    const held = [...S.jobs.values()].filter((j) => j.publish && j.publish.status === 'held').length;
    const failed = [...S.jobs.values()].filter((j) => j.publish && j.publish.status === 'failed').length;
    const dot = $('socialDot');
    dot.classList.toggle('hidden', !held && !failed && !pausedAll());
    dot.classList.toggle('bad', !!failed || pausedAll());
    dot.title = `${held ? `${held} video di rak, belum masuk antrean` : 'Sosmed'}${failed ? ` · ${failed} gagal` : ''}${pausedAll() ? ' · semua dijeda' : ''}`;
  }

  // Ringkasan + jeda darurat di Ruang CEO.
  function renderSocialSummary() {
    const box = $('socialSummary');
    const today = new Date().toDateString();
    const rows = S.divisions.map((d) => {
      const js = socialJobs(d.id);
      const n = (st) => js.filter((j) => j.publish.status === st).length;
      const todayPub = js.filter((j) => j.publish.publishedAt && new Date(j.publish.publishedAt).toDateString() === today).length;
      const acc = (d.social && d.social.accounts) || {};
      const accErr = Object.values(acc).some((a) => a && a.error);
      const targets = (d.social && d.social.targets) || [];
      return el('div', { class: 'item', onclick: () => (n('held') || !targets.length ? openSocial(d.id, { view: targets.length ? 'queue' : 'settings' }) : openShelf(d.id)) }, [
        el('div', { class: 'item-head' }, [
          el('span', { class: 'dot', style: `background:${d.color}` }),
          el('span', { class: 'item-title', text: d.name }),
          d.social && d.social.paused ? el('span', { class: 'pill error', text: 'dijeda' }) : null,
          accErr ? el('span', { class: 'pill error', text: 'akun bermasalah' }) : null,
        ]),
        targets.length
          ? el('div', { class: 'facts' }, [
              el('span', {}, [el('b', { text: String(n('queued')) }), ' di antrean']),
              el('span', {}, [el('b', { text: String(n('scheduled') + n('uploading')) }), ' diterbitkan']),
              el('span', {}, [el('b', { text: String(todayPub) }), ' tayang hari ini']),
              n('failed') ? el('span', { class: 'bad' }, [el('b', { text: String(n('failed')) }), ' gagal']) : null,
            ])
          : el('div', { class: 'item-sub', text: 'Sosmed belum diatur untuk divisi ini.' }),
        targets.length ? el('div', { class: 'item-sub one', title: chanLabel(d), text: `Kanal: ${chanLabel(d)}` }) : null,
      ]);
    });
    box.replaceChildren(
      el('div', { class: `pausebox ${pausedAll() ? 'on' : ''}` }, [
        el('div', {}, [el('b', { text: pausedAll() ? 'Semua upload sosmed sedang dijeda' : 'Upload sosmed berjalan normal' }), el('div', { class: 'muted small', text: pausedAll() ? 'Tidak ada upload baru yang dimulai. Upload yang sudah berjalan dibiarkan selesai.' : 'Jeda darurat menghentikan upload baru di semua divisi dalam ±30 detik.' })]),
        el('button', {
          class: `btn small ${pausedAll() ? 'primary' : 'danger'}`,
          text: pausedAll() ? 'Lanjutkan semua' : 'Jeda semua',
          onclick: async () => {
            if (!pausedAll() && !confirm('Jeda semua upload sosmed di semua divisi?')) return;
            try {
              S.settings = await api('/api/settings/social-pause', { method: 'POST', body: { paused: !pausedAll() } });
              office.setSettings(S.settings);
              renderSocialSummary();
              renderSocialDot();
            } catch (err) {
              alert(err.message);
            }
          },
        }),
      ]),
      ...(rows.length ? rows : [el('div', { class: 'empty', text: 'Belum ada divisi.' })]),
    );
  }

  function renderSocial() {
    renderSocialDot();
    renderSocialSummary();
    renderExternal();
    renderShelf();
    if (S.tab !== 'social') return;
    const sel = $('socDivision');
    if (!S.divisions.length) {
      sel.replaceChildren(el('option', { value: '', text: '— buat divisi dulu —' }));
      $('socHead').replaceChildren();
      $('socBody').replaceChildren(el('div', { class: 'empty', text: 'Buat divisi dulu di tab CEO.' }));
      return;
    }
    if (!divOf(S.sosmed.divisionId)) S.sosmed.divisionId = ($('cmdDivision').value && divOf($('cmdDivision').value) ? $('cmdDivision').value : S.divisions[0].id);
    sel.replaceChildren(...S.divisions.map((d) => el('option', { value: d.id, text: d.name })));
    sel.value = S.sosmed.divisionId;
    const d = divOf(S.sosmed.divisionId);
    const social = d.social || {};
    document.querySelectorAll('#socNav button').forEach((b) => b.classList.toggle('active', b.dataset.v === S.sosmed.view && !S.sosmed.jobId));

    // Kepala: Manajer Sosmed divisi ini
    const js = socialJobs(d.id);
    const waiting = js.filter((j) => j.publish.status === 'queued');
    const held = js.filter((j) => j.publish.status === 'held');
    const uploading = js.find((j) => j.publish.status === 'uploading');
    const hasQueue = (social.queues || []).length > 0;
    const status = pausedAll() ? 'Semua sosmed sedang dijeda dari Ruang CEO.' : social.paused ? 'Sosmed divisi ini sedang dijeda.' : uploading ? `Sedang mengunggah “${uploading.title || uploading.topic || 'video'}”.` : held.length ? `${held.length} video di rak, belum masuk antrean.` : waiting.length ? `${waiting.length} video di antrean.` : (social.targets || []).length ? (hasQueue ? 'Siap. Video yang lolos QC masuk antrean terjadwal.' : 'Siap. Tanpa antrean, video yang lolos QC langsung terbit.') : 'Belum ada platform tujuan. Atur di tab Akun & Pengaturan.';
    const warn = connectionWarning(d);
    $('socHead').replaceChildren(
      el('div', { class: 'staff-avatar', style: 'background:#8b5cf633;border:2px solid #8b5cf6', text: '🎧' }),
      el('div', { style: 'flex:1;min-width:0' }, [
        el('h3', { text: `Manajer Sosmed · ${d.name}` }),
        el('div', { class: 'muted small', text: `${status}${S.social && S.social.mock ? ' (mode simulasi: upload tiruan)' : ''}` }),
        el('div', { class: 'small', text: `Kanal tujuan: ${chanLabel(d)}` }),
        el('div', { class: 'row', style: 'margin-top:6px' }, [
          el('button', { class: `btn small ${social.paused ? '' : 'ghost'}`, text: social.paused ? 'Lanjutkan sosmed divisi' : 'Jeda sosmed divisi', onclick: () => saveSocial(d, { paused: !social.paused }, social.paused ? 'Sosmed divisi dilanjutkan.' : 'Sosmed divisi dijeda.') }),
          el('button', { class: 'btn small ghost', text: 'Rak video', title: 'Semua video divisi ini, hasil & analitiknya', onclick: () => openShelf(d.id) }),
        ]),
        warn,
      ]),
    );

    if (S.sosmed.jobId && S.jobs.get(S.sosmed.jobId)) return renderSocialDetail(d, S.jobs.get(S.sosmed.jobId));
    S.sosmed.jobId = null;
    if (S.sosmed.view === 'settings') return renderSocialSettings(d);
    return renderSocialQueue(d);
  }

  // Peringatan koneksi untuk divisi: aplikasi belum disetup (urusan Manager Hubungan Eksternal)
  // atau akun divisi belum dihubungkan (urusan Manajer Sosmed). null jika semua beres.
  function connectionIssue(d) {
    const social = (d && d.social) || {};
    const acc = social.accounts || {};
    for (const p of social.targets || []) {
      const info = pInfo(p);
      if (info.available === false) continue;
      if (!socialReady(p)) return { kind: 'setup', platform: p, text: `Koneksi ${info.name} kantor belum disiapkan. Minta Manager Hubungan Eksternal di Ruang CEO untuk setup dulu; setelah itu akun divisi ini bisa dihubungkan.` };
      const a = acc[p] || {};
      if (a.choose) return { kind: 'choose', platform: p, text: `Halaman untuk ${info.name} belum dipilih. Buka pengaturan sosmed divisi ini.` };
      if (!a.connected) return { kind: 'connect', platform: p, text: `Akun ${info.name} divisi ini belum dihubungkan. Video yang disetujui akan menunggu sampai akun terhubung.` };
      if (a.error) return { kind: 'connect', platform: p, text: `Akun ${info.name} perlu dihubungkan ulang: ${a.error}` };
    }
    return null;
  }
  function connectionWarning(d, compact = false) {
    const w = connectionIssue(d);
    if (!w) return null;
    const btn = w.kind === 'setup'
      ? el('button', { type: 'button', class: 'btn small', text: 'Temui Manager Hubungan Eksternal', onclick: () => openExternal() })
      : w.kind === 'choose'
      ? el('button', { type: 'button', class: 'btn small primary', text: 'Pilih Halaman', onclick: () => openSocial(d.id, { view: 'settings' }) })
      : el('a', { class: 'btn small primary', href: `/api/oauth/${w.platform}/start?division=${encodeURIComponent(d.id)}`, text: `Hubungkan ${pInfo(w.platform).name}` });
    return el('div', { class: `alert ${w.kind === 'setup' ? 'warn' : 'bad'}`, style: compact ? '' : 'margin-top:8px' }, [el('div', { text: `${w.text}` }), el('div', { class: 'row', style: 'margin-top:6px' }, [btn])]);
  }
  $('socDivision').onchange = () => {
    S.sosmed.divisionId = $('socDivision').value;
    S.sosmed.jobId = null;
    S.sosmed.formFor = null;
    $('socMsg').textContent = '';
    office.focusDivision(S.sosmed.divisionId);
    renderSocial();
  };
  document.querySelectorAll('#socNav button').forEach(
    (b) =>
      (b.onclick = () => {
        S.sosmed.view = b.dataset.v;
        S.sosmed.jobId = null;
        S.sosmed.formFor = null;
        $('socMsg').textContent = '';
        renderSocial();
      }),
  );

  // Tanpa berkas thumbnail: gambar dari YouTube bila videonya tayang di sana (dimuat langsung, tidak disimpan di server).
  function thumbEl(j, cls = 'thumb') {
    const f = (j.files || []).find((x) => x.name === 'thumbnail.jpg');
    const yt = f ? null : window.youtubeThumb(j);
    if (yt) {
      const img = el('img', { class: cls, src: yt, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      img.onerror = () => img.replaceWith(el('div', { class: `${cls} empty-thumb`, text: 'Tanpa gambar' }));
      return img;
    }
    return f ? el('img', { class: cls, src: `/api/jobs/${j.id}/files/thumbnail.jpg?v=${Math.round(f.mtime)}`, alt: '', loading: 'lazy' }) : el('div', { class: `${cls} empty-thumb`, text: 'Tanpa gambar' });
  }

  // Form tambah antrean dibangun sekali per divisi supaya isiannya tidak hilang saat layar diperbarui.
  function buildQueueForm(d) {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: tzOf(d) });
    const qStart = el('input', { type: 'time', value: '12:00', required: '' });
    const qEnd = el('input', { type: 'time', value: '15:00', required: '' });
    const qSlots = el('input', { type: 'number', min: '1', max: '20', value: '1', required: '' });
    const qDate = el('input', { type: 'date', value: today, min: today });
    const qDaily = el('input', { type: 'radio', name: `qrepeat-${d.id}`, value: 'daily', checked: '' });
    const qWeekly = el('input', { type: 'radio', name: `qrepeat-${d.id}`, value: 'weekly' });
    const qOnce = el('input', { type: 'radio', name: `qrepeat-${d.id}`, value: 'date' });
    const dateBox = el('label', { class: 'hidden' }, ['Tanggal', qDate]);
    const dayBoxes = WEEK.map(([n, , full]) => el('input', { type: 'checkbox', class: 'sr-only', value: String(n), 'aria-label': full }));
    WEEK.forEach(([n], i) => { if (n >= 1 && n <= 5) dayBoxes[i].checked = true; }); // awal: Senin sampai Jumat
    // Pemilih hari: tujuh hari dalam satu jalur, hari terpilih jadi bulatan penuh. Kotak centang asli tetap ada
    // (tersembunyi) supaya Tab, Spasi, dan pembaca layar bekerja seperti biasa.
    const daysBox = el('div', { class: 'qdays hidden', role: 'group', 'aria-label': 'Hari antrean' }, dayBoxes.map((b, i) => el('label', { class: 'qday', title: WEEK[i][2] }, [b, el('span', { text: WEEK[i][1] })])));
    const sync = () => {
      dateBox.classList.toggle('hidden', !qOnce.checked);
      daysBox.classList.toggle('hidden', !qWeekly.checked);
    };
    [qDaily, qWeekly, qOnce].forEach((r) => (r.onchange = sync));
    const repeat = () => (qOnce.checked ? 'date' : qWeekly.checked ? 'weekly' : 'daily');
    const days = () => dayBoxes.filter((b) => b.checked).map((b) => Number(b.value));
    const msg = el('div', { class: 'small error' });
    const form = el('form', { class: 'qadd' }, [
      el('h4', { text: 'Tambah antrean' }),
      el('div', { class: 'muted small', text: 'Tanpa antrean, video yang lolos QC langsung terbit. Slot membatasi berapa video yang diunggah per sesi; jumlah video yang menunggu tidak dibatasi.' }),
      el('div', { class: 'row qfields' }, [el('label', {}, ['Jam mulai', qStart]), el('label', {}, ['Jam selesai', qEnd]), el('label', {}, ['Slot per sesi', qSlots])]),
      el('div', { class: 'checks', role: 'radiogroup', 'aria-label': 'Jenis antrean' }, [el('label', { class: 'check' }, [qDaily, ' Setiap hari']), el('label', { class: 'check' }, [qWeekly, ' Hari tertentu']), el('label', { class: 'check' }, [qOnce, ' Tanggal tertentu']), dateBox]),
      daysBox,
      el('div', { class: 'row' }, [el('button', { class: 'btn small primary', type: 'submit', text: 'Tambah antrean' })]),
      msg,
    ]);
    form.onsubmit = async (e) => {
      e.preventDefault();
      msg.textContent = '';
      if (!qStart.value || !qEnd.value || qStart.value >= qEnd.value) return (msg.textContent = 'Jam selesai harus setelah jam mulai.');
      if (qOnce.checked && !qDate.value) return (msg.textContent = 'Pilih tanggalnya.');
      if (qWeekly.checked && !days().length) return (msg.textContent = 'Centang minimal satu hari.');
      const slots = parseInt(qSlots.value, 10);
      if (!(slots >= 1 && slots <= 20)) return (msg.textContent = 'Slot per sesi harus 1 sampai 20.');
      try {
        const div = await api(`/api/divisions/${d.id}/social/queues`, { method: 'POST', body: { start: qStart.value, end: qEnd.value, repeat: repeat(), date: qOnce.checked ? qDate.value : null, days: qWeekly.checked ? days() : null, slots } });
        const i = S.divisions.findIndex((x) => x.id === div.id);
        if (i >= 0) S.divisions[i] = div;
        $('socMsg').textContent = 'Antrean ditambahkan.';
        renderSocial();
        office.setData(S.divisions, jobsSorted(), false, S.rules);
      } catch (err) {
        msg.textContent = `Gagal: ${err.message}`;
      }
    };
    return form;
  }

  function renderSocialQueue(d) {
    const box = $('socBody');
    const js = socialJobs(d.id);
    const queues = (d.social && d.social.queues) || [];
    const fifo = (a, b) => (a.publish.queuedAt || a.publish.createdAt) - (b.publish.queuedAt || b.publish.createdAt);
    const waiting = js.filter((j) => j.publish.status === 'queued').sort(fifo);
    const shelf = js.filter((j) => j.publish.status === 'held').sort(fifo);
    const failed = js.filter((j) => ['failed', 'partial'].includes(j.publish.status) && Object.values(j.publish.targets).some((t) => t.status === 'failed'));
    const pulled = js.filter((j) => j.publish.status === 'withdrawn').sort((a, b) => (b.publish.withdrawnAt || 0) - (a.publish.withdrawnAt || 0));
    const live = js.filter((j) => ['scheduled', 'uploading'].includes(j.publish.status)).sort((a, b) => a.publish.scheduledAt - b.publish.scheduledAt);
    const titleOf = (j) => (j.publish.meta.youtube && j.publish.meta.youtube.title) || j.title || j.topic || 'Tanpa judul';
    const row = (j, sub, actions) =>
      el('div', { class: 'qrow' }, [
        thumbEl(j, 'qthumb'),
        el('div', { class: 'qinfo', onclick: () => ((S.sosmed.jobId = j.id), renderSocial()) }, [el('div', { class: 'item-title', text: titleOf(j) }), el('div', { class: 'muted small', text: sub })]),
        el('div', { class: 'qact' }, actions),
      ]);
    const nowBtn = (j) => el('button', { class: 'btn small', text: 'Terbitkan sekarang', title: 'Lewati antrean dan unggah sekarang', onclick: () => confirm('Unggah video ini sekarang, di luar antrean?') && pubAction(j, 'now', {}, 'Mulai diunggah.') });
    const cancelBtn = (j) => el('button', { class: 'btn small quiet', text: cancelLabel(j), onclick: () => confirm(cancelConfirm(j)) && pubAction(j, 'cancel', {}, 'Publikasi dibatalkan.') });
    const todayKey = new Date().toLocaleDateString('en-CA', { timeZone: tzOf(d) });
    const usedIn = (q, key) => js.filter((j) => j.publish.session === `${q.id}:${key}` && !['cancelled', 'held', 'queued'].includes(j.publish.status)).length;
    // Antrean tanggal menampung sebanyak slotnya; antrean harian dan hari tertentu tanpa batas.
    const canTake = (q) => q.repeat !== 'date' || waiting.filter((j) => j.publish.queueId === q.id).length + usedIn(q, q.date) < q.slots;

    // Kartu video di dalam kartu antrean, dengan tombol x bulat untuk mengembalikannya ke rak.
    const videoCard = (j, q) =>
      el('div', { class: 'vcard' }, [
        el('div', { class: 'vthumb', role: 'button', tabindex: '0', 'aria-label': `Buka detail ${titleOf(j)}`, onclick: () => ((S.sosmed.jobId = j.id), renderSocial()), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); S.sosmed.jobId = j.id; renderSocial(); } } }, [thumbEl(j, 'thumb')]),
        el('button', { type: 'button', class: 'xbtn', title: 'Keluarkan dari antrean (kembali ke rak)', 'aria-label': `Keluarkan ${titleOf(j)} dari antrean`, text: '×', onclick: () => pubAction(j, 'unqueue', {}, 'Video dikembalikan ke rak.') }),
        el('div', { class: 'vtitle', title: titleOf(j), text: titleOf(j) }),
        el('div', { class: 'muted small', text: `${j.publish.backfill ? `Ke ${pendingNames(j)} · ` : ''}${j.publish.etaAt ? `Perkiraan ${fmtAt(j.publish.etaAt, d)}` : 'Menunggu sesi'}` }),
      ]);
    const queueCard = (q) => {
      const mine = waiting.filter((j) => j.publish.queueId === q.id);
      const sessionToday = q.repeat === 'daily' || (q.repeat === 'weekly' ? (q.days || []).includes(weekdayOf(todayKey)) : q.date === todayKey);
      const pick = el('select', { 'aria-label': 'Pilih video dari rak' }, [el('option', { value: '', text: 'Pilih video dari rak…' }), ...shelf.map((j) => el('option', { value: j.id, text: titleOf(j) }))]);
      const add = el('button', { type: 'button', class: 'btn small', text: 'Masukkan', onclick: () => {
        const j = S.jobs.get(pick.value);
        if (j) pubAction(j, 'assign', { queueId: q.id }, 'Video masuk antrean.');
      } });
      return el('div', { class: 'qcard' }, [
        el('div', { class: 'qcard-head' }, [
          el('div', { class: 'qcard-title' }, [
            el('div', { class: 'item-title', text: `${q.start} sampai ${q.end}` }),
            el('div', { class: 'muted small', text: `${repeatText(q, true)} · ${q.slots} slot per sesi` }),
            el('div', { class: 'muted small', text: `${sessionToday ? `Sesi hari ini: ${usedIn(q, todayKey)} dari ${q.slots} slot terpakai · ` : q.repeat === 'weekly' ? 'Tidak ada sesi hari ini · ' : 'Belum dimulai · '}${mine.length} video menunggu` }),
          ]),
          el('button', { type: 'button', class: 'btn small quiet danger', text: 'Hapus antrean', onclick: () => confirm(mine.length ? `Hapus antrean ini? ${mine.length} video di dalamnya dikembalikan ke rak.` : 'Hapus antrean ini?') && api(`/api/divisions/${d.id}/social/queues/${q.id}`, { method: 'DELETE' }).then((div) => {
            const i = S.divisions.findIndex((x) => x.id === div.id);
            if (i >= 0) S.divisions[i] = div;
            $('socMsg').textContent = mine.length ? `Antrean dihapus. ${mine.length} video kembali ke rak.` : 'Antrean dihapus.';
            renderSocial();
            office.setData(S.divisions, jobsSorted(), false, S.rules);
          }).catch((err) => ($('socMsg').textContent = `Gagal: ${err.message}`)) }),
        ]),
        mine.length ? el('div', { class: 'qvids' }, mine.map((j) => videoCard(j, q))) : el('div', { class: 'muted small', text: shelf.length ? 'Antrean ini kosong. Pilih video dari rak di bawah, atau tunggu video baru lolos QC.' : 'Antrean ini kosong. Video baru yang lolos QC akan masuk otomatis.' }),
        shelf.length && canTake(q) ? el('div', { class: 'row qpick' }, [pick, add]) : !canTake(q) ? el('div', { class: 'muted small', text: 'Antrean ini sudah penuh.' }) : null,
      ]);
    };

    // Kerangka dibuat sekali supaya form tidak tergantikan (isian dan fokus tetap) saat ada pembaruan.
    let form = box.querySelector('form.qadd');
    if (!form || box.dataset.qdiv !== d.id) {
      form = buildQueueForm(d);
      box.dataset.qdiv = d.id;
      box.replaceChildren(form, el('div', { class: 'qlist' }));
    }
    const listBox = box.querySelector('.qlist');
    if (listBox.contains(document.activeElement) && /SELECT/.test(document.activeElement.tagName)) return; // pilihan dari rak sedang dibuka
    listBox.replaceChildren(...[
      el('h4', { text: `Antrean (${queues.length})` }),
      queues.length ? el('div', { class: 'qcards' }, queues.map(queueCard)) : el('div', { class: 'muted small', text: 'Belum ada antrean, jadi video yang lolos QC langsung diterbitkan. Isi form di atas untuk menjadwalkan.' }),
      ...syncSections(d),
      ...extendSections(d),
      shelf.length ? el('h4', { text: `Di rak, belum masuk antrean (${shelf.length})` }) : null,
      shelf.length ? el('div', { class: 'muted small', text: 'Video ini tidak diunggah otomatis. Masukkan ke antrean, terbitkan sekarang, atau batalkan.' }) : null,
      shelf.length ? el('div', { class: 'list' }, shelf.map((j) => row(j, `Lolos QC ${fmtTime(j.publish.createdAt)}`, [nowBtn(j), queues.length ? el('button', { class: 'btn small', text: 'Masukkan antrean', onclick: () => pubAction(j, 'requeue', {}, 'Masuk antrean.') }) : null, cancelBtn(j)]))) : null,
      pulled.length ? el('h4', { text: `Ditarik dari penayangan (${pulled.length})` }) : null,
      pulled.length ? el('div', { class: 'muted small', text: 'Video ini tidak diunggah otomatis lagi. Hanya tombol Unggah ulang di sini yang bisa menayangkannya lagi.' }) : null,
      pulled.length ? el('div', { class: 'list' }, pulled.map((j) => row(j, `Ditarik ${fmtTime(j.publish.withdrawnAt || 0)}`, [republishBtn(j, null, 'socMsg') || null]))) : null,
      live.length ? el('h4', { text: `Sedang diterbitkan (${live.length})` }) : null,
      live.length ? el('div', { class: 'list' }, live.map((j) => row(j, j.publish.status === 'uploading' ? 'Mengunggah' : j.publish.scheduledAt > Date.now() ? `Dijadwalkan ${fmtAt(j.publish.scheduledAt, d)}` : 'Menunggu giliran unggah', [cancelBtn(j)]))) : null,
      failed.length ? el('h4', { text: `Gagal (${failed.length})` }) : null,
      failed.length ? el('div', { class: 'list' }, failed.map((j) => row(j, j.publish.error || Object.values(j.publish.targets).map((t) => t.error).filter(Boolean)[0] || '', [el('button', { class: 'btn small primary', text: 'Coba ulang', onclick: () => pubAction(j, 'retry', {}, 'Dicoba ulang.') })]))) : null,
    ].filter(Boolean));
  }

  function renderSocialDetail(d, j) {
    const box = $('socBody');
    const pub = j.publish;
    const mp4 = (j.files || []).find((f) => f.name === 'final.mp4' && f.size > 0);
    let video = box.querySelector('video.socvideo');
    const vkey = mp4 ? `${j.id}:${mp4.mtime}` : '';
    if (!mp4) video = null;
    else if (!video || video.dataset.key !== vkey) {
      video = el('video', { class: 'socvideo', controls: '', preload: 'metadata', playsinline: '' });
      video.dataset.key = vkey;
      video.src = `/api/jobs/${j.id}/files/final.mp4?v=${Math.round(mp4.mtime)}`;
    }
    const st = pub.status;
    const hasMeta = Object.keys(pub.meta || {}).length > 0;
    const actions = el('div', { class: 'actionbar' }, [
      ['queued', 'held', 'scheduled', 'failed', 'partial', 'cancelled'].includes(st) && hasMeta ? el('button', { class: 'btn small primary', text: 'Terbitkan sekarang', onclick: () => confirm('Unggah video ini sekarang, di luar antrean?') && pubAction(j, 'now', {}, 'Mulai diunggah.') }) : null,
      ['held', 'cancelled', 'failed'].includes(st) && hasMeta ? el('button', { class: 'btn small', text: 'Masukkan antrean', onclick: () => pubAction(j, 'requeue', {}, 'Dimasukkan kembali.') }) : null,
      ['failed', 'partial'].includes(st) || Object.values(pub.targets).some((t) => ['failed', 'waiting_account'].includes(t.status)) ? el('button', { class: 'btn small', text: 'Coba ulang', onclick: () => pubAction(j, 'retry', {}, 'Dicoba ulang.') }) : null,
      ...extendBtns(d, j),
      ...syncBtns(d, j),
      ['queued', 'held', 'scheduled', 'failed'].includes(st) ? el('button', { class: 'btn small quiet danger push', text: cancelLabel(j), onclick: () => confirm(cancelConfirm(j)) && pubAction(j, 'cancel', {}, 'Publikasi dibatalkan.') }) : null,
      withdrawBtn(j, 'socMsg'),
    ]);
    const targets = Object.entries(pub.targets).map(([p, t]) => {
      const s = pub.stats[p] || {};
      return el('div', { class: 'ptarget' }, [
        el('div', { class: 'item-head' }, [
          el('b', { text: `${pInfo(p).name}` }),
          el('span', { class: `pill ${t.status === 'done' ? 'done' : ['failed', 'error', 'waiting_account'].includes(t.status) ? 'error' : t.status === 'uploading' ? 'running' : t.status === 'withdrawn' ? 'cancelled' : 'queued'}`, text: t.status === 'done' && t.draft ? 'terkirim ke draf' : TARGET_LABEL[t.status] || t.status }),
          t.url ? el('a', { class: 'btn small ghost', href: t.url, target: '_blank', rel: 'noopener noreferrer', text: 'Buka postingan' }) : null,
        ]),
        t.status === 'done' && t.draft ? el('div', { class: 'muted small', text: `Video ada di kotak masuk aplikasi ${pInfo(p).name}. Tayangkan dari sana; caption tidak ikut terkirim, salin dari bagian Caption di bawah.` }) : null,
        t.status === 'done' && !t.draft && t.noStats && !t.url && !(t.notes && t.notes.publish) ? el('div', { class: 'muted small', text: 'Tayang sebagai privat, jadi belum ada tautan dan statistik.' }) : null,
        t.status === 'withdrawn' ? el('div', { class: 'muted small', text: `Ditarik ${fmtTime(t.withdrawnAt || 0)}.${t.withdrawnManual ? ` Hanya ditandai di sini; hapus videonya sendiri di aplikasi ${pInfo(p).name}.` : ' Postingan sudah dihapus dari kanal.'} Tidak diunggah otomatis lagi.` }) : null,
        t.status === 'withdrawn' && Object.keys(pub.meta || {}).length && hasVideo(j) ? el('div', { class: 'row' }, [republishBtn(j, [p], 'socMsg', `Unggah ulang ke ${pInfo(p).name}`)]) : null,
        t.status === 'uploading' ? el('div', { class: 'bar' }, [el('div', { class: 'fill', style: `width:${Math.round((t.progress || 0) * 100)}%` })]) : null,
        t.error ? el('div', { class: 'small error', text: t.error }) : null,
        t.status === 'error' && t.nextTryAt ? el('div', { class: 'muted small', text: `Percobaan ${t.attempts} gagal; dicoba lagi ${fmtTime(t.nextTryAt)}.` }) : null,
        t.status === 'done' && !t.noStats ? el('div', { class: 'facts' }, [el('span', {}, [el('b', { text: fmtViews(s.views) }), ' views']), el('span', {}, [el('b', { text: fmtViews(s.likes) }), ' suka']), el('span', {}, [el('b', { text: fmtViews(s.comments) }), ' komentar']), el('span', { text: s.updatedAt ? `diperbarui ${fmtTime(s.updatedAt)}` : 'menunggu statistik pertama' })]) : null,
        t.status === 'done' && !t.noStats ? sparkline(s.history) : null,
        ...targetNotes(j, p, t, 'socMsg'),
      ]);
    });
    // Edit caption (sebelum upload dimulai)
    // Terkunci per kanal: yang sudah tayang atau sedang diunggah tidak bisa diubah, kanal baru yang menunggu masih bisa.
    const metaForms = Object.keys(pub.targets).map((p) => {
      const m = pub.meta[p] || {};
      const editable = !['uploading', 'done'].includes(pub.targets[p].status);
      if (p === 'youtube') {
        const title = el('input', { maxlength: '100', value: m.title || '' });
        const desc = el('textarea', { rows: '5', maxlength: '4900' });
        desc.value = m.description || '';
        const tags = el('input', { value: (m.tags || []).join(', ') });
        const form = el('form', { class: 'form' }, [
          el('label', {}, ['Judul YouTube ', el('span', { class: 'muted', text: '(maks. 100)' }), title]),
          el('label', {}, ['Deskripsi', desc]),
          el('label', {}, ['Tag ', el('span', { class: 'muted', text: '(pisahkan dengan koma)' }), tags]),
          editable ? el('div', { class: 'row end' }, [el('button', { class: 'btn small primary', type: 'submit', text: 'Simpan caption' })]) : null,
        ]);
        form.onsubmit = (e) => (e.preventDefault(), pubAction(j, 'meta', { platform: p, title: title.value, description: desc.value, tags: tags.value }, 'Caption disimpan.'));
        if (!editable) form.querySelectorAll('input,textarea').forEach((x) => (x.disabled = true));
        return el('details', { class: 'metabox', open: st === 'failed' && pub.error ? '' : undefined }, [el('summary', { text: `Caption ${pInfo(p).name}${pub.metaSource ? ` · dari ${pub.metaSource}` : ''}` }), form]);
      }
      const cap = el('textarea', { rows: '5', maxlength: '2200' });
      cap.value = m.caption || '';
      const copyBtn = p === 'tiktok' && navigator.clipboard
        ? el('button', { class: 'btn small', type: 'button', text: 'Salin caption', onclick: (e) => navigator.clipboard.writeText(cap.value).then(() => (e.target.textContent = 'Tersalin'), () => {}) })
        : null;
      const form = el('form', { class: 'form' }, [cap, el('div', { class: 'row end' }, [copyBtn, editable ? el('button', { class: 'btn small primary', type: 'submit', text: 'Simpan caption' }) : null])]);
      form.onsubmit = (e) => (e.preventDefault(), pubAction(j, 'meta', { platform: p, caption: cap.value }, 'Caption disimpan.'));
      return el('details', { class: 'metabox' }, [el('summary', { text: `Caption ${pInfo(p).name}` }), form]);
    });
    // Pertahankan isian caption yang sedang diketik.
    const typing = box.querySelector('.metabox form') && box.contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName) && box.dataset.jobId === j.id;
    if (typing) {
      const old = box.querySelector('.ptargets');
      if (old) old.replaceChildren(...targets);
      return;
    }
    box.dataset.jobId = j.id;
    // Thumbnail hasil tahap Thumbnail (Studio), dipakai saat memposting.
    const thumbFile = (j.files || []).find((f) => f.name === 'thumbnail-final.jpg' && f.size > 0);
    const vertical = d.format !== '16:9';
    const thumbBlock = thumbFile
      ? el('div', { class: 'ptarget' }, [
          el('div', { class: 'item-head' }, [el('b', { text: 'Thumbnail' }), el('a', { class: 'btn small ghost', href: `/api/jobs/${j.id}/files/thumbnail-final.jpg?download=1`, text: 'Unduh' })]),
          el('img', { class: 'thumbfinal', src: `/api/jobs/${j.id}/files/thumbnail-final.jpg?v=${Math.round(thumbFile.mtime)}`, alt: `Thumbnail ${(pub.meta.youtube && pub.meta.youtube.title) || j.title || 'video'}`, width: vertical ? '124' : '320', height: vertical ? '220' : '180', loading: 'lazy' }),
        ])
      : null;
    box.replaceChildren(
      el('div', { class: 'detail' }, [
        el('div', { class: 'row' }, [el('button', { class: 'btn small ghost', style: 'flex:0 0 auto', text: 'Kembali ke daftar', onclick: () => ((S.sosmed.jobId = null), renderSocial()) }), el('button', { class: 'btn small ghost', style: 'flex:0 0 auto', text: 'Lihat di Rak video', onclick: () => openShelf(d.id, j.id) })]),
        el('div', { class: 'item-head' }, [el('h3', { class: 'item-title', text: (pub.meta.youtube && pub.meta.youtube.title) || j.title || j.topic || 'Tanpa judul' }), el('span', { class: `pill ${PUB_PILL[st] || ''}`, text: pubLabel(j) })]),
        kv([['Antrean', st === 'queued' ? (((d.social || {}).queues || []).filter((q) => q.id === pub.queueId).map(queueLabel)[0] || '') : ''], ['Perkiraan diunggah', st === 'queued' && pub.etaAt ? `${fmtAt(pub.etaAt, d)} (${tzOf(d)})` : ''], ['Mulai diunggah', pub.scheduledAt && !['queued', 'held', 'cancelled'].includes(st) ? `${fmtAt(pub.scheduledAt, d)} (${tzOf(d)})` : ''], ['Tayang', pub.publishedAt ? fmtAt(pub.publishedAt, d) : '']]),
        pub.error ? el('div', { class: 'activity', style: 'border-color:rgba(239,68,68,.6);color:#fecaca', text: pub.error }) : null,
        actions,
        video,
        thumbBlock,
        el('div', { class: 'ptargets' }, targets),
        ...metaForms,
      ]),
    );
  }

  function saveSocial(d, body, okMsg) {
    return api(`/api/divisions/${d.id}/social`, { method: 'POST', body })
      .then((div) => {
        const i = S.divisions.findIndex((x) => x.id === div.id);
        if (i >= 0) S.divisions[i] = div;
        $('socMsg').textContent = okMsg || 'Disimpan.';
        S.sosmed.formFor = null;
        renderSocial();
        office.setData(S.divisions, jobsSorted(), false, S.rules);
      })
      .catch((err) => ($('socMsg').textContent = `Gagal: ${err.message}`));
  }

  // ---------- dialog kecil (di atas modal) ----------
  // Pemicu dicatat supaya fokus kembali ke sana saat ditutup. Panel di bawahnya dirender ulang
  // berkala, jadi elemen aslinya bisa sudah terlepas; saat itu dicari tombol berteks sama.
  let dialogOpener = null;
  function openDialog(title, body) {
    const ae = document.activeElement;
    if ($('dialog').classList.contains('hidden')) {
      dialogOpener = ae && ae !== document.body ? { node: ae, text: (ae.textContent || '').trim(), label: ae.getAttribute('aria-label') } : null;
    }
    $('dialogTitle').textContent = title;
    $('dialogBody').replaceChildren(body);
    $('dialog').classList.remove('hidden');
    const f = $('dialogBody').querySelector('input:not([readonly])');
    if (f) setTimeout(() => f.focus(), 50);
    else $('dialogClose').focus(); // dialog tanpa isian: fokus tetap masuk ke dialog, tidak tertinggal di halaman belakang
  }
  function closeDialog() {
    $('dialog').classList.add('hidden');
    $('dialogBody').replaceChildren();
    const o = dialogOpener;
    dialogOpener = null;
    if (!o) return;
    let t = o.node.isConnected ? o.node : null;
    if (!t && o.text) {
      t = [...document.querySelectorAll('#modal button')].find((b) => (b.textContent || '').trim() === o.text && b.getAttribute('aria-label') === o.label) || null;
    }
    if (t) t.focus();
  }
  $('dialogClose').onclick = closeDialog;
  $('dialog').addEventListener('mousedown', (e) => {
    if (e.target === $('dialog')) closeDialog();
  });

  // Status setup aplikasi (dipakai bersama SEMUA divisi). Rahasia tidak pernah dikirim ke browser.
  function socialSetup() {
    return (S.social && S.social.setup) || { publicUrl: {}, youtube: {}, tiktok: {}, facebook: {}, instagram: {}, policy: {} };
  }
  function socialReady(platform) {
    if (!S.social) return false;
    if (S.social.mock) return true;
    const st = socialSetup();
    return !!(S.social.secrets && st.publicUrl.value && st[platform] && st[platform].configured);
  }

  // ---------- panduan setup per platform (data di guides.js) ----------
  const redirectFor = (platform, base) => `${String(base || (S.social && S.social.publicUrl) || location.origin).trim().replace(/\/+$/, '')}/api/oauth/${platform}/callback`;
  function copyRow(getText, codeNode) {
    const code = codeNode || el('code', { style: 'flex:1', text: getText() });
    const btn = el('button', { type: 'button', class: 'btn small', style: 'flex:0 0 auto', text: 'Salin', onclick: () => {
      if (navigator.clipboard) navigator.clipboard.writeText(getText()).then(() => (btn.textContent = 'Tersalin'), () => {});
    } });
    return el('div', { class: 'row', style: 'margin-top:4px;align-items:center' }, [code, btn]);
  }
  // Daftar langkah. copyNode: baris redirect URI untuk langkah bertanda copy (boleh dinamis).
  function guideSteps(id, copyNode) {
    const g = (window.SOCIAL_GUIDES || {})[id];
    if (!g) return null;
    return el('ol', { class: 'guide-steps' }, g.steps.map((st) => el('li', {}, [
      el('b', { text: st.t }),
      el('div', { class: 'small', text: st.d }),
      st.copy ? copyNode || copyRow(() => redirectFor(id)) : null,
      st.sub ? el('ol', { class: 'guide-sub small', type: 'a' }, st.sub.map((t) => el('li', { text: t }))) : null,
      st.perms ? el('ul', { class: 'guide-sub small' }, st.perms.map(([name, why]) => el('li', {}, [el('code', { text: name }), ` ${why}`]))) : null,
      ...(st.texts || []).map(([label, text]) => el('div', { style: 'margin-top:8px' }, [
        el('div', { class: 'small muted', text: label }),
        el('div', { class: 'row', style: 'align-items:flex-start;gap:8px' }, [
          el('div', { class: 'small', style: 'flex:1;white-space:pre-wrap;background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:8px 10px', text }),
          el('button', { type: 'button', class: 'btn small', style: 'flex:0 0 auto', text: 'Salin', onclick: (e) => { if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => (e.target.textContent = 'Tersalin'), () => {}); } }),
        ]),
      ])),
      st.link ? el('a', { href: st.link, target: '_blank', rel: 'noopener', class: 'small', text: `${st.lt || 'Buka'}` }) : null,
    ])));
  }
  function guideBody(id) {
    const g = (window.SOCIAL_GUIDES || {})[id];
    const lvl = { Mudah: 'done', Sedang: 'queued', Sulit: 'error' }[g.level] || '';
    return el('div', { class: 'guide' }, [
      el('div', { class: 'row wrap', style: 'gap:6px' }, [el('span', { class: `pill ${lvl}`, style: 'flex:0 0 auto', text: `Tingkat: ${g.level}` }), el('span', { class: 'pill', style: 'flex:0 0 auto', text: `Waktu: ${g.time}` })]),
      el('h4', { text: 'Yang perlu disiapkan' }),
      el('ul', { class: 'small' }, g.need.map((n) => el('li', { text: n }))),
      el('h4', { text: 'Langkah-langkah' }),
      guideSteps(id),
      el('h4', { text: 'Batasan yang perlu diketahui' }),
      el('ul', { class: 'small' }, g.limits.map((n) => el('li', { text: n }))),
      el('div', { class: 'muted small' }, [el('span', { text: 'Sumber: ' }), ...g.sources.flatMap(([t, u], i) => [i ? el('span', { text: ' · ' }) : null, el('a', { href: u, target: '_blank', rel: 'noopener', text: t })])]),
    ]);
  }
  function openGuide(id) {
    const g = (window.SOCIAL_GUIDES || {})[id];
    if (!g) return;
    const body = guideBody(id);
    if (id === 'youtube' && S.social && !S.social.mock) body.append(el('div', { class: 'row end' }, [el('button', { type: 'button', class: 'btn primary', text: 'Lanjut: isi Client ID', onclick: openYoutubeSetup })]));
    if (id === 'tiktok' && S.social && !S.social.mock) body.append(el('div', { class: 'row end' }, [el('button', { type: 'button', class: 'btn primary', text: 'Lanjut: isi Client key', onclick: openTiktokSetup })]));
    if (META_IDS.includes(id) && S.social && !S.social.mock) body.append(el('div', { class: 'row end' }, [el('button', { type: 'button', class: 'btn primary', text: 'Lanjut: isi App ID', onclick: openMetaSetup })]));
    openDialog(`Panduan setup ${g.name}`, body);
  }

  // Modal setup YouTube: alamat kantor + Client ID/secret Google. Cukup sekali untuk semua kanal.
  function openYoutubeSetup() {
    const st = socialSetup();
    const urlEnv = st.publicUrl.source === 'env';
    const ytEnv = st.youtube.source === 'env';
    const hasYt = st.youtube.configured;
    const urlIn = el('input', { type: 'url', value: st.publicUrl.value || location.origin, placeholder: 'https://kantor.domainmu.com', readonly: urlEnv ? 'readonly' : null, autocomplete: 'off', spellcheck: 'false' });
    const idIn = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: hasYt ? '•••••• tersimpan — isi untuk mengganti' : '1234-abcd.apps.googleusercontent.com', disabled: ytEnv ? 'disabled' : null });
    const secIn = el('input', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', placeholder: hasYt ? '•••••• tersimpan — isi untuk mengganti' : 'GOCSPX-…', disabled: ytEnv ? 'disabled' : null });
    const policy = st.policy || {};
    const privEnv = !!(policy.source && policy.source.privacyUrl === 'env');
    const termsEnv = !!(policy.source && policy.source.termsUrl === 'env');
    const privIn = el('input', { type: 'url', value: policy.privacyUrl || '', placeholder: 'https://domainmu.com/policy', readonly: privEnv ? 'readonly' : null, autocomplete: 'off', spellcheck: 'false' });
    const termsIn = el('input', { type: 'url', value: policy.termsUrl || '', placeholder: 'https://domainmu.com/terms', readonly: termsEnv ? 'readonly' : null, autocomplete: 'off', spellcheck: 'false' });
    const msg = el('p', { class: 'muted small' });
    const redirectCode = el('code', { style: 'flex:1' });
    const redirectOf = () => `${(urlIn.value || '').trim().replace(/\/+$/, '') || location.origin}/api/oauth/youtube/callback`;
    const syncRedirect = () => (redirectCode.textContent = redirectOf());
    urlIn.addEventListener('input', syncRedirect);
    syncRedirect();
    const save = el('button', { type: 'submit', class: 'btn primary', text: 'Simpan' });
    const form = el('form', { class: 'form setup-form', onsubmit: async (e) => {
      e.preventDefault();
      msg.className = 'muted small';
      const id = idIn.value.trim();
      const sec = secIn.value.trim();
      if (!ytEnv && (id || sec) && !(id && sec)) {
        msg.className = 'error';
        msg.textContent = 'Isi Client ID dan Client secret sekaligus.';
        return;
      }
      if (!ytEnv && !hasYt && !id) {
        msg.className = 'error';
        msg.textContent = 'Client ID dan Client secret wajib diisi.';
        return;
      }
      save.disabled = true;
      msg.textContent = 'Menyimpan…';
      try {
        let r = null;
        if (!urlEnv && urlIn.value.trim() !== (st.publicUrl.value || '')) r = await api('/api/social/setup/public-url', { method: 'PUT', body: { url: urlIn.value } });
        const pv = privIn.value.trim();
        const tv = termsIn.value.trim();
        if ((!privEnv && pv !== (policy.privacyUrl || '')) || (!termsEnv && tv !== (policy.termsUrl || ''))) {
          r = await api('/api/social/setup/policy', { method: 'PUT', body: { privacyUrl: privEnv ? undefined : pv, termsUrl: termsEnv ? undefined : tv } });
        }
        if (!ytEnv && id) r = await api('/api/social/setup/youtube', { method: 'PUT', body: { clientId: id, clientSecret: sec } });
        idIn.value = '';
        secIn.value = '';
        if (r) S.social = r;
        closeDialog();
        renderSocial();
        $('extMsg').textContent = 'Setup YouTube tersimpan. Sekarang Manajer Sosmed tiap divisi tinggal klik Hubungkan dan memilih kanalnya.';
      } catch (err) {
        msg.className = 'error';
        msg.textContent = err.message;
      } finally {
        save.disabled = false;
      }
    } }, [
      el('div', { class: 'muted small', text: 'Kantor ini memakai client Google milikmu sendiri, karena ketentuan Google tidak mengizinkan client dibagikan antar pemasang. Cukup sekali untuk semua divisi. Setelah tersimpan, Manajer Sosmed tiap divisi tinggal klik Hubungkan dan memilih kanalnya sendiri.' }),
      el('div', { class: 'setup-step' }, [
        el('b', { text: '1. Alamat kantor ini' }),
        el('label', {}, [el('span', { class: 'muted small', text: urlEnv ? 'Diatur dari .env (PUBLIC_URL).' : 'Alamat yang kamu pakai untuk membuka kantor. https wajib, kecuali localhost.' }), urlIn]),
      ]),
      el('div', { class: 'setup-step' }, [
        el('b', { text: '2. Buat OAuth client di Google (sekali, ±10 menit)' }),
        el('div', { class: 'small', text: 'Redirect URI yang harus didaftarkan di Google:' }),
        copyRow(redirectOf, redirectCode),
        el('details', { class: 'guide-toggle', open: hasYt ? null : 'open' }, [el('summary', { text: 'Panduan langkah demi langkah' }), guideSteps('youtube', el('div', { class: 'muted small', text: 'Pakai redirect URI di atas.' }))]),
      ]),
      el('div', { class: 'setup-step' }, [
        el('b', { text: '3. Tempel Client ID & secret' }),
        ytEnv ? el('div', { class: 'muted small', text: 'Diatur dari .env (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).' }) : null,
        el('label', {}, [el('span', { text: 'Client ID' }), idIn]),
        el('label', {}, [el('span', { text: 'Client secret' }), secIn]),
        el('div', { class: 'muted small', text: 'Disimpan terenkripsi di server dan tidak pernah ditampilkan lagi. Client lama tetap dipakai sampai client baru berhasil disimpan. Mengganti client membuat kanal yang sudah terhubung perlu dihubungkan ulang.' }),
      ]),
      el('div', { class: 'setup-step' }, [
        el('b', { text: '4. Kebijakan privasi & ketentuan (untuk publish aplikasi)' }),
        el('div', { class: 'muted small', text: 'Google meminta kedua tautan ini di OAuth consent screen sebelum aplikasi bisa dipublish dan diaudit. Tautannya juga tampil di samping tombol Hubungkan. Boleh dikosongkan selama aplikasi masih berstatus Testing.' }),
        el('label', {}, [el('span', { text: privEnv ? 'Kebijakan privasi (diatur dari .env)' : 'Kebijakan privasi' }), privIn]),
        el('label', {}, [el('span', { text: termsEnv ? 'Ketentuan layanan (diatur dari .env)' : 'Ketentuan layanan' }), termsIn]),
      ]),
      msg,
      el('div', { class: 'row end' }, [
        canResetYoutube() ? el('button', { type: 'button', class: 'btn quiet danger', text: 'Reset setup', onclick: async () => {
          if (await resetYoutubeSetup((m) => { msg.className = 'error'; msg.textContent = m; })) closeDialog();
        } }) : null,
        save,
      ]),
    ]);
    openDialog('Setup YouTube', form);
  }

  // Reset tersedia jika client diisi dari kantor, atau belum ada client tapi masih ada kanal terhubung.
  function canResetYoutube() {
    const yt = socialSetup().youtube || {};
    if (yt.source === 'env') return false;
    return yt.source === 'app' || S.divisions.some((d) => d.social && d.social.accounts && d.social.accounts.youtube && d.social.accounts.youtube.connected);
  }
  async function resetYoutubeSetup(showError) {
    if (!confirm('Reset setup YouTube?\n\nSemua kanal divisi diputus (akses dicabut di Google dan statistiknya dihapus), lalu Client ID dan secret dihapus. Alamat kantor dan tautan kebijakan tetap. Setelah itu setup bisa diulang dari awal.')) return false;
    try {
      const r = await api('/api/social/setup/youtube/reset', { method: 'POST' });
      S.social = r;
      renderSocial();
      $('extMsg').textContent = `Setup YouTube direset${r.disconnected ? `, ${r.disconnected} kanal divisi diputus` : ''}. Setup bisa dimulai lagi kapan saja.`;
      return true;
    } catch (err) {
      showError(err.message);
      return false;
    }
  }
  // Modal setup TikTok: alamat kantor + Client key/secret dari TikTok for Developers. Cukup sekali untuk semua divisi.
  function openTiktokSetup() {
    const st = socialSetup();
    const urlEnv = st.publicUrl.source === 'env';
    const ttEnv = st.tiktok.source === 'env';
    const hasTt = st.tiktok.configured;
    const urlIn = el('input', { type: 'url', value: st.publicUrl.value || '', placeholder: 'https://kantor.domainmu.com', readonly: urlEnv ? 'readonly' : null, autocomplete: 'off', spellcheck: 'false' });
    const keyIn = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: hasTt ? 'Tersimpan. Isi untuk mengganti.' : 'Client key', disabled: ttEnv ? 'disabled' : null });
    const secIn = el('input', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', placeholder: hasTt ? 'Tersimpan. Isi untuk mengganti.' : 'Client secret', disabled: ttEnv ? 'disabled' : null });
    const msg = el('p', { class: 'muted small', role: 'status' });
    const redirectCode = el('code', { style: 'flex:1' });
    const redirectOf = () => `${(urlIn.value || '').trim().replace(/\/+$/, '') || location.origin}/api/oauth/tiktok/callback`;
    const syncRedirect = () => (redirectCode.textContent = redirectOf());
    urlIn.addEventListener('input', syncRedirect);
    syncRedirect();
    const save = el('button', { type: 'submit', class: 'btn primary', text: 'Simpan' });
    const form = el('form', { class: 'form setup-form', onsubmit: async (e) => {
      e.preventDefault();
      msg.className = 'muted small';
      const key = keyIn.value.trim();
      const sec = secIn.value.trim();
      const fail = (m) => {
        msg.className = 'error';
        msg.textContent = m;
      };
      if (!ttEnv && (key || sec) && !(key && sec)) return fail('Isi Client key dan Client secret sekaligus.');
      if (!ttEnv && !hasTt && !key) return fail('Client key dan Client secret wajib diisi.');
      if (!urlEnv && !st.publicUrl.value && !urlIn.value.trim()) return fail('Alamat kantor wajib diisi. TikTok memakainya untuk alamat kembali setelah login.');
      save.disabled = true;
      msg.textContent = 'Menyimpan.';
      try {
        let r = null;
        if (!urlEnv && urlIn.value.trim() !== (st.publicUrl.value || '')) r = await api('/api/social/setup/public-url', { method: 'PUT', body: { url: urlIn.value } });
        if (!ttEnv && key) r = await api('/api/social/setup/tiktok', { method: 'PUT', body: { clientKey: key, clientSecret: sec } });
        keyIn.value = '';
        secIn.value = '';
        if (r) S.social = r;
        closeDialog();
        renderSocial();
        $('extMsg').textContent = 'Setup TikTok tersimpan. Manajer Sosmed tiap divisi tinggal menghubungkan akun TikTok-nya.';
      } catch (err) {
        fail(err.message);
      } finally {
        save.disabled = false;
      }
    } }, [
      el('div', { class: 'muted small', text: 'Kantor ini memakai aplikasi TikTok milikmu sendiri, jadi review dan audit TikTok juga milikmu. Cukup sekali untuk semua divisi. Setelah tersimpan, tiap divisi menghubungkan akun TikTok-nya sendiri.' }),
      el('div', { class: 'setup-step' }, [
        el('b', { text: '1. Alamat kantor ini' }),
        el('label', {}, [el('span', { class: 'muted small', text: urlEnv ? 'Diatur dari .env (PUBLIC_URL).' : 'Alamat yang kamu pakai untuk membuka kantor. TikTok hanya menerima https, tidak termasuk localhost.' }), urlIn]),
      ]),
      el('div', { class: 'setup-step' }, [
        el('b', { text: '2. Buat app di TikTok for Developers' }),
        el('div', { class: 'small', text: 'Redirect URI yang harus didaftarkan di Login Kit:' }),
        copyRow(redirectOf, redirectCode),
        el('details', { class: 'guide-toggle', open: hasTt ? null : 'open' }, [el('summary', { text: 'Panduan langkah demi langkah' }), guideSteps('tiktok', el('div', { class: 'muted small', text: 'Pakai redirect URI di atas.' }))]),
      ]),
      el('div', { class: 'setup-step' }, [
        el('b', { text: '3. Tempel Client key dan secret' }),
        ttEnv ? el('div', { class: 'muted small', text: 'Diatur dari .env (TIKTOK_CLIENT_KEY dan TIKTOK_CLIENT_SECRET).' }) : null,
        el('label', {}, [el('span', { text: 'Client key' }), keyIn]),
        el('label', {}, [el('span', { text: 'Client secret' }), secIn]),
        el('div', { class: 'muted small', text: 'Disimpan terenkripsi di server dan tidak pernah ditampilkan lagi. Client lama tetap dipakai sampai client baru berhasil disimpan. Mengganti client membuat akun yang sudah terhubung perlu dihubungkan ulang.' }),
      ]),
      msg,
      el('div', { class: 'row end' }, [
        canResetTiktok() ? el('button', { type: 'button', class: 'btn quiet danger', text: 'Reset setup', onclick: async () => {
          if (await resetTiktokSetup((m) => { msg.className = 'error'; msg.textContent = m; })) closeDialog();
        } }) : null,
        save,
      ]),
    ]);
    openDialog('Setup TikTok', form);
  }
  function canResetTiktok() {
    const tt = socialSetup().tiktok || {};
    if (tt.source === 'env') return false;
    return tt.source === 'app' || S.divisions.some((d) => d.social && d.social.accounts && d.social.accounts.tiktok && d.social.accounts.tiktok.connected);
  }
  async function resetTiktokSetup(showError) {
    if (!confirm('Reset setup TikTok?\n\nSemua akun TikTok divisi diputus (akses dicabut di TikTok dan statistiknya dihapus), lalu Client key dan secret dihapus. Alamat kantor dan tautan kebijakan tetap. Setelah itu setup bisa diulang dari awal.')) return false;
    try {
      const r = await api('/api/social/setup/tiktok/reset', { method: 'POST' });
      S.social = r;
      renderSocial();
      $('extMsg').textContent = `Setup TikTok direset${r.disconnected ? `, ${r.disconnected} akun divisi diputus` : ''}. Setup bisa dimulai lagi kapan saja.`;
      return true;
    } catch (err) {
      showError(err.message);
      return false;
    }
  }
  // Modal setup Meta: satu aplikasi untuk Facebook dan Instagram.
  const META_IDS = ['facebook', 'instagram'];
  function openMetaSetup() {
    const st = socialSetup();
    const meta = st.facebook || {};
    const urlEnv = st.publicUrl.source === 'env';
    const metaEnv = meta.source === 'env';
    const has = meta.configured;
    const urlIn = el('input', { type: 'url', value: st.publicUrl.value || location.origin, placeholder: 'https://kantor.domainmu.com', readonly: urlEnv ? 'readonly' : null, autocomplete: 'off', spellcheck: 'false' });
    const secretInput = (placeholder) => el('input', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', placeholder: has ? 'Tersimpan. Isi untuk mengganti.' : placeholder, disabled: metaEnv ? 'disabled' : null });
    const idIn = secretInput('App ID');
    const secIn = secretInput('App secret');
    const cfgIn = el('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', spellcheck: 'false', placeholder: meta.hasConfigId ? 'Tersimpan. Isi lagi bila mengganti aplikasi.' : 'Boleh dikosongkan', disabled: metaEnv ? 'disabled' : null });
    const msg = el('p', { class: 'muted small', role: 'status' });
    const redirects = el('div', {}, META_IDS.map((id) => {
      const code = el('code', { style: 'flex:1' });
      const get = () => `${(urlIn.value || '').trim().replace(/\/+$/, '') || location.origin}/api/oauth/${id}/callback`;
      urlIn.addEventListener('input', () => (code.textContent = get()));
      code.textContent = get();
      return copyRow(get, code);
    }));
    const save = el('button', { type: 'submit', class: 'btn primary', text: 'Simpan' });
    const form = el('form', { class: 'form setup-form', onsubmit: async (e) => {
      e.preventDefault();
      msg.className = 'muted small';
      const id = idIn.value.trim();
      const sec = secIn.value.trim();
      const config = cfgIn.value.trim();
      const fail = (m) => {
        msg.className = 'error';
        msg.textContent = m;
      };
      if (!metaEnv && (id || sec || config) && !(id && sec)) return fail('Isi App ID dan App secret sekaligus.');
      if (!metaEnv && !has && !id) return fail('App ID dan App secret wajib diisi.');
      save.disabled = true;
      msg.textContent = 'Menyimpan.';
      try {
        let r = null;
        if (!urlEnv && urlIn.value.trim() !== (st.publicUrl.value || '')) r = await api('/api/social/setup/public-url', { method: 'PUT', body: { url: urlIn.value } });
        if (!metaEnv && id) r = await api('/api/social/setup/meta', { method: 'PUT', body: { appId: id, appSecret: sec, configId: config } });
        idIn.value = '';
        secIn.value = '';
        cfgIn.value = '';
        if (r) S.social = r;
        closeDialog();
        renderSocial();
        $('extMsg').textContent = 'Setup Meta tersimpan. Manajer Sosmed tiap divisi tinggal menghubungkan Halaman Facebook atau akun Instagram-nya.';
      } catch (err) {
        fail(err.message);
      } finally {
        save.disabled = false;
      }
    } }, [
      el('div', { class: 'muted small', text: 'Satu aplikasi Meta milikmu dipakai untuk Facebook dan Instagram, di semua divisi. Akun Instagram harus Professional dan terhubung ke Halaman Facebook.' }),
      el('div', { class: 'setup-step' }, [
        el('b', { text: '1. Alamat kantor ini' }),
        el('label', {}, [el('span', { class: 'muted small', text: urlEnv ? 'Diatur dari .env (PUBLIC_URL).' : 'Alamat yang kamu pakai untuk membuka kantor. https wajib, kecuali localhost.' }), urlIn]),
      ]),
      el('div', { class: 'setup-step' }, [
        el('b', { text: '2. Buat aplikasi di Meta for Developers' }),
        el('div', { class: 'small', text: 'Daftarkan kedua redirect URI ini di Facebook Login for Business:' }),
        redirects,
        el('details', { class: 'guide-toggle', open: has ? null : 'open' }, [el('summary', { text: 'Panduan langkah demi langkah' }), guideSteps('facebook', el('div', { class: 'muted small', text: 'Pakai redirect URI di atas.' }))]),
      ]),
      el('div', { class: 'setup-step' }, [
        el('b', { text: '3. Tempel App ID dan secret' }),
        metaEnv ? el('div', { class: 'muted small', text: 'Diatur dari .env (META_APP_ID dan META_APP_SECRET).' }) : null,
        el('label', {}, [el('span', { text: 'App ID' }), idIn]),
        el('label', {}, [el('span', { text: 'App secret' }), secIn]),
        el('label', {}, [el('span', { text: 'Configuration ID (opsional)' }), cfgIn]),
        el('div', { class: 'muted small', text: 'Disimpan terenkripsi di server dan tidak pernah ditampilkan lagi. Mengganti aplikasi membuat akun yang sudah terhubung perlu dihubungkan ulang.' }),
      ]),
      msg,
      el('div', { class: 'row end' }, [
        canResetMeta() ? el('button', { type: 'button', class: 'btn quiet danger', text: 'Reset setup', onclick: async () => {
          if (await resetMetaSetup((m) => { msg.className = 'error'; msg.textContent = m; })) closeDialog();
        } }) : null,
        save,
      ]),
    ]);
    openDialog('Setup Facebook dan Instagram', form);
  }
  function canResetMeta() {
    const meta = socialSetup().facebook || {};
    if (meta.source === 'env') return false;
    return meta.source === 'app' || S.divisions.some((d) => META_IDS.some((p) => d.social && d.social.accounts && d.social.accounts[p] && d.social.accounts[p].connected));
  }
  async function resetMetaSetup(showError) {
    if (!confirm('Reset setup Meta?\n\nSemua Halaman Facebook dan akun Instagram divisi diputus (statistiknya dihapus), lalu App ID dan secret dihapus. Alamat kantor dan tautan kebijakan tetap.')) return false;
    try {
      const r = await api('/api/social/setup/meta/reset', { method: 'POST' });
      S.social = r;
      renderSocial();
      $('extMsg').textContent = `Setup Meta direset${r.disconnected ? `, ${r.disconnected} akun divisi diputus` : ''}. Setup bisa dimulai lagi kapan saja.`;
      return true;
    } catch (err) {
      showError(err.message);
      return false;
    }
  }
  // Login Meta membawa beberapa Halaman: pengguna memilih satu untuk divisi ini.
  // Pilihan yang sudah dicentang diingat, supaya tidak hilang saat baris dibangun ulang oleh pembaruan realtime.
  const pagePick = new Map(); // "divisi:platform" -> ID Halaman
  function pageChooser(p, d, a) {
    const noun = p.id === 'instagram' ? 'akun Instagram' : 'Halaman';
    const key = `${d.id}:${p.id}`;
    const radios = a.choose.map((c) => el('input', { type: 'radio', name: `page-${p.id}`, value: c.id, checked: pagePick.get(key) === c.id ? '' : undefined, onchange: () => pagePick.set(key, c.id) }));
    const msg = el('div', { class: 'small error', role: 'status' });
    const use = el('button', { type: 'button', class: 'btn small primary', text: `Pakai ${noun} ini`, onclick: async () => {
      const picked = radios.find((r) => r.checked);
      if (!picked) return (msg.textContent = `Pilih satu ${noun} dulu.`);
      use.disabled = true;
      try {
        await api(`/api/divisions/${d.id}/social/${p.id}/page`, { method: 'POST', body: { pageId: picked.value } });
        $('socMsg').textContent = `Akun ${p.name} terhubung.`;
      } catch (err) {
        msg.textContent = err.message;
        use.disabled = false;
      }
    } });
    return [
      el('fieldset', { class: 'choose' }, [
        el('legend', { class: 'small', text: `Pilih ${noun} untuk divisi ${d.name}` }),
        ...a.choose.map((c, i) => el('label', { class: 'check' }, [radios[i], ` ${c.name}${c.detail ? ` · ${c.detail}` : ''}`])),
      ]),
      msg,
      el('div', { class: 'acc-btns' }, [use, el('a', { class: 'btn small ghost', href: `/api/oauth/${p.id}/start?division=${encodeURIComponent(d.id)}`, text: 'Login ulang' })]),
    ];
  }

  // Syarat YouTube API: pengguna menyetujui Ketentuan YouTube dan kebijakan privasi sebelum menghubungkan.
  function consentNote() {
    const pol = socialSetup().policy || {};
    const a = (href, text) => el('a', { href, target: '_blank', rel: 'noopener', text });
    const parts = ['Dengan menghubungkan, kamu menyetujui ', a('https://www.youtube.com/t/terms', 'Ketentuan Layanan YouTube'), ' dan ', a('https://policies.google.com/privacy', 'Kebijakan Privasi Google')];
    if (pol.privacyUrl) parts.push(', serta ', a(pol.privacyUrl, 'kebijakan privasi'), pol.termsUrl ? ' dan ' : '', pol.termsUrl ? a(pol.termsUrl, 'ketentuan') : '', ' kantor ini');
    parts.push('. Akses bisa dicabut kapan saja lewat tombol Putuskan atau ', a('https://security.google.com/settings/security/permissions', 'pengaturan keamanan akun Google'), '.');
    return el('div', { class: 'muted small consent' }, parts);
  }

  // ---------- daftar platform ----------
  // Satu baris per platform: nama, status, satu kalimat. Detail terbuka satu per satu. Pencarian dan filter
  // muncul bila barisnya lebih dari PLAT_FILTER_MIN, supaya puluhan platform tidak perlu digulir satu per satu.
  const PLAT_FILTER_MIN = 5;
  const listState = {};
  function platRow(key, name) {
    const pill = el('span', { class: 'pill' });
    const sum = el('span', { class: 'plat-sum' });
    const body = el('div', { class: 'plat-body' });
    const row = el('details', { class: 'plat', 'data-k': key, 'data-name': String(name).toLowerCase() }, [
      el('summary', {}, [el('b', { class: 'plat-name', text: name }), pill, sum]),
      body,
    ]);
    return { row, pill, sum, body };
  }
  function setPlat(r, { label, tone, summary, need, done }) {
    r.pill.textContent = label;
    r.pill.className = `pill ${tone || ''}`;
    r.sum.textContent = summary || '';
    r.sum.title = summary || '';
    r.row.dataset.need = need ? '1' : '';
    r.row.dataset.done = done ? '1' : '';
  }
  // rows: [{ row }] dengan row.dataset.name/need/done. noun: kata benda untuk label ("platform", "divisi").
  function platList(scope, rows, noun, doneLabel) {
    const st = listState[scope] || (listState[scope] = { q: '', f: '' });
    const list = el('div', { class: 'plat-list' }, rows.map((r) => r.row));
    const none = el('div', { class: 'empty', hidden: '', text: `Tidak ada ${noun} yang cocok. Ubah kata kunci atau filter.` });
    const count = el('span', { class: 'muted small', role: 'status' });
    const apply = () => {
      const q = st.q.trim().toLowerCase();
      let shown = 0;
      for (const r of rows) {
        const ok = (!q || r.row.dataset.name.includes(q)) && (!st.f || r.row.dataset[st.f]);
        r.row.hidden = !ok;
        if (ok) shown++;
      }
      none.hidden = shown > 0 || !rows.length;
      count.textContent = `${shown} dari ${rows.length} ${noun}`;
    };
    list.addEventListener('toggle', (e) => {
      if (e.target.open && e.target.parentNode === list) for (const r of rows) if (r.row !== e.target && r.row.tagName === 'DETAILS') r.row.open = false;
    }, true);
    const tools = rows.length > PLAT_FILTER_MIN ? el('div', { class: 'plat-tools' }, [
      el('input', { type: 'search', 'aria-label': `Cari ${noun}`, placeholder: `Cari ${noun}`, value: st.q, oninput: (e) => { st.q = e.target.value; apply(); } }),
      el('select', { 'aria-label': `Filter ${noun}`, onchange: (e) => { st.f = e.target.value; apply(); } }, [['', 'Semua'], ['need', 'Perlu tindakan'], ['done', doneLabel]].map(([v, t]) => el('option', { value: v, text: t, selected: st.f === v ? '' : undefined }))),
      count,
    ]) : null;
    if (!tools) { st.q = ''; st.f = ''; }
    apply();
    return el('div', { class: 'plist' }, [tools, list, none]);
  }
  // Buka baris pertama yang perlu tindakan, kecuali pengguna sudah punya pilihan sendiri.
  function openFirstNeed(rows) {
    const r = rows.find((x) => x.row.dataset.need);
    if (r && r.row.tagName === 'DETAILS') r.row.open = true;
  }
  const hint = (text, more) => el('div', { class: 'helptext' }, [el('div', { class: 'muted small', text }), more ? el('details', { class: 'more' }, [el('summary', { text: 'Selengkapnya' }), el('div', { text: more })]) : null]);

  function platState(p, a, ready, targeted) {
    if (!p.available) return { label: 'Segera hadir', summary: `Fase ${p.phase}` };
    if (a.error) return { label: 'Gagal', tone: 'error', summary: a.error, need: true };
    if (a.choose) return { label: 'Pilih Halaman', tone: 'queued', summary: 'Login berhasil, satu Halaman belum dipilih', need: true };
    if (a.connected) return { label: 'Terhubung', tone: 'done', summary: `${a.name || a.accountId}${targeted ? '' : ' · bukan tujuan unggah'}`, done: true };
    if (!ready) return { label: 'Menunggu setup kantor', summary: 'Setup aplikasi dikerjakan di Ruang CEO', need: targeted };
    return { label: 'Belum terhubung', summary: targeted ? 'Tujuan unggah, akun belum dihubungkan' : 'Belum jadi tujuan unggah', need: targeted };
  }
  const QUOTA_NOTE = {
    youtube: 'Hari mengikuti zona waktu Pasifik. Batas harian mengikuti kuota proyek Google Cloud.',
    tiktok: 'Hari mengikuti UTC. Batas harian ditentukan TikTok.',
    facebook: 'Meta membatasi 30 Reels per Halaman dalam 24 jam.',
    instagram: 'Meta membatasi jumlah postingan API per akun dalam 24 jam (50 sampai 100).',
  };
  // Isi dinamis satu platform di detail divisi: status akun dan tombol hubungkan/putuskan.
  function accSlot(p, d, a, ready) {
    if (!p.available) return [hint('Belum tersedia. Persiapan aplikasinya ada di Ruang CEO.')];
    if (a.choose && ready) return pageChooser(p, d, a);
    const out = [];
    if (a.connected) {
      out.push(kv([
        ['Akun', a.name || a.accountId],
        ['Terhubung sejak', a.connectedAt ? fmtTime(a.connectedAt) : ''],
        ['Upload hari ini', String(a.quota && a.quota.day ? a.quota.uploads : 0)],
        ['Token akses', a.tokenExpiresAt ? `sampai ${fmtTime(a.tokenExpiresAt)}, diperbarui otomatis` : ''],
      ]));
      if (QUOTA_NOTE[p.id]) out.push(hint(QUOTA_NOTE[p.id]));
    }
    if (a.error) out.push(el('div', { class: 'small error', text: a.error }));
    const btns = [];
    if (!ready) {
      out.push(hint(`Aplikasi ${p.name} kantor belum disetup. Setup sekali di Ruang CEO berlaku untuk semua divisi.`));
      btns.push(el('button', { type: 'button', class: 'btn small primary', text: 'Buka setup di Ruang CEO', onclick: () => openExternal() }));
    } else if (!a.connected || a.error) {
      out.push(hint(p.id === 'youtube' ? 'Login ke akun Google pemilik kanal. Kalau ada beberapa kanal, Google menanyakan yang dipakai.' : p.id === 'tiktok' ? 'Login ke akun TikTok milik divisi ini dan setujui izin yang diminta.' : p.id === 'facebook' ? 'Login dengan akun Facebook yang mengelola Halaman divisi ini, lalu centang Halamannya.' : p.id === 'instagram' ? 'Login dengan Facebook, lalu centang Halaman yang terhubung ke akun Instagram divisi ini.' : `Login ke akun ${p.name} milik divisi ini.`));
      btns.push(el('a', { class: 'btn small primary', href: `/api/oauth/${p.id}/start?division=${encodeURIComponent(d.id)}`, text: a.connected ? 'Hubungkan ulang' : 'Hubungkan' }));
      if (p.id === 'youtube') out.push(el('details', { class: 'more' }, [el('summary', { text: 'Izin dan cara mencabut akses' }), consentNote()]));
    }
    if (a.connected) btns.push(el('button', { type: 'button', class: 'btn small quiet danger push', text: 'Putuskan', onclick: async () => {
      const after = META_IDS.includes(p.id) ? 'Token di kantor dihapus. Izin aplikasi di Facebook tetap ada; cabut lewat Pengaturan Facebook, Business Integrations.' : 'Akses aplikasi di akun itu juga dicabut.';
      if (!confirm(`Putuskan akun ${p.name} dari divisi ${d.name}? ${after}`)) return;
      try {
        await api(`/api/divisions/${d.id}/social/${p.id}`, { method: 'DELETE' });
        $('socMsg').textContent = `Akun ${p.name} diputuskan.`;
      } catch (err) {
        $('socMsg').textContent = `Gagal: ${err.message}`;
      }
    } }));
    if (btns.length) out.push(el('div', { class: 'acc-btns' }, btns));
    return out;
  }

  // Formulir dibangun sekali per divisi; pembaruan realtime hanya menyegarkan status tiap baris.
  let socUi = null; // { divisionId, rows: Map(platformId -> baris), form }
  function fillSocRows(d) {
    const accounts = (d.social || {}).accounts || {};
    for (const p of platformsInfo()) {
      const r = socUi.rows.get(p.id);
      if (!r) continue;
      const a = accounts[p.id] || {};
      const ready = socialReady(p.id);
      setPlat(r, platState(p, a, ready, r.check ? r.check.checked : false));
      r.acc.replaceChildren(...accSlot(p, d, a, ready));
    }
  }

  function renderSocialSettings(d) {
    const box = $('socBody');
    const plats = platformsInfo();
    if (S.sosmed.formFor === d.id && socUi && socUi.divisionId === d.id && socUi.rows.size === plats.length && box.contains(socUi.form)) return fillSocRows(d);
    const wasOpen = socUi && socUi.divisionId === d.id ? [...socUi.rows].filter(([, r]) => r.row.open).map(([id]) => id) : [];
    S.sosmed.formFor = d.id;

    const social = d.social || {};
    const targets = social.targets || [];
    const visSel = el('select', { name: 'vis' }, [['public', 'Publik'], ['unlisted', 'Tidak publik (unlisted)'], ['private', 'Privat']].map(([v, t]) => el('option', { value: v, text: t, selected: ((social.visibility || {}).youtube || 'public') === v ? '' : undefined })));
    const ttMode = el('select', { name: 'ttmode' }, [['inbox', 'Kirim ke draf'], ['direct', 'Langsung tayang']].map(([v, t]) => el('option', { value: v, text: t, selected: (social.tiktokMode || 'inbox') === v ? '' : undefined })));
    const ttVis = el('select', { name: 'ttvis' }, [['SELF_ONLY', 'Hanya saya'], ['FOLLOWER_OF_CREATOR', 'Pengikut'], ['MUTUAL_FOLLOW_FRIENDS', 'Teman (saling mengikuti)'], ['PUBLIC_TO_EVERYONE', 'Semua orang']].map(([v, t]) => el('option', { value: v, text: t, selected: ((social.visibility || {}).tiktok || 'SELF_ONLY') === v ? '' : undefined })));
    const syncTtVis = () => (ttVis.disabled = ttMode.value !== 'direct');
    ttMode.addEventListener('change', syncTtVis);
    syncTtVis();
    const kids = el('input', { type: 'checkbox', name: 'kids', checked: social.madeForKids ? '' : undefined });
    const ai = el('input', { type: 'checkbox', name: 'ai', checked: social.aiLabel !== false ? '' : undefined });
    const suffix = el('textarea', { name: 'suffix', rows: '2', maxlength: '1000', placeholder: 'Misal: Ikuti kanal ini untuk fakta seru setiap hari!' });
    suffix.value = (social.template || {}).captionSuffix || '';
    const tags = el('input', { name: 'tags', value: ((social.template || {}).hashtags || []).join(' '), placeholder: '#shorts #sains' });

    // Opsi khusus platform hanya muncul di dalam baris platformnya.
    const optionsOf = {
      youtube: () => [
        el('label', {}, ['Visibilitas', visSel]),
        el('label', { class: 'check' }, [kids, ' Dibuat untuk anak-anak']),
        hint('Wajib dicentang untuk niche anak, misal dongeng anak.', 'Salah mengisi bisa melanggar aturan YouTube dan COPPA.'),
        el('label', { class: 'check' }, [ai, ' Tandai sebagai konten buatan AI']),
      ],
      tiktok: () => [
        el('label', {}, ['Cara posting', ttMode]),
        hint('Draf: video masuk kotak masuk aplikasi TikTok dan ditayangkan sendiri oleh pemilik akun.', 'Caption tidak ikut terkirim karena API TikTok tidak menerimanya; salin dari detail video. Langsung tayang: video tayang otomatis dengan caption dari kantor.'),
        el('label', {}, ['Privasi saat langsung tayang', ttVis]),
        hint('Sebelum aplikasi lolos audit TikTok, hanya "Hanya saya" yang diterima.', 'Akun tujuan juga harus privat. Pilihan yang tidak tersedia untuk akun jatuh ke "Hanya saya".'),
      ],
      facebook: () => [hint('Video dikirim sebagai Reels publik: vertikal 9:16, 3 sampai 90 detik.', 'Label konten buatan AI mengikuti centang "Tandai sebagai konten buatan AI" di opsi YouTube.')],
      instagram: () => [hint('Video dikirim sebagai Reels, 3 detik sampai 15 menit, maksimal 300 MB.', 'Label konten buatan AI mengikuti centang "Tandai sebagai konten buatan AI" di opsi YouTube. Penarikan video dilakukan manual di aplikasi Instagram.')],
    };

    const rows = new Map();
    for (const p of plats) {
      const r = platRow(`soc-${p.id}`, p.name);
      r.check = el('input', { type: 'checkbox', name: 'target', value: p.id, checked: targets.includes(p.id) ? '' : undefined, disabled: p.available ? undefined : '' });
      r.check.addEventListener('change', () => fillSocRows(divOf(S.sosmed.divisionId) || d));
      r.acc = el('div', { class: 'plat-acc' });
      const opts = p.available && optionsOf[p.id] ? optionsOf[p.id]() : [];
      r.body.append(
        el('label', { class: 'check' }, [r.check, ` Unggah video divisi ini ke ${p.name}`]),
        r.acc,
        opts.length ? el('div', { class: 'plat-opts' }, opts) : null,
      );
      rows.set(p.id, r);
    }

    const form = el('form', { class: 'form socform' }, [
      el('details', { class: 'fold', 'data-k': 'soc-general' }, [
        el('summary', { text: `Zona waktu dan template caption · ${social.tz || 'Asia/Jakarta'}` }),
        el('div', { class: 'fold-body' }, [
          el('label', {}, ['Zona waktu antrean', el('input', { name: 'tz', value: social.tz || 'Asia/Jakarta', list: 'tzList' }), el('datalist', { id: 'tzList' }, ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura', 'Asia/Singapore', 'UTC', 'America/New_York', 'Europe/London'].map((z) => el('option', { value: z })))]),
          el('label', {}, ['Teks penutup caption', suffix]),
          el('label', {}, ['Hashtag tetap', tags]),
          hint('Teks penutup dan hashtag ditambahkan ke setiap deskripsi dan caption.'),
        ]),
      ]),
      section('Platform', [
        hint('Centang platform tujuan unggah, lalu hubungkan akunnya.'),
        platList('soc', [...rows.values()], 'platform', 'Terhubung'),
      ]),
      el('div', { class: 'savebar' }, [el('button', { class: 'btn primary small', type: 'submit', text: 'Simpan pengaturan' })]),
    ]);
    form.onsubmit = (e) => {
      e.preventDefault();
      const f = form.elements;
      saveSocial(d, {
        targets: [...form.querySelectorAll('input[name=target]:checked')].map((x) => x.value),
        tz: f.tz.value.trim(),
        visibility: { youtube: f.vis.value, tiktok: f.ttvis.value },
        tiktokMode: f.ttmode.value,
        madeForKids: f.kids.checked,
        aiLabel: f.ai.checked,
        template: { captionSuffix: f.suffix.value, hashtags: f.tags.value.split(/[\s,]+/).filter(Boolean) },
      }, 'Pengaturan sosmed disimpan.');
    };
    socUi = { divisionId: d.id, rows, form };
    fillSocRows(d);
    box.replaceChildren(form);
    if (wasOpen.length) wasOpen.forEach((id) => { const r = rows.get(id); if (r) r.row.open = true; });
    else openFirstNeed([...rows.values()]);
  }


  // Bangun ulang isi panel tanpa menutup <details data-k> yang sedang dibuka pengguna.
  function rebuild(box, nodes) {
    const open = new Map([...box.querySelectorAll('details[data-k]')].map((x) => [x.dataset.k, x.open]));
    box.replaceChildren(...nodes.filter(Boolean));
    box.querySelectorAll('details[data-k]').forEach((x) => {
      if (open.has(x.dataset.k)) x.open = open.get(x.dataset.k);
    });
  }
  // Fokus sedang di kolom isian panel ini → jangan bangun ulang (ketikan tidak hilang).
  const typingIn = (box) => box.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);

  // ---------- Manager Hubungan Eksternal (Ruang CEO) ----------
  // Setup aplikasi tiap platform (sekali untuk semua divisi). Manajer Sosmed divisi hanya menghubungkan akun lewat OAuth.
  function openExternal() {
    if (S.selectedJob) closeJob();
    $('extMsg').textContent = '';
    switchTab('external');
    office.focusCeo();
  }
  function renderExternalSummary() {
    const box = $('externalSummary');
    const mock = !!(S.social && S.social.mock);
    const ready = socialReady('youtube');
    const ttReady = socialReady('tiktok');
    const waitingDivs = S.divisions.filter((d) => { const w = connectionIssue(d); return w && w.kind === 'setup'; }).length;
    const metaReady = socialReady('facebook');
    const sig = JSON.stringify([mock, ready, ttReady, metaReady, waitingDivs]);
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    const readyNames = [ready && 'YouTube', metaReady && 'Facebook', metaReady && 'Instagram', ttReady && 'TikTok'].filter(Boolean);
    const allReady = ready && ttReady && metaReady;
    box.replaceChildren(
      el('div', { class: 'item', onclick: openExternal }, [
        el('div', { class: 'item-head' }, [
                    el('span', { class: 'item-title', text: 'Manager Hubungan Eksternal' }),
          el('span', { class: `pill ${mock ? '' : allReady ? 'done' : readyNames.length ? 'queued' : 'error'}`, text: mock ? 'mode simulasi' : allReady ? 'Semua platform siap' : readyNames.length ? `${readyNames.length} platform siap` : 'Belum disetup' }),
        ]),
        el('div', { class: 'item-sub', text: mock ? 'Koneksi tiruan: tidak perlu setup apa pun.' : allReady ? 'Koneksi aplikasi siap. Tiap divisi tinggal menghubungkan akunnya lewat Manajer Sosmed.' : `Setup koneksi sekali di sini: alamat kantor, lalu aplikasi milikmu untuk YouTube, Facebook dan Instagram, atau TikTok.${waitingDivs ? ` ${waitingDivs} divisi sedang menunggu.` : ''}` }),
      ]),
    );
  }
  function renderExternal() {
    renderExternalSummary();
    if (S.tab !== 'external') return;
    const box = $('extBody');
    const soc = S.social;
    if (!soc) return box.replaceChildren(el('div', { class: 'empty', text: 'Memuat…' }));
    const sig = JSON.stringify([soc, S.divisions.map((d) => [d.id, d.name, d.color, d.social && d.social.accounts, d.social && d.social.targets])]);
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    const st = socialSetup();
    const mock = !!soc.mock;
    const ytReady = socialReady('youtube');
    const src = (s) => (s === 'env' ? 'diatur dari .env' : s === 'app' ? 'diisi dari kantor' : '');
    const pol = st.policy || {};

    const base = mock ? null : section('Fondasi kantor', [
      kv([
        ['Alamat kantor', st.publicUrl.value ? `${st.publicUrl.value}${src(st.publicUrl.source) ? ` (${src(st.publicUrl.source)})` : ''}` : 'Belum diisi. Diisi di langkah 1 setup YouTube.'],
        ['Kebijakan privasi', pol.privacyUrl || 'Belum diisi'],
        ['Ketentuan layanan', pol.termsUrl || 'Belum diisi'],
      ]),
      hint('Alamat kantor dipakai untuk alamat kembali setelah login platform.', 'Kebijakan privasi dan ketentuan wajib sebelum aplikasi Google dipublish dan diaudit. Selama masih Testing boleh kosong.'),
      el('div', { class: 'row end' }, [el('button', { type: 'button', class: 'btn small ghost', text: 'Atur tautan', onclick: openYoutubeSetup })]),
    ]);

    const SETUP = {
      youtube: { open: openYoutubeSetup, reset: resetYoutubeSetup, canReset: canResetYoutube, what: 'Client Google', need: 'Perlu Client ID dan secret dari proyek Google Cloud milikmu (±10 menit, sekali saja)' },
      facebook: { open: openMetaSetup, reset: resetMetaSetup, canReset: canResetMeta, what: 'Aplikasi Meta', need: 'Perlu App ID dan secret dari Meta for Developers. Satu aplikasi untuk Facebook dan Instagram' },
      instagram: { open: openMetaSetup, reset: resetMetaSetup, canReset: canResetMeta, what: 'Aplikasi Meta', need: 'Perlu App ID dan secret dari Meta for Developers. Satu aplikasi untuk Facebook dan Instagram' },
      tiktok: { open: openTiktokSetup, reset: resetTiktokSetup, canReset: canResetTiktok, what: 'Aplikasi TikTok', need: 'Perlu Client key dan secret dari TikTok for Developers. Review TikTok memakan waktu, mulai lebih awal' },
    };
    const platRows = platformsInfo().map((p) => {
      const r = platRow(`ext-${p.id}`, p.name);
      const guide = window.SOCIAL_GUIDES && window.SOCIAL_GUIDES[p.id];
      const guideBtn = guide && !mock ? el('button', { type: 'button', class: 'btn small ghost', text: 'Panduan', onclick: () => openGuide(p.id) }) : null;
      const cfg = st[p.id] || {};
      const su = SETUP[p.id];
      const ready = socialReady(p.id);
      if (!p.available) {
        setPlat(r, { label: 'Segera hadir', summary: `Fase ${p.phase}` });
        r.body.append(hint('Akun bisnis dan app developer-nya sudah bisa disiapkan dari sekarang.'), el('div', { class: 'acc-btns' }, [guideBtn]));
      } else if (mock) {
        setPlat(r, { label: 'Siap (simulasi)', tone: 'done', summary: 'Koneksi tiruan, tanpa setup', done: true });
      } else if (ready) {
        setPlat(r, { label: 'Siap', tone: 'done', summary: 'Dipakai semua divisi', done: true });
      } else if (cfg.configured) {
        setPlat(r, { label: 'Belum lengkap', summary: 'Client tersimpan, alamat kantor belum diisi', need: true });
      } else {
        setPlat(r, { label: 'Belum disetup', summary: su ? su.need.split(/[.(]/)[0].trim() : 'Belum disetup', need: true });
      }
      if (p.available && !mock) {
        if (su) {
          r.body.append(
            kv([[su.what, cfg.configured ? `${src(cfg.source) || 'tersimpan'}${cfg.savedAt ? `, disimpan ${fmtTime(cfg.savedAt)}` : ''}` : '']]),
            cfg.configured ? null : hint(su.need + '.'),
            el('div', { class: 'acc-btns' }, [
              el('button', { type: 'button', class: `btn small ${ready ? 'ghost' : 'primary'}`, text: ready ? 'Ubah setup' : `Mulai setup ${p.name}`, onclick: su.open }),
              guideBtn,
              su.canReset() ? el('button', { type: 'button', class: 'btn small quiet danger push', text: 'Reset setup', onclick: () => su.reset((m) => ($('extMsg').textContent = `Gagal reset: ${m}`)) }) : null,
            ]),
          );
          if (p.id === 'youtube') r.body.append(el('details', { class: 'more' }, [el('summary', { text: 'Kenapa memakai client Google sendiri?' }), el('div', { text: 'Ketentuan Google API melarang client ID dan secret dibagikan ke pihak lain atau ditanam di proyek open source, jadi kantor ini tidak membawa client bawaan.\nDengan client sendiri, kuota upload (100 video per hari per proyek), verifikasi, dan audit YouTube sepenuhnya milikmu.\nKalau setup macet, Reset setup memutus semua kanal dan menghapus client agar bisa diulang dari awal.' })]));
        } else {
          r.body.append(el('div', { class: 'acc-btns' }, [guideBtn]));
        }
      }
      return r;
    });

    const divRows = S.divisions.map((d) => {
      const w = connectionIssue(d);
      const targets = (d.social && d.social.targets) || [];
      const go = () => openSocial(d.id, { view: 'settings' });
      const row = el('div', { class: 'item', role: 'button', tabindex: '0', 'data-name': d.name.toLowerCase(), onclick: go, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } } }, [
        el('div', { class: 'item-head' }, [
          el('span', { class: 'dot', style: `background:${d.color}` }),
          el('span', { class: 'item-title', text: d.name }),
          !targets.length ? el('span', { class: 'pill', text: 'tanpa sosmed' }) : w ? el('span', { class: 'pill error', text: w.kind === 'setup' ? 'menunggu setup kantor' : 'akun belum terhubung' }) : el('span', { class: 'pill done', text: 'terhubung' }),
        ]),
        el('div', { class: 'item-sub one', title: chanLabel(d), text: `Akun: ${chanLabel(d)}` }),
      ]);
      row.dataset.need = targets.length && w ? '1' : '';
      row.dataset.done = targets.length && !w ? '1' : '';
      return { row };
    });
    openFirstNeed(platRows);

    rebuild(box, [
      mock ? el('div', { class: 'alert ok', text: 'Mode simulasi (MOCK_SOCIAL=1): semua koneksi tiruan, tidak perlu setup apa pun.' }) : null,
      !mock && !ytReady ? el('div', { class: 'alert warn', text: 'Koneksi YouTube belum disiapkan. Divisi belum bisa menghubungkan kanalnya sampai setup selesai.' }) : null,
      section('Aplikasi per platform', platList('ext', platRows, 'platform', 'Siap')),
      base,
      section('Akun tiap divisi', divRows.length ? [hint('Akun dihubungkan di tab Sosmed tiap divisi. Klik divisi untuk membukanya.'), platList('extdiv', divRows, 'divisi', 'Terhubung')] : el('div', { class: 'empty', text: 'Belum ada divisi. Tambahkan divisi di Ruang CEO.' })),
    ]);
  }


  // ---------- Rak video ----------
  // Galeri semua video yang pernah dibuat per divisi: tonton, lihat hasil QC & analitik kanal,
  // lalu beri aksi (revisi, QC ulang, aturan Do & Don't, publikasi) tanpa pindah ke menu lain.
  const hasVideo = (j) => (j.files || []).some((f) => f.name === 'final.mp4' && f.size > 0);
  const shelfJobs = (divId) => jobsSorted().filter((j) => j.divisionId === divId && (j.status === 'done' || hasVideo(j) || j.revisions));
  const isLive = (j) => hasLiveTarget(j.publish);
  const titleOf = (j) => (j.publish && j.publish.meta && j.publish.meta.youtube && j.publish.meta.youtube.title) || j.title || j.topic || 'Tanpa judul';
  const qcCache = new Map(); // jobId -> { key, text }
  function videoState(j) {
    if (['queued', 'running'].includes(j.status)) return [j.revisions ? 'Sedang direvisi' : 'Sedang diproses', 'running'];
    if (j.status === 'error') return ['Gagal diproses', 'error'];
    if (j.status === 'cancelled') return ['Dibatalkan', 'cancelled'];
    if (j.qc === 'perbaikan') return ['QC: perlu perbaikan', 'error'];
    if (j.external && isLive(j)) return ['Tayang, tanpa file', 'done'];
    if (isLive(j)) return [pubLabel(j), j.publish.status === 'partial' ? 'error' : ['published', 'partial'].includes(j.publish.status) ? 'done' : PUB_PILL[j.publish.status] || ''];
    if (j.publish && j.publish.status !== 'cancelled') return [PUB_LABEL[j.publish.status] || j.publish.status, PUB_PILL[j.publish.status] || ''];
    if (j.qc === 'siap') return ['Siap unggah', 'queued'];
    return ['Selesai', 'done'];
  }
  function openShelf(divisionId, jobId) {
    if (S.selectedJob) closeJob();
    const d = divOf(divisionId) || divOf(S.shelf.divisionId) || S.divisions[0];
    S.shelf.divisionId = d ? d.id : null;
    S.shelf.jobId = jobId || null;
    $('shelfMsg').textContent = '';
    switchTab('shelf');
    if (d) office.focusDivision(d.id);
  }
  $('shelfDivision').onchange = () => {
    S.shelf.divisionId = $('shelfDivision').value;
    S.shelf.jobId = null;
    S.shelf.filter = '';
    $('shelfMsg').textContent = '';
    office.focusDivision(S.shelf.divisionId);
    renderShelf();
  };
  const shelfGo = (jobId) => {
    S.shelf.jobId = jobId;
    $('shelfMsg').textContent = '';
    renderShelf();
    document.querySelector('.modal-body').scrollTop = 0;
  };
  async function refreshStats(btn) {
    btn.disabled = true;
    btn.textContent = 'Mengambil…';
    try {
      await api('/api/social/stats/refresh', { method: 'POST', body: {} });
      $('shelfMsg').textContent = 'Statistik diperbarui dari kanal.';
    } catch (err) {
      $('shelfMsg').textContent = `Gagal: ${err.message}`;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Perbarui statistik';
    }
  }

  function renderShelf() {
    if (S.tab !== 'shelf') return;
    const sel = $('shelfDivision');
    const box = $('shelfBody');
    if (!S.divisions.length) {
      sel.replaceChildren(el('option', { value: '', text: '— buat divisi dulu —' }));
      box.dataset.sig = '';
      return box.replaceChildren(el('div', { class: 'empty', text: 'Buat divisi dulu di tab CEO.' }));
    }
    if (!divOf(S.shelf.divisionId)) S.shelf.divisionId = divOf(S.sosmed.divisionId) ? S.sosmed.divisionId : S.divisions[0].id;
    const optSig = S.divisions.map((d) => d.id + d.name).join('|');
    if (sel.dataset.sig !== optSig) {
      sel.dataset.sig = optSig;
      sel.replaceChildren(...S.divisions.map((d) => el('option', { value: d.id, text: d.name })));
    }
    sel.value = S.shelf.divisionId;
    const d = divOf(S.shelf.divisionId);
    const j = S.shelf.jobId && S.jobs.get(S.shelf.jobId);
    if (j && j.divisionId === d.id) return renderShelfDetail(d, j);
    S.shelf.jobId = null;
    renderShelfGrid(d);
  }

  function renderShelfGrid(d) {
    const box = $('shelfBody');
    const all = shelfJobs(d.id);
    const f = S.shelf.filter || '';
    const usedPlatforms = [...new Set(all.flatMap((j) => (j.publish ? Object.keys(j.publish.targets).filter((p) => j.publish.targets[p].status === 'done') : [])))];
    const match = (j) =>
      !f ||
      (f === 'live' && isLive(j)) ||
      (f === 'ready' && j.status === 'done' && j.qc === 'siap' && !isLive(j)) ||
      (f === 'fix' && (j.qc === 'perbaikan' || ['error', 'cancelled'].includes(j.status))) ||
      (f === 'work' && ['queued', 'running'].includes(j.status)) ||
      (j.publish && j.publish.targets[f] && j.publish.targets[f].status === 'done');
    const list = all.filter(match);
    const sig = JSON.stringify([d.id, f, list.map((j) => [j.id, j.status, j.qc, titleOf(j), j.publish && j.publish.status, viewsOf(j), j.publish && Object.keys(j.publish.targets), (j.files || []).find((x) => x.name === 'thumbnail.jpg')?.mtime, notedPlatforms(j)]), all.length, syncPlatforms(d).map((p) => [p, syncMissing(d, p)])]);
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    const count = (fn) => all.filter(fn).length;
    const filters = [
      ['', `Semua (${all.length})`],
      ['live', `Tayang (${count(isLive)})`],
      ['ready', `Belum tayang (${count((j) => j.status === 'done' && j.qc === 'siap' && !isLive(j))})`],
      ['fix', `Perlu perbaikan (${count((j) => j.qc === 'perbaikan' || ['error', 'cancelled'].includes(j.status))})`],
      ['work', `Sedang dikerjakan (${count((j) => ['queued', 'running'].includes(j.status))})`],
      ...usedPlatforms.map((p) => [p, `${pInfo(p).name}`]),
    ];
    const total = all.reduce((a, j) => a + viewsOf(j), 0);
    const anyLive = all.some(isLive);
    rebuild(box, [
      el('div', { class: 'row', style: 'align-items:center' }, [
        el('div', { class: 'facts', style: 'flex:1' }, [
          el('span', {}, [el('b', { text: String(all.length) }), ' video']),
          el('span', {}, [el('b', { text: String(count(isLive)) }), ' tayang']),
          el('span', {}, [el('b', { text: fmtViews(total) }), ' views total']),
        ]),
        anyLive ? el('button', { type: 'button', class: 'btn small ghost', style: 'flex:0 0 auto', text: 'Perbarui statistik', onclick: (e) => refreshStats(e.currentTarget) }) : null,
      ]),
      connectionWarning(d, true),
      syncPlatforms(d).length ? el('details', { class: 'fold', 'data-k': 'sync', open: all.length ? undefined : '' }, [el('summary', { text: 'Cocokkan dengan kanal' }), el('div', { class: 'fold-body' }, [el('div', { class: 'muted small', text: SYNC_HINT }), ...syncRows(d)])]) : null,
      el('div', { class: 'chips' }, filters.map(([v, t]) => el('button', { type: 'button', class: `chip ${f === v ? 'on' : ''}`, text: t, onclick: () => ((S.shelf.filter = v), renderShelf()) }))),
      list.length
        ? el('div', { class: 'gallery' }, list.map((j) => {
            const [label, pill] = videoState(j);
            return el('div', { class: 'gcard', role: 'button', tabindex: '0', onclick: () => shelfGo(j.id), onkeydown: (e) => (e.key === 'Enter' ? shelfGo(j.id) : null) }, [
              el('div', { class: 'gthumb' }, [thumbEl(j), el('span', { class: `gstatus ${pill}`, text: label })]),
              el('div', { class: 'gtitle', text: titleOf(j) }),
              el('div', { class: 'gmeta' }, [
                isLive(j) ? el('span', { text: `${fmtViews(viewsOf(j))} views` }) : null,
                ...(j.publish ? Object.keys(j.publish.targets).map((p) => el('span', { class: `badge-p ${j.publish.targets[p].status}`, title: `${pInfo(p).name}: ${TARGET_LABEL[j.publish.targets[p].status] || ''}`, text: `${pInfo(p).name} ${fmtViews((j.publish.stats[p] || {}).views)}` })) : []),
              ]),
              el('div', { class: 'muted small', text: j.publish && j.publish.publishedAt ? `Tayang ${fmtAt(j.publish.publishedAt, d)}` : `Dibuat ${fmtTime(j.createdAt)}${j.revisions ? ` · ${j.revisions}× revisi` : ''}` }),
              notedPlatforms(j).length ? el('div', { class: 'gnote small', text: `Ada catatan dari ${notedPlatforms(j).join(', ')}` }) : null,
            ]);
          }))
        : el('div', { class: 'empty', text: all.length ? 'Tidak ada video untuk filter ini.' : `Rak masih kosong. Video yang selesai diproduksi akan tersimpan di sini. ${syncPlatforms(d).length ? 'Video yang sudah tayang di sosmed bisa diambil lewat Cocokkan dengan kanal.' : 'Untuk mengambil video yang sudah tayang, hubungkan akun sosmed divisi ini dulu di menu Sosmed.'}` }),
    ]);
  }

  // Laporan QC (04-publikasi.md) diambil sekali per versi berkas.
  function qcReport(j) {
    const f = (j.files || []).find((x) => x.name === '04-publikasi.md');
    if (!f) return { state: 'none' };
    const key = `${f.mtime}:${f.size}`;
    const c = qcCache.get(j.id);
    if (c && c.key === key) return c;
    if (!c || c.key !== key) {
      const entry = { key, state: 'loading' };
      qcCache.set(j.id, entry);
      api(`/api/jobs/${j.id}/files/04-publikasi.md`)
        .then((txt) => Object.assign(entry, { state: 'ok', text: typeof txt === 'string' ? txt : JSON.stringify(txt) }))
        .catch((err) => Object.assign(entry, { state: 'error', text: err.message }))
        .finally(() => {
          $('shelfBody').dataset.sig = '';
          renderShelf();
        });
      return entry;
    }
    return c;
  }
  // Ambil bagian "Hasil QC" & "Kepatuhan Aturan CEO"; sisanya (bahan publikasi) dilipat.
  function splitQc(text) {
    const lines = String(text || '').split('\n');
    const status = (lines.find((l) => /STATUS:/i.test(l)) || '').trim();
    const parts = [];
    let cur = { head: '', body: [] };
    for (const l of lines) {
      const m = l.match(/^#{1,4}\s+(.*)$/) || l.match(/^\*\*([^*]+)\*\*:?\s*$/);
      if (m) {
        parts.push(cur);
        cur = { head: m[1].trim(), body: [] };
      } else cur.body.push(l);
    }
    parts.push(cur);
    const pick = parts.filter((p) => /QC|Kepatuhan|Catatan|Pemeriksaan/i.test(p.head));
    return { status, qc: pick.map((p) => `### ${p.head}\n${p.body.join('\n')}`).join('\n\n') };
  }

  function renderShelfDetail(d, j) {
    const box = $('shelfBody');
    if (typingIn(box) && box.dataset.jobId === j.id) return;
    const report = qcReport(j);
    const rules = (S.rules || []).filter((r) => r.active !== false && (r.scope === 'all' || r.scope === d.id));
    const sig = JSON.stringify([j.id, j.status, j.stageIndex, j.qc, j.activity, j.error, j.revisions, j.directives, j.publish, (j.files || []).map((f) => f.name + f.mtime), report.state, report.key, rules, d.social, S.social]);
    if (box.dataset.sig === sig && box.dataset.jobId === j.id) return;
    box.dataset.sig = sig;
    box.dataset.jobId = j.id;
    const pub = j.publish;
    const running = ['queued', 'running'].includes(j.status);
    const [label, pill] = videoState(j);

    // Video (elemen dipertahankan agar pemutaran tidak terputus)
    const mp4 = (j.files || []).find((f) => f.name === 'final.mp4' && f.size > 0);
    let video = box.querySelector('video.socvideo');
    const vkey = mp4 ? `${j.id}:${mp4.mtime}` : '';
    if (!mp4) video = null;
    else if (!video || video.dataset.key !== vkey) {
      video = el('video', { class: 'socvideo', controls: '', preload: 'metadata', playsinline: '' });
      video.dataset.key = vkey;
      video.src = `/api/jobs/${j.id}/files/final.mp4?v=${Math.round(mp4.mtime)}`;
    }

    // --- analitik kanal ---
    const live = pub ? Object.entries(pub.targets).filter(([, t]) => t.status === 'done') : [];
    const sum = (k) => live.reduce((a, [p]) => a + ((pub.stats[p] || {})[k] || 0), 0);
    const analytics = live.length
      ? [
          el('div', { class: 'row', style: 'align-items:center' }, [
            el('div', { class: 'facts', style: 'flex:1' }, [el('span', {}, [el('b', { text: fmtViews(sum('views')) }), ' views']), el('span', {}, [el('b', { text: fmtViews(sum('likes')) }), ' suka']), el('span', {}, [el('b', { text: fmtViews(sum('comments')) }), ' komentar'])]),
            el('button', { type: 'button', class: 'btn small ghost', style: 'flex:0 0 auto', text: 'Perbarui statistik', onclick: (e) => refreshStats(e.currentTarget) }),
          ]),
          ...live.map(([p, t]) => {
            const s = pub.stats[p] || {};
            const acc = ((d.social || {}).accounts || {})[p] || {};
            return el('div', { class: 'ptarget' }, [
              el('div', { class: 'item-head' }, [
                el('b', { text: `${pInfo(p).name}` }),
                el('span', { class: 'muted small', style: 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', text: acc.name ? `· ${acc.name}` : '' }),
                t.url ? el('a', { class: 'btn small ghost', href: t.url, target: '_blank', rel: 'noopener noreferrer', text: `Buka di ${pInfo(p).name}` }) : null,
              ]),
              el('div', { class: 'facts' }, [
                el('span', {}, [el('b', { text: fmtViews(s.views) }), ' views']),
                el('span', {}, [el('b', { text: fmtViews(s.likes) }), ' suka']),
                el('span', {}, [el('b', { text: fmtViews(s.comments) }), ' komentar']),
                el('span', { class: 'muted', text: `tayang ${fmtAt(t.publishedAt, d)}` }),
                el('span', { class: 'muted', text: s.updatedAt ? `diperbarui ${fmtTime(s.updatedAt)}` : 'menunggu statistik pertama' }),
              ]),
              sparkline(s.history),
              ...targetNotes(j, p, t, 'shelfMsg'),
            ]);
          }),
        ]
      : [el('div', { class: 'muted small', text: pub && ['queued', 'held', 'scheduled', 'uploading'].includes(pub.status) ? 'Belum tayang. Statistik muncul setelah video tayang di kanal.' : pub && pub.status === 'withdrawn' ? 'Video ini sudah ditarik dari penayangan. Statistik berhenti diambil.' : 'Video ini belum tayang di kanal mana pun.' })];

    // --- publikasi ---
    const st = pub && pub.status;
    const pubMsg = 'shelfMsg';
    const pubBtns = [];
    if (!pub && j.status === 'done' && j.qc === 'siap') {
      pubBtns.push(el('button', { class: 'btn small primary', text: 'Kirim ke meja Sosmed', onclick: async (e) => {
        if (!confirmSend(j)) return;
        e.currentTarget.disabled = true;
        try {
          const nj = await api(`/api/jobs/${j.id}/publish`, { method: 'POST', body: {} });
          S.jobs.set(nj.id, nj);
          $('shelfMsg').textContent = 'Dikirim ke meja Sosmed.';
          renderSocial();
        } catch (err) {
          $('shelfMsg').textContent = `Gagal: ${err.message}`;
          e.target.disabled = false;
        }
      } }));
    }
    if (pub && ['queued', 'held', 'scheduled', 'failed', 'partial', 'cancelled'].includes(st) && Object.keys(pub.meta || {}).length) pubBtns.push(el('button', { class: 'btn small', text: 'Terbitkan sekarang', onclick: () => confirm('Unggah video ini sekarang, di luar antrean?') && pubAction(j, 'now', {}, 'Mulai diunggah.', pubMsg) }));
    if (pub && ['held', 'cancelled', 'failed'].includes(st) && Object.keys(pub.meta || {}).length) pubBtns.push(el('button', { class: 'btn small', text: 'Masukkan antrean', onclick: () => pubAction(j, 'requeue', {}, 'Dimasukkan kembali.', pubMsg) }));
    if (pub && (['failed', 'partial'].includes(st) || Object.values(pub.targets).some((t) => ['failed', 'waiting_account'].includes(t.status)))) pubBtns.push(el('button', { class: 'btn small', text: 'Coba ulang', onclick: () => pubAction(j, 'retry', {}, 'Dicoba ulang.', pubMsg) }));
    if (pub) pubBtns.push(el('button', { class: 'btn small ghost', text: 'Caption di meja Sosmed', onclick: () => openSocial(d.id, { jobId: j.id }) }));
    if (pub) pubBtns.push(...extendBtns(d, j));
    pubBtns.push(...syncBtns(d, j));
    if (['queued', 'held', 'scheduled', 'failed'].includes(st)) pubBtns.push(el('button', { class: 'btn small quiet danger push', text: cancelLabel(j), onclick: () => confirm(cancelConfirm(j)) && pubAction(j, 'cancel', {}, 'Publikasi dibatalkan.', pubMsg) }));
    if (pub && Object.values(pub.targets).some((t) => t.status === 'withdrawn') && Object.keys(pub.meta || {}).length) pubBtns.push(republishBtn(j, null, pubMsg, 'Unggah ulang') || null);
    const wd = withdrawBtn(j, pubMsg);
    if (wd) pubBtns.push(wd);
    const pending = pub ? Object.entries(pub.targets).filter(([, t]) => t.status !== 'done') : [];
    const publication = [
      kv([
        ['Status', j.external && pub ? videoState(j)[0] : pub ? pubLabel(j) : j.qc === 'siap' ? 'Belum dikirim ke meja Sosmed' : j.qc === 'perbaikan' ? 'Tertahan: QC minta perbaikan' : 'Belum siap'],
        ['Perkiraan diunggah', pub && st === 'queued' && pub.etaAt ? `${fmtAt(pub.etaAt, d)} (${tzOf(d)})` : ''],
        ['Kanal tujuan', (d.social && d.social.targets && d.social.targets.length) ? chanLabel(d) : 'belum diatur'],
      ]),
      ...pending.map(([p, t]) => el('div', { class: 'small' }, [el('b', { text: `${pInfo(p).name}: ` }), el('span', { class: ['failed', 'error', 'waiting_account'].includes(t.status) ? 'error' : 'muted', text: `${TARGET_LABEL[t.status] || t.status}${t.error ? ` — ${t.error}` : ''}` })])),
      pub && pub.error ? el('div', { class: 'small error', text: pub.error }) : null,
      j.qc === 'perbaikan' && !pub ? el('div', { class: 'muted small', text: 'Video dengan QC "perlu perbaikan" tidak bisa diunggah. Kirim revisi di bawah, lalu QC akan memeriksa ulang.' }) : null,
      connectionWarning(d, true),
      pubBtns.length ? el('div', { class: 'actionbar' }, pubBtns) : null,
    ];

    // --- hasil QC ---
    let qcBody;
    if (report.state === 'none') qcBody = [el('div', { class: 'muted small', text: running ? 'Laporan QC muncul setelah Editor selesai memeriksa.' : 'Belum ada laporan QC untuk video ini.' })];
    else if (report.state === 'loading') qcBody = [el('div', { class: 'muted small', text: 'Memuat laporan QC…' })];
    else if (report.state === 'error') qcBody = [el('div', { class: 'small error', text: `Gagal memuat laporan QC: ${report.text}` })];
    else {
      const { status, qc } = splitQc(report.text);
      const qcDiv = el('div', { class: 'md' });
      qcDiv.innerHTML = md(qc || report.text.split('\n').filter((l) => !/STATUS:/i.test(l)).slice(0, 30).join('\n'));
      const fullDiv = el('div', { class: 'md' });
      fullDiv.innerHTML = md(report.text);
      qcBody = [
        status ? el('div', { class: `alert ${/SIAP/i.test(status) ? 'ok' : 'bad'}`, text: status }) : null,
        qcDiv,
        el('details', { class: 'more', 'data-k': 'qcfull' }, [el('summary', { text: 'Laporan lengkap & bahan publikasi' }), fullDiv]),
      ];
    }
    const redo = async (stage, text, okMsg, btn) => {
      if (btn) btn.disabled = true;
      try {
        const nj = await api(`/api/jobs/${j.id}/directives`, { method: 'POST', body: { stage, text, redo: true } });
        S.jobs.set(nj.id, nj);
        $('shelfMsg').textContent = okMsg;
        renderSocial();
      } catch (err) {
        $('shelfMsg').textContent = `Gagal: ${err.message}`;
      } finally {
        if (btn) btn.disabled = false;
      }
    };
    const liveWarn = isLive(j) ? ' Video ini sudah tayang: hasil revisi tidak diunggah ulang otomatis.' : '';
    const qcBtn = !running && hasVideo(j)
      ? el('button', { type: 'button', class: 'btn small', text: 'Minta QC ulang', onclick: (e) => {
          const note = prompt(`Catatan untuk Editor QC (opsional). Editor akan memeriksa ulang video ini.${liveWarn}`, '');
          if (note !== null) redo('review', note.trim(), 'Editor QC mulai memeriksa ulang.', e.currentTarget);
        } })
      : null;

    // --- Do & Don't ---
    const ruleType = el('select', {}, [el('option', { value: 'do', text: 'Lakukan' }), el('option', { value: 'dont', text: 'Jangan' })]);
    const ruleText = el('input', { maxlength: '500', placeholder: 'Misal: Jangan memakai musik yang terlalu keras di awal' });
    const revStage = el('select', {}, S.stages.map((s) => el('option', { value: s.id, text: `${s.staff} · ${s.name}`, selected: s.id === 'production' ? '' : undefined })));
    const revText = el('textarea', { rows: '3', maxlength: '1500', placeholder: 'Apa yang perlu diubah dari video ini? Misal: Suara narator terlalu cepat; tambah teks di 3 detik pertama.' });
    const ruleForm = el('form', { class: 'form' }, [
      el('div', { class: 'row' }, [ruleType, ruleText]),
      el('div', { class: 'row end' }, [el('button', { class: 'btn small primary', type: 'submit', text: `Tambah aturan untuk ${d.name}` })]),
    ]);
    ruleForm.onsubmit = async (e) => {
      e.preventDefault();
      const text = ruleText.value.trim();
      if (!text) return ($('shelfMsg').textContent = 'Tulis aturannya dulu.');
      try {
        await api('/api/rules', { method: 'POST', body: { type: ruleType.value, text, scope: d.id } });
        ruleText.value = '';
        revText.value = `Sesuaikan video ini dengan aturan baru: ${ruleType.value === 'dont' ? 'JANGAN' : 'LAKUKAN'} — ${text}`;
        $('shelfMsg').textContent = 'Aturan ditambahkan dan berlaku untuk video berikutnya. Jika video ini juga perlu disesuaikan, kirim revisi di bawah (arahan sudah diisi).';
        revText.focus();
      } catch (err) {
        $('shelfMsg').textContent = `Gagal: ${err.message}`;
      }
    };
    const rulesList = rules.length
      ? el('div', { class: 'list' }, rules.map((r) => el('div', { class: 'directive' }, [el('span', { text: `${r.type === 'dont' ? '' : ''} ${r.text}` }), el('span', { class: 'muted small', style: 'flex:0 0 auto', text: r.scope === 'all' ? 'semua divisi' : 'divisi ini' })])))
      : el('div', { class: 'muted small', text: 'Belum ada aturan untuk divisi ini.' });

    // --- revisi ---
    const revForm = el('form', { class: 'form' }, [
      el('label', {}, ['Kerjakan ulang mulai tahap', revStage]),
      revText,
      el('div', { class: 'muted small', text: `Staf mengulang tahap yang dipilih dengan arahanmu, lalu tahap sesudahnya (termasuk QC) ikut diperbarui. Versi lama disimpan di folder versi-lama.${liveWarn}` }),
      el('div', { class: 'row end' }, [el('button', { class: 'btn small primary', type: 'submit', text: 'Kirim revisi', disabled: running ? '' : undefined })]),
    ]);
    revForm.onsubmit = (e) => {
      e.preventDefault();
      const text = revText.value.trim();
      if (!text) return ($('shelfMsg').textContent = 'Tulis arahan revisinya dulu.');
      const s = S.stages.find((x) => x.id === revStage.value);
      if (!confirm(`${s.staff} akan mengerjakan ulang tahap ${s.name}, lalu tahap sesudahnya ikut diulang.${liveWarn} Lanjutkan?`)) return;
      redo(s.id, text, `${s.staff} mulai mengerjakan revisi.`, e.submitter);
      revText.value = '';
    };
    const foldSec = (k, title, body, open) => el('details', { class: 'fold', 'data-k': k, open: open ? '' : undefined }, [el('summary', { text: title }), el('div', { class: 'fold-body' }, body.filter(Boolean))]);
    const dirItems = [];
    S.stages.forEach((s) => {
      for (const x of (j.directives && j.directives[s.id]) || []) {
        dirItems.push(el('div', { class: 'directive' }, [
          el('span', { text: `${s.staff}: ${x.text}` }),
          el('button', { type: 'button', class: 'btn small quiet danger', text: 'Hapus', onclick: () => api(`/api/jobs/${j.id}/directives/${x.id}`, { method: 'DELETE' }).catch((err) => ($('shelfMsg').textContent = `Gagal: ${err.message}`)) }),
        ]));
      }
    });

    // --- berkas ---
    const fileRows = (j.files || []).map((f) =>
      el('div', { class: 'file' }, [
        el('span', { class: 'fname', title: f.name, text: f.name }),
        el('span', { class: 'muted small', text: fmtSize(f.size) }),
        /\.(md|txt|json|srt|vtt)$/i.test(f.name) ? el('button', { type: 'button', class: 'btn small ghost', text: 'Lihat', onclick: () => viewFile(j, f.name) }) : null,
        el('a', { class: 'btn small ghost', href: `/api/jobs/${j.id}/files/${encodeURIComponent(f.name)}?download=1`, text: 'Unduh' }),
      ]),
    );

    rebuild(box, [
      el('div', { class: 'detail' }, [
        el('div', { class: 'row' }, [
          el('button', { type: 'button', class: 'btn small ghost', style: 'flex:0 0 auto', text: 'Semua video', onclick: () => shelfGo(null) }),
          j.external ? null : el('button', { type: 'button', class: 'btn small ghost', style: 'flex:0 0 auto', text: 'Detail produksi (log & tahapan)', onclick: () => openJob(j.id) }),
        ]),
        el('div', { class: 'item-head' }, [el('h3', { class: 'item-title', style: 'white-space:normal', text: titleOf(j) }), el('span', { class: `pill ${pill}`, text: label })]),
        kv(j.external ? [['Tayang pertama', fmtAt(j.createdAt, d)], ['Sumber', 'Dicatat dari kanal']] : [
          ['Dibuat', fmtTime(j.createdAt)],
          ['Selesai', j.stages && j.stages.review && j.stages.review.endedAt && j.status === 'done' ? fmtTime(j.stages.review.endedAt) : ''],
          ['QC', j.qc ? (j.qc === 'siap' ? 'Siap diunggah' : 'Perlu perbaikan') : ''],
          ['Revisi', j.revisions ? `${j.revisions} kali` : ''],
          ['Biaya', j.costUsd ? `≈ $${j.costUsd.toFixed(2)}` : ''],
        ]),
        running || j.error ? el('div', { class: 'activity', style: j.error ? 'border-color:rgba(239,68,68,.6);color:#fecaca' : '', text: j.error || j.activity || 'Sedang dikerjakan…' }) : null,
        running ? buildTimeline(j) : null,
        video || el('div', { class: 'empty', text: running ? 'Video sedang dibuat ulang. Versi sebelumnya ada di folder versi-lama (lihat Detail produksi).' : j.external ? `File video tidak ada di server ini, jadi video ${isLive(j) ? 'hanya bisa ditonton di kanalnya dan ' : ''}tidak bisa direvisi atau diterbitkan ke kanal baru.` : 'File video tidak ditemukan.' }),
        ...(isLive(j)
          ? [section('Analitik kanal', analytics), section('Publikasi', publication.filter(Boolean))]
          : [section('Publikasi', publication.filter(Boolean)), section('Analitik kanal', analytics)]),
        ...(j.external ? [el('div', { class: 'actionbar' }, [el('button', { type: 'button', class: 'btn small quiet danger push', text: 'Hapus dari rak', onclick: () => {
          if (!confirm('Hapus catatan ini dari rak? Video di sosmed tidak ikut terhapus, tetapi views-nya tidak dihitung lagi di divisi ini.')) return;
          api(`/api/jobs/${j.id}`, { method: 'DELETE' }).then(() => ($('shelfMsg').textContent = 'Catatan dihapus dari rak.'), (err) => ($('shelfMsg').textContent = `Gagal: ${err.message}`));
        } })])] : [
        foldSec('qc', 'Hasil QC', [qcBtn ? el('div', { class: 'actionbar' }, [qcBtn]) : null, ...qcBody], j.qc === 'perbaikan'),
        foldSec('rules', `Aturan Do & Don't (${rules.length})`, [
          el('div', { class: 'muted small', text: 'Aturan yang berlaku untuk video divisi ini. Editor QC memeriksa kepatuhannya di laporan QC.' }),
          rulesList,
          ruleForm,
        ], false),
        foldSec('revisi', dirItems.length ? `Revisi video (${dirItems.length} arahan)` : 'Revisi video', [
          running ? el('div', { class: 'muted small', text: 'Video sedang dikerjakan. Revisi bisa dikirim lagi setelah selesai.' }) : null,
          dirItems.length ? el('div', { class: 'list' }, [el('div', { class: 'muted small', text: `Arahan yang sudah diberikan${j.revisions ? ` · ${j.revisions}× revisi` : ''}:` }), ...dirItems]) : null,
          revForm,
        ], j.qc === 'perbaikan'),
        el('details', { class: 'fold', 'data-k': 'files' }, [el('summary', { text: `Berkas (${fileRows.length})` }), el('div', { class: 'fold-body' }, [el('div', { class: 'files' }, fileRows.length ? fileRows : [el('div', { class: 'muted small', text: 'Tidak ada berkas.' })])])]),
        ]),
      ]),
    ]);
  }

  // ---------- identitas perusahaan ----------
  function renderCompany(fillForm) {
    const co = (S.settings && S.settings.company) || { name: 'Kantor Digital', tagline: '', color: '#22d3ee' };
    $('brandName').textContent = co.name;
    document.title = co.name;
    const editing = document.activeElement && ['coName', 'coTagline', 'coColor'].includes(document.activeElement.id);
    if (fillForm || !editing) {
      $('coName').value = co.name;
      $('coTagline').value = co.tagline || '';
      $('coColor').value = co.color || '#22d3ee';
    }
    renderModels(fillForm);
  }
  function renderModels(fillForm) {
    const models = (S.settings && S.settings.models) || {};
    for (const [id, key] of [['modelStaff', 'staff'], ['modelAssistant', 'assistant']]) {
      const sel = $(id);
      if (!fillForm && document.activeElement === sel) continue;
      const def = (S.defaultModels || {})[key];
      sel.replaceChildren(
        el('option', { value: '', text: `Default (.env${def ? `: ${def}` : ''})` }),
        ...(S.modelChoices || []).map((m) => el('option', { value: m, text: m })),
      );
      sel.value = models[key] || '';
    }
  }
  $('modelForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/settings/models', { method: 'PUT', body: { staff: $('modelStaff').value, assistant: $('modelAssistant').value } });
      $('modelMsg').textContent = 'Model disimpan. Berlaku untuk sesi berikutnya.';
    } catch (err) {
      $('modelMsg').textContent = `Gagal: ${err.message}`;
    }
  };
  $('companyForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/settings', { method: 'PUT', body: { company: { name: $('coName').value, tagline: $('coTagline').value, color: $('coColor').value } } });
      $('coMsg').textContent = 'Papan reklame diperbarui.';
    } catch (err) {
      $('coMsg').textContent = `Gagal: ${err.message}`;
    }
  };

  // ---------- asisten CEO ----------
  // Markdown sederhana: teks di-escape dulu, baru diberi format (aman untuk innerHTML).
  function md(src) {
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const inline = (s) =>
      esc(s)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
        .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
    const out = [];
    let list = null;
    let code = null;
    const closeList = () => {
      if (list) out.push(`</${list}>`);
      list = null;
    };
    for (const line of String(src || '').split('\n')) {
      if (/^```/.test(line)) {
        if (code) {
          out.push(`<pre>${esc(code.join('\n'))}</pre>`);
          code = null;
        } else {
          closeList();
          code = [];
        }
        continue;
      }
      if (code) {
        code.push(line);
        continue;
      }
      let m;
      if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) {
        if (list !== 'ul') (closeList(), out.push('<ul>'), (list = 'ul'));
        out.push(`<li>${inline(m[1])}</li>`);
      } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
        if (list !== 'ol') (closeList(), out.push('<ol>'), (list = 'ol'));
        out.push(`<li>${inline(m[1])}</li>`);
      } else if ((m = line.match(/^#{1,4}\s+(.*)$/))) {
        closeList();
        out.push(`<p><b>${inline(m[1])}</b></p>`);
      } else if (!line.trim()) {
        closeList();
      } else {
        closeList();
        out.push(`<p>${inline(line)}</p>`);
      }
    }
    if (code) out.push(`<pre>${esc(code.join('\n'))}</pre>`);
    closeList();
    return out.join('');
  }

  const SUGGESTIONS = [
    'Bagaimana performa tiap divisi sejauh ini? Mana yang perlu diperbaiki?',
    'Apakah server saya masih kuat jika menambah divisi atau menjalankan lebih banyak video bersamaan?',
    'Kenapa ada video yang gagal atau timeout? Apa solusinya?',
    "Usulkan aturan Do & Don't yang bagus untuk niche-niche saya.",
    'Bagaimana cara menekan pemakaian dan biaya Claude?',
  ];
  let chatRendered = '';
  function renderAssistant(scroll) {
    const a = S.assistant || { messages: [] };
    const box = $('chatLog');
    const key = a.messages.map((m) => m.id).join() + (a.busy ? `|busy:${a.activity}` : '');
    if (key !== chatRendered) {
      chatRendered = key;
      const atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
      const items = a.messages.map((m) => {
        const b = el('div', { class: `msg ${m.role}${m.error ? ' err' : ''}` });
        if (m.role === 'assistant') b.innerHTML = md(m.text);
        else b.textContent = m.text;
        b.append(el('div', { class: 'msg-meta', text: `${new Date(m.t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}${m.costUsd ? ` · ≈ $${m.costUsd.toFixed(3)}` : ''}` }));
        return b;
      });
      if (a.busy) items.push(el('div', { class: 'msg assistant typing' }, [el('span', { class: 'dots', text: '● ● ●' }), ` ${a.activity || 'Berpikir…'}`]));
      if (!a.messages.length && !a.busy) {
        items.push(
          el('div', { class: 'empty small' }, [
            el('div', { text: 'Belum ada percakapan. Coba tanyakan:' }),
            ...SUGGESTIONS.map((q) => el('button', { class: 'chip', type: 'button', text: q, onclick: () => (($('chatInput').value = q), $('chatInput').focus()) })),
          ]),
        );
      }
      box.replaceChildren(...items);
      if (scroll || atBottom) box.scrollTop = box.scrollHeight;
    }
    $('chatSend').disabled = !!a.busy;
    $('chatStop').classList.toggle('hidden', !a.busy);
    $('chatStatus').textContent = a.busy ? '' : a.hasSession ? 'Asisten mengingat percakapan ini. Klik "Percakapan baru" untuk mulai dari awal.' : '';
  }
  async function sendChat() {
    const text = $('chatInput').value.trim();
    if (!text || (S.assistant && S.assistant.busy)) return;
    try {
      S.assistant = await api('/api/assistant', { method: 'POST', body: { text } });
      $('chatInput').value = '';
      office.setAssistant(S.assistant);
      renderAssistant(true);
    } catch (err) {
      $('chatStatus').textContent = `Gagal: ${err.message}`;
    }
  }
  $('chatForm').onsubmit = (e) => (e.preventDefault(), sendChat());
  $('chatInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendChat();
    }
  });
  $('chatStop').onclick = () => api('/api/assistant/cancel', { method: 'POST', body: {} }).catch((e) => alert(e.message));
  $('chatReset').onclick = async () => {
    if (!confirm('Mulai percakapan baru? Riwayat obrolan dengan asisten akan dihapus.')) return;
    try {
      S.assistant = await api('/api/assistant/reset', { method: 'POST', body: {} });
      renderAssistant(true);
    } catch (err) {
      $('chatStatus').textContent = `Gagal: ${err.message}`;
    }
  };

  // ---------- Ruang Server ----------
  const fmtTok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} jt` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)} rb` : String(n || 0));
  const fmtGB = (b) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : `${Math.round(b / 1048576)} MB`);
  const fmtUp = (s) => (s >= 86400 ? `${Math.floor(s / 86400)} hari ${Math.floor((s % 86400) / 3600)} j` : s >= 3600 ? `${Math.floor(s / 3600)} j ${Math.floor((s % 3600) / 60)} mnt` : `${Math.floor(s / 60)} mnt`);
  const levelOf = (v) => (v >= 90 ? 'bad' : v >= 75 ? 'warn' : 'ok');

  function gauge(label, v, sub) {
    return el('div', { class: `gauge ${levelOf(v)}` }, [
      el('div', { class: 'gauge-head' }, [el('span', { text: label }), el('b', { text: `${Math.round(v)}%` })]),
      el('div', { class: 'bar' }, [el('div', { style: `width:${Math.min(100, v)}%` })]),
      el('div', { class: 'muted small', text: sub }),
    ]);
  }
  function splitBar(label, a, b, total, fmt) {
    const pa = total ? Math.min(100, (a / total) * 100) : 0;
    const pb = total ? Math.min(100 - pa, (b / total) * 100) : 0;
    return el('div', { class: 'split' }, [
      el('div', { class: 'gauge-head' }, [el('span', { text: label }), el('span', { class: 'muted small', text: `kantor ${fmt(a)} · lainnya ${fmt(b)}` })]),
      el('div', { class: 'bar split-bar' }, [el('div', { class: 'k', style: `width:${pa}%` }), el('div', { class: 'o', style: `width:${pb}%` })]),
    ]);
  }
  function historyChart(h) {
    const cv = el('canvas', { class: 'chart', width: 720, height: 160 });
    const c = cv.getContext('2d');
    const W = cv.width;
    const H = cv.height;
    c.fillStyle = '#0b1220';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = '#1e293b';
    c.lineWidth = 1;
    for (const p of [25, 50, 75]) {
      const y = H - (p / 100) * H;
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(W, y);
      c.stroke();
    }
    const line = (arr, color, fill) => {
      if (!arr || arr.length < 2) return;
      c.beginPath();
      arr.forEach((v, i) => {
        const x = (i / (arr.length - 1)) * W;
        const y = H - (Math.min(100, v) / 100) * (H - 4) - 2;
        i ? c.lineTo(x, y) : c.moveTo(x, y);
      });
      if (fill) {
        c.lineTo(W, H);
        c.lineTo(0, H);
        c.closePath();
        c.fillStyle = fill;
        c.fill();
      } else {
        c.strokeStyle = color;
        c.lineWidth = 2.5;
        c.stroke();
      }
    };
    line(h.kantorCpu, null, 'rgba(34,211,238,.25)');
    line(h.mem, '#a78bfa');
    line(h.cpu, '#e2e8f0');
    line(h.kantorCpu, '#22d3ee');
    return cv;
  }

  function stageName(id) {
    const s = S.stages.find((x) => x.id === id);
    return s ? `${s.staff} (${s.name})` : id || '';
  }

  function renderServer() {
    const box = $('serverView');
    if (!box || S.tab !== 'server') return;
    const m = S.monitor;
    const parts = [];

    // --- keadaan server ---
    if (!m) {
      parts.push(el('div', { class: 'explain small', text: 'Mengukur keadaan server… (sampel pertama muncul dalam beberapa detik)' }));
    } else {
      const warnBox = m.warnings.length
        ? el('div', { class: 'list' }, m.warnings.map((w) => el('div', { class: `alert ${w.level}`, text: `${w.text}` })))
        : el('div', { class: 'alert ok', text: 'Semua normal. Kantor tidak sedang membebani server secara berlebihan.' });
      parts.push(
        el('section', { class: 'ceo-section' }, [
          el('h3', { text: 'Keadaan server' }),
          warnBox,
          el('div', { class: 'gauges' }, [
            gauge('CPU', m.cpu, `${m.cores} core · load ${m.load.join(' / ')}`),
            gauge('RAM', m.mem.pct, `${fmtGB(m.mem.used)} dari ${fmtGB(m.mem.total)}`),
            gauge('Swap', m.swap.pct, m.swap.total ? `${fmtGB(m.swap.used)} dari ${fmtGB(m.swap.total)}` : 'tidak ada swap'),
            gauge('Disk data', m.disk.pct, `${fmtGB(m.disk.used)} dari ${fmtGB(m.disk.total)}`),
          ]),
          historyChart(m.history),
          el('div', { class: 'legend muted small' }, [
            el('span', {}, [el('i', { class: 'lg', style: 'background:#e2e8f0' }), 'CPU total']),
            el('span', {}, [el('i', { class: 'lg', style: 'background:#22d3ee' }), 'CPU kantor']),
            el('span', {}, [el('i', { class: 'lg', style: 'background:#a78bfa' }), 'RAM']),
            el('span', { text: `· ${Math.round((m.history.t.length * m.intervalSec) / 60)} menit terakhir` }),
          ]),
          el('div', { class: 'muted small', text: `Server menyala ${fmtUp(m.uptimeSec)} · Kantor Digital berjalan ${fmtUp(m.serverUptimeSec)} · diperbarui tiap ${m.intervalSec} dtk` }),
        ]),
      );

      // --- kantor vs service lain ---
      const procRow = (p, mine) =>
        el('div', { class: 'proc' }, [
          el('span', { class: 'pname', text: `${p.name}${p.count > 1 ? ` ×${p.count}` : ''}` }),
          el('span', { class: `pcpu ${mine ? 'mine' : ''}`, text: `${p.cpu}%` }),
          el('span', { class: 'pmem', text: `${p.memMB} MB` }),
        ]);
      parts.push(
        el('section', { class: 'ceo-section' }, [
          el('h3', { text: 'Kantor vs service lain' }),
          el('p', { class: 'muted small', text: 'Biru = proses Kantor Digital (server, agen Claude, render, ffmpeg). Abu = semua proses lain di mesin ini. CPU dihitung sebagai % dari seluruh mesin.' }),
          splitBar('CPU', m.kantor.cpu, m.others.cpu, 100, (v) => `${Math.round(v)}%`),
          splitBar('RAM', m.kantor.memMB, m.others.memMB, m.mem.total / 1048576, (v) => (v >= 1024 ? `${(v / 1024).toFixed(1)} GB` : `${v} MB`)),
          el('h4', { text: `Proses kantor (${m.kantor.count})` }),
          el('div', { class: 'procs' }, [el('div', { class: 'proc head' }, [el('span', { text: 'Proses' }), el('span', { text: 'CPU' }), el('span', { text: 'RAM' })]), ...m.kantor.procs.map((p) => procRow(p, true))]),
          el('h4', { text: 'Proses lain teratas' }),
          el('div', { class: 'procs' }, [el('div', { class: 'proc head' }, [el('span', { text: 'Proses' }), el('span', { text: 'CPU' }), el('span', { text: 'RAM' })]), ...m.others.top.map((p) => procRow(p, false))]),
          m.services.length
            ? el('div', {}, [
                el('h4', { text: 'Service yang dipantau' }),
                el('div', { class: 'list' }, m.services.map((s) => el('div', { class: `alert ${s.state === 'active' ? 'ok' : 'bad'}`, text: `${s.name}: ${s.state}` }))),
              ])
            : el('p', { class: 'muted small' }, ['Ingin memantau service lain di VPS (mis. nginx, mysql)? Isi ', el('code', { text: 'MONITOR_SERVICES=nginx,mysql' }), ' di .env lalu restart.']),
        ]),
      );
    }

    // --- pemakaian Claude ---
    const u = S.usage || { total: {}, today: null, days: [] };
    const today = u.today || {};
    const tot = u.total || {};
    const card = (title, x) =>
      el('div', { class: 'ucard' }, [
        el('div', { class: 'muted small', text: title }),
        el('div', { class: 'big', text: `≈ $${(x.costUsd || 0).toFixed(2)}` }),
        el('div', { class: 'small', text: `${x.sessions || 0} sesi${x.errors ? ` · ${x.errors} gagal` : ''} · ${x.turns || 0} langkah` }),
        el('div', { class: 'muted small', title: `cache baca ${fmtTok(x.cacheReadTokens)} · tulis ${fmtTok(x.cacheWriteTokens)}`, text: `token masuk ${fmtTok(x.inputTokens)} · keluar ${fmtTok(x.outputTokens)}` }),
      ]);
    const now = Date.now();
    const active = [...S.jobs.values()].filter((j) => j.status === 'running');
    const activeRows = active.map((j) => {
      const st = S.stages[j.stageIndex] || {};
      const started = j.stages && j.stages[st.id] && j.stages[st.id].startedAt;
      return el('div', { class: 'item', onclick: () => openJob(j.id) }, [
        el('div', { class: 'item-head' }, [
          el('span', { class: 'dot', style: `background:${divOf(j.divisionId)?.color || '#64748b'}` }),
          el('span', { class: 'item-title', text: `${divOf(j.divisionId)?.name || '?'} · ${stageName(st.id)}` }),
          el('span', { class: 'pill running', text: started ? fmtDur(now - started) : '…' }),
        ]),
        el('div', { class: 'item-sub', text: j.title || j.topic || 'Ide baru' }),
        el('div', { class: 'item-sub', text: j.activity || '' }),
      ]);
    });
    if (S.assistant && S.assistant.busy) {
      activeRows.push(el('div', { class: 'item', onclick: () => switchTab('assistant') }, [el('div', { class: 'item-head' }, [el('span', { class: 'dot', style: 'background:#7c3aed' }), el('span', { class: 'item-title', text: 'Asisten CEO' }), el('span', { class: 'pill running', text: 'menjawab' })]), el('div', { class: 'item-sub', text: S.assistant.activity || '' })]));
    }
    let loginNote = null;
    if (u.credentialExpiresAt) {
      const days = Math.floor((new Date(u.credentialExpiresAt).getTime() - now) / 86400000);
      loginNote = el('div', { class: `alert ${days <= 2 ? 'bad' : days <= 5 ? 'warn' : 'ok'}`, text: `Login Claude Code berakhir ${fmtTime(u.credentialExpiresAt)} (${days < 0 ? 'sudah lewat' : `${days} hari lagi`}). Perpanjang dengan "claude auth login" atau pakai "claude setup-token".` });
    }
    const maxDay = Math.max(0.01, ...u.days.map((d) => d.costUsd || 0));
    const dayRows = u.days.slice(-7).reverse().map((d) =>
      el('div', { class: 'dayrow' }, [
        el('span', { text: new Date(d.day + 'T00:00').toLocaleDateString('id-ID', { weekday: 'short', day: '2-digit', month: 'short' }) }),
        el('div', { class: 'bar' }, [el('div', { style: `width:${((d.costUsd || 0) / maxDay) * 100}%;background:#8b5cf6` })]),
        el('span', { class: 'small', text: `${d.sessions} sesi · ≈ $${(d.costUsd || 0).toFixed(2)}` }),
      ]),
    );
    const sessRows = [...S.sessions].reverse().slice(0, 40).map((s) => {
      const who = s.kind === 'assistant' ? 'Asisten CEO' : `${divOf(s.divisionId)?.name || 'Divisi terhapus'} · ${stageName(s.stage)}`;
      return el('div', { class: `sess ${s.ok ? '' : 'fail'}`, title: s.error || '', onclick: s.jobId && S.jobs.has(s.jobId) ? () => openJob(s.jobId) : null }, [
        el('div', { class: 'sess-top' }, [
          el('span', { class: 'item-title', title: who, text: who }),
          el('b', { class: 'sess-cost', text: `≈ $${(s.costUsd || 0).toFixed(3)}` }),
        ]),
        s.title ? el('div', { class: 'item-sub one', title: s.title, text: s.title }) : null,
        el('div', { class: 'item-sub one', title: `cache baca ${fmtTok(s.cacheReadTokens)} · tulis ${fmtTok(s.cacheWriteTokens)}`, text: `${fmtTime(s.endedAt)} · ${fmtDur(s.durationMs)} · ${s.turns || 0} langkah · masuk ${fmtTok(s.inputTokens)} / keluar ${fmtTok(s.outputTokens)}${s.ok ? '' : ' · gagal'}` }),
      ]);
    });
    parts.push(
      el('section', { class: 'ceo-section' }, [
        el('h3', { text: 'Pemakaian Claude' }),
        el('p', { class: 'muted small', text: 'Setiap tahap staf dan setiap pertanyaan ke asisten adalah satu sesi Claude Code. Angka "≈ $" adalah estimasi dari Claude Code (harga API), bukan tagihan langganan, tapi berguna untuk melihat sesi mana yang paling berat.' }),
        loginNote,
        el('div', { class: 'ucards' }, [card('Hari ini', today), card('Total tercatat', tot)]),
        el('h4', { text: `Sesi aktif (${activeRows.length})` }),
        activeRows.length ? el('div', { class: 'list' }, activeRows) : el('div', { class: 'muted small', text: 'Tidak ada sesi yang sedang berjalan.' }),
        dayRows.length ? el('h4', { text: '7 hari terakhir' }) : null,
        dayRows.length ? el('div', { class: 'list' }, dayRows) : null,
        el('h4', { text: 'Sesi terakhir' }),
        sessRows.length ? el('div', { class: 'list' }, sessRows) : el('div', { class: 'muted small', text: 'Belum ada sesi yang tercatat. Data muncul setelah tahap pertama selesai.' }),
      ]),
    );

    const scroll = box.parentElement.scrollTop;
    box.replaceChildren(...parts.filter(Boolean));
    box.parentElement.scrollTop = scroll;
  }
  // Perbarui waktu sesi aktif tiap detik saat tab Server terbuka.
  setInterval(() => {
    if (S.tab === 'server' && [...S.jobs.values()].some((j) => j.status === 'running')) renderServer();
  }, 2000);

  // Kembali dari halaman login Google/Meta: buka tab Sosmed divisi itu dan tampilkan hasilnya.
  let oauthHandled = false;
  function handleOauthReturn() {
    if (oauthHandled) return;
    oauthHandled = true;
    const q = new URLSearchParams(location.search);
    if (!q.get('sosmed') && location.hash !== '#sosmed') return;
    const divId = q.get('division');
    const status = q.get('sosmed');
    const tail = status === 'connected' && divOf(divId) ? (n => (n ? ` ${n} video yang sudah ada belum diterbitkan ke ${pInfo(q.get('platform')).name}. Lihat di tab Antrean.` : ''))(extendCandidates(divOf(divId), q.get('platform')).length) : '';
    const acc = divOf(divId) && ((divOf(divId).social || {}).accounts || {})[q.get('platform')];
    const msg = status === 'connected' && acc && acc.choose ? `Login ${pInfo(q.get('platform')).name} berhasil. Pilih Halaman untuk divisi ini.` : status === 'connected' ? `Akun ${pInfo(q.get('platform')).name} terhubung.${tail}` : status === 'error' ? `Gagal menghubungkan akun: ${q.get('msg') || 'tidak diketahui'}` : '';
    history.replaceState(null, '', '/');
    openSocial(divOf(divId) ? divId : null, { view: status ? 'settings' : 'queue', msg });
  }

  // ---------- mulai ----------
  api('/api/me')
    .then(() => connect())
    .catch(() => {});
})();
