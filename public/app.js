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
    tab: 'command',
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
    onSelectJob: (id) => openJob(id),
    onSelectDivision: (id) => {
      $('cmdDivision').value = id;
      switchTab('command');
      office.focusDivision(id);
    },
    onSelectStaff: (divisionId, stage) => openStaff(divisionId, stage),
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
        S.divisions = st.divisions;
        S.rules = st.rules || [];
        S.jobs = new Map(st.jobs.map((j) => [j.id, j]));
        S.settings = st.settings;
        S.modelChoices = st.modelChoices || [];
        S.archiveEnabled = !!st.archiveEnabled;
        S.defaultModels = st.defaultModels || {};
        S.usage = st.usage;
        S.sessions = st.sessions || [];
        S.monitor = st.monitor;
        S.assistant = st.assistant || S.assistant;
        office.setSettings(S.settings);
        office.setUsage(S.usage);
        office.setMonitor(S.monitor);
        office.setAssistant(S.assistant);
        office.setData(S.divisions, jobsSorted(), true, S.rules);
        renderAll();
        renderCompany(true);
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
      } else if (msg.type === 'memo') {
        office.memo(msg.memo);
      } else if (msg.type === 'rules') {
        S.rules = msg.rules;
        scheduleRender();
      } else if (msg.type === 'divisionDeleted') {
        S.divisions = S.divisions.filter((d) => d.id !== msg.id);
        scheduleRender();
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
      renderStats();
      renderRules();
      renderDivisionSelects();
      renderDivisionList();
      renderJobList();
      if (S.selectedJob && (changedJobs.has(S.selectedJob) || !changedJobs.size)) renderJobDetail();
      if (S.staff) renderStaff();
      changedJobs = new Set();
    });
  }

  function renderAll() {
    renderMode();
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
      b.textContent = '✕ Claude Code tidak ditemukan';
      b.className = 'badge bad';
      banner.textContent = 'Claude Code belum terpasang atau belum login di server. Pekerjaan akan gagal sampai ini diperbaiki (lihat README).';
      banner.classList.remove('hidden');
    }
  }

  function renderStats() {
    const all = [...S.jobs.values()];
    const c = (s) => all.filter((j) => j.status === s).length;
    const cost = all.reduce((a, j) => a + (j.costUsd || 0), 0);
    const box = $('stats');
    box.replaceChildren(
      ...[
      el('span', { text: `🏷️ ${S.divisions.length} divisi` }),
      el('span', { text: `⚙️ ${c('running')} jalan` }),
      el('span', { text: `⏳ ${c('queued')} antre` }),
      el('span', { text: `✔ ${c('done')} selesai` }),
      cost ? el('span', { title: 'Estimasi biaya dari Claude Code', text: `≈ $${cost.toFixed(2)}` }) : null,
      S.monitor
        ? el('span', {
            class: `srv-mini ${S.monitor.warnings.some((w) => w.level === 'bad') ? 'bad' : S.monitor.warnings.length ? 'warn' : ''}`,
            title: 'Keadaan server · klik untuk membuka Ruang Server',
            style: 'cursor:pointer',
            onclick: () => (switchTab('server'), office.focusServer()),
            text: `🖥️ CPU ${Math.round(S.monitor.cpu)}% · RAM ${Math.round(S.monitor.mem.pct)}%${S.monitor.warnings.length ? ` · ⚠️ ${S.monitor.warnings.length}` : ''}`,
          })
        : null,
      ].filter(Boolean),
    );
    const dot = $('serverDot');
    const w = S.monitor ? S.monitor.warnings : [];
    dot.classList.toggle('hidden', !w.length);
    dot.classList.toggle('bad', w.some((x) => x.level === 'bad'));
  }

  // ---------- tab ----------
  function switchTab(name) {
    if (name !== 'staff' && S.staff) {
      S.staff = null;
      office.selectStaff(null);
    }
    S.tab = name;
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${name}`));
    if (name === 'server') renderServer();
    if (name === 'assistant') renderAssistant(true);
  }
  document.querySelectorAll('.tab').forEach((t) => (t.onclick = () => switchTab(t.dataset.tab)));

  // ---------- perintah ----------
  function renderDivisionSelects() {
    for (const [id, emptyLabel] of [['cmdDivision', null], ['jobFilter', 'Semua divisi'], ['ruleScope', '🌐 Semua niche']]) {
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
      msg.textContent = `✔ ${r.jobs.length} pekerjaan masuk ke kotak masuk divisi ${divOf(divisionId)?.name || ''}.`;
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
    $('staffNoteTitle').textContent = `📌 Arahan tetap untuk ${st.staff}`;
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
    const jobs = jobsSorted().filter((j) => j.divisionId === divisionId && j.status !== 'cancelled');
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
    const label = { now: '⚙️ sedang di tahap ini', waiting: '⏳ menunggu di meja ini', before: '⏩ belum sampai sini', after: '✔ sudah lewat tahap ini', none: '' };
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
          el('span', { text: `📨 ${x.text}` }),
          el('button', { class: 'btn ghost', text: 'Hapus', onclick: () => api(`/api/jobs/${job.id}/directives/${x.id}`, { method: 'DELETE' }).catch((e) => alert(e.message)) }),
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
      $('staffMsg').textContent = redo ? `🔁 ${st.staff} mulai mengerjakan ulang.` : `📨 Arahan dititipkan ke ${st.staff}.`;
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
      $('staffNoteMsg').textContent = $('staffNote').value.trim() ? '📌 Arahan tetap disimpan.' : 'Arahan tetap dikosongkan.';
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
        const scope = r.scope === 'all' ? '🌐 Semua niche' : `🏷️ Hanya ${divOf(r.scope)?.name || '(divisi terhapus)'}`;
        return el('div', { class: `rule ${r.type}${r.active === false ? ' off' : ''}` }, [
          el('span', { text: r.type === 'do' ? '✅' : '⛔' }),
          el('div', { class: 'rtext' }, [r.text, el('span', { class: 'rscope', text: `${scope}${r.active === false ? ' · nonaktif' : ''}` })]),
          el('button', {
            class: 'btn ghost',
            title: r.active === false ? 'Aktifkan' : 'Nonaktifkan sementara',
            text: r.active === false ? 'Aktifkan' : 'Jeda',
            onclick: () => api(`/api/rules/${r.id}`, { method: 'PUT', body: { active: r.active === false } }).catch((e) => alert(e.message)),
          }),
          el('button', {
            class: 'btn danger',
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
    const all = [...S.jobs.values()];
    box.replaceChildren(
      ...S.divisions.map((d) => {
        const js = all.filter((j) => j.divisionId === d.id);
        const act = js.filter((j) => ['queued', 'running'].includes(j.status)).length;
        return el('div', { class: 'item', onclick: () => office.focusDivision(d.id) }, [
          el('div', { class: 'item-head' }, [el('span', { class: 'dot', style: `background:${d.color}` }), el('span', { class: 'item-title', text: d.name }), el('span', { class: 'pill', text: `${d.format} · ${d.duration}s` })]),
          el('div', { class: 'item-sub', text: d.niche }),
          el('div', { class: 'item-sub', text: `${act} aktif · ${js.filter((j) => j.status === 'done').length} selesai${d.style ? ` · gaya: ${d.style}` : ''}${d.channel ? ` · ${d.channel}` : ''}` }),
          el('div', { class: 'item-actions' }, [
            el('button', { class: 'btn small', text: '▶ Perintah', onclick: (e) => (e.stopPropagation(), ($('cmdDivision').value = d.id), switchTab('command')) }),
            el('button', { class: 'btn small ghost', text: 'Edit', onclick: (e) => (e.stopPropagation(), openDivisionForm(d)) }),
            el('button', {
              class: 'btn small danger',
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
  function openDivisionForm(d) {
    S.editingDivision = d ? d.id : null;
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
    $('divisionForm').classList.add('hidden');
    $('newDivisionBtn').classList.remove('hidden');
  }
  $('newDivisionBtn').onclick = () => openDivisionForm(null);
  $('divCancel').onclick = closeDivisionForm;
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
    try {
      if (S.editingDivision) await api(`/api/divisions/${S.editingDivision}`, { method: 'PUT', body });
      else {
        const d = await api('/api/divisions', { method: 'POST', body });
        $('cmdDivision').value = d.id;
      }
      closeDivisionForm();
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

  function renderJobList() {
    const box = $('jobList');
    if (S.selectedJob) return;
    const fDiv = $('jobFilter').value;
    const fSt = $('jobStatusFilter').value;
    const list = jobsSorted().filter(
      (j) =>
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
          el('div', { class: 'item-sub', text: `${d?.name || 'Divisi terhapus'} · ${fmtTime(j.createdAt)}` }),
          el('div', { class: 'item-sub', text: j.activity || '' }),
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
        const icon = { done: '✅', running: '⚙️', error: '❌', pending: '⬜' }[st.status] || '⬜';
        const dur = st.startedAt ? fmtDur((st.endedAt || Date.now()) - st.startedAt) : '';
        return el('div', { class: 'tl' }, [el('span', { text: icon }), el('span', { class: 'name', text: `${s.name} — ${s.staff}` }), el('span', { class: 'muted small', text: dur })]);
      }),
    );
  }

  function directivesSummary(job) {
    const items = [];
    S.stages.forEach((s, si) => {
      for (const d of (job.directives && job.directives[s.id]) || []) {
        items.push(el('div', { class: 'directive', style: 'cursor:pointer', title: `Buka dialog ${s.staff}`, onclick: () => openStaff(job.divisionId, si) }, [el('span', { text: `📨 ${s.staff}: ${d.text}` })]));
      }
    });
    if (!items.length && !job.revisions) return null;
    return el('div', { class: 'list' }, [
      el('h4', { style: 'margin:4px 0 0', text: `Arahan CEO${job.revisions ? ` · ${job.revisions} kali revisi` : ''}` }),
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

    const actions = el('div', { class: 'row end' }, [
      ['queued', 'running'].includes(job.status)
        ? el('button', { class: 'btn small danger', text: '■ Batalkan', onclick: () => api(`/api/jobs/${job.id}/cancel`, { method: 'POST', body: {} }).catch((e) => alert(e.message)) })
        : null,
      ['error', 'cancelled'].includes(job.status)
        ? el('button', { class: 'btn small primary', text: '↻ Ulangi', onclick: () => api(`/api/jobs/${job.id}/retry`, { method: 'POST', body: {} }).catch((e) => alert(e.message)) })
        : null,
      ...archiveButtons(job),
      !['queued', 'running', 'restoring'].includes(job.status)
        ? el('button', {
            class: 'btn small ghost',
            text: 'Hapus dari daftar',
            onclick: async () => {
              if (!confirm('Hapus pekerjaan ini dari daftar? File di server tidak ikut terhapus.')) return;
              await api(`/api/jobs/${job.id}`, { method: 'DELETE' }).catch((e) => alert(e.message));
            },
          })
        : null,
    ]);

    const files = el(
      'div',
      { class: 'files' },
      (job.files || []).length
        ? job.files.map((f) =>
            el('div', { class: 'file' }, [
              el('span', { class: 'fname', text: `📄 ${f.name}` }),
              el('span', { class: 'muted small', text: fmtSize(f.size) }),
              /\.(md|txt|json|srt|vtt)$/i.test(f.name) ? el('button', { class: 'btn small ghost', text: 'Lihat', onclick: () => viewFile(job, f.name) }) : null,
              el('a', { class: 'btn small ghost', href: `/api/jobs/${job.id}/files/${encodeURIComponent(f.name)}?download=1`, text: 'Unduh' }),
            ]),
          )
        : [el('div', { class: 'muted small', text: 'Belum ada file.' })],
    );

    const log = el('div', { class: 'log' }, (job.log || []).map((l) => `${new Date(l.t).toLocaleTimeString('id-ID')}  ${l.text}\n`).join(''));

    box.replaceChildren(
      el('div', { class: 'detail' }, [
        el('div', { class: 'row' }, [el('button', { class: 'btn small ghost', style: 'flex:0 0 auto', text: '← Kembali', onclick: closeJob }), el('span', {})]),
        el('div', { class: 'item-head' }, [
          el('span', { class: 'dot', style: `background:${d?.color || '#64748b'}` }),
          el('h3', { class: 'item-title', text: job.title || job.topic || 'Ide baru (sedang dipikirkan)' }),
          el('span', { class: `pill ${job.status}`, text: STATUS_LABEL[job.status] || job.status }),
        ]),
        el('div', { class: 'muted small', text: `${d?.name || 'Divisi terhapus'} · dibuat ${fmtTime(job.createdAt)}${job.topic ? ` · arahan: ${job.topic}` : ''}${job.costUsd ? ` · ≈ $${job.costUsd.toFixed(2)}` : ''}` }),
        job.qc ? el('div', { class: `pill ${job.qc === 'siap' ? 'done' : 'error'}`, style: 'align-self:flex-start', text: job.qc === 'siap' ? 'QC: siap diunggah' : 'QC: perlu perbaikan' }) : null,
        el('div', { class: 'activity', text: job.error ? `❗ ${job.error}` : job.activity || '' }),
        archiveInfo(job),
        actions,
        video,
        timeline,
        directivesSummary(job),
        el('h4', { style: 'margin:4px 0 0', text: 'File hasil' }),
        files,
        el('div', { class: 'row' }, [el('h4', { style: 'margin:4px 0 0', text: 'Log aktivitas' }), el('a', { class: 'btn small ghost', style: 'flex:0 0 auto', href: `/api/jobs/${job.id}/log`, target: '_blank', rel: 'noopener', text: 'Log lengkap' })]),
        log,
      ]),
    );
    log.scrollTop = keepBottom ? log.scrollHeight : prevScroll;
  }

  // ---------- arsip Telegram ----------
  function archiveInfo(job) {
    const a = job.archive;
    if (!a) return S.archiveEnabled && job.status === 'done' && job.qc === 'perbaikan' ? el('div', { class: 'muted small', text: '📦 Belum diarsipkan (QC minta perbaikan). Arsipkan manual jika sudah final.' }) : null;
    const label = {
      queued: '📦 Menunggu giliran diarsipkan ke Telegram…',
      uploading: `📦 Mengunggah arsip ke Telegram${a.progress ? ` (${a.progress})` : ''}…`,
      done: a.pruned
        ? `📦 Diarsipkan di Telegram (${a.parts} part, ${fmtSize(a.size)}). File kerja ${fmtSize(a.freedBytes || 0)} dihapus dari server; otomatis diambil lagi saat revisi.`
        : `📦 Diarsipkan di Telegram (${a.parts} part). File kerja sedang ada di server${a.progress ? ` (${a.progress})` : ''}.`,
      superseded: '📦 Arsip versi lama ada di Telegram; versi revisi akan diarsipkan setelah selesai.',
      error: `⚠️ Arsip gagal: ${a.error || 'tidak diketahui'} — file kerja tetap aman di server.`,
    }[a.status];
    return el('div', { class: `muted small archive ${a.status}` }, [
      el('span', { text: label || `📦 ${a.status}` }),
      a.link ? el('a', { href: a.link, target: '_blank', rel: 'noopener', text: ' Buka di Telegram ↗' }) : null,
    ]);
  }
  function archiveButtons(job) {
    if (!S.archiveEnabled || job.status !== 'done') return [];
    const a = job.archive;
    const post = (action) => () => api(`/api/jobs/${job.id}/${action}`, { method: 'POST', body: {} }).catch((e) => alert(e.message));
    if (a && a.pruned) return [el('button', { class: 'btn small ghost', text: '📥 Pulihkan file kerja', onclick: post('restore') })];
    if (!a || ['error', 'superseded'].includes(a.status) || (a.status === 'done' && !a.pruned)) {
      return [el('button', { class: 'btn small ghost', text: a && a.status === 'error' ? '📦 Arsipkan ulang' : '📦 Arsipkan sekarang', onclick: post('archive') })];
    }
    return [];
  }

  // Perbarui durasi tahap yang berjalan tiap detik.
  setInterval(() => {
    const j = S.selectedJob && S.jobs.get(S.selectedJob);
    const tl = $('jobDetail').querySelector('.timeline');
    if (j && j.status === 'running' && tl) tl.replaceWith(buildTimeline(j));
  }, 1000);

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
      $('modelMsg').textContent = '✔ Model disimpan. Berlaku untuk sesi berikutnya.';
    } catch (err) {
      $('modelMsg').textContent = `Gagal: ${err.message}`;
    }
  };
  $('companyForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/settings', { method: 'PUT', body: { company: { name: $('coName').value, tagline: $('coTagline').value, color: $('coColor').value } } });
      $('coMsg').textContent = '✔ Papan reklame diperbarui.';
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
        ? el('div', { class: 'list' }, m.warnings.map((w) => el('div', { class: `alert ${w.level}`, text: `⚠️ ${w.text}` })))
        : el('div', { class: 'alert ok', text: '✅ Semua normal. Kantor tidak sedang membebani server secara berlebihan.' });
      parts.push(
        el('section', { class: 'ceo-section' }, [
          el('h3', { text: '🖥️ Keadaan server' }),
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
          el('h3', { text: '⚖️ Kantor vs service lain' }),
          el('p', { class: 'muted small', text: 'Biru = proses Kantor Digital (server, agen Claude, render, ffmpeg). Abu = semua proses lain di mesin ini. CPU dihitung sebagai % dari seluruh mesin.' }),
          splitBar('CPU', m.kantor.cpu, m.others.cpu, 100, (v) => `${Math.round(v)}%`),
          splitBar('RAM', m.kantor.memMB, m.others.memMB, m.mem.total / 1048576, (v) => (v >= 1024 ? `${(v / 1024).toFixed(1)} GB` : `${v} MB`)),
          el('h4', { text: `🏢 Proses kantor (${m.kantor.count})` }),
          el('div', { class: 'procs' }, [el('div', { class: 'proc head' }, [el('span', { text: 'Proses' }), el('span', { text: 'CPU' }), el('span', { text: 'RAM' })]), ...m.kantor.procs.map((p) => procRow(p, true))]),
          el('h4', { text: '🧩 Proses lain teratas' }),
          el('div', { class: 'procs' }, [el('div', { class: 'proc head' }, [el('span', { text: 'Proses' }), el('span', { text: 'CPU' }), el('span', { text: 'RAM' })]), ...m.others.top.map((p) => procRow(p, false))]),
          m.services.length
            ? el('div', {}, [
                el('h4', { text: '🔌 Service yang dipantau' }),
                el('div', { class: 'list' }, m.services.map((s) => el('div', { class: `alert ${s.state === 'active' ? 'ok' : 'bad'}`, text: `${s.state === 'active' ? '🟢' : '🔴'} ${s.name}: ${s.state}` }))),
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
        el('div', { class: 'muted small', text: `masuk ${fmtTok(x.inputTokens)} · keluar ${fmtTok(x.outputTokens)}` }),
        el('div', { class: 'muted small', text: `cache baca ${fmtTok(x.cacheReadTokens)} · tulis ${fmtTok(x.cacheWriteTokens)}` }),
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
      activeRows.push(el('div', { class: 'item', onclick: () => switchTab('assistant') }, [el('div', { class: 'item-head' }, [el('span', { class: 'dot', style: 'background:#7c3aed' }), el('span', { class: 'item-title', text: '🤖 Asisten CEO' }), el('span', { class: 'pill running', text: 'menjawab' })]), el('div', { class: 'item-sub', text: S.assistant.activity || '' })]));
    }
    let loginNote = null;
    if (u.credentialExpiresAt) {
      const days = Math.floor((new Date(u.credentialExpiresAt).getTime() - now) / 86400000);
      loginNote = el('div', { class: `alert ${days <= 2 ? 'bad' : days <= 5 ? 'warn' : 'ok'}`, text: `🔑 Login Claude Code berakhir ${fmtTime(u.credentialExpiresAt)} (${days < 0 ? 'sudah lewat' : `${days} hari lagi`}). Perpanjang dengan "claude auth login" atau pakai "claude setup-token".` });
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
      const who = s.kind === 'assistant' ? '🤖 Asisten' : `${divOf(s.divisionId)?.name || 'Divisi terhapus'} · ${stageName(s.stage)}`;
      return el('div', { class: `sess ${s.ok ? '' : 'fail'}`, title: s.error || '', onclick: s.jobId && S.jobs.has(s.jobId) ? () => openJob(s.jobId) : null }, [
        el('div', { class: 'item-head' }, [
          el('span', { class: 'item-title', text: who }),
          el('b', { text: `≈ $${(s.costUsd || 0).toFixed(3)}` }),
        ]),
        el('div', { class: 'item-sub', text: `${s.title || ''}` }),
        el('div', { class: 'item-sub', text: `${fmtTime(s.endedAt)} · ${fmtDur(s.durationMs)} · ${s.turns || 0} langkah · ${s.model || ''}${s.ok ? '' : ' · ❌ gagal'}` }),
        el('div', { class: 'item-sub', text: `token masuk ${fmtTok(s.inputTokens)} · keluar ${fmtTok(s.outputTokens)} · cache baca ${fmtTok(s.cacheReadTokens)} · tulis ${fmtTok(s.cacheWriteTokens)}` }),
      ]);
    });
    parts.push(
      el('section', { class: 'ceo-section' }, [
        el('h3', { text: '🤖 Pemakaian Claude' }),
        el('p', { class: 'muted small', text: 'Setiap tahap staf dan setiap pertanyaan ke asisten adalah satu sesi Claude Code. Angka "≈ $" adalah estimasi dari Claude Code (harga API), bukan tagihan langganan, tapi berguna untuk melihat sesi mana yang paling berat.' }),
        loginNote,
        el('div', { class: 'ucards' }, [card('Hari ini', today), card('Total tercatat', tot)]),
        el('h4', { text: `⚡ Sesi aktif (${activeRows.length})` }),
        activeRows.length ? el('div', { class: 'list' }, activeRows) : el('div', { class: 'muted small', text: 'Tidak ada sesi yang sedang berjalan.' }),
        dayRows.length ? el('h4', { text: '📅 7 hari terakhir' }) : null,
        dayRows.length ? el('div', { class: 'list' }, dayRows) : null,
        el('h4', { text: '🧾 Sesi terakhir' }),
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

  // ---------- mulai ----------
  api('/api/me')
    .then(() => connect())
    .catch(() => {});
})();
