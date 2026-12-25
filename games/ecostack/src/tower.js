// 塔身：玻璃水族箱的外殼、水體、水面、凝膠方塊與底座
import * as THREE from '../vendor/three.module.min.js';
import { H, BASE, BASE_LAYERS, CORNER, MAX_LAYERS } from './config.js';
import { U, mat, layerData, layerTex } from './glsl.js';
import { clamp, lerp, TAU, hex } from './util.js';
import { rampColor } from './ramps.js';

/* ---------- 圓角方柱：頂點以「角落符號＋法線」表示，任何尺寸都共用同一份幾何 ---------- */
const K = 5;
function prismGeometry(caps = true) {
  const aC = [], aN = [], aY = [], aF = [], idx = [];
  const S = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  const ring = [];
  for (let c = 0; c < 4; c++) for (let k = 0; k <= K; k++) {
    const a = (c + k / K) * Math.PI / 2;
    ring.push([S[c], [Math.cos(a), Math.sin(a)]]);
  }
  const n = ring.length;
  for (const y of [0, 1]) for (const r of ring) { aC.push(...r[0]); aN.push(...r[1]); aY.push(y); aF.push(0); }
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(i, i + n, j, j, i + n, j + n); }
  if (caps) for (const y of [0, 1]) {
    const b = aY.length;
    aC.push(0, 0); aN.push(0, 0); aY.push(y); aF.push(y ? 1 : -1);
    for (const r of ring) { aC.push(...r[0]); aN.push(...r[1]); aY.push(y); aF.push(y ? 1 : -1); }
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; y ? idx.push(b, b + 1 + j, b + 1 + i) : idx.push(b, b + 1 + i, b + 1 + j); }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(aY.length * 3), 3));
  g.setAttribute('aC', new THREE.Float32BufferAttribute(aC, 2));
  g.setAttribute('aN', new THREE.Float32BufferAttribute(aN, 2));
  g.setAttribute('aY', new THREE.Float32BufferAttribute(aY, 1));
  g.setAttribute('aF', new THREE.Float32BufferAttribute(aF, 1));
  g.setIndex(idx);
  return g;
}

const LAYER_VS = /* glsl */`
in vec2 aC; in vec2 aN; in float aY; in float aF;
uniform float uFirst;
out vec3 vP; out vec3 vN; flat out float vI; out float vF; out float vY;
void main(){
  float i = uFirst + float(gl_InstanceID);
  vec4 l = layerRect(i); float r = cornerR(l.zw);
  vec3 p = vec3(l.x + aC.x * (l.z - r) + aN.x * r, (i + aY) * H, l.y + aC.y * (l.w - r) + aN.y * r);
  vP = p; vN = aF == 0. ? vec3(aN.x, 0., aN.y) : vec3(0., aF, 0.); vI = i; vF = aF; vY = aY;
  gl_Position = projectionMatrix * viewMatrix * vec4(deform(p), 1.);
}`;

const BACK_FS = /* glsl */`
in vec3 vP; in vec3 vN; flat in float vI; in float vF; in float vY;
void main(){
  if (vF < -.5 && vI > .5) { vec4 b = layerRect(vI - 1.); if (sdRR(vP.xz - b.xy, b.zw, cornerR(b.zw)) < .012) discard; }
  if (vP.y > uWater + .01) discard;
  vec3 c = paint(viewST(vP));
  // 背側轉角微暗，帶出玻璃缸的體積
  c *= vF < -.5 ? .82 : 1.;
  oC = vec4(c, 1.);
}`;

const GLASS_FS = /* glsl */`
in vec3 vP; in vec3 vN; flat in float vI; in float vF; in float vY;
uniform vec3 uGlassTint;
void main(){
  vec4 l = layerRect(vI), up = layerRect(vI + 1.);
  float top = step(uTopIdx - .5, vI);
  float ru = cornerR(up.zw);
  float dUp = top > .5 ? 1. : sdRR(vP.xz - up.xy, up.zw, ru);
  float alt = altOf(vP.y);
  vec3 wc = ramp(1., alt).rgb;
  if (vF > .5) {
    float dIn = abs(sdRR(vP.xz - l.xy, l.zw, cornerR(l.zw)));
    // 最上層敞開，只留一圈玻璃缸緣
    if (top > .5) {
      float k = smoothstep(.040, .022, dIn); if (k <= 0.) discard;
      oC = vec4(mix(wc, vec3(1.), .82), k * .72); return;
    }
    // 內縮後露出的玻璃蓋
    if (dUp < .012) discard;
    float edge = smoothstep(.05, 0., dIn) + smoothstep(.05, 0., dUp) * .5;
    vec3 c = mix(wc, vec3(1.), .55);
    float sp = caustic(vP.xz * 1.3) * .4;
    oC = vec4(c + edge * .3, clamp(.30 + edge * .5 + sp, 0., .92));
    return;
  }
  vec3 N = normalize(vN);
  float nv = max(dot(N, VDIR), 0.);
  float fr = pow(max(1. - nv / .5966, 0.), 1.5);
  // 兩面玻璃各自的斜向反光，跨層連續
  float w = N.x > N.z ? vP.z : vP.x;
  float d = w * .9 + vP.y * .22;
  float st = smoothstep(.0, .06, sin(d * 2.1 + .8) - .90) * .05 + smoothstep(.0, .04, sin(d * 2.1 + 1.35) - .965) * .07;
  float bis = pow(max(dot(N, vec3(.70711, 0., .70711)), 0.), 60.);
  float a = .035 + st + fr * .55 + bis * .055;
  vec3 c = mix(uGlassTint, vec3(1.), clamp(bis * .5 + st * 6. + .25, 0., 1.));
  // 缸緣高光只畫在上層沒有蓋到的地方；上下貼齊的玻璃面視為同一整片，不留接線
  float lip = max(top, smoothstep(.006, .035, dUp));
  float yl = (1. - vY) * H;
  a += lip * (smoothstep(.035, .012, yl) * .75 + smoothstep(.12, .03, yl) * .10);
  c = mix(c, vec3(1.), lip * smoothstep(.04, .0, yl));
  oC = vec4(c, clamp(a, 0., .95));
}`;

// 最上層水面以上、靠後的兩片玻璃：淡淡一層，讓缸緣有依附
const PANE_FS = /* glsl */`
in vec3 vP; in vec3 vN; flat in float vI; in float vF; in float vY;
void main(){
  if (vF != 0. || vP.y < uWater - .06) discard;
  float a = .10 + .12 * smoothstep(.55, 1., vY);
  oC = vec4(mix(ramp(10., altOf(vP.y)).rgb, vec3(1.), .55), a);
}`;

/* ---------- 凝膠方塊：移動中的方塊、剛落下的方塊、被切掉的碎片 ---------- */
const GEL_VS = /* glsl */`
in vec2 aC; in vec2 aN; in float aY; in float aF;
uniform vec4 uRect; uniform vec4 uYS;  // yBase, height, 膨脹, 是否跟隨塔變形
out vec3 vP; out vec3 vL; out vec3 vN; out float vY; out float vF; out vec3 vWN;
void main(){
  vec2 h = uRect.zw * uYS.z; float r = min(cornerR(uRect.zw), min(h.x, h.y));
  vec3 p = vec3(aC.x * (h.x - r) + aN.x * r, (aY - .5) * uYS.y, aC.y * (h.y - r) + aN.y * r);
  vL = p; vec3 n = aF == 0. ? vec3(aN.x, 0., aN.y) : vec3(0., aF, 0.);
  vec4 w = modelMatrix * vec4(p, 1.);
  vP = w.xyz; vN = n; vWN = mat3(modelMatrix) * n; vY = aY; vF = aF;
  vec3 q = w.xyz; if (uYS.w > .5) q = deform(q);
  gl_Position = projectionMatrix * viewMatrix * vec4(q, 1.);
}`;
const GEL_FS = /* glsl */`
in vec3 vP; in vec3 vL; in vec3 vN; in float vY; in float vF; in vec3 vWN;
uniform vec4 uRect; uniform vec4 uYS;
uniform vec3 uCol, uCol2, uRim;
uniform vec4 uCut;    // 切割面方向 xz、亮度、溶解進度
uniform float uGlow, uAlpha;
void main(){
  vec3 N = normalize(vWN);
  float up = max(N.y, 0.);
  float side = vF > .5 ? 1. : 0.;
  // 三面明確明暗：頂亮、右中、左暗
  float l = vF > .5 ? 1.08 : (vF < -.5 ? .55 : mix(.70, .92, clamp(N.x * .5 + .5 - N.z * .22, 0., 1.)));
  vec2 st = viewST(vP);
  float n = texture(uNoise, vec2(st.x * .16, st.y * .16 - uTime * .02) + uRect.xy * .1).r;
  float ca = caustic(vL.xz * .9 + vL.y * .7 + uTime * .03);
  vec3 c = mix(uCol2, uCol, clamp(vY * .85 + .15 + (n - .5) * .5, 0., 1.)) * l;
  c += ca * .16 * uCol + side * .08;
  // 內部氣泡
  float b = motes(vec2(st.x, st.y - uTime * .12), 4.4, .28, .16); c += b * .35;
  // 邊緣描光
  float e = abs(sdRR(vL.xz, uRect.zw * uYS.z, min(cornerR(uRect.zw), min(uRect.z, uRect.w))));
  float yl = abs(vL.y) / (uYS.y * .5);
  float rimT = vF > .5 ? smoothstep(.10, .02, e) : smoothstep(.86, .97, vL.y / (uYS.y * .5));
  float nv = max(dot(N, VDIR), 0.);
  c = mix(c, uRim, rimT * .75);
  c += (vF == 0. ? pow(1. - min(nv / .6, 1.), 2.) * .35 : 0.) + (vF == 0. ? smoothstep(.80, .98, -vL.y / (uYS.y * .5)) * .10 : 0.);
  float bis = vF == 0. ? pow(max(dot(normalize(vN), vec3(.70711, 0., .70711)), 0.), 40.) : 0.;
  c += bis * .30;
  // 切割面：白熱亮面，往內衰減
  float hs = uCut.x != 0. ? uRect.z : uRect.w;
  float cd = hs - dot(vL.xz, uCut.xy);
  float cut = uCut.z * (dot(vN.xz, uCut.xy) > .7 && vF == 0. ? 1. : .85 * smoothstep(.34, 0., cd));
  vec3 hot = mix(vec3(1., .93, .62), vec3(1.), .4 + .4 * sin(vL.y * 20. + uTime * 12.) * .3);
  c = mix(c, hot, clamp(cut, 0., 1.));
  c = mix(c, vec3(1.), uGlow);
  // 溶解成水族箱
  float a = uAlpha;
  if (uCut.w > 0.) {
    float t = texture(uNoise, st * .33 + .17).g * .6 + texture(uNoise, st * .9).b * .25 + (1. - vY) * .3;
    float q = uCut.w * 1.35;
    float ed = smoothstep(q + .10, q, t);
    if (t < q - .02) discard;
    c = mix(c, mix(uRim, vec3(1.), .6), ed * .85);
    a *= 1. - uCut.w * .55;
  }
  oC = vec4(c, a);
}`;

/* ---------- 水面 ---------- */
const GN = 30;
class WaterSurface {
  constructor(scene) {
    const n = GN + 1; this.n = n;
    this.h = new Float32Array(n * n); this.v = new Float32Array(n * n);
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(n * n * 3); this.nor = new Float32Array(n * n * 3);
    const idx = [];
    for (let j = 0; j < GN; j++) for (let i = 0; i < GN; i++) { const a = j * n + i; idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = (j * n + i) * 3; this.pos[k] = i / GN * 2 - 1; this.pos[k + 2] = j / GN * 2 - 1; this.nor[k + 1] = 1;
    }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(idx);
    this.uRect = { value: new THREE.Vector4(0, 0, 1.5, 1.5) };
    this.uBlk = { value: new THREE.Vector4(0, 0, 0, 0) };
    this.uShadow = { value: 0 };
    const vs = /* glsl */`
      uniform vec4 uRect; out vec3 vP; out vec3 vN;
      void main(){
        vec2 q = position.xz * (uRect.zw - .015); float r = cornerR(uRect.zw);
        vec2 b = uRect.zw - .015 - r, c = clamp(q, -b, b), d = q - c; float ln = length(d); if (ln > r) q = c + d * r / ln;
        vec3 p = vec3(uRect.x + q.x, uWater + position.y, uRect.y + q.y);
        vP = p; vN = normal;
        gl_Position = projectionMatrix * viewMatrix * vec4(deform(p), 1.);
      }`;
    this.mesh = new THREE.Mesh(g, mat({
      transparent: true, vs,
      uniforms: { uRect: this.uRect, uBlk: this.uBlk, uShadow: this.uShadow },
      fs: /* glsl */`
      in vec3 vP; in vec3 vN; uniform vec4 uRect, uBlk; uniform float uShadow;
      void main(){
        vec2 q = vP.xz - uRect.xy;
        vec2 w = vec2(texture(uNoise, vP.xz * .32 + vec2(uTime * .03, uTime * .021)).g, texture(uNoise, vP.zx * .29 - vec2(uTime * .026, uTime * .031)).g) - .5;
        vec3 N = normalize(vN + vec3(w.x, 0., w.y) * .55);
        float alt = altOf(vP.y);
        vec3 surf = ramp(10., alt).rgb;
        float f = pow(1. - max(dot(N, VDIR), 0.), 2.);
        float slope = dot(N, normalize(vec3(.5, .55, -.35)));
        float spec = smoothstep(.80, .97, slope);
        float ca = caustic(vP.xz * 1.15 + N.xz * .5);
        float e = -sdRR(q, uRect.zw, cornerR(uRect.zw));
        float foam = smoothstep(.09, .02, e + (w.x + w.y) * .10);
        float lit = ramp(6., alt).g;                 // 越靠近海面，水面反光越亮
        float web = smoothstep(.30, 1.25, ca);
        vec3 deepC = mix(ramp(1., alt).rgb, surf, .55);
        vec3 c = mix(deepC, surf * 1.08, smoothstep(.2, .8, f + w.x * 1.4 + .25));
        c = mix(c, vec3(1.), clamp(spec * (.35 + .35 * lit) + web * (.22 + .40 * lit) + foam * .70, 0., 1.));
        c += (N.x - N.z) * .16;
        float a = clamp(mix(.46, .24, lit) + f * .30 + spec * .30 + web * .26 + foam * .45, 0., .95);
        // 方塊投影：輔助判斷落點
        vec2 bd = abs(vP.xz - uBlk.xy) - uBlk.zw;
        float sh = smoothstep(.10, -.06, max(bd.x, bd.y)) * uShadow;
        c = mix(c, ramp(0., alt).rgb * .55, sh * .62); a = mix(a, .80, sh * .7);
        oC = vec4(c, a);
      }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 20;
    scene.add(this.mesh);

    // 玻璃前緣的水線
    const m = n * 2 - 1; this.m = m;
    const sg = new THREE.BufferGeometry();
    this.sp = new Float32Array(m * 2 * 3); const sidx = [];
    for (let i = 0; i < m - 1; i++) sidx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    for (let i = 0; i < m; i++) {
      const u = i < n ? i / GN * 2 - 1 : 1, v = i < n ? 1 : 1 - (i - n + 1) / GN * 2;
      for (let s = 0; s < 2; s++) { const k = (i * 2 + s) * 3; this.sp[k] = u; this.sp[k + 1] = s; this.sp[k + 2] = v; }
    }
    sg.setAttribute('position', new THREE.BufferAttribute(this.sp, 3));
    this.sh = new Float32Array(m * 2);
    sg.setAttribute('aH', new THREE.BufferAttribute(this.sh, 1).setUsage(THREE.DynamicDrawUsage));
    sg.setIndex(sidx);
    this.skirt = new THREE.Mesh(sg, mat({
      transparent: true, side: THREE.DoubleSide, uniforms: { uRect: this.uRect },
      vs: /* glsl */`
      in float aH; uniform vec4 uRect; out vec3 vP; out float vD;
      void main(){
        vec2 q = position.xz * (uRect.zw - .004); float r = cornerR(uRect.zw);
        vec2 b = uRect.zw - .004 - r, c = clamp(q, -b, b), d = q - c; float ln = length(d); if (ln > r) q = c + d * r / ln;
        vec3 p = vec3(uRect.x + q.x, uWater + aH - position.y * .5, uRect.y + q.y);
        vP = p; vD = position.y * .5;
        gl_Position = projectionMatrix * viewMatrix * vec4(deform(p), 1.);
      }`,
      fs: /* glsl */`
      in vec3 vP; in float vD;
      void main(){
        float alt = altOf(vP.y);
        float ln = smoothstep(.030, .012, vD);
        vec3 c = mix(ramp(10., alt).rgb, vec3(1.), .25 + ln * .75);
        oC = vec4(c, ln * .92 + (1. - ln) * .34 * pow(1. - vD / .5, 2.));
      }`,
    }));
    this.skirt.frustumCulled = false; this.skirt.renderOrder = 21;
    scene.add(this.skirt);
    this.acc = 0; this.energy = 0;
  }
  idx(i, j) { return j * this.n + i; }
  // 落地：四周水位上衝，並沿移動方向傾斜
  impact(strength, ax, az, rnd = Math.random) {
    const n = this.n;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const u = i / GN * 2 - 1, v = j / GN * 2 - 1, e = Math.max(Math.abs(u), Math.abs(v));
      const k = this.idx(i, j);
      this.v[k] += strength * ((e * e - 0.42) * 0.055 + (u * ax + v * az) * 0.05 + (rnd() - 0.5) * 0.016);
    }
    this.energy = 1;
  }
  drip(u, v, s) {
    const i = clamp(Math.round((u * 0.5 + 0.5) * GN), 1, GN - 1), j = clamp(Math.round((v * 0.5 + 0.5) * GN), 1, GN - 1);
    this.v[this.idx(i, j)] -= s; this.energy = 1;
  }
  step() {
    const { h, v, n } = this; let e = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, c = h[k];
      const l = i > 0 ? h[k - 1] : c, r = i < GN ? h[k + 1] : c, u = j > 0 ? h[k - n] : c, d = j < GN ? h[k + n] : c;
      v[k] = (v[k] + (l + r + u + d - 4 * c) * 0.17 - c * 0.004) * 0.978;
    }
    for (let k = 0; k < n * n; k++) { h[k] = clamp(h[k] + v[k], -0.22, 0.26); e += Math.abs(v[k]); }
    this.energy = e / (n * n);
  }
  update(dt) {
    this.acc = Math.min(this.acc + dt, 0.05);
    let did = false;
    while (this.acc >= 1 / 60) { this.acc -= 1 / 60; if (this.energy > 1e-5) { this.step(); did = true; } }
    if (!did && this.settled) return;
    this.settled = !did;
    const { h, n, pos, nor } = this;
    const sx = 2 * this.uRect.value.z / GN, sz = 2 * this.uRect.value.w / GN;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, q = k * 3; pos[q + 1] = h[k];
      const dx = (h[j * n + Math.min(i + 1, GN)] - h[j * n + Math.max(i - 1, 0)]) / (2 * sx);
      const dz = (h[Math.min(j + 1, GN) * n + i] - h[Math.max(j - 1, 0) * n + i]) / (2 * sz);
      const l = Math.hypot(dx, 1, dz); nor[q] = -dx / l; nor[q + 1] = 1 / l; nor[q + 2] = -dz / l;
    }
    this.mesh.geometry.attributes.position.needsUpdate = true; this.mesh.geometry.attributes.normal.needsUpdate = true;
    for (let i = 0; i < this.m; i++) {
      const k = i < n ? GN * n + i : (GN - (i - n + 1)) * n + GN;
      this.sh[i * 2] = this.sh[i * 2 + 1] = h[k];
    }
    this.skirt.geometry.attributes.aH.needsUpdate = true;
  }
  reset() { this.h.fill(0); this.v.fill(0); this.energy = 0; this.settled = false; }
}

/* ---------- 底座 ---------- */
const FRAME_LIGHT = /* glsl */`
  vec3 frameLit(vec3 alb, vec3 N, float alt, float gloss){
    float k = N.y > .5 ? 1.06 : mix(.66, .93, clamp(N.x * .5 + .5 - N.z * .15, 0., 1.));
    vec3 lt = mix(ramp(2., alt).rgb, vec3(1.), .62);
    vec3 c = alb * k * lt;
    c += pow(max(dot(N, normalize(vec3(.6, .7, .35))), 0.), 24.) * gloss;
    return c;
  }`;
const WOOD = /* glsl */`
  vec3 wood(vec3 base, vec2 uv){
    float g = texture(uNoise, vec2(uv.x * .18, uv.y * 2.6)).g; float r = texture(uNoise, vec2(uv.x * .5, uv.y * 7.)).b;
    return base * (.84 + .24 * g + .10 * r);
  }`;

export const FRAMES = {
  oak:     { name: '白橡木', main: '#f5f2ec', trim: '#d3a066', gloss: 0.25, metal: 0 },
  coral:   { name: '珊瑚粉', main: '#ffd9d6', trim: '#ff8d86', gloss: 0.5, metal: 1 },
  celadon: { name: '青瓷',   main: '#cfeee2', trim: '#4fa893', gloss: 0.7, metal: 1 },
  ebony:   { name: '黑檀金', main: '#25242c', trim: '#e2b55a', gloss: 0.8, metal: 1 },
  aurora:  { name: '極光',   main: '#e9e6ff', trim: '#8f7bff', gloss: 0.9, metal: 1 },
};

export class Tower {
  constructor(scene) {
    this.scene = scene;
    this.layers = [];
    this.uFirst = { value: 0 };
    const pg = prismGeometry(true);
    this.back = new THREE.Mesh(pg, mat({ vs: LAYER_VS, fs: BACK_FS, paint: true, side: THREE.BackSide, uniforms: { uFirst: this.uFirst } }));
    this.uGlassTint = { value: new THREE.Color(0.55, 0.88, 0.92) };
    this.glass = new THREE.Mesh(pg, mat({ vs: LAYER_VS, fs: GLASS_FS, transparent: true, uniforms: { uFirst: this.uFirst, uGlassTint: this.uGlassTint } }));
    const tg = prismGeometry(false); tg.instanceCount = 1;
    this.uTop = { value: 0 };
    this.pane = new THREE.Mesh(tg, mat({ vs: LAYER_VS, fs: PANE_FS, transparent: true, side: THREE.BackSide, uniforms: { uFirst: this.uTop } }));
    this.back.frustumCulled = this.glass.frustumCulled = this.pane.frustumCulled = false;
    this.back.renderOrder = 5; this.pane.renderOrder = 19; this.glass.renderOrder = 24;
    scene.add(this.back, this.pane, this.glass);
    this.prism = pg;

    this.water = new WaterSurface(scene);

    // 凝膠方塊池
    this.gelGeo = prismGeometry(true); this.gelGeo.instanceCount = 1;
    this.gels = [];
    for (let i = 0; i < 14; i++) {
      const u = {
        uRect: { value: new THREE.Vector4(0, 0, 1, 1) }, uYS: { value: new THREE.Vector4(0, H, 1, 0) },
        uCol: { value: new THREE.Color() }, uCol2: { value: new THREE.Color() }, uRim: { value: new THREE.Color() },
        uCut: { value: new THREE.Vector4() }, uGlow: { value: 0 }, uAlpha: { value: 1 },
      };
      const m = new THREE.Mesh(this.gelGeo, mat({ vs: GEL_VS, fs: GEL_FS, paint: true, transparent: true, depthWrite: true, uniforms: u }));
      m.frustumCulled = false; m.visible = false; m.renderOrder = 30; m.userData.u = u; m.userData.free = true;
      scene.add(m); this.gels.push(m);
    }

    this.uMain = { value: new THREE.Color() }; this.uTrim = { value: new THREE.Color() }; this.uFr = { value: new THREE.Vector2(0.25, 0) };

    // 底座：上木下白的雙層圓角台
    this.pedestal = [];
    for (const [y0, hh, half, r, wood] of [[-0.17, 0.17, BASE / 2 + 0.17, 0.32, 1], [-0.42, 0.25, BASE / 2 + 0.24, 0.36, 0]]) {
      const g = prismGeometry(true); g.instanceCount = 1;
      const m = new THREE.Mesh(g, mat({
        uniforms: { uMain: this.uMain, uTrim: this.uTrim, uFr: this.uFr, uB: { value: new THREE.Vector4(y0, hh, half, r) }, uWood: { value: wood } },
        vs: /* glsl */`
        in vec2 aC; in vec2 aN; in float aY; in float aF; uniform vec4 uB; out vec3 vN; out vec3 vP; out float vY; out vec2 vL; out float vF;
        void main(){ vec3 p = vec3(aC.x * (uB.z - uB.w) + aN.x * uB.w, uB.x + aY * uB.y, aC.y * (uB.z - uB.w) + aN.y * uB.w);
          vN = aF == 0. ? vec3(aN.x, 0., aN.y) : vec3(0., aF, 0.); vP = p; vY = aY; vL = p.xz; vF = aF;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
          // 底座頂面與魚缸底面同高，深度往後讓 0.12 單位，避免兩面互搶而閃爍（畫面位置不變）
          gl_Position.z += .0006 * gl_Position.w; }`,
        fs: FRAME_LIGHT + WOOD + /* glsl */`
        in vec3 vN; in vec3 vP; in float vY; in vec2 vL; in float vF; uniform vec3 uMain, uTrim; uniform vec2 uFr; uniform vec4 uB; uniform float uWood;
        void main(){
          vec3 N = normalize(vN); vec2 uv = vF > .5 ? vL.xy : vec2(N.x > N.z ? vP.z : vP.x, vP.y);
          vec3 a = uWood > .5 ? (uFr.y > .5 ? uTrim : wood(uTrim, uv)) : uMain;
          float t = sdRR(vL, vec2(1.5), .2);
          if (vF > .5 && uWood > .5) a *= .62 + .38 * smoothstep(-.02, .14, t);
          vec3 c = frameLit(a, N, 0., uFr.x);
          float e = vF > .5 ? smoothstep(.05, .0, abs(sdRR(vL, vec2(uB.z), uB.w))) : smoothstep(.86, 1., vY);
          c += e * .10; c *= vF == 0. ? .80 + .2 * vY : 1.;
          c = mix(c, c * vec3(.70, .84, 1.04), .42);
          oC = vec4(c, 1.);
        }`,
      }));
      m.frustumCulled = false; m.renderOrder = 2; scene.add(m); this.pedestal.push(m);
    }
    this.setFrame('oak');
    this.sq = { a: 0, v: 0, lx: 0, lz: 0, vx: 0, vz: 0 };
  }

  setFrame(id) {
    const f = FRAMES[id] || FRAMES.oak;
    this.uMain.value.setRGB(...hex(f.main), ''); this.uTrim.value.setRGB(...hex(f.trim), '');
    this.uFr.value.set(f.gloss, f.metal);
  }

  /* ----- 圖層資料 ----- */
  setLayer(i, r) {
    const k = i * 4; layerData[k] = r.x; layerData[k + 1] = r.z; layerData[k + 2] = r.sx / 2; layerData[k + 3] = r.sz / 2;
    layerTex.needsUpdate = true; this.layers[i] = { x: r.x, z: r.z, sx: r.sx, sz: r.sz };
  }
  get topIdx() { return this.layers.length - 1; }
  get topY() { return this.layers.length * H; }
  get top() { return this.layers[this.layers.length - 1]; }
  reset() {
    layerData.fill(0); layerTex.needsUpdate = true; this.layers.length = 0;
    for (let i = 0; i < BASE_LAYERS; i++) this.setLayer(i, { x: 0, z: 0, sx: BASE, sz: BASE });
    for (const g of this.gels) this.freeGel(g);
    this.water.reset(); Object.assign(this.sq, { a: 0, v: 0, lx: 0, lz: 0, vx: 0, vz: 0 });
    this.syncTop();
  }
  syncTop() {
    const t = this.top; U.uTopIdx.value = this.uTop.value = this.topIdx; U.uWater.value = this.topY - 0.2;
    this.water.uRect.value.set(t.x, t.z, t.sx / 2, t.sz / 2); this.water.settled = false;
  }
  push(r) { this.setLayer(this.layers.length, r); this.syncTop(); }

  gel() { const g = this.gels.find((q) => q.userData.free) || this.gels[this.gels.length - 1]; g.userData.free = false; g.visible = true; g.rotation.set(0, 0, 0); g.scale.set(1, 1, 1); return g; }
  freeGel(g) { g.userData.free = true; g.visible = false; }
  styleGel(g, alt, hue = 0) {
    const c = rampColor('GEL', alt), u = g.userData.u;
    const col = new THREE.Color().setRGB(c[0], c[1], c[2], ''); const hsl = {}; col.getHSL(hsl);
    col.setHSL((hsl.h + hue + 1) % 1, clamp(hsl.s * 0.95, 0, 1), clamp(hsl.l, 0, 0.72));
    u.uCol.value.copy(col); u.uCol2.value.setHSL((hsl.h + hue + 0.035 + 1) % 1, clamp(hsl.s, 0, 1), hsl.l * 0.66);
    u.uRim.value.setHSL((hsl.h + hue + 1) % 1, 0.9, 0.94);
    u.uCut.value.set(0, 0, 0, 0); u.uGlow.value = 0; u.uAlpha.value = 0.95; u.uYS.value.set(0, H, 1, 0);
  }

  squash(a, lx, lz) { this.sq.v += a; this.sq.vx += lx; this.sq.vz += lz; }

  setWindow(first, count) {
    first = clamp(first, 0, this.layers.length - 1);
    this.uFirst.value = first; this.prism.instanceCount = clamp(count, 1, this.layers.length - first);
  }

  update(dt) {
    const s = this.sq; // 彈簧
    const n = 3, h = dt / n;
    for (let i = 0; i < n; i++) {
      s.v += (-s.a * 520 - s.v * 19) * h; s.a += s.v * h;
      s.vx += (-s.lx * 240 - s.vx * 10) * h; s.lx += s.vx * h;
      s.vz += (-s.lz * 240 - s.vz * 10) * h; s.lz += s.vz * h;
    }
    U.uSq.value.set(s.a, this.topY, s.lx, s.lz);
    this.water.update(dt);
  }
}

/* ---------- 光波環與水冠 ---------- */
export class Rings {
  constructor(scene) {
    const g = new THREE.BufferGeometry(), aC = [], aN = [], aE = [], aA = [], idx = [];
    const S = [[1, 1], [-1, 1], [-1, -1], [1, -1]], KK = 8; let n = 0;
    // 每邊補中間點，讓水冠有足夠細節
    const pts = [];
    for (let c = 0; c < 4; c++) {
      for (let k = 0; k <= KK; k++) { const a = (c + k / KK) * Math.PI / 2; pts.push([S[c], S[c], 0, [Math.cos(a), Math.sin(a)]]); }
      const nx = S[(c + 1) % 4], a = (c + 1) * Math.PI / 2;
      for (let k = 1; k < 14; k++) pts.push([S[c], nx, k / 14, [Math.cos(a), Math.sin(a)]]);
    }
    for (let i = 0; i <= pts.length; i++) {
      const [c0, c1, t, nn] = pts[i % pts.length];
      for (const e of [0, 0.5, 1]) { aC.push(lerp(c0[0], c1[0], t), lerp(c0[1], c1[1], t)); aN.push(...nn); aE.push(e); aA.push(i / pts.length); n++; }
      if (i < pts.length) { const b = i * 3; for (const q of [0, 1]) idx.push(b + q, b + q + 1, b + q + 3, b + q + 3, b + q + 1, b + q + 4); }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aC', new THREE.Float32BufferAttribute(aC, 2)); g.setAttribute('aN', new THREE.Float32BufferAttribute(aN, 2));
    g.setAttribute('aE', new THREE.Float32BufferAttribute(aE, 1)); g.setAttribute('aA', new THREE.Float32BufferAttribute(aA, 1)); g.setIndex(idx);
    this.list = [];
    for (let i = 0; i < 8; i++) {
      const u = { uR: { value: new THREE.Vector4() }, uE: { value: new THREE.Vector4() }, uK: { value: new THREE.Vector4() }, uC2: { value: new THREE.Color() } };
      const m = new THREE.Mesh(g, mat({
        transparent: true, premultiplied: true, side: THREE.DoubleSide, uniforms: u,
        vs: /* glsl */`
        in vec2 aC, aN; in float aE, aA; uniform vec4 uR, uE, uK; out float vE, vA;
        void main(){
          float r = cornerR(uR.zw); float cr = uK.x;
          float jag = texture(uNoise, vec2(aA * 3., uK.w)).b * .8 + texture(uNoise, vec2(aA * 9., uK.w + .3)).b * .5;
          float e = mix(uE.x, uE.y, aE);
          vec3 p = vec3(uR.x + aC.x * (uR.z - r) + aN.x * (r + e), uE.z, uR.y + aC.y * (uR.w - r) + aN.y * (r + e));
          p.y += cr * aE * jag * (1. + .8 * dot(aN, uK.yz));
          vE = aE; vA = aA; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
        }`,
        fs: /* glsl */`
        in float vE, vA; uniform vec4 uE, uK; uniform vec3 uC2;
        void main(){
          float n = texture(uNoise, vec2(vA * 6., uK.w + vE * .2)).g;
          float a = uK.x > 0. ? (1. - vE) * smoothstep(.15, .5, n + (1. - vE) * .5) : smoothstep(0., .8, vE) * smoothstep(1., .86, vE);
          a *= uE.w; vec3 c = mix(uC2, vec3(1.), uK.x > 0. ? .55 : pow(vE, 3.));
          oC = vec4(c * a, a * (uK.x > 0. ? .75 : .15));
        }`,
      }));
      m.frustumCulled = false; m.visible = false; m.renderOrder = 33; scene.add(m);
      this.list.push({ m, u, t: 1, life: 1 });
    }
  }
  spawn(rect, y, o) {
    const r = this.list.find((q) => q.t >= q.life) || this.list[0];
    r.t = 0; r.life = o.life; r.o = o; r.m.visible = true;
    r.u.uR.value.set(rect.x, rect.z, rect.sx / 2, rect.sz / 2); r.u.uC2.value.setRGB(...o.color, '');
    r.u.uK.value.set(o.crown || 0, o.dx || 0, o.dz || 0, Math.random()); r.y = y; this.apply(r);
  }
  apply(r) {
    const k = r.t / r.life, e = 1 - Math.pow(1 - k, 3), o = r.o;
    if (o.crown) { r.u.uE.value.set(0.01 + e * 0.05, 0.05 + e * o.reach, r.y - k * k * 0.25, (1 - k) * o.alpha); r.u.uK.value.x = o.crown * Math.sin(Math.min(1, k * 1.25) * Math.PI * 0.85); }
    else r.u.uE.value.set(e * o.reach - o.width * (1 - k * 0.5), e * o.reach, r.y, Math.pow(1 - k, 1.6) * o.alpha);
  }
  update(dt) { for (const r of this.list) if (r.t < r.life) { r.t += dt; if (r.t >= r.life) r.m.visible = false; else this.apply(r); } }
  clear() { for (const r of this.list) { r.t = r.life; r.m.visible = false; } }
}
