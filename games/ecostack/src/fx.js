// 單一 draw call 的粒子／光暈系統：水滴、氣泡、光點、煙
import * as THREE from '../vendor/three.module.min.js';
import { mat } from './glsl.js';
import { SIN_E, COS_E } from './config.js';
import { TAU } from './util.js';

const CAP = 900;
export const T = { GLOW: 0, BUBBLE: 1, DROP: 2, SPARK: 3, PUFF: 4, MOTE: 5 };
const S2 = Math.SQRT1_2;

export class Fx {
  constructor(scene) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = new Float32Array(CAP * 4); this.b = new Float32Array(CAP * 4); this.c = new Float32Array(CAP * 4);
    this.at = [['iP', this.a], ['iC', this.b], ['iM', this.c]].map(([n, arr]) => { const t = new THREE.InstancedBufferAttribute(arr, 4); t.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, t); return t; });
    g.instanceCount = 0; this.g = g;
    this.mesh = new THREE.Mesh(g, mat({
      transparent: true, premultiplied: true, depthWrite: false,
      vs: /* glsl */`
      in vec4 iP, iC, iM; out vec2 vQ; out vec4 vC; flat out vec4 vM;
      const vec3 R = vec3(.7071068, 0., -.7071068);
      const vec3 UPV = vec3(-.7071068 * SIN_E, COS_E, -.7071068 * SIN_E);
      void main(){
        float ca = cos(iM.y), sa = sin(iM.y); vec2 q = position.xy * vec2(iM.z, 1. / sqrt(iM.z)); q = vec2(q.x * ca - q.y * sa, q.x * sa + q.y * ca) * iP.w;
        vQ = position.xy; vC = iC; vM = iM;
        gl_Position = projectionMatrix * viewMatrix * vec4(iP.xyz + R * q.x + UPV * q.y, 1.);
      }`,
      fs: /* glsl */`
      in vec2 vQ; in vec4 vC; flat in vec4 vM;
      void main(){
        float r = length(vQ), a = 0., ad = 0.; vec3 c = vC.rgb;
        if (vM.x < .5) { a = pow(max(0., 1. - r), 2.4) * vC.a; ad = 1.; }
        else if (vM.x < 1.5) { if (r > 1.) discard; float e = smoothstep(.45, .92, r) * smoothstep(1., .93, r); float h = smoothstep(.30, .08, length(vQ - vec2(-.38, .42))); a = (e * .62 + .06 + h * .9) * vC.a; c = mix(c, vec3(1.), h * .8 + e * .3); }
        else if (vM.x < 2.5) { if (r > 1.) discard; float e = smoothstep(.2, 1., r); float h = smoothstep(.34, .10, length(vQ - vec2(.30, .35))); a = smoothstep(1., .82, r) * (.62 + e * .3) * vC.a; c = mix(c, vec3(1.), clamp(e * .5 + h, 0., 1.)); }
        else if (vM.x < 3.5) { vec2 q = abs(vQ); float s = pow(max(0., 1. - q.x), 7.) * pow(max(0., 1. - q.y), 1.4) + pow(max(0., 1. - q.y), 7.) * pow(max(0., 1. - q.x), 1.4); a = clamp(s + pow(max(0., 1. - r), 4.), 0., 1.) * vC.a; ad = 1.; }
        else if (vM.x < 4.5) { float n = texture(uNoise, vQ * .16 + vM.w).g; a = smoothstep(1., .1, r + (n - .5) * .7) * vC.a; }
        else { a = smoothstep(1., .55, r) * vC.a; }
        if (a < .004) discard;
        oC = vec4(c * a, a * (1. - ad));
      }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 36; scene.add(this.mesh);
    this.list = []; this.n = 0; this.scale = 1;
  }
  // o: {t, x,y,z, vx,vy,vz, s, s1, c:[r,g,b], a, life, g, drag, floor}
  add(o) { if (this.list.length < CAP * 0.72) { o.age = 0; o.seed = Math.random(); this.list.push(o); } return o; }
  // 每幀即時光暈
  glow(x, y, z, s, c, a, type = 0) {
    if (this.n >= CAP) return; const k = this.n * 4, { a: A, b: B, c: C } = this;
    A[k] = x; A[k + 1] = y; A[k + 2] = z; A[k + 3] = s; B[k] = c[0]; B[k + 1] = c[1]; B[k + 2] = c[2]; B[k + 3] = a; C[k] = type; C[k + 1] = 0; C[k + 2] = 1; C[k + 3] = 0; this.n++;
  }
  begin() { this.n = 0; }
  update(dt) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const p = L[i]; p.age += dt;
      if (p.delay > 0) { p.delay -= dt; p.age = 0; continue; }
      const u = p.age / p.life;
      if (u >= 1 || (p.top !== undefined && p.y > p.top())) { L[i] = L[L.length - 1]; L.pop(); continue; }
      p.vy -= (p.g || 0) * dt; if (p.drag) { const d = Math.exp(-p.drag * dt); p.vx *= d; p.vy *= d; p.vz *= d; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.wob) p.x += Math.sin(p.age * 5 + p.seed * 20) * p.wob * dt;
      if (this.n >= CAP) continue;
      const k = this.n * 4, { a: A, b: B, c: C } = this; this.n++;
      const s = p.s1 === undefined ? p.s : p.s + (p.s1 - p.s) * u;
      A[k] = p.x; A[k + 1] = p.y; A[k + 2] = p.z; A[k + 3] = s;
      const fade = p.t === T.DROP ? Math.min(1, (1 - u) * 4) : Math.min(1, u * 8) * (1 - u * u);
      B[k] = p.c[0]; B[k + 1] = p.c[1]; B[k + 2] = p.c[2]; B[k + 3] = p.a * fade;
      let ang = p.rot || 0, asp = 1;
      if (p.t === T.DROP) { const sx = (p.vx - p.vz) * S2, sy = p.vy * COS_E - (p.vx + p.vz) * S2 * SIN_E, v = Math.hypot(sx, sy); ang = Math.atan2(sy, sx); asp = 1 + Math.min(1.5, v * 0.18); }
      C[k] = p.t; C[k + 1] = ang; C[k + 2] = asp; C[k + 3] = p.seed;
    }
  }
  flush() { this.g.instanceCount = this.n; for (const t of this.at) { t.clearUpdateRanges(); t.addUpdateRange(0, this.n * 4); t.needsUpdate = true; } this.mesh.visible = this.n > 0; }
  clear() { this.list.length = 0; }

  // 有方向性的潑水：由接觸面兩側沿移動方向甩出
  splash(rect, y, dx, dz, power, col) {
    const n = Math.round((10 + power * 12) * this.scale), hx = rect.sx / 2, hz = rect.sz / 2;
    for (let i = 0; i < n; i++) {
      const fwd = Math.random() < 0.72 ? 1 : -1; let x, z, ox = dx * fwd, oz = dz * fwd;
      const t = Math.random() * 2 - 1;
      if (dx) { x = rect.x + ox * hx; z = rect.z + t * hz; } else { x = rect.x + t * hx; z = rect.z + oz * hz; }
      const v = (1.0 + Math.random() * 2.1) * (0.65 + power * 0.5) * (fwd > 0 ? 1.15 : 0.7), sp = (Math.random() - 0.5) * 1.2;
      this.add({ t: T.DROP, x, y: y + Math.random() * 0.06, z, vx: ox * v + (dx ? 0 : sp), vy: 1.7 + Math.random() * 2.4 * (0.6 + power * 0.5), vz: oz * v + (dx ? sp : 0), g: 11, s: 0.028 + Math.random() * Math.random() * 0.075, s1: 0.015, c: col, a: 0.92, life: 0.6 + Math.random() * 0.45 });
    }
  }
  burst(x, y, z, n, c, o = {}) {
    n = Math.round(n * this.scale);
    for (let i = 0; i < n; i++) { const a = Math.random() * TAU, v = (o.v || 2) * (0.4 + Math.random() * 0.8); this.add({ t: o.t ?? T.SPARK, x, y, z, vx: Math.cos(a) * v, vy: (o.up || 0) + (Math.random() - 0.3) * v, vz: Math.sin(a) * v, g: o.g ?? 1.5, drag: o.drag ?? 2.2, s: (o.s || 0.12) * (0.5 + Math.random()), s1: 0, c, a: o.a ?? 1, life: (o.life || 0.9) * (0.6 + Math.random() * 0.6), rot: 0 }); }
  }
}
