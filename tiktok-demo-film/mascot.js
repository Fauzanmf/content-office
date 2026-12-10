// Kanto: an original 12x12 pixel mascot. Cyan on purpose: no UI element in the product uses cyan.
export const BODY = '#22d3ee', SHADE = '#0e7490', EYE = '#06222b', TIP = '#a5f3fc';

// returns [[col,row,kind]] kind: 1 body, 2 eye, 3 antenna tip
export function grid({ eyes = 'n', arms = 'down', legs = 'stand' } = {}) {
  const P = new Map(), put = (c, r, v = 1) => P.set(c + ',' + r, v);
  for (let r = 2; r <= 9; r++) for (let c = 1; c <= 10; c++) {
    if ((r === 2 || r === 9) && (c === 1 || c === 10)) continue;   // rounded corners
    put(c, r);
  }
  put(5, 1); put(6, 1); put(5, 0, 3); put(6, 0, 3);                 // antenna
  if (arms === 'up') for (const r of [3, 4, 5]) { put(0, r); put(11, r); }
  else if (arms === 'wave') { for (const r of [6, 7]) put(0, r); for (const r of [2, 3, 4]) put(11, r); }
  else if (arms !== 'tuck') for (const r of [6, 7]) { put(0, r); put(11, r); }
  const L = { stand: [[3, 2], [8, 2]], walkA: [[3, 2], [8, 1]], walkB: [[3, 1], [8, 2]], tuck: [[3, 1], [8, 1]], none: [] }[legs] || [];
  for (const [c, h] of L) for (let r = 10; r < 10 + h; r++) { put(c, r); put(c + 1, r); }
  const E = {
    n: [[3, 4], [3, 5], [8, 4], [8, 5]], r: [[4, 4], [4, 5], [9, 4], [9, 5]], l: [[2, 4], [2, 5], [7, 4], [7, 5]],
    u: [[3, 3], [3, 4], [8, 3], [8, 4]], d: [[3, 5], [3, 6], [8, 5], [8, 6]], blink: [[3, 5], [8, 5]],
    happy: [[2, 5], [3, 4], [4, 5], [7, 5], [8, 4], [9, 5]], wide: [[3, 3], [3, 4], [3, 5], [8, 3], [8, 4], [8, 5]],
    shut: [[2, 5], [3, 5], [4, 5], [7, 5], [8, 5], [9, 5]],
  }[eyes] || [];
  for (const [c, r] of E) put(c, r, 2);
  return [...P].map(([k, v]) => { const [c, r] = k.split(',').map(Number); return [c, r, v]; });
}

// x,y = middle of the feet in world coordinates; px = side of one pixel; sq > 0 squash, < 0 stretch; flip faces left
export function sprite({ x, y, px = 6, flip = false, sq = 0, op = 1, shadow = 1, ...pose }) {
  const G = grid(pose); let s = '';
  for (let [c, r, v] of G) {
    if (flip) c = 11 - c;
    s += `<rect x="${c}" y="${r}" width="1.04" height="1.04" fill="${v === 2 ? EYE : v === 3 ? TIP : BODY}"/>`;
  }
  for (let c = 1; c <= 10; c++) { const cc = flip ? 11 - c : c; s += `<rect x="${cc}" y="9" width="1.04" height="1.04" fill="${SHADE}" opacity=".6"/>`; }
  const sy = 1 - sq, sx = 1 + sq * .7, w = 12 * px * sx, h = 12 * px * sy;
  const sh = shadow > 0 ? `<div style="position:absolute;left:${x - 5 * px}px;top:${y - px * .35}px;width:${10 * px}px;height:${px * .7}px;border-radius:50%;background:rgba(0,0,0,${.28 * shadow})"></div>` : '';
  return sh + `<svg class="px" viewBox="0 0 12 12" width="${w}" height="${h}" style="left:${x - w / 2}px;top:${y - h}px;opacity:${op}" shape-rendering="crispEdges">${s}</svg>`;
}

export function pixart(rows, { x, y, px = 6, pal, op = 1 }) {
  let s = '';
  rows.forEach((row, r) => [...row].forEach((ch, c) => { if (pal[ch]) s += `<rect x="${c}" y="${r}" width="1.04" height="1.04" fill="${pal[ch]}"/>`; }));
  const W = rows[0].length, H = rows.length;
  return `<svg class="px" viewBox="0 0 ${W} ${H}" width="${W * px}" height="${H * px}" style="left:${x}px;top:${y}px;opacity:${op}" shape-rendering="crispEdges">${s}</svg>`;
}
export const SPARK = (x, y, px = 5, col = '#fde68a', op = 1) => pixart(['..y..', '..y..', 'yy.yy', '..y..', '..y..'], { x: x - 2.5 * px, y: y - 2.5 * px, px, op, pal: { y: col } });
export const ZZ = (x, y, px = 5, op = 1) => pixart(['zzzz', '..z.', '.z..', 'zzzz'], { x, y, px, op, pal: { z: '#e0f2fe' } });
export const CHECK = (x, y, px = 5, op = 1) => pixart(['.....g', '....gg', 'g..gg.', 'gggg..', '.gg...'], { x, y, px, op, pal: { g: '#4ade80' } });
export const HEART = (x, y, px = 5, op = 1) => pixart(['.rr.rr.', 'rrrrrrr', 'rrrrrrr', '.rrrrr.', '..rrr..', '...r...'], { x: x - 3.5 * px, y: y - 3 * px, px, op, pal: { r: '#fb7185' } });
export function dust(x, y, t, px = 4, n = 6, seed = 1) {
  if (t <= 0 || t >= 1) return '';
  let s = '';
  for (let i = 0; i < n; i++) {
    const side = i % 2 ? 1 : -1, k = (i >> 1) + 1, e = 1 - Math.pow(1 - t, 2);
    const dx = side * (16 + k * 14 + ((seed * 7 + i * 13) % 9)) * e, dy = -(7 + k * 4) * Math.sin(Math.PI * t * .9);
    const sz = px * (1 - t * .7);
    s += `<div style="position:absolute;left:${x + dx - sz / 2}px;top:${y + dy - sz}px;width:${sz}px;height:${sz}px;background:#94a3b8;opacity:${(1 - t) * .8}"></div>`;
  }
  return s;
}
