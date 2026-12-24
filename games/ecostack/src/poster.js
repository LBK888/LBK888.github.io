// 整座水族箱截圖：把塔分段離屏渲染，再排成「拼版」（由下往上、由左到右）或一張連續的「長圖」
import * as THREE from '../vendor/three.module.min.js';
import { H, BASE_LAYERS, CAM_DIR, SIN_E, COS_E, zoneAt } from './config.js';
import { U, mat } from './glsl.js';
import { SPECIES_BY_ID } from './creatures.js';
import { clamp } from './util.js';

const S2 = Math.SQRT1_2, EDGE = 3 * S2 * SIN_E;   // 等角視角下，方塊前後角超出中心線的高度
const nextFrame = () => new Promise((r) => setTimeout(r, 0));

/* 長圖用的連續背景：顏色只跟高度有關，分段處不會有接縫 */
const uR = { value: new THREE.Vector3(0, 1, 3) };
let strip = null;
function stripScene() {
  if (strip) return strip;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat({
    uniforms: { uR }, depthTest: false, depthWrite: false,
    vs: 'uniform vec3 uR; out vec2 vS; void main(){ vS = vec2(position.x * uR.z, mix(uR.x, uR.y, position.y * .5 + .5)); gl_Position = vec4(position.xy, .9999, 1.); }',
    fs: /* glsl */`in vec2 vS; void main(){
      float alt = max(0., (vS.y / COS_E / H - uAltBase) * uAltScale), side = clamp(abs(vS.x) / 2.8, 0., 1.);
      vec3 c = mix(ramp(9., alt).rgb, ramp(8., alt).rgb, .28 + .50 * side * side);
      float st = smoothstep(262., 300., alt); c += st * (motes(vS + 40., 1.5, .30, .10) + motes(vS + 9., 3.1, .22, .11) * .7) * vec3(.92, .94, 1.);
      c += (texelFetch(uNoise, ivec2(gl_FragCoord.xy) & 255, 0).a - .5) / 170.;
      oC = vec4(c, 1.); }`,
  }));
  m.frustumCulled = false; strip = new THREE.Scene(); strip.add(m); return strip;
}

/* 把尚未長完的佈景與剛進場的生物補到完整大小 */
function settle(eco, lo, hi) {
  for (let i = Math.max(0, Math.floor(lo / H) - 1); i <= Math.min(eco.layers.length - 1, Math.ceil(hi / H) + 4); i++) {
    const L = eco.layers[i]; if (!L) continue;
    for (const p of L.props) if (p.g !== 1 || p.vg || p.delay > 0) { p.g = 1; p.vg = 1e-6; p.delay = 0; }
    for (const c of L.res) c.age = Math.max(c.age, 3);
  }
}

function drawPart(E, o) {
  const { renderer, camera, scene, back, tower, eco, fx, bg } = E, { xc, T, hw, hh, w, h } = o, y = T / COS_E, tx = xc * S2, tz = -xc * S2;
  camera.left = -hw; camera.right = hw; camera.top = hh; camera.bottom = -hh; camera.updateProjectionMatrix();
  camera.position.set(tx + CAM_DIR[0] * 80, y + CAM_DIR[1] * 80, tz + CAM_DIR[2] * 80); camera.up.set(0, 1, 0); camera.lookAt(tx, y, tz); camera.updateMatrixWorld();
  const lo = y - (hh + 1.6) / COS_E, hi = y + (hh + 1.6) / COS_E; settle(eco, lo, hi);
  tower.setWindow(clamp(Math.floor(lo / H), 0, tower.topIdx), Math.ceil((hi - lo) / H) + 2); fx.begin(); eco.update(0, lo, hi); fx.flush();
  if (o.strip) uR.value.set(T - hh, T + hh, hw); else bg.update(0, { halfW: hw, halfH: hh, T, T0: o.T0, tx, ty: y, tz }, o.alt, E.night);
  const px = new Uint8Array(w * h * 4);
  for (const samples of [4, 0]) { // 記憶體不足的裝置：改用無多重取樣再試一次
    const rt = new THREE.WebGLRenderTarget(w, h, { samples }); renderer.setRenderTarget(rt); renderer.clear(); renderer.render(o.strip ? stripScene() : back, camera); renderer.clearDepth(); renderer.render(scene, camera);
    renderer.readRenderTargetPixels(rt, 0, 0, w, h, px); renderer.setRenderTarget(null); rt.dispose();
    let sum = 0; for (let k = 0; k < px.length; k += 4 * 997) sum += px[k] + px[k + 1] + px[k + 2]; if (sum > 0) break;
  }
  const img = new ImageData(w, h), d = img.data; for (let r = 0; r < h; r++) d.set(px.subarray((h - 1 - r) * w * 4, (h - r) * w * 4), r * w * 4); for (let k = 3; k < d.length; k += 4) d[k] = 255;
  return img;
}

export function plan(tower) {
  let a = 9, b = -9; for (const l of tower.layers) { const c = (l.x - l.z) * S2, q = (l.sx + l.sz) / 2 * S2; a = Math.min(a, c - q); b = Math.max(b, c + q); }
  const lo = -EDGE / 2 - 1.15, hi = tower.topY * COS_E + EDGE / 2 + 0.75, Ht = hi - lo, W = Math.max(5.7, b - a + 1.3);
  return { xc: (a + b) / 2, lo, hi, Ht, W, n: clamp(Math.round(Math.sqrt(Ht * 0.62 / W)), 1, 7) };
}

export async function shoot(E, mode, info, onStep = () => {}) {
  const { tower, eco, renderer } = E, P = plan(tower), long = mode === 'long', max = Math.min(4096, renderer.capabilities.maxTextureSize), keep = eco.maxCre; eco.maxCre = 600;
  try { await Promise.all([document.fonts.load('40px Huninn', '疊海')]); } catch (e) { /* 用系統字型 */ }
  try {
    const cv = document.createElement('canvas'), g = cv.getContext('2d'); let u, top, panels = [];
    if (long) {
      const s = Math.min(150, 1080 / P.W, 15200 / P.Ht, Math.sqrt(13.5e6 / (P.W * P.Ht))), w = Math.round(P.W * s), h = Math.round(P.Ht * s); u = w / 760; top = Math.round(212 * u); cv.width = w; cv.height = h + top + Math.round(74 * u);
      const k = Math.ceil(h / 1100); for (let i = 0; i < k; i++) { const y0 = Math.round(h * i / k), y1 = Math.round(h * (i + 1) / k); panels.push({ x: 0, y: top + y0, w, h: y1 - y0, T: P.hi - (y0 + y1) / 2 / s, hw: P.W / 2, hh: (y1 - y0) / 2 / s, strip: true }); }
    } else {
      const n = P.n, ph = P.Ht / n, pw = n === 1 ? Math.max(P.W, P.Ht * 0.62) : P.W, s = Math.min(140, 2100 / (n * pw), max / ph, Math.sqrt(2.6e6 / (pw * ph))), w = Math.round(pw * s), h = Math.round(ph * s);
      const inner = n * w; u = inner / 1080; const m = Math.round(40 * u), gap = Math.round(18 * u); u = (inner + gap * (n - 1)) / 1000; top = Math.round(236 * u); cv.width = inner + gap * (n - 1) + m * 2; cv.height = top + h + Math.round((n > 1 ? 150 : 104) * u);
      for (let i = 0; i < n; i++) panels.push({ x: m + i * (w + gap), y: top, w, h, T: P.lo + (i + 0.5) * ph, hw: pw / 2, hh: ph / 2, r: 26 * u, i });
      for (const p of panels) { p.T0 = panels[0].T; p.alt = Math.max(0, (p.T / COS_E / H - BASE_LAYERS + 1.5) * info.altScale); }
    }
    g.fillStyle = '#fbf8f2'; g.fillRect(0, 0, cv.width, cv.height);
    for (let i = 0; i < panels.length; i++) {
      onStep(i + 1, panels.length); await nextFrame(); const p = panels[i], img = drawPart(E, { ...p, xc: P.xc });
      if (p.r) { const t = document.createElement('canvas'); t.width = p.w; t.height = p.h; t.getContext('2d').putImageData(img, 0, 0); g.save(); g.beginPath(); g.moveTo(p.x + p.r, p.y); g.arcTo(p.x + p.w, p.y, p.x + p.w, p.y + p.h, p.r); g.arcTo(p.x + p.w, p.y + p.h, p.x, p.y + p.h, p.r); g.arcTo(p.x, p.y + p.h, p.x, p.y, p.r); g.arcTo(p.x, p.y, p.x + p.w, p.y, p.r); g.closePath(); g.clip(); g.drawImage(t, p.x, p.y); g.restore(); t.width = t.height = 0; } else g.putImageData(img, p.x, p.y);
    }
    letter(g, cv, u, top, long, panels, info);
    const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.92)), size = [cv.width, cv.height]; cv.width = cv.height = 0; if (!blob) throw new Error('blob');
    return { blob, size, panels: panels.length };
  } finally { eco.maxCre = keep; }
}

/* 標題列、圖說與頁尾 */
function letter(g, cv, u, top, long, panels, r) {
  const F = (n) => { g.font = `${Math.round(n * u)}px Huninn, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif`; }, W = cv.width, m = Math.round((long ? 34 : 40) * u), ink = '#17344a', ink2 = '#54707f'; g.textBaseline = 'alphabetic';
  const T = (t, x, y, n, c, al = 'left') => { F(n); g.fillStyle = c; g.textAlign = al; g.fillText(t, x, y); return g.measureText(t).width; };
  const y1 = Math.round((long ? 102 : 118) * u), big = long ? 88 : 104, uw = T(r.unit, W - m, y1, big * 0.36, ink, 'right'); T(String(r.value), W - m - uw - 8 * u, y1, big, ink, 'right');
  T('疊海', m, y1, long ? 66 : 78, ink); T('EcoStack', m + 3 * u, y1 + 36 * u, 25, ink2);
  const line = [r.sub, `居民 ${r.met.length} 種`, r.date].filter(Boolean).join('　'); T(line, W - m, y1 + 40 * u, 25, ink2, 'right');
  g.fillStyle = '#d3a066'; g.fillRect(long ? 0 : m, top - Math.round((long ? 6 : 26) * u), long ? W : W - m * 2, Math.max(2, Math.round(5 * u)));
  if (!long && panels.length > 1) for (const p of panels) { const a = Math.max(1, Math.floor((p.T - p.hh) / COS_E / H) - BASE_LAYERS + 2), b = Math.min(r.layer, Math.floor((p.T + p.hh) / COS_E / H) - BASE_LAYERS + 1); if (b >= a) T(`${a}–${b} 層`, p.x + p.w / 2, p.y + p.h + 38 * u, 26, ink2, 'center'); }
  const rare = r.met.map((i) => SPECIES_BY_ID[i]).filter((s) => s.r >= 3).sort((a, b) => b.r - a.r), y2 = cv.height - Math.round((long ? 27 : 38) * u), site = 'lbk888.github.io/games/ecostack', sw = T(site, W - m, y2, long ? 19 : 23, ink2, 'right');
  if (rare.length) { const n = long ? 21 : 25; F(n); const room = W - m * 2 - sw - 30 * u; let q = rare.length, t; do { t = `稀有居民：${rare.slice(0, q).map((s) => s.name).join('、')}${q < rare.length ? '…' : ''}`; } while (g.measureText(t).width > room && --q > 0); if (q > 0) T(t, m, y2, n, ink); } else T(zoneAt(r.alt).name, m, y2, long ? 21 : 25, ink);
}
