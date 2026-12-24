// 以程式產生可無縫重複的雜訊與焦散貼圖
import * as THREE from '../vendor/three.module.min.js';
import { Rng } from './util.js';

const N = 256;
function valueNoise(rng, cells) {
  const g = new Float32Array(cells * cells); for (let i = 0; i < g.length; i++) g[i] = rng.next();
  return (x, y) => {
    const fx = x / N * cells, fy = y / N * cells;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    let tx = fx - ix, ty = fy - iy; tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
    const a = g[(iy % cells) * cells + ix % cells], b = g[(iy % cells) * cells + (ix + 1) % cells];
    const c = g[((iy + 1) % cells) * cells + ix % cells], d = g[((iy + 1) % cells) * cells + (ix + 1) % cells];
    return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
  };
}
function fbm(rng, base, oct) {
  const f = []; for (let o = 0; o < oct; o++) f.push(valueNoise(rng, base << o));
  return (x, y) => { let s = 0, a = 0.5, t = 0; for (const q of f) { s += q(x, y) * a; t += a; a *= 0.5; } return s / t; };
}
function stretch(a) {
  let lo = 1e9, hi = -1e9; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let i = 0; i < a.length; i++) a[i] = (a[i] - lo) / (hi - lo);
}

export function makeNoiseTexture(seed = 7) {
  const rng = new Rng(seed);
  const fA = fbm(rng, 4, 5), fB = fbm(rng, 8, 4), fC = fbm(rng, 16, 2);
  const A = new Float32Array(N * N), B = new Float32Array(N * N), D = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x; A[i] = fA(x, y); B[i] = fB(x, y); D[i] = fC(x, y); }
  stretch(A); stretch(B); stretch(D);
  const data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    data[i * 4] = A[i] * 255; data[i * 4 + 1] = B[i] * 255; data[i * 4 + 2] = D[i] * 255; data[i * 4 + 3] = rng.next() * 255;
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

// 焦散：可重複 Worley 網狀紋
export function makeCausticTexture(seed = 11) {
  const rng = new Rng(seed), S = 128, cells = 6;
  const px = [], py = [];
  for (let i = 0; i < cells * cells; i++) { px.push((i % cells + rng.r(0.1, 0.9)) / cells); py.push((Math.floor(i / cells) + rng.r(0.1, 0.9)) / cells); }
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S; let d1 = 9, d2 = 9;
    for (let k = 0; k < px.length; k++) {
      let dx = Math.abs(px[k] - u), dy = Math.abs(py[k] - v); if (dx > 0.5) dx = 1 - dx; if (dy > 0.5) dy = 1 - dy;
      const d = Math.sqrt(dx * dx + dy * dy); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    const e = Math.max(0, 1 - (d2 - d1) * cells * 1.5);
    const i = (y * S + x) * 4; data[i] = Math.pow(e, 2.2) * 255; data[i + 1] = data[i + 2] = data[i]; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}
