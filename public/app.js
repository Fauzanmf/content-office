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
  const STATUS_LABEL = { queued: 'Antre', running: 'Dikerjakan', done: 'Selesai', error: 'Gagal', cancelled: 'Dibatalkan' };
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
        office.setData(S.divisions, jobsSorted(), true, S.rules);
        renderAll();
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
      ].filter(Boolean),
    );
  }

  // ---------- tab ----------
  function switchTab(name) {
    if (name !== 'staff' && S.staff) {
      S.staff = null;
      office.selectStaff(null);
    }
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${name}`));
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
      !['queued', 'running'].includes(job.status)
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

  // Perbarui durasi tahap yang berjalan tiap detik.
  setInterval(() => {
    const j = S.selectedJob && S.jobs.get(S.selectedJob);
    const tl = $('jobDetail').querySelector('.timeline');
    if (j && j.status === 'running' && tl) tl.replaceWith(buildTimeline(j));
  }, 1000);

  // ---------- mulai ----------
  api('/api/me')
    .then(() => connect())
    .catch(() => {});
})();
