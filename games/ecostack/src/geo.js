// 程式建模工具：放樣、管狀、橢球、鰭片…全部合併成單一幾何，附帶頂點色與動畫權重
// color = rgb + 自發光；anim = (側向波、拍翼、收縮、隨流搖擺)
import * as THREE from '../vendor/three.module.min.js';
import { hex, mix3, clamp, lerp, TAU } from './util.js';

const A0 = [0, 0, 0, 0];
const toCol = (c) => (typeof c === 'string' ? hex(c) : c);

export class Mesher {
  static detail = 1;   // 手機降低細分，少約三成頂點
  constructor() { this.p = []; this.c = []; this.a = []; this.n = []; this.idx = []; this.parts = []; }
  get count() { return this.p.length / 3; }
  vert(x, y, z, c, a = A0) {
    this.p.push(x, y, z); this.c.push(c[0], c[1], c[2], c[3] || 0); this.a.push(a[0], a[1], a[2], a[3] || 0); return this.count - 1;
  }
  tri(a, b, c) { this.idx.push(a, b, c); }
  quad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); }

  // 沿 +x 方向的放樣：rings = [{x, y, z, h, w, k}]，每圈 seg 點；col(u, ang, p) / anim(u, p)
  loft(rings, seg, col, anim = () => A0, cap = true) {
    const base = this.count, cf = typeof col === 'function' ? col : () => toCol(col);
    rings.forEach((r, i) => {
      const u = r.u ?? i / (rings.length - 1);
      for (let s = 0; s < seg; s++) {
        const a = s / seg * TAU, ca = Math.cos(a), sa = Math.sin(a), k = r.k ?? 1;
        const sy = Math.sign(sa) * Math.pow(Math.abs(sa), k), sz = Math.sign(ca) * Math.pow(Math.abs(ca), k);
        const hh = sa > 0 ? (r.ht ?? r.h) : (r.hb ?? r.h);
        const p = [r.x, (r.y || 0) + sy * hh, (r.z || 0) + sz * r.w];
        this.vert(p[0], p[1], p[2], toCol(cf(u, a, p, sy, sz)), anim(u, p));
      }
    });
    for (let i = 0; i < rings.length - 1; i++) for (let s = 0; s < seg; s++) {
      const a = base + i * seg + s, b = base + i * seg + (s + 1) % seg, c = a + seg, d = b + seg;
      this.idx.push(a, b, c, b, d, c);
    }
    if (cap) for (const e of [0, rings.length - 1]) {
      const r = rings[e], u = r.u ?? e / (rings.length - 1), p = [r.x + (e ? -1 : 1) * 0.0, r.y || 0, r.z || 0];
      const v = this.vert(...p, toCol(cf(u, 0, p, 0, 0)), anim(u, p));
      for (let s = 0; s < seg; s++) { const a = base + e * seg + s, b = base + e * seg + (s + 1) % seg; e ? this.tri(v, a, b) : this.tri(v, b, a); }
    }
    return this;
  }
  // 沿任意路徑的管：pts = [[x,y,z]...], rad(t), col(t, ang)
  tube(pts, rad, seg, col, anim = () => A0, capEnd = true) {
    if (Mesher.detail < 1) seg = Math.max(4, Math.round(seg * Mesher.detail));
    const base = this.count, n = pts.length, cf = typeof col === 'function' ? col : () => toCol(col);
    let up = [0, 1, 0];
    const T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(), R = new THREE.Vector3(0.123, 0.2, 1).normalize();
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], t = i / (n - 1), r = rad(t);
      T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      N.copy(R).addScaledVector(T, -R.dot(T)).normalize(); R.copy(N); B.crossVectors(T, N);
      for (let s = 0; s < seg; s++) {
        const q = s / seg * TAU, cx = Math.cos(q) * r, sx = Math.sin(q) * r;
        const p = [pts[i][0] + N.x * cx + B.x * sx, pts[i][1] + N.y * cx + B.y * sx, pts[i][2] + N.z * cx + B.z * sx];
        this.vert(p[0], p[1], p[2], toCol(cf(t, q, p)), anim(t, p));
      }
    }
    for (let i = 0; i < n - 1; i++) for (let s = 0; s < seg; s++) {
      const a = base + i * seg + s, b = base + i * seg + (s + 1) % seg; this.idx.push(a, b, a + seg, b, b + seg, a + seg);
    }
    if (capEnd) {
      const e = pts[n - 1], q = pts[n - 2], r = rad(1) * 0.7, l = Math.hypot(e[0] - q[0], e[1] - q[1], e[2] - q[2]) || 1;
      const p = [e[0] + (e[0] - q[0]) / l * r, e[1] + (e[1] - q[1]) / l * r, e[2] + (e[2] - q[2]) / l * r];
      const v = this.vert(...p, toCol(cf(1, 0, p)), anim(1, p)); const b = base + (n - 1) * seg;
      for (let s = 0; s < seg; s++) this.tri(v, b + s, b + (s + 1) % seg);
    }
    return this;
  }
  // 橢球；col 可為函式 (nx, ny, nz)
  ball(c, r, col, o = {}) {
    const dt = Mesher.detail, ws = Math.max(5, Math.round((o.ws || 10) * dt)), hs = Math.max(3, Math.round((o.hs || 7) * dt)), base = this.count, cf = typeof col === 'function' ? col : () => toCol(col);
    const R = Array.isArray(r) ? r : [r, r, r], y0 = o.y0 ?? -1, y1 = o.y1 ?? 1, an = o.anim || (() => A0);
    const t0 = Math.acos(clamp(y1, -1, 1)), t1 = Math.acos(clamp(y0, -1, 1));
    for (let j = 0; j <= hs; j++) for (let i = 0; i < ws; i++) {
      const th = lerp(t0, t1, j / hs), ph = i / ws * TAU, nx = Math.sin(th) * Math.cos(ph), ny = Math.cos(th), nz = Math.sin(th) * Math.sin(ph);
      const d = o.disp ? 1 + o.disp(nx, ny, nz) : 1;
      const p = [c[0] + nx * R[0] * d, c[1] + ny * R[1] * d, c[2] + nz * R[2] * d];
      this.vert(p[0], p[1], p[2], toCol(cf(nx, ny, nz)), an(p));
    }
    for (let j = 0; j < hs; j++) for (let i = 0; i < ws; i++) {
      const a = base + j * ws + i, b = base + j * ws + (i + 1) % ws; this.idx.push(a, b, a + ws, b, b + ws, a + ws);
    }
    return this;
  }
  // 平面鰭：pts 為輪廓控制點 [u, v]，o/U/V 定義平面
  fin(pts, o, Uv, Vv, col, anim = () => A0, smooth = 4) {
    let out = pts;
    if (smooth > 1) {
      const curve = new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(q[0], q[1], 0)), true, 'catmullrom', 0.5);
      out = curve.getPoints(pts.length * smooth).slice(0, -1).map((q) => [q.x, q.y]);
    }
    const contour = out.map((q) => new THREE.Vector2(q[0], q[1]));
    if (THREE.ShapeUtils.area(contour) < 0) { contour.reverse(); out.reverse(); }
    const faces = THREE.ShapeUtils.triangulateShape(contour, []), base = this.count, cf = typeof col === 'function' ? col : () => toCol(col);
    for (const q of out) {
      const p = [o[0] + Uv[0] * q[0] + Vv[0] * q[1], o[1] + Uv[1] * q[0] + Vv[1] * q[1], o[2] + Uv[2] * q[0] + Vv[2] * q[1]];
      this.vert(p[0], p[1], p[2], toCol(cf(q[0], q[1], p)), anim(p, q[0], q[1]));
    }
    for (const f of faces) this.tri(base + f[0], base + f[1], base + f[2]);
    return this;
  }
  // 帶狀葉片：中心線 + 半寬 + 寬度方向
  blade(pts, wid, dir, col, anim = () => A0) {
    const base = this.count, cf = typeof col === 'function' ? col : () => toCol(col);
    pts.forEach((q, i) => {
      const t = i / (pts.length - 1), w = wid(t);
      for (const s of [-1, 1]) { const p = [q[0] + dir[0] * w * s, q[1] + dir[1] * w * s, q[2] + dir[2] * w * s]; this.vert(...p, toCol(cf(t, s)), anim(t, p)); }
    });
    for (let i = 0; i < pts.length - 1; i++) { const a = base + i * 2; this.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    return this;
  }
  eye(x, y, z, r, o = {}) {
    for (const s of o.one ? [Math.sign(z)] : [-1, 1]) {
      const zz = Math.abs(z) * s;
      this.ball([x, y, zz], [r, r, r * 0.6], o.white || '#ffffff', { ws: 8, hs: 5, anim: o.anim && (() => o.anim) });
      this.ball([x + r * 0.18, y, zz + s * r * 0.30], [r * 0.72, r * 0.72, r * 0.45], o.iris || '#14141c', { ws: 8, hs: 5, anim: o.anim && (() => o.anim) });
      this.ball([x + r * 0.42, y + r * 0.34, zz + s * r * 0.66], [r * 0.24, r * 0.24, r * 0.16], [1, 1, 1, 0.8], { ws: 5, hs: 3, anim: o.anim && (() => o.anim) });
    }
    return this;
  }
  // 對既有頂點做變換（自 from 起）
  xform(from, fn) { for (let i = from; i < this.count; i++) { const p = fn(this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]); this.p[i * 3] = p[0]; this.p[i * 3 + 1] = p[1]; this.p[i * 3 + 2] = p[2]; } return this; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.c, 4));
    g.setAttribute('aAnim', new THREE.Float32BufferAttribute(this.a, 4));
    g.setIndex(this.idx); g.computeVertexNormals(); g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}
export { hex, mix3, toCol };
