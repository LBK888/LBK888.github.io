// 生物建模共用工具：魚體、翼狀截面、水母、鯊、魟、鳥與圖鑑資料格式
import { Mesher, mix3, hex } from './geo.js';
import { clamp, lerp, TAU, sstep } from './util.js';

export const mixc = (a, b, t, e) => { const c = mix3(typeof a === 'string' ? hex(a) : a, typeof b === 'string' ? hex(b) : b, clamp(t, 0, 1)); if (e) c[3] = e; return c; };
export const em = (c, e) => { const q = typeof c === 'string' ? hex(c) : c.slice(0, 3); q[3] = e; return q; };
// Catmull-Rom 內插剖面：pts = [[u, ...值]]
export function spline(pts) {
  return (u) => {
    let i = 0; while (i < pts.length - 2 && u > pts[i + 1][0]) i++;
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const t = clamp((u - p1[0]) / (p2[0] - p1[0]), 0, 1), out = [];
    for (let k = 1; k < p1.length; k++) {
      const m1 = (p2[k] - p0[k]) / Math.max(1e-4, p2[0] - p0[0]) * (p2[0] - p1[0]), m2 = (p3[k] - p1[k]) / Math.max(1e-4, p3[0] - p1[0]) * (p2[0] - p1[0]);
      const t2 = t * t, t3 = t2 * t;
      out.push(Math.max(0.001, (2 * t3 - 3 * t2 + 1) * p1[k] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[k] + (t3 - t2) * m2));
    }
    return out;
  };
}
export const inb = (u, a, b) => u >= a && u <= b;

/* 通用魚體。prof: [u, 背高, 腹高, 半寬] */
export function fish(o) {
  const m = o.m || new Mesher(), Lb = o.body ?? 0.78, x0 = 0.5, P = spline(o.prof), seg = o.seg || 12, n = o.rings || 14;
  let us = []; for (let i = 0; i <= n; i++) us.push(Math.pow(i / n, 1.25));
  for (const s of o.stops || []) us.push(s - 0.004, s + 0.004);
  us = us.filter((u) => u >= 0 && u <= 1).sort((a, b) => a - b);
  const vert = o.vertical, k = o.wave ?? 0.085;
  const W = (x) => { const u = clamp((x0 - x) / Lb, 0, 1.4), v = k * (0.10 + u * u); return vert ? [0, v, 0, 0] : [v, 0, 0, 0]; };
  m.loft(us.map((u) => { const q = P(u); return { x: x0 - u * Lb, ht: q[0], hb: q[1], w: q[2], u, k: o.k ?? 1, y: o.arch ? o.arch(u) : 0 }; }), seg, (u, a, p, sy) => o.col(u, sy, p), (u, p) => W(p[0]));
  const fc = o.finCol || o.col(0.5, 0, [0, 0, 0]);
  for (const f of o.fins || []) m.fin(f.p, [0, 0, 0], [1, 0, 0], [0, 1, 0], f.c || fc, (p) => W(p[0]), f.s ?? 4);
  if (o.tail) {
    const c = o.tail.c || fc, xp = x0 - Lb + 0.03, pts = o.tail.p.map(([a, b]) => [xp - a, b]);
    vert ? m.fin(pts.map((q) => [q[0], q[1]]), [0, 0, 0], [1, 0, 0], [0, 0, 1], c, (p) => W(p[0]), o.tail.s ?? 3)
      : m.fin(pts, [0, 0, 0], [1, 0, 0], [0, 1, 0], c, (p) => W(p[0]), o.tail.s ?? 3);
  }
  if (o.pec) for (const s of [-1, 1]) {
    const q = o.pec, [x, y, z] = q.at;
    m.fin(q.p, [x, y, z * s], q.U ? [q.U[0], q.U[1], q.U[2] * s] : [-0.82, -0.22, 0.5 * s], q.V ? [q.V[0], q.V[1], q.V[2] * s] : [-0.1, 0.96, 0.15 * s], q.c || fc, (p, a) => [W(p[0])[0], q.flap === undefined ? a * 0.35 : a * q.flap, 0, 0], 3);
  }
  if (o.eye) m.eye(...o.eye, o.eyeOpt || {});
  return m;
}
/* 機翼狀截面：path(t) 為中線，chord 半弦長，thick 半厚；c 弦方向預設 +x */
export function wing(m, path, chord, thick, n, col, anim, seg = 8) {
  const b = m.count;
  for (let i = 0; i <= n; i++) { const t = i / n, c = path(t), w = chord(t), h = thick(t); for (let s = 0; s < seg; s++) { const a = s / seg * TAU, p = [c[0] + Math.cos(a) * w, c[1] + Math.sin(a) * h, c[2]]; const q = col(t, Math.cos(a), Math.sin(a), p); m.vert(...p, q, anim(t, p)); } }
  for (let i = 0; i < n; i++) for (let s = 0; s < seg; s++) { const a = b + i * seg + s, d = b + i * seg + (s + 1) % seg; m.idx.push(a, d, a + seg, d, d + seg, a + seg); }
}
export const PEC = [[0, -0.035], [0.10, -0.055], [0.15, -0.01], [0.13, 0.04], [0.02, 0.03]];
export const FORK = (l, h, n = 0.35) => [[0, 0.03], [l * 0.55, h * 0.62], [l, h], [l * (1 - n), h * 0.32], [l * (1 - n * 1.35), 0], [l * (1 - n), -h * 0.32], [l, -h], [l * 0.55, -h * 0.62], [0, -0.03]];
export const ROUND = (l, h) => [[0, 0.04], [l * 0.45, h * 0.86], [l * 0.85, h * 0.9], [l, h * 0.35], [l, -h * 0.35], [l * 0.85, -h * 0.9], [l * 0.45, -h * 0.86], [0, -0.04]];
export const belly = (c, w, sy, a = 0.35) => mixc(c, w, sstep(0.15, -0.85, sy) * a);

export function jelly(o) {
  const m = new Mesher(), S = o.seg || 20, prof = o.prof || [[0, 0.30], [0.12, 0.29], [0.22, 0.25], [0.29, 0.17], [0.325, 0.07], [0.33, 0.01], [0.30, 0.0], [0.24, 0.10], [0.12, 0.17], [0.0, 0.19]];
  const b = m.count;
  prof.forEach(([r, y], j) => { for (let i = 0; i < S; i++) { const a = i / S * TAU, rr = r * (1 + (j === 5 || j === 4 ? 0.05 * Math.cos(a * (o.lobes || 8)) : 0)); m.vert(Math.cos(a) * rr, y, Math.sin(a) * rr, o.bell(j / (prof.length - 1), a, r / 0.33, y), [0, 0, clamp(r / 0.33, 0, 1), 0]); } });
  for (let j = 0; j < prof.length - 1; j++) for (let i = 0; i < S; i++) { const a = b + j * S + i, c = b + j * S + (i + 1) % S; m.idx.push(a, c, a + S, c, c + S, a + S); }
  for (let i = 0; i < (o.arms ?? 4); i++) {
    const a = i / o.arms * TAU + 0.3, c = Math.cos(a), s = Math.sin(a), L = o.armL || 0.42, pts = [];
    for (let j = 0; j <= 7; j++) { const t = j / 7; pts.push([c * (0.05 + 0.03 * Math.sin(t * 9 + i)), 0.17 - t * L, s * (0.05 + 0.03 * Math.cos(t * 8 + i))]); }
    m.blade(pts, (t) => 0.038 * (1 - t * 0.75) * (1 + 0.4 * Math.sin(t * 24 + i)), [-s, 0, c], (t) => o.arm(t), (t) => [0, 0, 0.2 * (1 - t), t * 0.12]);
  }
  for (let i = 0; i < (o.tents ?? 14); i++) {
    const a = i / o.tents * TAU, c = Math.cos(a), s = Math.sin(a), L = (o.tentL || 0.55) * (0.8 + 0.35 * Math.abs(Math.sin(i * 2.7))), pts = [];
    for (let j = 0; j <= 6; j++) { const t = j / 6; pts.push([c * (0.31 - t * 0.10), 0.02 - t * L, s * (0.31 - t * 0.10)]); }
    m.tube(pts, (t) => 0.0075 * (1 - t * 0.6), 4, (t) => o.tent(t), (t) => [0, 0, 1 - t * 0.6, t * 0.16]);
  }
  if (o.extra) o.extra(m);
  return m;
}
export function shark(o) {
  const m = fish({
    prof: o.prof || [[0, 0.02, 0.02, 0.025], [0.08, 0.06, 0.05, 0.065], [0.3, 0.105, 0.095, 0.095], [0.55, 0.085, 0.08, 0.07], [0.85, 0.032, 0.03, 0.028], [1, 0.02, 0.02, 0.014]], body: 0.84, rings: 18, seg: 14, wave: 0.075,
    col: o.col, finCol: o.fin,
    fins: [{ p: o.dorsal || [[0.10, 0.085], [0.02, 0.215], [-0.03, 0.20], [-0.05, 0.07]], c: o.dorsalCol }, { p: [[-0.20, 0.03], [-0.235, 0.075], [-0.26, 0.03]] }, { p: [[-0.17, -0.03], [-0.21, -0.075], [-0.235, -0.025]] }],
    tail: { p: o.tailP || [[0, 0.02], [0.08, 0.12], [0.17, 0.24], [0.14, 0.09], [0.10, 0.0], [0.13, -0.10], [0.05, -0.05], [0, -0.02]], c: o.tailCol },
    eye: o.eye || [0.40, 0.022, 0.066, 0.013], eyeOpt: { white: '#1a1c26' },
  });
  for (const s of [-1, 1]) wing(m, (t) => [0.17 - t * (o.pl ?? 0.14), -0.05 - t * 0.055, s * (0.07 + t * (o.ps ?? 0.20))], (t) => 0.055 * (1 - t * 0.78), () => 0.007, 5, (t, c, sn) => (o.pecCol ? o.pecCol(t, sn) : sn < 0 ? hex('#e8eef2') : typeof o.fin === 'string' ? hex(o.fin) : o.fin), (t) => [0.01, t * 0.05, 0, 0], 6);
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) m.blade([[0.245 - i * 0.018, 0.03, s * 0.098], [0.24 - i * 0.018, -0.035, s * 0.094]], () => 0.0028, [1, 0, 0], '#5a6470', () => [0.012, 0, 0, 0]);
  return m;
}
export function ray(o) {
  const m = new Mesher(), S = o.S || 0.62, N = 26;
  const F = (a) => o.front(a), B = (a) => o.back(a);
  wing(m, (t) => { const z = (t * 2 - 1) * S, a = Math.abs(t * 2 - 1); return [(F(a) + B(a)) / 2, o.lift ? o.lift(a) : 0, z]; }, (t) => { const a = Math.abs(t * 2 - 1); return Math.max(0.004, (F(a) - B(a)) / 2); }, (t) => { const a = Math.abs(t * 2 - 1); return lerp(o.th || 0.075, 0.006, Math.pow(a, 0.75)); }, N, (t, c, s, p) => (s < -0.15 ? hex(o.belly || '#f4f8fa') : o.col(Math.abs(t * 2 - 1), c, p)), (t) => { const a = Math.abs(t * 2 - 1); return [0, Math.pow(a, 1.7) * 0.22, 0, 0]; }, 16);
  const tl = []; for (let i = 0; i <= 9; i++) { const t = i / 9; tl.push([B(0) + 0.03 - t * (o.tail || 0.5), 0.01 + t * 0.02, 0]); }
  m.tube(tl, (t) => 0.013 * (1 - t * 0.8), 5, o.tailCol || '#2c3c54', (t) => [t * 0.05, 0, 0, t * 0.02]);
  if (o.extra) o.extra(m);
  return m;
}
export function bird(o) {
  const m = new Mesher();
  m.loft((o.bodyR || [[0.42, 0.012], [0.34, 0.052], [0.22, 0.072], [0.02, 0.088], [-0.18, 0.062], [-0.34, 0.022]]).map(([x, r]) => ({ x, h: r, w: r, y: x > 0.25 ? 0.025 : 0 })), 11, (u, a, p, sy) => o.body(u, sy, p));
  for (const s of [-1, 1]) wing(m, (t) => [0.06 + Math.sin(t * Math.PI * 0.9) * 0.10 - t * t * (o.sweep ?? 0.24), 0.045 + Math.sin(t * 2.2) * 0.045, s * (0.05 + t * (o.span || 0.72))], (t) => (o.chord || 0.115) * Math.pow(1 - t, 0.55) + 0.006, (t) => 0.014 * (1 - t) + 0.003, 10, (t, c, sn) => o.wing(t, c, sn), (t) => [0, Math.pow(t, 1.25) * 0.42, 0, 0], 8);
  m.fin(o.tail || [[0, -0.04], [0.16, -0.085], [0.19, 0], [0.16, 0.085], [0, 0.04]], [-0.28, 0.005, 0], [-1, 0.05, 0], [0, 0, 1], o.tailCol || '#ffffff', () => A0, 2);
  m.tube(o.beak || [[0.40, 0.025, 0], [0.46, 0.022, 0], [0.505, 0.008, 0]], (t) => (o.beakR || 0.017) * (1 - t * 0.75), 6, o.beakCol || '#ffbf3a');
  m.eye(0.365, 0.045, 0.040, 0.012, { white: '#1a1a22' });
  if (o.extra) o.extra(m);
  return m;
}
export const A0 = [0, 0, 0, 0];
export const S = (id, zone, name, sci, a, r, w, s, move, g, fact, o = {}) => ({ id, zone, name, sci, a, r, w, s, move, g, fact, ...o });
export const mantaOf = (c1 = '#2c4460', c2 = '#42607e', mk = '#e4edf2') => ray({
  tailCol: c1,
  front: (a) => lerp(0.24, -0.16, Math.pow(a, 1.35)), back: (a) => lerp(-0.22, -0.20, a) + 0.10 * Math.sin(a * Math.PI) * 0.9, th: 0.085, tail: 0.42,
  col: (a, c, p) => { const sh = a > 0.16 && a < 0.55 && c > 0.05 + a * 0.5 && c < 0.72; return sh ? hex(mk) : mixc(c1, c2, a); },
  extra: (m) => { for (const s of [-1, 1]) { m.tube([[0.21, 0.0, s * 0.085], [0.29, -0.01, s * 0.10], [0.365, -0.03, s * 0.075]], (t) => 0.030 * (1 - t * 0.5), 7, (t) => mixc(c1, mk, t * 0.5)); m.eye(0.215, 0.012, 0.125 * s, 0.020, { one: true }); } m.ball([0.225, -0.012, 0], [0.028, 0.028, 0.085], '#182434', { ws: 10, hs: 5 }); },
});
