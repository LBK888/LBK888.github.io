// 全程式合成的聲音。配樂分成多個聲部：
//  ・連擊 → 逐層加入聲部（低音、撥弦、輕打擊、鐘聲、人聲墊）
//  ・海拔 → 換和弦、打開濾波器、加入高音層
import { clamp, lerp, sstep } from './util.js';
import { ZONES } from './config.js';

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const PENTA = [0, 2, 4, 7, 9];                 // F 大調五聲音階，和所有和弦都相容
const scale = (i, base = 53) => base + 12 * Math.floor(i / 5) + PENTA[((i % 5) + 5) % 5];
const CH = { // 根音 + 和弦音（MIDI）
  Dm9: [38, 57, 60, 64, 65], Bb9: [34, 57, 58, 62, 65], F9: [41, 55, 57, 60, 64], C69: [36, 55, 57, 62, 64], Am7: [33, 55, 57, 60, 64], Gm9: [31, 57, 58, 62, 65], Csus: [36, 55, 60, 62, 65],
};
const PROG = {
  deep: ['Dm9', 'Bb9', 'Dm9', 'Am7'], coral: ['F9', 'C69', 'Dm9', 'Bb9'], sun: ['Bb9', 'C69', 'Am7', 'Dm9'], tide: ['F9', 'Bb9', 'Csus', 'Dm9'], sky: ['Bb9', 'F9', 'Gm9', 'Csus'], space: ['Dm9', 'F9', 'Bb9', 'Am7'],
};

export const SOUNDS = {
  marimba: { name: '水滴馬林巴' }, musicbox: { name: '音樂盒' }, glass: { name: '玻璃琴' }, whale: { name: '鯨歌' },
};

export class AudioEngine {
  constructor() { this.ctx = null; this.sfxOn = true; this.musicOn = true; this.pack = 'marimba'; this.combo = 0; this.alt = 0; this.zone = 'deep'; this.step = 0; this.playing = false; }
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC({ latencyHint: 'interactive' });
    this.master = c.createGain(); this.master.gain.value = 0.92;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -15; comp.ratio.value = 3.5; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master.connect(comp); comp.connect(c.destination);
    // 殘響
    const len = c.sampleRate * 2.6, ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); let lp = 0; for (let i = 0; i < len; i++) { const t = i / len, w = Math.random() * 2 - 1, k = lerp(0.65, 0.12, t); lp += (w - lp) * k; d[i] = lp * Math.pow(1 - t, 2.6); } }
    this.rev = c.createConvolver(); this.rev.buffer = ir; const rg = c.createGain(); rg.gain.value = 0.85; this.rev.connect(rg); rg.connect(this.master);
    this.music = this.bus(this.musicOn ? 0.74 : 0, 0.5); this.sfx = this.bus(this.sfxOn ? 1 : 0, 0.22); this.duck = c.createGain(); this.music.disconnect(); this.music.connect(this.duck); this.duck.connect(this.master); const ms = c.createGain(); ms.gain.value = 0.5; this.duck.connect(ms); ms.connect(this.rev);
    // 雜訊
    const nl = c.sampleRate * 3; this.noise = c.createBuffer(1, nl, c.sampleRate); const nd = this.noise.getChannelData(0); for (let i = 0; i < nl; i++) nd[i] = Math.random() * 2 - 1;
    // 聲部
    this.tone = c.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.frequency.value = 900; this.tone.Q.value = 0.4; this.tone.connect(this.music);
    this.stem = {}; for (const k of ['pad', 'bass', 'pluck', 'perc', 'bell', 'choir', 'air', 'star']) { const g = c.createGain(); g.gain.value = 0; g.connect(['pad', 'choir', 'bass'].includes(k) ? this.tone : this.music); this.stem[k] = g; }
    this.dly = c.createDelay(1); this.dly.delayTime.value = 0.395 * 1.5; const fb = c.createGain(); fb.gain.value = 0.36; const dl = c.createBiquadFilter(); dl.type = 'lowpass'; dl.frequency.value = 2600; this.dly.connect(dl); dl.connect(fb); fb.connect(this.dly); const dw = c.createGain(); dw.gain.value = 0.34; dl.connect(dw); dw.connect(this.music);
    for (const k of ['pluck', 'bell', 'air', 'star']) this.stem[k].connect(this.dly);
    // 環境聲床
    this.amb = {}; const loop = (type, f, q) => { const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true; s.playbackRate.value = 0.7 + Math.random() * 0.3; const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; const g = c.createGain(); g.gain.value = 0; s.connect(b); b.connect(g); g.connect(this.sfx); s.start(); return { g, b }; };
    this.amb.under = loop('lowpass', 170, 0.7); this.amb.wave = loop('lowpass', 780, 0.3); this.amb.wind = loop('bandpass', 520, 0.8);
    const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 0.11; lg.gain.value = 420; lfo.connect(lg); lg.connect(this.amb.wave.b.frequency); lg.connect(this.amb.wind.b.frequency); lfo.start();
    this.next = c.currentTime + 0.12; this.timer = setInterval(() => this.tick(), 60); this.setState();
  }
  bus(v, send) { const c = this.ctx, g = c.createGain(); g.gain.value = v; g.connect(this.master); if (send) { const s = c.createGain(); s.gain.value = send; g.connect(s); s.connect(this.rev); } return g; }
  suspend(on) { if (!this.ctx) return; on ? this.ctx.suspend() : this.ctx.resume(); if (!on) this.next = Math.max(this.next, this.ctx.currentTime + 0.05); }
  setMusic(v) { this.musicOn = v; if (this.ctx) this.music.gain.setTargetAtTime(v ? 0.74 : 0, this.ctx.currentTime, 0.15); }
  setSfx(v) { this.sfxOn = v; if (this.ctx) this.sfx.gain.setTargetAtTime(v ? 1 : 0, this.ctx.currentTime, 0.05); }

  setCombo(n) { this.combo = n; this.setState(); }
  setAlt(a) { const z = [...ZONES].reverse().find((q) => a >= q.from).id; if (Math.abs(a - this.alt) > 0.5 || z !== this.zone) { this.alt = a; this.zone = z; this.setState(); } }
  setMode(m) { this.mode = m; this.setState(); }   // title | play | over
  setState() {
    if (!this.ctx) return; const t = this.ctx.currentTime, n = this.combo, a = this.alt, s = this.stem, over = this.mode === 'over', title = this.mode === 'title' || !this.mode;
    const set = (k, v, tc = v > 0.001 ? 0.35 : 1.0) => s[k].gain.setTargetAtTime(v, t, tc);
    set('pad', title ? 0.5 : 0.46); set('bass', over ? 0 : title ? 0.25 : 0.34 + (n > 0 ? 0.12 : 0));
    set('pluck', over ? 0 : title ? 0.16 : n >= 2 ? 0.34 : n >= 1 ? 0.18 : 0); set('perc', over || title ? 0 : n >= 4 ? 0.5 : n >= 3 ? 0.3 : 0);
    set('bell', over || title ? 0 : n >= 5 ? 0.26 : 0); set('choir', over || title ? 0 : n >= 7 ? 0.30 : 0);
    set('air', sstep(80, 230, a) * 0.17); set('star', sstep(225, 310, a) * 0.24);
    this.tone.frequency.setTargetAtTime(over ? 480 : lerp(950, 3800, sstep(0, 210, a)) + n * 90, t, over ? 0.5 : 0.8);
    this.amb.under.g.gain.setTargetAtTime(lerp(0.20, 0.02, sstep(20, 190, a)), t, 0.6); this.amb.wave.g.gain.setTargetAtTime(0.055 * sstep(50, 120, a) * (1 - sstep(195, 235, a)), t, 0.8); this.amb.wind.g.gain.setTargetAtTime(0.06 * sstep(185, 225, a) * (1 - sstep(285, 325, a)), t, 0.8);
  }

  /* ----- 序列器：八分音符一步，每和弦 16 步 ----- */
  tick() {
    const c = this.ctx; if (!c || c.state !== 'running') return; const spb = 60 / 76 / 2;
    if (this.next < c.currentTime - 0.3) this.next = c.currentTime + 0.05;
    while (this.next < c.currentTime + 0.18) { this.sched(this.step, this.next, spb); this.step++; this.next += spb; }
  }
  sched(s, t, spb) {
    const bar = Math.floor(s / 16), k = s % 16, ch = CH[PROG[this.zone][bar % 4]], n = this.combo;
    if (k === 0) { this.chord = ch; this.pad(ch, t, spb * 16); }
    if ((k === 0 || k === 10) && this.stem.bass) this.osc('sine', mtof(ch[0] + 12), t, spb * (k ? 5 : 9), 0.55, this.stem.bass, 0.03);
    if (this.on('pluck')) { const pat = [0, 2, 4, 1, 3, 2, 4, 3]; if (k % 2 === 0 || Math.random() < (n >= 6 ? 0.8 : 0.34)) { const v = ch[1 + (pat[(k + bar) % 8] % 4)] + (k % 8 >= 4 ? 12 : 0) + 12; this.kal(mtof(v), t + Math.random() * 0.008, 0.30 + 0.12 * (k % 4 === 0), this.stem.pluck); } }
    if (this.on('perc')) { if (k % 8 === 0) this.kick(t, 0.5); if (k % 4 === 2) this.shake(t, 0.16, 0.09); if (k % 2 === 1) this.shake(t, 0.07, 0.04); if (k % 8 === 4) this.shake(t, 0.22, 0.13, 1900); }
    if (this.on('bell') && (k % 4 === 0 || (k % 4 === 2 && Math.random() < 0.4))) { this.walk = clamp((this.walk ?? 10) + Math.round((Math.random() - 0.5) * 4), 7, 15); this.bell(mtof(scale(this.walk, 53)), t, 0.30, this.stem.bell); }
    if (this.on('choir') && k % 8 === 0) for (const q of [2, 4]) this.vox(mtof(ch[q] + 12), t, spb * 8.4, 0.16);
    if (this.on('air') && k % 2 === 0 && Math.random() < 0.5) this.osc('sine', mtof(ch[1 + Math.floor(Math.random() * 4)] + 24), t, spb * 5, 0.22, this.stem.air, 0.35);
    if (this.on('star') && Math.random() < 0.16) this.bell(mtof(scale(14 + Math.floor(Math.random() * 7), 53)), t, 0.28, this.stem.star);
  }
  on(k) { return this.stem[k].gain.value > 0.012; }
  osc(type, f, t, dur, v, out, at = 0.01, f2) { const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur * 0.8); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + at); g.gain.exponentialRampToValueAtTime(0.0002, t + Math.max(at + 0.02, dur)); o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.05); return o; }
  pad(ch, t, dur) {
    const c = this.ctx; for (let i = 1; i < 5; i++) for (const d of [-6, 6]) {
      const o = c.createOscillator(), g = c.createGain(), p = c.createStereoPanner ? c.createStereoPanner() : c.createGain(); o.type = i % 2 ? 'triangle' : 'sawtooth'; o.frequency.value = mtof(ch[i] - (i === 1 ? 12 : 0)); o.detune.value = d + Math.random() * 3; if (p.pan) p.pan.value = d / 9 * (i % 2 ? 1 : -1);
      const v = i % 2 ? 0.13 : 0.036; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + 1.8); g.gain.setValueAtTime(v, t + dur - 0.4); g.gain.linearRampToValueAtTime(0.0001, t + dur + 1.9); o.connect(g); g.connect(p); p.connect(this.stem.pad); o.start(t); o.stop(t + dur + 2);
    }
  }
  kal(f, t, v, out) { this.osc('sine', f, t, 0.9, v, out, 0.004); this.osc('sine', f * 3.01, t, 0.16, v * 0.22, out, 0.002); this.osc('triangle', f * 5.8, t, 0.05, v * 0.08, out, 0.001); }
  bell(f, t, v, out) { this.osc('sine', f, t, 1.9, v, out, 0.004); this.osc('sine', f * 2.76, t, 0.7, v * 0.20, out, 0.003); this.osc('sine', f * 5.4, t, 0.25, v * 0.08, out, 0.002); }
  vox(f, t, dur, v) { const c = this.ctx, g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + 0.7); g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.6); for (const [ff, q, a] of [[620, 5, 1], [1180, 8, 0.55], [2700, 9, 0.2]]) { const b = c.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = ff; b.Q.value = q; const ag = c.createGain(); ag.gain.value = a; b.connect(ag); ag.connect(g); for (const d of [-7, 7]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = d; o.connect(b); o.start(t); o.stop(t + dur + 0.7); } } g.connect(this.stem.choir); }
  kick(t, v) { this.osc('sine', 96, t, 0.2, v, this.stem.perc, 0.003, 44); }
  shake(t, v, dur, f = 6200) { this.nz(t, dur, v, f, 1.1, 'bandpass', this.stem.perc); }
  nz(t, dur, v, f, q, type, out, f2, at = 0.002) { const c = this.ctx, s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; b.type = type; b.frequency.setValueAtTime(f, t); if (f2) b.frequency.exponentialRampToValueAtTime(f2, t + dur); b.Q.value = q; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + at); g.gain.exponentialRampToValueAtTime(0.0002, t + dur); s.connect(b); b.connect(g); g.connect(out); s.start(t, Math.random() * 2); s.stop(t + dur + 0.02); }

  /* ----- 音效 ----- */
  note(f, t, v = 0.3) { // 目前選用的落放音色
    const o = this.sfx; switch (this.pack) {
      case 'musicbox': this.osc('sine', f * 2, t, 1.3, v * 0.75, o, 0.003); this.osc('sine', f * 6.05, t, 0.35, v * 0.16, o, 0.002); this.osc('sine', f * 10.8, t, 0.12, v * 0.06, o, 0.001); break;
      case 'glass': this.osc('sine', f * 2, t, 1.6, v * 0.6, o, 0.05); this.osc('triangle', f * 2.004, t, 1.2, v * 0.22, o, 0.03); this.osc('sine', f * 4.02, t, 0.8, v * 0.12, o, 0.02); break;
      case 'whale': { const w = this.osc('sine', f * 0.72, t, 1.2, v * 0.95, o, 0.09, f); w.frequency.setTargetAtTime(f * 0.94, t + 0.55, 0.25); this.osc('triangle', f * 1.44, t, 0.9, v * 0.14, o, 0.12, f * 2); break; }
      default: f *= 2; this.osc('sine', f, t, 0.70, v * 1.0, o, 0.003); this.osc('sine', f * 0.5, t, 0.5, v * 0.35, o, 0.004); this.osc('sine', f * 3.96, t, 0.12, v * 0.26, o, 0.002); this.osc('sine', f * 1.3, t, 0.055, v * 0.35, o, 0.002, f * 2.1);
    }
  }
  pitch(n) { return mtof(scale((n - 1) % 11, 53 + (Math.floor((n - 1) / 11) % 2 ? 0 : 0)) + 0); }
  thud(t, p) { this.osc('sine', 165, t, 0.17, 0.46 + p * 0.12, this.sfx, 0.002, 50); this.osc('triangle', 430, t, 0.075, 0.17 + p * 0.07, this.sfx, 0.001, 190); this.nz(t, 0.10, 0.22 + p * 0.1, 900, 0.6, 'lowpass', this.sfx, 240); this.nz(t + 0.012, 0.30 + p * 0.12, 0.14 + p * 0.09, 3000, 0.5, 'bandpass', this.sfx, 900, 0.03); for (let i = 0; i < 3; i++) { const f = 700 + Math.random() * 900; this.osc('sine', f, t + 0.09 + Math.random() * 0.22, 0.07, 0.075, this.sfx, 0.004, f * 1.7); } }
  place(n, power = 0.5) { if (!this.ctx) return; const t = this.ctx.currentTime; this.dip(0.78); this.thud(t, power); this.note(this.pitch(n), t + 0.004, 0.24); }
  cut(n, amt) { if (!this.ctx) return; const t = this.ctx.currentTime; this.dip(0.72); this.thud(t, 0.5 + amt * 0.5); this.nz(t, 0.11, 0.17, 5200, 1.4, 'bandpass', this.sfx, 1300); this.note(this.pitch(n), t + 0.004, 0.17); this.nz(t + 0.52, 0.22, 0.10 + amt * 0.08, 700, 0.8, 'lowpass', this.sfx, 260, 0.01); }
  perfect(n, combo) { if (!this.ctx) return; const t = this.ctx.currentTime, i = (n - 1) % 11; this.dip(0.8); this.thud(t, 0.35); this.note(this.pitch(n), t + 0.004, 0.26); this.note(mtof(scale(i + 3)), t + 0.07, 0.17); if (combo > 1) this.note(mtof(scale(i + 5)), t + 0.14, 0.12); }
  anchor() { if (!this.ctx) return; const t = this.ctx.currentTime; [5, 7, 10].forEach((q, i) => this.bell(mtof(scale(q)), t + 0.10 + i * 0.075, 0.12, this.sfx)); }
  anchorUse() { if (!this.ctx) return; const t = this.ctx.currentTime; for (let i = 0; i < 5; i++) this.osc('triangle', 1500 + i * 130, t + i * 0.035, 0.05, 0.07, this.sfx, 0.001, 900); this.osc('sine', 110, t + 0.1, 0.5, 0.3, this.sfx, 0.004, 70); this.bell(mtof(scale(5)), t + 0.12, 0.13, this.sfx); }
  slow() { if (!this.ctx) return; const t = this.ctx.currentTime; this.osc('sine', 880, t + 0.1, 0.8, 0.12, this.sfx, 0.02, 330); this.osc('triangle', 660, t + 0.14, 0.9, 0.07, this.sfx, 0.05, 220); }
  bonus() { if (!this.ctx) return; const t = this.ctx.currentTime; [0, 2, 3, 5, 7, 8, 10].forEach((q, i) => this.note(mtof(scale(q + 3)), t + i * 0.055, 0.14)); this.nz(t, 0.6, 0.09, 500, 0.7, 'bandpass', this.sfx, 4200, 0.4); }
  pearl() { if (!this.ctx) return; const t = this.ctx.currentTime; this.osc('sine', 900, t, 0.12, 0.13, this.sfx, 0.004, 1900); [10, 12, 14].forEach((q, i) => this.bell(mtof(scale(q)), t + 0.05 + i * 0.06, 0.10, this.sfx)); }
  record() { if (!this.ctx) return; const t = this.ctx.currentTime; [5, 7, 8, 10, 12, 15].forEach((q, i) => this.bell(mtof(scale(q)), t + 0.12 + i * 0.08, 0.13, this.sfx)); this.nz(t, 1.1, 0.07, 800, 0.6, 'bandpass', this.sfx, 6000, 0.5); }
  zoneIn() { if (!this.ctx) return; const t = this.ctx.currentTime; (this.chord || CH.F9).slice(1).forEach((m, i) => this.bell(mtof(m + 12), t + 0.1 + i * 0.13, 0.085, this.sfx)); }
  found() { if (!this.ctx) return; const t = this.ctx.currentTime; this.bell(mtof(scale(12)), t, 0.05, this.sfx); this.bell(mtof(scale(14)), t + 0.09, 0.05, this.sfx); }
  repair() { if (!this.ctx) return; const t = this.ctx.currentTime; this.nz(t, 0.7, 0.13, 300, 0.8, 'bandpass', this.sfx, 1800, 0.3); [3, 5, 8].forEach((q, i) => this.osc('sine', mtof(scale(q)), t + i * 0.09, 0.7, 0.13, this.sfx, 0.05)); }
  heart() { if (!this.ctx) return; const t = this.ctx.currentTime; this.osc('sine', 72, t, 0.16, 0.34, this.sfx, 0.006, 46); this.osc('sine', 64, t + 0.17, 0.18, 0.24, this.sfx, 0.006, 42); }
  tick1() { if (!this.ctx) return; this.osc('sine', 1250, this.ctx.currentTime, 0.05, 0.08, this.sfx, 0.002); }
  ui() { if (!this.ctx) return; this.osc('sine', 620, this.ctx.currentTime, 0.07, 0.09, this.sfx, 0.003, 880); }
  over() { if (!this.ctx) return; const t = this.ctx.currentTime; this.osc('sine', 130, t, 1.3, 0.42, this.sfx, 0.01, 36); this.nz(t, 1.5, 0.15, 1400, 0.5, 'lowpass', this.sfx, 130, 0.04); [64, 60, 57, 53].forEach((m, i) => this.osc('triangle', mtof(m), t + 0.16 + i * 0.2, 1.4, 0.10, this.sfx, 0.02)); }
  dip(v) { const t = this.ctx.currentTime, g = this.duck.gain; g.cancelScheduledValues(t); g.setValueAtTime(v, t); g.linearRampToValueAtTime(1, t + 0.28); }
}

/* ---------- 震動 ---------- */
const PAT = {
  place: [14], cut: [10, 26, 20], perfect: [8, 34, 14], big: [12, 30, 12, 30, 34], danger: [26, 70, 26], anchor: [34, 24, 12], over: [90, 60, 170], record: [14, 26, 14, 26, 14, 26, 44], ui: [6],
};
export const haptics = { on: true, play(k) { if (this.on && navigator.vibrate) { try { navigator.vibrate(PAT[k] || k); } catch (e) { /* 部分瀏覽器會拒絕 */ } } } };
