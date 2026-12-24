// Interactive animation by Andrew Gift Watts. Model and canvas renderer adapted from
// https://github.com/AGW23rd/somite-clock/blob/37a7af4880b8cf2098d8dd6c641a0a4e6691af86/web/somite-clock/index.html
(() => {
'use strict';
// ---- the model: noisy phase oscillators on a moving tissue ----
// Units are micrometres and minutes. Columns are fixed to the tissue; the tail tip moves away from them.
const TAU = Math.PI * 2;
const M = {
  dx: 9, rows: 16, mid0: 7, mid1: 8,   // cell width; rows 7 and 8 become notochord
  v: 1.13, shrink: 0.79,               // axis extension and PSM shortening (Liao 2016, wild type)
  L0: 820, tEnd: 930,                  // starting PSM length and run length, chosen so wild type makes 34 segments
  tailPeriod: 30,                      // tailbud period (Uriu 2021)
  kappa: 0.07, noise: 0.002,           // per minute; coupling and the range for noise from Uriu 2021
  bud: 100, tip: 70, steep: -1.5, dt: 0.5,
  slow: { wt: 0.52, dam: 0.65 },       // how much the clock slows by the front: sets the wavelength
  okAt: 0.75                           // coherence a segment needs to count as whole
};
class Embryo {
  constructor(o = {}) {
    this.type = o.type || 'wt'; this.dapt = !!o.dapt; this.t = 0;
    this.rnd = o.rnd || Math.random;
    this.X0 = M.L0 + 40; this.cols = Math.ceil((this.X0 + M.v * M.tEnd) / M.dx) + 2;
    const n = this.cols * M.rows;
    this.th = new Float64Array(n); this.nx = new Float64Array(n);
    this.st = new Uint8Array(n);       // 0 not born, 1 ticking, 2 frozen, 3 notochord
    this.ref = new Float64Array(this.cols * 2); this.rs = new Uint8Array(this.cols * 2); this.rn = new Float64Array(this.cols * 2);
    this.segs = []; this.edge = null; this.edgeN = null; this.scan = 0;
    this.warm();
    if (o.scrambled) for (let i = 0; i < n; i++) if (this.st[i] === 1) this.th[i] = this.rnd() * TAU;
  }
  tipX() { return this.X0 + M.v * this.t; }
  len() { return M.L0 - M.shrink * this.t; }
  x(c, r) { return (c + (r & 1 ? 0.5 : 0)) * M.dx; }
  omega(d, L) {
    const u = Math.min(1, Math.max(0, d / L));
    return TAU / M.tailPeriod * (1 - M.slow[this.type] * (Math.exp(M.steep * u) - 1) / (Math.exp(M.steep) - 1));
  }
  inside(d, r) {
    if (d < 0) return false;
    if (d >= M.tip) return true;
    const h = Math.sqrt(1 - ((M.tip - d) / M.tip) ** 2) * M.rows / 2;
    return Math.abs(r - (M.rows - 1) / 2) <= h;
  }
  gauss() { return Math.sqrt(-2 * Math.log(1 - this.rnd())) * Math.cos(TAU * this.rnd()); }
  // Start from the steady wave pattern the noise-free clock settles into at the starting length.
  warm() {
    const L = M.L0, tip = this.X0;
    let phi = 0; const N = this.ref.length;
    for (let i = N - 1; i >= 0; i--) {
      const d = tip - i * M.dx / 2;
      if (d < 0) continue;
      phi -= (this.omega(0, L) - this.omega(d, L)) * (M.dx / 2) / M.v;
      this.ref[i] = phi; this.rs[i] = d > L ? 2 : 1;
    }
    for (let c = 0; c < this.cols; c++) for (let r = 0; r < M.rows; r++) {
      const k = c * M.rows + r, d = tip - this.x(c, r);
      if (!this.inside(d, r)) continue;
      this.th[k] = this.ref[c * 2 + (r & 1)] + 0.25 * this.gauss();
      this.st[k] = d > L ? 2 : 1;
      if ((r === M.mid0 || r === M.mid1) && d > M.bud) this.st[k] = 3;
    }
  }
  step() {
    const dt = M.dt, tip = this.tipX(), L = this.len(), R = M.rows, th = this.th, st = this.st;
    const kap = this.dapt ? 0 : M.kappa, sd = Math.sqrt(2 * M.noise * dt);
    const c0 = Math.max(0, Math.floor((tip - L) / M.dx) - 2), c1 = Math.min(this.cols - 1, Math.ceil(tip / M.dx));
    for (let c = c0; c <= c1; c++) {
      const col = c * R;
      for (let r = 0; r < R; r++) {
        const k = col + r; if (st[k] > 1) { this.nx[k] = th[k]; continue; }
        const d = tip - this.x(c, r); if (!this.inside(d, r)) continue;
        const s = r & 1 ? 0 : -1; let sum = 0, cnt = 0, born = 0;
        for (let q = 0; q < 6; q++) {
          const rr = q < 2 ? r : q < 4 ? r - 1 : r + 1, cc = q === 0 ? c - 1 : q === 1 ? c + 1 : c + s + (q & 1);
          if (rr < 0 || rr >= R || cc < 0 || cc >= this.cols) continue;
          const j = cc * R + rr; if (st[j] !== 1) continue;
          if (st[k] === 0) { if (this.rnd() * ++cnt < 1) born = th[j]; } // a new cell copies one neighbour, like a daughter cell
          else { sum += Math.sin(th[j] - th[k]); cnt++; }
        }
        if (st[k] === 0) { if (cnt) { this.nx[k] = born; st[k] = 4; } continue; }
        this.nx[k] = th[k] + dt * (this.omega(d, L) + (cnt ? kap * sum / cnt : 0)) + sd * this.gauss();
      }
    }
    for (let c = c0; c <= c1; c++) for (let r = 0; r < R; r++) {
      const k = c * R + r; if (st[k] === 4) st[k] = 1; if (st[k] !== 1) continue;
      th[k] = this.nx[k]; const d = tip - this.x(c, r);
      if ((r === M.mid0 || r === M.mid1) && d > M.bud) st[k] = 3; else if (d > L) st[k] = 2;
    }
    // the noise-free companion: says where each segment is due
    const ref = this.ref, rs = this.rs;
    for (let i = Math.max(2, c0 * 2); i < ref.length - 2; i++) {
      const d = tip - i * M.dx / 2; if (rs[i] === 2) { this.rn[i] = ref[i]; continue; }
      if (d < 0) break;
      if (!rs[i]) { rs[i] = 1; this.rn[i] = ref[i - 1]; continue; }
      let s = 0, w = 0;
      for (const [j, q] of [[i - 1, 2], [i + 1, 2], [i - 2, 1], [i + 2, 1]]) if (rs[j] === 1) { s += q * Math.sin(ref[j] - ref[i]); w += q; }
      this.rn[i] = ref[i] + dt * (this.omega(d, L) + (w ? M.kappa * s / w : 0));
    }
    for (let i = Math.max(2, c0 * 2); i < ref.length - 2; i++) if (rs[i]) { ref[i] = this.rn[i]; if (rs[i] === 1 && tip - i * M.dx / 2 > L) rs[i] = 2; }
    this.t += dt;
    return this.collect();
  }
  // Reads the phase arriving at the front; every full turn closes a segment.
  collect() {
    const f = (this.tipX() - this.len()) / (M.dx / 2), i = Math.floor(f); // front position
    const p = this.ref[i] + (this.ref[i + 1] - this.ref[i]) * (f - i), n = Math.floor(p / TAU);
    if (this.edgeN === null) { this.edgeN = n; this.edge = null; this.pStart = p; return null; }
    if (n <= this.edgeN) return null;
    this.edgeN = n; const X = f * M.dx / 2;
    if (this.edge === null) { this.edge = X; this.t0 = this.t; return null; }
    const s = { n: this.segs.length + 1, a: this.edge, b: X, t: this.t, z: this.coherence(this.edge, X) };
    s.ok = s.z >= M.okAt; this.edge = X; this.segs.push(s); return s;
  }
  coherence(a, b) {
    let x = 0, y = 0, n = 0;
    for (let c = Math.floor(a / M.dx) - 1; c <= b / M.dx; c++) for (let r = 0; r < M.rows; r++) {
      if (r === M.mid0 || r === M.mid1 || c < 0) continue;
      const X = this.x(c, r); if (X < a || X >= b) continue;
      const e = this.th[c * M.rows + r] - this.ref[c * 2 + (r & 1)]; x += Math.cos(e); y += Math.sin(e); n++;
    }
    return n ? Math.hypot(x, y) / n : 0;
  }
  poke(X, r0, rad = 30) {
    let hit = 0;
    for (let c = 0; c < this.cols; c++) for (let r = 0; r < M.rows; r++) {
      const k = c * M.rows + r; if (this.st[k] !== 1) continue;
      if (Math.hypot(this.x(c, r) - X, (r - r0) * M.dx * 0.87) < rad) { this.th[k] = this.rnd() * TAU; hit++; }
    }
    return hit;
  }
  done() { return this.t >= M.tEnd; }
}
// ---- end of model ----
const root = document.documentElement;
const L = (en, zh) => root.dataset.lang === 'zh' ? zh : en;
const cv = document.getElementById('clock-tissue');
const g = cv.getContext('2d');
const RATE = 15.5; // simulated minutes per second
let em, W = 0, H = 0, sx = 1, sy = 1, y0 = 0;

// ---- cell shapes: a staggered lattice with nudged corners, so edges stay shared ----
let poly;
const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s) - 0.5; };
function shapes() {
  poly = new Float32Array(em.cols * M.rows * 12);
  const V = [[0, -2], [1, -1], [1, 1], [0, 2], [-1, 1], [-1, -1]]; // half-widths, thirds of a row
  for (let c = 0; c < em.cols; c++) for (let r = 0; r < M.rows; r++) {
    const hx = c * 2 + (r & 1), hy = r * 3; let p = (c * M.rows + r) * 12;
    for (const [a, b] of V) { const i = hx + a, j = hy + b; poly[p++] = (i + hash(i, j) * 0.95) * M.dx / 2; poly[p++] = (j + hash(j + 9, i) * 1.1) / 3; }
  }
}
const mix = (a, b, t) => 'rgb(' + a.map((v, i) => Math.round(v + (b[i] - v) * t)) + ')', N = 20;
const lut = (a, b) => Array.from({ length: N }, (_, i) => mix(a, b, i / (N - 1)));
const LIVE = lut([232, 230, 226], [62, 48, 138]), DONE = lut([226, 223, 234], [150, 141, 196]), BAD = lut([240, 218, 216], [196, 88, 96]);

// ---- the tissue ----
function size() {
  const q = Math.min(devicePixelRatio || 1, 2.5); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * q; cv.height = H * q; g.setTransform(q, 0, 0, q, 0, 0);
  sx = (W - 26) / (W > 700 ? 1090 : 940); sy = Math.min((H - 84) / 17.5, 13.5); y0 = (H - sy * (M.rows - 1)) / 2 + 6; draw();
}
const px = X => W - 26 - (em.tipX() - X) * sx, bend = x => { const u = Math.max(0, x / W - 0.45); return -u * u * H * 0.16; };
function path(k, from, to) {
  const p = k * 12;
  for (let i = from; i <= to; i++) { const j = p + (i % 6) * 2, x = px(poly[j]), y = y0 + poly[j + 1] * sy + bend(x); i === from ? g.moveTo(x, y) : g.lineTo(x, y); }
}
function draw() {
  if (!em || !W) return;
  g.clearRect(0, 0, W, H); const tip = em.tipX(), c0 = Math.max(0, Math.floor((tip - (W + 10) / sx) / M.dx)), c1 = Math.min(em.cols - 1, Math.ceil(tip / M.dx));
  const B = [LIVE, DONE, BAD].map(() => Array.from({ length: N }, () => [])), noto = [], edges = [], segAt = X => { for (let i = em.segs.length - 1; i >= 0; i--) if (X >= em.segs[i].a) return X < em.segs[i].b ? em.segs[i] : null; return null; };

  for (let c = c0; c <= c1; c++) for (let r = 0; r < M.rows; r++) {
    const k = c * M.rows + r, s = em.st[k]; if (!s) continue; if (s === 3) { noto.push(k); continue; }
    const seg = s === 2 ? segAt(em.x(c, r)) : null, t = (1 + Math.cos(em.th[k])) / 2;
    B[s === 1 ? 0 : seg && !seg.ok ? 2 : 1][Math.min(N - 1, Math.floor(t * t * (3 - 2 * t) * N))].push(k);
    if (s === 2) for (const [n, f] of [[1, 1], [5, 2], [4, 3]]) { // right, lower right, lower left
      const q = r & 1 ? 0 : -1, cc = n === 1 ? c + 1 : n === 5 ? c + q + 1 : c + q, rr = n === 1 ? r : r + 1; if (rr >= M.rows || cc < 0 || cc >= em.cols) continue;
      const j = cc * M.rows + rr; if (em.st[j] !== 2) continue;
      const a = ((em.th[k] % TAU) + TAU) % TAU, d = Math.atan2(Math.sin(em.th[j] - em.th[k]), Math.cos(em.th[j] - em.th[k])); if (a + d < 0 || a + d >= TAU) edges.push([k, f]);
    }
  }
  g.lineJoin = 'round'; g.strokeStyle = '#f7f7f6'; g.lineWidth = W > 700 ? 1.4 : 0.7;
  [LIVE, DONE, BAD].forEach((pal, q) => B[q].forEach((ks, i) => { if (!ks.length) return; g.beginPath(); for (const k of ks) { path(k, 0, 5); g.closePath(); } g.fillStyle = pal[i]; g.fill(); g.stroke(); }));
  g.beginPath(); for (const k of noto) { path(k, 0, 5); g.closePath(); } g.fillStyle = '#d8cfc2'; g.fill(); g.stroke();
  g.beginPath(); for (const [k, f] of edges) path(k, f, f + 1); g.strokeStyle = '#2a2356'; g.lineCap = 'round'; g.lineWidth = W > 700 ? 3 : 2; g.stroke();
  // labels, placed on the thing they name
  const f = px(tip - em.len()), top = y0 - sy * 1.2, bot = y0 + sy * (M.rows + 0.3); g.font = '600 14px ' + getComputedStyle(document.body).fontFamily; g.fillStyle = '#a81f2e'; g.strokeStyle = '#a81f2e'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(f, top - 8); g.lineTo(f, bot + 2); g.stroke(); g.textAlign = 'center'; g.fillText(L('Segments form here', '體節在此形成'), Math.max(90, Math.min(f, W - 90)), top - 14);
  g.fillStyle = '#2a2356'; g.textAlign = 'right'; g.fillText(L('Tailbud', '尾芽'), W - 14, bot + bend(W) + 16);
  if (W - f > 300) { g.textAlign = 'center'; g.fillText(L('← waves travel this way', '← 波往這個方向'), (f + W) / 2, bot + 16); }
  if (f > 110) { g.textAlign = 'left'; g.fillText(L('Somites', '體節'), 14, bot + 16); }
  if (em.dapt) { g.fillStyle = 'rgba(168,31,46,.09)'; g.fillRect(0, 0, W, H); }
}

// ---- homepage controls ----
const play = document.getElementById('clock-play');
const dapt = document.getElementById('clock-dapt');
const map = document.querySelector('.clock-map');
const total = document.getElementById('clock-total');
const broken = document.getElementById('clock-broken');
const folder = cv.closest('.folder');
let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
let visible = false, last = 0, acc = 0, frameId = 0;

function counts() {
  total.textContent = em.segs.length;
  broken.textContent = em.segs.filter(s => !s.ok).length;
  for (let i = 0; i < map.children.length; i++) {
    const seg = em.segs[i];
    map.children[i].className = !seg ? '' : seg.ok ? 'whole' : 'broken';
  }
}

function controls() {
  cv.setAttribute('aria-label', L('Simulated waves travel from the tailbud to the red line, where somites form.',
    '模擬動畫中的波從尾芽往前傳，到達紅線時形成體節。'));
  dapt.textContent = em.dapt ? L('Wash out DAPT', '洗去 DAPT') : L('Add DAPT', '加入 DAPT');
  dapt.disabled = em.done();
  play.textContent = em.done() ? L('Replay', '重播') : playing ? L('Pause', '暫停') : L('Play', '播放');
  draw();
}

function schedule() {
  cancelAnimationFrame(frameId);
  last = 0;
  if (visible && playing && !em.done()) frameId = requestAnimationFrame(frame);
}

function frame(now) {
  acc += Math.min(0.1, (now - (last || now)) / 1000) * RATE;
  last = now;
  if (acc >= M.dt) {
    while (acc >= M.dt && !em.done()) {
      acc -= M.dt;
      if (em.step()) counts();
    }
    if (em.done()) return controls();
    draw();
  }
  frameId = requestAnimationFrame(frame);
}

function reset(start = 0) {
  em = new Embryo();
  if (!poly) shapes();
  while (em.t < start) em.step();
  acc = 0;
  counts();
  controls();
  schedule();
}

play.onclick = () => {
  if (em.done()) return reset();
  playing = !playing;
  controls();
  schedule();
};
dapt.onclick = () => {
  em.dapt = !em.dapt;
  controls();
};
document.getElementById('clock-reset').onclick = () => reset();

function disturb(e) {
  if (em.done()) return;
  const b = cv.getBoundingClientRect();
  const x = e.clientX - b.left, y = e.clientY - b.top;
  if (em.poke(em.tipX() - (W - 26 - x) / sx, (y - y0 - bend(x)) / sy, 34)) draw();
}
cv.onpointerdown = e => {
  cv.setPointerCapture(e.pointerId);
  disturb(e);
};
cv.onpointermove = e => { if (cv.hasPointerCapture(e.pointerId)) disturb(e); };

for (let i = 0; i < 34; i++) map.append(document.createElement('i'));
reset(190); // Begin with both travelling waves and formed somites in view.
new ResizeObserver(size).observe(cv);
new ResizeObserver(([entry]) => {
  const height = entry.contentRect.height;
  folder.style.setProperty('--clock-height', height + 'px');
  fitFolder();
}).observe(folder);
new MutationObserver(controls).observe(root, { attributes: true, attributeFilter: ['data-lang'] });
document.fonts.ready.then(draw);

// A sticky folder remains in the viewport even when the next folder covers it.
function checkVisibility() {
  const rect = cv.getBoundingClientRect();
  const showing = rect.bottom > 0 && rect.top < innerHeight &&
    folder.nextElementSibling.getBoundingClientRect().top > rect.top;
  if (visible !== showing) {
    visible = showing;
    schedule();
  }
}
addEventListener('scroll', checkVisibility, { passive: true });
function fitFolder() {
  const min = parseFloat(getComputedStyle(folder).minHeight);
  folder.classList.toggle('is-tall', min > 0 && folder.offsetHeight > Math.ceil(min));
  checkVisibility();
}
addEventListener('resize', fitFolder);
checkVisibility();
})();
