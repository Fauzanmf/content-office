import { clamp } from '/core/lib.js';
import * as UI from './ui.js';
import * as CW from './mascot.js';
import * as FM from './film.js';

const Q = new URLSearchParams(location.search), NOSUBS = Q.has('nosubs');
const W = document.getElementById('w'), spr = document.getElementById('spr'), hudEl = document.getElementById('hud');
const mbg = document.getElementById('mbg'), mbw = document.getElementById('mbw');

window.DUR = FM.DUR;
window.EV = FM.EV.slice().sort((a, b) => a.t - b.t);
window.TEXTS = FM.TEXTS;
window.SUBS = FM.CAPS.map(([t0, t1, text]) => ({ t0, t1, text }));

const tf = ([cx, cy, z]) => `translate(960px,540px) scale(${z}) translate(${-cx}px,${-cy}px)`;
const pr = (t, a, b) => clamp((t - a) / (b - a));

function render(t) {
  const S = FM.state(t), cam = FM.camAt(t), [cx, cy, z] = cam;
  W.innerHTML = UI.desk(S);
  W.style.transform = spr.style.transform = tf(cam);
  const cache = {};
  // world coordinates of a point on an element, measured from the live DOM
  const A = (key, fx = .5, fy = 0) => {
    const el = cache[key] !== undefined ? cache[key] : (cache[key] = W.querySelector(`[data-a="${key}"]`));
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: (r.left + r.width * fx - 960) / z + cx, y: (r.top + r.height * fy - 540) / z + cy, w: r.width / z, h: r.height / z };
  };
  // motion blur only on whip pans
  const [px, py] = FM.camAt(t - 1 / 24), vx = (cx - px) * z, vy = (cy - py) * z;
  const bx = Math.min(36, Math.max(0, Math.abs(vx) - 30) * .3), by = Math.min(36, Math.max(0, Math.abs(vy) - 30) * .3);
  mbg.setAttribute('stdDeviation', `${bx.toFixed(2)} ${by.toFixed(2)}`);
  mbw.style.filter = bx > .6 || by > .6 ? 'url(#mb)' : '';
  spr.innerHTML = sprites(t, A, z);
  hud(t, A, z, cx, cy);
}

function sprites(t, A, z) {
  let h = '';
  for (const act of FM.ACTS) {
    const c = FM.actor(act, t, A); if (!c) continue;
    h += CW.sprite(c);
    for (const s of act.stops) if (t >= s.t && t < s.t + .4) h += CW.dust(c.x, c.y, (t - s.t) / .4, 4, 6, Math.round(s.t * 10));
    if (t >= act.t0 && t < act.t0 + .4) h += CW.dust(c.x, c.y, (t - act.t0) / .4, 4, 6, 3);
    const top = c.y - c.px * 12;
    if (act.t0 === 25.0 && t >= 25.0 && t < 26.0) { const k = pr(t, 25.0, 26.0); h += CW.SPARK(c.x - 80 - k * 30, top + 10 - k * 24, 6, '#fde68a', 1 - k) + CW.SPARK(c.x + 80 + k * 30, top - k * 24, 5, '#fde68a', 1 - k); }
    if (act.t0 === 32.4 && t >= 43.35 && t < 44.0) h += CW.CHECK(c.x + 50, top - 20, 5, 1 - pr(t, 43.7, 44.0));
    if (act.t0 === 44.7 && t >= 48.7 && t < 49.6) { const k = pr(t, 48.7, 49.6); h += CW.HEART(c.x + 40 + k * 16, top - 10 - k * 50, 5, 1 - k * k); }
    if (act.t0 === 52.7 && t >= 62.85 && t < 63.5) h += CW.CHECK(c.x + 50, top - 20, 5, 1 - pr(t, 63.2, 63.5));
    if (act.t0 === 79.6 && t >= 82.0) { const k = ((t - 82.0) % 2) / 2; h += CW.ZZ(c.x + 40 + k * 20, top - 10 - k * 36, 5, 1 - k); }
  }
  const cu = FM.cursor(t, A);
  if (cu && cu.op > 0) {
    if (cu.sp > 900) for (let i = 1; i <= 3; i++) { const g = FM.cursor(t - i * .015, A); if (g) h += cursorSvg(g.x, g.y, 1, cu.op * .16 * (4 - i) / 3, z); }
    if (cu.ring > 0) h += `<div class="ring" style="left:${cu.x - 26 * cu.ring - 4}px;top:${cu.y - 26 * cu.ring - 4}px;width:${52 * cu.ring + 8}px;height:${52 * cu.ring + 8}px;opacity:${(1 - cu.ring) * .8};border-width:${3 / z}px"></div>`;
    h += cursorSvg(cu.x, cu.y, cu.sc, cu.op, z);
  }
  return h;
}
const cursorSvg = (x, y, sc, op, z) => { const s = 1.6 * sc / z;
  return `<svg style="position:absolute;left:${x - 2 * s}px;top:${y - 2 * s}px;opacity:${op};filter:drop-shadow(0 ${2 / z}px ${3 / z}px rgba(0,0,0,.35))" width="${22 * s}" height="${30 * s}" viewBox="0 0 22 30"><path d="M2 2 L2 24 L7.5 18.5 L11 27 L15 25.2 L11.6 17 L19 17 Z" fill="#000" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`; };

function hud(t, A, z, cx, cy) {
  const H = FM.hud(t); let h = '';
  const scr = (p) => ({ x: (p.x - cx) * z + 960, y: (p.y - cy) * z + 540 });
  if (H.spot && H.spot.op > 0) {
    const p = A(H.spot.key, .5, .5);
    if (p) { const s = scr(p), rx = Math.min(950, p.w * z * .5 + 140), ry = p.h * z * .5 + 190;
      h += `<div class="spot" style="opacity:${H.spot.op};background:radial-gradient(ellipse ${rx}px ${ry}px at ${s.x}px ${s.y}px, transparent 45%, rgba(4,8,16,.66) 100%)"></div>`; }
  }
  if (H.chap) h += `<div class="chap" style="opacity:${H.chap.op}"><b>${H.chap.no}</b>${H.chap.nm}</div>`;
  if (H.cap && !NOSUBS) h += `<div class="cap" style="opacity:${H.cap.op};transform:translate(-50%,${H.cap.y}px)">${H.cap.text.replace(/</g, '&lt;')}</div>`;
  if (H.fade) h += `<div class="fade" style="opacity:${H.fade}"></div>`;
  hudEl.innerHTML = h;
}

window.render = render;
await document.fonts.ready;
render(+(Q.get('t') || 0));
window.READY = true;
