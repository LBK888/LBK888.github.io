import * as THREE from '../vendor/three.module.min.js';
import { H, BASE, BASE_LAYERS, CAM_DIR, SIN_E, COS_E, MODES, RULES, ZONES, zoneAt } from './config.js';
import { U, mat } from './glsl.js';
import { Tower, Rings } from './tower.js';
import { Ecosystem, lifeMat } from './ecosystem.js';
import { SPECIES_BY_ID } from './creatures.js';
import { Backdrop } from './backdrop.js';
import { Fx, T } from './fx.js';
import { AudioEngine, haptics } from './audio.js';
import { save, persist, openSet, seenCount } from './save.js';
import { setBackdrop, rampColor } from './ramps.js';
import { Mesher } from './geo.js';
import { UI } from './ui.js';
import { shoot, plan } from './poster.js';
import { clamp, lerp, sstep, damp, TAU } from './util.js';

THREE.ColorManagement.enabled = false;
const S2 = Math.SQRT1_2;
const params = new URLSearchParams(location.search);

/* ===== 渲染器 ===== */
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.autoClear = false; renderer.setClearColor(0x0a1a30, 1);
const scene = new THREE.Scene(), back = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 400);

const tower = new Tower(scene), rings = new Rings(scene), fx = new Fx(scene), eco = new Ecosystem(scene, tower, fx), bg = new Backdrop(back);
const audio = new AudioEngine();

/* ===== 品質：優先守住幀率與點擊延遲 ===== */
const TIERS = [
  { dpr: 0.9, q: 0, fx: 0.45, cre: 44 }, { dpr: 1.15, q: 1, fx: 0.65, cre: 64 }, { dpr: 1.5, q: 1, fx: 0.85, cre: 90 }, { dpr: 2, q: 2, fx: 1, cre: 130 },
];
const quality = {
  tier: 3, acc: 0, n: 0, slow: 0, good: 0, cool: 2, trial: null, lock: 0,
  guess() { const m = navigator.deviceMemory || 6, c = navigator.hardwareConcurrency || 6, mob = matchMedia('(pointer:coarse)').matches; return mob ? (m <= 3 || c <= 4 ? 1 : 2) : c <= 4 ? 2 : 3; },
  apply(t) { this.tier = clamp(t, 0, 3); const q = TIERS[this.tier]; U.uQ.value = q.q; fx.scale = q.fx; eco.maxCre = q.cre; renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.dpr)); this.cool = 2.5; resize(); },
  mode(m) { save.quality = m; this.apply(m === 'high' ? 3 : m === 'low' ? 0 : this.guess()); },
  sample(ms) {
    if (save.quality !== 'auto' || document.hidden) return; if (this.cool > 0) { this.cool -= ms / 1000; return; } if (ms > 250) return;
    this.acc += ms; if (++this.n < 50) return; const avg = this.acc / this.n; this.acc = this.n = 0;
    if (this.lock > 0) { this.lock--; return; }
    // 連降兩級仍沒變快，代表瓶頸不在畫素（例如省電模式把更新率鎖在 30），還原畫質並暫停調整
    if (this.trial && avg > this.trial.avg * 0.92 && this.trial.from - this.tier >= 2) { const f = this.trial.from; this.trial = null; this.ceil = undefined; this.lock = 60; this.apply(f); return; }
    if (this.trial && avg <= this.trial.avg * 0.92) this.trial = null;
    if (avg > 21) { this.good = 0; if (++this.slow >= 2 && this.tier > 0) { this.slow = 0; this.trial = this.trial || { from: this.tier, avg }; this.ceil = this.tier - 1; this.apply(this.tier - 1); } }
    else { this.slow = 0; if (avg < 17.4 && this.tier < Math.min(3, this.ceil ?? this.guess() + 1) && ++this.good > 10) { this.good = 0; this.apply(this.tier + 1); } }
  },
};

/* ===== 相機 ===== */
const view = { baseH: 18, halfW: 5, halfH: 9, y: 0, zoom: 1, tz: 1, punch: 0, offS: 0, cx: 0, T: 0, T0: 0, tx: 0, ty: 0, tz3: 0, shake: 0 };
function resize() {
  const w = window.innerWidth, h = window.innerHeight; renderer.setSize(w, h, false);
  view.aspect = w / h; let vh = 14.2; if (vh * view.aspect < 7.57) vh = 7.57 / view.aspect; view.baseH = vh; view.wide = view.aspect > 1.05;
}
window.addEventListener('resize', resize);
function placeCamera() {
  const z = view.zoom * (1 + view.punch); view.halfH = view.baseH / 2 / z; view.halfW = view.halfH * view.aspect;
  camera.left = -view.halfW; camera.right = view.halfW; camera.top = view.halfH; camera.bottom = -view.halfH; camera.updateProjectionMatrix();
  const ox = view.offS * view.halfW + view.cx, tx = ox * S2, tz = -ox * S2, ty = view.y; view.tx = tx; view.ty = ty; view.tz = tz; view.T = ty * COS_E;
  camera.position.set(tx + CAM_DIR[0] * 80, ty + CAM_DIR[1] * 80, tz + CAM_DIR[2] * 80); camera.up.set(0, 1, 0); camera.lookAt(tx, ty, tz); camera.updateMatrixWorld();
}
// 水缸被切窄時再拉近一點，恢復全寬時退回
const fitZoom = (t) => clamp(Math.pow(BASE * 2 / (t.sx + t.sz), 0.35), 1, 1.18);
const startY = () => (view.baseH * 0.205 - 0.4) / COS_E;

/* ===== 紀錄線 ===== */
const record = { y: 0, on: false, t: 0 };
record.u = { uR: { value: new THREE.Vector4(0, 0, 1.5, 1.5) }, uY: { value: 0 }, uA: { value: 0 } };
record.mesh = new THREE.Mesh(rings.list[0].m.geometry, mat({
  transparent: true, side: THREE.DoubleSide, uniforms: record.u, depthWrite: false,
  vs: /* glsl */`in vec2 aC, aN; in float aE, aA; uniform vec4 uR; uniform float uY; out float vE, vA; void main(){ float r = cornerR(uR.zw), e = mix(.07, .62, aE); vE = aE; vA = aA; gl_Position = projectionMatrix * viewMatrix * vec4(uR.x + aC.x * (uR.z - r) + aN.x * (r + e), uY, uR.y + aC.y * (uR.w - r) + aN.y * (r + e), 1.); }`,
  fs: /* glsl */`in float vE, vA; uniform float uA; void main(){ float ln = smoothstep(.10, .03, abs(vE - .06)), ds = smoothstep(.35, .42, abs(fract(vA * 36. - uTime * .25) - .5) * 1.0 + .1); vec3 c = mix(vec3(1., .82, .42), vec3(1.), ln * .6); oC = vec4(c, (ln * .95 + (1. - vE) * .30 + smoothstep(.94, .98, vE) * ds * .6) * uA); }`,
}));
record.mesh.frustumCulled = false; record.mesh.visible = false; record.mesh.renderOrder = 32; scene.add(record.mesh);

/* ===== 珍珠 ===== */
const pearl = { on: false, mesh: new THREE.Mesh(new THREE.SphereGeometry(0.105, 22, 16), mat({
  vs: 'out vec3 vN; void main(){ vN = normal; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.); }',
  fs: 'in vec3 vN; void main(){ vec3 N = normalize(vN); float k = dot(N, normalize(vec3(.3, 1., .45))) * .5 + .5; float f = 1. - max(dot(N, VDIR), 0.); vec3 c = mix(vec3(.80, .70, .82), vec3(1., .985, .955), k); c += .16 * vec3(sin(f * 7. + uTime), sin(f * 7. + 2.1 + uTime), sin(f * 7. + 4.2 + uTime)) * f; c += pow(max(dot(N, normalize(vec3(.45, .8, .4))), 0.), 40.); oC = vec4(c, 1.); }',
})) };
pearl.mesh.visible = false; pearl.mesh.renderOrder = 28; scene.add(pearl.mesh);

/* ===== 局狀態 ===== */
const G = { state: 'boot', mode: MODES.endless, run: null, active: null, prev: null, settle: [], fall: [], hit: 0, ts: 1, slowmo: 0, pulse: null, bonus: null, queue: 0, alt: 0, heart: 0, time: 0 };
const altAt = (layer) => layer * G.mode.altScale;

function clearDynamic() {
  G.active = null; G.settle.length = 0; G.fall.length = 0; G.bonus = null; G.pulse = null; G.queue = 0; G.hit = 0; G.slowmo = 0; G.ts = 1;
  U.uPulse.value.set(-99, 0, 1, 0); fx.clear(); rings.clear(); pearl.on = false; pearl.mesh.visible = false; record.on = false; record.mesh.visible = false; tower.water.uShadow.value = 0; ui.recordLabel(null);
}
const seedNow = () => (params.has('seed') ? +params.get('seed') : (Math.random() * 2 ** 31) | 0);
function newWorld(mode) {
  clearDynamic(); G.mode = mode; U.uAltScale.value = mode.altScale; U.uAltBase.value = BASE_LAYERS;
  tower.reset(); eco.reset(seedNow(), mode.altScale); for (let i = 0; i < BASE_LAYERS; i++) eco.addLayer(i);
  G.prev = { x: 0, z: 0, sx: BASE, sz: BASE }; eco.setTop((tower.layers.length - 1) * H, true);
}

/* 標題畫面：一座縮小比例、包含全部分區的完整魚缸 */
function goHero() {
  newWorld(MODES.hero); G.state = 'hero'; G.run = null;
  for (let i = 0; i < 9; i++) { tower.push({ x: 0, z: 0, sx: BASE, sz: BASE }); eco.addLayer(tower.topIdx); }
  tower.attachBracket(); eco.setTop(tower.topIdx * H, true); for (const L of eco.layers) for (const p of L.props) p.delay *= 0.6;
  const h = tower.topY * COS_E + 2.8; view.zoom = view.tz1 = clamp(view.baseH * (view.wide ? 0.80 : 0.555) / h, 0.55, 1.4); view.y = view.ty1 = heroY(); view.offS = 0; view.cx = 0; G.gaze = null;
  audio.setMode('title'); audio.setCombo(0); audio.setAlt(0); G.alt = 0; ui.show('start');
}
const heroY = () => ((tower.topY * COS_E - 0.5) / 2 - (view.wide ? 0 : 0.063) * view.baseH / view.zoom) / COS_E;

function startRun(modeId) {
  const mode = MODES[modeId]; newWorld(mode); save.mode = modeId; G.state = 'play';
  G.run = { layer: 0, score: 0, combo: 0, maxCombo: 0, perfects: 0, res: 0, anchor: 0, slow: 0, missStreak: 0, repaired: false, zone: 'deep', time: mode.time || 0, newSeen: [], met: new Set(), nextPearl: 5 + Math.floor(Math.random() * 4), crossed: false, danger: false, before: openSet(), ease: 1, tick: 0 };
  for (const id of eco.seen) meet(SPECIES_BY_ID[id]);
  view.zoom = view.tz1 = 1; view.y = startY(); view.offS = 0; view.cx = 0; G.gaze = null; ui.dropShots(); view.T0 = view.y * COS_E;
  if (modeId === 'endless' && save.best >= 3) { record.on = true; record.y = (BASE_LAYERS + save.best) * H; record.mesh.visible = true; record.t = 0; }
  audio.setMode('play'); audio.setCombo(0); audio.setAlt(0); ui.show('hud'); ui.hudReset(modeId); ui.zone(ZONES[0]); spawnActive();
  if (save.plays === 0) ui.toast('方塊移到正上方時，點一下放下', 3200);
}
eco.onSee = (s) => meet(s);
function meet(s) {
  if (!G.run || G.state !== 'play') return; G.run.met.add(s.id);
  const first = !save.seen[s.id]; if (first) { save.seen[s.id] = 1; G.run.newSeen.push(s.id); G.run.score += 30; }
  if (first || s.r >= 3) { ui.found(s, thumb(s.id), first); audio.found(); }
}

/* ===== 移動方塊 ===== */
function spawnActive() {
  const r = G.run, n = r.layer + 1, axis = n % 2 ? 'x' : 'z', p = G.prev, size = axis === 'x' ? p.sx : p.sz, alt = altAt(n), z = zoneAt(alt).id;
  const easeAmp = 1 - (1 - r.ease) * 0.55, room = (view.baseH * view.aspect / 2 / fitZoom(p) - (p.sx + p.sz) / 2 * S2 - Math.abs(p.x - p.z) * S2 * 0.2 - 0.12) / S2, amp = Math.min(clamp(size * 0.85, RULES.ampMin, RULES.amp), Math.max(1.3, room)) * easeAmp * (z === 'space' ? 1.15 : 1);
  const g = tower.gel(), dir = Math.random() < 0.5 ? -1 : 1, u = g.userData.u; tower.styleGel(g, alt, ((n % 4) - 1.5) * 0.010);
  u.uRect.value.set(p.x, p.z, p.sx / 2, p.sz / 2);
  const m = G.mode, speed = (m.speed0 + m.speedGain * (1 - Math.exp(-n / m.speedTau))) * r.ease * (r.slow > 0 ? RULES.slowScale : 1);
  G.active = { g, axis, u: -dir * amp, dir, amp, speed, z, cur: Math.random() < 0.5 ? -1 : 1, drop: -1, y: tower.topY, t: 0, alt };
  // 珍珠：壓到就收下，但得犧牲一點寬度（或用掉定錨）
  if (n >= r.nextPearl && size > 0.9) {
    const side = Math.random() < 0.5 ? -1 : 1, need = 0.24 + Math.random() * 0.10, c = axis === 'x' ? p.x : p.z; pearl.on = true; pearl.t = 0; pearl.side = side; pearl.need = need;
    const w = c + side * (size / 2 + need + 0.07); pearl.x = axis === 'x' ? w : p.x; pearl.z = axis === 'z' ? w : p.z; pearl.y = tower.topY + 0.10; pearl.mesh.visible = true; r.nextPearl = n + 6 + Math.floor(Math.random() * 6);
    if (!(save.tips & 1)) { save.tips |= 1; ui.toast('珍珠出現：讓方塊壓到它，共振 +2，但會被切掉一點', 4200); }
  }
  tower.water.uBlk.value.set(p.x, p.z, p.sx / 2, p.sz / 2); poseActive();
}
function speedProfile(a) {
  const q = a.u / a.amp, t = U.uTime.value;
  switch (a.z) {
    case 'coral': return 0.48 + 0.66 * Math.sqrt(Math.max(0, 1 - q * q));
    case 'sun': return a.dir === a.cur ? 1.22 : 0.80;
    case 'tide': return 1 + 0.32 * Math.sin(t * 2.3);
    case 'sky': return 0.94 + 0.55 * Math.pow(Math.max(0, Math.sin(t * 1.6)), 8);
    case 'space': return 0.55 + 0.62 * Math.sqrt(Math.max(0, 1 - q * q));
    default: return 1;
  }
}
function poseActive() {
  const a = G.active, p = G.prev, x = p.x + (a.axis === 'x' ? a.u : 0), z = p.z + (a.axis === 'z' ? a.u : 0), k = a.drop < 0 ? 1 : 1 - Math.pow(clamp(a.drop / RULES.drop, 0, 1), 2);
  const y = tower.topY + RULES.hover * k + H / 2 + (a.drop < 0 ? Math.sin(a.t * 3) * 0.012 : 0) + Math.pow(Math.max(0, 1 - a.t / 0.16), 2) * 0.5; a.g.position.set(x, y, z); a.g.userData.u.uAlpha.value = 0.96 * clamp(a.t / 0.10, 0, 1);
  const b = tower.water.uBlk.value; b.x = x; b.y = z; tower.water.uShadow.value = clamp(a.t / 0.15, 0, 1);
}
function moveActive(dt) {
  const a = G.active; a.t += dt;
  if (a.drop >= 0) { a.drop += dt; poseActive(); if (a.drop >= RULES.drop) land(); return; }
  a.u += a.dir * a.speed * speedProfile(a) * dt; if (a.u > a.amp) { a.u = a.amp; a.dir = -1; } else if (a.u < -a.amp) { a.u = -a.amp; a.dir = 1; }
  poseActive();
}

/* ===== 落下判定 ===== */
function addResonance(k) {
  const r = G.run, out = [];
  for (let i = 0; i < k; i++) {
    r.res++;
    if (r.res === RULES.anchorAt) { if (r.anchor < RULES.maxAnchor) { r.anchor++; out.push('anchor'); } else { r.score += 40; } }
    if (r.res === RULES.slowAt) { r.slow = RULES.slowDrops; out.push('slow'); }
    if (r.res === RULES.bonusAt) { r.res = 0; G.queue = 1; out.push('bonus'); }
  }
  return out;
}
function land() {
  const a = G.active, r = G.run, p = G.prev, ax = a.axis, sk = ax === 'x' ? 'sx' : 'sz', size = p[sk], d = a.u, ad = Math.abs(d), sg = Math.sign(d) || 1, n = r.layer + 1;
  const got = pearl.on && sg === pearl.side && ad >= pearl.need - 0.02 && ad < size; let kind, cut = 0, keep = 0;
  if (ad < RULES.perfect) kind = 'perfect';
  else if (r.anchor > 0) kind = 'anchor';
  else if (ad >= size) kind = !r.repaired && size < RULES.narrow ? 'rescue' : r.time > 0 ? 'penalty' : 'miss';
  else { cut = ad; kind = 'cut'; if (!r.repaired && size - ad < RULES.narrow * 0.8) { kind = 'repair'; cut = ad * (1 - RULES.repairKeep); } }
  if (kind === 'miss' || kind === 'penalty') return missed(kind);
  G.active = null; tower.water.uShadow.value = 0;

  const rect = { ...p }, y0 = tower.topY, dx = ax === 'x' ? sg : 0, dz = ax === 'z' ? sg : 0;
  if (cut > 0) { rect[sk] = size - cut; rect[ax] = p[ax] + sg * cut / 2; }
  if (kind === 'rescue') { r.repaired = true; rect[sk] = Math.max(0.42, size * 0.8); }
  if (kind === 'repair') r.repaired = true;
  // 紀錄連擊與共振
  let perks = []; const perfect = kind === 'perfect';
  if (perfect) { r.combo++; r.perfects++; save.perfects++; r.missStreak = 0; r.maxCombo = Math.max(r.maxCombo, r.combo); r.score += 20 + 5 * Math.min(r.combo, 12); perks = addResonance(1); if (r.combo % 3 === 0) eco.rare++; }
  else { r.score += 10; if (kind === 'anchor') { r.anchor--; } else if (!got) { r.combo = 0; r.res = 0; r.missStreak++; } }
  if (r.slow > 0 && !perks.includes('slow')) r.slow--;
  if (got) { r.score += 60; perks.push('pearl', ...addResonance(2)); eco.rare++; fx.burst(pearl.x, pearl.y, pearl.z, 16, [1, 0.94, 0.82], { v: 1.8, s: 0.16, up: 1 }); audio.pearl(); }
  if (pearl.on && !got) fx.add({ t: T.BUBBLE, x: pearl.x, y: pearl.y, z: pearl.z, vx: 0, vy: 1.4, vz: 0, s: 0.13, c: [1, 1, 1], a: 0.7, life: 1.2, wob: 0.4 });
  pearl.on = false; pearl.mesh.visible = false;
  // 動態難度：連續失誤時放慢並縮小擺幅，完美則逐步恢復
  r.ease = perfect ? Math.min(1, r.ease + 0.09) : r.missStreak >= 2 ? Math.max(0.72, r.ease - 0.075) : Math.min(1, r.ease + 0.03);

  placeLayer(rect, a.g, { n, perfect, kind, cut, sg, ax, power: perfect ? 0.7 : 0.45 + Math.min(0.5, cut * 0.5), dx, dz, y0, momentum: a.dir * a.speed });
  if (cut > 0) spawnPiece(p, ax, sg, size, cut, y0, a);
  // 聲音與震動
  audio.setCombo(r.combo);
  if (perfect) { audio.perfect(n, r.combo); haptics.play('perfect'); } else if (kind === 'anchor') { audio.place(n, 0.6); audio.anchorUse(); haptics.play('anchor'); } else if (kind === 'repair' || kind === 'rescue') { audio.cut(n, 0.2); audio.repair(); haptics.play('danger'); } else { audio.cut(n, clamp(cut / 1.2, 0, 1)); haptics.play(cut > 0.7 ? 'big' : 'cut'); }
  if (perks.includes('anchor')) audio.anchor(); if (perks.includes('slow')) audio.slow();
  ui.callout(kind, r.combo, perks, cut / size); ui.hud(r);
  G.hit = perfect ? 0.075 : 0.04; if (perfect) { G.slowmo = 0.20; view.punchV = 1; }
  checkDanger(); G.wait = perfect ? 0.05 : 0.02; if (G.queue) { G.wait = 0.36; }
}
function placeLayer(rect, gel, o) {
  const r = G.run, idx = tower.layers.length; tower.push(rect); G.prev = rect; r.layer++;
  const L = eco.addLayer(idx); void L; eco.setTop(idx * H); tower.attachBracket();
  // 剛落下的方塊：亮面 → 一秒內化為水族箱
  const u = gel.userData.u; u.uRect.value.set(rect.x, rect.z, rect.sx / 2, rect.sz / 2); gel.position.set(rect.x, o.y0 + H / 2, rect.z); u.uAlpha.value = 0.97; u.uYS.value.set(0, H, 1.003, 1);
  if (o.cut > 0) u.uCut.value.set(o.ax === 'x' ? o.sg : 0, o.ax === 'z' ? o.sg : 0, 1, 0);
  G.settle.push({ g: gel, t: 0, cut: o.cut > 0, perfect: o.perfect, sq: 0, sv: o.big ? -9 : o.perfect ? -7 : -5.4 }); if (o.perfect) u.uGlow.value = 0.55;
  // 打擊感：壓縮回彈、側傾、水面震盪、光波
  const mx = o.dx !== undefined && o.ax === 'x' ? Math.sign(o.momentum || 0) : 0, mz = o.ax === 'z' ? Math.sign(o.momentum || 0) : 0;
  tower.squash(o.big ? 3.0 : o.perfect ? 1.7 : 1.25, mx * (o.perfect ? 0.12 : 0.42), mz * (o.perfect ? 0.12 : 0.42));
  tower.water.impact(o.big ? 1.5 : o.perfect ? 0.8 : 1.05, mx, mz);
  const alt = altAt(r.layer), wc = rampColor('SURF', alt), gc = rampColor('GEL', alt), gold = [1, 0.88, 0.55], hue = o.perfect ? gold : [lerp(gc[0], 1, 0.4), lerp(gc[1], 1, 0.4), lerp(gc[2], 1, 0.4)];
  G.pulse = { y: o.y0, s: o.big ? 1.3 : o.perfect ? 1.0 : 0.55 }; U.uPulseC.value.setRGB(...(o.perfect ? [1, 0.94, 0.74] : [lerp(wc[0], 1, 0.4), lerp(wc[1], 1, 0.4), lerp(wc[2], 1, 0.4)]));
  rings.spawn(rect, o.y0, { reach: o.big ? 2.6 : o.perfect ? 1.7 : 0.85, width: o.perfect ? 0.55 : 0.32, alpha: o.perfect ? 0.95 : 0.6, life: o.perfect ? 0.62 : 0.42, color: hue });
  if (o.perfect || o.big) rings.spawn(rect, o.y0 + 0.02, { reach: o.big ? 1.7 : 1.0, width: 0.25, alpha: 0.6, life: 0.85, color: hue });
  rings.spawn(rect, o.y0 + 0.02, { crown: o.big ? 0.62 : 0.22 + o.power * 0.26, dx: mx, dz: mz, reach: 0.10 + o.power * 0.16, alpha: 0.85, life: 0.40, color: [wc[0], wc[1], wc[2]] });
  const dc = [lerp(wc[0], 1, 0.25), lerp(wc[1], 1, 0.25), lerp(wc[2], 1, 0.25)]; if (o.ax === 'x') fx.splash(rect, o.y0, Math.sign(o.momentum) || 1, 0, o.power, dc); else fx.splash(rect, o.y0, 0, Math.sign(o.momentum) || 1, o.power, dc);
  if (o.big) { fx.splash(rect, o.y0, 1, 0, 1.2, dc); fx.splash(rect, o.y0, 0, 1, 1.2, dc); }
  if (o.perfect) for (let i = 0; i < 8 * fx.scale; i++) { const t = Math.random() * 2 - 1, q = Math.random() < 0.5; fx.add({ t: T.SPARK, x: rect.x + (q ? rect.sx / 2 : t * rect.sx / 2), y: o.y0 + Math.random() * 0.2, z: rect.z + (q ? t * rect.sz / 2 : rect.sz / 2), vx: q ? 0.5 : 0, vy: 0.5 + Math.random() * 0.7, vz: q ? 0 : 0.5, drag: 1.5, s: 0.13 + Math.random() * 0.12, s1: 0, c: gold, a: 0.9, life: 0.7 + Math.random() * 0.5 }); }
  eco.startle(tower.topY, o.big ? 1.3 : o.perfect ? 0.55 : 0.9);
  // 分區與紀錄
  const z = zoneAt(alt); if (z.id !== r.zone) { r.zone = z.id; ui.zone(z); audio.zoneIn(); }
  if (record.on && !r.crossed && r.layer > save.best) { r.crossed = true; crossRecord(rect); }
}
function spawnPiece(p, ax, sg, size, cut, y0, a) {
  const g = tower.gel(), u = g.userData.u; tower.styleGel(g, a.alt, 0); u.uCol.value.copy(a.g.userData.u.uCol.value); u.uCol2.value.copy(a.g.userData.u.uCol2.value); u.uRim.value.copy(a.g.userData.u.uRim.value);
  const sx = ax === 'x' ? cut : p.sx, sz = ax === 'z' ? cut : p.sz, x = ax === 'x' ? p.x + sg * (size / 2 + cut / 2) : p.x, z = ax === 'z' ? p.z + sg * (size / 2 + cut / 2) : p.z;
  u.uRect.value.set(x, z, sx / 2, sz / 2); u.uCut.value.set(ax === 'x' ? -sg : 0, ax === 'z' ? -sg : 0, 1, 0); g.position.set(x, y0 + H / 2, z);
  const push = sg * (1.3 + a.speed * 0.22), s = sg * (1.6 + Math.random() * 1.2);
  G.fall.push({ g, t: 0, vx: ax === 'x' ? push : 0, vy: 1.1, vz: ax === 'z' ? push : 0, wx: ax === 'z' ? s : (Math.random() - 0.5), wz: ax === 'x' ? -s : (Math.random() - 0.5), wy: (Math.random() - 0.5) * 1.2, vol: Math.min(1, sx * sz / 3), sx, sz, melt: 0.62 });
}
function missed(kind) {
  const a = G.active, r = G.run; G.active = null; tower.water.uShadow.value = 0; const sg = Math.sign(a.u), v = sg * 1.9;
  G.fall.push({ g: a.g, t: 0, vx: a.axis === 'x' ? v : 0, vy: 0.4, vz: a.axis === 'z' ? v : 0, wx: a.axis === 'z' ? sg * 1.7 : 0.2, wz: a.axis === 'x' ? -sg * 1.7 : 0.2, wy: 0.4, vol: 1, sx: G.prev.sx, sz: G.prev.sz, melt: kind === 'miss' ? 1.5 : 0.8 });
  r.combo = 0; r.res = 0; audio.setCombo(0); pearl.on = false; pearl.mesh.visible = false; tower.water.impact(0.7, 0, 0); eco.startle(tower.topY, 0.8);
  if (kind === 'penalty') { r.time = Math.max(0.01, r.time - 3); r.missStreak += 2; r.ease = Math.max(0.72, r.ease - 0.1); audio.cut(r.layer + 1, 1); haptics.play('big'); ui.callout('penalty', 0, [], 1); ui.hud(r); G.wait = 0.25; return; }
  endRun('miss');
}
function bonusLayer() {
  const g = tower.gel(), n = G.run.layer + 1; tower.styleGel(g, altAt(n), 0.04); g.userData.u.uRect.value.set(0, 0, BASE / 2, BASE / 2); g.userData.u.uCol.value.lerp(new THREE.Color(1, 0.86, 0.5), 0.5); G.bonus = { g, t: 0 }; audio.bonus();
}
function checkDanger() {
  const r = G.run, m = Math.min(G.prev.sx, G.prev.sz), d = m < RULES.narrow; if (d && !r.danger) { haptics.play('danger'); G.heart = 0.5; } r.danger = d; ui.danger(d ? clamp(1.25 - m / RULES.narrow, 0.3, 1) : 0);
}
function crossRecord(rect) {
  record.t = 0.0001; audio.record(); haptics.play('record'); ui.callout('record', G.run.layer, [], 0); ui.recordLabel(null);
  for (let i = 0; i < 3; i++) setTimeout(() => rings.spawn(rect, record.y + i * 0.05, { reach: 2.2 + i * 0.8, width: 0.6, alpha: 0.9, life: 0.9, color: [1, 0.86, 0.5] }), i * 90);
  for (let i = 0; i < 46 * fx.scale; i++) { const a = Math.random() * TAU; fx.add({ t: T.SPARK, x: rect.x + Math.cos(a) * 1.7, y: record.y, z: rect.z + Math.sin(a) * 1.7, vx: Math.cos(a) * 0.8, vy: 1.2 + Math.random() * 2.6, vz: Math.sin(a) * 0.8, drag: 1.2, g: 1.6, s: 0.10 + Math.random() * 0.16, s1: 0, c: Math.random() < 0.5 ? [1, 0.86, 0.5] : [1, 1, 1], a: 1, life: 0.9 + Math.random() * 0.9 }); }
}
function endRun(why) {
  const r = G.run; G.state = 'over'; G.overAt = performance.now(); G.why = why; if (G.active) { tower.freeGel(G.active.g); G.active = null; tower.water.uShadow.value = 0; }
  audio.setMode('over'); audio.over(); haptics.play('over'); ui.danger(0); pearl.on = false; pearl.mesh.visible = false;
  const res = { mode: G.mode.id, layer: r.layer, score: r.score, perfects: r.perfects, maxCombo: r.maxCombo, met: [...r.met], fresh: r.newSeen, prevBest: G.mode.id === 'endless' ? save.best : save.sprint, zone: zoneAt(altAt(r.layer)) };
  if (G.mode.id === 'endless') { res.isBest = r.layer > save.best; save.best = Math.max(save.best, r.layer); save.bestScore = Math.max(save.bestScore, r.score); } else { res.isBest = r.score > save.sprint; save.sprint = Math.max(save.sprint, r.score); }
  save.plays++; for (const id of r.met) if (!r.newSeen.includes(id)) save.seen[id] = (save.seen[id] || 0) + 1; G.res = res; const now = openSet(); res.unlocked = [...now].filter((k) => !r.before.has(k)); persist();
  G.tour = { t: 0 }; record.on = false; ui.recordLabel(null); setTimeout(() => { if (G.state === 'over') { ui.hideHud(); ui.result(res, thumb); } }, why === 'time' ? 700 : 950);
}

/* ===== 生物縮圖（圖鑑、結算共用） ===== */
const thumbs = {}, peek = (id) => thumbs[id];
function thumb(id) {
  if (thumbs[id]) return thumbs[id]; const d0 = Mesher.detail; Mesher.detail = 1; const s = SPECIES_BY_ID[id], N = 192, g = s.g().build(); Mesher.detail = d0;
  const im = new THREE.InstancedMesh(g, lifeMat, 1); g.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array([1.1, 0.7, 0, 0]), 4)); g.setAttribute('iC', new THREE.InstancedBufferAttribute(new Float32Array([1, 1, 1, 0.55]), 4));
  const b = g.boundingBox, flat = s.flat || ['manta', 'eray', 'turtle'].includes(id) || s.move === 'fly', M = new THREE.Matrix4(), side = s.side ? -Math.PI / 4 * -1 : 0;
  // 以鏡頭右方為 +x，略偏轉以看見立體感
  M.makeRotationFromEuler(new THREE.Euler(0, Math.PI / 4 + (s.side ? 0 : flat ? -0.55 : -0.32) + side * 0, 0, 'YXZ')); const roll = new THREE.Matrix4().makeRotationX(flat ? 0.42 : 0); M.multiply(roll);
  const c = new THREE.Vector3((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2); M.multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z)); im.setMatrixAt(0, M); im.frustumCulled = false;
  const sc = new THREE.Scene(); sc.add(im); const w = b.max.x - b.min.x, h = b.max.y - b.min.y, d = b.max.z - b.min.z, half = Math.max(w * 0.52 + (flat ? d * 0.22 : 0), h * 0.55 + d * (flat ? 0.32 : 0.16)) * 1.06;
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 50); cam.position.set(CAM_DIR[0] * 10, CAM_DIR[1] * 10, CAM_DIR[2] * 10); cam.lookAt(0, 0, 0);
  const rt = new THREE.WebGLRenderTarget(N, N, { samples: 4 }), px = new Uint8Array(N * N * 4), q0 = U.uIcon.value; U.uIcon.value = 1; renderer.setRenderTarget(rt); renderer.setClearColor(0, 0); renderer.clear(); renderer.render(sc, cam); renderer.readRenderTargetPixels(rt, 0, 0, N, N, px); renderer.setRenderTarget(null); renderer.setClearColor(0x0a1a30, 1); U.uIcon.value = q0; rt.dispose(); g.dispose(); im.dispose();
  const cv = document.createElement('canvas'); cv.width = cv.height = N; const cx = cv.getContext('2d'), id2 = cx.createImageData(N, N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const a = ((N - 1 - y) * N + x) * 4, o = (y * N + x) * 4, al = px[a + 3]; for (let k = 0; k < 3; k++) id2.data[o + k] = al ? Math.min(255, px[a + k] * 255 / al) : 0; id2.data[o + 3] = al; }
  cx.putImageData(id2, 0, 0); return (thumbs[id] = cv.toDataURL());
}

/* ===== 介面 ===== */
const ui = new UI({
  start: (m) => { audio.init(); startRun(m); }, home: () => goHero(), again: () => startRun(G.mode.id), thumb, peek, gaze: () => enterGaze(), result: () => leaveGaze(), scrub: (f) => scrubGaze(f), shoot: (mode, step) => snap(mode, step),
  pause: (on) => { if (on && G.state === 'play') { G.state = 'pause'; audio.setCombo(0); } else if (!on && G.state === 'pause') { G.state = 'play'; audio.setCombo(G.run.combo); } },
  setting: (k, v) => { save[k] = v; if (k === 'music') audio.setMusic(v); if (k === 'sfx') audio.setSfx(v); if (k === 'haptic') { haptics.on = v; haptics.play('ui'); } if (k === 'quality') quality.mode(v); persist(); },
  look: (k, v) => { save[k] = v; applyLook(); persist(); if (k === 'sound') { audio.init(); [1, 3, 5].forEach((n, i) => setTimeout(() => audio.note(audio.pitch(n), audio.ctx.currentTime, 0.24), i * 170)); } },
  tapSound: () => { audio.init(); audio.ui(); },
});
function applyLook() { tower.setFrame(save.frame); audio.pack = save.sound; setBackdrop(save.bg); }

/* ===== 輸入：全螢幕單指點擊 ===== */
function tap() {
  if (G.state === 'play') { const a = G.active; if (a && a.drop < 0 && a.t > 0.05) { a.drop = 0; G.tapAt = performance.now(); } }
  else if (G.state === 'hero' && ui.current === 'start') { audio.init(); startRun(save.mode); }
}
window.addEventListener('pointerdown', (e) => { audio.init(); if (e.target.closest && e.target.closest('[data-ui]')) return; e.preventDefault(); if (gazeDown(e)) return; tap(); }, { passive: false });
window.addEventListener('keydown', (e) => { if (gazeKey(e)) return; if (e.repeat) return; if (e.code === 'Space' || e.code === 'Enter') { if (document.activeElement && document.activeElement.closest('[data-ui]') && document.activeElement.tagName === 'BUTTON') return; e.preventDefault(); audio.init(); tap(); } else if (e.code === 'Escape') ui.escape(); });
document.addEventListener('contextmenu', (e) => { if (!(e.target.closest && e.target.closest('#shot img'))) e.preventDefault(); });
document.addEventListener('visibilitychange', () => { audio.suspend(document.hidden); if (document.hidden && G.state === 'play') ui.openPause(); last = 0; });

/* ===== 結算後觀賞：拖曳上下看整座魚缸，兩指或滾輪縮放 ===== */
const touches = new Map(); let pinch = 0;
const BOT = -2.0;
function gazeSpan(z = view.zoom) { const vis = view.baseH / z, hi = tower.topY * COS_E + 1.5 - vis * 0.38, lo = BOT + vis * 0.34; return hi > lo ? { lo, hi, vis } : { lo: (lo + hi) / 2, hi: (lo + hi) / 2, vis }; }
function enterGaze() {
  if (G.state !== 'over' || ui.current !== 'over') return false; G.state = 'view'; G.tour = null; touches.clear();
  G.gaze = { T: view.T, v: 0, x: 0, z: clamp(view.baseH * view.aspect / 6.9, 1, 1.2), at: 0 }; ui.gaze(true, railStops()); if (!(save.tips & 2)) { save.tips |= 2; persist(); ui.toast(matchMedia('(pointer:coarse)').matches ? '上下滑動看整座魚缸，兩指可以縮放' : '拖曳或滾動滑鼠滾輪，看整座魚缸', 3400); } return true;
}
function leaveGaze() { if (G.state !== 'view') return; G.state = 'over'; G.gaze = null; touches.clear(); G.tour = { t: 2.2 }; ui.gaze(false); }
const railStops = () => Array.from({ length: 13 }, (_, i) => { const c = rampColor('CORE', altAt(Math.max(0, tower.topIdx - BASE_LAYERS + 1) * (1 - i / 12))); return `rgb(${c.slice(0, 3).map((v) => Math.round(v * 255)).join(',')})`; });
function scrubGaze(f) { const g = G.gaze; if (!g) return; const s = gazeSpan(g.z); g.T = lerp(s.hi, s.lo, clamp(f, 0, 1)); g.v = 0; }
function gazeDown(e) {
  if (e.target.closest && e.target.closest('[data-panel]')) return G.state === 'over' || G.state === 'view';
  if (G.state === 'over') { if (ui.current !== 'over' || performance.now() - ui.overShown < 650 || !enterGaze()) return true; } else if (G.state !== 'view') return false;
  touches.set(e.pointerId, [e.clientX, e.clientY]); G.gaze.v = 0; G.gaze.at = performance.now(); pinch = 0; return true;
}
window.addEventListener('pointermove', (e) => {
  const g = G.gaze, p = touches.get(e.pointerId); if (!g || !p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1], now = performance.now(), s = gazeSpan(), k = 1 / touches.size; p[0] = e.clientX; p[1] = e.clientY;
  let d = dy / window.innerHeight * s.vis * k; if ((g.T > s.hi && d > 0) || (g.T < s.lo && d < 0)) d *= 0.35; g.T += d; g.x = clamp(g.x - dx / window.innerWidth * view.halfW * 2 * k, -2.4, 2.4);
  if (touches.size > 1) { const [a, b] = [...touches.values()], q = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch > 0) zoomGaze(q / pinch); pinch = q; g.v = 0; }
  else { const t = Math.max(4, now - g.at); g.v = lerp(g.v, d / t * 1000, clamp(t / 40, 0.15, 0.8)); } g.at = now;
});
const lift = (e) => { if (!touches.delete(e.pointerId)) return; pinch = 0; const g = G.gaze; if (g && (touches.size || performance.now() - g.at > 90)) g.v = 0; };
window.addEventListener('pointerup', lift); window.addEventListener('pointercancel', lift);
function zoomGaze(k) { const g = G.gaze; g.z = clamp(g.z * k, view.baseH / 27, 2.8); }
window.addEventListener('wheel', (e) => { if (e.target.closest && e.target.closest('[data-ui], [data-panel]')) return; if (G.state === 'over' && !enterGaze()) return; const g = G.gaze; if (!g) return; if (e.ctrlKey) zoomGaze(Math.exp(-e.deltaY * 0.01)); else { const s = gazeSpan(g.z); g.T = clamp(g.T - e.deltaY * (e.deltaMode ? 0.4 : 0.012), s.lo, s.hi); g.v = 0; } }, { passive: true });
window.addEventListener('gesturestart', (e) => e.preventDefault());
function gazeKey(e) {
  const g = G.gaze; if (!g || ui.shotOpen()) return false; const s = gazeSpan(g.z), d = { ArrowUp: 1.6, ArrowDown: -1.6, PageUp: s.vis * 0.8, PageDown: -s.vis * 0.8, Home: 1e4, End: -1e4 }[e.code];
  if (d) { e.preventDefault(); g.T = clamp(g.T + d, s.lo, s.hi); g.v = 0; return true; } if (e.key === '+' || e.key === '=') { zoomGaze(1.2); return true; } if (e.key === '-') { zoomGaze(1 / 1.2); return true; } return false;
}
function gazeCamera(dt) {
  const g = G.gaze, s = gazeSpan(), held = touches.size > 0; view.punch = 0;
  if (!held) { g.T += g.v * dt; g.v *= Math.exp(-dt * 1.9); if (g.T > s.hi || g.T < s.lo) { g.T = damp(g.T, clamp(g.T, s.lo, s.hi), 9, dt); g.v *= Math.exp(-dt * 14); } }
  view.zoom = damp(view.zoom, g.z, held ? 22 : 5, dt); view.y = damp(view.y, g.T / COS_E, held ? 45 : 14, dt); view.offS = damp(view.offS, 0, 6, dt);
  // 水平方向跟著塔身，放大時才需要左右拖
  const i = clamp(Math.round(view.y / H), 0, tower.topIdx); let c = 0, n = 0; for (let q = Math.max(0, i - 3); q <= Math.min(tower.topIdx, i + 3); q++) { c += (tower.layers[q].x - tower.layers[q].z) * S2; n++; } const lim = Math.max(0, 2.5 - view.halfW); g.x = clamp(g.x, -lim, lim); view.cx = damp(view.cx, c / n + g.x, held ? 20 : 4, dt);
  const f = s.hi > s.lo ? clamp((s.hi - view.y * COS_E) / (s.hi - s.lo), 0, 1) : 0, total = G.run ? G.run.layer : 0, layer = Math.round(total * (1 - f)); ui.gazeAt(layer, total, zoneAt(altAt(layer)).name, f, s.hi - s.lo > 1.5);
}
async function snap(mode, step) {
  if (G.snap) return null; G.snap = true; const r = G.res, d = new Date(), sprint = r.mode === 'sprint';
  try {
    const out = await shoot({ tower, eco, fx, bg, renderer, camera, scene, back, night: save.bg === 'night' ? 1 : save.bg === 'dusk' ? 0.25 : 0 }, mode, { layer: r.layer, value: sprint ? r.score : r.layer, unit: sprint ? '分' : '層', sub: sprint ? `60 秒 ${r.layer} 層` : `分數 ${r.score}`, met: r.met, altScale: G.mode.altScale, alt: altAt(r.layer), date: `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}` }, step);
    return { ...out, multi: plan(tower).n > 1, name: `ecostack-${r.layer}${mode === 'long' ? '-long' : ''}.jpg` };
  } finally { G.snap = false; last = 0; placeCamera(); }
}

/* ===== 每幀 ===== */
function updateGels(dt) {
  for (let i = G.settle.length - 1; i >= 0; i--) {
    const s = G.settle[i], u = s.g.userData.u; s.t += dt; // 方塊本身壓扁回彈
    for (let q = 0; q < 2; q++) { const h = dt / 2; s.sv += (-s.sq * 900 - s.sv * 22) * h; s.sq += s.sv * h; }
    u.uYS.value.y = H * (1 + s.sq); u.uYS.value.z = 1.003 - s.sq * 0.22; s.g.position.y += 0; s.g.position.y = s.y0 ?? (s.y0 = s.g.position.y); s.g.position.y = s.y0 + H * s.sq * 0.5;
    u.uGlow.value = damp(u.uGlow.value, 0, 7, dt); const k = sstep(s.cut ? 0.42 : 0.24, 1.0, s.t); u.uCut.value.w = k; u.uCut.value.z = s.cut ? 1 - sstep(0.7, 1, s.t) * 0.4 : 0;
    if (s.t >= 1.02) { tower.freeGel(s.g); G.settle.splice(i, 1); }
  }
  for (let i = G.fall.length - 1; i >= 0; i--) {
    const f = G.fall[i], g = f.g, u = g.userData.u; f.t += dt; f.vy -= 15 * dt; g.position.x += f.vx * dt; g.position.y += f.vy * dt; g.position.z += f.vz * dt; g.rotation.x += f.wx * dt; g.rotation.y += f.wy * dt; g.rotation.z += f.wz * dt;
    // 碎片在空中化成水
    if (f.t > f.melt - 0.25) { const k = clamp((f.t - f.melt + 0.25) / 0.30, 0, 1); u.uCut.value.w = k; if (Math.random() < 0.9) for (let q = 0; q < 1 + f.vol * 3 * fx.scale; q++) fx.add({ t: T.DROP, x: g.position.x + (Math.random() - 0.5) * f.sx, y: g.position.y + (Math.random() - 0.5) * H, z: g.position.z + (Math.random() - 0.5) * f.sz, vx: f.vx * 0.6 + (Math.random() - 0.5) * 1.4, vy: f.vy * 0.55 + Math.random() * 1.6, vz: f.vz * 0.6 + (Math.random() - 0.5) * 1.4, g: 11, s: 0.03 + Math.random() * 0.075, s1: 0.01, c: [u.uCol.value.r * 0.5 + 0.5, u.uCol.value.g * 0.5 + 0.5, u.uCol.value.b * 0.5 + 0.5], a: 0.9, life: 0.5 + Math.random() * 0.4 }); if (k >= 1) { tower.freeGel(g); G.fall.splice(i, 1); continue; } }
    if (g.position.y < view.ty - view.halfH * 2.4) { tower.freeGel(g); G.fall.splice(i, 1); }
  }
}
function updateCamera(dt) {
  const topY = tower.topY;
  if (G.state === 'hero') { const h = topY * COS_E + 2.8; view.zoom = clamp(view.baseH * (view.wide ? 0.80 : 0.555) / h, 0.5, 1.4); view.y = heroY() + Math.sin(U.uTime.value * 0.25) * 0.04; view.T0 = view.y * COS_E; view.punch = 0; }
  else if (G.state === 'play' || G.state === 'pause') {
    const want = topY - view.baseH * (view.aspect > 0.52 && !view.wide ? 0.055 : 0.085) / COS_E, s = startY(), d = want - s, tgt = s + (d + Math.sqrt(d * d + 0.8)) / 2; view.y = damp(view.y, tgt, 4.2, dt); view.zoom = damp(view.zoom, fitZoom(tower.top), 2.2, dt); view.offS = damp(view.offS, 0, 6, dt); view.cx = damp(view.cx, (tower.top.x - tower.top.z) * S2 * 0.8, 2.6, dt);
    if (view.punchV) { view.punchA = 1; view.punchV = 0; } view.punchA = damp(view.punchA || 0, 0, 6.5, dt); view.punch = 0.038 * view.punchA;
  } else if (G.state === 'over' && G.tour) {
    // 結算：拉遠，從塔頂慢慢巡到塔底
    const o = G.tour; o.t += dt; view.punch = 0; const frac = view.wide ? 0.9 : 0.44, total = topY * COS_E + 2.4, span = clamp(total, 8, view.wide ? 17 : 13.5), k = sstep(0.55, 1.9, o.t);
    const z = view.baseH * frac / span; view.zoom = damp(view.zoom, lerp(1, z, k), 3, dt); const vis = view.baseH / view.zoom; const cTop = topY * COS_E + 0.9 - span / 2, cBot = -1.5 + span / 2;
    const travel = Math.max(0, cTop - cBot), dur = Math.max(4, travel / 2.2), ph = o.t < 2.2 ? 0 : ((o.t - 2.2) / dur) % 2, pp = sstep(0, 1, ph < 1 ? ph : 2 - ph), c = lerp(cTop, cBot, travel > 0 ? pp : 0.5), shift = view.wide ? 0 : vis * (0.5 - frac / 2 - 0.045);
    if (o.t > 0.5) view.y = damp(view.y, (c - shift) / COS_E, 2.6, dt); view.offS = damp(view.offS, view.wide ? 0.30 : 0, 3, dt); view.cx = damp(view.cx, 0, 3, dt);
  } else if (G.state === 'view') gazeCamera(dt);
  placeCamera();
}
let last = 0, warmN = 0; const thumbTodo = Object.keys(SPECIES_BY_ID);
function warmUp() { // 標題畫面每 4 幀做一件；遊玩時每 40 幀一件，且避開落下的瞬間
  if (++warmN % (G.state === 'hero' ? 3 : 24) || (G.active && G.active.drop >= 0) || G.hit > 0) return;
  if (!eco.warm() && thumbTodo.length) thumb(thumbTodo.shift());
}
function frame(now) {
  requestAnimationFrame(frame); if (G.snap) return; if (!last) { last = now; return; } const raw = now - last; last = now; quality.sample(raw); step(Math.min(raw / 1000, 0.05)); render(); warmUp();
}
function step(dt) {
  const r = G.run, playing = G.state === 'play', paused = G.state === 'pause';
  let w = dt; if (G.hit > 0) { G.hit -= dt; w = dt * 0.04; } else if (G.slowmo > 0) { G.slowmo -= dt; w = dt * lerp(1, 0.36, clamp(G.slowmo / 0.12, 0, 1)); } if (paused) w = 0;
  U.uTime.value += paused ? dt * 0.5 : w * 0.9 + dt * 0.1; fx.begin();
  if (playing) {
    if (G.bonus) { const b = G.bonus; b.t += w; const k = clamp(b.t / 0.34, 0, 1); b.g.position.set(0, tower.topY + H / 2 + (1 - k * k) * 5.2, 0); b.g.userData.u.uAlpha.value = clamp(b.t * 12, 0, 1); if (k >= 1) { G.bonus = null; r.score += 50; placeLayer({ x: 0, z: 0, sx: BASE, sz: BASE }, b.g, { n: r.layer + 1, perfect: true, big: true, kind: 'bonus', cut: 0, power: 1, y0: tower.topY, ax: 'x', momentum: 1 }); audio.place(r.layer, 1); haptics.play('big'); ui.callout('bonus', r.combo, [], 0); ui.hud(r); checkDanger(); G.hit = 0.09; view.punchV = 1; G.wait = 0.16; } }
    else if (G.active) moveActive(w);
    else if ((G.wait -= w) <= 0) { if (G.queue) { G.queue = 0; bonusLayer(); } else spawnActive(); }
    if (r.time > 0 && G.state === 'play') { r.time -= dt; if (r.time <= 10 && Math.ceil(r.time) !== r.tick) { r.tick = Math.ceil(r.time); if (r.tick > 0) audio.tick1(); } ui.time(Math.max(0, r.time), G.mode.time); if (r.time <= 0) endRun('time'); }
    if (r.danger && G.state === 'play') { G.heart -= dt; if (G.heart <= 0) { G.heart = 1.15; audio.heart(); ui.beat(); } }
  }
  if (pearl.on) { pearl.t += w; const s = sstep(0, 0.3, pearl.t), by = pearl.y + Math.sin(pearl.t * 3) * 0.03; pearl.mesh.position.set(pearl.x, by, pearl.z); pearl.mesh.scale.setScalar(s); fx.glow(pearl.x, by, pearl.z, 0.52 + 0.08 * Math.sin(pearl.t * 5), [1, 0.93, 0.76], 0.55 * s); fx.glow(pearl.x, by, pearl.z, 0.20, [1, 1, 1], 0.9 * s, T.BUBBLE); }
  if (G.pulse) { const p = G.pulse; p.y -= w * 14; p.s *= Math.exp(-w * 1.9); U.uPulse.value.set(p.y, p.s, 0.62, 0); if (p.s < 0.02 || p.y < -2) { G.pulse = null; U.uPulse.value.y = 0; } }
  if (record.on || record.t > 0) { const t = tower.top; record.u.uR.value.set(t.x * 0, 0, 1.5, 1.5); record.u.uY.value = record.y; if (record.t > 0) { record.t += dt; record.u.uA.value = Math.max(0, 1.6 * (1 - record.t / 0.8)); if (record.t > 0.8) { record.t = 0; record.on = false; record.mesh.visible = false; } } else record.u.uA.value = 0.75 + 0.15 * Math.sin(U.uTime.value * 2.2); }
  updateGels(w); tower.update(w); rings.update(w); updateCamera(dt);
  // 氣泡與環境粒子
  const alt = G.state === 'hero' ? 0 : Math.max(0, (view.y / H - BASE_LAYERS + 1.5) * G.mode.altScale); G.alt = damp(G.alt, alt, 3, dt); if (G.state !== 'hero') audio.setAlt(altAt(r ? r.layer : 0));
  if (Math.random() < dt * 3.2 * fx.scale) { const lo = clamp(Math.floor((view.y - view.halfH) / H), 0, tower.topIdx), i = Math.floor(lerp(lo, tower.topIdx, Math.random())), L = tower.layers[i]; if (L && (i - BASE_LAYERS) * G.mode.altScale < 195) { const x = L.x + (Math.random() - 0.5) * L.sx * 0.7, z = L.z + (Math.random() - 0.5) * L.sz * 0.7, top = () => tower.topY - 0.24; for (let q = 0; q < 3; q++) fx.add({ t: T.BUBBLE, x: x + Math.random() * 0.1, y: (i + Math.random()) * H, z, vx: 0, vy: 0.45 + Math.random() * 0.3, vz: 0, s: 0.022 + Math.random() * 0.045, c: [1, 1, 1], a: 0.75, life: 3.5, wob: 0.22, top, delay: q * 0.22 }); } }
  const lo = view.y - (view.halfH + 1.6) / COS_E, hi = view.y + (view.halfH + 1.6) / COS_E, first = clamp(Math.floor(lo / H), 0, tower.topIdx);
  tower.setWindow(first, Math.ceil((hi - lo) / H) + 2); eco.update(w, lo, hi); fx.update(w); fx.flush();
  const gc = rampColor('CORE', altAt(0)); bg.uGlowC.value.setRGB(gc[0] * 0.6 + 0.1, gc[1] * 0.8 + 0.2, gc[2] * 0.8 + 0.2); bg.update(dt, view, G.alt, save.bg === 'night' ? 1 : save.bg === 'dusk' ? 0.25 : 0);
  if (record.on && !record.t && G.state === 'play') { const sy = (record.y * COS_E - view.T) / view.halfH; ui.recordLabel(sy < 0.97 ? { x: 0.5 + (2.75 - view.cx) / view.halfW / 2, y: 0.5 - sy / 2, n: save.best } : null); }
}
function render() { renderer.clear(); renderer.render(back, camera); renderer.clearDepth(); renderer.render(scene, camera); }

/* ===== 啟動 ===== */
haptics.on = save.haptic; audio.sfxOn = save.sfx; audio.musicOn = save.music; applyLook(); if (matchMedia('(pointer:coarse)').matches) Mesher.detail = quality.guess() < 2 ? 0.6 : 0.75;
quality.mode(save.quality || 'auto'); goHero(); renderer.compile(scene, camera); renderer.compile(back, camera); view.T0 = view.y * COS_E; step(0.016); render();
document.body.classList.add('ready'); requestAnimationFrame(frame);
if (params.has('debug')) window.__eco = { G, tower, eco, view, step, render, tap, startRun, goHero, U, save, ui, thumb, quality, audio, land, renderer, fx, THREE, resize, placeCamera, endRun, pearl, enterGaze, leaveGaze, gazeSpan, snap, scene, camera, back, bg };
