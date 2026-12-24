// 生態系：依海拔亂數生成岩棚、珊瑚與居民，隨塔增高而「長出來」
import * as THREE from '../vendor/three.module.min.js';
import { H, BASE_LAYERS } from './config.js';
import { U, mat } from './glsl.js';
import { PROPS } from './props.js';
import { SPECIES, SPECIES_BY_ID } from './creatures.js';
import { Rng, clamp, lerp, sstep, hex, TAU, damp } from './util.js';
import { T } from './fx.js';

const S2 = Math.SQRT1_2, RARITY = [0, 1, 1, 0.17, 0.035];

/* ---------- 材質 ---------- */
export const lifeMat = mat({
  lit: true, side: THREE.DoubleSide,
  vs: /* glsl */`
  in vec4 aCol, aAnim, iA, iC;   // iA: 相位、振幅、膨脹、是否裁切　iC: 染色、發光倍率
  out vec3 vP, vN; out vec4 vC; flat out float vClip;
  void main(){
    vec3 p = position; float ph = iA.x, am = iA.y;
    p.z += sin(ph + p.x * 5.2) * aAnim.x * am;
    p.y += sin(ph + p.x * 3.6 - abs(p.z) * 1.5) * aAnim.y * am;
    float q = .5 + .5 * sin(ph); p.xz *= 1. - aAnim.z * .26 * q * am; p.y += aAnim.z * .06 * q * am;
    p *= 1. + iA.z * (.62 + .10 * sin(uTime * 9.));
    vec4 w0 = instanceMatrix * vec4(p, 1.);
    float pw = (w0.y - uPulse.x) / uPulse.z, shock = uPulse.y * exp(-pw * pw);
    float sw = aAnim.w * (1. + shock * 2.5);
    p.x += sin(uTime * 1.25 + ph * .37 + p.y * 2.3 + shock * 3.) * sw; p.z += cos(uTime * 1.02 + ph * .61 + p.y * 1.9) * sw * .7;
    vec4 w = instanceMatrix * vec4(p, 1.);
    vP = w.xyz; vN = mat3(instanceMatrix) * normal; vC = vec4(aCol.rgb * iC.rgb, aCol.a * iC.a); vClip = iA.w;
    gl_Position = projectionMatrix * viewMatrix * vec4(uIcon > .5 ? w.xyz : deform(w.xyz), 1.);
  }`,
  fs: /* glsl */`
  in vec3 vP, vN; in vec4 vC; flat in float vClip;
  void main(){
    if (uIcon < .5 && vClip > .5 && (vP.y > uWater - .02 || tankSD(vP) > -.006)) discard;
    vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
    vec3 a = vC.rgb;
    oC = vec4(shade(a, N, vP, vC.a + (uIcon < .5 ? ramp(7., altOf(vP.y)).r * .20 : 0.), .34), 1.);
  }`,
});
const ROCK_CLAMP = /* glsl */`
    vec4 l = rectAt(clamp(p.y, 0., (uTopIdx + .98) * H)); float r = cornerR(l.zw);`;
const ROCK_FS = /* glsl */`
  in vec3 vP, vD; in vec2 vK; flat in vec4 vI;
  void main(){
    if (vP.y > uWater - .01 || vP.y < .04 || tankSD(vP) > .03) discard;
    if (WALL && vK.x < .02 + .16 * texture(uNoise, vec2(vP.x + vP.z, vP.y) * .9).b) discard;
    vec3 N = normalize(cross(dFdx(vD), dFdy(vD))); if (dot(N, VDIR) < 0.) N = -N;
    float alt = altOf(vP.y);
    vec2 tw = vec2(vP.x - vP.z, vP.y * 1.3 + (vP.x + vP.z) * .35);
    vec4 n1 = texture(uNoise, tw * .16), n2 = texture(uNoise, vP.xz * .33);
    float top = (WALL ? .55 : vK.y) * smoothstep(.30, .75, N.y);
    N = normalize(mix(N, vec3(n2.r - .5, 1.6, n2.g - .5), top * .72));
    vec3 side = ramp(5., alt).rgb, tc = ramp(4., alt).rgb, sand = ramp(12., alt).rgb;
    float strata = texture(uNoise, vec2(tw.x * .05, tw.y * .55 + n1.r * .12)).g;
    vec3 a = side * (.74 + .34 * n1.g + .26 * smoothstep(.45, .62, strata));
    a = mix(a, tc * (.86 + .26 * n1.b), smoothstep(.25, .8, N.y) * .85);
    // 沙地與藻類
    float s = top * smoothstep(.95, .45, (WALL ? .55 : vK.x) + (n2.g - .5) * .7) * step(.01, vI.a);
    a = mix(a, sand * (.92 + .14 * n2.b), s);
    float grain = texture(uNoise, vP.xz * 2.3).b, rip = sin((vP.x * .8 - vP.z * .45) * 17. + n2.g * 9.);
    a *= 1. + s * ((grain - .5) * .34 + rip * .035);
    if (WALL) a *= .66 + .34 * smoothstep(.0, .55, vK.x); else a *= 1. - .16 * smoothstep(.72, 1.02, vK.x) * top;
    float moss = smoothstep(.56, .72, texture(uNoise, tw * .27 + .31).r) * (1. - s);
    a = mix(a, a * vI.rgb * 1.5, moss * .55);
    float emis = 0.;
    // 潮池：岩頂積水
    if (!WALL && vI.a > 1.5) {
      float pool = top * smoothstep(.62, .54, vK.x + (n2.g - .5) * .16);
      vec3 pc = mix(vec3(.24, .66, .72), vec3(.72, .96, .95), caustic(vP.xz * 1.6) * .8 + .15);
      a = mix(a, pc, pool * .88); a += smoothstep(.10, .0, abs(vK.x + (n2.g - .5) * .16 - .58)) * top * .16;
    }
    // 深海岩縫的螢光菌毯
    float bio = ramp(7., alt).r; if (bio > .3 && uQ > .5) { float g = smoothstep(.40, .72, n1.r) * (motes(tw, 6.5, .42, .26) + .7 * motes(tw + 3.1, 11., .40, .30)); a += g * bio * mix(vec3(.12, .85, .95), vec3(.62, .45, 1.), n1.b); emis = min(1., g * bio * .7); }
    vec3 c = shade(a, N, vP, emis, .22);
    oC = vec4(c, 1.);
  }`;
const ROCK_END = /* glsl */`
    // 超出水缸的岩體貼平在玻璃上，形成乾淨的剖面
    vec2 b = l.zw - r - .012, q = p.xz - l.xy, c = clamp(q, -b, b), d = q - c; float ln = length(d); if (ln > r) q = c + d * r / ln;
    p.xz = l.xy + q; vP = p; vD = deform(p); vK = aAnim.xy; vI = vec4(iC.rgb, iC.a);
    gl_Position = projectionMatrix * viewMatrix * vec4(vD, 1.);`;
const ROCK_IO = 'in vec4 aCol, aAnim, iA, iC; out vec3 vP, vD; out vec2 vK; flat out vec4 vI;';
const rockMat = mat({
  lit: true, side: THREE.DoubleSide, fs: 'const bool WALL = false;' + ROCK_FS,
  vs: ROCK_IO + /* glsl */`
  void main(){
    vec4 w = instanceMatrix * vec4(position, 1.); vec3 p = w.xyz;
    float n = texture(uNoise, vec2(p.x + p.y * .7, p.z - p.y * .6) * .23).g - .5, n2 = texture(uNoise, vec2(p.z, p.y) * .31 + .4).g - .5;
    p.xz += vec2(n, n2) * .34 * (1. - aAnim.y) * iA.y; p.y += n * .06 * iA.y;` + ROCK_CLAMP + ROCK_END + '}',
});
// 後壁岩體：每個頂點依自己所在高度的那一層缸壁定位，層與層寬度不同也會自動貼合
const wallMat = mat({
  lit: true, side: THREE.DoubleSide, fs: 'const bool WALL = true;' + ROCK_FS,
  vs: ROCK_IO + /* glsl */`
  void main(){
    vec4 w = instanceMatrix * vec4(position, 1.); vec3 p = vec3(0., w.y, 0.);
    float n = texture(uNoise, vec2(w.x, w.y) * .27 + iA.z * .37).g - .5; float dep = max(w.z, 0.) * (1. + n * .7);` + ROCK_CLAMP + /* glsl */`
    p.xz = iA.z < .5 ? vec2(l.x - l.z + .012 + dep, w.x) : vec2(w.x, l.y - l.w + .012 + dep);` + ROCK_END + '}',
});
// 接觸陰影：貼在岩面上的柔邊暗斑（深度略往鏡頭偏移，避免與起伏的岩面打架）
const aoMat = mat({
  transparent: true,
  vs: /* glsl */`
  in vec4 iA, iC; out vec2 vQ; out vec3 vP;
  void main(){
    vec4 w = instanceMatrix * vec4(position, 1.); vP = w.xyz; vQ = position.xz * 2.;
    vec3 q = deform(w.xyz); gl_Position = projectionMatrix * viewMatrix * vec4(q, 1.);
    vec4 z = projectionMatrix * viewMatrix * vec4(q + VDIR * .14, 1.); gl_Position.z = z.z / z.w * gl_Position.w;
  }`,
  fs: /* glsl */`
  in vec2 vQ; in vec3 vP;
  void main(){
    float d = length(vQ); if (d > 1. || vP.y > uWater - .02 || tankSD(vP) > -.02) discard;
    vec3 c = ramp(5., altOf(vP.y)).rgb * .42; float a = pow(1. - d, 1.5) * .62;
    oC = vec4(c, a);
  }`,
});

/* ---------- instance 池（swap-remove） ---------- */
class Pool {
  constructor(scene, geo, material, cap) {
    this.cap = cap; this.items = [];
    this.iA = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.iC = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iA', this.iA); geo.setAttribute('iC', this.iC);
    this.mesh = new THREE.InstancedMesh(geo, material, cap); this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.visible = false; this.mesh.renderOrder = 10;
    this.m = this.mesh.instanceMatrix.array; scene.add(this.mesh); this.dirty = false;
  }
  add(it) { if (this.items.length >= this.cap) return false; it.slot = this.items.length; it.pool = this; this.items.push(it); this.mesh.count = this.items.length; this.mesh.visible = true; this.dirty = true; return true; }
  remove(it) {
    const s = it.slot, l = this.items.pop(); if (l !== it) { this.items[s] = l; l.slot = s; for (const [a, n] of [[this.m, 16], [this.iA.array, 4], [this.iC.array, 4]]) a.copyWithin(s * n, this.items.length * n, this.items.length * n + n); }
    it.pool = null; it.slot = -1; this.mesh.count = this.items.length; this.mesh.visible = this.items.length > 0; this.dirty = true;
  }
  flush() {
    if (!this.dirty) return; this.dirty = false; const n = this.items.length;
    for (const [a, k] of [[this.mesh.instanceMatrix, 16], [this.iA, 4], [this.iC, 4]]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * k); a.needsUpdate = true; }
  }
}

/* ---------- 佈景配方 ---------- */
const PASTEL = ['#ff94b0', '#ffa694', '#ffd08a', '#c3a6fa', '#92e6cc', '#ff8298', '#ff9cd6', '#a6dcfa', '#ffdf9a', '#ff7c74', '#ffb4c8', '#ff9c7c', '#f7a2ff'];
const GLOW = ['#5cf2ff', '#a87cff', '#6aa4ff', '#54ffd0', '#ff7ccc'];
const SPONGE = ['#ffb35c', '#c79af4', '#ff8f7c', '#ffe07a', '#9ae0b4'];
const TIDE = ['#ffffff'];
const R1 = (a, b) => [a, b];
const RECIPES = {
  deep: [['worm', 9, R1(.7, 1.05), TIDE], ['glow', 12, R1(.7, 1.15), GLOW], ['polyp', 9, R1(.6, 1), GLOW], ['lily', 7, R1(.7, 1.05), ['#ffd9a8', '#ffb0c4', '#d8c8ff']], ['glassSp', 7, R1(.75, 1.1), ['#e6f0ff', '#cfe4ff', '#ffe9f4']], ['boulderA', 7, R1(.3, .7), TIDE], ['boulderB', 6, R1(.4, .8), TIDE], ['vent', 5, R1(.75, 1.1), TIDE], ['amphora', .5, R1(.7, .8), TIDE], ['pebbles', 3, R1(.8, 1.2), ['#8fa2c4']]],
  coral: [['branchA', 10, R1(.55, 1), PASTEL], ['branchB', 8, R1(.6, 1), PASTEL], ['staghorn', 7, R1(.55, .95), PASTEL], ['pomA', 10, R1(.6, 1), PASTEL], ['pomB', 9, R1(.6, 1), PASTEL], ['pomC', 9, R1(.6, 1), PASTEL], ['anemA', 9, R1(.7, 1.05), ['#ffc4dc', '#ffe7b0', '#d9c6ff', '#ffb8a8']], ['anemB', 8, R1(.65, 1), ['#b8f0d8', '#ffd0ec', '#d4c8ff', '#fff0b8']], ['brain', 6, R1(.55, .95), ['#ffc78c', '#a8e0b0', '#ffb0b8', '#d8cc90']], ['plate', 6, R1(.6, 1), ['#ffa878', '#c8b0f0', '#88d0c0', '#ffc890']], ['tubeSp', 6, R1(.65, 1), SPONGE], ['cupSp', 5, R1(.7, 1.05), SPONGE], ['fan', 6, R1(.6, 1), ['#ff7f9c', '#c48cf0', '#ffb060', '#ff9a8a']], ['star', 5, R1(.7, 1), ['#ff8c5a', '#ff6f6a', '#ffc070', '#7fa8ff']], ['shell', 4, R1(.6, .9), ['#ffe6cc', '#ffd0d0']], ['grass', 3, R1(.6, .9), TIDE], ['pebbles', 3, R1(.6, 1), ['#d8d8cc']], ['amphora', .5, R1(.7, .85), TIDE]],
  sun: [['fan', 9, R1(.8, 1.2), ['#ff7f9c', '#c48cf0', '#ffb060']], ['tubeSp', 7, R1(.7, 1.05), SPONGE], ['anemB', 4, R1(.6, .9), ['#b8f0d8', '#ffd0ec']], ['grass', 12, R1(.8, 1.3), TIDE], ['kelpA', 12, R1(.7, 1.15), ['#ffffff', '#f0ffd8']], ['kelpB', 12, R1(.7, 1.15), ['#ffffff', '#fff4c8']], ['pomA', 4, R1(.5, .8), PASTEL], ['branchA', 4, R1(.5, .8), PASTEL], ['brain', 4, R1(.5, .9), ['#c8d8a0', '#ffd0a0']], ['boulderA', 5, R1(.4, .8), TIDE], ['star', 4, R1(.7, 1), ['#ff8c5a', '#ffb070']], ['shell', 4, R1(.7, 1), ['#ffe6cc']], ['algae', 5, R1(.8, 1.1), TIDE]],
  tide: [['algae', 13, R1(.8, 1.25), TIDE], ['redAlgae', 9, R1(.8, 1.25), TIDE], ['barnacle', 10, R1(.8, 1.3), TIDE], ['mussel', 9, R1(.8, 1.2), TIDE], ['anemB', 6, R1(.5, .75), ['#9fe8b0', '#b8f0c8', '#ffd0d8']], ['star', 7, R1(.7, 1.05), ['#ff8c4a', '#d868a8', '#7088e8']], ['pebbles', 8, R1(.8, 1.3), ['#c8c4d8', '#b0b8c8', '#e0d4c0']], ['boulderA', 9, R1(.45, .95), TIDE], ['boulderB', 8, R1(.45, .9), TIDE], ['shell', 5, R1(.7, 1.1), ['#fff0dc', '#ffd8d0']]],
};
// 可附著在直立缸壁上的種類，與它們往外長的仰角（弧度；0 = 垂直壁面，1.57 = 朝上）
const TILT = {
  star: [0, 0.05], barnacle: [0, 0.2], mussel: [0, 0.3], brain: [0.1, 0.45], polyp: [0.1, 0.5], anemA: [0.15, 0.65], anemB: [0.15, 0.65], pomA: [0.2, 0.75], pomB: [0.2, 0.75], pomC: [0.2, 0.75],
  plate: [1.1, 1.45], tubeSp: [0.55, 1.05], cupSp: [0.4, 0.95], fan: [0.55, 1.0], branchA: [0.4, 0.95], branchB: [0.4, 0.95], staghorn: [0.45, 1.0], grass: [0.5, 1.0], algae: [0.35, 0.95], redAlgae: [0.35, 0.95],
  worm: [0.45, 0.9], glow: [0.4, 1.0], lily: [0.6, 1.1], glassSp: [0.6, 1.1],
};
const ZONE_OF = (alt) => (alt < 42 ? 'deep' : alt < 95 ? 'coral' : alt < 150 ? 'sun' : alt < 199 ? 'tide' : alt < 300 ? 'sky' : 'space');
// 相鄰分區交界處混合配方
function zoneMix(alt, rng) { const j = alt + rng.r(-7, 7); return ZONE_OF(Math.max(0, j)); }
const CORNERS = [[-1, 1], [1, -1], [-1, -1]];
const LEDGES = ['ledBean', 'ledSpur', 'ledLobes', 'ledHook', 'ledFan', 'ledStrip'], WALLS = ['wallA', 'wallB', 'wallC', 'wallD', 'wallE'];
// 沿螢幕橫向均勻、前後偏向鏡頭側的取樣
function spread2(hx, hz, rnd) {
  const s = (rnd() * 2 - 1) * (hx + hz) * 0.9, a = Math.max(-2 * hx - s, s - 2 * hz), b = Math.min(2 * hx - s, 2 * hz + s), d = a + (b - a) * Math.pow(rnd(), 0.6);
  return [(d + s) / 2, (d - s) / 2];
}

export class Ecosystem {
  constructor(scene, tower, fx) {
    this.scene = scene; this.tower = tower; this.fx = fx; this.pools = {}; this.layers = []; this.maxCre = 120; this.onSee = () => {};
    this.live = []; this.glowK = 1;
  }
  pool(kind, id) {
    const key = kind + id; let p = this.pools[key];
    if (!p) {
      if (kind === 'p') { const d = PROPS[id]; p = new Pool(this.scene, d.g(), d.ao ? aoMat : d.wall ? wallMat : d.rock ? rockMat : lifeMat, d.ao ? 700 : d.wall ? 40 : d.rock ? 70 : 90); }
      else { const s = SPECIES_BY_ID[id]; p = new Pool(this.scene, s.g().build(), lifeMat, s.move === 'school' ? 90 : 26); if (s.move === 'fly') p.mesh.renderOrder = 11; }
      this.pools[key] = p;
    }
    return p;
  }
  // 預熱：趁標題畫面閒置時逐一建好模型，避免遊玩中卡頓
  warm() {
    this.todo = this.todo || [...Object.keys(PROPS).map((k) => ['p', k]), ...SPECIES.map((s) => ['c', s.id])];
    while (this.todo.length) { const [k, id] = this.todo.shift(); if (!this.pools[k + id]) { this.pool(k, id); return true; } }
    return false;
  }
  reset(seed, altScale) {
    for (const l of this.layers) this.sleep(l);
    this.layers = []; this.rng = new Rng(seed); this.altScale = altScale; this.last = [-9, -9, -9]; this.lastWall = [-9, -9]; this.onWall = [[], []]; this.lastShape = ''; this.recent = {}; this.rare = 0; this.ledges = []; this.grow = [];
    // 每局不同的「牌組」：各物種權重隨機起伏
    this.deck = {}; for (const s of SPECIES) this.deck[s.id] = Math.pow(this.rng.r(0.25, 1.6), 1.3);
    this.seen = new Set();
  }
  altOf(i) { return Math.max(0, (i - BASE_LAYERS + 1) * this.altScale); }

  /* ----- 逐層生成 ----- */
  addLayer(i) {
    const r = this.rng, R = this.tower.layers[i], alt = this.altOf(i), k = clamp(Math.min(R.sx, R.sz) / 2.7, 0.30, 1);
    const L = { i, props: [], res: [], live: false, ledges: [] }; this.layers[i] = L;
    const z = zoneMix(alt, r), dens = this.altScale > 4 ? 1.35 : 1;
    if (i === 0) this.floor(L, R, k);                     // 只有最底層有完整的海床
    else if (z === 'sky') this.sky(L, R, k, r);
    else if (z === 'space') this.space(L, R, k, r);
    else {
      // 後方兩面缸壁：岩體跨層相疊，固定生物都附著在上面
      const wg = { deep: [2, 0.46], coral: [2, 0.62], sun: [3, 0.36], tide: [2, 0.52] }[z];
      if (this.altScale > 4 && z !== 'deep') { wg[0] = Math.max(1, wg[0] - 1); if (z === 'tide') wg[1] = 0.75; }
      for (const c of r.chance(0.5) ? [0, 1] : [1, 0]) { const g = i - this.lastWall[c]; if (g >= wg[0] && r.chance(wg[1] * dens * (g > wg[0] + 1 ? 1.5 : 1))) this.wallPatch(L, R, c, z, k); }
      // 從後壁伸出的小平台（不超過四分之一面積）
      const lg = { deep: [4, 0.34], coral: [4, 0.34], sun: [7, 0.18], tide: [3, 0.40] }[z];
      for (const c of r.shuffle ? r.shuffle([0, 1, 2]) : r.chance(0.5) ? [0, 1, 2] : [2, 1, 0]) { const g = i - this.last[c]; if (g >= lg[0] / (this.altScale > 4 ? 2 : 1) && i - Math.max(...this.last) >= 1 && r.chance(lg[1] * dens)) this.platform(L, R, c, z, k); }
    }
    this.populate(L, R, alt, k);
    return L;
  }
  prop(L, type, x, y, z, s, o = {}) {
    const d = PROPS[type], r = this.rng, sy = o.sy || s;
    const p = { type, x, y, z, s, sy, sz: o.sz || s, ry: o.ry ?? r.r(TAU), tint: hex(o.tint || '#ffffff'), e: o.e ?? 1, need: y + d.h * sy * (d.tall ? 0.18 : 0.8), g: 0, vg: 0, delay: o.delay ?? r.r(0.05, 0.55), h: d.h * sy, tall: !!d.tall, rock: !!d.rock, ph: r.r(100), slot: -1, clip: o.clip ?? 1, bas: o.bas, wall: o.wall };
    if (o.need !== undefined) p.need = o.need; L.props.push(p); return p;
  }
  moss(zone) { return this.rng.pick({ deep: ['#6a90ff', '#8a7ae0'], coral: ['#ff9ab8', '#c8a0ff', '#ffb890'], sun: ['#b8e090', '#90d8b0'], tide: ['#b0d070', '#d0c070'] }[zone] || ['#ffffff']); }
  floor(L, R, k) {
    const y = 0.24 * H; this.prop(L, 'floor', R.x, y, R.z, 3.4, { sy: 0.35, sz: 3.4, tint: this.moss('deep'), e: 1, delay: 0 });
    const q = { x: R.x, y, z: R.z, r: 1.45, d: 0.35, sx: 3.4, sz: 3.4, ry: 0, type: 'floor' }; L.ledges.push(q); this.decorate(L, R, q, 'deep', k, 20, true);
  }
  // c: 0 = 左後壁（x 負側）、1 = 右後壁（z 負側）、2 = 兩壁相接的後角
  platform(L, R, c, zone, k) {
    const r = this.rng, hx = R.sx / 2, hz = R.sz / 2; let type; do type = r.pick(LEDGES); while (type === this.lastShape); this.lastShape = type; this.last[c] = L.i;
    const strip = type === 'ledStrip', ry0 = [Math.PI / 2, 0, Math.PI / 4][c], y = (L.i + r.r(0.15, 0.75)) * H;
    const step = (x, yy, z, sx, sz, n) => {
      const ry = ry0 + r.r(-0.28, 0.28), pool = zone === 'tide' && !strip && r.chance(0.6) ? 2 : 1;
      this.prop(L, type, x, yy, z, sx, { sy: r.r(0.34, 0.66) * (0.6 + 0.4 * k), sz, ry, tint: this.moss(zone), e: pool, delay: 0 });
      const n0 = [Math.sin(ry), Math.cos(ry)], q = { x: x + n0[0] * sz * 0.28, y: yy, z: z + n0[1] * sz * 0.28, r: Math.min(sx, sz) * 0.62, d: 0.45, sx, sz, ry, cx: x, cz: z, type, pool: pool > 1 };
      L.ledges.push(q); if (strip) for (const s of [-0.6, 0.6]) L.ledges.push({ x: x + n0[1] * sx * s, z: z - n0[0] * sx * s, y: yy, r: sz * 0.5, d: 0.4, aux: true });
      this.decorate(L, R, q, zone, k, n, false); return q;
    };
    const along = r.r(-0.62, 0.38), px = c === 0 ? R.x - hx * 0.98 : c === 1 ? R.x + along * hx : R.x - hx * 0.86, pz = c === 0 ? R.z + along * hz : c === 1 ? R.z - hz * 0.98 : R.z - hz * 0.86;
    const sx = (strip ? r.r(1.05, 1.4) : r.r(0.75, 1.12)) * k, sz = (strip ? r.r(1.1, 1.5) : r.r(0.85, 1.2)) * k; step(px, y, pz, sx, sz, Math.round(r.r(4, 7)));
    // 階梯狀的第二、第三階
    if (r.chance(0.5)) { const d = r.sign(); let ox = 0, oy = 0; for (let t = r.i(1, 2), f = 0.62; t > 0; t--, f *= 0.8) { ox += d * sx * r.r(0.55, 0.8) * (f + 0.3); oy -= r.r(0.18, 0.34); const x = c === 1 ? px + ox : px, z = c === 0 ? pz + ox : c === 1 ? pz : pz; if (y + oy > 0.5 && Math.abs(x - R.x) < hx && Math.abs(z - R.z) < hz && c !== 2) step(x, y + oy, z, sx * f, sz * f, 2); } }
  }
  wallPatch(L, R, c, zone, k) {
    const r = this.rng, type = r.pick(WALLS), th = PROPS[type].th, len = c ? R.sx : R.sz, mid = c ? R.x : R.z, flip = r.sign(), a = Math.min(r.r(0.85, 1.55) * (zone === 'sun' ? 0.75 : 1), len * 0.55), hh = r.r(0.85, 1.6) * (zone === 'sun' ? 0.8 : 1), dep = r.r(0.30, 0.58) * (0.5 + 0.5 * k);
    const y = Math.max((L.i + r.r(0.75, 1.0)) * H - hh, hh * 0.8 + 0.1), at = mid + r.r(-0.8, 0.8) * (len / 2 - a * 0.35); this.lastWall[c] = L.i;
    const pn = Math.min(y + hh * 0.8, (L.i + 1) * H); this.prop(L, type, at, y, 0, a * flip, { sy: hh, sz: dep, wall: c, tint: this.moss(zone), e: 1, delay: 0, need: pn });
    // 固定生物：在岩面上取樣，往缸內並朝上生長
    const put = this.onWall[c]; while (put.length > 60) put.shift();
    const N = c ? [0, 0, 1] : [1, 0, 0], T0 = c ? [1, 0, 0] : [0, 0, 1], want = Math.round(a * hh * { deep: 2.7, coral: 4.6, sun: 4.6, tide: 5.2 }[zone] * r.r(0.8, 1.2)); let n = 0; L.spots = L.spots || [];
    for (let t = 0; t < want * 9 && n < want; t++) {
      const u = r.r(-0.92, 0.92), v = r.r(-0.95, 0.9), w = th(u, v); if (w < 0.10) continue;
      const s0 = at + u * a * flip, yy = y + v * hh, J = this.tower.layers[Math.floor(yy / H)]; if (!J || yy < 0.35 || yy > (L.i + 1) * H - 0.05) continue;
      const jl = (c ? J.sx : J.sz) / 2, jm = c ? J.x : J.z, jk = clamp(Math.min(J.sx, J.sz) / 2.7, 0.3, 1); if (Math.abs(s0 - jm) > jl - 0.16) continue;
      const zn = zoneMix(this.altOf(yy / H), r), list = (RECIPES[zn] || RECIPES.tide).filter((e) => TILT[e[0]]), [kind, , sr, tints] = r.weighted(list.map((e) => [e, e[1]])), d = PROPS[kind];
      const s = r.r(sr[0], sr[1]) * (0.4 + 0.6 * jk) * 1.04, rr = (d.h < 0.2 ? 0.15 : 0.27) * s; if (put.some((p) => Math.hypot(p[0] - s0, p[1] - yy) < (p[2] + rr) * 0.84)) continue;
      put.push([s0, yy, rr]); n++;
      const o = w * dep, wall = c ? J.z - J.sz / 2 : J.x - J.sx / 2, P = (e) => (c ? [s0, yy, wall + e] : [wall + e, yy, s0]);
      const be = r.r(...TILT[kind]), lean = r.r(-0.35, 0.35), cb = Math.cos(be), sb = Math.sin(be); let U = [N[0] * cb + T0[0] * lean, sb, N[2] * cb + T0[2] * lean]; const ul = Math.hypot(...U); U = U.map((q) => q / ul);
      const sp = kind === 'fan' ? r.r(-0.35, 0.35) : r.r(TAU), dt = T0[0] * U[0] + T0[2] * U[2]; let X = [T0[0] - U[0] * dt, -U[1] * dt, T0[2] - U[2] * dt]; const xl = Math.hypot(...X); X = X.map((q) => q / xl);
      const crs = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]], Z = crs(X, U), cs = Math.cos(sp), sn = Math.sin(sp), X2 = X.map((q, i) => q * cs + Z[i] * sn), Z2 = crs(X2, U);
      const at0 = P(Math.max(0.01, o - 0.035)), ao = P(o + 0.02);
      this.prop(L, 'ao', ao[0], ao[1], ao[2], rr * 3.0, { delay: 0.15, bas: [T0, N, crs(T0, N)], need: pn });
      this.prop(L, kind, at0[0], at0[1], at0[2], s, { tint: r.pick(tints), bas: [X2, U, Z2], need: Math.max(pn, yy + 0.35 * s), delay: r.r(0.15, 0.7) });
      if (n % 3 === 0) L.spots.push({ p: P(o + 0.01), N, T0 });
    }
  }
  // 平台外型內的取樣點（避開邊緣）
  inside(q, x, z) { const dx = x - (q.cx ?? q.x), dz = z - (q.cz ?? q.z), c = Math.cos(q.ry), s = Math.sin(q.ry), lx = (dx * c - dz * s) / q.sx, lz = (dx * s + dz * c) / q.sz; return Math.hypot(lx, lz) < PROPS[q.type].edge(Math.atan2(lz, lx)) * 0.84; }
  decorate(L, R, q, zone, k, n, wide) {
    const r = this.rng, put = [], hx = R.sx / 2 - 0.10, hz = R.sz / 2 - 0.10, ext = wide ? 1.45 : Math.max(q.sx, q.sz) * 1.05, bx = q.cx ?? q.x, bz = q.cz ?? q.z;
    const rec = RECIPES[zone].map((e) => [e, e[1] * r.r(0.4, 1.6)]);
    for (let t = 0; t < n * 14 && put.length < n; t++) {
      const x = bx + r.r(-ext, ext), z = bz + r.r(-ext, ext);
      if (Math.abs(x - R.x) > hx || Math.abs(z - R.z) > hz || !this.inside(q, x, z)) continue;
      const lat = Math.abs((x - R.x) - (z - R.z)) * S2, dep = ((x - R.x) + (z - R.z)) * S2; // 深度：正值靠近鏡頭
      if (wide && lat < 0.42 * k && dep > -0.6 * k && r.chance(0.7)) continue;        // 中央留出沙地與游動空間
      const [type, , sr, tints] = r.weighted(rec), dfn = PROPS[type];
      if (dfn.tall && (dep > 0.5 * k || put.some((p) => p.tall))) continue;
      let s = r.r(sr[0], sr[1]) * (0.35 + 0.65 * k); if (dep > 0.5 * k && !dfn.rock) s *= 0.72; if (!wide && dfn.rock) s *= 0.7;
      const rr = (dfn.rock ? 0.42 : dfn.h < 0.2 ? 0.16 : dfn.tall ? 0.14 : 0.30) * s;
      if (q.pool && Math.hypot(x - q.x, z - q.z) < q.r * 0.5 && dfn.h > 0.2) continue;
      if (put.some((p) => Math.hypot(p.x - x, p.z - z) < (p.rr + rr) * 0.86)) continue;
      put.push({ x, z, rr, tall: dfn.tall });
      this.prop(L, 'ao', x, q.y + 0.004, z, rr * 2.9, { delay: 0.15, e: 1 });
      this.prop(L, type, x, q.y - 0.01, z, s, { tint: r.pick(tints), e: 1, sy: dfn.tall ? s * r.r(0.75, 1.3) : dfn.rock ? s * r.r(0.8, 1.2) : s });
      if (dfn.tall) for (let j = r.i(1, 3); j > 0; j--) { const kx = x + r.r(-0.24, 0.24) * k, kz = z + r.r(-0.24, 0.24) * k; if (Math.abs(kx - R.x) < hx && Math.abs(kz - R.z) < hz) this.prop(L, type, kx, q.y - 0.01, kz, s * r.r(0.75, 1), { tint: r.pick(tints), sy: s * r.r(0.55, 1.2) }); }
      if (type === 'vent') L.vent = [...(L.vent || []), { x, y: q.y + 0.82 * s, z, s }];
    }
  }
  sky(L, R, k, r) {
    if (r.chance(0.55)) { const c = r.pick(CORNERS), a = r.r(0.2, 0.7); this.prop(L, r.pick(['cloud', 'cloudB']), R.x + c[0] * R.sx / 2 * a, (L.i + r.r(0.1, 0.5)) * H, R.z + c[1] * R.sz / 2 * a, r.r(0.6, 1.15) * k, { ry: Math.PI / 4 + r.r(-0.35, 0.35), e: 1, tint: r.pick(['#ffffff', '#fff2f4', '#eef6ff']) }); }
    if (L.i - this.last[0] > 5 && r.chance(0.35)) { this.last[0] = L.i; const s = r.sign(), a = r.r(0.25, 0.5); this.prop(L, 'islet', R.x - s * R.sx / 2 * a, (L.i + 0.4) * H, R.z + s * R.sz / 2 * a, r.r(1.0, 1.5) * k, {}); }
  }
  space(L, R, k, r) {
    const g = L.i - this.last[0]; if (g < 2) return;
    if (r.chance(0.6)) {
      this.last[0] = L.i; const s = r.sign(), a = r.r(0.2, 0.62), x = R.x - s * R.sx / 2 * a, z = R.z + s * R.sz / 2 * a, y = (L.i + r.r(0.2, 0.6)) * H, q = r.next();
      if (q < 0.4) this.prop(L, 'planet', x, y, z, r.r(0.7, 1.35) * k, { tint: r.pick(['#ffb48c', '#8cc8ff', '#c8a0ff', '#ff9cc0', '#a0f0d0']), e: 1 });
      else { const b = r.r(0.5, 1) * k; this.prop(L, 'boulderC', x, y - 0.2, z, b, { tint: '#b0a0ff' }); if (q < 0.85) this.prop(L, 'crystal', x, y - 0.2 + 0.45 * b, z, r.r(0.8, 1.2) * k, { tint: r.pick(['#8ce8ff', '#d09cff', '#ff9cd8', '#a8ffd8']) }); }
    }
  }

  /* ----- 居民 ----- */
  populate(L, R, alt, k) {
    const r = this.rng, area = Math.sqrt(R.sx * R.sz) / 3;
    let draws = (alt < 200 ? 1.25 : 0.8) * lerp(0.6, 1, area) * (this.altScale > 4 ? 1.7 : 1); draws = Math.floor(draws) + (r.chance(draws % 1) ? 1 : 0);
    if (L.i < BASE_LAYERS) draws = 2;
    for (let d = 0; d < draws; d++) {
      const pick = r.weighted(SPECIES.map((s) => [s, this.weight(s, alt, L, k)]));
      if (pick) this.settle(L, R, pick, k);
    }
    if (this.rare > 0) {
      const pick = r.weighted(SPECIES.map((s) => [s, s.r > 1 ? this.weight(s, alt, L, k) * [0, 1, 1, 1.7, 2][s.r] + 1e-6 * (this.weight(s, alt, L, 1) > 0 ? 1 : 0) : 0]));
      if (pick) { this.settle(L, R, pick, k); this.rare--; }
    }
  }
  weight(s, alt, L, k) {
    const [a, b] = s.a, m = this.altScale > 4 ? 4 : 8; if (alt < a - 1e-3 || alt > b) return 0;
    let w = s.w * this.deck[s.id] * Math.min(1, 0.35 + (alt - a) / m) * Math.min(1, 0.15 + (b - alt) / m);
    if (['crawl', 'sit', 'burrow'].includes(s.move) && !L.ledges.length && !(s.move === 'sit' && L.spots && L.spots.length)) return 0;
    const g = L.i - (this.recent[s.id] ?? -99), fast = this.altScale > 4 ? 2.5 : 1, min = s.r > 3 ? 40 : s.r === 3 ? 24 : s.s > 1.3 ? 9 : s.s > 0.55 && s.move !== 'fly' && s.move !== 'drift' ? 5 : 2;
    if (g < min / fast) { if (s.s > 0.55 || s.r >= 3) return 0; w *= 0.03; }
    w *= RARITY[s.r]; if (s.s * k < 0.12) w = 0;
    return w;
  }
  settle(L, R, s, k) {
    const r = this.rng; this.recent[s.id] = L.i;
    let n = s.n ? r.i(...s.n) : 1; if (s.move === 'school') n = Math.max(3, Math.round(n * lerp(0.5, 1, k)));
    const onWall = s.move === 'sit' && L.spots && L.spots.length && (!L.ledges.length || r.chance(0.7)), ground = !onWall && ['crawl', 'sit', 'burrow'].includes(s.move), q = ground ? r.pick(L.ledges.filter((e) => !e.aux)) : null;
    const bx = R.sx / 2, bz = R.sz / 2, fit = clamp((bx + bz) * S2 * 1.05 / s.s, 0.4, 1), size = s.s * lerp(1.42, 1, sstep(0.18, 0.85, s.s)) * Math.min(fit, 0.42 + 0.58 * k);
    const hy = (L.i + r.r(0.15, 0.85)) * H, side = r.sign();
    const grp = { s: s, n, ph: r.r(TAU) };
    const o2 = spread2(bx * 0.78, bz * 0.78, () => r.next()), ox = R.x + o2[0], oz = R.z + o2[1];
    for (let j = 0; j < n; j++) {
      const c = { sp: s, L, k, size: size * r.r(0.88, 1.12), x: ox + r.r(-0.3, 0.3) * k, y: hy + r.r(-0.2, 0.2), z: oz + r.r(-0.3, 0.3) * k, hy, th: side > 0 ? 2.356 + r.r(-0.4, 0.4) : -0.785 + r.r(-0.4, 0.4), pit: 0, roll: 0, v: (s.v ?? 0.3) * r.r(0.85, 1.15), ph: r.r(100), age: 0, scare: 0, sT: -1, sS: 0, puff: 0, grp, j, slot: -1, t: r.r(10), burst: 1, wx: ox, wy: hy, wz: oz, tint: [1, 1, 1], amp: 1 };
      const tv = r.r(0.93, 1.05); c.tint = [tv, tv * r.r(0.97, 1.02), tv];
      if (s.move === 'school') { const a = r.r(TAU), d = Math.sqrt(r.next()); c.ox = Math.cos(a) * d * 0.62 * (0.4 + n * 0.055) * (0.4 + 0.6 * k); c.oy = r.r(-0.5, 0.5) * (0.35 + n * 0.022); c.oz = Math.sin(a) * d * 0.34 * (0.4 + 0.6 * k); if (j === 0) grp.lead = c; }
      if (onWall) { const w = L.spots.splice(r.i(0, L.spots.length - 1), 1)[0]; if (!w) break; const a = r.r(TAU), C = Math.cos(a), S = Math.sin(a), t = w.T0, up = [0, 1, 0]; [c.x, c.y, c.z] = w.p; c.hy = c.y; c.bas = [[0, 1, 2].map((i) => t[i] * C + up[i] * S), w.N]; }
      if (ground) {
        c.g = q; let tries = 0; do { const a = r.r(TAU), d = Math.sqrt(r.next()) * q.r * 0.72; c.x = q.x + Math.cos(a) * d; c.z = q.z + Math.sin(a) * d; } while (tries++ < 14 && (Math.abs(c.x - R.x) > bx - 0.18 || Math.abs(c.z - R.z) > bz - 0.18));
        c.x = clamp(c.x, R.x - bx + 0.14, R.x + bx - 0.14); c.z = clamp(c.z, R.z - bz + 0.14, R.z + bz - 0.14); c.y = q.y; c.wx = c.x; c.wz = c.z; c.th = r.r(TAU); c.v = 0.12;
      }
      if (s.move === 'fly') { c.or = r.r(2.5, 3.9); c.oa = r.r(TAU); c.od = side; c.hy = hy + r.r(-0.6, 1.0); }
      L.res.push(c);
    }
  }

  /* ----- 進出視野 ----- */
  wake(L) {
    if (L.live) return; L.live = true; this.live.push(L);
    for (const p of L.props) this.showProp(p);
  }
  sleep(L) {
    if (!L || !L.live) return; L.live = false; this.live.splice(this.live.indexOf(L), 1);
    for (const p of L.props) if (p.pool) p.pool.remove(p); for (const c of L.res) if (c.pool) c.pool.remove(c);
  }
  showProp(p) {
    if (p.pool || p.need > this.top) return;
    const pl = this.pool('p', p.type); if (!pl.add(p)) return;
    const a = pl.iA.array, c = pl.iC.array, k = p.slot * 4; a[k] = p.ph; a[k + 1] = 1; a[k + 2] = p.wall || 0; a[k + 3] = p.clip; c[k] = p.tint[0]; c[k + 1] = p.tint[1]; c[k + 2] = p.tint[2]; c[k + 3] = p.e; this.writeProp(p);
  }
  writeProp(p) {
    const m = p.pool.m, o = p.slot * 16, g = p.g, ws = p.rock ? 0.6 + 0.4 * g : g, c = Math.cos(p.ry), s = Math.sin(p.ry);
    if (p.wall !== undefined) { m.fill(0, o, o + 16); m[o] = p.s; m[o + 5] = p.sy; m[o + 10] = p.sz * g; m[o + 12] = p.x; m[o + 13] = p.y; m[o + 15] = 1; p.pool.dirty = true; return; }
    if (p.bas) { const [X, U, Z] = p.bas, k = p.s * g; for (let i = 0; i < 3; i++) { m[o + i] = X[i] * k; m[o + 4 + i] = U[i] * k; m[o + 8 + i] = Z[i] * k; } m[o + 3] = m[o + 7] = m[o + 11] = 0; m[o + 12] = p.x; m[o + 13] = p.y; m[o + 14] = p.z; m[o + 15] = 1; p.pool.dirty = true; return; }
    let sy = p.sy * g; if (p.tall) sy = Math.min(p.sy, Math.max(0.02, (this.topSmooth - p.y - 0.12) / 4)) * g;
    const sx = p.s * ws, sz = p.sz * ws;
    m[o] = c * sx; m[o + 1] = 0; m[o + 2] = -s * sx; m[o + 3] = 0; m[o + 4] = 0; m[o + 5] = sy; m[o + 6] = 0; m[o + 7] = 0; m[o + 8] = s * sz; m[o + 9] = 0; m[o + 10] = c * sz; m[o + 11] = 0; m[o + 12] = p.x; m[o + 13] = p.y; m[o + 14] = p.z; m[o + 15] = 1; p.pool.dirty = true;
  }
  // 頂層只有水：生物與佈景只出現在頂層以下
  setTop(y, instant) { this.top = y; if (instant) this.topSmooth = y; }

  startle(topY, power) {
    for (const L of this.live) for (const c of L.res) if (c.pool) { const d = Math.max(0, topY - c.y); const s = power * Math.exp(-d * 0.17); if (s > 0.08) { c.sT = d / 13 + Math.random() * 0.05; c.sS = s; } }
  }

  update(dt, lo, hi) {
    if (this.topSmooth === undefined) this.topSmooth = this.top;
    const ts0 = this.topSmooth; this.topSmooth = damp(this.topSmooth, this.top, 5, dt); const growing = Math.abs(this.topSmooth - ts0) > 1e-4;
    const i0 = clamp(Math.floor(lo / H) - 1, 0, this.layers.length), i1 = clamp(Math.ceil(hi / H) + 4, 0, this.layers.length - 1);
    for (let q = this.live.length - 1; q >= 0; q--) { const L = this.live[q]; if (L.i < i0 || L.i > i1) this.sleep(L); }
    for (let i = i0; i <= i1; i++) if (this.layers[i] && !this.layers[i].live) this.wake(this.layers[i]);
    let count = 0; this.pressure = 0;
    for (const L of this.live) {
      for (const p of L.props) {
        if (!p.pool) { if (p.need <= this.top) this.showProp(p); else continue; if (!p.pool) continue; }
        if (p.g < 1 || p.vg) {
          if (p.delay > 0) { p.delay -= dt; continue; }
          // 彈簧式生長
          const sub = dt > 0.02 ? 2 : 1; for (let q = 0; q < sub; q++) { p.vg += ((1 - p.g) * (p.rock ? 70 : 95) - p.vg * (p.rock ? 15 : 11)) * dt / sub; p.g += p.vg * dt / sub; }
          if (Math.abs(1 - p.g) < 0.002 && Math.abs(p.vg) < 0.02) { p.g = 1; p.vg = 0; } this.writeProp(p);
        } else if (p.tall && growing) this.writeProp(p);
      }
      if (L.vent) for (const v of L.vent) if (v.y < this.top && Math.random() < dt * 9 * this.fx.scale) this.fx.add({ t: T.PUFF, x: v.x, y: v.y, z: v.z, vx: 0.03, vy: 0.34, vz: -0.03, drag: 0.25, s: 0.05, s1: 0.22, c: [0.55, 0.78, 1], a: 0.26, life: 2.0, wob: 0.06 });
      for (const c of L.res) {
        if (!c.pool) {
          if (c.hy > this.top - 0.15 || count >= this.maxCre) continue;
          if (!this.pool('c', c.sp.id).add(c)) continue;
          if (!this.seen.has(c.sp.id)) { this.seen.add(c.sp.id); this.onSee(c.sp); }
        }
        count++; this.step(c, dt);
      }
    }
    this.count = count;
    for (const k in this.pools) this.pools[k].flush();
  }
  rectAt(y) { const n = this.tower.layers.length; return this.tower.layers[clamp(Math.floor(y / H), 0, n - 1)]; }
  waypoint(c, spread = 0.74) {
    const R = this.rectAt(c.hy), mx = Math.min(0.24, R.sx * 0.16) + c.size * 0.10, hx = Math.max(0.03, R.sx / 2 - mx) * spread / 0.74, hz = Math.max(0.03, R.sz / 2 - mx) * spread / 0.74;
    const s0 = (c.x - R.x) - (c.z - R.z), d0 = (c.x - R.x) + (c.z - R.z); let best = -9;
    for (let t = 0; t < 5; t++) {
      const [ux, uz] = spread2(hx, hz, Math.random), x = R.x + ux, z = R.z + uz, s = ux - uz, d = ux + uz;
      const sc = Math.abs(s - s0) - Math.abs(d - d0) * 0.9 + Math.random() * 0.4; if (sc > best) { best = sc; c.wx = x; c.wz = z; }
    }
    c.wy = clamp(c.hy + (Math.random() - 0.5) * (c.sp.move === 'reef' ? 0.55 : 1.0), 0.45, this.top - 0.28);
  }
  step(c, dt) {
    const s = c.sp, mv = s.move, fx = this.fx; c.age += dt; c.t -= dt;
    if (c.sT > 0) { c.sT -= dt; if (c.sT <= 0) { c.scare = Math.max(c.scare, c.sS); c.fleeA = Math.atan2(c.z, c.x) + (Math.random() - 0.5); if (mv !== 'fly' && mv !== 'burrow' && mv !== 'sit') { const R = this.rectAt(c.hy); if (mv !== 'crawl') { this.waypoint(c); c.wy = clamp(c.y - 0.45 * c.scare, 0.4, this.top - 0.3); } c.kick = c.scare; if (Math.random() < 0.25 * fx.scale) fx.add({ t: T.BUBBLE, x: c.x, y: c.y + 0.05, z: c.z, vx: 0, vy: 0.5, vz: 0, s: 0.03 + Math.random() * 0.03, c: [1, 1, 1], a: 0.8, life: 1.1, wob: 0.25, top: () => this.top }); } } }
    c.scare *= Math.exp(-dt * (s.puff || mv === 'burrow' ? 0.55 : 1.7)); if (c.scare < 0.01) c.scare = 0;
    let fxx = 1, up = 0, sy = 1, amp = 1, pr = 4, roll = 0, puff = 0;
    if (mv === 'school' || mv === 'cruise' || mv === 'reef' || mv === 'hover') {
      let tx = c.wx, ty = c.wy, tz = c.wz, sp = c.v; const lead = c.grp.lead;
      if (mv === 'school' && lead && lead !== c && lead.pool) {
        const cs = Math.cos(lead.th), sn = Math.sin(lead.th), sq = 1 + lead.scare * 0.9;
        tx = lead.x + (cs * c.ox - sn * c.oz) * sq + cs * 0.5; ty = lead.y + c.oy * sq + Math.sin(c.ph * 0.13 + c.j) * 0.06; tz = lead.z + (sn * c.ox + cs * c.oz) * sq + sn * 0.5;
        const back = (tx - c.x) * cs + (tz - c.z) * sn - 0.5; sp = lead.v * clamp(1 + back * 1.6, 0.35, 2.2);
      } else {
        const d = Math.hypot(c.wx - c.x, c.wz - c.z); if (d < 0.22 + c.size * 0.12 || c.t < 0) { this.waypoint(c); c.t = 5 + Math.random() * 7; c.burst = mv === 'reef' ? (Math.random() < 0.35 ? 0.25 : 1 + Math.random() * 0.6) : 0.8 + Math.random() * 0.4; }
        sp *= c.burst;
      }
      const sc = c.scare; sp *= 1 + sc * (mv === 'hover' ? 2.2 : 3.4);
      let da = Math.atan2(tz - c.z, tx - c.x) - c.th; da = Math.atan2(Math.sin(da), Math.cos(da));
      const tr = (mv === 'reef' ? 3.0 : mv === 'school' ? 4.2 : mv === 'hover' ? 1.2 : 1.5) * (1 + sc * 2.2), turn = clamp(da * 2.6, -tr, tr); c.th += turn * dt;
      const pt = clamp((ty - c.y) * 0.9, -0.55, 0.55) * (mv === 'hover' ? 0 : 1); c.pit = damp(c.pit, pt, 3.5, dt);
      c.x += Math.cos(c.th) * sp * dt; c.z += Math.sin(c.th) * sp * dt; c.y += (mv === 'hover' ? clamp(ty - c.y, -0.12, 0.12) : Math.sin(c.pit) * sp + clamp(ty - c.y, -1, 1) * 0.25) * dt;
      // 不穿牆、不穿岩
      const R = this.rectAt(c.y), m = Math.min(0.10 + c.size * 0.16, Math.min(R.sx, R.sz) * 0.36), lx = R.sx / 2 - m, lz = R.sz / 2 - m, ex = c.x - R.x, ez = c.z - R.z;
      const bk = 0.30 * Math.min(1, R.sx / 3); if (ex < bk - lx) c.x += (bk - lx - ex) * Math.min(1, dt * 1.6); if (ez < bk - lz) c.z += (bk - lz - ez) * Math.min(1, dt * 1.6);
      if (Math.abs(ex) > lx) { c.x -= (ex - Math.sign(ex) * lx) * Math.min(1, dt * 3.5); if (lead !== c && mv === 'school') ; else if (Math.random() < dt * 2) this.waypoint(c); }
      if (Math.abs(ez) > lz) { c.z -= (ez - Math.sign(ez) * lz) * Math.min(1, dt * 3.5); if (lead !== c && mv === 'school') ; else if (Math.random() < dt * 2) this.waypoint(c); }
      for (let q = Math.max(0, c.L.i - 1); q <= c.L.i + 2; q++) { const LL = this.layers[q]; if (LL) for (const g of LL.ledges) { const dy = g.y - c.y; if (dy > -0.16 - c.size * 0.10 && dy < g.d * 1.1) { const dx = c.x - g.x, dz = c.z - g.z, dd = Math.hypot(dx, dz), rr = g.r * (dy > 0 ? 1 - dy / g.d * 0.6 : 1) + 0.04; if (dd < rr) { if (dy < 0.22 || g.r > 1.2) c.y += dt * 0.9; else { const f = (rr - dd) * dt * 2.4 / (dd + 0.01); c.x += dx * f; c.z += dz * f; } } } } }
      c.y = clamp(c.y, 0.38, Math.max(0.4, this.top - 0.12));
      pr = mv === 'hover' ? 3.2 : 3.0 + 7.5 * Math.min(3.2, sp / Math.sqrt(c.size)); amp = mv === 'hover' ? 1 : 0.75 + Math.min(1.0, sp * 0.45) + sc * 0.5; roll = clamp(-turn * 0.22, -0.5, 0.5);
      if (s.puff) puff = Math.min(1, c.scare * 1.5);
    } else if (mv === 'drift') {
      pr = 2.1 * (1 + c.scare * 1.6); const pu = Math.max(0, Math.cos(c.ph)); const dir = c.y > c.hy + 0.55 ? -0.4 : c.y < c.hy - 0.55 ? 1.3 : 0.8;
      c.y += (pu * 0.20 * dir * (1 + c.scare * 1.5) - 0.06) * dt; const R = this.rectAt(c.y);
      c.x += Math.sin(c.ph * 0.11 + c.j * 2 + c.hy) * 0.07 * dt; c.z += Math.cos(c.ph * 0.09 + c.hy * 3) * 0.07 * dt;
      const m = 0.16 + c.size * 0.18, lx = Math.max(0.02, R.sx / 2 - m), lz = Math.max(0.02, R.sz / 2 - m); c.x = damp(c.x, clamp(c.x, R.x - lx, R.x + lx), 3, dt); c.z = damp(c.z, clamp(c.z, R.z - lz, R.z + lz), 3, dt);
      c.y = clamp(c.y, 0.7, Math.max(0.7, this.top - 0.3)); c.pit = 0.12 * Math.sin(c.ph * 0.21); roll = 0.12 * Math.cos(c.ph * 0.17);
    } else if (mv === 'crawl') {
      const g = c.g, d = Math.hypot(c.wx - c.x, c.wz - c.z); let sp = 0;
      if (d < 0.03 || c.t < 0) { if (c.t < 0) { const R = this.rectAt(c.y), a = Math.random() * TAU, rr = Math.sqrt(Math.random()) * g.r * 0.72; let nx = g.x + Math.cos(a) * rr, nz = g.z + Math.sin(a) * rr; if (s.side) { const l = (Math.random() - 0.5) * g.r * 1.3; nx = c.x + l * S2; nz = c.z - l * S2; if (Math.hypot(nx - g.x, nz - g.z) > g.r * 0.75) { nx = g.x; nz = g.z; } } c.wx = clamp(nx, R.x - R.sx / 2 + 0.16, R.x + R.sx / 2 - 0.16); c.wz = clamp(nz, R.z - R.sz / 2 + 0.16, R.z + R.sz / 2 - 0.16); c.t = 1.5 + Math.random() * 4; } }
      else { sp = Math.min(d * 3, (s.side ? 0.34 : 0.11) * (1 + c.scare * 3)); c.x += (c.wx - c.x) / d * sp * dt; c.z += (c.wz - c.z) / d * sp * dt; }
      if (c.kick) { c.t = -1; c.kick = 0; }
      if (s.side) c.th = -0.785; else if (sp > 0.02) { let da = Math.atan2(c.wz - c.z, c.wx - c.x) - c.th; da = Math.atan2(Math.sin(da), Math.cos(da)); c.th += da * Math.min(1, dt * 3); }
      c.y = c.g.y + 0.012; pr = 2 + sp * 46; amp = 0.25 + Math.min(1, sp * 4); if (s.side && c.scare > 0.1) amp += 0.5;
    } else if (mv === 'sit') { amp = 1; pr = 1; }
    else if (mv === 'burrow') { c.th = -0.785 + 0.5 * Math.sin(c.j * 2.1); c.ret = damp(c.ret || 0, c.scare > 0.10 ? 1 : 0, c.scare > 0.10 ? 14 : 1.4, dt); sy = 1 - 0.35 * c.ret; amp = 1 - 0.8 * c.ret; c.y = c.g.y - c.ret * c.size * 0.95; }
    else if (mv === 'fly') {
      const R = this.rectAt(c.hy); c.oa += c.od * c.v / c.or * dt * (1 + c.scare * 1.6); const rr = c.or + 0.35 * Math.sin(c.ph * 0.05 + c.j);
      c.x = R.x * 0.5 + Math.cos(c.oa) * rr; c.z = R.z * 0.5 + Math.sin(c.oa) * rr; const y0 = c.y; c.y = c.hy + 0.5 * Math.sin(c.oa * 1.7 + c.j) + c.scare * 0.35; c.th = c.oa + c.od * Math.PI / 2; roll = c.od * 0.42; c.pit = damp(c.pit, clamp((c.y - y0) / Math.max(dt, 1e-3) * 0.3, -0.3, 0.3), 4, dt);
      const gl = sstep(-0.2, 0.5, Math.sin(c.ph * 0.09 + c.j * 1.3)); pr = lerp(3, 9.5, gl) + c.scare * 8; amp = lerp(0.22, 1, gl); if (c.age < 0.01) c.y = c.hy;
    }
    c.ph += pr * dt; c.amp = damp(c.amp, amp, 6, dt); c.roll = damp(c.roll, roll, 5, dt); c.puff = damp(c.puff, puff, puff > c.puff ? 14 : 2, dt);
    // 寫入 instance 矩陣
    const life = Math.min(1, c.age * 1.6), sz = c.size * life * life * (3 - 2 * life), cp = Math.cos(c.pit), spt = Math.sin(c.pit), ct = Math.cos(c.th), st = Math.sin(c.th);
    let f0 = ct * cp, f1 = spt, f2 = st * cp, u0 = -ct * spt, u1 = cp, u2 = -st * spt; if (c.bas) { [f0, f1, f2] = c.bas[0]; [u0, u1, u2] = c.bas[1]; } let r0 = f1 * u2 - f2 * u1, r1 = f2 * u0 - f0 * u2, r2 = f0 * u1 - f1 * u0;
    if (c.roll) { const cr = Math.cos(c.roll), sr = Math.sin(c.roll), a0 = u0 * cr + r0 * sr, a1 = u1 * cr + r1 * sr, a2 = u2 * cr + r2 * sr; r0 = r0 * cr - u0 * sr; r1 = r1 * cr - u1 * sr; r2 = r2 * cr - u2 * sr; u0 = a0; u1 = a1; u2 = a2; }
    const m = c.pool.m, o = c.slot * 16, syy = sz * sy;
    m[o] = f0 * sz; m[o + 1] = f1 * sz; m[o + 2] = f2 * sz; m[o + 4] = u0 * syy; m[o + 5] = u1 * syy; m[o + 6] = u2 * syy; m[o + 8] = r0 * sz; m[o + 9] = r1 * sz; m[o + 10] = r2 * sz; m[o + 12] = c.x; m[o + 13] = c.y; m[o + 14] = c.z; m[o + 15] = 1;
    const a = c.pool.iA.array, q = c.pool.iC.array, k = c.slot * 4; a[k] = c.ph; a[k + 1] = c.amp; a[k + 2] = c.puff; a[k + 3] = mv === 'fly' ? 0 : 1; q[k] = c.tint[0]; q[k + 1] = c.tint[1]; q[k + 2] = c.tint[2]; q[k + 3] = 1 + c.scare * 0.6; c.pool.dirty = true;
    if (s.glow) { const g = s.glowAt || [0, 0.08], gc = c.gc || (c.gc = hex(s.glow[0])), b = 0.75 + 0.25 * Math.sin(c.ph * 0.6); fx.glow(c.x + (f0 * g[0] + u0 * g[1]) * sz, c.y + (f1 * g[0] + u1 * g[1]) * sz, c.z + (f2 * g[0] + u2 * g[1]) * sz, c.size * s.glow[1] * (s.glowAt ? 0.62 : 1.1), gc, 0.42 * b * life * this.glowK * (1 + c.scare)); }
  }
}
