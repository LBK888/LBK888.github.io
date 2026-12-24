// 以海拔為索引的色彩／參數表。所有著色器都取樣同一張貼圖，
// 因此不論一層切在哪裡，相鄰層的顏色、光線與霧都會無縫銜接。
import * as THREE from '../vendor/three.module.min.js';
import { hex, clamp } from './util.js';

export const RAMP_W = 512, RAMP_H = 16, ALT_MAX = 400;
export const ROW = { EDGE: 0, CORE: 1, LIGHT: 2, SHADE: 3, RTOP: 4, RSIDE: 5, PA: 6, PB: 7, BGT: 8, BGB: 9, SURF: 10, GEL: 11, SAND: 12 };

const C = {
  // 水體邊緣／中央
  EDGE: [[0,'#040a20'],[18,'#061130'],[34,'#0a2450'],[42,'#0d4672'],[55,'#1173a0'],[80,'#1488b4'],[110,'#1a9fce'],[140,'#2ab2d8'],[165,'#45c2d8'],[190,'#6fd3dd'],[199,'#86d3e6'],[206,'#86c4ec'],[240,'#6aace6'],[262,'#8794e2'],[280,'#4a4aa6'],[298,'#1a1a5c'],[322,'#080a26'],[400,'#03040f']],
  CORE: [[0,'#0d2f63'],[18,'#103d80'],[34,'#145a9c'],[42,'#1c84ae'],[55,'#2aa9c4'],[80,'#3fc4d4'],[110,'#62d8e8'],[140,'#92eaf0'],[165,'#b9f2ec'],[190,'#d8f8f0'],[199,'#e6fbf8'],[206,'#dff1fb'],[240,'#cfe6fa'],[262,'#ffd2c2'],[280,'#c98bc6'],[298,'#50408f'],[322,'#1f1c52'],[400,'#120f32']],
  // 主光（乘在材質上）／暗部
  LIGHT: [[0,'#9cc4ff'],[20,'#a4d0ff'],[38,'#c2e6f8'],[52,'#eefaf4'],[90,'#fffdf4'],[150,'#fffcf0'],[200,'#fffaf0'],[245,'#fff4e6'],[265,'#ffd9c4'],[285,'#c9a8ea'],[310,'#a9a6ea'],[400,'#a0a0e0']],
  SHADE: [[0,'#263a78'],[20,'#2c4688'],[38,'#3c6494'],[52,'#6c94ac'],[90,'#5f9ab0'],[150,'#7ba9b4'],[200,'#8fb2c8'],[245,'#8fa2cc'],[265,'#8a78b4'],[285,'#4c4488'],[310,'#2c2a5c'],[400,'#22204c']],
  // 岩石頂面／側面
  RTOP: [[0,'#46608a'],[20,'#4f6e96'],[38,'#6c8ea6'],[50,'#c2b6ae'],[90,'#c4c0a6'],[125,'#a6b8a0'],[148,'#c2b48e'],[165,'#d6b88c'],[198,'#dcc096'],[206,'#a8c48a'],[255,'#a2b888'],[285,'#8a82a8'],[310,'#7a749c'],[400,'#6c6690']],
  RSIDE: [[0,'#2a3a66'],[20,'#33486f'],[38,'#4a6684'],[50,'#8e8794'],[90,'#93978c'],[125,'#7f8c80'],[148,'#a08c6c'],[165,'#b4946a'],[198,'#b89a72'],[206,'#a08a72'],[255,'#94806c'],[285,'#5c5482'],[310,'#4a4470'],[400,'#403a64']],
  SURF: [[0,'#4f9fe0'],[34,'#5cb4e6'],[50,'#6fd4e6'],[110,'#8ce8f2'],[165,'#b2f2f0'],[205,'#e8f8ff'],[262,'#ffe2d8'],[290,'#a9a0ee'],[400,'#8f8ae8']],
  GEL: [[0,'#3a6fe0'],[20,'#4a7cf0'],[38,'#3f9fe8'],[50,'#ff8fa6'],[70,'#ff9f8c'],[92,'#f7b17a'],[104,'#35bfe0'],[128,'#4accd8'],[148,'#5fd6c0'],[165,'#f2a45c'],[196,'#ee8a66'],[206,'#8fc4ff'],[240,'#a8b8ff'],[264,'#ffb09a'],[285,'#a885f0'],[310,'#7a6cf0'],[355,'#c070e8'],[400,'#6c8cff']],
  SAND: [[0,'#6f8cb8'],[34,'#94b4c8'],[50,'#f2e8d2'],[90,'#e6e6c8'],[148,'#ecd9ac'],[198,'#f0dcb0'],[206,'#b6d088'],[285,'#a79cc8'],[400,'#8f88bc']],
};
// 依相機海拔演化的背景（上／下）
export const BACKDROPS = {
  natural: {
    BGT: [[0,'#061226'],[26,'#0b2140'],[40,'#3d86b4'],[56,'#8cc4e2'],[85,'#a6d6ee'],[130,'#7cc2ee'],[175,'#66aeea'],[205,'#5b95de'],[235,'#5672c8'],[262,'#4450a4'],[282,'#20235e'],[300,'#0b0d30'],[330,'#04050f'],[400,'#010106']],
    BGB: [[0,'#0c2a4a'],[26,'#1a4a72'],[40,'#a9d6e6'],[56,'#eaf3ee'],[85,'#f2f8f6'],[130,'#dff3fb'],[175,'#fdf0dc'],[205,'#ffe0c0'],[235,'#ffc0a0'],[262,'#f09a9c'],[282,'#7a4c94'],[300,'#2c2060'],[330,'#0e0c28'],[400,'#05050f']],
  },
  night: {
    BGT: [[0,'#030817'],[40,'#07142e'],[90,'#0b1c42'],[160,'#0c1a46'],[230,'#0a1238'],[300,'#050720'],[400,'#010106']],
    BGB: [[0,'#081c38'],[40,'#123a5e'],[90,'#1c5478'],[160,'#2c4a84'],[230,'#2c2c6c'],[300,'#181444'],[400,'#05050f']],
  },
  dusk: {
    BGT: [[0,'#140c2c'],[34,'#4a2c66'],[60,'#8a5a9c'],[110,'#b07ab0'],[180,'#7c6cb8'],[250,'#3c3a80'],[300,'#0d0c30'],[400,'#010106']],
    BGB: [[0,'#3a1c48'],[34,'#c87c8a'],[60,'#ffc4a4'],[110,'#ffdcb8'],[180,'#ffb8a0'],[250,'#c0708c'],[300,'#2c2060'],[400,'#05050f']],
  },
};
// 參數列：[海拔, r, g, b, a]
const P = {
  // 光束、焦散、霧濃度、岩壁量
  PA: [[0,.10,.16,.62,.95],[18,.16,.18,.58,.8],[34,.3,.3,.5,.7],[50,.55,.7,.36,.42],[90,.8,.85,.3,.2],[115,1,.9,.27,.06],[150,.9,1,.22,.04],[190,.55,.9,.16,.1],[200,.2,.35,.14,0],[260,.1,.05,.18,0],[300,0,0,.3,0],[400,0,0,.34,0]],
  // 發光浮游、泡泡光點、雲量、星量
  PB: [[0,1,.1,0,0],[34,.8,.25,0,0],[50,.15,.6,0,0],[110,0,.7,0,0],[190,0,.5,0,0],[198,0,.2,.2,0],[206,0,0,1,0],[262,0,0,.9,.15],[285,.1,0,.4,.7],[305,.2,0,0,1],[400,.3,0,0,1]],
};

function sampleStops(stops, alt, out) {
  let i = 0; while (i < stops.length - 1 && alt > stops[i + 1][0]) i++;
  const a = stops[i], b = stops[Math.min(i + 1, stops.length - 1)];
  const t = a === b ? 0 : clamp((alt - a[0]) / (b[0] - a[0]), 0, 1);
  const ca = typeof a[1] === 'string' ? hex(a[1]) : a.slice(1);
  const cb = typeof b[1] === 'string' ? hex(b[1]) : b.slice(1);
  for (let k = 0; k < ca.length; k++) out[k] = ca[k] + (cb[k] - ca[k]) * t;
  return out;
}

const data = new Uint8Array(RAMP_W * RAMP_H * 4).fill(255);
export const rampTex = new THREE.DataTexture(data, RAMP_W, RAMP_H, THREE.RGBAFormat);
rampTex.magFilter = rampTex.minFilter = THREE.LinearFilter;

function bakeRow(row, stops) {
  const o = [0, 0, 0, 1];
  for (let x = 0; x < RAMP_W; x++) {
    sampleStops(stops, x / (RAMP_W - 1) * ALT_MAX, o);
    const k = (row * RAMP_W + x) * 4;
    for (let c = 0; c < 4; c++) data[k + c] = Math.round(clamp(o[c], 0, 1) * 255);
  }
}
for (const k in C) bakeRow(ROW[k], C[k]);
for (const k in P) bakeRow(ROW[k], P[k]);

let bg = BACKDROPS.natural;
export function setBackdrop(id) {
  bg = BACKDROPS[id] || BACKDROPS.natural;
  bakeRow(ROW.BGT, bg.BGT); bakeRow(ROW.BGB, bg.BGB);
  rampTex.needsUpdate = true;
}
setBackdrop('natural');

const tmp = [0, 0, 0, 1];
export function rampColor(name, alt) {
  const s = name === 'BGT' || name === 'BGB' ? bg[name] : (C[name] || P[name]);
  return sampleStops(s, clamp(alt, 0, ALT_MAX), tmp).slice();
}
export const cssColor = (c) => `rgb(${c.slice(0, 3).map((v) => Math.round(v * 255)).join(',')})`;
