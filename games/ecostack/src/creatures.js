// 生物模型。朝 +x 前進、+y 向上，體長約 1 單位。
import { Mesher, mix3, hex } from './geo.js';
import { Rng, clamp, lerp, TAU, sstep } from './util.js';

const mixc = (a, b, t, e) => { const c = mix3(typeof a === 'string' ? hex(a) : a, typeof b === 'string' ? hex(b) : b, clamp(t, 0, 1)); if (e) c[3] = e; return c; };
const em = (c, e) => { const q = typeof c === 'string' ? hex(c) : c.slice(0, 3); q[3] = e; return q; };
// Catmull-Rom 內插剖面：pts = [[u, ...值]]
function spline(pts) {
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
const inb = (u, a, b) => u >= a && u <= b;

/* 通用魚體。prof: [u, 背高, 腹高, 半寬] */
function fish(o) {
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
function wing(m, path, chord, thick, n, col, anim, seg = 8) {
  const b = m.count;
  for (let i = 0; i <= n; i++) { const t = i / n, c = path(t), w = chord(t), h = thick(t); for (let s = 0; s < seg; s++) { const a = s / seg * TAU, p = [c[0] + Math.cos(a) * w, c[1] + Math.sin(a) * h, c[2]]; const q = col(t, Math.cos(a), Math.sin(a), p); m.vert(...p, q, anim(t, p)); } }
  for (let i = 0; i < n; i++) for (let s = 0; s < seg; s++) { const a = b + i * seg + s, d = b + i * seg + (s + 1) % seg; m.idx.push(a, d, a + seg, d, d + seg, a + seg); }
}
const PEC = [[0, -0.035], [0.10, -0.055], [0.15, -0.01], [0.13, 0.04], [0.02, 0.03]];
const FORK = (l, h, n = 0.35) => [[0, 0.03], [l * 0.55, h * 0.62], [l, h], [l * (1 - n), h * 0.32], [l * (1 - n * 1.35), 0], [l * (1 - n), -h * 0.32], [l, -h], [l * 0.55, -h * 0.62], [0, -0.03]];
const ROUND = (l, h) => [[0, 0.04], [l * 0.45, h * 0.86], [l * 0.85, h * 0.9], [l, h * 0.35], [l, -h * 0.35], [l * 0.85, -h * 0.9], [l * 0.45, -h * 0.86], [0, -0.04]];
const belly = (c, w, sy, a = 0.35) => mixc(c, w, sstep(0.15, -0.85, sy) * a);

/* ===== 深海 ===== */
function jelly(o) {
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
const crystalJelly = () => jelly({
  bell: (t, a, r, y) => { const rib = Math.pow(Math.abs(Math.cos(a * 8)), 16); return em(mix3(mix3(hex('#e9fbff'), hex('#5f9cf0'), sstep(0.0, 0.9, r)), hex('#d8fff6'), r > 0.93 ? 0.9 : rib * 0.5), r > 0.93 ? 1.0 : 0.34 + rib * 0.2); },
  arms: 4, arm: (t) => em(mixc('#d6ecff', '#7fb6ff', t), 0.4), tents: 16, tent: (t) => em(mixc('#bff4ff', '#6aa4ff', t), 0.55),
});
function combJelly() {
  const m = new Mesher(), S = 24, R = 11, b = m.count;
  const rb = (t) => { const h = (t * 1.6) % 1; const f = (n) => { const k = (n + h * 6) % 6; return 1 - Math.max(0, Math.min(1, Math.min(k - 1, 4 - k))) * 0.75; }; return [f(5), f(3), f(1)]; };
  for (let j = 0; j <= R; j++) for (let i = 0; i < S; i++) {
    const t = j / R, a = i / S * TAU, r = 0.22 * Math.pow(Math.sin(Math.PI * (0.03 + t * 0.86)), 0.62), y = 0.36 - t * 0.68, row = i % 3 === 0;
    m.vert(Math.cos(a) * r * (row ? 1.05 : 0.97), y, Math.sin(a) * r * (row ? 1.05 : 0.97), row && t > 0.06 && t < 0.92 ? em(rb(t + i * 0.05), 0.95) : em('#a9c8f2', 0.22), [0, 0, 0.35 * t, 0.015]);
  }
  for (let j = 0; j < R; j++) for (let i = 0; i < S; i++) { const a = b + j * S + i, c = b + j * S + (i + 1) % S; m.idx.push(a, c, a + S, c, c + S, a + S); }
  return m;
}
function angler() {
  const base = '#33408c', dark = '#1b2358';
  const m = fish({
    prof: [[0, 0.10, 0.13, 0.11], [0.10, 0.20, 0.22, 0.19], [0.32, 0.27, 0.28, 0.235], [0.6, 0.20, 0.20, 0.16], [0.85, 0.085, 0.085, 0.06], [1, 0.07, 0.07, 0.03]], body: 0.80, rings: 16, seg: 16, wave: 0.06,
    col: (u, sy) => mixc(mixc(base, '#5a6cc4', sstep(0.2, 1, sy) * 0.6), dark, sstep(0, -1, sy) * 0.8 + (u < 0.04 ? 1 : 0)),
    fins: [{ p: [[0.02, 0.22], [-0.06, 0.36], [-0.16, 0.30], [-0.20, 0.10], [-0.06, 0.16]], c: '#4c61be' }, { p: [[-0.05, -0.20], [-0.13, -0.32], [-0.20, -0.22], [-0.20, -0.08]], c: '#4c61be' }],
    tail: { p: ROUND(0.20, 0.19), c: (x, y) => mixc('#4c61be', '#7f92ea', Math.abs(y) * 4) }, pec: { at: [0.05, -0.05, 0.2], p: PEC.map((q) => [q[0] * 1.1, q[1] * 1.7]), c: '#5a70cc' },
  });
  // 大嘴與獠牙
  m.ball([0.40, -0.055, 0], [0.125, 0.10, 0.165], '#0a0d26', { ws: 12, hs: 6 });
  m.ball([0.365, -0.155, 0], [0.165, 0.07, 0.175], mixc(base, dark, 0.35), { ws: 12, hs: 6 });
  for (let i = 0; i < 9; i++) for (const up of [0, 1]) {
    const a = lerp(-1.25, 1.25, i / 8), x = 0.375 + Math.cos(a) * 0.145, z = Math.sin(a) * 0.165, l = (0.062 + 0.035 * ((i + up) % 2)) * (up ? 1 : 1.15), y = up ? 0.035 : -0.125;
    m.tube([[x, y, z], [x + 0.004, y + (up ? -l : l), z]], (t) => 0.0125 * (1 - t * 0.9), 4, em('#e8fbff', 0.35));
  }
  m.eye(0.30, 0.10, 0.182, 0.052, { white: em('#7ff6ff', 0.8), iris: em('#d8ffff', 0.9) });
  m.tube([[0.22, 0.25, 0], [0.26, 0.40, 0], [0.40, 0.48, 0], [0.54, 0.42, 0], [0.585, 0.34, 0]], (t) => 0.014 * (1 - t * 0.4), 5, '#5668c0', (t) => [0, 0, 0, t * 0.03]);
  m.ball([0.59, 0.30, 0], 0.048, em('#bffff6', 1.4), { ws: 8, hs: 6, anim: () => [0, 0, 0, 0.03] });
  return m;
}
function dumbo() {
  const m = new Mesher(), c1 = '#a887dc', c2 = '#7f62bd';
  m.ball([0, 0.10, 0], [0.235, 0.255, 0.235], (x, y) => em(mixc(c2, '#c9adf0', y * 0.5 + 0.5), 0.10), { ws: 18, hs: 12, anim: () => [0, 0, 0.12, 0] });
  for (const s of [-1, 1]) { m.ball([0, 0.29, s * 0.235], [0.055, 0.105, 0.115], (x, y) => em(mixc(c1, '#d8c2f7', y * 0.5 + 0.5), 0.12), { ws: 10, hs: 7, anim: (p) => [0, Math.max(0, Math.abs(p[2]) - 0.15) * 0.9, 0, 0] }); }
  for (let i = 0; i < 8; i++) {
    const a = (i + 0.5) / 8 * TAU, c = Math.cos(a), s = Math.sin(a), pts = [];
    for (let j = 0; j <= 5; j++) { const t = j / 5; pts.push([c * (0.10 + t * 0.25), -0.03 - Math.sin(t * 2.5) * 0.17 + t * t * 0.05, s * (0.10 + t * 0.25)]); }
    m.tube(pts, (t) => 0.068 * (1 - t * 0.66), 7, (t, q) => em(mixc(c1, '#e2c9f2', Math.sin(q) < -0.3 ? 0.8 : t * 0.3), 0.08), (t) => [0, 0, t * 0.55, t * 0.05]);
  }
  for (const s of [-1, 1]) m.eye(0.165, 0.10, 0.155 * s, 0.042, { one: true, white: '#14101f', iris: '#14101f' });
  // 眼睛同時朝鏡頭側（+x 與 ±z）
  return m;
}
function oarfish() {
  const n = 34, m = new Mesher(), R = [];
  for (let i = 0; i <= n; i++) { const u = i / n; const h = 0.036 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.12 + u * 0.88)), 0.5) + 0.002; R.push({ x: 0.5 - u, h: h, w: h * 0.42, u }); }
  const wv = (x) => [0.035 + (0.5 - x) * 0.045, 0, 0, 0];
  m.loft(R, 8, (u, a, p, sy) => { const st = Math.sin(u * 90) > 0.6 ? 0.25 : 0; return em(mixc('#dfe9f6', '#8fa4c8', sy * 0.4 + 0.3 + st), 0.18); }, (u, p) => wv(p[0]));
  const pts = []; for (let i = 0; i <= n; i++) { const u = i / n * 0.97; pts.push([0.47 - u, 0.045 + 0.022 * Math.sin(i * 1.7), 0]); }
  m.blade(pts, () => 0.018, [0, 1, 0], (t, s) => em(s > 0 ? '#ff5d6c' : '#e23a55', 0.25), (t, p) => wv(p[0]));
  for (let i = 0; i < 6; i++) { const x = 0.47 - i * 0.014; m.tube([[x, 0.03, 0], [x - 0.02 - i * 0.004, 0.10, 0], [x - 0.06 - i * 0.01, 0.15 - i * 0.012, 0]], (t) => 0.004 + t * 0.003, 4, em('#ff5d6c', 0.3), (t, p) => wv(p[0])); }
  for (const s of [-1, 1]) m.tube([[0.42, -0.03, s * 0.01], [0.36, -0.10, s * 0.03], [0.25, -0.13, s * 0.04]], (t) => 0.0035 + (t > 0.8 ? 0.006 : 0), 4, em('#ff5d6c', 0.3), (t, p) => wv(p[0]));
  m.eye(0.468, 0.006, 0.013, 0.012);
  return m;
}
function shark(o) {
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
const megamouth = () => {
  const m = shark({ prof: [[0, 0.075, 0.085, 0.10], [0.06, 0.105, 0.12, 0.125], [0.25, 0.125, 0.12, 0.12], [0.55, 0.09, 0.085, 0.075], [0.85, 0.034, 0.032, 0.03], [1, 0.02, 0.02, 0.014]], fin: '#46547e', col: (u, sy) => belly(mixc('#3d4a78', '#5c6ca0', sy * 0.5 + 0.4), '#c5cde2', sy, 0.95), eye: [0.42, 0.035, 0.108, 0.013] });
  m.ball([0.475, -0.028, 0], [0.05, 0.055, 0.105], '#1a1530', { ws: 12, hs: 6 });
  m.blade(Array.from({ length: 9 }, (_, i) => { const a = lerp(-1.45, 1.45, i / 8); return [0.475 + Math.cos(a) * 0.052, 0.018, Math.sin(a) * 0.108]; }), () => 0.008, [0, 1, 0], em('#dff4ff', 0.7));
  return m;
};
function squid() {
  const m = new Mesher(), c1 = '#c4495c', c2 = '#f0a59c';
  const P = spline([[0, 0.006, 0.006], [0.2, 0.055, 0.055], [0.55, 0.085, 0.085], [0.95, 0.072, 0.072], [1, 0.05, 0.05]]);
  m.loft(Array.from({ length: 13 }, (_, i) => { const u = i / 12, q = P(u); return { x: 0.5 - u * 0.52, h: q[0], w: q[1], u }; }), 12, (u, a, p, sy) => em(belly(mixc(c1, c2, 0.25 + 0.3 * Math.sin(u * 40) * Math.sin(a * 5)), '#ffd9cf', sy, 0.6), 0.08), () => [0, 0, 0.03, 0]);
  for (const s of [-1, 1]) wing(m, (t) => [0.40 - t * 0.05, 0.012, s * (0.02 + t * 0.15)], (t) => 0.115 * Math.pow(1 - t, 0.6) + 0.004, () => 0.006, 6, (t) => mixc(c1, c2, t), (t) => [0, t * 0.10, 0, 0], 6);
  m.ball([-0.065, 0, 0], [0.065, 0.058, 0.062], mixc(c1, c2, 0.3), { ws: 10, hs: 7 });
  m.eye(-0.06, 0.006, 0.058, 0.030, { white: em('#f8f2d8', 0.2) });
  for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * TAU, pts = []; for (let j = 0; j <= 6; j++) { const t = j / 6; pts.push([-0.11 - t * 0.26, Math.sin(a) * (0.032 + 0.045 * Math.sin(t * 2.6)), Math.cos(a) * (0.032 + 0.045 * Math.sin(t * 2.6))]); } m.tube(pts, (t) => 0.016 * (1 - t * 0.8), 5, (t) => mixc(c1, c2, t), (t) => [0.02 + t * 0.03, 0, 0, t * 0.02]); }
  for (const s of [-1, 1]) { const pts = []; for (let j = 0; j <= 9; j++) { const t = j / 9; pts.push([-0.11 - t * 0.42, 0.03 * Math.sin(t * 5 + s), s * (0.02 + 0.03 * Math.sin(t * 4))]); } m.tube(pts, (t) => (t > 0.82 ? 0.017 : 0.0075), 5, (t) => (t > 0.82 ? hex('#ffd0c4') : hex(c1)), (t) => [0.02 + t * 0.06, 0, 0, t * 0.03]); }
  return m;
}
function gulper() {
  const m = new Mesher(), c = '#2b2f5e', c2 = '#5560a8';
  const P = spline([[0, 0.05, 0.02, 0.055], [0.08, 0.075, 0.03, 0.085], [0.20, 0.06, 0.05, 0.075], [0.30, 0.040, 0.040, 0.045], [0.6, 0.018, 0.018, 0.018], [1, 0.004, 0.004, 0.004]]);
  const wv = (x) => [0.02 + Math.pow(0.5 - x, 1.4) * 0.13, 0, 0, 0];
  m.loft(Array.from({ length: 24 }, (_, i) => { const u = Math.pow(i / 23, 1.2), q = P(u); return { x: 0.5 - u, ht: q[0], hb: q[1], w: q[2], u }; }), 10, (u, a, p, sy) => mixc(c, c2, sy * 0.4 + 0.25), (u, p) => wv(p[0]));
  // 囊袋狀大嘴
  m.ball([0.385, -0.055, 0], [0.125, 0.115, 0.088], (x, y) => mixc('#141636', '#4a4f96', 0.5 + y * 0.5 - x * 0.3), { ws: 14, hs: 9 });
  m.ball([0.455, -0.015, 0], [0.060, 0.030, 0.074], '#0a0a1e', { ws: 10, hs: 5 });
  m.eye(0.475, 0.045, 0.040, 0.011);
  m.ball([-0.5, 0, 0], 0.018, em('#ff8fb8', 1.3), { ws: 6, hs: 5, anim: () => wv(-0.5) });
  for (let i = 0; i < 9; i++) m.ball([0.16 - i * 0.055, 0.008, 0], [0.007, 0.007, 0.040 - i * 0.003], em('#7fe8ff', 1), { ws: 5, hs: 3, anim: (p) => wv(p[0]) });
  return m;
}
function lantern() {
  const m = fish({
    rings: 9, seg: 8, body: 0.78, prof: [[0, 0.05, 0.05, 0.05], [0.12, 0.115, 0.12, 0.08], [0.4, 0.12, 0.13, 0.075], [0.8, 0.05, 0.05, 0.03], [1, 0.035, 0.035, 0.015]],
    col: (u, sy) => mixc('#3c5a9c', '#93b4e6', sy < 0 ? 0.6 : 0.2), finCol: '#6f94d6', tail: { p: FORK(0.2, 0.15), s: 2 }, fins: [{ p: [[0.08, 0.11], [0.02, 0.19], [-0.06, 0.10]], s: 2 }], eye: [0.38, 0.03, 0.068, 0.042],
  });
  for (let i = 0; i < 6; i++) for (const s of [-1, 1]) m.ball([0.27 - i * 0.085, -0.070 + i * 0.006, s * (0.066 - i * 0.006)], 0.017, em('#9dfff0', 1.4), { ws: 5, hs: 3, anim: () => [0.01 + i * 0.008, 0, 0, 0] });
  return m;
}
function hatchet() {
  return fish({
    rings: 9, seg: 8, body: 0.74, prof: [[0, 0.06, 0.05, 0.04], [0.15, 0.16, 0.22, 0.06], [0.42, 0.19, 0.30, 0.055], [0.62, 0.12, 0.17, 0.035], [0.8, 0.05, 0.05, 0.02], [1, 0.04, 0.04, 0.012]],
    col: (u, sy) => (sy < -0.8 ? em('#7de9ff', 1) : em(mixc('#cfdbea', '#5b6f9c', sstep(0.2, 1, sy)), 0.18)), finCol: '#a9bcd8', tail: { p: FORK(0.2, 0.17), s: 2 }, fins: [{ p: [[0.06, 0.17], [-0.02, 0.27], [-0.09, 0.13]], s: 2 }], eye: [0.36, 0.07, 0.048, 0.055],
  });
}
function isopod() {
  const m = new Mesher(), N = 9;
  for (let i = 0; i < N; i++) { const u = i / (N - 1), w = 0.21 * Math.pow(Math.sin(Math.PI * (0.16 + u * 0.72)), 0.6), x = 0.36 - u * 0.68; m.ball([x, 0.055, 0], [0.066, 0.125 * (0.72 + 0.4 * Math.sin(u * 2.8)), w], (a, y, z) => mixc('#8a7f9c', '#d9cfe0', y * 0.5 + 0.35 + (a > 0.2 ? 0.15 : 0)), { ws: 14, hs: 6, y0: -0.25 }); }
  m.fin([[0, -0.10], [0.14, -0.13], [0.18, 0], [0.14, 0.13], [0, 0.10]], [-0.33, 0.05, 0], [-1, -0.1, 0], [0, 0, 1], '#b3a6c2');
  for (let i = 0; i < 7; i++) for (const s of [-1, 1]) { const x = 0.25 - i * 0.085; m.tube([[x, 0.04, s * 0.14], [x + 0.01, 0.05, s * 0.23], [x - 0.02, -0.02, s * 0.27]], (t) => 0.012 * (1 - t * 0.5), 4, '#a394b4', (t) => [0, t * 0.02, 0, 0]); }
  for (const s of [-1, 1]) m.tube([[0.41, 0.07, s * 0.05], [0.50, 0.10, s * 0.11], [0.56, 0.06, s * 0.22]], (t) => 0.008 * (1 - t * 0.6), 4, '#c5b8d2', (t) => [0, 0, 0, t * 0.02]);
  m.eye(0.395, 0.085, 0.085, 0.024, { white: em('#bff2ff', 0.5) });
  return m;
}
function coelacanth() {
  return (() => {
    const c = (u, sy) => { const sp = Math.sin(u * 47 + Math.sin(sy * 9) * 2) * Math.sin(sy * 7 + u * 20) > 0.62; return sp ? hex('#c3d0ea') : mixc('#2f4c8c', '#5877bd', sy * 0.4 + 0.4); };
    const m = fish({
      rings: 24, seg: 16, wave: 0.05, body: 0.80, prof: [[0, 0.05, 0.06, 0.05], [0.12, 0.12, 0.12, 0.095], [0.4, 0.145, 0.145, 0.10], [0.75, 0.10, 0.10, 0.055], [1, 0.07, 0.07, 0.02]], col: c, finCol: '#3f61a8',
      fins: [{ p: [[0.12, 0.13], [0.08, 0.27], [-0.02, 0.24], [-0.02, 0.13]] }, { p: [[-0.10, 0.10], [-0.16, 0.23], [-0.22, 0.17], [-0.19, 0.08]] }, { p: [[-0.10, -0.10], [-0.17, -0.23], [-0.22, -0.16], [-0.19, -0.08]] }, { p: [[0.05, -0.13], [-0.02, -0.25], [-0.07, -0.20], [-0.04, -0.12]] }],
      tail: { p: [[0, 0.06], [0.08, 0.15], [0.17, 0.12], [0.18, 0.035], [0.235, 0.0], [0.18, -0.035], [0.17, -0.12], [0.08, -0.15], [0, -0.06]] }, pec: { at: [0.22, -0.04, 0.09], p: [[0, -0.02], [0.10, -0.03], [0.19, -0.05], [0.20, 0.05], [0.10, 0.03], [0, 0.02]] }, eye: [0.385, 0.035, 0.085, 0.024], eyeOpt: { white: em('#d8f7c0', 0.3) },
    });
    return m;
  })();
}
/* ===== 珊瑚礁 ===== */
function clown() {
  const W = [[0.21, 0.31], [0.50, 0.63], [0.87, 0.94]], e = 0.022;
  return fish({
    rings: 14, seg: 14, body: 0.80, stops: W.flatMap(([a, b]) => [a - e, a, b, b + e]),
    prof: [[0, 0.05, 0.05, 0.05], [0.10, 0.135, 0.125, 0.095], [0.36, 0.205, 0.195, 0.115], [0.62, 0.175, 0.17, 0.085], [0.88, 0.085, 0.085, 0.04], [1, 0.075, 0.075, 0.02]],
    col: (u, sy) => { for (const [a, b] of W) { if (inb(u, a, b)) return hex('#fffaf2'); if (inb(u, a - e, b + e)) return hex('#2a1a1c'); } return belly('#ff7420', '#ffb25e', sy, 0.7); },
    fins: [{ p: [[0.22, 0.17], [0.12, 0.275], [0.02, 0.235], [-0.08, 0.27], [-0.18, 0.20], [-0.21, 0.09]], c: (x, y) => (y > 0.235 ? hex('#33201e') : hex('#ff8a35')) }, { p: [[-0.02, -0.17], [-0.10, -0.265], [-0.19, -0.18], [-0.20, -0.09]], c: (x, y) => (y < -0.225 ? hex('#33201e') : hex('#ff8a35')) }, { p: [[0.16, -0.17], [0.08, -0.27], [0.03, -0.17]], c: '#ff8a35' }],
    tail: { p: ROUND(0.19, 0.145), c: (x, y) => (Math.abs(y) > 0.105 || x < -0.425 ? hex('#33201e') : hex('#ff8a35')) }, pec: { at: [0.16, -0.02, 0.105], p: PEC.map((q) => [q[0] * 1.05, q[1] * 1.6]), c: (a) => (a > 0.12 ? hex('#3a2422') : hex('#ff9a4a')) }, eye: [0.385, 0.045, 0.082, 0.034],
  });
}
function blueTang() {
  return fish({
    rings: 26, seg: 18, body: 0.80, prof: [[0, 0.04, 0.05, 0.03], [0.10, 0.14, 0.13, 0.06], [0.38, 0.235, 0.225, 0.075], [0.68, 0.165, 0.165, 0.05], [0.90, 0.055, 0.055, 0.022], [1, 0.05, 0.05, 0.014]],
    col: (u, sy) => {
      const band = sstep(0.10, 0.16, u) * (Math.abs(sy - (0.70 - Math.abs(u - 0.5) * 0.5)) < 0.27 ? 1 : 0), loop = u > 0.42 && u < 0.86 && sy < 0.62 && sy > -0.02 - (u - 0.42) * 0.3, hole = u > 0.46 && u < 0.68 && sy > 0.10 && sy < 0.42;
      if (u > 0.83 && Math.abs(sy) < 0.55 + (u - 0.83) * 3) return hex('#ffd83a');
      return (band && u < 0.86) || (loop && !hole) ? hex('#10143c') : mixc('#1d50e8', '#4f86ff', sstep(0, -1, sy) * 0.6);
    },
    fins: [{ p: [[0.26, 0.17], [0.12, 0.285], [-0.06, 0.275], [-0.21, 0.13], [-0.18, 0.09]], c: (x, y) => (y > 0.255 ? hex('#10143c') : hex('#2f66f2')) }, { p: [[0.05, -0.21], [-0.06, -0.265], [-0.20, -0.13], [-0.18, -0.09]], c: '#2f66f2' }],
    tail: { p: [[0, 0.04], [0.06, 0.11], [0.19, 0.175], [0.15, 0.06], [0.145, -0.06], [0.19, -0.175], [0.06, -0.11], [0, -0.04]], c: (x, y) => (Math.abs(y) > 0.13 ? hex('#10143c') : hex('#ffdc45')) }, pec: { at: [0.16, -0.01, 0.07], p: PEC.map((q) => [q[0], q[1] * 1.5]), c: (a) => (a > 0.10 ? hex('#ffdc45') : hex('#2f66f2')) }, eye: [0.375, 0.055, 0.05, 0.026],
  });
}
const yellowTang = () => fish({
  rings: 14, seg: 12, body: 0.80, prof: [[0, 0.022, 0.03, 0.02], [0.10, 0.07, 0.07, 0.045], [0.38, 0.22, 0.22, 0.065], [0.66, 0.18, 0.18, 0.045], [0.9, 0.05, 0.05, 0.02], [1, 0.045, 0.045, 0.012]], col: (u, sy) => mixc('#ffd21f', '#fff07a', Math.abs(sy) * 0.5),
  fins: [{ p: [[0.24, 0.11], [0.12, 0.31], [-0.05, 0.345], [-0.20, 0.20], [-0.22, 0.05]], c: (x, y) => mixc('#ffc61a', '#ffec70', y * 3) }, { p: [[0.14, -0.17], [0.02, -0.30], [-0.14, -0.26], [-0.22, -0.05]], c: '#ffcf28' }], tail: { p: FORK(0.18, 0.16, 0.15), c: '#ffe04a' }, pec: { at: [0.14, 0, 0.06], p: PEC, c: '#ffe873' }, eye: [0.35, 0.055, 0.042, 0.025],
});
const butterfly = () => fish({
  rings: 22, seg: 14, body: 0.80, stops: [0.17, 0.25], prof: [[0, 0.018, 0.02, 0.014], [0.09, 0.035, 0.035, 0.025], [0.17, 0.12, 0.11, 0.05], [0.42, 0.255, 0.24, 0.07], [0.70, 0.20, 0.19, 0.045], [0.92, 0.055, 0.055, 0.02], [1, 0.05, 0.05, 0.012]],
  col: (u, sy) => { if (inb(u, 0.17, 0.25)) return hex('#22202c'); if (u > 0.74) return hex('#ffc62a'); if (u > 0.3) { const q = sy > 0 ? u * 9 + sy * 3 : u * 9 - sy * 3; if (Math.sin(q * 4.2) > 0.62) return hex('#6f7588'); } return mixc('#ffffff', '#fff3c4', u); },
  fins: [{ p: [[0.18, 0.19], [0.06, 0.32], [-0.10, 0.33], [-0.24, 0.24], [-0.24, 0.05]], c: (x, y) => (x < -0.13 && x > -0.21 && y > 0.23 ? hex('#22202c') : hex(x < -0.02 ? '#ffb91f' : '#ffe9a8')) }, { p: [[0.05, -0.22], [-0.08, -0.31], [-0.22, -0.20], [-0.24, -0.05]], c: '#ffb91f' }], tail: { p: ROUND(0.17, 0.12), c: '#ffd34d' }, pec: { at: [0.13, -0.02, 0.06], p: PEC, c: '#fff1c2' }, eye: [0.33, 0.05, 0.047, 0.024],
});
const sergeant = () => fish({
  rings: 24, seg: 12, body: 0.78, prof: [[0, 0.04, 0.045, 0.03], [0.10, 0.12, 0.115, 0.06], [0.38, 0.205, 0.20, 0.075], [0.70, 0.15, 0.145, 0.05], [0.92, 0.055, 0.055, 0.02], [1, 0.05, 0.05, 0.012]],
  col: (u, sy) => { for (const c of [0.24, 0.40, 0.56, 0.72, 0.88]) if (Math.abs(u - c) < 0.034) return hex('#1e2a48'); return mixc('#e6f4f2', '#ffd84a', clamp(sy * 1.1 + 0.05, 0, 1) * (u > 0.14 && u < 0.8 ? 1 : 0.35)); },
  fins: [{ p: [[0.18, 0.16], [0.06, 0.26], [-0.08, 0.27], [-0.20, 0.17], [-0.20, 0.06]], c: '#c9d9a0' }, { p: [[0.0, -0.18], [-0.09, -0.25], [-0.19, -0.13], [-0.19, -0.05]], c: '#b8ccd8' }],
  tail: { p: FORK(0.19, 0.14, 0.4), c: '#a9bccb' }, pec: { at: [0.14, -0.01, 0.07], p: PEC, c: '#eef6f4' }, eye: [0.37, 0.05, 0.05, 0.028],
});
function anthias() {
  return fish({
    rings: 9, seg: 9, body: 0.72, prof: [[0, 0.045, 0.04, 0.04], [0.12, 0.105, 0.10, 0.065], [0.4, 0.135, 0.13, 0.07], [0.8, 0.055, 0.05, 0.025], [1, 0.04, 0.04, 0.012]], col: (u, sy) => mixc(mixc('#ff9ab0', '#ffb98a', u), '#ffe6dc', sstep(0.1, -1, sy) * 0.7), finCol: '#ffb0c4',
    fins: [{ p: [[0.18, 0.12], [0.13, 0.27], [0.08, 0.18], [-0.14, 0.17], [-0.17, 0.06]], s: 3 }, { p: [[-0.03, -0.11], [-0.10, -0.19], [-0.16, -0.05]], s: 2 }], tail: { p: FORK(0.28, 0.19, 0.6), c: (x, y) => mixc('#ffb0c4', '#d79af0', Math.abs(y) * 5), s: 2 }, eye: [0.38, 0.03, 0.055, 0.028],
  });
}
function turtle() {
  const m = new Mesher(), r = new Rng(4);
  // 背甲：盾片紋路
  const cells = [[0.20, 0], [0.04, 0], [-0.12, 0], [-0.26, 0], [0.16, 0.16], [0.0, 0.19], [-0.16, 0.16], [0.16, -0.16], [0.0, -0.19], [-0.16, -0.16], [0.29, 0.10], [0.29, -0.10], [-0.29, 0.10], [-0.29, -0.10], [0.05, 0.29], [-0.10, 0.28], [0.18, 0.26], [0.05, -0.29], [-0.10, -0.28], [0.18, -0.26]];
  const carap = (x, y, z) => { const px = x * 0.35, pz = z * 0.29; let d1 = 9, d2 = 9; for (const c of cells) { const d = Math.hypot(px - c[0], pz - c[1]); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; } const e = d2 - d1; return e < 0.022 ? hex('#e2c98a') : mixc('#7d5a35', '#a87c48', clamp(1 - d1 * 9 + 0.4, 0, 1)); };
  m.ball([-0.03, 0.03, 0], [0.35, 0.135, 0.29], carap, { ws: 40, hs: 20, y0: -0.12 });
  m.ball([-0.03, 0.022, 0], [0.345, 0.075, 0.285], (x, y) => mixc('#f3e6b8', '#d9c78a', y + 1), { ws: 22, hs: 6, y1: 0.05 });
  const skin = (t, c, s) => { const sp = Math.sin(t * 31) * Math.sin(c * 5 + t * 14) > 0.15; return s < -0.3 ? hex('#e6e6b4') : sp ? hex('#5f8a58') : hex('#a8c48a'); };
  for (const s of [-1, 1]) {
    wing(m, (t) => [0.20 - t * t * 0.26 + t * 0.10, 0.01 - t * 0.02, s * (0.18 + t * 0.40)], (t) => 0.075 * (1 - t * 0.62) + 0.012 * Math.sin(t * 3), (t) => 0.020 * (1 - t * 0.6), 9, skin, (t) => [0, t * t * 0.34, 0, 0], 8);
    wing(m, (t) => [-0.28 - t * 0.14, 0, s * (0.14 + t * 0.13)], (t) => 0.055 * (1 - t * 0.35), () => 0.014, 5, skin, (t) => [0, -t * 0.10, 0, 0], 8);
  }
  m.loft([{ x: 0.28, h: 0.055, w: 0.06, y: 0.02 }, { x: 0.36, h: 0.055, w: 0.055, y: 0.035 }, { x: 0.43, h: 0.072, w: 0.066, y: 0.05 }, { x: 0.50, h: 0.066, w: 0.058, y: 0.05 }, { x: 0.545, h: 0.036, w: 0.034, y: 0.036 }, { x: 0.56, h: 0.01, w: 0.01, y: 0.03 }], 12, (u, a, p, sy) => (sy < -0.35 ? hex('#ecebc0') : Math.sin(p[0] * 90) * Math.sin(a * 5) > 0.1 ? hex('#6a9460') : hex('#aeca90')));
  m.eye(0.485, 0.072, 0.052, 0.021);
  return m;
}
function seahorse() {
  const m = new Mesher(), c1 = '#ffc24a', c2 = '#ff8f3a';
  const pts = [[0.02, 0.30], [-0.03, 0.22], [-0.02, 0.12], [0.03, 0.02], [0.03, -0.08], [-0.02, -0.18], [-0.05, -0.27], [-0.02, -0.36], [0.05, -0.39], [0.10, -0.34], [0.075, -0.285], [0.04, -0.305]].map((q) => [q[0], q[1], 0]);
  const rr = [0.050, 0.046, 0.066, 0.088, 0.082, 0.052, 0.038, 0.029, 0.022, 0.017, 0.012, 0.008];
  const dense = []; const R = []; for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < 3; k++) { const t = k / 3; dense.push([lerp(pts[i][0], pts[i + 1][0], t), lerp(pts[i][1], pts[i + 1][1], t), 0]); R.push(lerp(rr[i], rr[i + 1], t) * (k === 0 ? 1.10 : 0.96)); }
  m.tube(dense, (t) => R[Math.round(t * (R.length - 1))], 9, (t, a, p) => (Math.round(t * (R.length - 1)) % 3 === 0 ? mixc(c2, '#fff0b0', 0.35) : mixc(c1, c2, t * 0.7)), (t) => [0, 0, 0, t * 0.03]);
  m.ball([0.045, 0.335, 0], [0.072, 0.060, 0.046], c1, { ws: 10, hs: 7 });
  m.tube([[0.09, 0.325, 0], [0.16, 0.300, 0], [0.205, 0.285, 0]], (t) => 0.021 + (t > 0.9 ? 0.006 : 0), 7, c1);
  for (let i = 0; i < 4; i++) m.ball([0.045 - i * 0.022, 0.395 - i * 0.012, 0], 0.017, c2, { ws: 5, hs: 4 });
  m.fin([[0, -0.07], [0.11, -0.05], [0.12, 0.05], [0, 0.07]], [-0.055, -0.03, 0], [-1, 0.1, 0], [0, 1, 0], (a) => mixc('#ffe28a', '#fff6cf', a * 8), (p, a) => [a * 0.5, 0, 0, 0]);
  m.eye(0.062, 0.345, 0.038, 0.019);
  return m;
}
function lionfish() {
  const st = (u, sy) => (Math.sin(u * 46) > 0.05 ? mixc('#b8432e', '#8c2c26', sy * 0.5 + 0.5) : hex('#fff1e2'));
  const m = fish({ rings: 30, seg: 12, body: 0.72, wave: 0.05, prof: [[0, 0.04, 0.045, 0.045], [0.14, 0.115, 0.11, 0.085], [0.42, 0.135, 0.125, 0.085], [0.8, 0.06, 0.055, 0.03], [1, 0.045, 0.045, 0.014]], col: st, tail: { p: ROUND(0.22, 0.14), c: (x) => (Math.sin(x * 90) > 0 ? hex('#ffe9d6') : hex('#e58a68')) }, eye: [0.36, 0.045, 0.078, 0.024] });
  for (let i = 0; i < 12; i++) { const x = 0.24 - i * 0.034, h = 0.24 + 0.05 * Math.sin(i / 11 * 3); m.tube([[x, 0.11, 0], [x - 0.02, 0.11 + h * 0.6, 0], [x - 0.05, 0.11 + h, 0]], (t) => 0.007 * (1 - t * 0.6), 4, (t) => (Math.sin(t * 16) > 0 ? hex('#b8432e') : hex('#fff1e2')), (t) => [0.015, 0, 0, t * 0.02]); m.fin([[0, 0], [0.012, 0.13], [-0.03, 0.12], [-0.035, 0]], [x, 0.10, 0], [1, 0, 0], [0, 1, 0], '#f2a88a', () => [0.015, 0, 0, 0.005], 1); }
  for (const s of [-1, 1]) for (let i = 0; i < 9; i++) {
    const a = lerp(-0.9, 0.95, i / 8), L = 0.34 + 0.05 * Math.sin(i * 2), pts = [0, 0.35, 0.7, 1].map((t) => [0.17 - t * L * 0.62, -0.03 + Math.sin(a) * t * L, s * (0.08 + t * L * 0.62 * (0.6 + 0.4 * Math.cos(a)))]);
    m.blade(pts, (t) => 0.020 * (1 - t * 0.35), [0.25, 0.95 * Math.cos(a), 0.1], (t) => (Math.sin(t * 17 + i) > 0 ? hex('#c9553c') : hex('#ffeedd')), (t) => [0.01, t * 0.08, 0, t * 0.02]);
  }
  return m;
}
function puffer() {
  const m = new Mesher(), r = new Rng(9);
  const c = (x, y, z) => { const sp = Math.sin(x * 9 + 1) * Math.sin(z * 8) * Math.sin(y * 6 + 2) > 0.28 && y > -0.1; return y < -0.25 ? hex('#fffaf0') : sp ? hex('#6f4a34') : mixc('#e8c078', '#fff0c8', sstep(0.6, -0.3, y)); };
  // pulse 權重供「膨脹」使用
  m.ball([0.04, 0, 0], [0.30, 0.235, 0.225], c, { ws: 26, hs: 16, anim: (p) => [0.004, 0, 0, 0] });
  for (let i = 0; i < 70; i++) { const y = 1 - (i + 0.5) / 70 * 2, th = i * 2.39996, q = Math.sqrt(1 - y * y), d = [Math.cos(th) * q, y, Math.sin(th) * q]; if (d[0] > 0.80 || d[0] < -0.88) continue; const b = [0.04 + d[0] * 0.292, d[1] * 0.228, d[2] * 0.218]; m.tube([b, [b[0] + d[0] * 0.05 - 0.022, b[1] + d[1] * 0.05, b[2] + d[2] * 0.05]], (t) => 0.0075 * (1 - t * 0.85), 3, '#fff6e2'); }
  m.loft([{ x: -0.20, h: 0.10, w: 0.09 }, { x: -0.30, h: 0.055, w: 0.045 }, { x: -0.36, h: 0.042, w: 0.02 }], 9, '#ecc988', (u) => [0.02 + u * 0.03, 0, 0, 0]);
  m.fin([[0, 0.035], [0.12, 0.085], [0.15, 0], [0.12, -0.085], [0, -0.035]], [-0.35, 0, 0], [-1, 0, 0], [0, 1, 0], '#ffe6ac', () => [0.07, 0, 0, 0]);
  m.fin([[0, 0], [-0.03, 0.10], [-0.11, 0.09], [-0.10, 0]], [-0.17, 0.12, 0], [1, 0, 0], [0, 1, 0], '#ffe6ac', () => [0.04, 0, 0, 0]);
  for (const s of [-1, 1]) m.fin(PEC.map((q) => [q[0] * 0.95, q[1] * 1.9]), [0.05, -0.02, 0.215 * s], [-0.7, -0.05, 0.6 * s], [0, 1, 0.05], '#ffe6ac', (p, a) => [a * 1.2, 0, 0, 0]);
  m.ball([0.335, -0.02, 0], [0.032, 0.042, 0.052], '#ffd9c4', { ws: 8, hs: 5 });
  m.eye(0.225, 0.095, 0.150, 0.054);
  return m;
}
function gardenEel() {
  const m = new Mesher(), pts = [];
  for (let j = 0; j <= 12; j++) { const t = j / 12; pts.push([0.05 * Math.sin(t * 4) + (t > 0.8 ? (t - 0.8) * 0.75 : 0), -0.05 + t * 0.62 - (t > 0.86 ? (t - 0.86) * 0.9 : 0), 0]); }
  m.tube(pts, (t) => 0.024 * (t > 0.85 ? 1.15 : 1), 7, (t, a) => (Math.sin(t * 70) * Math.sin(a * 2 + t * 9) > 0.42 ? hex('#3a3540') : hex('#fff6e8')), (t) => [0, 0, 0, t * t * 0.10]);
  const e = pts[12]; m.eye(e[0] - 0.005, e[1] + 0.012, 0.019, 0.011, { anim: [0, 0, 0, 0.10] });
  return m;
}
function seaStar() {
  const m = new Mesher(), S = 50, cols = 6, b = m.count, R = (a) => lerp(0.34, 1, Math.pow(Math.abs(Math.cos(a * 2.5)), 1.5)) * 0.46;
  for (let j = 0; j <= cols; j++) for (let i = 0; i < S; i++) { const t = j / cols, a = i / S * TAU, e = R(a), rg = Math.pow(Math.abs(Math.cos(a * 2.5)), 8); m.vert(Math.cos(a) * e * t, 0.015 + 0.13 * Math.sqrt(1 - t * t * 0.98) * (0.6 + 0.4 * (1 - t)), Math.sin(a) * e * t, mixc('#f0764a', '#ffc58a', rg * 0.5 + (1 - t) * 0.2)); }
  for (let j = 0; j < cols; j++) for (let i = 0; i < S; i++) { const a = b + j * S + i, c = b + j * S + (i + 1) % S; m.idx.push(a, a + S, c, c, a + S, c + S); }
  for (let k = 0; k < 5; k++) for (let q = 0; q < 4; q++) { const a = k / 5 * TAU, d = 0.06 + q * 0.095; m.ball([Math.cos(a) * d, 0.135 - q * 0.020, Math.sin(a) * d], [0.026 - q * 0.003, 0.036 - q * 0.005, 0.026 - q * 0.003], '#4a2426', { ws: 6, hs: 4 }); }
  return m;
}
function nudibranch() {
  const m = new Mesher();
  m.loft(Array.from({ length: 15 }, (_, i) => { const u = i / 14, w = 0.155 * Math.pow(Math.sin(Math.PI * (0.05 + u * 0.92)), 0.6); return { x: 0.45 - u * 0.9, ht: w * 0.62 + 0.01, hb: 0.02, w, y: 0.03, u }; }), 18, (u, a, p, sy, sz) => { const q = Math.abs(sz); if (q > 0.90) return hex('#ff9a2e'); if (q > 0.74) return hex('#fffaf0'); if (Math.abs(q - 0.44) < 0.10) return hex('#1a1a30'); return mixc('#4f8cff', '#8fc0ff', sy); }, (u) => [0.02, 0.01, 0, 0]);
  for (const s of [-1, 1]) m.tube([[0.31, 0.10, s * 0.05], [0.34, 0.20, s * 0.07]], (t) => 0.020 * (1 - t * 0.45), 6, (t) => (t > 0.3 ? hex('#ff8a1e') : hex('#ffd9a0')));
  for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; m.blade([[-0.27, 0.10, 0], [-0.27 + Math.cos(a) * 0.05, 0.18, Math.sin(a) * 0.05], [-0.27 + Math.cos(a) * 0.09, 0.22, Math.sin(a) * 0.09]], (t) => 0.020 * (1 - t * 0.8), [-Math.sin(a), 0, Math.cos(a)], '#ff9a2e', (t) => [0, 0, 0, t * 0.05]); }
  return m;
}
/* ===== 淺海 ===== */
function ray(o) {
  const m = new Mesher(), S = 0.62, N = 26;
  const F = (a) => o.front(a), B = (a) => o.back(a);
  wing(m, (t) => { const z = (t * 2 - 1) * S, a = Math.abs(t * 2 - 1); return [(F(a) + B(a)) / 2, o.lift ? o.lift(a) : 0, z]; }, (t) => { const a = Math.abs(t * 2 - 1); return Math.max(0.004, (F(a) - B(a)) / 2); }, (t) => { const a = Math.abs(t * 2 - 1); return lerp(o.th || 0.075, 0.006, Math.pow(a, 0.75)); }, N, (t, c, s, p) => (s < -0.15 ? hex(o.belly || '#f4f8fa') : o.col(Math.abs(t * 2 - 1), c, p)), (t) => { const a = Math.abs(t * 2 - 1); return [0, Math.pow(a, 1.7) * 0.22, 0, 0]; }, 16);
  const tl = []; for (let i = 0; i <= 9; i++) { const t = i / 9; tl.push([B(0) + 0.03 - t * (o.tail || 0.5), 0.01 + t * 0.02, 0]); }
  m.tube(tl, (t) => 0.013 * (1 - t * 0.8), 5, o.tailCol || '#2c3c54', (t) => [t * 0.05, 0, 0, t * 0.02]);
  if (o.extra) o.extra(m);
  return m;
}
const manta = () => ray({
  front: (a) => lerp(0.24, -0.16, Math.pow(a, 1.35)), back: (a) => lerp(-0.22, -0.20, a) + 0.10 * Math.sin(a * Math.PI) * 0.9, th: 0.085, tail: 0.42,
  col: (a, c, p) => { const sh = a > 0.16 && a < 0.55 && c > 0.05 + a * 0.5 && c < 0.72; return sh ? hex('#e4edf2') : mixc('#2c4460', '#42607e', a); },
  extra: (m) => { for (const s of [-1, 1]) { m.tube([[0.21, 0.0, s * 0.085], [0.29, -0.01, s * 0.10], [0.365, -0.03, s * 0.075]], (t) => 0.030 * (1 - t * 0.5), 7, (t) => mixc('#2c4460', '#e4edf2', t * 0.5)); m.eye(0.215, 0.012, 0.125 * s, 0.020, { one: true }); } m.ball([0.225, -0.012, 0], [0.028, 0.028, 0.085], '#182434', { ws: 10, hs: 5 }); },
});
const eagleRay = () => ray({
  front: (a) => lerp(0.16, -0.20, Math.pow(a, 1.15)), back: (a) => lerp(-0.18, -0.225, a) + 0.05 * Math.sin(a * Math.PI), th: 0.08, tail: 0.85,
  col: (a) => mixc('#3a5470', '#54748f', a),
  extra: (m) => {
    m.loft([{ x: 0.10, h: 0.075, w: 0.085, y: 0.01 }, { x: 0.20, h: 0.072, w: 0.075, y: 0.01 }, { x: 0.27, h: 0.045, w: 0.055, y: -0.005 }, { x: 0.33, h: 0.016, w: 0.032, y: -0.018 }], 12, (u, a, p, sy) => (sy < -0.2 ? hex('#eef4f6') : hex('#41607c')));
    m.eye(0.20, 0.028, 0.070, 0.019);
    const r = new Rng(6); for (let i = 0; i < 62; i++) { const a = Math.sqrt(r.next()) * 0.92, s = r.sign(), f = lerp(0.16, -0.20, Math.pow(a, 1.15)), b = lerp(-0.18, -0.225, a) + 0.05 * Math.sin(a * Math.PI), c = r.r(-0.75, 0.75), x = (f + b) / 2 + c * (f - b) / 2, h = lerp(0.08, 0.006, Math.pow(a, 0.75)) * Math.sqrt(1 - c * c); m.ball([x, h, s * a * 0.62], [0.0135, 0.004, 0.0135], [1, 1, 1, 0.15], { ws: 6, hs: 2, anim: () => [0, Math.pow(a, 1.7) * 0.22, 0, 0] }); }
  },
});
const sardine = () => fish({
  rings: 8, seg: 8, body: 0.80, wave: 0.09, prof: [[0, 0.03, 0.03, 0.03], [0.15, 0.075, 0.085, 0.055], [0.45, 0.085, 0.105, 0.055], [0.85, 0.032, 0.035, 0.018], [1, 0.022, 0.022, 0.01]],
  col: (u, sy) => (sy > 0.45 ? hex('#3f7fb4') : sy > 0.12 ? hex('#8fc4e0') : em('#f2f8fc', 0.12)), finCol: '#8ab4cf', tail: { p: FORK(0.17, 0.12, 0.45), s: 2 }, fins: [{ p: [[0.04, 0.08], [-0.01, 0.145], [-0.07, 0.075]], s: 2 }], eye: [0.40, 0.012, 0.045, 0.022],
});
const tuna = () => fish({
  rings: 14, seg: 12, body: 0.83, wave: 0.055, prof: [[0, 0.012, 0.012, 0.012], [0.12, 0.085, 0.085, 0.07], [0.38, 0.135, 0.13, 0.098], [0.72, 0.075, 0.07, 0.05], [0.95, 0.018, 0.018, 0.02], [1, 0.014, 0.014, 0.016]],
  col: (u, sy) => (sy > 0.35 ? hex('#1f3f78') : sy > 0.12 ? hex('#4f80b8') : mixc('#cfdde8', '#f6fafc', -sy)), finCol: '#ffd23c',
  fins: [{ p: [[0.14, 0.12], [0.07, 0.19], [0.0, 0.12]], c: '#33548c' }, { p: [[-0.01, 0.11], [-0.10, 0.27], [-0.075, 0.09]] }, { p: [[-0.05, -0.09], [-0.14, -0.26], [-0.11, -0.06]] }, ...[0, 1, 2, 3].flatMap((i) => [{ p: [[-0.14 - i * 0.042, 0.065 - i * 0.012], [-0.17 - i * 0.042, 0.092 - i * 0.012], [-0.165 - i * 0.042, 0.055 - i * 0.012]], s: 1 }, { p: [[-0.14 - i * 0.042, -0.06 + i * 0.011], [-0.17 - i * 0.042, -0.088 + i * 0.011], [-0.165 - i * 0.042, -0.05 + i * 0.011]], s: 1 }])],
  tail: { p: [[0, 0.015], [0.06, 0.09], [0.15, 0.205], [0.10, 0.07], [0.075, 0], [0.10, -0.07], [0.15, -0.205], [0.06, -0.09], [0, -0.015]], c: '#2f5088' }, pec: { at: [0.20, -0.005, 0.09], p: [[0, -0.02], [0.13, -0.012], [0.22, 0.0], [0.10, 0.022], [0, 0.02]], c: '#33548c' }, eye: [0.40, 0.015, 0.062, 0.020],
});
function dolphin() {
  const m = fish({
    vertical: true, rings: 18, seg: 14, body: 0.88, wave: 0.10, prof: [[0, 0.014, 0.016, 0.02], [0.07, 0.026, 0.028, 0.030], [0.115, 0.055, 0.045, 0.05], [0.18, 0.088, 0.075, 0.078], [0.40, 0.108, 0.105, 0.095], [0.70, 0.066, 0.066, 0.05], [0.94, 0.022, 0.022, 0.016], [1, 0.016, 0.016, 0.012]],
    col: (u, sy) => (sy < -0.35 ? hex('#f3f7fa') : mixc('#9db6c9', '#5b7d9a', sstep(-0.3, 0.7, sy))), finCol: '#557893', fins: [{ p: [[0.06, 0.095], [-0.01, 0.20], [-0.065, 0.205], [-0.055, 0.075]] }], eye: [0.355, 0.012, 0.066, 0.013], eyeOpt: { white: '#1c2430' },
    tail: { p: [[0, 0.02], [0.04, 0.09], [0.12, 0.175], [0.105, 0.06], [0.085, 0], [0.105, -0.06], [0.12, -0.175], [0.04, -0.09], [0, -0.02]] },
  });
  for (const s of [-1, 1]) wing(m, (t) => [0.18 - t * 0.10, -0.06 - t * 0.06, s * (0.07 + t * 0.12)], (t) => 0.038 * (1 - t * 0.7), () => 0.007, 5, () => hex('#557893'), (t) => [0, t * 0.04, 0, 0], 6);
  return m;
}
function whaleShark() {
  const m = shark({
    prof: [[0, 0.055, 0.045, 0.105], [0.05, 0.075, 0.07, 0.125], [0.25, 0.115, 0.10, 0.125], [0.55, 0.09, 0.08, 0.085], [0.85, 0.036, 0.032, 0.035], [1, 0.02, 0.02, 0.016]], fin: '#3f6384', ps: 0.24,
    col: (u, sy) => (sy < -0.42 ? hex('#f2f6f6') : mixc('#3a5f82', '#547c9f', 0.5 - sy * 0.4)), dorsal: [[-0.02, 0.09], [-0.09, 0.20], [-0.13, 0.185], [-0.14, 0.06]], eye: [0.445, 0.0, 0.118, 0.011],
  });
  m.ball([0.495, -0.004, 0], [0.012, 0.016, 0.092], '#1d3146', { ws: 10, hs: 4 });
  const P = spline([[0, 0.055, 0.125], [0.05, 0.075, 0.125], [0.25, 0.115, 0.125], [0.55, 0.09, 0.085], [0.85, 0.036, 0.035], [1, 0.02, 0.016]]);
  for (let i = 0; i < 20; i++) for (let j = 0; j < 6; j++) { const u = 0.05 + i * 0.044, a = lerp(-0.08, Math.PI + 0.08, (j + (i % 2) * 0.5) / 5.5), q = P(u); if (u > 0.93) continue; const p = [0.5 - u * 0.84, Math.sin(a) * q[0] * 1.005, Math.cos(a) * q[1] * 1.005], s = 0.0078 * (1 - u * 0.35) * (i % 2 ? 0.8 : 1.1), v = 0.075 * (0.10 + u * u); m.ball(p, s, [0.96, 0.99, 1, 0.12], { ws: 5, hs: 3, anim: () => [v, 0, 0, 0] }); }
  return m;
}
function mola() {
  const m = fish({
    rings: 12, seg: 14, body: 0.72, wave: 0.018, prof: [[0, 0.05, 0.05, 0.035], [0.12, 0.15, 0.15, 0.075], [0.45, 0.265, 0.27, 0.105], [0.80, 0.23, 0.235, 0.06], [1, 0.20, 0.20, 0.022]], col: (u, sy) => mixc(mixc('#8aa3b5', '#b8ccd6', Math.abs(Math.sin(u * 19 + sy * 6)) * 0.4), '#eef4f5', sstep(0.2, -0.9, sy) * 0.8), finCol: '#7c97aa',
    tail: { p: [[0, 0.19], [0.055, 0.17], [0.075, 0.10], [0.065, 0.05], [0.085, 0], [0.065, -0.05], [0.075, -0.10], [0.055, -0.17], [0, -0.19]] }, eye: [0.33, 0.055, 0.082, 0.028], pec: { at: [0.12, 0.0, 0.10], p: PEC.map((q) => [q[0] * 0.8, q[1] * 1.7]) },
  });
  for (const s of [-1, 1]) m.fin([[0, 0], [-0.03, 0.20], [-0.09, 0.345], [-0.15, 0.32], [-0.16, 0.0]], [-0.06, 0.20 * s, 0], [1, 0, 0], [0, s, 0], (a, b) => mixc('#7c97aa', '#a9c0cc', b * 2.5), (p, a, b) => [b * 0.85, 0, 0, 0]);
  m.ball([0.495, 0.0, 0], [0.018, 0.026, 0.024], '#5f7888', { ws: 8, hs: 5 });
  return m;
}
const blacktip = () => {
  const tip = (x, y) => (y > 0.165 ? hex('#22262e') : hex('#a89a86'));
  return shark({ fin: '#a89a86', col: (u, sy) => (sy < -0.15 ? hex('#fbfaf4') : mixc('#c2b49c', '#8f8574', sy)), dorsalCol: tip, tailCol: (x, y) => (Math.abs(y) > 0.165 || y < -0.075 ? hex('#22262e') : hex('#a89a86')), pecCol: (t, s) => (t > 0.78 ? hex('#22262e') : s < 0 ? hex('#fbfaf4') : hex('#a89a86')) });
};
/* ===== 潮間帶 ===== */
function crab() { // 面向 +z（鏡頭），沿 x 橫行
  const m = new Mesher(), c1 = '#f0533a', c2 = '#ff8a62';
  m.ball([0, 0.17, 0], [0.245, 0.115, 0.17], (x, y, z) => mixc(y < -0.2 ? '#ffd2b0' : c1, c2, y * 0.6 + (Math.sin(x * 7) * Math.sin(z * 6) > 0.5 ? 0.45 : 0)), { ws: 20, hs: 12 });
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) { const a = -0.55 + i * 0.36, dz = -Math.sin(a) * 0.9, fl = 0.05 * (i % 2 ? 1 : -1); m.tube([[s * 0.19, 0.15, -0.02 + dz * 0.10], [s * 0.33, 0.235 - i * 0.008, -0.03 + dz * 0.20], [s * 0.41, 0.12, -0.03 + dz * 0.26], [s * 0.44, 0.0, -0.03 + dz * 0.28]], (t) => 0.026 * (1 - t * 0.65), 6, (t) => mixc(c1, '#a82c22', t * 0.7), (t) => [t * fl * 2.4, t * Math.abs(fl) * 0.5, 0, 0]); }
    // 大螯
    m.tube([[s * 0.19, 0.17, 0.09], [s * 0.30, 0.19, 0.17], [s * 0.30, 0.25, 0.23]], (t) => 0.036, 7, c1, (t) => [0, t * 0.05, 0, 0]);
    m.ball([s * 0.285, 0.30, 0.245], [0.076, 0.088, 0.055], (x, y) => mixc(c1, c2, y * 0.5 + 0.5), { ws: 12, hs: 8, anim: () => [0, 0.05, 0, 0] });
    for (const q of [-1, 1]) m.tube([[s * 0.285 + q * 0.042, 0.355, 0.25], [s * 0.285 + q * 0.062, 0.42, 0.255], [s * 0.285 + q * 0.016, 0.465, 0.26]], (t) => 0.026 * (1 - t * 0.75), 6, (t) => mixc(c2, '#fff0dc', t), () => [0, 0.05, 0, 0]);
    m.tube([[s * 0.075, 0.23, 0.12], [s * 0.08, 0.315, 0.135]], () => 0.014, 5, c1);
    m.ball([s * 0.08, 0.335, 0.14], 0.036, '#17131c', { ws: 9, hs: 7 }); m.ball([s * 0.08 + 0.012, 0.352, 0.168], 0.011, [1, 1, 1, 0.6], { ws: 5, hs: 3 });
  }
  m.blade([[-0.06, 0.135, 0.163], [0, 0.118, 0.170], [0.06, 0.135, 0.163]], () => 0.007, [0, 1, 0], '#8c241c');
  return m;
}
function urchin() {
  const m = new Mesher();
  m.ball([0, 0.14, 0], [0.175, 0.145, 0.175], (x, y) => mixc('#3a1f5c', '#6a3f9c', y * 0.5 + 0.5), { ws: 14, hs: 8 });
  for (let i = 0; i < 120; i++) { const y = 1 - (i + 0.5) / 120 * 1.55, th = i * 2.39996, q = Math.sqrt(Math.max(0, 1 - y * y)), d = [Math.cos(th) * q, y, Math.sin(th) * q], L = 0.27 + 0.05 * Math.sin(i * 7); m.tube([[d[0] * 0.15, 0.14 + d[1] * 0.12, d[2] * 0.15], [d[0] * (0.16 + L), 0.14 + d[1] * (0.13 + L), d[2] * (0.16 + L)]], (t) => 0.0125 * (1 - t * 0.85), 4, (t) => mixc('#5a2f8c', '#c79af0', t), (t) => [0, 0, 0, t * 0.022]); }
  return m;
}
function hermit() {
  const m = new Mesher(), sp = [], R = [];
  for (let i = 0; i <= 44; i++) { const t = i / 44, a = t * TAU * 2.6, r = 0.155 * (1 - t) + 0.012; sp.push([-0.06 - t * 0.13 + Math.cos(a) * r * 0.55, 0.22 + t * 0.22 + Math.sin(a) * r * 0.55 * 0.6, Math.sin(a) * r * 0.75 - 0.01]); R.push(0.150 * Math.pow(1 - t, 0.85) + 0.012); }
  m.tube(sp, (t) => R[Math.round(t * 44)], 12, (t, a) => mixc(Math.sin(a * 2 + t * 26) > 0.35 ? '#c9825c' : '#fbe6c8', '#ffffff', 0.12));
  const c1 = '#e8644a', c2 = '#ffa27e';
  m.ball([0.10, 0.12, 0.05], [0.09, 0.075, 0.075], c1, { ws: 10, hs: 7 });
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) m.tube([[0.10 - i * 0.02, 0.10, s * 0.06], [0.20 - i * 0.07, 0.16, s * 0.15 + 0.03], [0.24 - i * 0.09, 0.0, s * 0.19 + 0.03]], (t) => 0.021 * (1 - t * 0.6), 5, (t) => mixc(c1, c2, t), (t) => [t * 0.05 * (i % 2 ? 1 : -1), t * 0.02, 0, 0]);
  for (const s of [-1, 1]) { m.tube([[0.15, 0.10, s * 0.05 + 0.03], [0.24, 0.10, s * 0.08 + 0.04]], () => 0.024, 6, c1); m.ball([0.275, 0.105, s * 0.085 + 0.045], [0.052, 0.040, 0.034], c2, { ws: 9, hs: 6 }); m.tube([[0.15, 0.17, s * 0.028 + 0.05], [0.185, 0.245, s * 0.035 + 0.05]], () => 0.010, 5, c1); m.ball([0.19, 0.258, s * 0.035 + 0.05], 0.022, '#17131c', { ws: 7, hs: 5 }); m.tube([[0.16, 0.15, s * 0.02 + 0.05], [0.28, 0.22, s * 0.06 + 0.05], [0.36, 0.19, s * 0.10 + 0.05]], (t) => 0.005, 4, c2, (t) => [0, 0, 0, t * 0.03]); }
  return m;
}
function mudskipper() {
  const m = fish({
    rings: 12, seg: 10, body: 0.82, wave: 0.03, arch: () => 0.10, prof: [[0, 0.05, 0.05, 0.05], [0.10, 0.085, 0.07, 0.075], [0.35, 0.080, 0.070, 0.065], [0.8, 0.045, 0.04, 0.03], [1, 0.035, 0.035, 0.012]], col: (u, sy) => (sy < -0.3 ? hex('#efe3c2') : Math.sin(u * 40) * Math.sin(sy * 8) > 0.4 ? hex('#5fc3d8') : mixc('#8f7c58', '#b3a070', sy)),
    tail: { p: [[0, 0.13], [0.10, 0.18], [0.16, 0.10], [0.10, 0.03], [0, 0.07]], c: '#a8966a' }, fins: [{ p: [[0.18, 0.17], [0.14, 0.34], [0.04, 0.29], [0.0, 0.16]], c: (x, y) => (y > 0.27 ? hex('#ff8f5a') : hex('#7fb8c4')) }, { p: [[-0.05, 0.15], [-0.10, 0.25], [-0.22, 0.20], [-0.24, 0.13]], c: '#8fb8b4' }],
  });
  for (const s of [-1, 1]) { m.ball([0.40, 0.205, s * 0.032], 0.038, '#c9b98a', { ws: 8, hs: 6 }); m.eye(0.415, 0.212, s * 0.054, 0.024, { one: true }); wing(m, (t) => [0.20 + t * 0.04, 0.06 - t * 0.055, s * (0.06 + t * 0.12)], (t) => 0.025 + t * 0.028, () => 0.007, 4, () => hex('#b3a070'), (t) => [t * 0.02, 0, 0, 0], 6); }
  return m;
}
const flyingFish = () => {
  const m = fish({ rings: 10, seg: 9, body: 0.80, prof: [[0, 0.03, 0.03, 0.03], [0.14, 0.075, 0.07, 0.06], [0.45, 0.08, 0.08, 0.06], [0.85, 0.035, 0.035, 0.02], [1, 0.022, 0.022, 0.01]], col: (u, sy) => (sy > 0.1 ? hex('#2f6cb4') : hex('#f4fafc')), finCol: '#7fb8dc', tail: { p: [[0, 0.02], [0.13, 0.12], [0.09, 0.0], [0.18, -0.17], [0, -0.02]], s: 3 }, fins: [{ p: [[-0.10, 0.07], [-0.17, 0.13], [-0.21, 0.05]] }], eye: [0.40, 0.014, 0.052, 0.025] });
  for (const s of [-1, 1]) m.fin([[0, 0.05], [0.20, 0.07], [0.44, -0.05], [0.42, -0.14], [0.22, -0.18], [0, -0.05]], [0.17, 0.025, s * 0.05], [-0.20, 0.10, 0.97 * s], [1, 0, 0], (a) => mixc('#9fd2ee', '#e9f7ff', a * 2), (p, a) => [0, a * 0.16, 0, 0]);
  return m;
};
/* ===== 天空 ===== */
function bird(o) {
  const m = new Mesher();
  m.loft((o.bodyR || [[0.42, 0.012], [0.34, 0.052], [0.22, 0.072], [0.02, 0.088], [-0.18, 0.062], [-0.34, 0.022]]).map(([x, r]) => ({ x, h: r, w: r, y: x > 0.25 ? 0.025 : 0 })), 11, (u, a, p, sy) => o.body(u, sy, p));
  for (const s of [-1, 1]) wing(m, (t) => [0.06 + Math.sin(t * Math.PI * 0.9) * 0.10 - t * t * (o.sweep ?? 0.24), 0.045 + Math.sin(t * 2.2) * 0.045, s * (0.05 + t * (o.span || 0.72))], (t) => (o.chord || 0.115) * Math.pow(1 - t, 0.55) + 0.006, (t) => 0.014 * (1 - t) + 0.003, 10, (t, c, sn) => o.wing(t, c, sn), (t) => [0, Math.pow(t, 1.25) * 0.42, 0, 0], 8);
  m.fin(o.tail || [[0, -0.04], [0.16, -0.085], [0.19, 0], [0.16, 0.085], [0, 0.04]], [-0.28, 0.005, 0], [-1, 0.05, 0], [0, 0, 1], o.tailCol || '#ffffff', () => A0, 2);
  m.tube(o.beak || [[0.40, 0.025, 0], [0.46, 0.022, 0], [0.505, 0.008, 0]], (t) => (o.beakR || 0.017) * (1 - t * 0.75), 6, o.beakCol || '#ffbf3a');
  m.eye(0.365, 0.045, 0.040, 0.012, { white: '#1a1a22' });
  if (o.extra) o.extra(m);
  return m;
}
const A0 = [0, 0, 0, 0];
const gull = () => bird({ body: () => hex('#fdfdfb'), wing: (t, c, s) => (t > 0.80 ? hex('#26282e') : s < 0 ? hex('#f3f5f6') : mixc('#8f9eae', '#a9b6c4', c)), tailCol: (a) => (a > 0.11 ? hex('#26282e') : hex('#ffffff')) });
const frigate = () => bird({ span: 0.92, chord: 0.10, sweep: 0.34, body: (u, sy) => (u < 0.35 && sy < -0.1 ? hex('#ff4a3f') : hex('#22242e')), wing: (t, c, s) => (s < 0 && t < 0.16 ? hex('#f0f0f0') : mixc('#1c1e28', '#3a4052', t)), tail: [[0, -0.03], [0.30, -0.12], [0.12, 0], [0.30, 0.12], [0, 0.03]], tailCol: '#1c1e28', beak: [[0.40, 0.025, 0], [0.52, 0.022, 0], [0.555, -0.015, 0]], beakCol: '#cfd4dc' });
const crestedTern = () => bird({ span: 0.74, chord: 0.095, sweep: 0.32, body: (u, sy) => (u < 0.30 && sy > 0.25 ? hex('#17181e') : hex('#ffffff')), wing: (t, c, s) => (s < 0 ? hex('#ffffff') : mixc('#d3dce6', '#aab6c4', t)), tail: [[0, -0.03], [0.24, -0.10], [0.11, 0], [0.24, 0.10], [0, 0.03]], beakCol: (t) => (t > 0.65 ? hex('#1a1a20') : hex('#ffa52e')), extra: (m) => { for (let i = 0; i < 4; i++) m.tube([[0.30 - i * 0.012, 0.075, (i - 1.5) * 0.012], [0.23 - i * 0.012, 0.115, (i - 1.5) * 0.02]], (t) => 0.009 * (1 - t * 0.7), 4, '#17181e'); } });
const puffin = () => bird({ span: 0.48, chord: 0.085, sweep: 0.14, bodyR: [[0.38, 0.02], [0.33, 0.075], [0.22, 0.095], [0.02, 0.118], [-0.18, 0.085], [-0.30, 0.03]], body: (u, sy, p) => (p[0] > 0.24 && Math.abs(p[2]) > 0.035 && sy < 0.72 ? hex('#fdfbf6') : sy < 0.15 && p[0] < 0.18 ? hex('#fdfbf6') : hex('#23242c')), wing: () => hex('#23242c'), tail: [[0, -0.05], [0.09, -0.06], [0.10, 0.06], [0, 0.05]], tailCol: '#23242c', beak: [[0.36, 0.022, 0], [0.42, 0.020, 0], [0.485, 0.004, 0]], beakR: 0.044, beakCol: (t) => (t < 0.35 ? hex('#6f7f9c') : t < 0.6 ? hex('#ffd35a') : hex('#ff6a2e')), extra: (m) => { for (const s of [-1, 1]) m.fin([[0, -0.03], [0.10, -0.05], [0.10, 0.05], [0, 0.03]], [-0.20, -0.075, s * 0.045], [-1, -0.2, 0], [0, 0, 1], '#ff7a2e'); } });
/* ===== 外太空 ===== */
const starJelly = () => jelly({
  lobes: 5, bell: (t, a, r) => { const s = Math.pow(Math.abs(Math.cos(a * 2.5)), 3); return em(mix3(mix3(hex('#fff2c4'), hex('#b07aff'), sstep(0, 0.9, r)), hex('#ffe08a'), s * 0.55), 0.55 + (r > 0.92 ? 0.6 : 0)); },
  arms: 5, armL: 0.55, arm: (t) => em(mixc('#ffd9f4', '#7f8cff', t), 0.7), tents: 20, tentL: 0.75, tent: (t) => em(mixc('#fff0b8', '#ff8ad8', t), 0.9),
  extra: (m) => { for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; m.ball([Math.cos(a) * 0.16, 0.262, Math.sin(a) * 0.16], 0.022, em('#ffffff', 1.4), { ws: 6, hs: 4, anim: () => [0, 0, 0.5, 0] }); } },
});
function starWhale() {
  const m = fish({
    vertical: true, rings: 20, seg: 16, body: 0.86, wave: 0.085, prof: [[0, 0.035, 0.04, 0.045], [0.10, 0.075, 0.095, 0.095], [0.30, 0.115, 0.145, 0.135], [0.60, 0.085, 0.085, 0.085], [0.90, 0.028, 0.028, 0.028], [1, 0.02, 0.02, 0.016]],
    col: (u, sy) => (sy < -0.35 ? em(mixc('#cbb8ff', '#8f7cf0', Math.sin(u * 60) > 0 && u < 0.5 ? 0.9 : 0.1), 0.25) : em(mixc('#1d1f5c', '#4a3fae', u * 0.8 + sy * 0.2), 0.20)), finCol: em('#5a4cc8', 0.2),
    fins: [{ p: [[-0.10, 0.075], [-0.15, 0.125], [-0.18, 0.055]] }], tail: { p: [[0, 0.02], [0.05, 0.11], [0.14, 0.23], [0.12, 0.07], [0.09, 0], [0.12, -0.07], [0.14, -0.23], [0.05, -0.11], [0, -0.02]] }, eye: [0.36, -0.012, 0.108, 0.013],
  });
  for (const s of [-1, 1]) wing(m, (t) => [0.20 - t * 0.17, -0.07 - t * 0.05, s * (0.10 + t * 0.28)], (t) => 0.045 * (1 - t * 0.55), () => 0.008, 7, (t, c, sn) => em(sn < 0 ? '#cbb8ff' : '#4a3fae', 0.25), (t) => [0, t * 0.12, 0, 0], 7);
  const r = new Rng(12), P = spline([[0, 0.035, 0.045], [0.1, 0.075, 0.095], [0.3, 0.115, 0.135], [0.6, 0.085, 0.085], [0.9, 0.028, 0.028], [1, 0.02, 0.016]]); const st = [];
  for (let i = 0; i < 34; i++) { const u = r.r(0.06, 0.9), a = r.r(0.1, Math.PI - 0.1), q = P(u), v = 0.085 * (0.10 + u * u), p = [0.5 - u * 0.86, Math.sin(a) * q[0] * 1.02, Math.cos(a) * q[1] * 1.02]; m.ball(p, r.r(0.004, 0.011), em('#fff6cf', 1.5), { ws: 6, hs: 4, anim: () => [0, v, 0, 0] }); st.push([p, v, u]); }
  return m;
}

/* ===== 圖鑑 =====
 zone: 出沒分區；a: 海拔範圍；r: 稀有度 1..3；w: 權重；s: 體型；move: 行為；n: 群聚數 */
const S = (id, zone, name, sci, a, r, w, s, move, g, fact, o = {}) => ({ id, zone, name, sci, a, r, w, s, move, g, fact, ...o });
export const SPECIES = [
  S('cjelly', 'deep', '水晶水母', 'Aequorea victoria', [2, 56], 1, 10, 0.62, 'drift', crystalJelly, '綠色螢光蛋白（GFP）最早就是從牠身上純化出來的。', { n: [1, 3], glow: ['#7fd4ff', 0.55] }),
  S('lantern', 'deep', '燈籠魚', 'Myctophidae', [0, 48], 1, 8, 0.24, 'school', lantern, '白天躲在深海，入夜成群上浮覓食，是地球上規模最大的動物遷徙之一。', { n: [5, 10], v: 0.55 }),
  S('hatchet', 'deep', '銀斧魚', 'Argyropelecus', [6, 46], 1, 6, 0.27, 'school', hatchet, '腹部會發光，抵銷自己的影子，讓下方的掠食者看不見。', { n: [4, 8], v: 0.4 }),
  S('angler', 'deep', '黑角鮟鱇', 'Melanocetus johnsonii', [0, 38], 1, 9, 0.62, 'cruise', angler, '只有雌魚有發光釣竿，光來自共生的發光細菌。', { v: 0.22, glow: ['#8ffff0', 0.75], glowAt: [0.59, 0.30] }),
  S('dumbo', 'deep', '小飛象章魚', 'Grimpoteuthis', [4, 42], 1, 7, 0.56, 'hover', dumbo, '頭側的一對鰭像耳朵，輕輕拍動就能在深海滑翔。', { v: 0.16 }),
  S('comb', 'deep', '瓜水母', 'Beroe', [8, 60], 1, 6, 0.46, 'drift', combJelly, '身上的彩虹光是纖毛折射造成的，不是自己發光。', { n: [1, 2], glow: ['#b8a8ff', 0.3] }),
  S('isopod', 'deep', '大王具足蟲', 'Bathynomus giganteus', [0, 34], 2, 5, 0.44, 'crawl', isopod, '日本鳥羽水族館曾有一隻超過五年沒有進食。'),
  S('gulper', 'deep', '寬咽魚', 'Eurypharynx pelecanoides', [4, 36], 2, 4, 1.15, 'cruise', gulper, '嘴巴能像傘一樣撐開，吞下比自己還大的獵物。', { v: 0.3 }),
  S('coelacanth', 'deep', '腔棘魚', 'Latimeria chalumnae', [14, 46], 2, 4, 1.0, 'cruise', coelacanth, '曾被認為在六千多萬年前滅絕，1938 年又被人撈起。', { v: 0.22 }),
  S('squid', 'deep', '大王魷', 'Architeuthis dux', [8, 44], 2, 4, 1.55, 'cruise', squid, '眼睛直徑可達 27 公分，是動物界最大的眼睛之一。', { v: 0.4 }),
  S('megamouth', 'deep', '巨口鯊', 'Megachasma pelagios', [12, 46], 3, 2.6, 1.7, 'cruise', megamouth, '1976 年才被發現的濾食性鯊魚，臺灣花蓮外海有不少紀錄。', { v: 0.3 }),
  S('oarfish', 'deep', '皇帶魚', 'Regalecus glesne', [10, 44], 3, 2.6, 2.3, 'cruise', oarfish, '世界上最長的硬骨魚，體長可超過 8 公尺。', { v: 0.32 }),

  S('clown', 'coral', '眼斑海葵魚', 'Amphiprion ocellaris', [42, 104], 1, 12, 0.33, 'reef', clown, '出生時都是雄性，群體中最大的那隻會變成雌性。', { n: [2, 3], v: 0.3 }),
  S('btang', 'coral', '擬刺尾鯛', 'Paracanthurus hepatus', [44, 112], 1, 9, 0.38, 'reef', blueTang, '俗稱藍倒吊，尾柄兩側藏著像手術刀的硬棘。', { n: [2, 4], v: 0.5 }),
  S('anthias', 'coral', '金擬花鮨', 'Pseudanthias squamipinnis', [44, 116], 1, 10, 0.24, 'school', anthias, '一群裡的雄魚消失後，最大的雌魚會變成雄魚接手。', { n: [7, 13], v: 0.5 }),
  S('ytang', 'coral', '黃高鰭刺尾鯛', 'Zebrasoma flavescens', [48, 108], 1, 7, 0.34, 'reef', yellowTang, '夏威夷最常見，晚上睡覺時體色會變淡。', { n: [1, 3], v: 0.45 }),
  S('butterfly', 'coral', '揚旛蝴蝶魚', 'Chaetodon auriga', [46, 110], 1, 7, 0.36, 'reef', butterfly, '背鰭後方的黑點像假眼，讓敵人分不清頭尾。', { n: [2, 2], v: 0.42 }),
  S('turtle', 'coral', '綠蠵龜', 'Chelonia mydas', [52, 138], 1, 6, 0.88, 'cruise', turtle, '殼並不綠，名字來自體內因吃海草而呈綠色的脂肪。', { v: 0.34 }),
  S('sstar', 'coral', '原瘤海星', 'Protoreaster nodosus', [42, 120], 1, 6, 0.36, 'sit', seaStar, '背上的深色突起像巧克力豆，也叫巧克力豆海星。'),
  S('seahorse', 'coral', '庫達海馬', 'Hippocampus kuda', [48, 112], 2, 5, 0.46, 'hover', seahorse, '由雄海馬懷孕，把寶寶養在腹部的育兒袋裡。', { v: 0.08 }),
  S('geel', 'coral', '花園鰻', 'Heteroconger hassi', [44, 104], 2, 6, 0.62, 'burrow', gardenEel, '下半身埋在沙裡，一有動靜就整隻縮回洞中。', { n: [3, 6] }),
  S('puffer', 'coral', '六斑刺河豚', 'Diodon holocanthus', [50, 118], 2, 5, 0.42, 'reef', puffer, '受到驚嚇會大口吸水，把自己撐成一顆刺球。', { v: 0.26, puff: true }),
  S('lion', 'coral', '獅子魚', 'Pterois volitans', [50, 112], 2, 4.5, 0.52, 'reef', lionfish, '華麗的鰭棘帶有毒液，在大西洋是棘手的外來種。', { v: 0.18 }),
  S('nudi', 'coral', '安娜多彩海蛞蝓', 'Chromodoris annae', [46, 112], 2, 4.5, 0.26, 'crawl', nudibranch, '鮮豔的顏色是在警告掠食者：我不好吃。'),

  S('sardine', 'sun', '沙丁魚', 'Sardinella lemuru', [96, 186], 1, 13, 0.23, 'school', sardine, '成千上萬隻同步轉向，讓掠食者難以鎖定目標。', { n: [12, 20], v: 0.9 }),
  S('eray', 'sun', '眼斑鷹魟', 'Aetobatus ocellatus', [96, 164], 1, 7, 1.0, 'cruise', eagleRay, '用像鏟子的吻部翻開沙地，再把貝類整顆壓碎。', { v: 0.45 }),
  S('manta', 'sun', '鬼蝠魟', 'Mobula birostris', [98, 154], 1, 6, 1.35, 'cruise', manta, '會固定造訪「清潔站」，讓小魚幫忙清除寄生蟲。', { v: 0.45 }),
  S('tuna', 'sun', '黃鰭鮪', 'Thunnus albacares', [98, 158], 1, 7, 0.66, 'school', tuna, '必須一直往前游，讓水流過鰓才能呼吸。', { n: [2, 4], v: 1.2 }),
  S('btip', 'sun', '黑鰭礁鯊', 'Carcharhinus melanopterus', [90, 166], 2, 5, 1.1, 'cruise', blacktip, '常在很淺的礁灘巡游，背鰭尖會露出水面。', { v: 0.6 }),
  S('dolphin', 'sun', '瓶鼻海豚', 'Tursiops truncatus', [104, 170], 2, 4.5, 1.1, 'cruise', dolphin, '睡覺時只讓半邊大腦休息，另一半負責換氣與警戒。', { n: [1, 2], v: 0.8 }),
  S('mola', 'sun', '翻車魚', 'Mola mola', [100, 152], 2, 4, 0.95, 'cruise', mola, '會側躺在海面曬太陽，暖和潛水後變冷的身體。', { v: 0.2 }),
  S('wshark', 'sun', '鯨鯊', 'Rhincodon typus', [102, 150], 3, 2.8, 1.95, 'cruise', whaleShark, '世界上最大的魚，每隻身上的白點排列都不一樣。', { v: 0.38 }),

  S('crab', 'tide', '小紅蟹', 'Grapsus grapsus', [146, 204], 1, 13, 0.46, 'crawl', crab, '又叫莎莉飛毛腿，在濕滑的礁岩上照樣飛快橫行。', { side: true, n: [1, 2] }),
  S('urchin', 'tide', '紫海膽', 'Heliocidaris crassispina', [140, 200], 1, 11, 0.32, 'sit', urchin, '嘴裡有五顆牙，這組構造叫「亞里斯多德提燈」。', { n: [1, 3] }),
  S('hermit', 'tide', '寄居蟹', 'Paguroidea', [146, 202], 1, 8, 0.42, 'crawl', hermit, '身體長大就得換殼，有時會排隊由大到小接力換。'),
  S('sergeant', 'tide', '條紋豆娘魚', 'Abudefduf vaigiensis', [138, 202], 1, 10, 0.32, 'reef', sergeant, '幼魚常留在潮池裡，等下一次漲潮再回到海中。', { n: [2, 4], v: 0.4 }),
  S('mud', 'tide', '彈塗魚', 'Periophthalmus modestus', [150, 200], 2, 5, 0.40, 'crawl', mudskipper, '能用胸鰭在泥灘上走路，靠濕潤的皮膚呼吸。'),
  S('flying', 'tide', '飛魚', 'Exocoetidae', [162, 214], 2, 6, 0.46, 'school', flyingFish, '張開胸鰭可以貼著海面滑翔上百公尺。', { n: [3, 5], v: 1.4 }),

  S('gull', 'sky', '黑尾鷗', 'Larus crassirostris', [192, 296], 1, 10, 0.62, 'fly', gull, '叫聲像貓，在日本被稱為「海貓」。', { n: [2, 4], v: 1.1 }),
  S('puffin', 'sky', '北極海鸚', 'Fratercula arctica', [204, 290], 2, 5, 0.50, 'fly', puffin, '嘴裡有倒刺，一趟能叼回十幾條小魚。', { n: [1, 3], v: 1.3 }),
  S('frigate', 'sky', '白斑軍艦鳥', 'Fregata ariel', [214, 300], 2, 5, 0.95, 'fly', frigate, '能乘著上升氣流連續飛行好幾天不落地。', { v: 0.9 }),
  S('ctern', 'sky', '黑嘴端鳳頭燕鷗', 'Thalasseus bernsteini', [206, 296], 3, 3, 0.62, 'fly', crestedTern, '一度被認為絕種，2000 年在馬祖重新被發現。', { n: [1, 2], v: 1.2 }),

  S('sjelly', 'space', '星塵水母', '幻想生物', [292, 9999], 2, 8, 0.75, 'drift', starJelly, '只在三百層以上出沒，據說以星光為食。', { n: [1, 3], glow: ['#e0b8ff', 0.7], fantasy: true }),
  S('swhale', 'space', '星圖鯨', '幻想生物', [304, 9999], 3, 5, 2.0, 'cruise', starWhale, '背上的光點連起來，就是牠游過的航線。', { v: 0.35, glow: ['#a89cff', 0.35], fantasy: true }),
];
export const SPECIES_BY_ID = Object.fromEntries(SPECIES.map((s) => [s.id, s]));
