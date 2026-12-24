// 背景：室內水族館 → 天窗 → 戶外晴空 → 高空暮色 → 外太空
import * as THREE from '../vendor/three.module.min.js';
import { mat, U } from './glsl.js';
import { SIN_E, COS_E, CAM_DIR, H } from './config.js';
import { Mesher, hex, mix3 } from './geo.js';
import { SPECIES_BY_ID } from './creatures.js';
import { Rng, clamp, lerp, sstep, TAU } from './util.js';

const S2 = Math.SQRT1_2, FLOOR_Y = -0.42;
const QUAD_VS = /* glsl */`
uniform vec2 uHalf; out vec2 vS;
void main(){ vS = position.xy * uHalf; gl_Position = vec4(position.xy, .9999, 1.); }`;

function person(kind) {
  const m = new Mesher(), C = [1, 1, 1, 0], k = kind === 2 ? 0.62 : 1;
  const leg = (s) => m.tube([[0, 0.02, s * 0.045], [0, 0.22, s * 0.045], [0, 0.44, s * 0.04]], (t) => 0.028 + t * 0.018, 6, C, (t) => [(1 - t) * 0.13 * s, 0, 0, 0]);
  leg(1); leg(-1);
  const body = kind === 1 ? [0.115, 0.105, 0.075, 0.095, 0.05] : [0.078, 0.082, 0.088, 0.105, 0.05];
  m.tube([[0, 0.36, 0], [0, 0.48, 0], [0, 0.62, 0], [0, 0.78, 0], [0.005, 0.86, 0]], (t) => body[Math.round(t * 4)], 9, C);
  for (const s of [-1, 1]) m.tube([[0, 0.77, s * 0.105], [0.01, 0.62, s * 0.13], [0.03, 0.47, s * 0.125]], () => 0.026, 5, C, (t) => [-t * 0.09 * s, 0, 0, 0]);
  m.ball([0.012, 0.955, 0], [0.072, 0.086, 0.070], C, { ws: 10, hs: 7 });
  if (kind === 1) m.ball([-0.02, 0.94, 0], [0.085, 0.105, 0.082], C, { ws: 9, hs: 6 });
  if (kind === 0) m.ball([-0.095, 0.66, 0], [0.055, 0.12, 0.085], C, { ws: 8, hs: 6 });
  m.xform(0, (x, y, z) => [x * k * (k < 1 ? 1.15 : 1), y * k, z * k * (k < 1 ? 1.15 : 1)]);
  return m.build();
}

function cloudTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const g = c.getContext('2d'), r = new Rng(77);
  for (let v = 0; v < 2; v++) {
    g.save(); g.translate(0, v * 256); g.beginPath(); g.rect(0, 0, 1024, 256); g.clip();
    for (let q = 0; q < 2; q++) {
      const cx = 256 + q * 512, puffs = [];
      for (let i = 0; i < 15; i++) { const t = i / 14 * 2 - 1; puffs.push([cx + t * 185 + r.r(-12, 12), 172 - (1 - t * t) * r.r(20, 74), r.r(30, 46) + (1 - Math.abs(t)) * 30]); }
      for (const [x, y, R] of puffs) { const gr = g.createRadialGradient(x, y - R * 0.2, R * 0.1, x, y, R * 1.25); gr.addColorStop(0, 'rgba(255,255,255,.95)'); gr.addColorStop(0.55, 'rgba(255,255,255,.62)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(x - R * 1.3, y - R * 1.3, R * 2.6, R * 2.6); }
      for (const [x, y, R] of puffs) { const gr = g.createRadialGradient(x - R * 0.2, y - R * 0.45, 0, x - R * 0.2, y - R * 0.45, R * 0.75); gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(x - R * 1.2, y - R * 1.4, R * 2.4, R * 2.4); }
    }
    g.restore();
  }
  const t = new THREE.CanvasTexture(c); t.minFilter = THREE.LinearMipmapLinearFilter; t.colorSpace = ''; return t;
}

export class Backdrop {
  constructor(scene) {
    this.scene = scene;
    this.uHalf = { value: new THREE.Vector2(5, 9) }; this.uT = { value: 0 }; this.uAlt = { value: 0 }; this.uHall = { value: 1 }; this.uWall = { value: 4.5 }; this.uNight = { value: 0 }; this.uGlowC = { value: new THREE.Color(0.2, 0.5, 0.9) };
    const u = { uHalf: this.uHalf, uT: this.uT, uAlt: this.uAlt, uHall: this.uHall, uWall: this.uWall, uNight: this.uNight, uGlowC: this.uGlowC };
    const q = new THREE.PlaneGeometry(2, 2);
    this.sky = new THREE.Mesh(q, mat({
      vs: QUAD_VS, paint: true, uniforms: u, depthTest: false, depthWrite: false,
      fs: /* glsl */`
      in vec2 vS; uniform vec2 uHalf; uniform float uT, uAlt, uNight;
      vec3 hue(float h){ return clamp(abs(fract(h + vec3(0., .667, .333)) * 6. - 3.) - 1., 0., 1.); }
      void main(){
        float ty = vS.y / uHalf.y;
        vec3 top = ramp(8., uAlt).rgb, bot = ramp(9., uAlt).rgb;
        vec3 c = mix(bot, top, smoothstep(-1.05, 1.0, ty));
        float day = smoothstep(30., 60., uAlt) * (1. - smoothstep(225., 285., uAlt)) * (1. - uNight);
        // 柔光太陽
        vec2 sp = vS - vec2(uHalf.x * .62, uHalf.y * .62 - (uAlt - 120.) * .02);
        c += day * vec3(1., .93, .78) * exp(-dot(sp, sp) * .035) * .32;
        // 高空薄雲絲
        float w = texture(uNoise, vec2(vS.x * .012 + uTime * .0012, (vS.y + uT * .30) * .045)).r;
        c = mix(c, vec3(1.), smoothstep(.55, .95, w) * .34 * day);
        // 彩虹
        float rb = smoothstep(72., 90., uAlt) * (1. - smoothstep(138., 162., uAlt)) * (1. - uNight);
        if (rb > .001) {
          vec2 o = vec2(-uHalf.x * .15 - 1.5, -3.2 - (uAlt - 112.) * .13); float R = 8.6, d = (length(vS - o) - R) / 1.5;
          float a = smoothstep(0., .22, d) * smoothstep(1., .78, d); vec3 h = mix(vec3(1.), hue(.80 - d * .82), .55);
          c = mix(c, h, a * rb * .42 * (.55 + .45 * smoothstep(-6., 4., vS.y - o.y - 3.)));
          float d2 = (length(vS - o) - R - 2.9) / 1.7; c = mix(c, mix(vec3(1.), hue(d2 * .82), .5), smoothstep(0., .3, d2) * smoothstep(1., .7, d2) * rb * .12);
          c += (1. - smoothstep(R - .5, R + .1, length(vS - o))) * rb * .035;
        }
        // 漂浮光塵
        vec2 mp = vec2(vS.x + sin(uTime * .13) * .4, vS.y + uT * .72 - uTime * .10);
        float mt = motes(mp, .55, .34, .085) * .55 + motes(mp + 5.3, 1.2, .3, .07) * .5 + motes(mp * 1.1 + 2.1, .30, .22, .11) * .35;
        c = mix(c, vec3(1., .99, .93), mt * (day * .85 + .25 * uNight * step(20., uAlt)));
        // 星雲與星點
        float sk = max(smoothstep(238., 300., uAlt), uNight * smoothstep(8., 40., uAlt));
        if (sk > .001) {
          vec2 p = vec2(vS.x, vS.y + uT * .12);
          float n1 = texture(uNoise, p * .021 + vec2(uTime * .0006, 0.)).r, n2 = texture(uNoise, p * .047 + .37).g, n3 = texture(uNoise, vec2(p.y, p.x) * .015 + .61).r;
          float space = smoothstep(262., 320., uAlt); float band = exp(-pow((vS.x * .55 + vS.y * .30 - 1.2 + (n3 - .5) * 9.) * .30, 2.));
          vec3 neb = vec3(.42, .16, .62) * smoothstep(.40, .95, n1) + vec3(.08, .36, .62) * smoothstep(.48, 1., n2 * .6 + n1 * .5) + vec3(.85, .34, .42) * smoothstep(.60, 1., n1 * n2 * 1.9) * .8;
          float deep = 1. - .45 * smoothstep(330., 400., uAlt);
          c += neb * (band * .85 + .12) * space * .75 * deep;
          float st = motes(p + 3.1, 1.6, .5, .035) + motes(p, 3.4, .55, .055) * .8 + motes(p * 1.0 + 9.2, 6.1, .6, .085) * .5;
          c += st * sk * mix(vec3(.8, .9, 1.), vec3(1., .88, .75), n2) * (1. + band * .4);
        }
        float v = length(vS / uHalf); c *= 1. - .10 * smoothstep(.7, 1.5, v);
        c += (texelFetch(uNoise, ivec2(gl_FragCoord.xy) & 255, 0).a - .5) / 180.;
        oC = vec4(c, 1.);
      }`,
    }));
    this.hall = new THREE.Mesh(q, mat({
      vs: QUAD_VS, uniforms: u, transparent: true, depthTest: false, depthWrite: false,
      fs: /* glsl */`
      in vec2 vS; uniform vec2 uHalf; uniform float uT, uAlt, uHall, uWall; uniform vec3 uGlowC;
      const float W0 = .55, W1 = 13.2, HW = 15.5;
      // 大洋池內景：w 為離地高度
      vec3 ocean(float s, float w){
        float v = clamp((w - W0) / (W1 - W0), 0., 1.);
        vec3 c = mix(vec3(.035, .20, .42), vec3(.05, .42, .68), smoothstep(0., .45, v)); c = mix(c, vec3(.36, .80, .90), smoothstep(.45, 1.05, v));
        c *= .80 + .32 * exp(-s * s * .012);
        float f = s * .12 - (w - W1) * s * .006; float r = texture(uNoise, vec2(f + uTime * .004, .31)).b * .6 + texture(uNoise, vec2(f * 2.6 - uTime * .006, .77)).b * .45;
        c += smoothstep(.45, .95, r) * vec3(.42, .78, .85) * .32 * smoothstep(.05, .9, v);
        // 池底礁石遠影
        float k1 = .10 + .13 * texture(uNoise, vec2(s * .030 + .2, .11)).r + .05 * texture(uNoise, vec2(s * .12, .4)).g, k2 = .04 + .11 * texture(uNoise, vec2(s * .045 + .6, .53)).r + .04 * texture(uNoise, vec2(s * .2, .9)).g;
        c = mix(c, vec3(.045, .26, .47), smoothstep(.008, -.008, v - k1) * .75); c = mix(c, vec3(.022, .13, .29), smoothstep(.006, -.006, v - k2) * .9);
        return c;
      }
      float pane(float s, float w){ vec2 q = abs(vec2(s, w - (W0 + W1) * .5)) - vec2(HW, (W1 - W0) * .5) + 1.1; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - 1.1; }
      void main(){
        float s = vS.x, t = vS.y + uT, w = (t - uWall) / COS_E; vec3 c; float a = 1.;
        if (w > 0.) {
          float p = pane(s, w);
          vec3 wall = mix(vec3(.022, .055, .115), vec3(.035, .085, .165), smoothstep(16., 2., w)); wall += vec3(.05, .20, .34) * exp(-max(p, 0.) * .55) * .85;
          if (p < 0.) {
            c = ocean(s, w); float seam = abs(fract((s + 3.9) / 7.8) - .5) * 7.8; seam = 3.9 - seam; c = mix(c, c * .62, smoothstep(.05, .02, abs(seam))); c += smoothstep(.10, .06, abs(seam)) * .035;
            c *= .72 + .28 * smoothstep(0., -.7, p);
          } else {
            c = wall; c = mix(c, vec3(.20, .46, .62), smoothstep(.16, .02, p) * .75);
            // 天花嵌燈
            if (w > W1 + .6) { vec2 g = vec2(fract(s / 2.6) - .5, (w - W1 - 2.0) / 2.6); c += vec3(.85, .80, .62) * exp(-dot(g, g) * 90.) * .9 + vec3(.30, .28, .24) * exp(-g.x * g.x * 26. - max(0., -g.y) * 3. - max(0., g.y) * 90.) * .35; }
          }
          // 天窗桁架：向上打開成天空
          float rf = w - (W1 + 4.2);
          if (rf > -1.) {
            float arch = rf - s * s * -.018; float op = smoothstep(0., .10, arch);
            float g1 = abs(fract((s + arch * .55) / 2.4) - .5) * 2.4, g2 = abs(fract((s - arch * .55) / 2.4) - .5) * 2.4, g3 = abs(fract(arch / 1.9) - .5) * 1.9;
            float bar = max(max(smoothstep(.06, .03, g1), smoothstep(.06, .03, g2)), smoothstep(.07, .03, g3)); bar = max(bar, smoothstep(.22, .16, abs(arch - .08)));
            float fade = 1. - smoothstep(7.5, 10.5, arch); vec3 bc = mix(vec3(.12, .20, .30), vec3(.80, .88, .92), smoothstep(0., 9., arch));
            c = mix(c, bc, op * bar); a = mix(1., bar * fade + .10 * fade, op);
            c = mix(c, vec3(.85, .95, 1.), op * (1. - bar) * .9);
          }
        } else {
          // 拋光地板：倒映大洋池的藍光
          float d = (${FLOOR_Y.toFixed(2)} * COS_E - t) / SIN_E; vec2 g = vec2(s + d, d - s) * .7071068;
          float back = -w; vec3 base = vec3(.020, .052, .108);
          float n = texture(uNoise, vec2(s * .20, t * .05)).g;
          vec3 rf = ocean(s + (n - .5) * .5, back * 1.25 + W0) * exp(-back * .135);
          c = base + rf * (.44 + .10 * n) * smoothstep(HW + 3., HW - 4., abs(s));
          c += vec3(.12, .42, .58) * caustic(g * .42) * .20 * exp(-back * .16);
          vec2 tl = abs(fract(g / 2.2) - .5) * 2.2; c *= 1. - .16 * smoothstep(.022, .008, min(tl.x, tl.y));
          // 水缸在地板上的暈光與接觸陰影
          float bd = sdRR(g, vec2(1.74), .36);
          c += uGlowC * exp(-max(bd, 0.) * .85) * .30; c *= 1. - .72 * exp(-max(bd, 0.) * 4.2);
          c *= 1. - .30 * smoothstep(.0, 1., exp(-max(sdRR(g - vec2(.9), vec2(1.7), .5), 0.) * 1.4));
          c += exp(-back * 7.) * vec3(.10, .30, .42) * .6;
        }
        float v = length(vS / uHalf); c *= 1. - .22 * smoothstep(.75, 1.5, v);
        c += (texelFetch(uNoise, ivec2(gl_FragCoord.xy) & 255, 0).a - .5) / 160.;
        oC = vec4(c, a * uHall);
      }`,
    }));
    this.sky.frustumCulled = this.hall.frustumCulled = false; this.sky.renderOrder = -100; this.hall.renderOrder = -90;
    scene.add(this.sky, this.hall);

    // 遠方大洋池中的剪影（鯨鯊、鬼蝠魟、魚群）
    this.sil = [];
    const silMat = mat({
      side: THREE.DoubleSide, transparent: true, depthTest: false, depthWrite: false, uniforms: { ...u },
      vs: /* glsl */`in vec4 aAnim; in vec4 aCol; in vec4 iA; out float vT; out float vN; uniform float uT, uWall;
      void main(){ vec3 p = position; p.z += sin(iA.x + p.x * 5.2) * aAnim.x; p.y += sin(iA.x + p.x * 3.6 - abs(p.z) * 1.5) * aAnim.y;
        vec4 w = modelMatrix * instanceMatrix * vec4(p, 1.); vN = (mat3(instanceMatrix) * normal).y; vT = iA.w; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fs: /* glsl */`in float vT; in float vN; uniform float uHall; void main(){ vec3 c = mix(vec3(.05, .30, .52), vec3(.16, .52, .70), clamp(vN * .5 + .4, 0., 1.)); oC = vec4(c, vT * uHall); }`,
    });
    this.silGroup = new THREE.Group(); scene.add(this.silGroup);
    const rng = new Rng(Date.now() & 0xffff);
    const addSil = (id, n, size, sp, y, spread) => {
      const g = SPECIES_BY_ID[id].g().build(); const iA = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); g.setAttribute('iA', iA);
      const m = new THREE.InstancedMesh(g, silMat, n); m.frustumCulled = false; m.renderOrder = -85; this.silGroup.add(m);
      this.sil.push({ m, iA, n, size, sp, y, x: rng.r(-9, 9), dir: rng.sign(), off: Array.from({ length: n }, () => [n > 1 ? rng.r(-1, 1) * spread : 0, n > 1 ? rng.r(-1, 1) * spread * 0.42 : 0, rng.r(TAU), rng.r(0.75, 1.15)]), ph: rng.r(9) });
    };
    addSil('wshark', 1, 4.4, 0.34, 8.2, 0); addSil('manta', 2, 2.0, 0.42, 6.4, 1.7); addSil('sardine', 46, 0.34, 0.6, 9.4, 1.9); addSil('sardine', 34, 0.26, 0.5, 5.2, 1.5); addSil('turtle', 1, 0.95, 0.26, 4.6, 0); addSil('btip', 2, 1.5, 0.5, 3.6, 2.2);

    // 遊客剪影
    this.people = []; this.pMesh = [];
    const pv = (flip) => /* glsl */`in vec4 aAnim; in vec4 iA; out vec3 vN; out float vH; 
      void main(){ vec3 p = position; float h = p.y; p.x += sin(iA.x) * aAnim.x * iA.y; p.y += abs(cos(iA.x)) * .012 * iA.y; ${flip ? 'p.y = -p.y;' : ''} vec4 w = instanceMatrix * vec4(p, 1.); vN = mat3(instanceMatrix) * normal; vH = h; gl_Position = projectionMatrix * viewMatrix * w; }`;
    const pf = (flip) => /* glsl */`in vec3 vN; in float vH; uniform float uHall; void main(){ vec3 N = normalize(vN); float rim = pow(1. - max(dot(N, VDIR), 0.), 2.2);
      vec3 c = mix(vec3(.010, .022, .050), vec3(.10, .34, .50), rim * .8 + max(N.y, 0.) * .10); oC = vec4(c, ${flip ? '.34 * smoothstep(.85, .0, vH)' : '1.'} * uHall); }`;
    const pm = mat({ vs: pv(false), fs: pf(false), transparent: true, depthWrite: true, uniforms: u }), pr = mat({ vs: pv(true), fs: pf(true), transparent: true, depthTest: false, depthWrite: false, side: THREE.BackSide, uniforms: u });
    for (let k = 0; k < 3; k++) {
      const n = [9, 8, 6][k], g = person(k), iA = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); g.setAttribute('iA', iA);
      const a = new THREE.InstancedMesh(g, pr, n), b = new THREE.InstancedMesh(g, pm, n); b.instanceMatrix = a.instanceMatrix; a.frustumCulled = b.frustumCulled = false; a.renderOrder = -80; b.renderOrder = -70; scene.add(a, b); this.pMesh.push({ a, b, iA, n });
    }
    const mk = (k, i, o) => this.people.push({ k, i, size: 0.60, ph: rng.r(9), am: 1, wait: rng.r(0, 6), ...o });
    let kid = 0;
    for (let k = 0; k < 2; k++) for (let i = 0; i < this.pMesh[k].n; i++) {
      const front = rng.chance(0.24), d = front ? rng.r(4.2, 8.5) : rng.r(-8.0, -2.9), p = { s: rng.r(-8, 8), d, dir: rng.sign(), v: rng.r(0.16, 0.34), size: rng.r(0.55, 0.64) };
      mk(k, i, p); if (kid < this.pMesh[2].n && rng.chance(0.42)) mk(2, kid++, { follow: this.people[this.people.length - 1], s: 0, d: 0 });
    }
    while (kid < this.pMesh[2].n) mk(2, kid++, { s: rng.r(-6, 6), d: rng.r(-7, -3), dir: rng.sign(), v: 0.4 });

    // 雲
    const cg = new THREE.InstancedBufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute([-1, -0.5, 0, 1, -0.5, 0, 1, 0.5, 0, -1, 0.5, 0], 3)); cg.setIndex([0, 1, 2, 0, 2, 3]);
    this.cn = 16; this.cA = new THREE.InstancedBufferAttribute(new Float32Array(this.cn * 4), 4); this.cB = new THREE.InstancedBufferAttribute(new Float32Array(this.cn * 4), 4); cg.setAttribute('iA', this.cA); cg.setAttribute('iB', this.cB); cg.instanceCount = this.cn;
    this.clouds = Array.from({ length: this.cn }, (_, i) => ({ s: rng.r(-1, 1), t: i / this.cn, z: rng.r(0, 1), v: i % 4, dir: rng.sign(), sz: rng.r(0.7, 1.25) })).sort((a, b) => a.z - b.z);
    this.cloudMesh = new THREE.Mesh(cg, mat({
      transparent: true, depthTest: false, uniforms: { ...u, uTex: { value: cloudTexture() } },
      vs: /* glsl */`in vec4 iA, iB; uniform vec2 uHalf; out vec2 vU; out float vA, vZ, vY; void main(){ vec2 p = iA.xy + position.xy * iA.zw; vU = (vec2(position.x * .5 + .5, position.y + .5) + iB.xy) * .5; vA = iB.z; vZ = iB.w; vY = position.y; gl_Position = vec4(p / uHalf, .9998, 1.); }`,
      fs: /* glsl */`in vec2 vU; in float vA, vZ, vY; uniform sampler2D uTex; uniform float uAlt; void main(){ float a = texture(uTex, vU).a; vec3 bot = ramp(9., uAlt).rgb, top = ramp(8., uAlt).rgb; vec3 c = mix(mix(top, bot, .62), vec3(1.), smoothstep(-.30, .28, vY) * .85 + .10); c = mix(c, bot, (1. - vZ) * .35); oC = vec4(c, a * a * (3. - 2. * a) * vA * (.45 + .5 * vZ)); }`,
    }));
    this.cloudMesh.frustumCulled = false; this.cloudMesh.renderOrder = -60; scene.add(this.cloudMesh);

    // 幾何星體
    this.geoGroup = new THREE.Group(); scene.add(this.geoGroup); this.bodies = [];
    const flat = (g) => { const f = g.index ? g.toNonIndexed() : g; f.computeVertexNormals(); return f; };
    const bodyMat = (c1, c2) => mat({
      transparent: true, uniforms: { ...u, uC1: { value: new THREE.Color(...hex(c1)) }, uC2x: { value: new THREE.Color(...hex(c2)) } },
      vs: 'out vec3 vN; void main(){ vN = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.); }',
      fs: 'in vec3 vN; uniform vec3 uC1, uC2x; void main(){ vec3 N = normalize(vN); float k = dot(N, normalize(vec3(-.2, .8, .5))) * .5 + .5; vec3 c = mix(uC2x, uC1, k); c += pow(1. - max(dot(N, VDIR), 0.), 3.) * .35; oC = vec4(c, .92); }',
    });
    const lineMat = mat({ transparent: true, vs: 'void main(){ gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.); }', fs: 'void main(){ oC = vec4(.80, .86, 1., .42); }' });
    const G = [() => new THREE.IcosahedronGeometry(1, 0), () => new THREE.DodecahedronGeometry(1, 0), () => new THREE.OctahedronGeometry(1, 0), () => new THREE.IcosahedronGeometry(1, 1), () => new THREE.TetrahedronGeometry(1, 0)];
    const pal = [['#ffb7a0', '#6a2c70'], ['#9ad8ff', '#25317e'], ['#d0b0ff', '#3b2a86'], ['#a6f0dc', '#1d4d78'], ['#ffe0a0', '#8a3f66'], ['#ff9ec4', '#4a2a80'], ['#b8c4ff', '#2a2f72']];
    for (let i = 0; i < 9; i++) {
      const gm = flat(G[i % G.length]()), o = new THREE.Group(), core = new THREE.Mesh(gm, bodyMat(...pal[i % pal.length])); o.add(core);
      const wire = new THREE.LineSegments(new THREE.EdgesGeometry(G[(i + 1) % 3]()), lineMat); wire.scale.setScalar(1.55); if (i % 2 === 0) o.add(wire);
      if (i % 3 === 1) { const r = new THREE.Mesh(flat(new THREE.TorusGeometry(1.75, 0.045, 4, 48)), bodyMat('#fff0c8', '#8a6a9c')); r.rotation.set(1.2, 0.3, 0); o.add(r); }
      o.traverse((m) => { m.frustumCulled = false; m.renderOrder = -50; }); this.geoGroup.add(o);
      this.bodies.push({ o, s: rng.r(-1, 1), t: i / 9 + rng.r(-0.03, 0.03), size: rng.r(0.22, 0.75), par: rng.r(0.18, 0.4), r: [rng.r(-0.3, 0.3), rng.r(-0.4, 0.4)] });
    }
  }

  // view: {T, halfW, halfH, target}; alt: 相機海拔
  update(dt, view, alt, night) {
    const t = U.uTime.value; this.uHalf.value.set(view.halfW, view.halfH); this.uT.value = view.T; this.uAlt.value = alt; this.uNight.value = night;
    const hall = 1 - sstep(38, 60, alt); this.uHall.value = hall;
    const rise = Math.max(0, view.T - view.T0); this.uWall.value = 4.55 + rise * 0.16;
    this.hall.visible = hall > 0.002; this.sky.visible = true;
    const vis = this.hall.visible;
    // 剪影
    this.silGroup.visible = vis;
    if (vis) {
      const R = [S2, 0, -S2], UP = [-S2 * SIN_E, COS_E, -S2 * SIN_E], M = new THREE.Matrix4(), base = this.uWall.value;
      for (const f of this.sil) {
        const lim = Math.min(view.halfW, 15) + f.size * 1.2 + 2; f.x += f.dir * f.sp * dt; f.ph += dt * (f.n > 5 ? 7 : 1.8); if (Math.abs(f.x) > lim) { f.x = Math.sign(f.x) * lim; f.dir *= -1; }
        for (let i = 0; i < f.n; i++) {
          const [ox, oy, p, z] = f.off[i], s = f.x + ox + Math.sin(t * 0.3 + p) * 0.15, h = base + (f.y + oy + Math.sin(t * 0.25 + p) * 0.35) * COS_E, k = f.size * z, yaw = f.dir > 0 ? 0.785 + 0.15 : 0.785 + Math.PI - 0.15;
          const px = view.tx + R[0] * s + UP[0] * (h - view.T) - CAM_DIR[0] * 40, py = view.ty + UP[1] * (h - view.T) - CAM_DIR[1] * 40, pz = view.tz + R[2] * s + UP[2] * (h - view.T) - CAM_DIR[2] * 40;
          M.makeRotationY(yaw); M.scale(new THREE.Vector3(k, k, k)); M.setPosition(px, py, pz); f.m.setMatrixAt(i, M);
          f.iA.array[i * 4] = f.ph + p; f.iA.array[i * 4 + 3] = (Math.abs(s) < 15.2 ? 1 : 0) * (f.n > 5 ? 0.62 : 0.72);
        }
        f.m.instanceMatrix.needsUpdate = true; f.iA.needsUpdate = true;
      }
    }
    const pv = vis && view.T - view.halfH < 5.5;
    for (const q of this.pMesh) q.a.visible = q.b.visible = pv;
    if (pv) {
      for (const p of this.people) {
        let s, d, face;
        if (p.follow) { const f = p.follow; s = f.s - f.dir * 0.30; d = f.d + 0.10; face = f.dir; p.am = f.am; p.ph += dt * 9.5 * p.am; }
        else {
          p.wait -= dt; if (p.wait < 0) { p.stop = !p.stop; p.wait = p.stop ? 2 + Math.random() * 5 : 5 + Math.random() * 12; if (!p.stop && Math.random() < 0.3) p.dir *= -1; }
          p.am = lerp(p.am, p.stop ? 0 : 1, 1 - Math.exp(-dt * 4)); p.s += p.dir * p.v * p.am * dt; p.ph += dt * 7.2 * p.am * (p.v / 0.26); const lim = Math.min(view.halfW + 1.5, 15); if (Math.abs(p.s) > lim) { p.s = Math.sign(p.s) * lim; p.dir = -Math.sign(p.s); }
          s = p.s; d = p.d; face = p.dir;
        }
        const q = this.pMesh[p.k], o = p.i * 16, m = q.a.instanceMatrix.array, x = (s + d) * S2, z = (d - s) * S2, c = face * S2 * p.size, y = p.size;
        // 面向行進方向（螢幕左右）
        m[o] = c; m[o + 1] = 0; m[o + 2] = -c; m[o + 4] = 0; m[o + 5] = y; m[o + 6] = 0; m[o + 8] = c; m[o + 9] = 0; m[o + 10] = c; m[o + 12] = x; m[o + 13] = FLOOR_Y; m[o + 14] = z; m[o + 15] = 1;
        q.iA.array[p.i * 4] = p.ph; q.iA.array[p.i * 4 + 1] = p.am;
      }
      for (const q of this.pMesh) { q.a.instanceMatrix.needsUpdate = true; q.iA.needsUpdate = true; }
    }
    // 雲：依高度視差捲動
    const cv = sstep(34, 62, alt) * (1 - sstep(232, 276, alt)) * (night ? 0.35 : 1); this.cloudMesh.visible = cv > 0.01;
    if (this.cloudMesh.visible) {
      const span = view.halfH * 2 + 9;
      this.clouds.forEach((c, i) => {
        const par = 0.28 + c.z * 0.42; let y = ((c.t * span - view.T * par) % span + span) % span - span / 2; c.s += c.dir * dt * 0.006 * (0.5 + c.z); if (Math.abs(c.s) > 1.35) c.s = -Math.sign(c.s) * 1.35;
        const w = (1.7 + c.z * 2.3) * c.sz, k = i * 4; this.cA.array.set([c.s * (view.halfW + 1.2), y, w, w * 0.62], k); this.cB.array.set([c.v & 1, c.v >> 1, cv, c.z], k);
      });
      this.cA.needsUpdate = this.cB.needsUpdate = true;
    }
    // 幾何星體
    const gv = sstep(236, 300, alt); this.geoGroup.visible = gv > 0.01;
    if (gv > 0.01) for (const b of this.bodies) {
      const span = view.halfH * 2 + 5, y = ((b.t * span - view.T * b.par) % span + span) % span - span / 2; let s = b.s * view.halfW * 1.0; if (Math.abs(s) < 2.5) s = Math.sign(s || 1) * Math.min(view.halfW * 0.94, 2.5 + Math.abs(b.s));
      const u = [-S2 * SIN_E, COS_E, -S2 * SIN_E]; b.o.position.set(view.tx + S2 * s + u[0] * y - CAM_DIR[0] * 30, view.ty + u[1] * y - CAM_DIR[1] * 30, view.tz - S2 * s + u[2] * y - CAM_DIR[2] * 30);
      b.o.rotation.x += b.r[0] * dt; b.o.rotation.y += b.r[1] * dt; b.o.scale.setScalar(b.size * gv);
    }
  }
}
