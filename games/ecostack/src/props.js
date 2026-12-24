// 佈景：岩棚、珊瑚、海葵、海藻、深海熱泉、藤壺、雲朵、水晶……
// 每個模型以 1 單位左右為基準，底部在 y = 0，實際大小由 instance 決定
import * as THREE from '../vendor/three.module.min.js';
import { Mesher, mix3, hex } from './geo.js';
import { Rng, clamp, lerp, TAU, sstep } from './util.js';

const W = [1, 1, 1], sh = (v, e = 0) => [v, v, v, e];
const tone = (a, b, t, e = 0) => { const c = mix3(typeof a === 'string' ? hex(a) : a, typeof b === 'string' ? hex(b) : b, clamp(t, 0, 1)); c[3] = e; return c; };

/* 小平台：極座標網格，外型由 edge(角度) 決定。局部 +z 朝向缸內，背側貼在缸壁上 */
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a)), bell = (a, c, w) => Math.exp(-(wrapA(a - c) ** 2) / w), IN = Math.PI / 2;
const SHAPES = {
  bean: (a) => 0.96 - 0.46 * bell(a, IN, 0.26),                                                   // 豆形：中央內凹
  spur: (a) => 0.46 + 0.62 * bell(a, IN + 0.25, 0.15) + 0.26 * bell(a, 0, 0.3) + 0.2 * bell(a, Math.PI, 0.3), // 尖岬
  lobes: (a) => 0.72 + 0.27 * Math.cos(3 * (a - IN)) + 0.06 * Math.sin(5 * a),                     // 三裂
  hook: (a) => 0.44 + 0.60 * bell(a, 0.45, 0.55) + 0.16 * bell(a, 2.5, 0.12),                      // 逗號
  fan: (a) => 0.80 + 0.10 * Math.cos(8 * a) + 0.12 * bell(a, IN, 0.8),                             // 扇貝邊
  strip: (a) => 0.42 / Math.sqrt(0.1764 * Math.cos(a) ** 2 + Math.sin(a) ** 2) + 0.07 * Math.sin(4 * a + 1), // 長條
};
function ledgeEdge(seed, shape) {
  const r = new Rng(seed), f = []; for (let i = 0; i < 5; i++) f.push([r.i(3, 9), r.r(TAU), r.r(0.015, 0.05)]);
  return (a) => { let s = SHAPES[shape](a); for (const q of f) s += Math.sin(a * q[0] + q[1]) * q[2]; return Math.max(0.2, s); };
}
function ledge(seed, shape) {
  const r = new Rng(seed + 5), m = new Mesher(), S = 44, top = 7, bot = 7, edge = ledgeEdge(seed, shape), ph = r.r(TAU);
  const g = new Float32Array(400).map(() => r.r(-1, 1)); const jit = (i, j) => g[(i * 37 + j * 11) % 400];
  const rows = [];
  for (let i = 0; i <= top; i++) { const q = i / top; rows.push([q * 0.97, i === top ? -0.055 : 0, 'top']); }
  for (let i = 0; i <= bot; i++) { const q = i / bot; rows.push([q < 0.15 ? 1.0 : Math.pow(1 - (q - 0.15) / 0.85, 0.8), -lerp(0.10, 1, Math.pow(q, 0.8)), 'bot']); }
  rows.forEach(([rad, y, kind], i) => {
    for (let s = 0; s < S; s++) {
      const a = s / S * TAU, e = edge(a), n = jit(i, s % S), n2 = jit(i + 9, (s >> 1)); let R = rad * e, yy = y;
      if (kind === 'top') yy += (n * 0.03 + Math.sin(a * 2 + rad * 5) * 0.03) * (rad > 0.05 ? 1 : 0);
      else { R *= 1 + n2 * 0.15 * (1 - Math.abs(y)); yy += n * 0.07; yy *= 1 + 0.4 * Math.sin(a * 3 + ph) * -y; }
      m.vert(Math.cos(a) * R, yy, Math.sin(a) * R, sh(kind === 'top' ? 1 : 0, 0), [rad, kind === 'top' ? 1 : 0, 0, 0]);
    }
  });
  for (let i = 0; i < rows.length - 1; i++) for (let s = 0; s < S; s++) { const a = i * S + s, b = i * S + (s + 1) % S; m.idx.push(a, b, a + S, b, b + S, a + S); }
  return m.build();
}
const L_ = (seed, shape) => ({ g: () => ledge(seed, shape), edge: ledgeEdge(seed, shape), rock: true, h: 0.05 });

/* 後壁岩體：u 沿缸壁、v 向上、w 向缸內凸出。由數個上緣陡、下緣緩的岩塊聯集而成，輪廓自然不規則 */
function wallShape(seed) {
  const r = new Rng(seed), B = [[r.r(-0.15, 0.15), r.r(-0.1, 0.15), 0.62, 0.62, 0.62]];
  for (let i = r.i(8, 11); i > 0; i--) B.push([r.r(-0.70, 0.70), r.r(-0.72, 0.72), r.r(0.20, 0.52), r.r(0.24, 0.56), r.r(0.35, 1)]);
  // out[0] 另存帶正負號的「離輪廓距離」，讓邊緣裁切平滑
  return (u, v, out) => { let t = 0, e = -9; for (const [bu, bv, a, b, h] of B) { const du = Math.abs(u - bu) / a, dv = v > bv ? (v - bv) / (b * 0.5) : (bv - v) / b, q = 1 - Math.pow(du, 1.7) - Math.pow(dv, 1.7); e = Math.max(e, q); if (q > 0) t = Math.max(t, h * Math.pow(q, 0.55)); } if (out) out[0] = Math.max(e, -1.5); return t; };
}
function wallRock(seed) {
  const th = wallShape(seed), r = new Rng(seed + 3), m = new Mesher(), NU = 34, NV = 32, T = [], E = [0];
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
    const ju = i > 0 && i < NU ? r.r(-0.018, 0.018) : 0, jv = j > 0 && j < NV ? r.r(-0.018, 0.018) : 0, u = i / NU * 2 - 1 + ju, v = j / NV * 2 - 1 + jv, t = th(u, v, E) * r.r(0.86, 1.10);
    T.push(E[0]); m.vert(u, v, t, sh(0), [E[0], 0, 0, 0]);
  }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * (NU + 1) + i, b = a + 1, c = a + NU + 1, d = c + 1; if (Math.max(T[a], T[b], T[c], T[d]) > 0) m.idx.push(a, b, d, a, d, c); }
  return m.build();
}
const W_ = (seed) => ({ g: () => wallRock(seed), th: wallShape(seed), wall: true, rock: true, h: 0.05 });

function boulder(seed, squash = 0.78, jag = 0.2) {
  const r = new Rng(seed), g = new THREE.IcosahedronGeometry(0.5, 3), p = g.attributes.position, m = new Mesher();
  const pl = []; for (let i = 0; i < 9; i++) { const v = new THREE.Vector3(r.r(-1, 1), r.r(-0.5, 1), r.r(-1, 1)).normalize(); pl.push([v, r.r(0.33, 0.46)]); }
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); for (const [n, d] of pl) { const q = v.dot(n); if (q > d) v.addScaledVector(n, (d - q) * 0.92); }
    m.vert(v.x, (v.y + 0.3) * squash, v.z, sh(0.5), [0.8, v.y > 0.2 ? 1 : 0, 0, 0]); m.idx.push(i);
  }
  return m.build();
}

/* 分枝珊瑚 */
function branchCoral(seed, o = {}) {
  const r = new Rng(seed), m = new Mesher(), depth = o.depth || 3, seg = o.seg || 6;
  const go = (p, d, len, rad, lv) => {
    const n = 4, pts = [p]; let q = p, dd = d.clone();
    for (let i = 1; i <= n; i++) { dd.add(new THREE.Vector3(r.r(-0.16, 0.16), 0.10, r.r(-0.16, 0.16) * (o.flat ? 0.2 : 1))).normalize(); q = [q[0] + dd.x * len / n, q[1] + dd.y * len / n, q[2] + dd.z * len / n]; pts.push(q); }
    m.tube(pts, (t) => rad * lerp(1, lv === 0 ? 0.78 : 0.86, t), seg, (t, a, pp) => sh(clamp(0.50 + pp[1] * 0.42 + (lv === 0 ? t * 0.22 : 0), 0.4, 1.16)), (t, pp) => [0, 0, 0, pp[1] * 0.018]);
    if (lv <= 0) return;
    const k = o.kids ? r.i(...o.kids) : r.i(2, 3), a0 = r.r(TAU);
    for (let i = 0; i < k; i++) {
      const a = a0 + i / k * TAU + r.r(-0.3, 0.3), sp = r.r(0.5, 0.85) * (o.spread || 1);
      const nd = new THREE.Vector3(dd.x + Math.cos(a) * sp, dd.y * 0.9, dd.z + Math.sin(a) * sp * (o.flat ? 0.12 : 1)).normalize();
      go(q, nd, len * r.r(0.68, 0.86), rad * 0.8, lv - 1);
    }
  };
  const st = o.stems || 4;
  for (let i = 0; i < st; i++) { const a = i / st * TAU + r.r(0.4); const l = o.lean ?? 0.55; go([Math.cos(a) * 0.05, -0.03, Math.sin(a) * 0.05], new THREE.Vector3(Math.cos(a) * l, 1, Math.sin(a) * l * (o.flat ? 0.1 : 1)).normalize(), o.len || 0.30, o.rad || 0.062, depth - 1); }
  return m.build();
}
/* 指狀叢珊瑚（像絨球） */
function pomCoral(seed, o = {}) {
  const r = new Rng(seed), m = new Mesher(), n = o.n || 46, R = o.R || 0.30;
  m.ball([0, 0.12, 0], [R * 0.86, R * 0.62, R * 0.86], (x, y) => sh(0.42 + y * 0.12), { ws: 12, hs: 6 });
  for (let i = 0; i < n; i++) {
    const y = 1 - (i + 0.5) / n * 1.12, th = i * 2.39996 + r.r(-0.15, 0.15), q = Math.sqrt(Math.max(0, 1 - y * y));
    const d = [Math.cos(th) * q, y * 0.92 + 0.08, Math.sin(th) * q], l = (o.l || 0.20) * r.r(0.82, 1.15), rad = (o.r || 0.042) * r.r(0.9, 1.15);
    const b = [d[0] * R * 0.7, 0.12 + d[1] * R * 0.55, d[2] * R * 0.7];
    const pts = [0, 0.5, 1].map((t) => [b[0] + d[0] * l * t, b[1] + d[1] * l * t + t * t * 0.02, b[2] + d[2] * l * t]);
    m.tube(pts, (t) => rad * (0.78 + 0.34 * Math.sin(Math.min(t, 0.86) * 2.6)), 6, (t) => sh(lerp(0.52, 1.14, Math.pow(t, 0.8))), (t, p) => [0, 0, 0, t * (o.sway ?? 0.02)]);
  }
  return m.build();
}
/* 海葵：短柱＋隨流觸手 */
function anemone(seed, o = {}) {
  const r = new Rng(seed), m = new Mesher();
  const bc = o.base || [0.86, 0.62, 0.80];
  m.tube([[0, -0.02, 0], [0, 0.10, 0], [0, 0.20, 0], [0, 0.255, 0]], (t) => [0.21, 0.165, 0.185, 0.15][Math.round(t * 3)], 12, (t) => bc.map((v) => v * (0.62 + t * 0.35)));
  const n = o.n || 44;
  for (let i = 0; i < n; i++) {
    const k = Math.sqrt((i + 0.5) / n), th = i * 2.39996, out = k * 1.05, l = (o.l || 0.27) * lerp(0.75, 1.05, k) * r.r(0.9, 1.1);
    const b = [Math.cos(th) * k * 0.165, 0.235 - k * k * 0.03, Math.sin(th) * k * 0.165], pts = [];
    for (let j = 0; j <= 4; j++) { const t = j / 4, bend = out * (0.55 + 0.75 * t); const s = Math.sin(Math.min(bend, 2.0)), c = Math.cos(Math.min(bend, 2.0)); const q = pts[j - 1] || b; pts.push(j ? [q[0] + Math.cos(th) * s * l / 4, q[1] + c * l / 4, q[2] + Math.sin(th) * s * l / 4] : b); }
    m.tube(pts, (t) => 0.026 * (1 - t * 0.35), 5, (t) => (t > 0.86 ? tone(W, o.tip || W, 1, 0.12) : sh(lerp(0.62, 1.08, t))), (t) => [0, 0, 0, t * t * 0.13]);
  }
  return m.build();
}
function brainCoral(seed) {
  const m = new Mesher(), r = new Rng(seed), a = r.r(9), b = r.r(9);
  const w = (x, y, z) => Math.sin(x * 9 + Math.sin(z * 7 + a) * 1.9 + y * 3) * Math.cos(z * 8 + Math.sin(x * 6 + b) * 1.8);
  m.ball([0, 0.08, 0], [0.36, 0.30, 0.34], (x, y, z) => { const q = w(x, y, z); return sh(clamp(0.72 + q * 0.34 + y * 0.12, 0.35, 1.15)); }, { ws: 40, hs: 18, y0: -0.35, disp: (x, y, z) => w(x, y, z) * 0.035 });
  return m.build();
}
/* 層狀桌面珊瑚 */
function plateCoral(seed) {
  const r = new Rng(seed), m = new Mesher();
  m.tube([[0, -0.05, 0], [0, 0.1, 0], [0.02, 0.32, 0]], (t) => 0.075 - t * 0.02, 7, () => sh(0.5));
  for (let k = 0; k < 3; k++) {
    const y = 0.14 + k * 0.115, R = [0.46, 0.38, 0.27][k] * r.r(0.92, 1.08), ox = r.r(-0.06, 0.06), oz = r.r(-0.06, 0.06), f = r.i(5, 8), ph = r.r(TAU), S = 26, b = m.count;
    for (const [q, dy, s] of [[0, 0.0, 0.70], [0.55, 0.015, 0.84], [0.9, 0.045, 1.05], [1, 0.05, 1.2], [0.93, 0.02, 0.62], [0.5, -0.02, 0.5], [0, -0.04, 0.42]])
      for (let i = 0; i < S; i++) { const a = i / S * TAU, e = R * q * (1 + 0.07 * Math.sin(a * f + ph) + 0.05 * Math.sin(a * 3 + ph * 2)); m.vert(ox + Math.cos(a) * e, y + dy + Math.sin(a * f + ph) * 0.013 * q, oz + Math.sin(a) * e, sh(s + Math.sin(a * f + ph) * 0.05)); }
    for (let j = 0; j < 6; j++) for (let i = 0; i < S; i++) { const a = b + j * S + i, c = b + j * S + (i + 1) % S; m.idx.push(a, c, a + S, c, c + S, a + S); }
  }
  return m.build();
}
function tubeSponge(seed, o = {}) {
  const r = new Rng(seed), m = new Mesher(), n = o.n || 6;
  for (let i = 0; i < n; i++) {
    const a = i / n * TAU + r.r(0.5), d = i ? r.r(0.10, 0.19) : 0, h = (o.h || 0.5) * r.r(0.55, 1.05), R = (o.r || 0.072) * r.r(0.85, 1.2), lx = Math.cos(a) * d, lz = Math.sin(a) * d;
    const pts = [[lx * 0.7, -0.03, lz * 0.7], [lx * 0.95, h * 0.4, lz * 0.95], [lx * 1.25, h * 0.8, lz * 1.25], [lx * 1.36, h, lz * 1.36], [lx * 1.35, h * 0.97, lz * 1.35], [lx * 1.3, h * 0.78, lz * 1.3]];
    const rr = [0.8, 0.95, 1.05, 1.12, 0.78, 0.60];
    m.tube(pts, (t) => R * rr[Math.round(t * 5)], 9, (t) => sh([0.55, 0.78, 0.95, 1.16, 0.62, 0.22][Math.round(t * 5)], o.glow && t > 0.5 && t < 0.7 ? o.glow : 0), () => A, false);
  }
  return m.build();
}
const A = [0, 0, 0, 0];
/* 海扇 */
function seaFan(seed) {
  const r = new Rng(seed), m = new Mesher();
  const go = (p, a, len, rad, lv) => {
    const pts = [p]; let q = p;
    for (let i = 0; i < 3; i++) { a += r.r(-0.12, 0.12); q = [q[0] + Math.sin(a) * len / 3, q[1] + Math.cos(a) * len / 3, q[2] + r.r(-0.006, 0.006)]; pts.push(q); }
    m.tube(pts, (t) => rad * (1 - t * 0.18), 5, () => sh(lerp(1.08, 0.6, lv / 5)), (t, pp) => [0, 0, 0, pp[1] * 0.07]);
    if (lv > 0) for (const s of [-1, 1]) if (r.next() < 0.94) go(q, a + s * r.r(0.22, 0.46), len * r.r(0.74, 0.9), rad * 0.74, lv - 1);
  };
  go([0, -0.03, 0], 0, 0.17, 0.028, 5);
  return m.build();
}
/* 巨藻：長莖與羽狀葉片（高 4 單位） */
function kelp(seed) {
  const r = new Rng(seed), m = new Mesher(), HH = 4, n = 26, ph = r.r(TAU);
  const at = (t) => [Math.sin(t * 6 + ph) * 0.07 * t * 2, t * HH, Math.cos(t * 5 + ph) * 0.05 * t * 2];
  const pts = []; for (let i = 0; i <= n; i++) pts.push(at(i / n));
  m.tube(pts, (t) => 0.024 * (1 - t * 0.55), 5, (t) => tone([0.42, 0.55, 0.22], [0.72, 0.86, 0.34], t), (t, p) => [0, 0, 0, 0.05 + p[1] * 0.045]);
  for (let i = 1; i < 44; i++) {
    const t = i / 44, p = at(t), a = i * 2.4 + r.r(-0.3, 0.3), l = lerp(0.46, 0.26, t) * r.r(0.85, 1.15), dx = Math.cos(a), dz = Math.sin(a), pp = [];
    for (let j = 0; j <= 4; j++) { const q = j / 4; pp.push([p[0] + dx * l * q * 0.85, p[1] + Math.sin(q * 1.7) * l * 0.62, p[2] + dz * l * q * 0.85]); }
    m.blade(pp, (q) => 0.062 * Math.sin(Math.PI * Math.pow(q * 0.94 + 0.05, 0.75)), [-dz * 0.8, 0.45, dx * 0.8], (q) => tone([0.40, 0.60, 0.24], [0.80, 0.94, 0.42], q * 0.7 + t * 0.35), (q, v) => [0, 0, 0, 0.05 + v[1] * 0.045 + q * 0.05]);
  }
  return m.build();
}
function grass(seed, o = {}) {
  const r = new Rng(seed), m = new Mesher(), n = o.n || 14;
  for (let i = 0; i < n; i++) {
    const a = r.r(TAU), d = Math.sqrt(r.next()) * (o.spread || 0.16), h = (o.h || 0.55) * r.r(0.55, 1.1), b = r.r(0.05, 0.22), la = r.r(TAU), pts = [];
    for (let j = 0; j <= 5; j++) { const t = j / 5; pts.push([Math.cos(a) * d + Math.cos(la) * b * t * t + (o.wave ? Math.sin(t * 9 + i) * 0.02 : 0), t * h - 0.02, Math.sin(a) * d + Math.sin(la) * b * t * t]); }
    const w = (o.w || 0.017) * r.r(0.8, 1.3), sa = r.r(-0.7, 0.7) - 0.78;
    m.blade(pts, (t) => w * (o.wave ? 0.7 + 0.5 * Math.sin(t * 8 + i) * 0.5 + 0.3 * t : 1) * (t > 0.99 ? 0.12 : 1 - t * 0.35), [Math.cos(sa), 0, Math.sin(sa)], (t) => (o.col ? o.col(t) : tone([0.34, 0.50, 0.24], [0.74, 0.92, 0.45], t)), (t) => [0, 0, 0, t * t * 0.16]);
  }
  return m.build();
}
function starProp() {
  const m = new Mesher(), S = 40, cols = 6, b = m.count;
  const R = (a) => { const q = Math.abs(Math.cos(a * 2.5)); return lerp(0.36, 1, Math.pow(q, 1.6)) * 0.24; };
  for (let j = 0; j <= cols; j++) for (let i = 0; i < S; i++) {
    const t = j / cols, a = i / S * TAU, e = R(a), k = Math.sqrt(1 - t * t * 0.98), ridge = Math.pow(Math.abs(Math.cos(a * 2.5)), 8);
    m.vert(Math.cos(a) * e * t, 0.012 + 0.065 * k * (0.62 + 0.38 * (1 - t)), Math.sin(a) * e * t, sh(clamp(0.72 + (1 - t) * 0.18 + ridge * 0.24, 0, 1.2)));
  }
  for (let j = 0; j < cols; j++) for (let i = 0; i < S; i++) { const a = b + j * S + i, c = b + j * S + (i + 1) % S; m.idx.push(a, a + S, c, c, a + S, c + S); }
  for (let arm = 0; arm < 5; arm++) for (let k = 1; k < 5; k++) { const a = arm / 5 * TAU, d = k / 5 * 0.21; m.ball([Math.cos(a) * d, 0.072 - k * 0.0095, Math.sin(a) * d], 0.0125, sh(1.5), { ws: 5, hs: 3 }); }
  return m.build();
}
function shell(seed) {
  const m = new Mesher(), S = 18, b = m.count;
  for (let j = 0; j <= 5; j++) for (let i = 0; i <= S; i++) {
    const t = j / 5, a = lerp(-1.15, 1.15, i / S), rr = 0.17 * t * (1 + 0.05 * Math.cos(a * 18)), rib = Math.cos(a * 18) * 0.5 + 0.5;
    m.vert(Math.sin(a) * rr, 0.02 + Math.sin(t * Math.PI * 0.62) * 0.07 * Math.cos(a * 0.9) + rib * 0.006 * t, Math.cos(a) * rr - 0.08, sh(0.74 + rib * 0.30 + t * 0.12));
  }
  for (let j = 0; j < 5; j++) for (let i = 0; i < S; i++) { const a = b + j * (S + 1) + i; m.quad(a, a + S + 1, a + S + 2, a + 1); }
  return m.build();
}
/* 深海：管蟲、熱泉、螢光珊瑚、海百合、玻璃海綿 */
function tubeWorm(seed) {
  const r = new Rng(seed), m = new Mesher();
  for (let i = 0; i < 11; i++) {
    const a = r.r(TAU), d = Math.sqrt(r.next()) * 0.17, h = r.r(0.22, 0.62), x = Math.cos(a) * d, z = Math.sin(a) * d, lx = x * 0.6, lz = z * 0.6;
    const p = [[x, -0.03, z], [x + lx * 0.3, h * 0.5, z + lz * 0.3], [x + lx, h, z + lz]];
    m.tube(p, (t) => 0.021 + t * 0.006, 6, (t) => tone('#8fa6c8', '#f0ece4', t));
    for (let k = 0; k < 6; k++) { const q = k / 6 * TAU, c = Math.cos(q), s = Math.sin(q); m.blade([[p[2][0], h, p[2][2]], [p[2][0] + c * 0.022, h + 0.05, p[2][2] + s * 0.022], [p[2][0] + c * 0.045, h + 0.11, p[2][2] + s * 0.045]], (t) => 0.018 * (1 - t * 0.5), [-s, 0, c], (t) => tone('#c8203c', '#ff6a72', t, 0.32), (t) => [0, 0, 0, t * 0.10]); }
  }
  return m.build();
}
function vent(seed) {
  const r = new Rng(seed), m = new Mesher();
  const chimney = (ox, oz, hh, k) => {
    const S = 20, b = m.count, rows = 15, ph = r.r(9);
    for (let j = 0; j <= rows + 2; j++) for (let i = 0; i < S; i++) {
      const inn = j > rows, t = Math.min(j, rows) / rows, a = i / S * TAU;
      const knob = 0.16 * Math.sin(a * 3 + j * 0.8 + ph) + 0.12 * Math.sin(a * 5 - j * 1.3) + 0.10 * Math.sin(j * 2.1 + a) + r.r(-0.07, 0.07);
      const R = k * (inn ? [0, 0.085, 0.055][j - rows] : lerp(0.36, 0.115, Math.pow(t, 0.55)) * (1 + knob * (1 - t * 0.55)));
      const y = inn ? hh - [0, 0.015, 0.09][j - rows] * k : t * hh, hot = inn ? 1 : sstep(0.86, 1, t) * 0.9;
      const crust = clamp(0.5 + knob * 2.6, 0, 1), c = tone([0.36, 0.38, 0.52], [0.98, 0.80, 0.62], crust * (0.25 + 0.55 * t));
      const vein = Math.pow(Math.max(0, Math.sin(a * 2 + j * 0.7 + ph)), 18) * (1 - t) * 0.6, q = Math.max(hot, vein);
      m.vert(ox + Math.cos(a) * R, y - 0.04, oz + Math.sin(a) * R, [lerp(c[0], 1.25, q), lerp(c[1], 0.70, q), lerp(c[2], 0.36, q), q * 0.95]);
    }
    for (let j = 0; j < rows + 2; j++) for (let i = 0; i < S; i++) { const a = b + j * S + i, c = b + j * S + (i + 1) % S; m.idx.push(a, a + S, c, c, a + S, c + S); }
  };
  chimney(0, 0, 0.85, 1); chimney(0.27, 0.10, 0.50, 0.62); chimney(-0.20, 0.20, 0.34, 0.5);
  return m.build();
}
function glowCoral(seed) {
  const r = new Rng(seed), m = new Mesher();
  for (let i = 0; i < 9; i++) {
    const a = r.r(TAU), d = r.r(0.02, 0.10), h = r.r(0.22, 0.55), l = r.r(0.05, 0.20), pts = [];
    for (let j = 0; j <= 6; j++) { const t = j / 6; pts.push([Math.cos(a) * (d + l * Math.sin(t * 2.2)), t * h - 0.02, Math.sin(a) * (d + l * Math.sin(t * 2.2))]); }
    m.tube(pts, (t) => 0.034 * (0.75 + 0.45 * t), 6, (t) => [lerp(0.25, 1.05, t), lerp(0.25, 1.05, t), lerp(0.4, 1.05, t), 0.08 + t * t * 0.95], (t) => [0, 0, 0, t * t * 0.10]);
  }
  return m.build();
}
function glowPolyp(seed) {
  const r = new Rng(seed), m = new Mesher();
  m.ball([0, 0.11, 0], [0.25, 0.19, 0.25], (x, y) => sh(0.40 + y * 0.2, 0.05), { ws: 14, hs: 8 });
  for (let i = 0; i < 40; i++) { const y = 1 - (i + 0.5) / 40 * 1.05, th = i * 2.39996, q = Math.sqrt(1 - y * y); m.ball([Math.cos(th) * q * 0.25, 0.11 + y * 0.19, Math.sin(th) * q * 0.25], r.r(0.022, 0.040), sh(1.1, 0.95), { ws: 6, hs: 4 }); }
  return m.build();
}
function seaLily(seed) {
  const r = new Rng(seed), m = new Mesher(), hh = 0.62;
  m.tube([[0, -0.03, 0], [0.02, hh * 0.35, 0.01], [-0.01, hh * 0.7, 0], [0, hh, 0]], () => 0.014, 5, (t) => sh(0.6 + t * 0.2), (t) => [0, 0, 0, t * 0.08]);
  for (let k = 0; k < 12; k++) {
    const a = k / 12 * TAU, c = Math.cos(a), s = Math.sin(a), pts = [];
    for (let j = 0; j <= 6; j++) { const t = j / 6; pts.push([c * 0.26 * Math.sin(t * 1.75), hh + 0.26 * t - t * t * t * 0.13, s * 0.26 * Math.sin(t * 1.75)]); }
    m.blade(pts, (t) => 0.026 * Math.sin((t * 0.92 + 0.08) * Math.PI) + 0.004, [-s, 0, c], (t) => sh(0.75 + t * 0.4, 0.22 * t), (t) => [0, 0, 0, 0.08 + t * 0.10]);
  }
  return m.build();
}
function glassSponge(seed) {
  const m = new Mesher(), S = 16, rows = 12, b = m.count, hh = 0.68;
  for (let j = 0; j <= rows; j++) for (let i = 0; i < S; i++) {
    const t = j / rows, a = i / S * TAU + t * 0.8, R = 0.075 + 0.085 * Math.sin(t * 2.4) + 0.012 * ((i + j) % 2), l = (i + j) % 2;
    m.vert(Math.cos(a) * R + t * t * 0.08, t * hh - 0.02, Math.sin(a) * R, sh(l ? 1.12 : 0.58, l ? 0.30 : 0.04));
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < S; i++) { const a = b + j * S + i, c = b + j * S + (i + 1) % S; m.idx.push(a, a + S, c, c, a + S, c + S); }
  return m.build();
}
/* 潮間帶 */
function barnacles(seed) {
  const r = new Rng(seed), m = new Mesher();
  for (let i = 0; i < 12; i++) {
    const a = r.r(TAU), d = Math.sqrt(r.next()) * 0.20, s = r.r(0.03, 0.062), x = Math.cos(a) * d, z = Math.sin(a) * d, h = s * 1.25;
    m.tube([[x, -0.01, z], [x, h * 0.6, z], [x, h, z], [x, h * 0.82, z]], (t) => s * [1.05, 0.8, 0.52, 0.34][Math.round(t * 3)], 7, (t, q) => tone('#b9b3a6', '#fbf7ee', t * 0.9 + (Math.round(q * 3) % 2) * 0.12), () => A);
  }
  return m.build();
}
function mussels(seed) {
  const r = new Rng(seed), m = new Mesher();
  for (let i = 0; i < 9; i++) {
    const f = m.count, a = r.r(TAU), d = Math.sqrt(r.next()) * 0.17, s = r.r(0.075, 0.115), ya = r.r(TAU), ti = r.r(0.5, 1.1);
    m.ball([0, 0, 0], [s * 0.42, s, s * 0.30], (x, y, z) => tone('#1f2c4c', '#6a86b8', clamp(y * 0.5 + 0.35 + Math.abs(x) * 0.2, 0, 1)), { ws: 9, hs: 7 });
    m.xform(f, (x, y, z) => { const x2 = x * Math.cos(ti) - y * Math.sin(ti), y2 = x * Math.sin(ti) + y * Math.cos(ti); return [Math.cos(a) * d + x2 * Math.cos(ya) - z * Math.sin(ya), 0.045 + y2 * 0.9, Math.sin(a) * d + x2 * Math.sin(ya) + z * Math.cos(ya)]; });
  }
  return m.build();
}
function pebbles(seed) {
  const r = new Rng(seed), m = new Mesher();
  for (let i = 0; i < 6; i++) { const a = r.r(TAU), d = Math.sqrt(r.next()) * 0.24, s = r.r(0.03, 0.075); m.ball([Math.cos(a) * d, s * 0.35, Math.sin(a) * d], [s, s * 0.6, s * r.r(0.7, 1)], sh(r.r(0.75, 1.1)), { ws: 9, hs: 6 }); }
  return m.build();
}
/* 天空與太空 */
function cloudPuff(seed) {
  const r = new Rng(seed), m = new Mesher(), n = 11;
  for (let i = 0; i < n; i++) {
    const back = i % 3 === 2, t = (i + r.r(0.2, 0.8)) / n, q = Math.sin(t * Math.PI), x = lerp(-0.74, 0.74, t), s = (0.12 + 0.20 * q * r.r(0.7, 1.15)) * (back ? 1.12 : 1);
    m.ball([x, s * 0.62 + (back ? 0.07 : 0), back ? -0.16 : r.r(-0.04, 0.16)], [s * 1.3, s * 0.92, s * 1.05], (a, y) => tone('#a9c6ea', '#ffffff', y * 0.62 + 0.55, 0.06), { ws: 18, hs: 11, y0: -0.60 });
  }
  return m.build();
}
function islet(seed) {
  const r = new Rng(seed), m = new Mesher(), S = 18, b = m.count;
  const rows = [[0, 0.10, 1], [0.5, 0.09, 1], [0.85, 0.05, 1], [1, 0, 1], [0.94, -0.06, 0.8], [0.78, -0.20, 0], [0.5, -0.40, 0], [0.22, -0.62, 0], [0, -0.74, 0]];
  rows.forEach(([q, y, g], j) => { for (let i = 0; i < S; i++) { const a = i / S * TAU, e = 0.5 * q * (1 + 0.12 * Math.sin(a * 3 + seed) + r.r(-0.05, 0.05)); m.vert(Math.cos(a) * e, y + (g ? 0 : r.r(-0.04, 0.04)), Math.sin(a) * e, g > 0.9 ? tone('#7cc46a', '#a9e07c', r.next()) : g > 0 ? hex('#6ba95c') : tone('#8a6f5c', '#b7977a', r.next())); } });
  for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < S; i++) { const a = b + j * S + i, c = b + j * S + (i + 1) % S; m.idx.push(a, c, a + S, c, c + S, a + S); }
  for (const [x, z, s] of [[-0.12, -0.08, 1], [0.16, 0.05, 0.72]]) {
    m.tube([[x, 0.06, z], [x + 0.02, 0.2 * s, z], [x, 0.34 * s, z]], () => 0.024 * s, 6, '#9a6f4e');
    m.ball([x, 0.44 * s, z], [0.17 * s, 0.16 * s, 0.17 * s], (a, y) => tone('#ff9ab4', '#ffd9e2', y * 0.5 + 0.5), { ws: 11, hs: 8, disp: (a, y, c) => 0.10 * Math.sin(a * 7) * Math.cos(c * 6 + y * 5), anim: () => [0, 0, 0, 0.03] });
  }
  return m.build();
}
function crystal(seed) {
  const r = new Rng(seed), m = new Mesher();
  for (let i = 0; i < 7; i++) {
    const f = m.count, h = r.r(0.25, 0.75) * (i ? 0.7 : 1.1), R = r.r(0.05, 0.095), a = i / 7 * TAU, ti = i ? r.r(0.25, 0.65) : 0.05;
    for (let k = 0; k < 6; k++) { // 平面硬邊六角柱
      const a0 = k / 6 * TAU, a1 = (k + 1) / 6 * TAU, P = (q, rr, y) => [Math.cos(q) * rr, y, Math.sin(q) * rr], s = 0.62 + 0.38 * Math.abs(Math.cos(a0 * 1.5));
      const v = [P(a0, R, 0), P(a1, R, 0), P(a1, R * 1.05, h * 0.75), P(a0, R * 1.05, h * 0.75), [0, h, 0]];
      const id = v.slice(0, 4).map((p, j) => m.vert(...p, sh(s * (j < 2 ? 0.55 : 1), j < 2 ? 0.05 : 0.35))); m.quad(id[0], id[3], id[2], id[1]);
      const t = [v[3], v[2], v[4]].map((p, j) => m.vert(...p, sh(s * 1.1 + (j === 2 ? 0.2 : 0), 0.45))); m.tri(t[0], t[2], t[1]);
    }
    m.xform(f, (x, y, z) => { const x2 = x * Math.cos(ti) + y * Math.sin(ti), y2 = -x * Math.sin(ti) + y * Math.cos(ti); return [x2 * Math.cos(a) - z * Math.sin(a), y2 - 0.03, x2 * Math.sin(a) + z * Math.cos(a)]; });
  }
  return m.build();
}
function planet(seed) {
  const r = new Rng(seed), m = new Mesher(), bands = r.next() * 5;
  m.ball([0, 0.4, 0], 0.27, (x, y, z) => sh(clamp(0.80 + 0.22 * Math.sin(y * 9 + bands + Math.sin(x * 4 + z * 3) * 0.7), 0.5, 1.15), 0.12), { ws: 24, hs: 16 });
  const S = 44, b = m.count;
  for (const [R, s] of [[0.36, 0.7], [0.44, 1.15], [0.50, 0.8], [0.56, 1.1]]) for (let i = 0; i < S; i++) { const a = i / S * TAU; m.vert(Math.cos(a) * R, 0.4 + Math.cos(a + 0.6) * R * 0.32, Math.sin(a) * R, sh(s, 0.35)); }
  for (let j = 0; j < 3; j++) for (let i = 0; i < S; i++) { const a = b + j * S + i, c = b + j * S + (i + 1) % S; m.idx.push(a, a + S, c, c, a + S, c + S); }
  return m.build();
}
function amphora() {
  const m = new Mesher();
  const pr = [[0.05, 0], [0.09, 0.04], [0.17, 0.18], [0.19, 0.30], [0.15, 0.42], [0.07, 0.50], [0.06, 0.57], [0.09, 0.61], [0.065, 0.61], [0.045, 0.52]];
  const f = m.count;
  m.tube(pr.map((q) => [0, q[1], 0]), (t) => pr[Math.round(t * 9)][0], 14, (t) => { const k = Math.round(t * 9); return k === 3 || k === 4 ? tone('#8a4a34', '#b0644a', 0.4) : k === 9 ? hex('#2c1c1c') : tone('#a85e44', '#d18e68', t); }, () => A, false);
  for (const s of [-1, 1]) m.tube([[s * 0.06, 0.55, 0], [s * 0.17, 0.55, 0], [s * 0.19, 0.44, 0], [s * 0.15, 0.38, 0]], () => 0.017, 6, '#b8704f');
  m.xform(f, (x, y, z) => { const a = 1.12; return [x * Math.cos(a) + y * Math.sin(a) - 0.25, -x * Math.sin(a) + y * Math.cos(a) + 0.13, z]; });
  return m.build();
}

// h = 成長所需的淨高（以 instance 縮放前計）
export const PROPS = {
  floor: { g: () => ledge(3, 'fan'), edge: ledgeEdge(3, 'fan'), rock: true, h: 0.05 },
  ledBean: L_(3, 'bean'), ledSpur: L_(17, 'spur'), ledLobes: L_(41, 'lobes'), ledHook: L_(8, 'hook'), ledFan: L_(29, 'fan'), ledStrip: L_(52, 'strip'),
  wallA: W_(4), wallB: W_(19), wallC: W_(37), wallD: W_(58), wallE: W_(73),
  ao: { g: () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), ao: true, h: 0.01 },
  boulderA: { g: () => boulder(5), rock: true, h: 0.55 }, boulderB: { g: () => boulder(23, 0.62), rock: true, h: 0.5 }, boulderC: { g: () => boulder(71, 1.15), rock: true, h: 0.8 },
  branchA: { g: () => branchCoral(2), h: 0.8 }, branchB: { g: () => branchCoral(9, { stems: 5, depth: 3, rad: 0.048, len: 0.26, spread: 1.15 }), h: 0.75 },
  staghorn: { g: () => branchCoral(33, { stems: 3, depth: 3, rad: 0.07, len: 0.34, lean: 0.35, kids: [2, 2] }), h: 0.9 },
  pomA: { g: () => pomCoral(4), h: 0.5 }, pomB: { g: () => pomCoral(12, { n: 70, r: 0.032, l: 0.16, R: 0.33 }), h: 0.5 }, pomC: { g: () => pomCoral(29, { n: 34, r: 0.055, l: 0.17, R: 0.27 }), h: 0.48 },
  anemA: { g: () => anemone(6, { base: [0.85, 0.5, 0.72] }), h: 0.5 }, anemB: { g: () => anemone(15, { base: [0.62, 0.52, 0.86], n: 54, l: 0.23, tip: [1.1, 1.1, 0.75] }), h: 0.45 },
  brain: { g: () => brainCoral(8), h: 0.4 }, plate: { g: () => plateCoral(10), h: 0.5 }, tubeSp: { g: () => tubeSponge(13), h: 0.6 }, cupSp: { g: () => tubeSponge(21, { n: 7, h: 0.24, r: 0.10 }), h: 0.35 },
  fan: { g: () => seaFan(14), h: 0.85 },
  kelpA: { g: () => kelp(1), h: 4, tall: true }, kelpB: { g: () => kelp(19), h: 4, tall: true },
  grass: { g: () => grass(3), h: 0.55 }, algae: { g: () => grass(8, { n: 12, h: 0.50, w: 0.034, wave: true, spread: 0.12, col: (t) => tone([0.22, 0.46, 0.22], [0.62, 0.90, 0.36], t) }), h: 0.5 },
  redAlgae: { g: () => grass(12, { n: 16, h: 0.34, w: 0.026, wave: true, spread: 0.13, col: (t) => tone([0.42, 0.14, 0.24], [0.94, 0.42, 0.46], t) }), h: 0.35 },
  star: { g: starProp, h: 0.1 }, shell: { g: () => shell(1), h: 0.1 }, pebbles: { g: () => pebbles(6), h: 0.1 },
  worm: { g: () => tubeWorm(7), h: 0.75 }, vent: { g: () => vent(2), h: 0.9 }, glow: { g: () => glowCoral(5), h: 0.55 }, polyp: { g: () => glowPolyp(3), h: 0.35 },
  lily: { g: () => seaLily(9), h: 0.95 }, glassSp: { g: () => glassSponge(4), h: 0.7 }, amphora: { g: amphora, h: 0.4 },
  barnacle: { g: () => barnacles(5), h: 0.1 }, mussel: { g: () => mussels(8), h: 0.15 },
  cloud: { g: () => cloudPuff(3), h: 0.45 }, cloudB: { g: () => cloudPuff(31), h: 0.45 }, islet: { g: () => islet(5), h: 0.6 },
  crystal: { g: () => crystal(3), h: 0.75 }, planet: { g: () => planet(6), h: 0.8 },
};
