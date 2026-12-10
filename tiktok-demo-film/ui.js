// State -> HTML for the redrawn product UI. Labels are the product's real Indonesian labels.
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const A = (k) => `data-a="${k}"`;
const LOCK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const CHEV = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>';
const PLAY = '<svg width="34" height="34" viewBox="0 0 24 24" fill="#94a3b8"><path d="M7 5l12 7-12 7z"/></svg>';
const TABS = [
  ['Perintah', '<path d="M5 4l14 8-14 8z"/>'],
  ['Kerja', '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'],
  ['Sosmed', '<path d="M4 12l16-8-6 16-3-7z"/>'],
  ['Rak', '<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 12h18M10 7.5l3 1.5-3 1.5zM10 15.5l3 1.5-3 1.5z"/>'],
  ['Asisten', '<path d="M5 5h14v10H9l-4 4z"/>'],
  ['Server', '<rect x="4" y="4" width="16" height="6" rx="1"/><rect x="4" y="14" width="16" height="6" rx="1"/><path d="M8 7h.01M8 17h.01"/>'],
  ['CEO', '<rect x="4" y="8" width="16" height="12" rx="1"/><path d="M9 8V5h6v3M4 13h16"/>'],
];
const fmt = (n) => (n >= 1000 ? (n / 1000).toFixed(1).replace('.', ',') + ' rb' : String(Math.round(n)));

function spark(h, k) {
  const n = Math.max(2, Math.round(h.length * k)), pts = h.slice(0, n), mx = Math.max(...h);
  const p = pts.map((v, i) => `${(i / (h.length - 1)) * 300},${50 - (v / mx) * 44}`).join(' ');
  return `<svg width="300" height="54" viewBox="0 0 300 54" style="margin-top:10px"><polyline points="${p}" fill="none" stroke="#6366f1" stroke-width="3" stroke-linejoin="round"/></svg>`;
}
const HIST = [2, 3, 3, 5, 6, 6, 8, 9, 9, 10, 11, 12];

function dropdown(which, S) {
  if (!S.menu || S.menu.which !== which) return '';
  const opts = which === 'mode' ? ['Kirim ke draf', 'Langsung tayang'] : ['Hanya saya', 'Pengikut', 'Teman (saling mengikuti)', 'Semua orang'];
  return `<div class="menu">${opts.map((o, i) => `<div ${A('opt' + i)} class="${S.menu.hov === i ? 'hov' : ''}">${esc(o)}</div>`).join('')}</div>`;
}

function acc(S) {
  const c = S.connected;
  return `<div class="card" ${A('ttcard')}>
    <div class="t">TikTok</div>
    <div class="stline" ${A('status')}><span class="${c ? 'ok' : 'muted'}">${c ? 'Terhubung: Studio Kuliner' : 'Belum terhubung'}</span></div>
    <div class="muted small" style="margin-top:8px">${c ? 'Sejak 09/12/2026 14.05 · upload hari ini: ' + (S.uploads || 0) + ' (hari UTC; batas harian ditentukan TikTok)' : 'Klik Hubungkan lalu login ke akun TikTok milik divisi ini dan setujui izin yang diminta (profil dasar, posting, kirim ke draf, daftar video).'}</div>
    <div class="btnrow">${c ? `<span class="btn danger ${S.press === 'disc' ? 'pressed' : ''}" ${A('btndisc')}>Putuskan</span>` : `<span class="btn primary ${S.press === 'conn' ? 'pressed' : ''}" ${A('btnconn')}>Hubungkan</span>`}</div>
  </div>`;
}

function uploads(S) {
  const direct = S.mode === 'direct';
  const visTxt = { SELF_ONLY: 'Hanya saya' }[S.vis] || 'Hanya saya';
  return `<div ${A('secB')}>
    <h4>Unggahan TikTok</h4>
    <span class="lab">Cara posting</span>
    <div class="sel ${S.menu && S.menu.which === 'mode' ? 'focus' : ''}" ${A('selmode')}><span>${direct ? 'Langsung tayang' : 'Kirim ke draf'}</span>${CHEV}${dropdown('mode', S)}</div>
    <div class="help">Kirim ke draf: video masuk kotak masuk aplikasi TikTok dan pemilik akun yang menayangkannya. Caption tidak ikut terkirim (API TikTok tidak menerimanya); salin dari detail video. Langsung tayang: video tayang otomatis dengan caption dari kantor.</div>
    <span class="lab">Privasi saat langsung tayang</span>
    <div class="sel ${direct ? '' : 'off'} ${S.menu && S.menu.which === 'vis' ? 'focus' : ''}" ${A('selvis')}><span>${visTxt}</span>${CHEV}${dropdown('vis', S)}</div>
    <div class="help">Sebelum aplikasi TikTok lolos audit, hanya "Hanya saya" yang diterima, dan akun tujuan harus privat. Pilihan yang tidak tersedia untuk akun jatuh ke "Hanya saya".</div>
  </div>`;
}

function vcard(S) {
  const v = S.vid; if (!v) return '';
  const pillCls = { 'menunggu giliran': 'queued', mengunggah: 'running', tayang: 'done', 'terkirim ke draf': 'done' }[v.pill] || '';
  const bar = v.prog != null && v.pill === 'mengunggah' ? `<div class="bar" ${A('bar')}><div class="fill" style="width:${Math.round(v.prog * 100)}%"></div></div>` : '';
  const note = v.note ? `<div class="muted small" style="margin-top:10px">${esc(v.note)}</div>` : '';
  const facts = v.stats ? `<div class="facts" ${A('facts')}><span><b>${fmt(v.stats.views)}</b> views</span><span><b>${fmt(v.stats.likes)}</b> suka</span><span><b>${Math.round(v.stats.comments)}</b> komentar</span></div>${spark(HIST, v.stats.k)}` : '';
  return `<h4>Antrean</h4>
  <div class="card" ${A('vcard')}>
    <div class="vtop"><div class="thumb">${PLAY}</div><div><div class="t" style="font-size:22px;font-weight:700">${esc(v.title)}${v.stats ? '<span class="tag">sample data</span>' : ''}</div><div class="muted small">final.mp4</div></div></div>
    <div class="ptarget" ${A('ptarget')}><div class="ih"><b>TikTok</b><span class="pill ${pillCls}" ${A('pill')}>${esc(v.pill)}</span></div>${bar}${note}${facts}</div>
  </div>`;
}

function modal(S) {
  return `<div class="modal"><div class="mh"><h3 ${A('title')}>Manajer Sosmed · Studio Kuliner</h3><span class="x">×</span></div>
    <div class="mb"><div class="mc" style="transform:translateY(${-Math.round(S.scroll)}px)">${acc(S)}${uploads(S)}${vcard(S)}</div></div></div>`;
}

function office() {
  return `<div class="canvas"><div class="room" style="left:140px;top:90px;width:380px;height:250px"></div><span class="rl" style="left:170px;top:120px">Brainstorm</span>
  <div class="room" style="left:660px;top:420px;width:440px;height:280px"></div><span class="rl" style="left:700px;top:450px">QC</span>
  <div class="room" style="left:1120px;top:110px;width:380px;height:230px"></div><span class="rl" style="left:1150px;top:140px">Catatan</span><div class="veil"></div></div>`;
}

function authPage(S) {
  const P = [['user.info.basic', 'Read your profile info (avatar, display name)'], ['video.upload', 'Share content to your account as a draft'], ['video.publish', 'Post content to your TikTok account'], ['video.list', 'Read your videos on TikTok']];
  return `<div class="tt"><div class="ttc"><h2 ${A('authtitle')}>Kantor Digital wants to access your TikTok account</h2><div class="sub">Signed in as @studiokuliner</div><div style="height:16px"></div>
    ${P.map(([c, d], i) => `<div class="perm ${S.perms > i ? 'on' : ''}" ${A('perm' + i)}><div class="cb">${S.perms > i ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>' : ''}</div><div><code>${c}</code><span>${d}</span></div></div>`).join('')}
    <div class="ttb"><span>Cancel</span><span class="go ${S.authPress ? 'pressed' : ''}" ${A('btnauth')}>Authorize</span></div></div></div>`;
}

function phone(S) {
  const p = S.phone; if (!p) return '';
  return `<div class="phone" ${A('phone')} style="left:${p.x}px;top:150px"><div class="hd">Drafts</div>
    <div class="it"><div class="th">${PLAY}</div><div class="tx">Resep Soto Ayam<small>From Kantor Digital, 1 draft</small><span class="pb ${p.pressed ? 'pressed' : ''}" ${A('phonebtn')}>${p.posted ? 'Posted' : 'Post'}</span></div></div>
    ${p.posted ? '<div class="ok3">Posted by the creator in TikTok.</div>' : '<div class="ok3" style="color:#9ca3af">The creator reviews the draft, then posts.</div>'}</div>`;
}

export function desk(S) {
  let body;
  if (S.page === 'auth') body = authPage(S);
  else if (S.page === 'cb') body = `<div class="cbp"><div class="cbc">Menghubungkan akun TikTok...</div></div>`;
  else body = `<div class="top"><span class="mark">KD</span><b>Kantor Digital</b><span class="live">LIVE · Claude Code</span><span class="m">1 divisi · 0 jalan · 0 antre · 0 selesai</span></div>
    <div class="rail">${TABS.map(([n, d]) => `<div class="tab ${n === 'Sosmed' ? 'on' : ''}"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg><span>${n}</span></div>`).join('')}</div>
    ${office()}${modal(S)}
    ${S.dialog ? `<div class="dialog"><div style="font-size:21px">Putuskan akun TikTok dari divisi Studio Kuliner? Akses aplikasi di akun itu juga dicabut.</div><div class="b"><span>Batal</span><span class="ok2" ${A('btnok')}>OK</span></div></div>` : ''}
    ${S.notice ? `<div class="notice">${esc(S.notice[0])}<small>${esc(S.notice[1])}</small></div>` : ''}
    ${S.dim ? `<div class="dim" style="opacity:${S.dim}"></div>` : ''}`;
  return `<div class="wall"></div><div class="win"><div class="chrome"><div class="url">${LOCK}<span>${esc(S.url)}</span></div></div><div class="app">${body}</div>${phone(S)}</div>`;
}
