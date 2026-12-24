// 共用 uniform 與 GLSL 片段。水體、岩石、生物、玻璃都用同一套函式著色。
import * as THREE from '../vendor/three.module.min.js';
import { H, MAX_LAYERS, CORNER, CAM_DIR, SIN_E, COS_E } from './config.js';
import { rampTex } from './ramps.js';
import { makeNoiseTexture, makeCausticTexture } from './textures.js';

export const layerData = new Float32Array(MAX_LAYERS * 4);
export const layerTex = new THREE.DataTexture(layerData, MAX_LAYERS, 1, THREE.RGBAFormat, THREE.FloatType);
layerTex.magFilter = layerTex.minFilter = THREE.NearestFilter;

export const U = {
  uTime: { value: 0 },
  uAltScale: { value: 1 }, uAltBase: { value: 2 },
  uLayers: { value: layerTex }, uRamp: { value: rampTex },
  uNoise: { value: makeNoiseTexture() }, uCaus: { value: makeCausticTexture() },
  uTopIdx: { value: 0 },                          // 目前最上層索引
  uWater: { value: 0 },                           // 水面高度
  uSq: { value: new THREE.Vector4() },            // 壓扁量、塔頂 y、側傾 x、側傾 z
  uPulse: { value: new THREE.Vector4(-99, 0, 1, 0) }, // 光波：y、強度、寬度
  uPulseC: { value: new THREE.Color(1, 1, 1) },
  uQ: { value: 2 },                               // 品質 0..2
  uIcon: { value: 0 },                            // 1 = 圖鑑縮圖模式
};

export const COMMON = /* glsl */`
precision highp float;
precision highp sampler2D;
const float H = ${H.toFixed(4)};
const float RC = ${CORNER.toFixed(4)};
const vec3 VDIR = vec3(${CAM_DIR.map((v) => v.toFixed(6)).join(',')});
const float SIN_E = ${SIN_E.toFixed(6)};
const float COS_E = ${COS_E.toFixed(6)};
uniform float uTime, uAltScale, uAltBase, uTopIdx, uWater, uQ, uIcon;
uniform sampler2D uLayers, uRamp, uNoise, uCaus;
uniform vec4 uSq, uPulse;
uniform vec3 uPulseC;

float altOf(float y){ return max(0., (y / H - uAltBase) * uAltScale); }
vec4 ramp(float row, float alt){
  return texture(uRamp, vec2(clamp(alt / 400., 0., 1.) * (511. / 512.) + .5 / 512., (row + .5) / 16.));
}
vec4 layerRect(float i){ return texelFetch(uLayers, ivec2(int(clamp(i, 0., ${MAX_LAYERS - 1}.)), 0), 0); }
vec4 rectAt(float y){ return layerRect(floor(y / H)); }
float cornerR(vec2 h){ return min(RC, min(h.x, h.y) * .55); }
float sdRR(vec2 p, vec2 h, float r){ vec2 q = abs(p) - h + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
float tankSD(vec3 p){ vec4 l = rectAt(p.y); return sdRR(p.xz - l.xy, l.zw, cornerR(l.zw)); }
// 落地時整座塔的壓縮回彈與側傾
vec3 deform(vec3 p){
  float d = max(0., uSq.y - p.y);
  float k = exp(-d * .5);
  p.y -= uSq.x * k;
  p.xz += uSq.zw * exp(-d * .22);
  return p;
}
vec2 viewST(vec3 p){ return vec2((p.x - p.z) * .7071068, p.y - (p.x + p.z) * .7071068 * (SIN_E / COS_E)); }
float caustic(vec2 p){
  float a = texture(uCaus, p * .23 + vec2(uTime * .021, uTime * .013)).r;
  float b = texture(uCaus, p * .19 + vec2(-uTime * .017, uTime * .019) + .37).r;
  return min(a, b) * 2.2 + a * b;
}
float motes(vec2 p, float sc, float dens, float sz){
  vec2 g = p * sc, i = floor(g), f = fract(g) - .5;
  ivec2 k = ivec2(i) & 255;
  float h1 = texelFetch(uNoise, k, 0).a, h2 = texelFetch(uNoise, (k + ivec2(37, 17)) & 255, 0).a, h3 = texelFetch(uNoise, (k + ivec2(91, 53)) & 255, 0).a;
  if (h3 > dens) return 0.;
  vec2 o = (vec2(h1, h2) - .5) * .62 + .1 * vec2(sin(uTime * (.4 + h1) + h2 * 40.), cos(uTime * (.3 + h2) + h1 * 40.));
  float tw = .55 + .45 * sin(uTime * (.8 + h1 * 2.) + h2 * 60.);
  float d = length(f - o);
  return smoothstep(sz * (.4 + h1), 0., d) * tw;
}
`;

// 水體的「畫面」：以視角投影座標計算，與層的切割無關，因此天然連續
export const PAINT = /* glsl */`
vec3 waterBase(float s, float alt){
  float core = exp(-s * s * .42);
  return mix(ramp(0., alt).rgb, ramp(1., alt).rgb, core);
}
vec3 paint(vec2 st){
  float s = st.x, yv = st.y, alt = altOf(yv);
  vec4 pa = ramp(6., alt), pb = ramp(7., alt);
  vec3 ce = ramp(0., alt).rgb, c = waterBase(s, alt);
  vec4 n = texture(uNoise, vec2(s * .10 + uTime * .004, yv * .055 - uTime * .003));
  c *= .88 + .24 * n.r;

  // 遠方岩壁：兩層視差剪影
  if (pa.a > .01) {
    float sd = s > 0. ? .21 : .63;
    float w1 = 2.25 - pa.a * (.25 + 1.15 * texture(uNoise, vec2(yv * .055 + sd, sd)).r);
    float w2 = 2.35 - pa.a * (.05 + 1.05 * texture(uNoise, vec2(yv * .083 + sd * 2.7, sd + .4)).r);
    float jag = (n.g - .5) * .5 + (texture(uNoise, vec2(s, yv) * .31).g - .5) * .3;
    float m1 = smoothstep(-.05, .07, abs(s) - w1 + jag);
    float m2 = smoothstep(-.03, .05, abs(s) - w2 + jag * .8);
    vec3 rk = mix(ce, ramp(5., alt).rgb, .38);
    float fac = .86 + .3 * texture(uNoise, vec2(s, yv) * .22).g;
    c = mix(c, mix(rk, c, .45) * fac, m1 * min(1., pa.a * 2.5));
    c = mix(c, rk * .72 * fac, m2 * min(1., pa.a * 2.5));
  }
  // 陽光光束：自上方斜射
  if (pa.r > .02) {
    float fan = s * .30 - yv * .035;
    float r1 = texture(uNoise, vec2(fan * .8 + uTime * .006, .13 + uTime * .002)).b;
    float r2 = texture(uNoise, vec2(fan * 2.3 - uTime * .010, .71)).b;
    float ray = smoothstep(.42, .95, r1 * .62 + r2 * .46);
    c += pa.r * ray * (.20 + .26 * exp(-s * s * .5)) * ramp(2., alt).rgb;
  }
  if (uQ > .5) {
    // 深海螢光浮游生物 / 淺水懸浮微粒
    if (pb.r > .02) {
      float m = motes(vec2(s, yv + uTime * .03), 2.6, .33, .10) + .55 * motes(vec2(s + 7.3, yv - uTime * .02), 5.1, .4, .12);
      c += m * pb.r * mix(vec3(.25, .95, 1.), vec3(.6, .55, 1.), n.b);
    }
    if (pb.g > .02) c += pb.g * .35 * motes(vec2(s, yv - uTime * .06), 4.2, .3, .12);
  }
  // 海面 → 天空的交界
  float yE = (198. / uAltScale + uAltBase) * H;
  if (pb.b > .01 || abs(yv - yE) < 1.2) {
    float w = yv - yE - .05 * sin(s * 3.1 + uTime * 1.3) - .03 * sin(s * 7.3 - uTime * 1.9);
    float sky = smoothstep(-.01, .03, w);
    float cl = texture(uNoise, vec2(s * .10 + uTime * .006, yv * .17 + .2)).r * .68 + texture(uNoise, vec2(s * .27 - uTime * .004, yv * .4)).g * .32;
    vec3 cc = mix(vec3(1.), ramp(9., alt).rgb, .35);
    c = mix(c, cc, smoothstep(.50, .72, cl) * pb.b * .85 * sky);
    c = mix(c, vec3(1.), exp(-abs(w) * 34.) * .85 * step(altOf(yv), 215.));
  }
  // 外太空：星雲與星點
  if (pb.a > .01) {
    float a = texture(uNoise, vec2(s * .09 + uTime * .002, yv * .06)).r, b = texture(uNoise, vec2(s * .17 + .3, yv * .12 - uTime * .002)).g;
    vec3 neb = vec3(.55, .22, .75) * smoothstep(.42, .9, a) + vec3(.10, .45, .75) * smoothstep(.5, .95, b) + vec3(.9, .35, .45) * smoothstep(.62, 1., a * b * 1.7) * .6;
    c += neb * pb.a * .62;
    c += pb.a * (motes(vec2(s, yv), 3.1, .5, .07) * 1.1 + motes(vec2(s + 3.7, yv + 1.1), 7.3, .55, .10) * .7);
  }
  // 落地光波
  float pw = (yv - uPulse.x) / uPulse.z;
  c += uPulseC * uPulse.y * exp(-pw * pw) * .5;
  return c;
}
`;

// 主要材質光照（岩石、珊瑚、生物共用）
export const LIT = /* glsl */`
vec3 shade(vec3 alb, vec3 N, vec3 p, float emis, float rimK){
  float alt = altOf(p.y);
  vec4 pa = ramp(6., alt);
  vec3 lt = ramp(2., alt).rgb, sh = ramp(3., alt).rgb;
  if (uIcon > .5) { lt = vec3(1.02, 1., .97); sh = vec3(.52, .60, .74); }
  float k = dot(N, normalize(vec3(.35, 1., .62))) * .5 + .5;
  k = smoothstep(.08, .92, k);
  vec3 c = alb * mix(sh, lt * 1.08, k);
  float nv = max(dot(N, VDIR), 0.);
  float rim = pow(1. - nv, 2.6) * (.35 + .65 * max(N.y, 0.));
  c += rim * rimK * (uIcon > .5 ? vec3(.5) : ramp(1., alt).rgb * lt);
  if (uIcon < .5) {
    if (uQ > .5) c += caustic(p.xz + p.y * .35) * pa.g * .42 * max(N.y * .8 + .2, 0.) * lt * (alb * .6 + .25);
    vec4 l = rectAt(min(p.y, (uTopIdx + .9) * H));
    float d = max(0., (l.x + l.z - p.x + l.y + l.w - p.z)) * .5;
    float f = 1. - exp(-d * pa.b * .36);
    c = mix(c, waterBase((p.x - p.z) * .7071, alt), clamp(f, 0., .82) * (1. - min(.75, emis)));
    float pw = (p.y - uPulse.x) / uPulse.z;
    c += (uPulseC * .5 + alb * .5) * uPulse.y * exp(-pw * pw) * .55;
  }
  c += alb * emis * 1.15;
  return c;
}
`;

export function mat(opts) {
  const m = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: Object.assign({}, U, opts.uniforms || {}),
    vertexShader: COMMON + opts.vs,
    fragmentShader: COMMON + (opts.paint ? PAINT : '') + (opts.lit ? (opts.paint ? '' : WATERBASE) + LIT : '') + 'out vec4 oC;\n' + opts.fs,
    side: opts.side ?? THREE.FrontSide,
    transparent: !!opts.transparent,
    depthWrite: opts.depthWrite ?? !opts.transparent,
    depthTest: opts.depthTest ?? true,
  });
  if (opts.blending) m.blending = opts.blending;
  if (opts.premultiplied) { m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendEquation = THREE.AddEquation; }
  return m;
}
const WATERBASE = /* glsl */`
vec3 waterBase(float s, float alt){ return mix(ramp(0., alt).rgb, ramp(1., alt).rgb, exp(-s * s * .42)); }
`;
