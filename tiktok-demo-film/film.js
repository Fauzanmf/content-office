// One timeline drives picture, sound and checks. 120 bpm, bar = 2.0 s, beat = 0.5 s.
import { clamp } from '/core/lib.js';

export const DUR = 90;
const sm = (u) => { u = clamp(u); return u * u * u * (u * (u * 6 - 15) + 10); };
const pr = (t, a, b) => clamp((t - a) / (b - a));

// keyframes [[t, v1, v2, ...]] with smootherstep between neighbours
function kf(t, K) {
  if (t <= K[0][0]) return K[0].slice(1);
  for (let i = 0; i < K.length - 1; i++) {
    const a = K[i], b = K[i + 1];
    if (t < b[0]) { const u = sm((t - a[0]) / (b[0] - a[0])); return a.slice(1).map((v, j) => v + (b[j + 1] - v) * u); }
  }
  return K[K.length - 1].slice(1);
}

// ---------- camera: [t, cx, cy, zoom]; zoom >= 1, never past the screen edge
const CAM = [
  [0, 965, 545, 1.0], [5.2, 960, 540, 1.03], [5.6, 960, 540, 1.03],
  [7.6, 960, 345, 1.75], [10.95, 960, 345, 1.75],
  [11.4, 1350, 345, 1.75], [11.45, 1350, 345, 1.75],
  [12.7, 960, 505, 1.2], [22.8, 960, 515, 1.25],
  [23.4, 1300, 515, 1.25], [23.5, 1300, 515, 1.25],
  [24.7, 960, 540, 1.2], [25.4, 960, 345, 1.75], [27.2, 960, 308, 1.95], [31.0, 960, 308, 1.95],
  [32.2, 960, 420, 1.6], [35.4, 960, 420, 1.6], [36.8, 960, 500, 1.6], [43.8, 960, 500, 1.6],
  [45.0, 1152, 560, 1.25], [50.8, 1152, 560, 1.25],
  [52.2, 960, 420, 1.6], [58.2, 960, 420, 1.6], [59.2, 960, 500, 1.6], [67.2, 960, 500, 1.6],
  [68.2, 960, 520, 1.6], [75.6, 960, 520, 1.6],
  [76.6, 960, 345, 1.75], [82.0, 960, 345, 1.75], [84, 960, 540, 1.0], [90, 960, 540, 1.0],
];
export const camAt = (t) => { const c = kf(t, CAM); return [c[0] + 5 * Math.sin(t * .42), c[1] + 3 * Math.sin(t * .31 + 1), c[2]]; };

// ---------- scroll of the modal body (px)
const SCROLL = [[0, 0], [31.8, 0], [33.2, 250], [35.6, 250], [36.6, 560], [51.6, 560], [53.0, 250], [58.0, 250], [59.0, 560], [75.0, 560], [76.2, 0], [90, 0]];

// ---------- captions
export const CAPS = [
  [0.4, 5.5, 'Animated walkthrough of the real flow. Sample data.'],
  [5.9, 10.7, 'Each division connects its own TikTok account.'],
  [12.0, 17.3, "Login Kit: the owner approves TikTok's permission page."],
  [17.4, 22.4, 'Four scopes, each used by one step of this flow.'],
  [25.3, 30.8, 'user.info.basic: the display name of the linked account.'],
  [36.0, 41.6, "video.upload: finished videos go to the creator's inbox."],
  [44.3, 49.6, 'The creator reviews the draft, then posts it in TikTok.'],
  [53.0, 58.9, 'video.publish: post directly, with the privacy the owner chose.'],
  [62.7, 67.6, 'Before audit, TikTok allows private posts only.'],
  [68.2, 74.2, "video.list: view, like and comment counts of this app's videos."],
  [77.0, 82.6, 'The owner can disconnect at any time. The token is revoked.'],
];
const CHAPS = [[10.0, 31.5, '01', 'Login Kit'], [32.0, 51.6, '02', 'video.upload'], [52.0, 67.2, '03', 'video.publish'], [67.5, 75.6, '04', 'video.list'], [76.0, 82.4, '05', 'Putuskan']];

// ---------- cursor runs: waypoints {t, k (anchor) + fx,fy | abs:[x,y], click}
const RUNS = [
  [{ t: 6.8, abs: [1560, 860] }, { t: 8.6, k: 'btnconn', fx: .5, fy: .5 }, { t: 10.9, k: 'btnconn', fx: .6, fy: .55, click: 1 }],
  [{ t: 14.4, abs: [1500, 700] }, { t: 14.95, k: 'perm0', fx: .04, fy: .5, click: 1 }, { t: 16.95, k: 'perm1', fx: .04, fy: .5, click: 1 }, { t: 18.95, k: 'perm2', fx: .04, fy: .5, click: 1 }, { t: 20.95, k: 'perm3', fx: .04, fy: .5, click: 1 }, { t: 23.0, k: 'btnauth', fx: .5, fy: .5, click: 1 }],
  [{ t: 33.0, abs: [1450, 700] }, { t: 33.6, k: 'selmode', fx: .5, fy: .5, click: 1 }, { t: 34.7, k: 'opt0', fx: .4, fy: .5, click: 1 }],
  [{ t: 47.6, abs: [1500, 700] }, { t: 48.5, k: 'phonebtn', fx: .5, fy: .5, click: 1 }],
  [{ t: 53.3, abs: [1450, 700] }, { t: 54.0, k: 'selmode', fx: .5, fy: .5, click: 1 }, { t: 54.7, k: 'opt1', fx: .4, fy: .5, click: 1 }, { t: 56.3, k: 'selvis', fx: .5, fy: .5, click: 1 }, { t: 56.95, k: 'opt0', fx: .4, fy: .5, click: 1 }],
  [{ t: 76.0, abs: [1500, 560] }, { t: 76.5, k: 'btndisc', fx: .5, fy: .5, click: 1 }, { t: 78.2, k: 'btnok', fx: .5, fy: .5, click: 1 }],
];
const CLICKS = RUNS.flat().filter((w) => w.click).map((w) => w.t);
export function cursor(t, A) {
  for (const R of RUNS) {
    const t0 = R[0].t, t1 = R[R.length - 1].t;
    if (t < t0 || t > t1 + .5) continue;
    const pos = (w) => (w.abs ? { x: w.abs[0], y: w.abs[1] } : (() => { const p = A(w.k, w.fx, w.fy); return p ? { x: p.x, y: p.y } : null; })());
    let i = 0; while (i < R.length - 2 && t >= R[i + 1].t) i++;
    const w0 = R[i], w1 = R[Math.min(i + 1, R.length - 1)];
    const a = pos(w0), b = pos(w1);
    if (!a || !b) return null;
    const u = w1 === w0 ? 1 : sm((t - w0.t) / (w1.t - w0.t));
    const x = a.x + (b.x - a.x) * u, y = a.y + (b.y - a.y) * u;
    const op = clamp((t - t0) / .25) * (1 - clamp((t - t1 - .25) / .25));
    let ring = 0, sc = 1;
    for (const c of CLICKS) { const d = t - c; if (d >= 0 && d < .45) ring = d / .45; if (Math.abs(d) < .12) sc = 1 - .2 * (1 - Math.abs(d) / .12); }
    return { x, y, op, ring, sc, sp: Math.hypot(b.x - a.x, b.y - a.y) / Math.max(.2, w1.t - w0.t) };
  }
  return null;
}

// ---------- UI state
export function state(t) {
  const S = { page: t < 11.5 ? 'app' : t < 23.5 ? 'auth' : t < 24.8 ? 'cb' : 'app' };
  S.url = S.page === 'auth' ? 'www.tiktok.com/v2/auth/authorize' : S.page === 'cb' ? 'www.zanetc.com/api/oauth/tiktok/callback' : 'www.zanetc.com';
  S.connected = t >= 25.0 && t < 78.4;
  S.uploads = t >= 62.5 ? 2 : t >= 43.2 ? 1 : 0;
  S.press = t > 10.95 && t < 11.15 ? 'conn' : t > 76.45 && t < 76.65 ? 'disc' : '';
  S.perms = [15.05, 17.05, 19.05, 21.05].filter((x) => t >= x).length;
  S.authPress = t >= 23.0 && t < 23.2;
  S.scroll = kf(t, SCROLL)[0];
  S.mode = t < 54.8 ? 'inbox' : 'direct';
  S.vis = 'SELF_ONLY';
  S.menu = null;
  if (t >= 33.65 && t < 34.95) S.menu = { which: 'mode', hov: t >= 34.4 ? 0 : -1 };
  if (t >= 54.05 && t < 54.8) S.menu = { which: 'mode', hov: t >= 54.35 ? 1 : 0 };
  if (t >= 56.35 && t < 57.0) S.menu = { which: 'vis', hov: 0 };
  if (t >= 36.0 && t < 58.5) {
    S.vid = { title: 'Resep Soto Ayam', pill: t < 38 ? 'menunggu giliran' : t < 43.2 ? 'mengunggah' : 'terkirim ke draf', prog: pr(t, 38.2, 43.0) };
    if (t >= 43.2) S.vid.note = 'Video ada di kotak masuk aplikasi TikTok. Tayangkan dari sana; caption tidak ikut terkirim, salin dari bagian Caption di bawah.';
  } else if (t >= 58.5 && t < 67.5) {
    S.vid = { title: 'Resep Rendang', pill: t < 59.5 ? 'menunggu giliran' : t < 62.5 ? 'mengunggah' : 'tayang', prog: pr(t, 59.7, 62.4) };
    if (t >= 62.5) S.vid.note = 'Tayang sebagai privat, jadi belum ada tautan dan statistik.';
  } else if (t >= 67.5) {
    const k = pr(t, 69.0, 73.0);
    S.vid = { title: 'Tutorial Nasi Goreng', pill: 'tayang', stats: { views: 12400 * k, likes: 1240 * k, comments: 86 * k, k: Math.max(.1, k) } };
  }
  if (t >= 44.0 && t < 52.2) {
    const x = 1740 - 460 * sm(pr(t, 44.0, 45.0)) + 460 * sm(pr(t, 51.2, 52.2));
    S.phone = { x, pressed: t > 48.45 && t < 48.65, posted: t >= 48.6 };
  }
  S.dialog = t >= 76.8 && t < 78.3;
  S.dim = t >= 82.6 ? .78 * sm(pr(t, 82.6, 83.6)) : 0;
  if (t >= 83.6) S.notice = ['Animated walkthrough of the real flow. Sample data.', 'www.zanetc.com'];
  return S;
}

// ---------- HUD
export function hud(t) {
  const H = {};
  const cap = CAPS.find((c) => t >= c[0] && t <= c[1]);
  if (cap) H.cap = { text: cap[2], op: clamp(Math.min((t - cap[0]) / .25, (cap[1] - t) / .25)), y: (1 - clamp((t - cap[0]) / .3)) * 14 };
  const ch = CHAPS.find((c) => t >= c[0] && t <= c[1]);
  if (ch) H.chap = { no: ch[2], nm: ch[3], op: clamp(Math.min((t - ch[0]) / .3, (ch[1] - t) / .3)) };
  if (t >= 25.1 && t < 29.0) H.spot = { key: 'status', op: sm(pr(t, 25.1, 25.8)) * (1 - sm(pr(t, 28.2, 29.0))) };
  H.fade = t < .5 ? 1 - sm(t / .5) : t > DUR - 1.2 ? sm((t - (DUR - 1.2)) / 1.2) : 0;
  return H;
}
// every text the viewer must read, with its box in pixels (for readcheck)
export function TEXTS(t) {
  const out = [];
  const cap = CAPS.find((c) => t >= c[0] && t <= c[1]);
  if (cap) { const w = cap[2].length * 17 + 70; out.push({ id: 'cap' + CAPS.indexOf(cap), text: cap[2], x0: 960 - w / 2, y0: 950, x1: 960 + w / 2, y1: 1022 }); }
  const ch = CHAPS.find((c) => t >= c[0] && t <= c[1]);
  if (ch) out.push({ id: 'chap' + ch[2], text: ch[2] + ' ' + ch[3], x0: 44, y0: 988, x1: 360, y1: 1046, pass: true });
  if (t >= 83.6) out.push({ id: 'end', text: 'Animated walkthrough of the real flow. Sample data. www.zanetc.com', x0: 560, y0: 160, x1: 1360, y1: 300 });
  return out;
}

// ---------- the mascot: acts with stops (arrive time t, anchor k, fx along its top edge)
const ride = (a, b) => (t) => clamp((t - a) / (b - a));
export const ACTS = [
  { t0: 1.5, t1: 10.9, looks: [[1.5, 'wide'], [2.4, 'r'], [3.8, 'l'], [5.0, 'n'], [7.0, 'r'], [9.0, 'd']],
    stops: [{ t: 1.5, k: 'title', fx: .3 }, { t: 7.6, k: 'ttcard', fx: .55, j: .55 }] },
  { t0: 12.6, t1: 23.2, looks: [[12.6, 'wide'], [14.0, 'd'], [15.0, 'happy'], [15.6, 'd'], [17.0, 'happy'], [17.6, 'd'], [19.0, 'happy'], [19.6, 'd'], [21.0, 'happy'], [21.8, 'r']],
    stops: [{ t: 12.6, k: 'authtitle', fx: .08 }, { t: 15.0, k: 'perm0', fx: .86 }, { t: 17.0, k: 'perm1', fx: .86 }, { t: 19.0, k: 'perm2', fx: .86 }, { t: 21.0, k: 'perm3', fx: .86 }, { t: 22.4, k: 'btnauth', fx: .85, j: .4 }] },
  { t0: 25.0, t1: 31.6, looks: [[25.0, 'happy'], [27.5, 'n']], arms: [[25.0, 'up'], [27.0, 'down']], stops: [{ t: 25.0, k: 'ttcard', fx: .6 }] },
  { t0: 32.4, t1: 43.9, looks: [[32.4, 'n'], [33.6, 'd'], [35.0, 'r'], [36.8, 'd'], [38.4, 'r'], [43.3, 'happy']], arms: [[43.3, 'up'], [43.8, 'down']],
    stops: [{ t: 32.4, k: 'selmode', fx: .85 }, { t: 36.9, k: 'vcard', fx: .85, j: .6 }, { t: 37.9, k: 'ptarget', fx: .9, j: .35 }, { t: 38.5, k: 'bar', fx: ride(38.2, 43.0), j: .3 }, { t: 43.35, k: 'ptarget', fx: .9, j: .3 }] },
  { t0: 44.7, t1: 51.3, looks: [[44.7, 'wide'], [46.0, 'd'], [48.0, 'd'], [48.7, 'happy'], [50.0, 'n']], arms: [[48.7, 'up'], [50.4, 'down']], stops: [{ t: 44.7, k: 'phone', fx: .5 }] },
  { t0: 52.7, t1: 67.2, looks: [[52.7, 'n'], [54.0, 'd'], [55.6, 'd'], [59.3, 'r'], [60.2, 'd'], [62.8, 'wide'], [64.0, 'n']],
    stops: [{ t: 52.7, k: 'selmode', fx: .85 }, { t: 55.5, k: 'selvis', fx: .85, j: .5 }, { t: 59.3, k: 'ptarget', fx: .9, j: .7 }, { t: 60.2, k: 'bar', fx: ride(59.7, 62.4), j: .3 }, { t: 62.85, k: 'ptarget', fx: .9, j: .3 }] },
  { t0: 68.0, t1: 75.4, looks: [[68.0, 'wide'], [70.5, 'd'], [73.0, 'happy']], arms: [[73.0, 'up'], [74.5, 'down']],
    stops: [{ t: 68.0, k: 'ptarget', fx: .9 }, { t: 70.0, k: 'facts', fx: .45, j: .6 }, { t: 71.5, k: 'facts', fx: .7, j: .5 }, { t: 73.0, k: 'facts', fx: .92, j: .5 }] },
  { t0: 79.6, t1: 9999, looks: [[79.6, 'n'], [81.0, 'd'], [81.6, 'shut']], stops: [{ t: 79.6, k: 'ttcard', fx: .82 }] },
];
const pick = (L, t, d) => { let v = d; for (const [a, x] of L || []) if (t >= a) v = x; return v; };
const lastKnown = new Map();
export function actor(act, t, A) {
  if (t < act.t0 - .55 || t > act.t1 + .45) return null;
  const S = act.stops;
  const at = (s, tt) => {
    const fx = typeof s.fx === 'function' ? s.fx(tt) : s.fx;
    const p = A(s.k, fx, 0);
    if (p) lastKnown.set(s.k, p);
    return p || lastKnown.get(s.k) || null;
  };
  let pos, sq = 0, legs = 'stand', flip = false, eyes = pick(act.looks, t, 'n'), arms = pick(act.arms, t, 'down');
  if (t < act.t0) {
    const p = at(S[0], act.t0); if (!p) return null;
    const u = (t - (act.t0 - .55)) / .55;
    pos = { x: p.x, y: p.y - 700 * (1 - u * u) }; legs = 'tuck'; sq = -.12; eyes = 'wide'; arms = 'up';
  } else if (t > act.t1) {
    const s = S[S.length - 1], p = at(s, t); if (!p) return null;
    const u = (t - act.t1) / .45;
    pos = { x: p.x, y: p.y - 800 * u * u }; legs = 'tuck'; sq = -.15 * u; eyes = 'wide';
  } else {
    let i = 0; while (i < S.length - 1 && t >= S[i + 1].t - (S[i + 1].j || .45)) i++;
    const cur = S[i], nx = S[i + 1];
    const stand = at(cur, t); if (!stand) return null;
    pos = { x: stand.x, y: stand.y };
    if (nx) {
      const j = nx.j || .45, js = nx.t - j, nt = nx.t;
      if (t >= js - .14 && t < js) sq = .22 * sm((t - (js - .14)) / .14);
      else if (t >= js && t < nt) {
        const u = (t - js) / j, tgt = at(nx, t); if (!tgt) return null;
        const e = sm(u), arc = 4 * u * (1 - u) * (60 + Math.min(120, Math.hypot(tgt.x - stand.x, tgt.y - stand.y) * .35));
        pos = { x: stand.x + (tgt.x - stand.x) * e, y: stand.y + (tgt.y - stand.y) * e - arc };
        legs = 'tuck'; sq = -.14 * Math.sin(Math.PI * u); flip = tgt.x < stand.x - 4; arms = 'up';
      }
    }
    for (const s of S) { const d = t - s.t; if (d >= 0 && d < .4) sq += .26 * Math.exp(-d * 13) * Math.cos(d * 24); }
    const d0 = t - act.t0; if (d0 >= 0 && d0 < .4) sq += .26 * Math.exp(-d0 * 13) * Math.cos(d0 * 24);
  }
  sq += .035 * Math.sin(t * Math.PI * 2);
  if (eyes === 'n' && ((t * .9 + act.t0) % 3.3) < .1) eyes = 'blink';
  return { x: pos.x, y: pos.y, px: 6, sq, legs, eyes, arms, flip };
}

// ---------- sound events
export const EV = [];
const ev = (t, type, o = {}) => EV.push({ t, type, ...o });
for (const c of CLICKS) ev(c, 'click');
ev(10.95, 'whoosh'); ev(23.05, 'whoosh'); ev(44.0, 'whoosh', { soft: 1 }); ev(51.2, 'whoosh', { soft: 1 });
[15.05, 17.05, 19.05, 21.05].forEach((t, i) => ev(t, 'perm', { i }));
ev(25.0, 'chime');
ev(33.65, 'pop'); ev(34.8, 'pop'); ev(54.05, 'pop'); ev(54.8, 'pop'); ev(56.35, 'pop'); ev(57.0, 'pop');
ev(36.0, 'pop'); ev(38.0, 'pop'); ev(43.2, 'notify'); ev(58.5, 'pop'); ev(59.5, 'pop'); ev(62.5, 'notify');
for (let t = 38.5; t < 43.0; t += .25) ev(t, 'tick');
for (let t = 60.0; t < 62.5; t += .25) ev(t, 'tick');
for (let t = 69.0; t < 73.0; t += .25) ev(t, 'count');
ev(48.6, 'notify', { soft: 1 }); ev(76.8, 'pop'); ev(78.4, 'pop');
ev(81.6, 'sleep'); ev(82.6, 'darkon'); ev(83.6, 'pop');
for (const a of ACTS) {
  ev(a.t0 - .55, 'drop'); ev(a.t0, 'land', { v: .8 });
  a.stops.slice(1).forEach((s) => { const j = s.j || .45; ev(s.t - j, 'jump', { d: j }); ev(s.t, 'land', { v: .6 }); });
  if (a.t1 < 999) ev(a.t1, 'jump', { d: .45 });
}
[[0, 'empty'], [10, 's01'], [32, 's02'], [52, 's03'], [68, 's04'], [76, 'end']].forEach(([t, id]) => ev(t, 'sec', { id }));
ev(24.0, 'silence', { d: 1.0 }); ev(82.6, 'silence', { d: 1.0 });
